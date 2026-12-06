import { useState } from 'react';
import { IconButton, InputAdornment, TextField, type TextFieldProps } from '@mui/material';
import VisibilityIcon from '@mui/icons-material/Visibility';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import { useTranslation } from 'react-i18next';

type Props = Omit<TextFieldProps, 'type' | 'slotProps' | 'label'> & { label: string; readOnly?: boolean };

export default function PinTextField({ label, readOnly, ...field }: Props) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  return <TextField {...field} label={label} type={visible ? 'text' : 'password'}
    slotProps={{ input: { readOnly, endAdornment: <InputAdornment position="end">
      <IconButton edge="end" type="button" disabled={field.disabled || !field.value}
        aria-label={t(visible ? 'access.pin.hideCredential' : 'access.pin.showCredential', { label })}
        onMouseDown={event => event.preventDefault()} onClick={() => setVisible(previous => !previous)}>
        {visible ? <VisibilityOffIcon /> : <VisibilityIcon />}
      </IconButton>
    </InputAdornment> } }} />;
}
