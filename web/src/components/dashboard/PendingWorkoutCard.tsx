import { useState, type FormEvent } from 'react';
import { Alert, Button, Card, CardContent, FormControl, FormControlLabel, FormLabel, Radio, RadioGroup, Stack, TextField, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { MAX_WORKOUT_DURATION_MINUTES } from '../../lib/workoutTime';
import type { WorkoutSession } from '../../types/routine';

interface Props {
  session: WorkoutSession;
  onComplete: (allSetsCompleted: boolean, durationMinutes: number) => Promise<void>;
}

export default function PendingWorkoutCard({ session, onComplete }: Props) {
  const { t, i18n } = useTranslation();
  const [answer, setAnswer] = useState('');
  const [minutes, setMinutes] = useState('');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const duration = Number(minutes);
  const valid = !!answer && minutes !== '' && Number.isInteger(duration) && duration >= 0 && duration <= MAX_WORKOUT_DURATION_MINUTES;
  const date = new Intl.DateTimeFormat(i18n.resolvedLanguage || i18n.language, { dateStyle: 'medium' })
    .format(new Date(`${session.date}T12:00:00`));
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !valid) return;
    setSaving(true);
    setFailed(false);
    try { await onComplete(answer === 'all', duration); }
    catch { setFailed(true); }
    finally { setSaving(false); }
  };

  return <Card component="section" aria-label={t('pendingWorkout.title')} variant="outlined">
    <CardContent sx={{ p: 2 }}>
      <Stack component="form" onSubmit={submit} spacing={1}>
        <Typography component="h2" variant="subtitle1" fontWeight={750}>{t('pendingWorkout.title')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
          {[date, session.routine_name, session.day_name].filter(Boolean).join(' · ')}
        </Typography>
        <FormControl component="fieldset" disabled={saving}>
          <FormLabel component="legend">{t('pendingWorkout.allSets')}</FormLabel>
          <RadioGroup row value={answer} onChange={event => setAnswer(event.target.value)}>
            <FormControlLabel control={<Radio />} value="all" label={t('pendingWorkout.yes')} />
            <FormControlLabel control={<Radio />} value="partial" label={t('pendingWorkout.no')} />
          </RadioGroup>
        </FormControl>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <TextField label={t('pendingWorkout.duration')} type="number" size="small" value={minutes}
            disabled={saving} onChange={event => setMinutes(event.target.value)}
            slotProps={{ htmlInput: { min: 0, max: MAX_WORKOUT_DURATION_MINUTES, step: 1 } }}
            helperText={t('pendingWorkout.durationRange', { count: MAX_WORKOUT_DURATION_MINUTES })} />
          <Button type="submit" variant="contained" disabled={!valid || saving} sx={{ minHeight: 44, alignSelf: 'flex-start' }}>
            {t(saving ? 'workoutSessionUx.saving' : 'pendingWorkout.save')}
          </Button>
        </Stack>
        {failed && <Alert severity="error">{t('workoutSessionUx.saveError')}</Alert>}
      </Stack>
    </CardContent>
  </Card>;
}
