import { useState } from 'react';
import { Alert, Button, Stack } from '@mui/material';
import ArchiveOutlinedIcon from '@mui/icons-material/ArchiveOutlined';
import UnarchiveOutlinedIcon from '@mui/icons-material/UnarchiveOutlined';
import { useTranslation } from 'react-i18next';
import { setRoutineArchived } from '../../firebase/firestore';
import { useAuthStore } from '../../store/authStore';
import { useProfileStore } from '../../store/profileStore';
import type { Routine } from '../../types/routine';

interface Props {
  routine: Routine;
  onSaved: (archived: boolean) => void;
}

export default function RoutineArchiveButton({ routine, onSaved }: Props) {
  const { t } = useTranslation();
  const uid = useAuthStore(state => state.currentUser?.uid);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const toggle = async () => {
    if (!uid || saving) return;
    const archived = !routine.archived;
    setSaving(true);
    setFailed(false);
    try {
      await setRoutineArchived(uid, routine.id, archived);
      if (useAuthStore.getState().currentUser?.uid !== uid) return;
      const latest = useProfileStore.getState();
      if (archived && latest.profileUid === uid && latest.profile?.preferred_routine_id === routine.id) {
        latest.setProfile({ ...latest.profile, preferred_routine_id: null }, uid);
      }
      onSaved(archived);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return <Stack>
    <Button size="small" onClick={toggle} disabled={saving || !uid} sx={{ minHeight: 44 }}
      startIcon={routine.archived ? <UnarchiveOutlinedIcon /> : <ArchiveOutlinedIcon />}>
      {t(routine.archived ? 'routines.restore' : 'routines.archive')}
    </Button>
    {failed && <Alert severity="error">{t('common.error')}</Alert>}
  </Stack>;
}
