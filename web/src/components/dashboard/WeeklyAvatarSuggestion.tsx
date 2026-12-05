import { useState } from 'react';
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import type { AvatarControls } from '../../hooks/useTrainingAvatar';
import { isAvatarBase, type AvatarBase, type AvatarSuggestion } from '../../lib/trainingAvatar';
import TrainingAvatar from './TrainingAvatar';

export default function WeeklyAvatarSuggestion({ suggestion, weekEnd, base, decisionKey, controls }: {
  suggestion: AvatarSuggestion;
  weekEnd: string;
  base?: AvatarBase;
  decisionKey: string;
  controls: AvatarControls;
}) {
  const { t } = useTranslation();
  const [decision, setDecision] = useState(() => {
    try { return sessionStorage.getItem(decisionKey) ?? ''; } catch { return ''; }
  });
  const [error, setError] = useState(false);

  const remember = (value: string) => {
    setDecision(value);
    try { sessionStorage.setItem(decisionKey, value); } catch { /* The decision still holds in this view. */ }
  };
  const apply = async () => {
    setError(false);
    try {
      await controls.save({ suggestion, weekEnd, base });
      remember('applied');
    } catch {
      setError(true);
    }
  };

  const verifiable = isAvatarBase(base);

  return <Box component="section" aria-label={t('trainingAvatar.suggestion')}>
    <Stack spacing={1}>
      <Typography fontWeight={700}>{t('trainingAvatar.suggestion')}</Typography>
      <TrainingAvatar {...suggestion} />
      <Typography variant="body2">{t('trainingAvatar.level', { level: suggestion.level })}</Typography>
      {decision ? <Typography role="status" variant="body2">
        {t(decision === 'applied' ? 'trainingAvatar.applied' : 'trainingAvatar.kept')}
      </Typography> : <>
        <Typography variant="body2" color="text.secondary">{t('trainingAvatar.cosmetic')}</Typography>
        {!verifiable && <Typography variant="body2">{t('trainingAvatar.refreshSuggestion')}</Typography>}
        <Stack direction="row" flexWrap="wrap" gap={1}>
          <Button variant="contained" disabled={controls.busy || !verifiable} onClick={() => void apply()}>{t('trainingAvatar.apply')}</Button>
          <Button disabled={controls.busy} onClick={() => remember('kept')}>{t('trainingAvatar.keep')}</Button>
        </Stack>
      </>}
      {error && <Alert severity="error">{t('trainingAvatar.saveError')}</Alert>}
    </Stack>
  </Box>;
}
