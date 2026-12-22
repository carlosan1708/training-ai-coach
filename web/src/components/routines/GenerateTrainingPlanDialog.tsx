import SessionEstimate from './SessionEstimate';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography, useMediaQuery, type Theme } from '@mui/material';
import { generateRoutineFn } from '../../firebase/callables';
import { addRoutine } from '../../firebase/firestore';
import { planGenerationError } from '../../lib/aiErrors';
import { loadExerciseLibrary, matchExercise } from '../../lib/exerciseLibrary';
import { loadConvention } from '../../lib/loadBasis';
import { inheritWeights } from '../../lib/inheritWeights';
import { useProfileStore } from '../../store/profileStore';
import { trainingGoals, type GeneratedRoutine, type RoutineDay, type RoutineExercise, type TrainingPlanMeasurement, type TrainingPlanMeasurementSource, type TrainingPlanPreferences } from '../../types/routine';
import ExerciseConfigDialog from './ExerciseConfigDialog';
import ExercisePickerDialog from './ExercisePickerDialog';
import RoutineExerciseCard from './RoutineExerciseCard';

type Draft = { id: string; name: string; description: string; days: RoutineDay[]; measurements: TrainingPlanMeasurement[]; sources: TrainingPlanMeasurementSource[] };
type Selection = { day: number; exercise: number; mode: 'edit' | 'replace' | 'add' };
interface Props { uid: string; onClose: () => void; onSaved: (id: string) => void }

async function prepareDraft(uid: string, generated: GeneratedRoutine, measurements: TrainingPlanMeasurement[], sources: TrainingPlanMeasurementSource[]): Promise<Draft> {
  const library = await loadExerciseLibrary().catch(() => []);
  const draft: Draft = {
    id: crypto.randomUUID(), name: generated.name, description: generated.description ?? '', measurements, sources,
    days: (generated.days ?? []).map(day => ({
      id: crypto.randomUUID(), name: day.name,
      exercises: day.exercises.map(exercise => {
        const match = matchExercise(library, exercise.name);
        return { ...exercise, ...loadConvention(exercise), id: crypto.randomUUID(), ...(match ? {
          images: match.images, library_id: match.id, muscle_group: exercise.muscle_group || match.primaryMuscles[0],
          instructions: match.instructions.slice(0, 4), ...(match.equipment ? { equipment: match.equipment } : {}),
        } : {}) };
      }),
    })),
  };
  const exercises = draft.days.flatMap(day => day.exercises);
  // A failed history read must not discard a generated plan. Starting a workout retries it.
  const loaded = await inheritWeights(uid, exercises).catch(() => exercises);
  const byId = new Map(loaded.map(exercise => [exercise.id, exercise]));
  for (const day of draft.days) day.exercises = day.exercises.map(exercise => byId.get(exercise.id)!);
  return draft;
}

export default function GenerateTrainingPlanDialog({ uid, onClose, onSaved }: Props) {
  const { t, i18n } = useTranslation();
  const smallScreen = useMediaQuery((theme: Theme) => theme.breakpoints.down('sm'));
  const profile = useProfileStore(state => state.profile);
  const [preferences, setPreferences] = useState<TrainingPlanPreferences>({
    goal: profile?.training_goal ?? 'general', days_per_week: profile?.training_days_per_week ?? 3,
    minutes_per_session: profile?.session_length_min ?? 45,
  });
  const [minutes, setMinutes] = useState(String(preferences.minutes_per_session));
  const [focus, setFocus] = useState('');
  const [notes, setNotes] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [busy, setBusy] = useState<'generate' | 'save' | null>(null);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const target = selection && draft?.days[selection.day]?.exercises[selection.exercise];
  const duration = Number(minutes);
  const validMinutes = Number.isInteger(duration) && duration >= 15 && duration <= 120;
  const numberFormat = new Intl.NumberFormat(i18n.resolvedLanguage);

  const generate = async () => {
    if (lock.current || !validMinutes) return;
    const plan = { ...preferences, minutes_per_session: duration };
    lock.current = true;
    setBusy('generate'); setError('');
    try {
      const { data } = await generateRoutineFn({ focus, notes, plan });
      if (data.routine.days?.length !== plan.days_per_week) throw new Error('Unexpected number of plan days');
      setDraft(await prepareDraft(uid, data.routine, data.measurements ?? [], data.measurement_sources ?? []));
      setPreferences(plan);
    } catch (failure) { setError(planGenerationError(failure)); }
    finally { lock.current = false; setBusy(null); }
  };

  const updateExercises = (dayIndex: number, update: (items: RoutineExercise[]) => RoutineExercise[]) => {
    setDraft(previous => previous && { ...previous, days: previous.days.map((day, index) =>
      index === dayIndex ? { ...day, exercises: update(day.exercises) } : day) });
  };

  const applyExercise = (exercise: RoutineExercise) => {
    if (!selection) return;
    const { day, exercise: index, mode } = selection;
    const configured = { ...exercise, id: target?.id ?? crypto.randomUUID() };
    updateExercises(day, items => mode === 'add' ? [...items, configured] : items.map((item, at) => at === index ? configured : item));
    setSelection(null);
  };

  const save = async () => {
    if (!draft?.name.trim() || draft.days.some(day => !day.exercises.length) || lock.current) return;
    lock.current = true;
    setBusy('save'); setError('');
    try {
      const id = await addRoutine(uid, { name: draft.name.trim(), description: draft.description, days: draft.days,
        exercises: draft.days.flatMap(day => day.exercises), training_plan: preferences, session_count: 0 }, draft.id);
      onSaved(id);
    } catch { setError('redesign.train.createError'); }
    finally { lock.current = false; setBusy(null); }
  };

  return <>
    <Dialog open fullWidth fullScreen={!!draft && smallScreen} maxWidth={draft ? 'md' : 'xs'}
      onClose={(_, reason) => { if (!busy && !selection && (!draft || reason !== 'backdropClick')) onClose(); }}
      aria-labelledby="training-plan-title">
      <DialogTitle id="training-plan-title">{t(draft ? 'trainingPlan.review' : 'routines.generateAi')}</DialogTitle>
      <DialogContent><Stack spacing={2} sx={{ pt: 1 }}>
        {draft ? <>
          <Typography variant="body2" color="text.secondary">{t('trainingPlan.draftHint')}</Typography>
          <TextField fullWidth label={t('trainingPlan.name')} value={draft.name} disabled={!!busy} slotProps={{ htmlInput: { maxLength: 80 } }}
            onChange={event => setDraft({ ...draft, name: event.target.value })} />
          <Stack direction="row" gap={1} flexWrap="wrap">
            <Chip label={t(`onboarding.exercise.goalOptions.${preferences.goal}`)} />
            <Chip label={t('trainingPlan.rhythm', { days: preferences.days_per_week, minutes: preferences.minutes_per_session })} />
          </Stack>
          <TextField fullWidth multiline minRows={2} label={t('routines.description')} value={draft.description} disabled={!!busy}
            onChange={event => setDraft({ ...draft, description: event.target.value })} />
          <Box>
            <Typography variant="subtitle2">{t('trainingPlan.measurementTitle')}</Typography>
            {draft.measurements.length ? draft.measurements.map(metric => <Typography key={metric.key} variant="body2" color="text.secondary">
              {t(`trainingPlan.metrics.${metric.key}`)} · {numberFormat.format(metric.value)} {metric.unit} · {metric.measured_at}
            </Typography>) : !draft.sources.length && <Typography variant="body2" color="text.secondary">{t('trainingPlan.measurementEmpty')}</Typography>}
            {draft.sources.map((source, index) => <Box component="details" key={`${source.kind}-${index}`} sx={{ mt: 1, overflowWrap: 'anywhere' }}>
              <Typography component="summary" variant="body2" fontWeight={650} sx={{ cursor: 'pointer' }}>
                {t(`trainingPlan.sources.${source.kind}`)} · {source.source_name || t('trainingPlan.unspecifiedSource')} · {source.measured_at ?? t('measurementWorkspace.unknownDate')}
                {source.reference_only && ` · ${t('trainingPlan.historicalReference')}`}
              </Typography>
              <Box sx={{ pl: 2, pt: 0.5 }}>
                {source.metrics.map(metric => <Typography key={metric.key} variant="body2" color="text.secondary">
                  {t(`measurementWorkspace.metrics.${metric.key}`, { defaultValue: metric.key })} · {numberFormat.format(metric.value)} {metric.unit}
                </Typography>)}
                {source.notes && <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-line' }}>{source.notes}</Typography>}
              </Box>
            </Box>)}
          </Box>
          {draft.days.map((day, dayIndex) => <Stack key={day.id} spacing={1} component="section" aria-labelledby={`plan-day-${day.id}`}
            sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
            <Typography id={`plan-day-${day.id}`} component="h3" variant="subtitle1" fontWeight={700}>{day.name}</Typography>
            <SessionEstimate exercises={day.exercises} minutes={preferences.minutes_per_session} />
            {day.exercises.map((exercise, index) => <RoutineExerciseCard key={exercise.id} exercise={exercise}
              disabled={!!busy} canMoveUp={index > 0} canMoveDown={index < day.exercises.length - 1}
              onEdit={() => setSelection({ day: dayIndex, exercise: index, mode: 'edit' })}
              onReplace={() => setSelection({ day: dayIndex, exercise: index, mode: 'replace' })}
              onRemove={() => updateExercises(dayIndex, items => items.filter((_, at) => at !== index))}
              onMove={delta => updateExercises(dayIndex, items => {
                const next = [...items];
                const destination = index + delta;
                [next[index], next[destination]] = [next[destination], next[index]];
                return next;
              })} />)}
            <Button size="small" sx={{ alignSelf: 'start' }} disabled={!!busy} onClick={() => setSelection({ day: dayIndex, exercise: -1, mode: 'add' })}>{t('routines.addExercise')}</Button>
          </Stack>)}
        </> : <>
          <Typography variant="body2" color="text.secondary">{t('trainingPlan.setupHint')}</Typography>
          <TextField select fullWidth label={t('onboarding.exercise.goal')} value={preferences.goal} disabled={!!busy}
            onChange={event => setPreferences({ ...preferences, goal: event.target.value as TrainingPlanPreferences['goal'] })}>
            {trainingGoals.map(goal => <MenuItem key={goal} value={goal}>{t(`onboarding.exercise.goalOptions.${goal}`)}</MenuItem>)}
          </TextField>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select fullWidth label={t('onboarding.exercise.daysPerWeek')} value={preferences.days_per_week} disabled={!!busy}
              onChange={event => setPreferences({ ...preferences, days_per_week: Number(event.target.value) })}>
              {Array.from({ length: 7 }, (_, index) => <MenuItem key={index + 1} value={index + 1}>{index + 1}</MenuItem>)}
            </TextField>
            <TextField fullWidth type="number" label={t('trainingPlan.minutes')} value={minutes} disabled={!!busy} error={!validMinutes}
              slotProps={{ htmlInput: { min: 15, max: 120, step: 1 } }} onChange={event => setMinutes(event.target.value)} />
          </Stack>
          <Box component="details">
            <Typography component="summary" variant="body2" color="primary" sx={{ cursor: 'pointer', py: 0.75 }}>
              {t('trainingPlan.timeDetails')}
            </Typography>
            <Typography variant="caption" color="text.secondary">{t('trainingPlan.timeHint')}</Typography>
          </Box>
          <TextField fullWidth label={t('routines.focus')} value={focus} disabled={!!busy} placeholder={t('routines.focusPlaceholder')}
            helperText={t('trainingPlan.focusHint')}
            slotProps={{ htmlInput: { maxLength: 250 } }} onChange={event => setFocus(event.target.value)} />
          <TextField fullWidth multiline minRows={2} maxRows={8} label={t('exerciseLog.notes')} value={notes} disabled={!!busy}
            placeholder={t('routines.notesPlaceholder')} onChange={event => setNotes(event.target.value)} />
        </>}
      </Stack></DialogContent>
      {(busy === 'generate' || error) && <Alert severity={error ? 'error' : 'info'} role={error ? 'alert' : 'status'}
        sx={{ mx: 2, flexShrink: 0 }}>{t(error || 'trainingPlan.generating')}</Alert>}
      <DialogActions sx={{ flexWrap: 'wrap' }}>
        <Button onClick={onClose} disabled={!!busy}>{t(draft ? 'trainingPlan.discard' : 'common.cancel')}</Button>
        {draft && <Button disabled={!!busy} onClick={() => { setDraft(null); setError(''); }}>{t('onboarding.back')}</Button>}
        <Button variant="contained" onClick={draft ? save : generate} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}
          disabled={!!busy || (draft ? !draft.name.trim() || draft.days.some(day => !day.exercises.length) : !validMinutes)}>
          {t(draft ? busy ? 'redesign.profile.saving' : 'trainingPlan.approve' : busy ? 'routines.generating' : 'routines.generate')}
        </Button>
      </DialogActions>
    </Dialog>
    {selection?.mode === 'edit' && target && <ExerciseConfigDialog open initial={target} editableName={!target.library_id}
      onClose={() => setSelection(null)} onSave={applyExercise} />}
    {selection && selection.mode !== 'edit' && <ExercisePickerDialog open replacing={selection.mode === 'replace' ? target ?? undefined : undefined}
      onClose={() => setSelection(null)} onAdd={applyExercise} />}
  </>;
}
