import SessionEstimate from './SessionEstimate';
import TrainingSources from './TrainingSources';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Radio, RadioGroup, Stack, TextField, Typography, useMediaQuery, type Theme } from '@mui/material';
import { cancelPlanFn, generateRoutineFn, type PlanResult } from '../../firebase/callables';
import { dismissPlan, newPlanId, watchPlan } from '../../firebase/planDelivery';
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

type Draft = { id: string; name: string; description: string; days: RoutineDay[]; measurements: TrainingPlanMeasurement[]; sources: TrainingPlanMeasurementSource[]; research?: GeneratedRoutine['research'] };
type Selection = { day: number; exercise: number; mode: 'edit' | 'replace' | 'add' };
type DurationMode = 'range' | 'flexible' | 'full';
const sessionRange = { minimum_minutes: 60, minutes_per_session: 80 };
const durationMode = (plan: TrainingPlanPreferences): DurationMode =>
  plan.minimum_minutes != null ? 'range' : plan.target_minutes != null ? 'flexible' : 'full';
interface Props { uid: string; onClose: () => void; onSaved: (id: string) => void }

async function prepareDraft(uid: string, id: string, generated: GeneratedRoutine, measurements: TrainingPlanMeasurement[], sources: TrainingPlanMeasurementSource[], signal: AbortSignal): Promise<Draft> {
  const library = await loadExerciseLibrary().catch(() => []);
  signal.throwIfAborted();
  const draft: Draft = {
    id, name: generated.name, description: generated.description ?? '', measurements, sources, research: generated.research,
    days: (generated.days ?? []).map(day => ({
      id: newPlanId(), name: day.name,
      exercises: day.exercises.map(exercise => {
        const match = Array.isArray(library) ? matchExercise(library, exercise.name) : null;
        return { ...exercise, ...loadConvention(exercise), id: newPlanId(), ...(match ? {
          images: match.images, library_id: match.id, muscle_group: exercise.muscle_group || match.primaryMuscles?.[0],
          instructions: match.instructions?.slice(0, 4) ?? [], ...(match.equipment ? { equipment: match.equipment } : {}),
        } : {}) };
      }),
    })),
  };
  const exercises = draft.days.flatMap(day => day.exercises);
  // A failed history read must not discard a generated plan. Starting a workout retries it.
  const loaded = await inheritWeights(uid, exercises, signal).catch(() => exercises);
  signal.throwIfAborted();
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
  const [choice, setChoice] = useState<DurationMode | null>(null);
  const [focus, setFocus] = useState('');
  const [notes, setNotes] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [busy, setBusy] = useState<'generate' | 'cancel' | 'save' | null>(null);
  const generating = busy === 'generate' || busy === 'cancel';
  const lock = useRef(false);
  const cancelledIds = useRef(new Set<string>());
  const request = useRef<{ id: string; phase: 'sending' | 'processing' | 'received' | 'disconnected' | 'failed' | 'cancelling' | 'cancelFailed' } | null>(null);
  const deadline = useRef<{ at: number; timer: number } | null>(null);
  const preview = useRef<AbortController | null>(null);
  const [recoverable, setRecoverable] = useState(false);
  const [error, setError] = useState('');
  const target = selection && draft?.days[selection.day]?.exercises[selection.exercise];
  const duration = Number(minutes);
  const validMinutes = Number.isInteger(duration) && duration >= 15 && duration <= 120;
  const hypertrophy = preferences.goal === 'muscle_gain' && preferences.days_per_week >= 3;
  const frequency = preferences.days_per_week;
  const suggested = frequency >= 6 ? 60 : frequency >= 4 ? 65 : 70;
  const offerFlexible = hypertrophy && validMinutes && duration > suggested;
  const offerRange = offerFlexible && duration >= sessionRange.minutes_per_session;
  const mode = choice ?? (offerRange && duration === sessionRange.minutes_per_session ? 'range' : 'flexible');
  const useRange = offerRange && mode === 'range';
  const numberFormat = new Intl.NumberFormat(i18n.resolvedLanguage);

  const stopWaiting = useCallback(() => {
    if (deadline.current) window.clearTimeout(deadline.current.timer);
    deadline.current = null;
    preview.current?.abort();
    preview.current = null;
  }, []);

  const fail = useCallback((message: string, disconnected = false) => {
    if (!request.current) return;
    stopWaiting();
    request.current = { id: request.current.id, phase: disconnected ? 'disconnected' : 'failed' };
    lock.current = false;
    setRecoverable(false); setBusy(null); setError(message);
  }, [stopWaiting]);

  // Snapshot replays may shorten a wait, but can never renew it or submit another request.
  const limitWait = useCallback((ms: number, message: string) => {
    const at = Date.now() + ms;
    if (deadline.current && deadline.current.at <= at) return;
    if (deadline.current) window.clearTimeout(deadline.current.timer);
    const timer = window.setTimeout(() => {
      if (deadline.current?.timer === timer) fail(message);
    }, ms);
    deadline.current = { at, timer };
  }, [fail]);

  // The HTTPS response and the account's draft snapshot can arrive in either order.
  // Accept the first result only, so a late response cannot reset the user's edits.
  const receive = useCallback(async (id: string, plan: TrainingPlanPreferences, data: PlanResult) => {
    if (request.current && (request.current.id !== id || !['sending', 'processing', 'disconnected'].includes(request.current.phase))) return;
    stopWaiting();
    request.current = { id, phase: 'received' };
    const delivery = request.current;
    preview.current = new AbortController();
    limitWait(30_000, 'trainingPlan.previewError');
    lock.current = true;
    setBusy('generate'); setError('');
    try {
      if (data.routine.days?.length !== plan.days_per_week) throw new Error('Unexpected number of plan days');
      const prepared = await prepareDraft(uid, id, data.routine, data.measurements ?? [], data.measurement_sources ?? [], preview.current.signal);
      if (request.current !== delivery) return;
      setDraft(prepared);
      setPreferences(plan);
      setChoice(durationMode(plan));
      setMinutes(String(plan.minutes_per_session));
    } catch {
      if (request.current !== delivery) return;
      fail('trainingPlan.previewError');
    } finally {
      if (request.current === delivery) {
        stopWaiting();
        lock.current = false;
        setBusy(null);
      }
    }
  }, [uid, fail, limitWait, stopWaiting]);

  const finishCancellation = useCallback((id: string) => {
    if (request.current?.id !== id) return;
    stopWaiting();
    cancelledIds.current.add(id);
    request.current = null;
    lock.current = false;
    setRecoverable(false); setBusy(null); setError('');
  }, [stopWaiting]);

  const cancelGeneration = async () => {
    if (!request.current || request.current.phase === 'cancelling') return;
    const id = request.current.id;
    preview.current?.abort();
    request.current = { id, phase: 'cancelling' };
    const cancellation = request.current;
    setBusy('cancel'); setError('');
    try {
      const { data } = await cancelPlanFn({ request_id: id, cancel_generation: true });
      if (!data.cancelled) throw new Error('Cancellation not confirmed');
      finishCancellation(id);
    } catch {
      if (request.current !== cancellation) return;
      request.current.phase = 'cancelFailed';
      setBusy('generate'); setError('trainingPlan.cancelError');
    }
  };

  useEffect(() => {
    const stop = watchPlan(uid, delivery => {
      const id = delivery.request_id;
      if (cancelledIds.current.has(id) || (request.current && request.current.id !== id)) return;
      if (delivery.status === 'closed') {
        if (request.current?.phase !== 'received') finishCancellation(id);
        return;
      }
      const phase = request.current?.phase;
      if (phase && phase !== 'sending' && phase !== 'processing'
          && !(phase === 'disconnected' && delivery.status === 'ready')) return;
      if (delivery.focus !== undefined && (delivery.status === 'processing' || delivery.status === 'ready')) {
        setFocus(delivery.focus);
      }
      if (delivery.status === 'ready') {
        void receive(id, delivery.plan, delivery.result);
      } else if (delivery.status === 'processing') {
        const remaining = delivery.expires_at.toMillis() - Date.now();
        if (!Number.isFinite(remaining) || remaining <= 0) { fail('trainingPlan.deliveryError'); return; }
        request.current = { id, phase: 'processing' };
        limitWait(Math.min(remaining, 600_000) + 15_000, 'trainingPlan.deliveryError');
        lock.current = true;
        setPreferences(delivery.plan); setMinutes(String(delivery.plan.minutes_per_session));
        setChoice(durationMode(delivery.plan));
        setRecoverable(true); setBusy('generate'); setError('');
      } else if (delivery.status === 'failed') {
        fail(planGenerationError({ details: { reason: delivery.reason } }));
      }
    }, () => {
      if (request.current?.phase === 'processing') fail('trainingPlan.deliveryError', true);
    });
    return () => { stop(); stopWaiting(); request.current = null; lock.current = false; };
  }, [uid, receive, finishCancellation, fail, limitWait, stopWaiting]);

  const generate = async () => {
    if (lock.current || !validMinutes) return;
    const plan = { goal: preferences.goal, days_per_week: preferences.days_per_week,
      ...(useRange ? sessionRange : { minutes_per_session: duration }),
      ...(offerFlexible && mode === 'flexible' ? { target_minutes: suggested } : {}) };
    const id = newPlanId();
    request.current = { id, phase: 'sending' };
    limitWait(630_000, 'trainingPlan.deliveryError');
    lock.current = true;
    setRecoverable(false); setBusy('generate'); setError('');
    try {
      const { data } = await generateRoutineFn({ focus, notes, plan, request_id: id });
      if (request.current?.id === id) await receive(id, plan, data);
    } catch (failure) {
      if (request.current?.id !== id || request.current.phase !== 'sending') return;
      const message = planGenerationError(failure);
      fail(message, message === 'trainingPlan.deliveryError');
    }
  };

  const updateExercises = (dayIndex: number, update: (items: RoutineExercise[]) => RoutineExercise[]) => {
    setDraft(previous => previous && { ...previous, days: previous.days.map((day, index) =>
      index === dayIndex ? { ...day, exercises: update(day.exercises) } : day) });
  };

  const applyExercise = (exercise: RoutineExercise) => {
    if (!selection) return;
    const { day, exercise: index, mode } = selection;
    const configured = { ...exercise, id: target?.id ?? newPlanId() };
    updateExercises(day, items => mode === 'add' ? [...items, configured] : items.map((item, at) => at === index ? configured : item));
    setSelection(null);
  };

  const save = async () => {
    if (!draft?.name.trim() || draft.days.some(day => !day.exercises.length) || lock.current) return;
    lock.current = true;
    setBusy('save'); setError('');
    try {
      const id = await addRoutine(uid, { name: draft.name.trim(), description: draft.description, days: draft.days,
        ...(draft.research ? { research: draft.research } : {}),
        exercises: draft.days.flatMap(day => day.exercises), training_plan: preferences, session_count: 0 }, draft.id);
      dismissPlan(uid, draft.id);
      onSaved(id);
    } catch { setError('redesign.train.createError'); }
    finally { lock.current = false; setBusy(null); }
  };

  return <>
    <Dialog open fullWidth fullScreen={!!draft && smallScreen} maxWidth={draft ? 'md' : 'xs'}
      onClose={(_, reason) => { if (!busy && !selection && (!draft || reason !== 'backdropClick')) onClose(); }}
      aria-labelledby="training-plan-title">
      <DialogTitle id="training-plan-title">{t(draft ? 'trainingPlan.review' : 'routines.generateAi')}</DialogTitle>
      <DialogContent key={draft?.id ?? 'setup'}><Stack spacing={2} sx={{ pt: 1 }}>
        {draft ? <>
          <Typography variant="body2" color="text.secondary">{t('trainingPlan.draftHint')}</Typography>
          <TextField fullWidth label={t('trainingPlan.name')} value={draft.name} disabled={!!busy} slotProps={{ htmlInput: { maxLength: 80 } }}
            onChange={event => setDraft({ ...draft, name: event.target.value })} />
          <Stack direction="row" gap={1} flexWrap="wrap">
            <Chip label={t(`onboarding.exercise.goalOptions.${preferences.goal}`)} />
            <Chip label={t(preferences.minimum_minutes != null ? 'trainingPlan.range'
              : hypertrophy ? 'trainingPlan.availability' : 'trainingPlan.rhythm',
              { days: frequency, minimum: preferences.minimum_minutes, minutes: preferences.minutes_per_session })} />
            {hypertrophy && <Chip label={t('trainingPlan.weeklySets', {
              count: draft.days.flatMap(day => day.exercises).reduce((total, ex) => total + ex.sets, 0),
            })} />}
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
          <TrainingSources research={draft.research} />
          {draft.days.map((day, dayIndex) => <Stack key={day.id} spacing={1} component="section" aria-labelledby={`plan-day-${day.id}`}
            sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
            <Typography id={`plan-day-${day.id}`} component="h3" variant="subtitle1" fontWeight={700}>{day.name}</Typography>
            <SessionEstimate exercises={day.exercises} minutes={preferences.minutes_per_session} target={preferences.target_minutes}
              minimum={preferences.minimum_minutes} volumeFirst={hypertrophy} />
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
              slotProps={{ htmlInput: { min: 15, max: 120, step: 1 } }}
              onChange={event => { setMinutes(event.target.value); setChoice(null); }} />
          </Stack>
          {hypertrophy && <Box>
            <Typography variant="subtitle2" color="primary">{t('trainingPlan.bodybuilding')}</Typography>
            <Typography id="plan-duration-hint" variant="body2" color="text.secondary">
              {t(frequency === 3 ? 'trainingPlan.splitThree' : frequency === 5 ? 'trainingPlan.splitFive' :
                frequency === 6 ? 'trainingPlan.splitSix' : 'trainingPlan.splitOther')} {t(useRange ? 'trainingPlan.rangeHint' : 'trainingPlan.durationHint')}
            </Typography>
            {offerFlexible && <RadioGroup aria-labelledby="plan-duration-hint" value={mode}
              onChange={event => setChoice(event.target.value as DurationMode)}>
              {offerRange && <FormControlLabel disabled={!!busy} value="range" control={<Radio />} sx={{ minHeight: 48, mr: 0 }}
                label={t('trainingPlan.rangeChoice', { minimum: sessionRange.minimum_minutes, minutes: sessionRange.minutes_per_session })} />}
              <FormControlLabel disabled={!!busy} value="flexible" control={<Radio />} sx={{ minHeight: 48, mr: 0 }}
                label={t('trainingPlan.flexible', { target: suggested, minutes: duration })} />
              <FormControlLabel disabled={!!busy} value="full" control={<Radio />} sx={{ minHeight: 48, mr: 0 }}
                label={t('trainingPlan.full', { minutes: duration })} />
            </RadioGroup>}
          </Box>}
          <Box component="details">
            <Typography component="summary" variant="body2" color="primary" sx={{ cursor: 'pointer', py: 0.75 }}>
              {t('trainingPlan.timeDetails')}
            </Typography>
            <Typography variant="caption" color="text.secondary">{t('trainingPlan.timeHint')}</Typography>
            {hypertrophy && <Typography component="p" variant="caption" color="text.secondary" sx={{ mt: 1 }}>
              {t('trainingPlan.trainingEvidence')}
            </Typography>}
          </Box>
          <TextField fullWidth label={t('routines.focus')} value={focus} disabled={!!busy} placeholder={t('routines.focusPlaceholder')}
            helperText={t('trainingPlan.focusHint')}
            slotProps={{ htmlInput: { maxLength: 250 } }} onChange={event => setFocus(event.target.value)} />
          <TextField fullWidth multiline minRows={2} maxRows={8} label={t('exerciseLog.notes')} value={notes} disabled={!!busy}
            placeholder={t('routines.notesPlaceholder')} onChange={event => setNotes(event.target.value)} />
        </>}
      </Stack></DialogContent>
      {(generating || error) && <Alert severity={error ? 'error' : 'info'} role={error ? 'alert' : 'status'}
        icon={generating && !error ? <CircularProgress size={18} color="inherit" /> : undefined}
        sx={{ mx: 2, flexShrink: 0 }}>{t(error || (busy === 'cancel' ? 'trainingPlan.cancelling' :
          recoverable ? 'trainingPlan.recoverable' : 'trainingPlan.generating'))}</Alert>}
      {generating ? (
        <DialogActions disableSpacing sx={{ flexWrap: 'wrap', gap: 1, px: 1.5, '& button': { px: 1.25, minHeight: 44 } }}>
          {(recoverable || error) && <Button onClick={onClose} disabled={busy === 'cancel'}>{t('common.close')}</Button>}
          <Button variant="outlined" color="error" disabled={busy === 'cancel'} onClick={cancelGeneration}>
            {t('trainingPlan.cancelGeneration')}
          </Button>
        </DialogActions>
      ) : (
        <DialogActions sx={{ flexWrap: 'wrap' }}>
          <Button onClick={() => { if (draft) dismissPlan(uid, draft.id); onClose(); }} disabled={!!busy}>
            {t(draft ? 'trainingPlan.discard' : 'common.cancel')}
          </Button>
          {draft && <Button disabled={!!busy} onClick={() => {
            dismissPlan(uid, draft.id); setDraft(null); setError(''); setRecoverable(false);
          }}>{t('onboarding.back')}</Button>}
          <Button variant="contained" onClick={draft ? save : generate} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}
            disabled={!!busy || (draft ? !draft.name.trim() || draft.days.some(day => !day.exercises.length) : !validMinutes)}>
            {t(draft ? busy ? 'redesign.profile.saving' : 'trainingPlan.approve' : 'routines.generate')}
          </Button>
        </DialogActions>
      )}
    </Dialog>
    {selection?.mode === 'edit' && target && <ExerciseConfigDialog open initial={target} editableName={!target.library_id}
      onClose={() => setSelection(null)} onSave={applyExercise} />}
    {selection && selection.mode !== 'edit' && <ExercisePickerDialog open replacing={selection.mode === 'replace' ? target ?? undefined : undefined}
      onClose={() => setSelection(null)} onAdd={applyExercise} />}
  </>;
}
