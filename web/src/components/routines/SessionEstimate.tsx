import { Box, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { sessionEstimate } from '../../lib/sessionEstimate';
import type { RoutineExercise } from '../../types/routine';

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export default function SessionEstimate({ exercises, minutes, target, minimum, volumeFirst }: {
  exercises: RoutineExercise[]; minutes?: number; target?: number; minimum?: number; volumeFirst?: boolean;
}) {
  const { t } = useTranslation();
  if (!exercises.length) return null;
  const estimate = sessionEstimate(exercises, volumeFirst ? undefined : target ?? minutes, minutes, minimum);
  return <Box>
    <Typography fontWeight={650} variant="body2" aria-live="polite">
      {t('trainingPlan.estimate', { time: clock(estimate.total) })}
    </Typography>
    {volumeFirst && <Typography variant="body2">
      {t('trainingPlan.sessionSets', { count: exercises.reduce((sum, exercise) => sum + exercise.sets, 0) })}
    </Typography>}
    <Typography variant="caption" component="div" color="text.secondary">
      {t('trainingPlan.breakdown', { warmup: clock(estimate.warmup), work: clock(estimate.work),
        rest: clock(estimate.rest), changes: clock(estimate.transitions) })}
    </Typography>
    {(estimate.short || estimate.over) && <Typography color="warning.dark" variant="body2">
      {t(estimate.over ? 'trainingPlan.overTime' : 'trainingPlan.underTime')}
    </Typography>}
  </Box>;
}
