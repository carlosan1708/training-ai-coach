import { useState } from 'react';
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import type { AvatarControls } from '../../hooks/useTrainingAvatar';
import { AvatarReportConflict, canApplyAvatarReport, isAvatarReportId, type AvatarSuggestion } from '../../lib/trainingAvatar';
import type { WeeklyReport } from '../../types/report';
import TrainingAvatar from './TrainingAvatar';

export default function WeeklyAvatarSuggestion({ report, suggestion, points, decisionKey, controls, onRegenerate, generating, awaitingPoints }: {
  report: WeeklyReport;
  suggestion: AvatarSuggestion;
  points?: number | null;
  onRegenerate: () => Promise<void>;
  generating: boolean;
  awaitingPoints: boolean;
  decisionKey: string;
  controls: AvatarControls;
}) {
  const { t } = useTranslation();
  const [kept, setKept] = useState(() => {
    try { return sessionStorage.getItem(decisionKey) === 'kept'; } catch { return false; }
  });
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState(false);

  const keep = () => {
    setKept(true);
    try { sessionStorage.setItem(decisionKey, 'kept'); } catch { /* The decision still holds in this view. */ }
  };
  const apply = async () => {
    if (!isAvatarReportId(report.id)) return;
    setError(false);
    try {
      await controls.save({ reportId: report.id });
    } catch (failure) {
      if (failure instanceof AvatarReportConflict
        || (failure as { code?: string } | null)?.code === 'functions/failed-precondition') setConflict(true);
      else setError(true);
    }
  };

  const applied = isAvatarReportId(report.id) && report.id === controls.preference?.applied_report_id;
  const canApply = !awaitingPoints && canApplyAvatarReport(report, controls.preference, points);
  const stale = !applied && (conflict || (!controls.busy && !canApply));

  return <Box component="section" aria-label={t('trainingAvatar.suggestion')}>
    <Stack spacing={1}>
      <Typography fontWeight={700}>{t('trainingAvatar.suggestion')}</Typography>
      <TrainingAvatar {...suggestion} />
      <Typography variant="body2">{t('trainingAvatar.level', { level: suggestion.level })}</Typography>
      {applied || kept ? <Typography role="status" variant="body2">
        {t(applied ? 'trainingAvatar.applied' : 'trainingAvatar.kept')}
      </Typography> : <>
        <Typography variant="body2" color="text.secondary">{t('trainingAvatar.cosmetic')}</Typography>
        <Stack direction="row" flexWrap="wrap" gap={1}>
          <Button variant="contained" disabled={controls.busy || !canApply || conflict || generating}
            onClick={() => void apply()}>{t('trainingAvatar.apply')}</Button>
          <Button disabled={controls.busy} onClick={keep}>{t('trainingAvatar.keep')}</Button>
        </Stack>
      </>}
      {stale && <>
        <Alert severity="info">{t('trainingAvatar.refreshSuggestion')}</Alert>
        <Button sx={{ alignSelf: 'flex-start' }} disabled={generating} onClick={() => void onRegenerate()}>
          {t('trainingAvatar.regenerate')}
        </Button>
      </>}
      {error && <Alert severity="error">{t('trainingAvatar.saveError')}</Alert>}
    </Stack>
  </Box>;
}
