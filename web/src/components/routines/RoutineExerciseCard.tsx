import { Box, Button, Card, CardContent, Chip, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import TimerIcon from '@mui/icons-material/Timer';
import { useTranslation } from 'react-i18next';
import type { RoutineExercise } from '../../types/routine';
import type { ExerciseDefaults } from '../../lib/exerciseDefaults';
import { exerciseDisplayName, exerciseTerm } from '../../lib/exerciseLibrary';
import { formatWeight, getExerciseWeightUnit } from '../../lib/units';
import { useProfileStore } from '../../store/profileStore';
import { useExerciseImages } from '../../lib/useExerciseImages';
import ExerciseGif from '../ExerciseGif';
import LoadBasisGuidance, { RecordedLoadReference } from '../workouts/LoadBasisGuidance';

interface Props {
  exercise: RoutineExercise;
  defaults?: ExerciseDefaults;
  advice?: 'weight' | 'reps';
  disabled?: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (direction: -1 | 1) => void;
  onEdit: () => void;
  onReplace: () => void;
  onRemove: () => void;
}

export default function RoutineExerciseCard({ exercise, defaults, advice, disabled, canMoveUp, canMoveDown,
  onMove, onEdit, onReplace, onRemove }: Props) {
  const { t, i18n } = useTranslation();
  const profile = useProfileStore(state => state.profile);
  const { name, library_id, duration_sec, rest_sec, muscle_group } = exercise;
  const label = exerciseDisplayName(name, i18n.resolvedLanguage, library_id);
  const demoImages = useExerciseImages(exercise);
  const firstSet = defaults?.sets[0] ?? exercise.set_defaults?.[0];
  const weight = firstSet?.weight_kg ?? (defaults ? 0 : exercise.weight_kg);
  const inherited = !defaults && exercise.defaults_session_id && !exercise.load_basis_review_required
    && duration_sec == null && exercise.set_defaults?.length
    ? exercise.set_defaults.map(set => formatWeight(set.weight_kg, getExerciseWeightUnit(profile, exercise))) : null;
  const target = duration_sec != null ? t('exerciseSearch.seconds', { count: firstSet?.duration_sec ?? duration_sec })
    : `${firstSet?.reps ?? exercise.reps}${weight && !inherited ? ` · ${formatWeight(weight, getExerciseWeightUnit(profile, defaults ?? exercise))}` : ''}`;

  return <Card variant="outlined">
    <CardContent sx={{ '&:last-child': { pb: 2 } }}>
      <Box sx={{ display: 'grid', alignItems: 'center', gridTemplateColumns: { xs: '56px minmax(0,1fr)', md: '72px minmax(0,1fr) auto' }, gap: { xs: 1.25, sm: 2 } }}>
        <Box sx={{ bgcolor: '#f6f3fb', borderRadius: 3, overflow: 'hidden', width: { xs: 56, md: 72 }, height: { xs: 56, md: 72 } }}>
          <ExerciseGif gifUrl={exercise.gif_url} images={demoImages} size="100%" />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{label}</Typography>
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
            <Chip size="small" label={`${exercise.sets}×${target}`} />
            {!exercise.gif_url && demoImages?.length === 0 && <Chip size="small" variant="outlined" label={t('exerciseSearch.noDemo')} />}
            {!!rest_sec && <Chip size="small" variant="outlined" icon={<TimerIcon />} label={`${rest_sec}s`} />}
            {muscle_group && <Chip size="small" variant="outlined" label={exerciseTerm(muscle_group, i18n.resolvedLanguage)} sx={{ textTransform: 'capitalize' }} />}
          </Stack>
          {inherited && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {t('trainingPlan.inheritedWeights', { weights: inherited.join(' · ') })}
          </Typography>}
          {duration_sec == null && <LoadBasisGuidance exercise={exercise} compact />}
          {duration_sec == null && exercise.load_basis_review_required && defaults?.recorded && <RecordedLoadReference reference={defaults.recorded} />}
          {exercise.notes && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>{exercise.notes}</Typography>}
          {advice && <Chip color="primary" variant="outlined" size="small" sx={{ mt: 1 }} label={t(`progression.advice.${advice}`)} />}
        </Box>
        <Stack direction="row" alignItems="center" flexWrap="wrap" justifyContent="flex-end" sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
          <Button startIcon={<SwapHorizIcon />} size="small" disabled={disabled} sx={{ minHeight: 44, mr: 0.5 }}
            aria-label={t('trainingPlan.replaceNamed', { exercise: label })} onClick={onReplace}>{t('trainingPlan.replaceAction')}</Button>
          <IconButton aria-label={t('common.moveUp')} disabled={disabled || !canMoveUp} onClick={() => onMove(-1)}>
            <KeyboardArrowUpIcon fontSize="small" />
          </IconButton>
          <IconButton aria-label={t('common.moveDown')} disabled={disabled || !canMoveDown} onClick={() => onMove(1)}>
            <KeyboardArrowDownIcon fontSize="small" />
          </IconButton>
          <IconButton aria-label={t('common.edit')} disabled={disabled} onClick={onEdit}>
            <EditIcon fontSize="small" />
          </IconButton>
          <Tooltip title={t('exerciseLog.remove')}>
            <IconButton color="error" aria-label={t('exerciseLog.remove')} disabled={disabled} onClick={onRemove}>
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </Stack>
      </Box>
    </CardContent>
  </Card>;
}
