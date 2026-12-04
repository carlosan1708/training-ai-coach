import type { SessionExercise } from '../types/routine';

export const POINTS_PER_EXERCISE = 5;
export const POINTS_PER_LEVEL = 100;

export const hasCompletedExercise = (exercise: SessionExercise) =>
  !!exercise.sets?.length && exercise.sets.every(set => set.done);

export const earnsExercisePoints = (exercise: SessionExercise) =>
  exercise.exercise_substitution?.role !== 'retained' && hasCompletedExercise(exercise);

export const workoutPoints = (exercises: SessionExercise[] = []) =>
  exercises.filter(earnsExercisePoints).length * POINTS_PER_EXERCISE;
