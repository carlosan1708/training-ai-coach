import type { Routine, RoutineExercise, SessionExercise, WorkoutSession } from '../types/routine';
import { sessionMatchesDay } from './exerciseDefaults';
import { compatibleLoadBasis, isRecordedLoadConfirmed } from './loadBasis';
import { routineProgressChoices } from './routineProgress';
import { compareWorkoutSessionsNewestFirst } from './sessionOrder';
import { findSessionExercise } from './workout';
import { shiftDateKey } from './dates';

type Advice = 'weight' | 'reps';

function fulfilledTargets(record: SessionExercise, configured: RoutineExercise): boolean {
  const targets = Math.max(record.target_sets, configured.sets);
  return targets > 0 && record.sets.length >= targets && record.sets.slice(0, targets).every(set =>
    set.done && set.duration_sec == null && Number.isInteger(set.reps) && set.reps >= Math.max(1, record.target_reps, configured.reps)
    && Number.isFinite(set.weight_kg) && set.weight_kg >= 0
    && set.weight_kg + 0.01 >= (record.target_weight_kg ?? 0));
}

function advise(configured: RoutineExercise, recent: SessionExercise[]): Advice | undefined {
  if (recent.length < 2 || configured.duration_sec != null || configured.load_basis_review_required
    || recent.some(record => record.target_duration_sec != null || record.change === 'decrease'
      || !fulfilledTargets(record, configured) || record.load_basis_review_required
      || (configured.load_basis && record.load_basis && !compatibleLoadBasis(configured, record)))) return;

  const movement = [configured.name, configured.library_id, configured.equipment].filter(Boolean).join(' ');
  if (/assist|asist/i.test(movement)) return;
  const [latest] = recent;
  const load = latest.sets[0].weight_kg;
  if (!recent.every(record => record.sets.slice(0, Math.max(configured.sets, record.target_sets))
    .every(set => load === 0 ? set.weight_kg === 0 : set.weight_kg > 0 && Math.abs(set.weight_kg - load) < 0.01))) return;
  if (load > 0 && recent.every(record => isRecordedLoadConfirmed(record) && compatibleLoadBasis(latest, record))) return 'weight';
  if (load === 0 && /body[ -]?(only|weight)|peso corporal|push[ -]?ups?|flexiones|sit[ -]?ups?|crunch/i.test(movement)) return 'reps';
}

/** Require a workout in the last seven days and a second comparable workout in the last three weeks. */
export function weeklyProgression(routine: Routine, sessions: WorkoutSession[], today: string, dayId?: string) {
  const days = routine.days?.length ? routine.days : [{ id: undefined, name: '', exercises: routine.exercises }];
  const day = days.find(candidate => candidate.id === dayId);
  if (!day) return [];
  const weekStart = shiftDateKey(today, -6);
  const comparisonStart = shiftDateKey(today, -20);
  const completed = sessions.filter(session => session.status === 'completed' && session.date >= comparisonStart
    && session.date <= today && sessionMatchesDay(routine, session, day.id)).sort(compareWorkoutSessionsNewestFirst);
  const choices = routineProgressChoices(day.exercises, completed).filter(choice => !choice.historical);
  return day.exercises.map((configured, index) => {
    const identity = choices[index];
    const reviewed = new Map<string, SessionExercise>();
    for (const session of completed) {
      if (reviewed.has(session.date)) continue;
      if (!reviewed.size && session.date < weekStart) break;
      const record = findSessionExercise(session, configured.name, {
        ...identity,
        movementNames: identity.movementNames ?? [configured.name, ...(identity.previousNames ?? [])],
        movementLibraryId: configured.library_id,
      });
      if (!record) continue;
      if (record.routine_defaults_excluded || record.targets_revision !== configured.targets_revision) break;
      reviewed.set(session.date, record);
      if (reviewed.size === 2) break;
    }
    return advise(configured, [...reviewed.values()]);
  });
}
