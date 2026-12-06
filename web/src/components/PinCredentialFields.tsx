import { TextField } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { validPinCredential } from '../lib/pinCredentials';

interface Props {
  pin: string;
  confirmation: string;
  disabled: boolean;
  onPinChange: (value: string) => void;
  onConfirmationChange: (value: string) => void;
}

export default function PinCredentialFields({ pin, confirmation, disabled, onPinChange, onConfirmationChange }: Props) {
  const { t } = useTranslation();
  const mismatch = !!confirmation && confirmation !== pin;
  return <>
    <TextField required label={t('access.pin.newPin')} value={pin} onChange={event => onPinChange(event.target.value)}
      type="password" autoComplete="new-password" disabled={disabled} error={!!pin && !validPinCredential(pin)}
      helperText={t('access.pin.requirements')} slotProps={{ htmlInput: { maxLength: 256 } }} />
    <TextField required label={t('access.pin.confirmPin')} value={confirmation}
      onChange={event => onConfirmationChange(event.target.value)} type="password" autoComplete="new-password"
      disabled={disabled} error={mismatch} helperText={mismatch ? t('access.pin.mismatch') : undefined}
      slotProps={{ htmlInput: { maxLength: 256 } }} />
  </>;
}
