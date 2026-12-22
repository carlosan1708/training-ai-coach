import { getWorkoutSessionsPage, type RoutineSessionsCursor } from '../firebase/firestore';
import type { RoutineExercise } from '../types/routine';
import { completedLoads, completedMovement, type PreviousExercise } from './exerciseDefaults';
import { compareWorkoutSessionsNewestFirst } from './sessionOrder';

/** One paginated pass for the entire draft, including workouts from archived plans. */
export async function inheritWeights(uid: string, exercises: RoutineExercise[], signal?: AbortSignal) {
  const pending = new Set(exercises.filter(exercise => exercise.duration_sec == null
    && exercise.load_basis && !exercise.load_basis_review_required && !exercise.set_defaults?.length));
  const matches = new Map<RoutineExercise, PreviousExercise>();
  const seen = new Set<string>();
  let cursor: RoutineSessionsCursor | undefined;
  while (pending.size) {
    signal?.throwIfAborted();
    const page = await getWorkoutSessionsPage(uid, cursor);
    signal?.throwIfAborted();
    const sessions = page.sessions.sort(compareWorkoutSessionsNewestFirst);
    for (const exercise of pending) {
      let best = matches.get(exercise);
      for (const session of sessions) {
        if (best && compareWorkoutSessionsNewestFirst(session, best.session) >= 0) break;
        const previous = completedMovement(exercise, session);
        if (previous) {
          best = { session, exercise: previous };
          matches.set(exercise, best);
          break;
        }
      }
      // The last date can span several pages ordered by document ID.
      if (best && page.cursor && best.session.date > page.cursor.date) pending.delete(exercise);
    }
    if (!page.hasMore || !page.cursor) break;
    // Never keep reading the same page or use incomplete history to guess a load.
    const key = JSON.stringify([page.cursor.date, page.cursor.id]);
    if (seen.has(key)) throw new Error('Workout history cursor repeated');
    seen.add(key);
    cursor = page.cursor;
  }
  return exercises.map(exercise => {
    const match = matches.get(exercise);
    if (!match) return exercise;
    const previous = match.exercise;
    const loads = completedLoads(previous);
    return {
      ...exercise,
      defaults_session_id: match.session.id,
      weight_kg: loads[0].weight_kg,
      set_defaults: Array.from({ length: exercise.sets }, (_, index) => ({
        reps: exercise.reps, weight_kg: (loads[index] ?? loads.at(-1)!).weight_kg,
      })),
      ...(previous.weight_unit ? { weight_unit: previous.weight_unit,
        weight_unit_override: Boolean(previous.weight_unit_override) } : {}),
    };
  });
}
