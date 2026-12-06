import { useTranslation } from 'react-i18next';
import PinTextField from './PinTextField';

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
    <PinTextField required label={t('access.pin.newPin')} value={pin} onChange={event => onPinChange(event.target.value)}
      autoComplete="new-password" disabled={disabled} />
    <PinTextField required label={t('access.pin.confirmPin')} value={confirmation}
      onChange={event => onConfirmationChange(event.target.value)} autoComplete="new-password"
      disabled={disabled} error={mismatch} helperText={mismatch ? t('access.pin.mismatch') : undefined} />
  </>;
}
