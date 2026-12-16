import spanishNames from './exerciseNames.es.json';

/**
 * Free, open-source exercise demo library (yuhonas/free-exercise-db, public domain).
 * ~870 exercises, each with two photo frames that we animate like a GIF.
 */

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

const DB_URL =
  'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/dist/exercises.json';
const IMAGE_BASE =
  'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';

export const exerciseImageUrl = (relativePath: string) => `${IMAGE_BASE}${relativePath}`;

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
  Walking_Treadmill: ['caminadora caminata en cinta caminar en cinta cinta de correr treadmill walking'],
  Running_Treadmill: ['correr en caminadora correr en cinta trotadora cinta de correr treadmill running'],
  Plank: ['plancha abdominal abdominal isométrico plank'],
  Pushups: ['flexiones lagartijas push ups'],
  Split_Squat_with_Dumbbells: [
    'Bulgarian split squat', 'Bulgarian squat', 'Bulgarian squad', 'sentadilla búlgara', 'squat búlgaro',
    'rear foot elevated split squat',
  ],
  'Smith_Single-Leg_Split_Squat': ['Bulgarian split squat Smith', 'Smith Bulgarian split squat'],
};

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
  if (!/\b(push ?ups?|rows?|crunches|jacks|twists|rotations?|raises?)\b/.test(key)
    && /\b(plank|plancha|hold|isometric|isometrico|wall sit|dead hang)\b/.test(key)) return 30;
  return undefined;
}

const searchableNames = (exercise: LibraryExercise) =>
  [exercise.name, translations[exercise.id], ...(catalogNameAliases[exercise.id] ?? []), ...(aliases[exercise.id] ?? [])]
    .filter(Boolean).map(normalize);

/** Simple ranked substring/word search for the picker UI. */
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
    const muscles = normalize(ex.primaryMuscles.flatMap(muscle => [muscle, exerciseTerm(muscle, 'es')]).join(' '));
    const score = Math.max(...searchableNames(ex).map(name => {
      if (name === q) return 100;
      if (name.startsWith(q)) return 80;
      if (name.includes(q)) return 60;
      const hits = words.filter(word => name.includes(word)).length;
      return (hits && hits === words.length ? 40 + hits : hits * 5) + (muscles.includes(q) ? 10 : 0);
    }));
    if (score > 0) scored.push({ ex, score });
  }
  scored.sort((a, b) => b.score - a.score || a.ex.name.length - b.ex.name.length);
  return scored.slice(0, max).map((s) => s.ex);
};

// Common synonyms so AI-generated names match library naming
const SYNONYMS: Record<string, string> = {
  db: 'dumbbell',
  bb: 'barbell',
  ohp: 'shoulder press',
  rdl: 'romanian deadlift',
  lat: 'lat',
  pullup: 'pullup',
  'pull up': 'pullup',
  'chin up': 'chin up',
  'push up': 'pushups',
  pushup: 'pushups',
};

/**
 * Best-effort match of a free-form (AI-generated) exercise name to a library
 * entry, so generated routines get demo images automatically.
 */
export const matchExercise = (
  list: LibraryExercise[],
  rawName: string
): LibraryExercise | null => {
  let q = normalize(rawName);
  for (const [from, to] of Object.entries(SYNONYMS)) {
    q = q.replace(new RegExp(`\\b${from}\\b`, 'g'), to);
  }
  if (!q) return null;
  const words = q.split(' ').filter((w) => w.length > 2);

  let best: LibraryExercise | null = null;
  let bestScore = 0;
  for (const ex of list) {
    const names = searchableNames(ex);
    if (names.includes(q)) return ex;
    const score = Math.max(...names.map(name => {
      const nameWords = new Set(name.split(' '));
      const hits = words.filter(word => nameWords.has(word)).length;
      return (name.includes(q) || q.includes(name) ? 50 : 0) + hits * 10 - Math.abs(name.length - q.length) * 0.1;
    }));
    if (score > bestScore) {
      bestScore = score;
      best = ex;
    }
  }
  // Require at least two word hits (or a strong containment) to avoid bad GIFs
  return bestScore >= 20 ? best : null;
};
