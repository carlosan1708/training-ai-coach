// In-memory Firebase boundary for the real Dashboard and Firestore helpers.
import { appEnvironment } from '../../src/firebase/config';

type Fields = Record<string, unknown>;
type Row = { id: string; fields: Fields };
type Constraint = { kind: string; args: unknown[] };
type Query = { path: string[]; constraints: Constraint[] };
const options = new URLSearchParams(window.location.search);
const initialFailure = options.get('initialFailure');
const archiveFailure = options.has('archiveFailure');
let archiveFromCache = options.has('archiveFromCache');
const queryKind = ({ path, constraints }: Query) => path.at(-1) !== 'workout_sessions' ? 'other'
  : constraints.some(item => item.kind === 'where') ? 'active'
  : constraints.some(item => item.kind === 'startAfter') ? 'archive' : 'history';

const routines: Row[] = [
  { id: 'synthetic-plan', fields: { name: 'Synthetic training plan', exercises: [] } },
  { id: 'recent-plan', fields: { name: 'Recently completed plan', exercises: [] } },
];

export const collection = (_db: unknown, ...path: string[]): Query => ({ path, constraints: [] });
export const doc = collection;
export const query = (ref: Query, ...constraints: Constraint[]): Query => ({ ...ref, constraints });
export const where = (...args: unknown[]) => ({ kind: 'where', args });
export const orderBy = (...args: unknown[]) => ({ kind: 'orderBy', args });
export const limit = (...args: unknown[]) => ({ kind: 'limit', args });
export const startAfter = (...args: unknown[]) => ({ kind: 'startAfter', args });
export const documentId = () => '__id__';

const exercise = (done: boolean) => ({ name: 'Synthetic press', target_sets: 1,
  sets: [{ done, reps: 10, weight_kg: 10 }] });
const archive = { date: '2020-01-01', status: 'completed',
  exercises: Array.from({ length: 19 }, () => exercise(true)) };
const draft = { routine_id: 'synthetic-plan', routine_name: 'Synthetic draft',
  date: '2026-12-04', status: 'active', exercises: [exercise(false)] };
const undatedDraft = { status: 'active', exercises: [exercise(false)] };
const sessions: Row[] = [
  { id: 'archive', fields: archive },
  { id: 'draft', fields: draft },
  { id: 'undated-draft', fields: undatedDraft },
  ...Array.from({ length: 100 }, (_, index) => ({
    id: 'newer-' + String(index).padStart(3, '0'),
    fields: { date: '2025-01-01', status: 'completed', exercises: [] },
  })),
  { id: 'undated-completed', fields: { status: 'completed', exercises: [exercise(true)] } },
];
const sessionsForActivityTests = initialFailure || archiveFailure
  ? sessions.filter(row => row.fields.status !== 'active') : sessions;
const markRecentWorkout = () => {
  const workout = sessionsForActivityTests.find(row => row.id === 'newer-099')!;
  workout.fields.routine_id = 'recent-plan';
};
if (initialFailure === 'active') markRecentWorkout();

const report = (id: string, level: number, headline: string) => ({
  id, week_start: '2026-11-28', week_end: '2026-12-04', headline, summary: 'Synthetic report.',
  wins: [], focus_next_week: [], stats: { sessions: 1, routines_done: [] },
  avatar_base: [null, null, null, null], avatar_base_level: level,
  avatar_suggestion: { avatar_id: 'hombre-35-54', level },
});
let currentReport = report('saved', 1, 'Saved synthetic report');
if (appEnvironment === 'qa' || options.has('staleReport')) {
  currentReport.week_start = '2026-11-14';
  currentReport.week_end = '2026-11-20';
}
let generations = 0;
const level = () => archive.exercises.length === 20 ? 2 : 1;
export async function generateWeeklyReportFn() {
  document.body.dataset.reportGenerations = String(++generations);
  currentReport = report('regenerated', level(), 'Regenerated synthetic report');
  return { data: { report: currentReport } };
}

export async function apply(reportId: string) {
  if (reportId !== currentReport.id || currentReport.avatar_base_level !== level()) {
    throw { code: 'functions/failed-precondition' };
  }
  return { data: { preference: { ...currentReport.avatar_suggestion, applied_report_id: reportId } } };
}

const value = (row: Row, key: unknown) => key === '__id__' ? row.id : row.fields[String(key)];
function snapshot({ path, constraints }: Query) {
  const list = path.at(-1);
  let rows = list === 'workout_sessions' ? [...sessionsForActivityTests]
    : list === 'routines' ? [...routines]
    : list === 'weekly_reports' ? [{ id: currentReport.id, fields: currentReport }] : [];
  if (constraints.find(item => item.kind === 'orderBy')?.args[0] === 'date') {
    rows = rows.filter(row => typeof row.fields.date === 'string').sort((a, b) =>
      String(b.fields.date).localeCompare(String(a.fields.date)) || b.id.localeCompare(a.id));
  }
  for (const { kind, args } of constraints) {
    if (kind === 'where') rows = rows.filter(row => value(row, args[0]) === args[2]);
    if (kind === 'startAfter') rows = rows.filter(row => String(row.fields.date) < String(args[0])
      || (row.fields.date === args[0] && row.id < String(args[1])));
    if (kind === 'limit') rows = rows.slice(0, Number(args[0]));
  }
  const docs = rows.map(row => {
    const fields = structuredClone(row.fields);
    return { id: row.id, data: () => fields };
  });
  return { empty: docs.length === 0, docs, metadata: { fromCache: false } };
}

export const getDocs = async (ref: Query) => snapshot(ref);
export const getDocsFromServer = async (ref: Query) => {
  if (options.has('failPointsRefresh') && generations && queryKind(ref) === 'history') {
    document.body.dataset.pointsRefreshFailed = 'true';
    if (options.has('publishDuringRefresh')) {
      archive.exercises.pop();
      for (const notify of listeners.keys()) notify();
    }
    throw new Error('Synthetic points read failure');
  }
  return snapshot(ref);
};
export const getDoc = async ({ path }: Query) => {
  const session = path.at(-2) === 'workout_sessions' && sessionsForActivityTests.find(row => row.id === path.at(-1));
  return session ? { exists: () => true, id: session.id, data: () => structuredClone(session.fields) }
    : { exists: () => false };
};
const listeners = new Map<() => void, { kind: string; fail: () => void }>();
type SnapshotNext = (data: ReturnType<typeof snapshot>) => void;
type SnapshotError = (failure: Error) => void;
export function onSnapshot(ref: Query, settings: { includeMetadataChanges: boolean } | SnapshotNext,
  callback?: SnapshotNext | SnapshotError, onError?: SnapshotError) {
  const next = typeof settings === 'function' ? settings : callback as SnapshotNext;
  const error = typeof settings === 'function' ? callback as SnapshotError | undefined : onError;
  const kind = queryKind(ref);
  let previous: string | undefined;
  const notify = () => {
    const data = snapshot(ref);
    data.metadata.fromCache = archiveFromCache && kind === 'archive';
    const metadata = typeof settings !== 'function' && settings.includeMetadataChanges ? data.metadata : undefined;
    const serialized = JSON.stringify([data.docs.map(doc => [doc.id, doc.data()]), metadata]);
    if (serialized !== previous) {
      previous = serialized;
      next(data);
    }
  };
  const fail = () => {
    listeners.delete(notify);
    error?.(new Error('Synthetic subscription failure'));
  };
  listeners.set(notify, { kind, fail });
  queueMicrotask(() => {
    if (!listeners.has(notify)) return;
    if (initialFailure === kind) fail();
    else notify();
  });
  return () => { listeners.delete(notify); };
}

window.addEventListener('confirm-archive-from-server', () => {
  archiveFromCache = false;
  for (const notify of listeners.keys()) notify();
});

window.addEventListener('complete-archived-exercise', () => {
  archive.exercises.push(exercise(true));
  for (const notify of listeners.keys()) notify();
});
window.addEventListener('complete-draft-without-notification', () => {
  draft.exercises[0] = exercise(true);
});
window.addEventListener('complete-undated-draft', () => {
  undatedDraft.exercises[0] = exercise(true);
  for (const notify of listeners.keys()) notify();
});

window.addEventListener('fail-archived-history', () => {
  for (const listener of listeners.values()) {
    if (listener.kind === 'archive') listener.fail();
  }
});
window.addEventListener('publish-recent-workout', () => {
  markRecentWorkout();
  for (const notify of listeners.keys()) notify();
});
window.addEventListener('publish-active-draft', () => {
  // The undated draft updates only the active query and leaves the history cursor intact.
  sessionsForActivityTests.push({ id: 'resumable-draft', fields: { ...draft,
    ...(archiveFailure ? { date: undefined } : {}),
  } });
  for (const notify of listeners.keys()) notify();
});
