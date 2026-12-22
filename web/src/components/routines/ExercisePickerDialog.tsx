import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  List,
  OutlinedInput,
  Stack,
  Typography,
  useAutocomplete,
} from '@mui/material';
import ChevronLeft from '@mui/icons-material/ChevronLeft';
import ChevronRight from '@mui/icons-material/ChevronRight';
import AddIcon from '@mui/icons-material/Add';
import AutoFixHighRoundedIcon from '@mui/icons-material/AutoFixHighRounded';
import CloseIcon from '@mui/icons-material/Close';
import SearchIcon from '@mui/icons-material/Search';
import ExerciseGif from '../ExerciseGif';
import ExerciseConfigDialog from './ExerciseConfigDialog';
import ExerciseSubstitutionDialog from '../workouts/ExerciseSubstitutionDialog';
import {
  demoId,
  loadExerciseLibrary,
  matchExercise,
  exerciseDisplayName,
  exerciseTerm,
  searchExercises,
  suggestedExerciseDuration,
  type LibraryExercise,
} from '../../lib/exerciseLibrary';
import type { RoutineExercise } from '../../types/routine';
import { useAuthStore } from '../../store/authStore';
import { inheritWeights } from '../../lib/inheritWeights';
import { suggestedLoadBasis } from '../../lib/loadBasis';

interface Props {
  open: boolean;
  onClose: () => void;
  onAdd: (exercise: RoutineExercise) => void | Promise<void>;
  replacing?: RoutineExercise;
  saveHint?: string;
}

/** Search the exercise library (with demo images) or add a custom exercise. */
export default function ExercisePickerDialog({ open, onClose, onAdd, replacing, saveHint }: Props) {
  const { t } = useTranslation();
  const titleId = useId();
  const uid = useAuthStore(state => state.currentUser?.uid);
  const [loadingWeights, setLoadingWeights] = useState(false);
  const [search, setSearch] = useState('');
  const [showAi, setShowAi] = useState(false);
  const [configuring, setConfiguring] = useState<RoutineExercise | null>(null);
  const [isCustom, setIsCustom] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const saveLock = useRef(false);
  const targets = { sets: replacing?.sets ?? 3, reps: replacing?.reps ?? 10,
    ...(replacing?.rest_sec != null ? { rest_sec: replacing.rest_sec } : {}) };

  const configure = async (exercise: RoutineExercise) => {
    const selected = { ...exercise, id: crypto.randomUUID(),
      load_basis: exercise.load_basis ?? suggestedLoadBasis(exercise) };
    setLoadingWeights(true);
    const [loaded] = uid ? await inheritWeights(uid, [selected]).catch(() => [selected]) : [selected];
    setConfiguring(loaded);
    setLoadingWeights(false);
  };

  const pickLibrary = (ex: LibraryExercise) => {
    setIsCustom(false);
    const duration = suggestedExerciseDuration(ex.name, ex.category);
    void configure({
      name: ex.name,
      muscle_group: ex.primaryMuscles[0],
      equipment: ex.equipment ?? undefined,
      images: ex.images,
      library_id: ex.id,
      instructions: ex.instructions.slice(0, 4),
      ...targets,
      ...(duration != null ? { duration_sec: duration } : {}),
    });
  };

  const pickCustom = () => {
    setIsCustom(true);
    setConfiguring({ name: search.trim(), ...targets });
  };

  const handleSave = async (ex: RoutineExercise) => {
    if (saveLock.current) return;
    saveLock.current = true;
    setSaving(true);
    setSaveFailed(false);
    try {
      if (uid && isCustom && ex.weight_kg == null && !ex.weight_unit_override) {
        // Editing only the rep target creates zero placeholders in the form.
        const candidate = { ...ex };
        delete candidate.set_defaults;
        const [loaded] = await inheritWeights(uid, [candidate]).catch(() => [ex]);
        await onAdd(loaded.defaults_session_id ? loaded : ex);
      } else await onAdd(ex);
      setConfiguring(null);
    } catch {
      setSaveFailed(true);
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  };

  return (
    <>
      <Dialog open={open && !configuring && !showAi} onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="xs"
        slotProps={{ paper: { sx: {
          m: { xs: 1.5, sm: 4 }, width: { xs: 'calc(100% - 24px)', sm: '100%' },
          height: 600, maxHeight: { xs: 'calc(100dvh - 24px)', sm: 'calc(100dvh - 64px)' },
        } } }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ gap: 1, px: 2, pt: 1.25, pb: 0.75 }}>
          <DialogTitle id={titleId} sx={{ p: 0, overflowWrap: 'anywhere' }}>
            {t(replacing ? 'trainingPlan.replace' : 'routines.addExercise')}
          </DialogTitle>
          <IconButton aria-label={t('common.close')} onClick={onClose} sx={{ color: 'text.secondary', flexShrink: 0 }}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Stack>
        {replacing && <Box sx={{ px: 2, pb: 1.5 }}>
          <Button fullWidth disabled={loadingWeights} variant="contained" startIcon={<AutoFixHighRoundedIcon />} onClick={() => setShowAi(true)}
            sx={{ minHeight: 48 }}>
            {t('workoutTools.substitute')}
          </Button>
        </Box>}
        {loadingWeights ? <CircularProgress sx={{ m: 'auto' }} />
          : <ExerciseLibrarySearch search={search} onSearch={setSearch} onSelect={pickLibrary} onClose={onClose} />}
        <DialogActions sx={{ px: 2, py: 1.5, borderTop: 1, borderColor: 'divider' }}>
          <Button fullWidth disabled={loadingWeights} variant="outlined" startIcon={<AddIcon />} onClick={pickCustom} sx={{ px: 1, lineHeight: 1.4 }}>
            {t('routines.addCustom')}
          </Button>
        </DialogActions>
      </Dialog>

      {showAi && replacing && <ExerciseSubstitutionDialog exercise={replacing} fromPicker
        onClose={() => setShowAi(false)} onApply={async exercise => {
          const library = await loadExerciseLibrary().catch(() => []);
          const match = matchExercise(library, exercise.name);
          setIsCustom(false);
          await configure(match && !exercise.images?.length && !exercise.gif_url
            ? { ...exercise, library_id: match.id, images: match.images } : exercise);
          setShowAi(false);
        }} />}
      <ExerciseConfigDialog
        open={!!configuring}
        initial={configuring}
        editableName={isCustom}
        saving={saving}
        saveHint={saveHint}
        saveError={saveFailed ? t('trainingPlan.replaceError') : undefined}
        onClose={() => { setSaveFailed(false); setConfiguring(null); }}
        onSave={handleSave}
      />
    </>
  );
}

interface ExerciseLibrarySearchProps {
  search: string;
  onSearch: (query: string) => void;
  onSelect: (exercise: LibraryExercise) => void;
  onClose: () => void;
}

const PAGE_SIZE = 30;

function ExerciseLibrarySearch({ search, onSearch, onSelect, onClose }: ExerciseLibrarySearchProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  const searchLabel = t('routines.searchExercises');
  const [library, setLibrary] = useState<LibraryExercise[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadExerciseLibrary()
      .then(items => { if (active) setLibrary(items); })
      .catch(() => { if (active) setLoadError(true); });
    return () => { active = false; };
  }, [loadAttempt]);

  const [offset, setOffset] = useState(0);
  const [onlyGifs, setOnlyGifs] = useState(false);
  const matches = useMemo(() => {
    if (!library) return [];
    const available = onlyGifs ? library.filter(ex => demoId(ex.images)) : library;
    return searchExercises(available, search, available.length);
  }, [library, search, onlyGifs]);
  const results = useMemo(() => matches.slice(offset, offset + PAGE_SIZE), [matches, offset]);
  const changePage = (start: number) => { setOffset(start); setHighlightedId(null); };
  const { getRootProps, getInputProps, getClearProps, getListboxProps, getOptionProps, groupedOptions } = useAutocomplete({
    options: results,
    open: true,
    inputValue: search,
    value: null,
    clearOnBlur: false,
    filterOptions: options => options,
    getOptionKey: exercise => exercise.id,
    getOptionLabel: exercise => exerciseDisplayName(exercise.name, language, exercise.id),
    onInputChange: (_, value, reason) => {
      if (reason === 'input' || reason === 'clear') {
        onSearch(value);
        changePage(0);
      }
    },
    onHighlightChange: (_, exercise) => setHighlightedId(exercise?.id ?? null),
    onChange: (_, exercise) => { if (exercise) onSelect(exercise); },
    onClose: (_, reason) => { if (reason === 'escape') onClose(); },
  });
  const { ref, ...inputProps } = getInputProps();
  const { onClick: clearSearch } = getClearProps();
  const { onKeyDown } = getRootProps();

  return (
    <DialogContent sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden', p: 0 }}>
      <Box onKeyDown={event => { if (event.target instanceof HTMLInputElement) onKeyDown?.(event); }}
        sx={{ px: 2, pb: 1.25, flexShrink: 0 }}>
        <OutlinedInput fullWidth size="small" inputRef={ref}
          inputProps={{ ...inputProps, 'aria-label': searchLabel, enterKeyHint: 'search' }}
          placeholder={searchLabel}
          startAdornment={<SearchIcon aria-hidden fontSize="small" sx={{ color: 'text.secondary', mr: 1 }} />}
          endAdornment={search && <IconButton aria-label={t('exerciseSearch.clear')} onClick={clearSearch}
            edge="end" size="small"><CloseIcon fontSize="small" /></IconButton>}
          sx={{ bgcolor: 'background.default', '& input': { fontSize: 16, py: 1.25, px: 0 } }} />
      </Box>

      {library && <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 2, pb: 0.5 }}>
        <Button size="small" variant={onlyGifs ? 'contained' : 'outlined'} aria-pressed={onlyGifs}
          onClick={() => { setOnlyGifs(!onlyGifs); changePage(0); }} sx={{ minWidth: 54, minHeight: 36 }}>
          {t('exerciseSearch.onlyGifs')}
        </Button>
        <Typography variant="caption" aria-live="polite">
          {matches.length ? `${offset + 1}–${offset + results.length} / ${matches.length}` : 0}
        </Typography>
        <Stack direction="row">
          <IconButton disabled={!offset} aria-label={t('exerciseSearch.previous')} onClick={() => changePage(offset - PAGE_SIZE)}>
            <ChevronLeft />
          </IconButton>
          <IconButton disabled={offset + PAGE_SIZE >= matches.length} aria-label={t('exerciseSearch.next')}
            onClick={() => changePage(offset + PAGE_SIZE)}><ChevronRight /></IconButton>
        </Stack>
      </Stack>}
      {loadError ? (
        <Alert severity="warning" sx={{ mx: 2, mt: 1, '& .MuiAlert-message': { minWidth: 0 } }}>
          {t('exerciseSearch.pickerLoadError')}
          <Button size="small" color="inherit" onClick={() => {
            setLoadError(false);
            setLoadAttempt(attempt => attempt + 1);
          }} sx={{ display: 'block', px: 0 }}>{t('exerciseSearch.retry')}</Button>
        </Alert>
      ) : !library ? (
        <Stack role="status" direction="row" alignItems="center" spacing={1.5} sx={{ px: 2.5, py: 3, color: 'text.secondary' }}>
          <CircularProgress size={20} />
          <Typography variant="body2">{t('exerciseSearch.loading')}</Typography>
        </Stack>
      ) : groupedOptions.length === 0 ? (
        <Typography role="status" variant="body2" color="text.secondary" sx={{ px: 2.5, py: 3 }}>
          {t('exerciseSearch.pickerNoResults')}
        </Typography>
      ) : (
        <List key={`${search}-${onlyGifs}-${offset}`} {...getListboxProps()} aria-labelledby={undefined} aria-label={searchLabel} disablePadding
          sx={{ position: 'relative', minHeight: 0, flex: 1, overflowY: 'auto', overscrollBehavior: 'contain', px: 1.5, pb: 0.75 }}>
          {groupedOptions.map((exercise, index) => {
            const { key, ...optionProps } = getOptionProps({ option: exercise, index });
            const name = exerciseDisplayName(exercise.name, language, exercise.id);
            const highlighted = exercise.id === highlightedId;
            const details = [exercise.primaryMuscles[0], exercise.equipment, demoId(exercise.images) ? 'GIF' : null]
              .flatMap(term => term ? [exerciseTerm(term, language)] : []).join(' · ');
            return <Box component="li" key={key} {...optionProps} sx={{ display: 'flex', alignItems: 'center', gap: 1.5,
              minHeight: 64, px: 1, py: 1, borderRadius: 1.5, cursor: 'pointer',
              '&:hover, &.Mui-focused': { bgcolor: 'action.hover' },
              '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
              <ExerciseGif images={exercise.images} size={48} rounded={1} animate={highlighted || onlyGifs}
                alt={highlighted ? t('exerciseSearch.preview', { name }) : ''} />
              <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <Typography variant="body2" fontWeight={650} lineHeight={1.35}>{name}</Typography>
                {details && <Typography variant="caption" color="text.secondary">{details}</Typography>}
              </Box>
            </Box>;
          })}
        </List>
      )}
    </DialogContent>
  );
}
