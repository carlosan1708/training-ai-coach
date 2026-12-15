import { loadConvention, validLoadBasis } from '../../lib/loadBasis';
import LoadBasisGuidance from './LoadBasisGuidance';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControl, FormControlLabel, FormLabel, Radio, RadioGroup, Stack, TextField, Typography, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import AutoFixHighRoundedIcon from '@mui/icons-material/AutoFixHighRounded';
import { substituteExerciseFn, type ExerciseAlternative } from '../../firebase/callables';
import { isQaAiPaused } from '../../lib/aiErrors';
import { exerciseDisplayName, exerciseTerm } from '../../lib/exerciseLibrary';
import { formatWeight, getExerciseWeightUnit } from '../../lib/units';
import { prepareWorkoutExerciseAddition } from '../../lib/workoutExerciseAddition';
import { useProfileStore } from '../../store/profileStore';
import type { RoutineExercise, SessionExercise } from '../../types/routine';

interface Props {
  exercise: RoutineExercise | SessionExercise;
  fromPicker?: boolean;
  onClose: () => void;
  onApply: (exercise: RoutineExercise, reason: string, permanent: boolean) => Promise<void>;
}

/** Suggestions are requested and reviewed explicitly before changing the draft. */
export default function ExerciseSubstitutionDialog({ exercise, fromPicker = false, onClose, onApply }: Props) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const profile = useProfileStore(state => state.profile);
  const titleId = useId();
  const scopeLabelId = useId();
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [permanent, setPermanent] = useState(false);
  const [error, setError] = useState('');
  const [alternatives, setAlternatives] = useState<ExerciseAlternative[]>([]);
  const [selected, setSelected] = useState(0);
  const mounted = useRef(true);
  const busy = useRef(false);
  const description = useRef<HTMLTextAreaElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const pending = 'target_reps' in exercise ? exercise.sets.filter(set => !set.done) : [];
  const sets = 'target_reps' in exercise ? pending.length : exercise.sets;
  const hasCompleted = 'target_reps' in exercise && exercise.sets.some(set => set.done);
  const unit = getExerciseWeightUnit(profile, exercise);
  const suggestion = alternatives[selected];
  const displayName = (option: RoutineExercise | SessionExercise) =>
    exerciseDisplayName(option.name, i18n.resolvedLanguage, option.library_id);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (alternatives.length) results.current?.focus();
  }, [alternatives]);

  const request = async () => {
    if (busy.current || !sets) return;
    busy.current = true;
    description.current?.blur();
    setLoading(true);
    setError('');
    setAlternatives([]);
    try {
      const reps = 'target_reps' in exercise ? pending[0]?.reps ?? exercise.target_reps : exercise.reps;
      const weight = 'target_reps' in exercise ? pending[0]?.weight_kg ?? exercise.target_weight_kg : exercise.weight_kg;
      const duration = 'target_reps' in exercise
        ? pending[0]?.duration_sec ?? exercise.target_duration_sec : exercise.duration_sec;
      const result = await substituteExerciseFn({ substitution: {
        exercise: {
          name: exercise.name, ...loadConvention(exercise),
          sets, reps,
          ...(weight != null ? { weight_kg: weight } : {}),
          ...(duration != null ? { duration_sec: duration } : {}),
          ...(exercise.rest_sec != null ? { rest_sec: exercise.rest_sec } : {}),
          ...('muscle_group' in exercise && exercise.muscle_group ? { muscle_group: exercise.muscle_group } : {}),
          ...('equipment' in exercise && exercise.equipment ? { equipment: exercise.equipment } : {}),
        },
        reason: reason.trim(),
        count: 3,
      } });
      if (!mounted.current) return;
      const candidates = 'alternatives' in result.data ? result.data.alternatives : [result.data];
      const valid = candidates.filter(item => item.substitution?.name?.trim()).map(item => ({
        ...item, substitution: fromPicker ? item.substitution : prepareWorkoutExerciseAddition(item.substitution),
      }));
      setAlternatives(valid);
      setSelected(0);
      if (!valid.length) setError('workoutTools.noAlternatives');
    } catch (failure) {
      if (mounted.current) setError(isQaAiPaused(failure) ? 'redesign.qa.aiPaused' : 'workoutTools.substitutionError');
    } finally {
      busy.current = false;
      if (mounted.current) setLoading(false);
    }
  };

  const apply = async () => {
    if (!suggestion || busy.current || !sets) return;
    busy.current = true;
    setApplying(true);
    setError('');
    try {
      await onApply(suggestion.substitution, suggestion.reason, permanent);
    } catch {
      if (mounted.current) setError('workoutTools.substitutionApplyError');
    } finally {
      busy.current = false;
      if (mounted.current) setApplying(false);
    }
  };

  return <Dialog open onClose={applying ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={fullScreen}
    scroll="paper" aria-labelledby={titleId}
    slotProps={{ paper: { sx: { minWidth: 0, maxWidth: '100%', m: { xs: 0, sm: 3 } } } }}>
    <DialogTitle id={titleId}>{t('workoutTools.substitutionTitle')}</DialogTitle>
    <DialogContent dividers sx={{ px: { xs: 2, sm: 3 }, minWidth: 0 }}>
      <Stack spacing={2} sx={{ minWidth: 0 }}>
        <Typography variant="subtitle1" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{displayName(exercise)}</Typography>
        <Typography variant="body2" color="text.secondary">{t('workoutTools.substitutionHint')}</Typography>
        <TextField fullWidth multiline minRows={2} maxRows={4} inputRef={description} label={t('workoutTools.substitutionReason')}
          placeholder={t('workoutTools.substitutionPlaceholder')} value={reason} disabled={loading || applying}
          onChange={event => {
            setReason(event.target.value);
            setAlternatives([]);
            setError('');
          }} slotProps={{ htmlInput: { maxLength: 800 } }} sx={{ '& textarea': { fontSize: 16 } }} />
        <Button variant="outlined" aria-live="polite" startIcon={loading ? <CircularProgress size={18} /> : <AutoFixHighRoundedIcon />}
          disabled={loading || applying || !sets} onClick={() => { void request(); }} sx={{ minHeight: 48 }}>
          {t(loading ? 'workoutTools.requestingAlternatives' : suggestion ? 'workoutTools.requestAnother' : 'workoutTools.requestAlternatives')}
        </Button>
        {error && <Alert severity={error === 'workoutTools.noAlternatives' ? 'info' : 'error'}>{t(error)}</Alert>}
        {suggestion && <Stack component="section" spacing={1.5} aria-label={t('workoutTools.suggestionChoices')}
          tabIndex={-1} ref={results}>
          {alternatives.length > 1 && <RadioGroup aria-label={t('workoutTools.suggestionChoices')}
            value={selected} onChange={event => setSelected(Number(event.target.value))}>
            {alternatives.map(({ substitution }, index) => <FormControlLabel key={substitution.name} value={index}
              control={<Radio />} label={displayName(substitution)} disabled={applying}
              sx={{ minHeight: 48, mx: 0, overflowWrap: 'anywhere' }} />)}
          </RadioGroup>}
          <Stack spacing={1} aria-label={t('workoutTools.suggestedExercise')}
            sx={{ border: 1, borderColor: 'divider', borderRadius: 3, p: 2, minWidth: 0 }}>
            <Typography component="h2" variant="h6" sx={{ overflowWrap: 'anywhere' }}>{displayName(suggestion.substitution)}</Typography>
            {suggestion.substitution.muscle_group && <Typography variant="body2" color="text.secondary"
              sx={{ textTransform: 'capitalize', overflowWrap: 'anywhere' }}>
              {exerciseTerm(suggestion.substitution.muscle_group, i18n.resolvedLanguage)}
            </Typography>}
            {validLoadBasis(suggestion.substitution.load_basis) && <LoadBasisGuidance exercise={suggestion.substitution} compact />}
            <Typography variant="body2">{t(suggestion.substitution.duration_sec
              ? 'workoutTools.alternativeTimedPrescription' : 'workoutTools.alternativePrescription', {
              sets: suggestion.substitution.sets, reps: suggestion.substitution.reps, seconds: suggestion.substitution.duration_sec,
            })}</Typography>
            {suggestion.substitution.weight_kg != null && <Typography variant="body2">
              {t('workoutTools.alternativeLoad', { weight: formatWeight(suggestion.substitution.weight_kg, unit) })}
            </Typography>}
            {suggestion.substitution.rest_sec != null && <Typography variant="body2">
              {t('workoutTools.alternativeRest', { seconds: suggestion.substitution.rest_sec })}
            </Typography>}
            {suggestion.reason && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
              {suggestion.reason}
            </Typography>}
            {suggestion.substitution.notes && <Typography variant="body2" sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
              {suggestion.substitution.notes}
            </Typography>}
          </Stack>
        </Stack>}
        {!fromPicker && <FormControl component="fieldset" fullWidth disabled={applying}>
          <FormLabel component="legend" id={scopeLabelId}>{t('workoutTools.substitutionScope')}</FormLabel>
          <RadioGroup aria-labelledby={scopeLabelId} value={permanent ? 'routine' : 'session'}
            onChange={event => setPermanent(event.target.value === 'routine')}>
            <FormControlLabel value="session" control={<Radio />} label={t('workoutTools.substitutionSessionScope')}
              sx={{ minHeight: 44, mx: 0 }} />
            <FormControlLabel value="routine" control={<Radio />} label={t('workoutTools.substitutionRoutineScope')}
              sx={{ minHeight: 44, mx: 0 }} />
          </RadioGroup>
          <Alert severity="info">
            {t(permanent ? 'workoutTools.substitutionRoutineHint' : 'workoutTools.sessionOnly')}
            {(permanent || hasCompleted) && <Box component="span" sx={{ display: 'block', mt: 0.5 }}>
              {t('workoutTools.completedSetsHint')}
            </Box>}
          </Alert>
        </FormControl>}
      </Stack>
    </DialogContent>
    <DialogActions sx={{ p: 2, gap: 1, flexDirection: { xs: 'column-reverse', sm: 'row' }, alignItems: { xs: 'stretch', sm: 'center' } }}>
      <Button onClick={onClose} disabled={applying} sx={{ minHeight: 44 }}>
        {t(fromPicker ? 'workoutTools.backToExerciseSearch' : 'workoutTools.close')}
      </Button>
      {suggestion && <Button variant="contained" disabled={loading || applying || !sets} sx={{ minHeight: 48 }}
        onClick={() => { void apply(); }}>
        {t(applying ? 'workoutTools.applyingAlternative' : fromPicker ? 'workoutTools.reviewAlternative' : 'workoutTools.useAlternative')}
      </Button>}
    </DialogActions>
  </Dialog>;
}
