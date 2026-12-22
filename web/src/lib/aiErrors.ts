/** Recognize safe server reason codes without exposing provider details. */
function hasReason(error: unknown, reason: string): boolean {
  if (!error || typeof error !== 'object') return false;
  const details = (error as { details?: unknown }).details;
  return !!details && typeof details === 'object'
    && (details as { reason?: unknown }).reason === reason;
}

export const isQaAiPaused = (error: unknown) => hasReason(error, 'QA_AI_PAUSED');
export const isDemoChatLimit = (error: unknown) => hasReason(error, 'QA_MANUAL_CHAT_LIMIT');
export const isWeeklyAiLimit = (error: unknown) => hasReason(error, 'AI_WEEKLY_BUDGET');

export function planGenerationError(error: unknown) {
  if (isQaAiPaused(error)) return 'redesign.qa.aiPaused';
  if (isWeeklyAiLimit(error)) return 'chat.weeklyAiLimit';
  if (hasReason(error, 'PLAN_REQUIREMENTS')) return 'trainingPlan.requirementsError';
  const code = (error as { code?: string } | null)?.code;
  if (code === 'functions/unavailable' || code === 'functions/deadline-exceeded') return 'trainingPlan.serviceError';
  return 'routines.generateError';
}
