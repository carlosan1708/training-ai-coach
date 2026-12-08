import { Button, Card, CardContent, Container, Link, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import LanguageSwitcher from '../components/layout/LanguageSwitcher';

const supportEmail = 'aicoach080@gmail.com';
const policySections = [
  { title: 'dataTitle', paragraphs: ['account', 'training', 'coach', 'usage'] },
  { title: 'usesTitle', paragraphs: ['uses', 'firebase', 'openai', 'assets'] },
  { title: 'securityTitle', paragraphs: ['security', 'retention'] },
  { title: 'controlsTitle', paragraphs: ['controls'] },
];

export default function PrivacyPage({ deletion = false }: { deletion?: boolean }) {
  const { t } = useTranslation();
  return (
    <Container component="main" maxWidth="md" sx={{ py: { xs: 3, sm: 6 } }}>
      <Stack spacing={3}>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Link component={RouterLink} to="/" variant="body2">{t('privacy.back')}</Link>
          <LanguageSwitcher />
        </Stack>
        <Card>
          <CardContent sx={{ p: { xs: 3, sm: 5 } }}>
            <Stack component="article" spacing={3.5}>
              <Stack spacing={1}>
                <Typography variant="overline" color="primary.main">AI Coach CR</Typography>
                <Typography component="h1" variant="h4">{t(deletion ? 'privacy.deletionTitle' : 'privacy.title')}</Typography>
                {!deletion && <Typography variant="body2" color="text.secondary">{t('privacy.updated')}</Typography>}
              </Stack>
              {deletion ? (
                <Stack spacing={2}>
                  {['deletionIntro', 'deletionHow', 'deletionCredentials'].map(key => (
                    <Typography component="p" key={key}>{t('privacy.' + key)}</Typography>
                  ))}
                  <Button component="a" variant="contained" sx={{ alignSelf: 'flex-start' }}
                    href={`mailto:${supportEmail}?subject=${encodeURIComponent(t('privacy.deletionSubject'))}`}>
                    {t('privacy.deletionEmail')}
                  </Button>
                  <Link href={`mailto:${supportEmail}`} sx={{ alignSelf: 'flex-start' }}>{supportEmail}</Link>
                  <Typography component="p">{t('privacy.deletionScope')}</Typography>
                  <Typography component="p">{t('privacy.deletionLimit')}</Typography>
                  <Link component={RouterLink} to="/privacy" sx={{ alignSelf: 'flex-start' }}>{t('privacy.title')}</Link>
                </Stack>
              ) : (
                <>
                  <Typography component="p">{t('privacy.intro', { email: supportEmail })}</Typography>
                  {policySections.map(section => (
                    <Stack component="section" key={section.title} spacing={1.25}>
                      <Typography component="h2" variant="h6">{t('privacy.' + section.title)}</Typography>
                      {section.paragraphs.map(key => <Typography component="p" key={key}>{t('privacy.' + key)}</Typography>)}
                    </Stack>
                  ))}
                  <Stack spacing={1.25} alignItems="flex-start">
                    <Link href={`mailto:${supportEmail}`}>{supportEmail}</Link>
                    <Link component={RouterLink} to="/delete-account">{t('privacy.deletionTitle')}</Link>
                  </Stack>
                </>
              )}
            </Stack>
          </CardContent>
        </Card>
      </Stack>
    </Container>
  );
}
