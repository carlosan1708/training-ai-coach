import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, LinearProgress, Skeleton, Stack, Typography } from '@mui/material';
import { POINTS_PER_LEVEL } from '../../lib/workoutPoints';
import type { AvatarId } from '../../lib/trainingAvatar';
import type { AvatarControls } from '../../hooks/useTrainingAvatar';
import TrainingAvatarSelector from '../TrainingAvatarSelector';

export default function WorkoutPointsCard({ total, defaultId, avatarControls }: {
  total: number | null | undefined;
  defaultId: AvatarId;
  avatarControls: AvatarControls;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const level = Math.floor((total ?? 0) / POINTS_PER_LEVEL) + 1;
  const progress = (total ?? 0) % POINTS_PER_LEVEL;
  const progressText = t('workoutPoints.nextLevel', { progress, goal: POINTS_PER_LEVEL, level: level + 1 });
  return <Card component="section" aria-labelledby={titleId} variant="outlined"><CardContent>
    <Stack spacing={1}>
      <Typography id={titleId} component="h2" variant="h6">{t('workoutPoints.title')}</Typography>
      {total === undefined ? <Skeleton variant="rounded" height={48} /> : total === null
        ? <Typography color="text.secondary">{t('workoutPoints.unavailable')}</Typography>
        : <>
          <Stack direction="row" alignItems="baseline" justifyContent="space-between" flexWrap="wrap" gap={1}>
            <Typography variant="h5" fontWeight={750}>{t('workoutPoints.total', { count: total })}</Typography>
            <Typography fontWeight={600}>{t('workoutPoints.level', { level })}</Typography>
          </Stack>
          <LinearProgress variant="determinate" value={progress / POINTS_PER_LEVEL * 100}
            aria-label={t('workoutPoints.progress')} aria-valuetext={progressText} sx={{ height: 8, borderRadius: 2 }} />
          <Typography variant="body2" color="text.secondary">{progressText}</Typography>
        </>}
      <TrainingAvatarSelector total={total} defaultId={defaultId} avatarControls={avatarControls} />
    </Stack>
  </CardContent></Card>;
}
