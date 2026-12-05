import { useId, useState } from 'react';
import { Alert, Stack, TextField, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { avatarCatalog, effectiveAvatarLevel, isAvatarId, type AvatarId } from '../lib/trainingAvatar';
import TrainingAvatar from './dashboard/TrainingAvatar';
import type { AvatarControls } from '../hooks/useTrainingAvatar';

export default function TrainingAvatarSelector({ total, defaultId, avatarControls, stacked = false }: {
  total: number | null | undefined;
  defaultId: AvatarId;
  avatarControls: AvatarControls;
  stacked?: boolean;
}) {
  const { t } = useTranslation();
  const selectorId = useId();
  const [error, setError] = useState(false);
  const selected = avatarControls.preference?.avatar_id;
  const avatarId = isAvatarId(selected) ? selected : defaultId;
  const avatarLevel = effectiveAvatarLevel(total, avatarControls.preference);
  const selectAvatar = async (value: string) => {
    if (!isAvatarId(value)) return;
    setError(false);
    try { await avatarControls.save(value); }
    catch { setError(true); }
  };

  return <Stack spacing={1}>
    <Stack direction={stacked ? 'column' : { xs: 'column', sm: 'row' }} spacing={2}
      alignItems={stacked ? 'stretch' : { xs: 'stretch', sm: 'center' }}>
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
  </Stack>;
}
