/**
 * Typed wrappers around the Cloud Functions. In demo mode each call is
 * answered locally (see src/demo/ai.ts) after a short delay, so the whole
 * app works without Firebase or OpenAI credentials.
 */
import { httpsCallable } from 'firebase/functions';
import { functions } from './config';
import { isDemoMode, demoDelay } from '../demo';
import { withDemoDbLock } from '../demo/db';
import * as demoAi from '../demo/ai';
import type { ExerciseLogEntry, BodyCompositionReport, MealAnalysis } from '../types/log';
import type { GeneratedRoutine, RoutineExercise, SessionPlan, TrainingPlanMeasurement, TrainingPlanMeasurementSource, TrainingPlanPreferences } from '../types/routine';
import type { WeeklyReport } from '../types/report';
import type { ChatMemoryStatus } from '../types/coachMemory';

type Result<T> = Promise<{ data: T }>;

const call = <In, Out>(name: string, demo: (data: In) => Out | Promise<Out>, timeout?: number) =>
  async (data: In): Result<Out> => {
    if (isDemoMode()) {
      await demoDelay();
      return { data: await demo(data) };
    }
    const fn = httpsCallable<In, Out>(functions, name, timeout ? { timeout } : undefined);
    return fn(data);
  };

export const chatFn = call<
  { message: string; sessionId: string },
  { reply: string; memory_status?: ChatMemoryStatus }
>('chat', ({ message }) => demoAi.chat(message));

export const parseExercisePhotoFn = call<
  { imageData: string; mimeType: string },
  { exercises: ExerciseLogEntry[] }
>('parse_exercise_photo', () => demoAi.parseExercisePhoto());

export const parseBodyCompositionReportFn = call<
  { imageData: string; mimeType: string },
  { report: BodyCompositionReport; summary?: string }
>('parse_body_composition_report', () => demoAi.parseBodyCompositionReport());

export const extractMealPlanContentFn = call<
  { imageData?: string; mimeType?: string; textContent?: string },
  { content: Record<string, unknown> }
>('extract_meal_plan_content', () => demoAi.extractMealPlanContent());

export type PlanResult = { routine: GeneratedRoutine; measurements?: TrainingPlanMeasurement[]; measurement_sources?: TrainingPlanMeasurementSource[] };
// Allow a full 10-minute generation plus delivery time. Cancellation has its own shorter timeout.
export const generateRoutineFn = call<
  { focus: string; notes?: string; plan?: TrainingPlanPreferences; request_id?: string }, PlanResult
>('generate_routine', ({ focus, plan }) => plan ? demoAi.generateTrainingPlan(focus, plan) : demoAi.generateRoutine(focus), 630_000);

export const cancelPlanFn = call<{ request_id: string; cancel_generation: true }, { cancelled: boolean }>(
  'generate_routine', () => ({ cancelled: true }), 20_000);

export const dismissPlanFn = call<{ request_id: string; dismiss_draft: true }, { dismissed: boolean }>(
  'generate_routine', () => ({ dismissed: true }));

export interface PlanSessionRequest {
  routine: { name: string; exercises: RoutineExercise[] };
  recentSessions: {
    date: string;
    exercises: (import('../types/routine').LoadConvention & { name: string; sets: { reps: number; weight_kg: number; done: boolean }[] })[];
  }[];
}

export const planWorkoutSessionFn = call<PlanSessionRequest, { plan: SessionPlan }>(
  'plan_workout_session',
  ({ routine, recentSessions }) => demoAi.planWorkoutSession(routine, recentSessions)
);

export interface ExerciseAlternative {
  substitution: RoutineExercise;
  reason: string;
}

export const substituteExerciseFn = call<
  { substitution: { exercise: RoutineExercise; reason: string; count: number } },
  { alternatives: ExerciseAlternative[] } | ExerciseAlternative
>('plan_workout_session', ({ substitution }) => demoAi.substituteExercise(substitution));

export const generateWeeklyReportFn = call<Record<string, never>, { report: WeeklyReport }>(
  'generate_weekly_report',
  () => withDemoDbLock(demoAi.generateWeeklyReport)
);

// Meal photo analysis is a real-backend-only feature — no demo simulation.
export const analyzeMealPhotoFn = async (
  data: { imageData: string; mimeType: string }
): Result<{ meal: MealAnalysis }> => {
  if (isDemoMode()) {
    throw new Error('Meal photo analysis is only available in the full app.');
  }
  const fn = httpsCallable<{ imageData: string; mimeType: string }, { meal: MealAnalysis }>(
    functions,
    'analyze_meal_photo'
  );
  return fn(data);
};
