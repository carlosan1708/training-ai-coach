import { Link, Stack } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

export default function PrivacyLinks() {
  const { t } = useTranslation();
  return (
    <Stack component="nav" aria-label={t('privacy.links')} direction="row" gap={2} flexWrap="wrap">
      <Link component={RouterLink} to="/privacy" variant="body2">{t('privacy.title')}</Link>
      <Link component={RouterLink} to="/delete-account" variant="body2">{t('privacy.deletionTitle')}</Link>
    </Stack>
  );
}
