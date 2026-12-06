import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Stack, TextField } from '@mui/material';
import { setUpPinAccess, type Person } from '../../firebase/access';
import PinCredentialFields from '../PinCredentialFields';
import PinTextField from '../PinTextField';

export default function PinSetupForm({ person, onCreated }: { person?: Person; onCreated?: (username: string) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [username, setUsername] = useState(person?.pin_username ?? '');
  const [pin, setPin] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [savedUsername, setSavedUsername] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const valid = (person || name.trim()) && /^[a-z0-9][a-z0-9_.-]{0,39}$/i.test(username.trim())
    && !!pin && pin === confirmation;
  if (savedUsername) return <Stack spacing={2}>
    <Alert severity="success">{t('access.pin.ready', { username: savedUsername })}</Alert>
    <PinTextField readOnly label={t('access.pin.newPin')} value={pin} autoComplete="off" />
  </Stack>;

  return <Stack component="form" spacing={1.5} onSubmit={event => {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true); setError('');
    void Promise.resolve().then(() => setUpPinAccess({
      ...(person ? { uid: person.uid } : { displayName: name.trim() }), username: username.trim(), pin,
    })).then(result => {
      setConfirmation(''); setSavedUsername(result.username);
      onCreated?.(result.username);
    }).catch((failure: { message?: string; code?: string }) => setError(failure.message === 'access.pin.demo'
      ? 'access.pin.demo' : failure.code?.endsWith('already-exists') ? 'access.pin.taken' : 'access.pin.error'))
      .finally(() => setBusy(false));
  }}>
    {!person && <TextField required value={name} label={t('access.pin.name')} disabled={busy}
      onChange={event => setName(event.target.value)} slotProps={{ htmlInput: { maxLength: 100 } }} />}
    <TextField required value={username} label={t('access.pin.username')} disabled={busy}
      onChange={event => setUsername(event.target.value)} slotProps={{ input: { readOnly: !!person?.pin_username }, htmlInput: { maxLength: 40, autoComplete: 'off' } }} />
    <PinCredentialFields pin={pin} confirmation={confirmation} disabled={busy} onPinChange={setPin} onConfirmationChange={setConfirmation} />
    {error && <Alert severity="error">{t(error)}</Alert>}
    <Button type="submit" variant="contained" disabled={busy || !valid} sx={{ minHeight: 48 }}>
      {t(person?.pin_username ? 'access.pin.reset' : 'access.pin.saveAccess')}
    </Button>
  </Stack>;
}
