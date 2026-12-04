import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Stack, TextField } from '@mui/material';
import { setUpPinAccess, type Person } from '../../firebase/access';

export default function PinSetupForm({ person, onCreated }: { person?: Person; onCreated?: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [username, setUsername] = useState(person?.pin_username ?? '');
  const [pin, setPin] = useState('');
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  if (link) return <Stack spacing={1.5}>
    <Alert severity="success">{t('access.pin.shareLink')}</Alert>
    <TextField value={link} label={t('access.pin.activationLink')} slotProps={{ input: { readOnly: true } }}
      onFocus={event => event.target.select()} />
    <Button variant="outlined" onClick={() => {
      void navigator.clipboard.writeText(link).then(() => setCopied(true)).catch(() => setError('access.errors.copy'));
    }}>{t(copied ? 'access.copied' : 'access.copy')}</Button>
    {error && <Alert severity="error">{t(error)}</Alert>}
  </Stack>;

  return <Stack component="form" spacing={1.5} onSubmit={event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    void Promise.resolve().then(() => setUpPinAccess({
      ...(person ? { uid: person.uid } : { displayName: name.trim() }), username: username.trim(), pin,
    })).then(result => {
      const params = new URLSearchParams({ pinSetup: result.activation, user: result.username });
      setLink(`${window.location.origin}/#${params}`);
      setPin('');
      onCreated?.();
    }).catch((failure: { message?: string; code?: string }) => setError(failure.message === 'access.pin.demo'
      ? 'access.pin.demo' : failure.code?.endsWith('already-exists') ? 'access.pin.taken' : 'access.pin.error'))
      .finally(() => setBusy(false));
  }}>
    {!person && <TextField required value={name} label={t('access.pin.name')} disabled={busy}
      onChange={event => setName(event.target.value)} slotProps={{ htmlInput: { maxLength: 100 } }} />}
    <TextField required value={username} label={t('access.pin.username')} disabled={busy}
      onChange={event => setUsername(event.target.value)} slotProps={{ input: { readOnly: !!person?.pin_username }, htmlInput: { maxLength: 40, autoComplete: 'off' } }} />
    <TextField required type="password" value={pin} label={t('access.pin.pin')} disabled={busy}
      onChange={event => setPin(event.target.value)} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 12, autoComplete: 'new-password' } }} />
    {error && <Alert severity="error">{t(error)}</Alert>}
    <Button type="submit" variant="contained" disabled={busy || (!person && !name.trim()) ||
      !/^[a-z0-9][a-z0-9_.-]{0,39}$/i.test(username.trim()) || !/^\d{4,12}$/.test(pin)} sx={{ minHeight: 48 }}>
      {t('access.pin.createLink')}
    </Button>
  </Stack>;
}
