import demos from './exerciseDemos.json' with { type: 'json' };
import spanishNames from './exerciseNames.es.json' with { type: 'json' };

// Local catalog with stable free-exercise-db IDs, additional variations and licensed demos.
export interface LibraryExercise {
  id: string;
  name: string;
  force?: string | null;
  level?: string;
  mechanic?: string | null;
  equipment?: string | null;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  instructions: string[];
  category?: string;
  images: string[]; // relative paths like "3_4_Sit-Up/0.jpg"
}

const DB_URL = '/exercise-library.json';
const demoIds: Readonly<Record<string, number>> = demos;
export const demoId = (images?: string[]) => {
  const path = images?.[0] ?? '';
  const local = /^demos\/(\d+)\.jpg$/.exec(path);
  const id = demoIds[path.split('/')[0]];
  return local ? Number(local[1]) : typeof id === 'number' ? id : undefined;
};
const IMAGE_BASE =
  'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';

export const exerciseImageUrl = (relativePath: string) =>
  /^demos\/\d+\.jpg$/.test(relativePath) ? `/${relativePath}` : `${IMAGE_BASE}${relativePath}`;

let cache: LibraryExercise[] | null = null;
let pending: Promise<LibraryExercise[]> | null = null;

export const loadExerciseLibrary = (): Promise<LibraryExercise[]> => {
  if (cache) return Promise.resolve(cache);
  if (!pending) {
    pending = fetch(DB_URL)
      .then((r) => {
        if (!r.ok) throw new Error(`exercise db fetch failed: ${r.status}`);
        return r.json() as Promise<LibraryExercise[]>;
      })
      .then((list) => {
        cache = list;
        return list;
      })
      .catch((err) => {
        pending = null; // allow retry on next call
        throw err;
      });
  }
  return pending;
};

const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const translations: Readonly<Record<string, string>> = spanishNames;
const legacyTranslations = new Map(Object.entries(translations).map(([id, name]) => [normalize(id), name]));
const catalogNameAliases: Readonly<Record<string, readonly string[]>> = {
  Incline_Dumbbell_Press: ['Incline Dumbbell Bench Press', 'Dumbbell Incline Bench Press'],
};
const catalogIdsByAlias = new Map(Object.entries(catalogNameAliases)
  .flatMap(([id, names]) => names.map(name => [normalize(name), id] as const)));
const spanishTerms: Readonly<Record<string, string>> = {
  abdominals: 'abdominales', abductors: 'abductores', adductors: 'aductores', biceps: 'bíceps', calves: 'pantorrillas',
  chest: 'pecho', 'upper chest': 'pectoral superior', 'lower chest': 'pectoral inferior', back: 'espalda',
  forearms: 'antebrazos', glutes: 'glúteos', hamstrings: 'isquiotibiales', lats: 'dorsales',
  'lower back': 'lumbares', 'middle back': 'espalda media', neck: 'cuello', quadriceps: 'cuádriceps', shoulders: 'hombros',
  traps: 'trapecios', triceps: 'tríceps', bands: 'bandas', barbell: 'barra', 'body only': 'peso corporal', cable: 'polea',
  dumbbell: 'mancuerna', 'exercise ball': 'pelota de ejercicio', 'e-z curl bar': 'barra Z', 'foam roll': 'rodillo de espuma',
  kettlebells: 'pesas rusas', machine: 'máquina', 'medicine ball': 'balón medicinal', other: 'otro',
  beginner: 'principiante', intermediate: 'intermedio', expert: 'avanzado',
};
const aliases: Readonly<Record<string, readonly string[]>> = {
  Machine_Bench_Press: ['Machine Chest Press', 'Seated Machine Chest Press', 'Press de pecho en máquina'],
  Dumbbell_Shoulder_Press: ['Seated Dumbbell Shoulder Press', 'Seated DB Overhead Press', 'Press de hombros sentado con mancuernas'],
  'Close-Grip_Barbell_Bench_Press': ['Close-Grip Bench Press', 'Close Grip Barbell Press', 'Press banca cerrado'],
  Thigh_Abductor: ['Hip Abduction Machine', 'Seated Hip Abduction', 'Machine Hip Abductor'],
  Thigh_Adductor: ['Hip Adduction Machine', 'Seated Hip Adduction', 'Machine Hip Adductor'],
  'Lying_T-Bar_Row': ['Chest Supported T Bar Row', 'Supported T-Bar Row'],
  Arnold_Dumbbell_Press: ['Arnold Press', 'Seated Arnold Press', 'Seated Dumbbell Arnold Press'],
  Cable_Crossover: ['Cable Fly', 'Cable Chest Fly', 'Standing Cable Fly', 'Standing Cable Chest Fly', 'Aperturas en polea'],
  Cable_Rope_Overhead_Triceps_Extension: ['Overhead Cable Triceps Extension'],
  Front_Barbell_Squat: ['Front Squat', 'Sentadilla frontal'],
  Neutral_Grip_Lat_Pulldown: ['Neutral Grip Pulldown', 'Neutral Grip Cable Lat Pulldown'],
  Hyperextensions_Back_Extensions: ['Back Extension', 'Hyperextension', '45 Degree Back Extension', 'Extensión lumbar en banco'],
  Pull_Through: ['Cable Pull Through', 'Cable Rope Pull Through'],
  Machine_Shoulder_Military_Press: ['Machine Shoulder Press', 'Seated Machine Shoulder Press', 'Machine Overhead Press'],
  Preacher_Curl: ['EZ Bar Preacher Curl', 'EZ Preacher Curl', 'Curl predicador con barra Z'],
  'EZ-Bar_Skullcrusher': ['Lying EZ Bar Triceps Extension', 'EZ Bar Skull Crusher'],
  Lean_Away_Cable_Lateral_Raise: ['Leaning Cable Lateral Raise', 'Single Arm Lean Away Cable Lateral Raise'],
  Bayesian_Cable_Curl: ['Bayesian Curl', 'Single Arm Bayesian Cable Curl', 'Behind the Back Cable Curl'],
  Cable_One_Arm_Tricep_Extension: ['Single Arm Cable Triceps Extension', 'Single Arm Cable Pushdown', 'One Arm Cable Triceps Pushdown'],
  Single_Arm_Overhead_Cable_Triceps_Extension: ['One Arm Cable Overhead Triceps Extension'],
  Standing_Biceps_Cable_Curl: ['Cable Biceps Curl', 'Standing Cable Curl'],
  Barbell_Squat: ['Barbell Back Squat', 'Back Squat', 'sentadilla trasera'],
  Barbell_Deadlift: ['Conventional Deadlift', 'Deadlift', 'peso muerto convencional'],
  Barbell_Hip_Thrust: ['Hip thrust', 'hip thrust con barra'],
  Romanian_Deadlift: ['Barbell Romanian Deadlift', 'Barbell RDL', 'RDL'],
  Dumbbell_Romanian_Deadlift: ['Dumbbell RDL', 'DB RDL', 'rumano con mancuernas'],
  'Barbell_Bench_Press_-_Medium_Grip': ['Barbell Bench Press', 'Bench Press', 'Flat Barbell Bench Press', 'press banca plano'],
  'Barbell_Incline_Bench_Press_-_Medium_Grip': ['Incline Barbell Bench Press', 'Incline Bench Press', 'Incline Barbell Press'],
  Dumbbell_Bench_Press: ['Flat Dumbbell Press', 'Flat Dumbbell Bench Press'],
  'Wide-Grip_Lat_Pulldown': ['Lat Pulldown', 'Lat Pull Down', 'Jalón al pecho', 'jalón dorsal'],
  Seated_Cable_Rows: ['Seated Cable Row', 'Cable Row', 'Remo en polea baja', 'remo bajo'],
  Bent_Over_Barbell_Row: ['Barbell Row', 'Bent Over Row', 'Barbell Bent Over Row'],
  'One-Arm_Dumbbell_Row': ['Single Arm Dumbbell Row', 'Dumbbell Row', 'remo con mancuerna'],
  Standing_Military_Press: ['Overhead Press', 'Barbell Overhead Press', 'Standing Barbell Overhead Press', 'Standing Overhead Press', 'OHP', 'press militar'],
  Side_Lateral_Raise: ['Dumbbell Lateral Raise', 'Dumbbell Lateral Raises', 'Lateral Raises', 'vuelos laterales'],
  Single_Arm_Cable_Lateral_Raise: ['Cable Lateral Raise', 'One Arm Cable Lateral Raise'],
  Low_Cable_Crossover: ['Low to High Cable Fly', 'Low Cable Fly'],
  Leverage_Incline_Chest_Press: ['Incline Machine Chest Press', 'Machine Incline Press'],
  Reverse_Machine_Flyes: ['Reverse Pec Deck', 'Machine Rear Delt Fly', 'pájaros en máquina'],
  Butterfly: ['Pec Deck', 'Machine Chest Fly', 'aperturas en máquina'],
  Dumbbell_Bicep_Curl: ['Dumbbell Biceps Curl', 'Dumbbell Curl'],
  Hammer_Curls: ['Hammer Curl', 'Dumbbell Hammer Curl'],
  Face_Pull: ['Cable Face Pull', 'Face Pulls', 'jalón a la cara'],
  Triceps_Pushdown: ['Cable Triceps Pushdown', 'Cable Pushdown', 'Tricep Pushdown'],
  'Triceps_Pushdown_-_Rope_Attachment': ['Rope Triceps Pushdown', 'Triceps Rope Pushdown', 'Rope Pushdown'],
  Leg_Extensions: ['Leg Extension', 'Machine Leg Extension', 'Extensión de piernas'],
  Lying_Leg_Curls: ['Lying Leg Curl', 'Prone Leg Curl', 'Curl femoral tumbado'],
  Seated_Leg_Curl: ['Seated Hamstring Curl', 'Curl de piernas sentado'],
  Standing_Calf_Raises: ['Standing Calf Raise', 'elevaciones de gemelos de pie'],
  Pullups: ['Pull Up', 'Pull Ups', 'dominada'],
  'Chin-Up': ['Chin Ups', 'dominadas supinas'],
  Butt_Lift_Bridge: ['Glute Bridge', 'puente de glúteos'],
  Side_Bridge: ['Side Plank'],
  Bicycling_Stationary: ['Stationary Bike', 'Exercise Bike'],
  Rowing_Stationary: ['Rowing Machine', 'remo indoor'],
  Walking_Treadmill: ['caminadora', 'caminata en cinta', 'caminar en cinta', 'cinta de correr', 'treadmill walking'],
  Running_Treadmill: ['correr en caminadora', 'correr en cinta', 'trotadora', 'treadmill running'],
  Plank: ['plancha abdominal', 'abdominal isométrico', 'forearm plank'],
  Pushups: ['flexiones', 'lagartijas', 'push ups', 'push up', 'pushup'],
  Split_Squat_with_Dumbbells: [
    'Bulgarian split squat', 'Bulgarian squat', 'Bulgarian squad', 'sentadilla búlgara', 'squat búlgaro',
    'rear foot elevated split squat', 'Dumbbell Bulgarian Split Squat', 'Bulgarian Split Squat with Dumbbells',
  ],
  'Smith_Single-Leg_Split_Squat': ['Bulgarian split squat Smith', 'Smith Bulgarian split squat'],
};

/** Resolve known legacy catalog mistakes without changing the stored workout. */
export function recordedLibraryId(exercise: { name: string; library_id?: string }) {
  if (exercise.library_id !== 'Dumbbell_Bench_Press') return exercise.library_id;
  return catalogIdsByAlias.get(normalize(exercise.name)) ?? exercise.library_id;
}

export function exerciseDisplayName(name: string, language?: string, libraryId?: string) {
  if (!language?.startsWith('es')) return name;
  const normalizedName = normalize(name);
  // A known equivalent name can correct an older fuzzy catalog match.
  const translatedId = catalogIdsByAlias.get(normalizedName) ?? libraryId;
  return (translatedId ? translations[translatedId] : legacyTranslations.get(normalizedName)) ?? name;
}

export const exerciseTerm = (term: string, language?: string) =>
  language?.startsWith('es') ? spanishTerms[term.toLowerCase()] ?? term : term;

export function suggestedExerciseDuration(name: string, category?: string): number | undefined {
  const key = normalize(name);
  if (category === 'cardio' || /\b(treadmill|elliptical|stationary bike|caminadora|trotadora|eliptica|bicicleta estatica)\b/.test(key)
    || /\b(cinta de correr|caminar en cinta|correr en cinta)\b/.test(key)) return 300;
  if (!/\b(shoulder taps|push ?ups?|rows?|crunches|jacks|twists|rotations?|raises?)\b/.test(key)
    && /\b(plank|plancha|hold|isometric|isometrico|wall sit|dead hang)\b/.test(key)) return 30;
  return undefined;
}

const names = new WeakMap<LibraryExercise, string[]>();
function searchableNames(exercise: LibraryExercise) {
  const existing = names.get(exercise);
  if (existing) return existing;
  const values = [exercise.name, translations[exercise.id], ...(catalogNameAliases[exercise.id] ?? []), ...(aliases[exercise.id] ?? [])]
    .filter(Boolean).map(normalize);
  names.set(exercise, values);
  return values;
}

const muscleGroups: Record<string, string[]> = {
  chest: ['pectoral', 'pectorales'],
  lats: ['espalda', 'back'], 'middle back': ['espalda', 'back'], 'lower back': ['espalda', 'back'],
  quadriceps: ['piernas', 'legs'], hamstrings: ['piernas', 'legs', 'femorales'],
  calves: ['piernas', 'legs', 'gemelos'], glutes: ['piernas', 'legs'],
  biceps: ['brazos', 'arms'], triceps: ['brazos', 'arms'], shoulders: ['deltoides'],
  abdominals: ['core', 'abs'],
};

/** Search by exercise name, target muscle or equipment in either language. */
export const searchExercises = (
  list: LibraryExercise[],
  rawQuery: string,
  max = 30
): LibraryExercise[] => {
  const q = normalize(rawQuery);
  if (!q) return list.slice(0, max);
  const words = q.split(' ').filter(word => !['de', 'en', 'con', 'la', 'el', 'the', 'with', 'on'].includes(word));

  const scored: { ex: LibraryExercise; score: number }[] = [];
  for (const ex of list) {
    const muscles = ex.primaryMuscles.flatMap(muscle =>
      [muscle, exerciseTerm(muscle, 'es'), ...(muscleGroups[muscle] ?? [])]).map(normalize);
    if (muscles.includes('chest') && (/incline/i.test(ex.name) || ex.id === 'Low_Cable_Crossover')) {
      muscles.push('upper chest', 'pecho superior', 'pectoral superior');
    }
    const equipment = ex.equipment ? [ex.equipment, exerciseTerm(ex.equipment, 'es')].map(normalize) : [];
    const metadata = [...muscles, ...equipment, ex.category].join(' ');
    // "Pecho" targets chest before incidental wording such as "jalón al pecho".
    const muscleScore = muscles.includes(q) ? 90 : 0;
    const score = Math.max(muscleScore, ...searchableNames(ex).map(name => {
      if (name === q) return 100;
      if (name.startsWith(q)) return 80;
      if (name.includes(q)) return 60;
      if (!words.length || !words.every(word => name.includes(word) || metadata.includes(word))) return 0;
      return 20 + words.filter(word => name.includes(word)).length * 5;
    }));
    if (score > 0) scored.push({ ex, score });
  }
  scored.sort((a, b) => b.score - a.score
    || Number(!!demoId(b.ex.images)) - Number(!!demoId(a.ex.images))
    || a.ex.name.length - b.ex.name.length);
  return scored.slice(0, max).map((s) => s.ex);
};

// Automatic media attachment needs stronger evidence than a picker search.
// A partial substring such as "squat" must not turn an unknown variant into another movement.
const movementKey = (name: string) => normalize(name)
  .replace(/\b(?:per|each) (?:side|arm|leg)\b$|\bpor (?:lado|brazo|pierna)\b$/, '')
  .replace(/\bpressdowns?\b/g, 'pushdown').replace(/\btricep\b/g, 'triceps')
  .replace(/\b(?:flies|flyes|flye)\b/g, 'fly').replace(/\b(?:single|one) arm\b/g, 'one arm')
  .replace(/\bdb\b/g, 'dumbbell').replace(/\bbb\b/g, 'barbell').replace(/\brdl\b/g, 'romanian deadlift')
  .replace(/\b(curl|raise|row|fly|extension|lunge|squat|press|pulldown|pushdown)(?:s|es)\b/g, '$1')
  .split(' ').filter(word => word && !['with', 'the', 'de', 'con', 'en'].includes(word)).sort().join(' ');

function indexLibrary(list: LibraryExercise[]) {
  const direct = new Map<string, LibraryExercise>();
  const variants = new Map<string, LibraryExercise | null>();
  for (const exercise of list) {
    direct.set(normalize(exercise.name), exercise);
    direct.set(normalize(exercise.id), exercise);
    for (const name of searchableNames(exercise)) {
      const key = movementKey(name);
      variants.set(key, variants.has(key) && variants.get(key) !== exercise ? null : exercise);
    }
  }
  return { direct, variants };
}

const indexes = new WeakMap<LibraryExercise[], ReturnType<typeof indexLibrary>>();
export const matchExercise = (list: LibraryExercise[], rawName: string): LibraryExercise | null => {
  const q = normalize(rawName);
  if (!q) return null;
  let index = indexes.get(list);
  if (!index) {
    index = indexLibrary(list);
    indexes.set(list, index);
  }
  return index.direct.get(q) ?? index.variants.get(movementKey(q)) ?? null;
};
