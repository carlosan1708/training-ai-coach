import type { Routine, RoutineExercise, SessionExercise, WorkoutSession } from '../types/routine';
import { sessionMatchesDay } from './exerciseDefaults';
import { compatibleLoadBasis, isRecordedLoadConfirmed } from './loadBasis';
import { routineProgressChoices } from './routineProgress';
import { compareWorkoutSessionsNewestFirst } from './sessionOrder';
import { findSessionExercise } from './workout';

type Advice = 'weight' | 'reps' | 'hold' | 'insufficient';

function fulfilledTargets(record: SessionExercise, configured: RoutineExercise): boolean {
  const targets = Math.max(record.target_sets, configured.sets);
  return targets > 0 && record.sets.length >= targets && record.sets.slice(0, targets).every(set =>
    set.done && Number.isInteger(set.reps) && set.reps >= Math.max(1, record.target_reps, configured.reps)
    && Number.isFinite(set.weight_kg) && set.weight_kg >= 0
    && set.weight_kg + 0.01 >= (record.target_weight_kg ?? 0));
}

function advise(configured: RoutineExercise, recent: SessionExercise[]): Advice {
  const [latest, previous] = recent;
  if (!latest) return 'insufficient';
  if (!fulfilledTargets(latest, configured) || (previous && !fulfilledTargets(previous, configured))) return 'hold';
  if (configured.load_basis_review_required || recent.some(record => record.load_basis_review_required
    || (configured.load_basis && record.load_basis && !compatibleLoadBasis(configured, record)))) return 'hold';

  // Increasing recorded assistance would make these movements easier.
  const assisted = /assist|asist/i.test([configured.name, configured.library_id, configured.equipment].filter(Boolean).join(' '));
  const load = latest.sets[0].weight_kg;
  if (previous && load > 0 && !assisted && recent.every(record => isRecordedLoadConfirmed(record)
    && compatibleLoadBasis(latest, record)
    && record.sets.slice(0, Math.max(configured.sets, record.target_sets)).every(set => Math.abs(set.weight_kg - load) < 0.01))) return 'weight';
  return 'reps';
}

/** Read completed prescriptions as recorded. Match current movements without changing any documents. */
export function weeklyProgression(routine: Routine, sessions: WorkoutSession[]) {
  const days = routine.days?.length ? routine.days : [{ id: undefined, name: '', exercises: routine.exercises }];
  return days.flatMap(day => {
    const completed = sessions.filter(session => session.status === 'completed' && sessionMatchesDay(routine, session, day.id))
      .sort(compareWorkoutSessionsNewestFirst);
    const choices = routineProgressChoices(day.exercises, completed).filter(choice => !choice.historical);
    return day.exercises.map((configured, index) => {
      const identity = choices[index];
      const reviewed = new Map<string, SessionExercise>();
      for (const session of completed) {
        if (reviewed.has(session.date)) continue;
        const record = findSessionExercise(session, configured.name, {
          ...identity,
          movementNames: identity.movementNames ?? [configured.name, ...(identity.previousNames ?? [])],
          movementLibraryId: configured.library_id,
        });
        if (!record || record.routine_defaults_excluded || record.targets_revision !== configured.targets_revision) continue;
        reviewed.set(session.date, record);
        if (reviewed.size === 2) break;
      }
      return { key: `${day.id ?? routine.id}:${identity.key}`, day: day.name, exercise: configured.name, advice: advise(configured, [...reviewed.values()]) };
    });
  });
}
