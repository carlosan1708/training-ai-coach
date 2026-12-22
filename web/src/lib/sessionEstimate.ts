import type { RoutineExercise } from '../types/routine';

// Same time budget as functions/lib/training_plan.py. Only current prescriptions enter the estimate.
export function sessionEstimate(exercises: RoutineExercise[], targetMinutes?: number, limitMinutes = targetMinutes, minimumMinutes?: number) {
  const warmup = exercises.length ? 300 : 0;
  const transitions = Math.max(0, exercises.length - 1) * 60;
  let work = 0;
  let rest = 0;
  for (const exercise of exercises) {
    work += exercise.sets * (exercise.duration_sec ?? Math.max(30, exercise.reps * 3));
    rest += Math.max(0, exercise.sets - 1) * (exercise.rest_sec ?? 90);
  }
  const total = warmup + work + transitions + rest;
  const target = targetMinutes ? targetMinutes * 60 : undefined;
  return { warmup, transitions, work, rest, total,
    short: minimumMinutes != null ? total < minimumMinutes * 60 : target != null && total < target - Math.min(300, target / 10),
    over: limitMinutes != null && total > limitMinutes * 60 };
}
