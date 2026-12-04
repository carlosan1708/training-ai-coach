import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Stack, TextField } from '@mui/material';
import { setUpPinAccess, type Person } from '../../firebase/access';

export default function PinSetupForm({ person, onCreated }: { person?: Person; onCreated?: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [username, setUsername] = useState(person?.pin_username ?? '');
  const [credential, setCredential] = useState<{ username: string; pin: string }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (credential) return <Stack spacing={1.5}>
    <Alert severity="success">{t('access.pin.ready', { username: credential.username })}</Alert>
    <TextField label={t('access.pin.newPin')} value={credential.pin} slotProps={{ input: { readOnly: true } }} />
  </Stack>;

  return <Stack component="form" spacing={1.5} onSubmit={event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    void Promise.resolve().then(() => setUpPinAccess({
      ...(person ? { uid: person.uid } : { displayName: name.trim() }), username: username.trim(),
    })).then(result => {
      setCredential(result);
      onCreated?.();
    }).catch((failure: { message?: string; code?: string }) => setError(failure.message === 'access.pin.demo'
      ? 'access.pin.demo' : failure.code?.endsWith('already-exists') ? 'access.pin.taken' : 'access.pin.error'))
      .finally(() => setBusy(false));
  }}>
    {!person && <TextField required value={name} label={t('access.pin.name')} disabled={busy}
      onChange={event => setName(event.target.value)} slotProps={{ htmlInput: { maxLength: 100 } }} />}
    <TextField required value={username} label={t('access.pin.username')} disabled={busy}
      onChange={event => setUsername(event.target.value)} slotProps={{ input: { readOnly: !!person?.pin_username }, htmlInput: { maxLength: 40, autoComplete: 'off' } }} />
    {error && <Alert severity="error">{t(error)}</Alert>}
    <Button type="submit" variant="contained" disabled={busy || (!person && !name.trim()) ||
      !/^[a-z0-9][a-z0-9_.-]{0,39}$/i.test(username.trim())} sx={{ minHeight: 48 }}>
      {t('access.pin.saveAccess')}
    </Button>
  </Stack>;
}
