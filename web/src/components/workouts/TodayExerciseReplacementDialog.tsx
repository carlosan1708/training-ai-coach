import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import ExercisePickerDialog from '../routines/ExercisePickerDialog';
import { loadConvention } from '../../lib/loadBasis';
import type { RoutineExercise, SessionExercise } from '../../types/routine';

export default function TodayExerciseReplacementDialog({ exercise, onClose, onApply }: {
  exercise: SessionExercise;
  onClose: () => void;
  onApply: (alternative: RoutineExercise) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [alternative, setAlternative] = useState<RoutineExercise | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const pending = exercise.sets.filter(set => !set.done);

  const apply = async () => {
    if (!alternative || saving) return;
    setSaving(true);
    setError(false);
    try { await onApply(alternative); }
    catch { setError(true); setSaving(false); }
  };

  if (!alternative) return <ExercisePickerDialog open onClose={onClose} onAdd={picked => {
    setAlternative({ ...picked, id: crypto.randomUUID() });
  }} replacing={{ name: exercise.name, library_id: exercise.library_id, ...loadConvention(exercise),
    sets: pending.length, reps: pending[0]?.reps ?? exercise.target_reps,
    duration_sec: pending[0]?.duration_sec ?? exercise.target_duration_sec,
    weight_kg: pending[0]?.weight_kg ?? exercise.target_weight_kg, rest_sec: exercise.rest_sec }} />;

  return <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="xs"
    aria-labelledby="replace-today-title">
    <DialogTitle id="replace-today-title">{t('workoutSessionUx.replaceToday')}</DialogTitle>
    <DialogContent>
      <Stack spacing={1} sx={{ overflowWrap: 'anywhere' }}>
        <Typography>{t('workoutSessionUx.replaceTodayHint', { old: exercise.name, next: alternative.name })}</Typography>
        {!!exercise.sets.some(set => set.done) && <Typography>{t('workoutTools.completedSetsHint')}</Typography>}
        {error && <Alert severity="error">{t('workoutTools.substitutionApplyError')}</Alert>}
      </Stack>
    </DialogContent>
    <DialogActions disableSpacing sx={{ p: 2, gap: 1, flexWrap: 'wrap' }}>
      <Button sx={{ minHeight: 48 }} disabled={saving} onClick={onClose}>{t('common.cancel')}</Button>
      <Button variant="contained" sx={{ minHeight: 48 }} disabled={saving} onClick={() => { void apply(); }}>
        {t(saving ? 'workoutTools.applyingAlternative' : 'workoutSessionUx.useToday')}
      </Button>
    </DialogActions>
  </Dialog>;
}
