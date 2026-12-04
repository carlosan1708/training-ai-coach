import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Card, CardContent, LinearProgress, Skeleton, Stack, TextField, Typography } from '@mui/material';
import { POINTS_PER_LEVEL } from '../../lib/workoutPoints';
import { avatarCatalog, isAvatarId, isAvatarSuggestion, type AvatarId } from '../../lib/trainingAvatar';
import TrainingAvatar from './TrainingAvatar';
import type { AvatarControls } from './WeeklyAvatarSuggestion';

export default function WorkoutPointsCard({ total, defaultId, avatarControls }: {
  total: number | null | undefined;
  defaultId: AvatarId;
  avatarControls: AvatarControls;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const selectorId = useId();
  const [error, setError] = useState(false);
  const level = Math.floor((total ?? 0) / POINTS_PER_LEVEL) + 1;
  const progress = (total ?? 0) % POINTS_PER_LEVEL;
  const progressText = t('workoutPoints.nextLevel', { progress, goal: POINTS_PER_LEVEL, level: level + 1 });
  const selected = avatarControls.preference?.avatar_id;
  const avatarId = isAvatarId(selected) ? selected : defaultId;
  const avatarLevel = isAvatarSuggestion(avatarControls.preference) ? avatarControls.preference.level : Math.min(10, level);
  const selectAvatar = async (value: string) => {
    if (!isAvatarId(value)) return;
    setError(false);
    try { await avatarControls.save({ avatar_id: value }); }
    catch { setError(true); }
  };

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
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ xs: 'stretch', sm: 'center' }}>
        <TrainingAvatar avatar_id={avatarId} level={avatarLevel} />
        <Stack spacing={1} sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={600}>{t('trainingAvatar.level', { level: avatarLevel })}</Typography>
          <TextField select fullWidth id={selectorId} label={t('trainingAvatar.select')}
            value={isAvatarId(selected) ? selected : ''} disabled={avatarControls.busy}
            onChange={event => void selectAvatar(event.target.value)}
            slotProps={{ inputLabel: { shrink: true }, select: { native: true } }}>
            <option value="" disabled>{t('trainingAvatar.choose')}</option>
            {avatarCatalog.map(avatar => <option key={avatar.id} value={avatar.id}>
              {t(`trainingAvatar.${avatar.style}`, { range: avatar.range })}
            </option>)}
          </TextField>
        </Stack>
      </Stack>
      {error && <Alert severity="error">{t('trainingAvatar.saveError')}</Alert>}
    </Stack>
  </CardContent></Card>;
}
