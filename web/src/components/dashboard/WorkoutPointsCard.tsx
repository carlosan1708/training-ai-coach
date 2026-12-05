import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, LinearProgress, Skeleton, Stack, Typography } from '@mui/material';
import { POINTS_PER_LEVEL } from '../../lib/workoutPoints';
import { effectiveAvatarLevel, isAvatarId, type AvatarId, type AvatarPreference } from '../../lib/trainingAvatar';
import TrainingAvatar from './TrainingAvatar';

export default function WorkoutPointsCard({ total, defaultId, avatarPreference }: {
  total: number | null | undefined;
  defaultId: AvatarId;
  avatarPreference?: AvatarPreference;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const level = Math.floor((total ?? 0) / POINTS_PER_LEVEL) + 1;
  const progress = (total ?? 0) % POINTS_PER_LEVEL;
  const progressText = t('workoutPoints.nextLevel', { progress, goal: POINTS_PER_LEVEL, level: level + 1 });
  const avatarId = isAvatarId(avatarPreference?.avatar_id) ? avatarPreference.avatar_id : defaultId;
  const avatarLevel = effectiveAvatarLevel(total, avatarPreference);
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
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'stretch', sm: 'center' }} spacing={2}>
        <TrainingAvatar avatar_id={avatarId} level={avatarLevel} />
        <Typography fontWeight={600}>{t('trainingAvatar.level', { level: avatarLevel })}</Typography>
      </Stack>
    </Stack>
  </CardContent></Card>;
}
