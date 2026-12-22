import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { prepareEnvironment, root, validateEnvironment, webEnvironment, writeDeploymentMarker } from './environment.mjs';
import { runTool } from './process.mjs';
import { preflightQaManifest } from './qa-mode.mjs';

function reviewedTarget(env) {
  const project = env.REVIEWED_FIREBASE_PROJECT;
  const environment = env.REVIEWED_ENVIRONMENT;
  const commit = env.REVIEWED_COMMIT;
  const qa = environment === 'firebase-qa' && project === 'training-coach-qa-20261017';
  const production = environment === 'firebase-production' && project === 'ai-training-coach-6880b';
  if ((!qa && !production) || !/^[a-f0-9]{40}$/.test(commit ?? '')) {
    throw new Error('Review the exact commit and matching Firebase environment and project in Shipyard.');
  }
  return { project, commit, qa };
}

export function releaseInputs(env) {
  const { project, commit, qa } = reviewedTarget(env);
  const functions = (env.FIREBASE_RELEASE_FUNCTIONS ?? '').split(',').map((name) => name.trim());
  if (functions.some((name) => !/^[a-z][a-z0-9_]{0,62}$/.test(name)) || new Set(functions).size !== functions.length ||
      (qa && functions.includes('usage_cleanup'))) {
    throw new Error('Set FIREBASE_RELEASE_FUNCTIONS to the specific Functions approved for this environment.');
  }
  let config;
  try {
    config = JSON.parse(env.FIREBASE_RELEASE_CONFIG ?? '');
  } catch {
    throw new Error('Set FIREBASE_RELEASE_CONFIG to the reviewed JSON manifest for this environment.');
  }
  if (!config || typeof config !== 'object' || Array.isArray(config) || config.projectId !== project || !config.firebaseWebConfig) {
    throw new Error('The Firebase release manifest must match the reviewed project and include the web build configuration.');
  }
  validateEnvironment(config, { environment: qa ? 'qa' : 'production' });
  return { config, functions, commit };
}

function verifyQaWorkflow(env) {
  const { qa, commit } = reviewedTarget(env);
  verifyCheckout(commit);
  if (qa) return;
  const runId = env.REVIEWED_QA_RUN;
  if (!/^[1-9]\d*$/.test(runId ?? '') || !/^[1-9]\d*$/.test(env.GITHUB_RUN_ID ?? '') ||
      runId === env.GITHUB_RUN_ID || env.GITHUB_REPOSITORY !== 'carlosan1708/training-ai-coach') {
    throw new Error('Production requires a prior QA workflow for this commit.');
  }
  const url = `repos/${env.GITHUB_REPOSITORY}/actions/runs`;
  const get = (path) => JSON.parse(execFileSync('gh', ['api', path], { cwd: root, encoding: 'utf8' }));
  const qaRun = get(`${url}/${runId}`);
  const production = get(`${url}/${env.GITHUB_RUN_ID}`);
  if (qaRun.conclusion !== 'success' || qaRun.event !== 'workflow_dispatch' || qaRun.head_sha !== commit ||
      qaRun.head_branch !== production.head_branch || qaRun.workflow_id !== production.workflow_id ||
      qaRun.display_title !== `Firebase firebase-qa | training-coach-qa-20261017 | ${commit}` ||
      !Number.isSafeInteger(qaRun.run_attempt) || qaRun.run_attempt < 1) {
    throw new Error('The prior run did not verify this Firebase commit in QA.');
  }
  const { jobs } = get(`${url}/${runId}/attempts/${qaRun.run_attempt}/jobs?per_page=100`);
  const releases = jobs.filter(({ name }) => name === 'Firebase release');
  const steps = ['Validate candidate', 'Publish Firebase', 'Verify Firebase'];
  if (releases.length !== 1 || releases[0].conclusion !== 'success' ||
      !steps.every((name) => releases[0].steps.some((step) => step.name === name && step.conclusion === 'success'))) {
    throw new Error('The QA run did not complete validation, publication and verification.');
  }
}

function verifyCheckout(commit) {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  if (head !== commit) throw new Error('The checkout differs from the commit reviewed in Shipyard.');
  execFileSync('git', ['diff', '--exit-code', '--quiet', 'HEAD', '--'], { cwd: root });
}

export async function checkQaIsIdle(config, { accessToken, run = runTool, get = fetch, now = Date.now } = {}) {
  if (config.environment !== 'qa') return;
  const token = accessToken ?? run('gcloud', ['auth', 'print-access-token', '--quiet'], { cwd: root, capture: true, timeout: 30_000 }).trim();
  const url = `https://firestore.googleapis.com/v1/projects/${config.projectId}/databases/(default)/documents/runtime_controls/qa_ai?mask.fieldPaths=enabled&mask.fieldPaths=expires_at`;
  const response = await get(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  if (response.status === 404) return;
  if (!response.ok) throw new Error(`Could not read the QA AI lease from Firestore (HTTP ${response.status}).`);
  const { fields } = await response.json();
  const expires = Date.parse(fields?.expires_at?.timestampValue);
  if (fields?.enabled?.booleanValue === true && (!Number.isFinite(expires) || expires > now())) {
    throw new Error('An active QA model lease prevents this release. Retry after the lease is closed.');
  }
}

function functionTarget(config, name) {
  return [name, '--gen2', '--project', config.projectId, '--region', config.region];
}

async function publishFunctions(config, functions, commit) {
  for (const name of functions) {
    const remote = JSON.parse(runTool('gcloud', ['functions', 'describe', ...functionTarget(config, name), '--format=json'], { cwd: root, capture: true }));
    if (remote.state !== 'ACTIVE' || remote.buildConfig.entryPoint !== name || remote.buildConfig.runtime !== 'python312' ||
        remote.serviceConfig.serviceAccountEmail !== config.runtimeServiceAccount) {
      throw new Error(`Firebase function ${name} must already be active with the reviewed Python runtime and identity.`);
    }
  }
  const source = await mkdtemp(resolve(tmpdir(), 'shipyard-firebase-functions-'));
  try {
    const archive = execFileSync('git', ['archive', '--format=tar', `${commit}:functions`], { cwd: root, maxBuffer: 16 * 1024 * 1024 });
    execFileSync('tar', ['-xf', '-', '-C', source], { input: archive });
    for (const name of functions) {
      // gcloud source deploys do not read Firebase decorator timeouts. Keep the
      // plan generator aligned with main.py and leave other runtime settings alone.
      const timeout = name === 'generate_routine' ? ['--timeout', '600s'] : [];
      runTool('gcloud', ['functions', 'deploy', ...functionTarget(config, name), '--source', source, '--quiet',
        ...timeout, '--format=value(state)'], { cwd: root, timeout: 1_200_000 });
    }
  } finally {
    await rm(source, { recursive: true, force: true });
  }
}

async function verifyHosting(config) {
  const build = resolve(root, 'web/dist');
  const assets = (await readdir(resolve(build, 'assets'))).filter((name) => /\.(css|js)$/.test(name));
  if (!assets.length) throw new Error('The Firebase build contains no JavaScript or CSS assets to verify.');
  const paths = [['/', 'index.html'], ['/environment.json', 'environment.json'],
    ...assets.map((name) => [`/assets/${encodeURIComponent(name)}`, `assets/${name}`])];
  for (let offset = 0; offset < paths.length; offset += 8) {
    await Promise.all(paths.slice(offset, offset + 8).map(async ([path, local]) => {
      const response = await fetch(config.hostingUrl + path, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000) });
      if (!response.ok || !(await readFile(resolve(build, local))).equals(Buffer.from(await response.arrayBuffer()))) {
        throw new Error(`Firebase Hosting does not yet match the reviewed build at ${path}.`);
      }
    }));
  }
}

async function main(mode) {
  if (mode === 'verify-qa') return verifyQaWorkflow(process.env);
  const { config, functions, commit } = releaseInputs(process.env);
  verifyCheckout(commit);
  const cwd = root;
  if (mode === 'check-qa-lease') {
    const accessToken = process.env.SHIPYARD_QA_ACCESS_TOKEN;
    if (!accessToken) throw new Error('The QA preflight did not receive a federated access token.');
    return checkQaIsIdle(config, { accessToken });
  }
  if (mode === 'prepare') {
    await prepareEnvironment(config);
    if (config.environment === 'qa') preflightQaManifest(config);
    runTool('npm', ['run', 'build', '--prefix', 'web'], { cwd, env: webEnvironment(config) });
    await writeDeploymentMarker(config);
    return;
  }
  if (mode === 'publish') {
    await checkQaIsIdle(config);
    await publishFunctions(config, functions, commit);
    runTool('firebase', ['deploy', '--project', config.projectId, '--config', `firebase.${config.environment}.local.json`,
      '--non-interactive', '--only', 'hosting'], { cwd, timeout: 1_200_000 });
    return;
  }
  if (mode !== 'verify') throw new Error('Choose prepare, publish, or verify.');
  for (let attempt = 1; ; attempt++) {
    try {
      await verifyHosting(config);
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      await delay(5000);
    }
  }
  for (const name of functions) {
    const state = runTool('gcloud', ['functions', 'describe', ...functionTarget(config, name), '--format=value(state)'], { cwd, capture: true }).trim();
    if (state !== 'ACTIVE') throw new Error(`Firebase function ${name} is not active in the reviewed project.`);
  }
  await checkQaIsIdle(config);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv[2]);
