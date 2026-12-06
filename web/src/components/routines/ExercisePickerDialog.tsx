import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  List,
  ListItemButton,
  ListItemText,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ExerciseGif from '../ExerciseGif';
import ExerciseAutocomplete from '../ExerciseAutocomplete';
import ExerciseConfigDialog from './ExerciseConfigDialog';
import {
  loadExerciseLibrary,
  exerciseDisplayName,
  exerciseTerm,
  searchExercises,
  suggestedExerciseDuration,
  type LibraryExercise,
} from '../../lib/exerciseLibrary';
import type { RoutineExercise } from '../../types/routine';

interface Props {
  open: boolean;
  onClose: () => void;
  onAdd: (exercise: RoutineExercise) => void | Promise<void>;
  replacing?: RoutineExercise;
  saveHint?: string;
}

/** Search the exercise library (with demo images) or add a custom exercise. */
export default function ExercisePickerDialog({ open, onClose, onAdd, replacing, saveHint }: Props) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  const [library, setLibrary] = useState<LibraryExercise[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [search, setSearch] = useState('');
  const [configuring, setConfiguring] = useState<RoutineExercise | null>(null);
  const [isCustom, setIsCustom] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const saveLock = useRef(false);
  const targets = { sets: replacing?.sets ?? 3, reps: replacing?.reps ?? 10,
    ...(replacing?.rest_sec != null ? { rest_sec: replacing.rest_sec } : {}) };

  useEffect(() => {
    if (!open || library) return;
    loadExerciseLibrary()
      .then(setLibrary)
      .catch(() => setLoadError(true));
  }, [open, library]);

  const results = useMemo(
    () => (library ? searchExercises(library, search, 30) : []),
    [library, search]
  );

  const pickLibrary = (ex: LibraryExercise) => {
    setIsCustom(false);
    const duration = suggestedExerciseDuration(ex.name, ex.category);
    setConfiguring({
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
      await onAdd(ex);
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
      <Dialog open={open && !configuring} onClose={onClose} fullWidth maxWidth="sm">
        <DialogTitle>{t(replacing ? 'trainingPlan.replace' : 'routines.addExercise')}</DialogTitle>
        <DialogContent sx={{ minHeight: 420 }}>
          <ExerciseAutocomplete
            label={t('routines.searchExercises')}
            value={search}
            onChange={setSearch}
            onSelect={pickLibrary}
          />

          <Button startIcon={<AddIcon />} onClick={pickCustom} size="small" sx={{ mb: 1 }}>
            {t('routines.addCustom')}
          </Button>

          {!library && !loadError && (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
              <CircularProgress size={28} />
            </Box>
          )}

          <List dense disablePadding>
            {results.map((ex) => (
              <ListItemButton key={ex.id} onClick={() => pickLibrary(ex)} sx={{ borderRadius: 2 }}>
                <ExerciseGif images={ex.images} size={56} animate={false} />
                <ListItemText
                  sx={{ ml: 2 }}
                  primary={exerciseDisplayName(ex.name, language, ex.id)}
                  secondary={
                    <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'capitalize' }}>
                      {[ex.primaryMuscles[0], ex.equipment, ex.level].flatMap(term => term ? [exerciseTerm(term, language)] : []).join(' · ')}
                    </Typography>
                  }
                />
              </ListItemButton>
            ))}
          </List>
        </DialogContent>
      </Dialog>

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
