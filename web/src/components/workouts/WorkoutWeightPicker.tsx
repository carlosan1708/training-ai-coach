import { useId, useRef } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { formatWeightValue, toKilograms, type WeightUnit } from '../../lib/units';

interface Props {
  number: number;
  valueKg: number;
  unit: WeightUnit;
  disabled: boolean;
  onClose: () => void;
  onSelect: (weightKg: number) => void;
}

export default function WorkoutWeightPicker({ number, valueKg, unit, disabled, onClose, onSelect }: Props) {
  const { t } = useTranslation();
  const titleId = useId();
  const strip = useRef<HTMLDivElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const formatted = Number(formatWeightValue(valueKg, unit));
  const current = Number.isFinite(formatted) ? Math.max(0, formatted) : 0;
  const step = unit === 'kg' ? 2.5 : 5;
  const first = Math.max(0, Math.floor(current / step) - 8);
  const nearby = Array.from({ length: 17 }, (_, index) => (first + index) * step);
  const choices = [...new Set([...nearby, current])].sort((left, right) => left - right);
  const centerCurrent = () => {
    if (!strip.current || !selected.current) return;
    selected.current.focus({ preventScroll: true });
    const track = strip.current.getBoundingClientRect();
    const button = selected.current.getBoundingClientRect();
    strip.current.scrollLeft += button.left + button.width / 2 - track.left - track.width / 2;
  };

  return <Dialog open fullWidth maxWidth="xs" onClose={onClose} aria-labelledby={titleId}
    slotProps={{ transition: { onEntered: centerCurrent } }}>
    <DialogTitle id={titleId}>{t('workoutSessionUx.chooseSetWeight', { number })}</DialogTitle>
    <DialogContent sx={{ px: 2 }}>
      <Stack ref={strip} direction="row" gap={0.75} sx={{ overflowX: 'auto', scrollSnapType: 'x proximity',
        overscrollBehaviorX: 'contain', scrollbarWidth: 'thin', p: 0.75 }}>
        {choices.map(weight => <Button key={weight} ref={weight === current ? selected : undefined}
          aria-pressed={weight === current}
          variant={weight === current ? 'contained' : 'outlined'} disabled={disabled}
          data-usage-action="weight_edited" onClick={() => {
            if (weight === current) onClose();
            else onSelect(toKilograms(weight, unit));
          }} sx={{ flexShrink: 0, minWidth: 64, minHeight: 52, px: 1.25, whiteSpace: 'nowrap', scrollSnapAlign: 'center' }}>
          {weight} {unit}
        </Button>)}
      </Stack>
    </DialogContent>
    <DialogActions><Button onClick={onClose} sx={{ minHeight: 44 }}>{t('common.close')}</Button></DialogActions>
  </Dialog>;
}
