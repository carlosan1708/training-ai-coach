import { useId, useState } from 'react';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import { useTranslation } from 'react-i18next';
import ExerciseGif from './ExerciseGif';

interface Props {
  name: string;
  gifUrl?: string;
  images?: string[];
  notes?: string;
  thumbnail?: boolean;
}

export default function ExerciseHelpButton({ name, gifUrl, images, notes, thumbnail }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const close = () => setOpen(false);

  return <>
    <Button onClick={() => setOpen(true)} aria-haspopup="dialog"
      aria-label={thumbnail ? t('workoutSessionUx.exerciseHelpNamed', { exercise: name }) : undefined}
      sx={thumbnail ? {
        flexDirection: 'column', minWidth: 0, width: '100%', p: 0, borderRadius: 2,
        bgcolor: 'action.hover', overflow: 'hidden',
      } : { alignSelf: 'flex-start', minHeight: 44 }}>
      {thumbnail ? <>
        <Box component="span" sx={{ width: '100%', aspectRatio: '1', display: 'block' }}>
          <ExerciseGif gifUrl={gifUrl} images={images} size="100%" alt="" />
        </Box>
        <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 0.25, py: 0.75, fontSize: 12, lineHeight: 1.4 }}>
          <HelpOutlineIcon sx={{ fontSize: 14 }} />{t('workoutSessionUx.help')}
        </Box>
      </> : t('workoutSessionUx.exerciseHelp')}
    </Button>
    {open && <Dialog open onClose={close} fullWidth maxWidth="xs" aria-labelledby={titleId}>
      <DialogTitle id={titleId} sx={{ overflowWrap: 'anywhere' }}>{name}</DialogTitle>
      <DialogContent>
        {gifUrl || images?.length ? <Box sx={{ width: 'min(100%, 55vh)', aspectRatio: '1', mx: 'auto' }}>
          <ExerciseGif gifUrl={gifUrl} images={images} size="100%" fit="contain"
            alt={t('workoutSessionUx.exerciseDemo', { exercise: name })} />
        </Box> : <Typography color="text.secondary">{t('workoutSessionUx.noExerciseDemo')}</Typography>}
        {notes && <Typography sx={{ mt: 1.5, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{notes}</Typography>}
      </DialogContent>
      <DialogActions><Button onClick={close}>{t('common.close')}</Button></DialogActions>
    </Dialog>}
  </>;
}
