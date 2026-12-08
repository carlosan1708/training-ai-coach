import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Accordion, AccordionDetails, AccordionSummary, Alert, Avatar, Box, Button, Card, CardContent, Container, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem, Snackbar, Stack, TextField, Typography } from '@mui/material';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import FitnessCenterRoundedIcon from '@mui/icons-material/FitnessCenterRounded';
import RestaurantOutlinedIcon from '@mui/icons-material/RestaurantOutlined';
import FavoriteBorderRoundedIcon from '@mui/icons-material/FavoriteBorderRounded';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import { serverTimestamp } from 'firebase/firestore';
import PageHeader from '../components/layout/PageHeader';
import PrivacyLinks from '../components/layout/PrivacyLinks';
import Step1About from './onboarding/Step1About';
import Step2Diet from './onboarding/Step2Diet';
import Step3Exercise from './onboarding/Step3Exercise';
import Step4Health from './onboarding/Step4Health';
import Step5Language from './onboarding/Step5Language';
import { useAuthStore } from '../store/authStore';
import { useProfileStore } from '../store/profileStore';
import { getWorkoutPoints, setProfile } from '../firebase/firestore';
import { changeAccountPin, linkAccountWithGoogle } from '../firebase/auth';
import { requestAccess } from '../firebase/access';
import type { UserProfile } from '../types/user';
import { getWorkoutWeightUnit } from '../lib/units';
import { defaultAvatarId, isAvatarSuggestion } from '../lib/trainingAvatar';
import { useTrainingAvatar } from '../hooks/useTrainingAvatar';
import { waitForWorkoutAutosaves } from '../lib/workoutAutosaves';
import TrainingAvatarSelector from '../components/TrainingAvatarSelector';
import PinCredentialFields from '../components/PinCredentialFields';
import PinTextField from '../components/PinTextField';

export default function ProfilePage() {
  const { t, i18n } = useTranslation();
  const currentUser = useAuthStore(state => state.currentUser);
  const uid = currentUser?.uid;
  const profile = useProfileStore(state => state.profileUid === uid ? state.profile : null);
  const avatarControls = useTrainingAvatar(uid);
  const hasAcceptedLevel = isAvatarSuggestion(avatarControls.preference);
  const [points, setPoints] = useState<{ uid: string; total: number | null }>();
  const [draft, setDraft] = useState<Partial<UserProfile>>(() => ({ ...profile }));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [changingPin, setChangingPin] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState('');
  const username = useProfileStore(state => state.approvalUid === uid ? state.pinUsername : null);
  const hasGoogle = currentUser?.providerData?.some(provider => provider.providerId === 'google.com');
  useEffect(() => {
    if (!uid || hasAcceptedLevel) return;
    let cancelled = false;
    const load = async () => {
      await waitForWorkoutAutosaves(uid);
      if (cancelled) return;
      const total = await getWorkoutPoints(uid);
      if (!cancelled) setPoints({ uid, total });
    };
    void load().catch(() => { if (!cancelled) setPoints({ uid, total: null }); });
    return () => { cancelled = true; };
  }, [uid, hasAcceptedLevel]);
  const linkGoogle = async () => {
    if (!currentUser || linking) return;
    setLinking(true); setLinkError('');
    try {
      const { user } = await linkAccountWithGoogle(currentUser);
      await user.getIdToken(true);
      await requestAccess();
    } catch (failure) {
      const code = (failure as { code?: string })?.code;
      setLinkError(code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use'
        ? 'access.pin.googleInUse' : 'access.pin.googleError');
    } finally { setLinking(false); }
  };
  const update = (partial: Partial<UserProfile>) => { setDraft(previous => ({ ...previous, ...partial })); setSaved(false); };
  const save = async () => {
    if (!currentUser || saving) return;
    const invalidOptional = (value: number | undefined, min: number, max: number) => value != null && (!Number.isFinite(value) || value < min || value > max);
    if (!draft.name?.trim() || draft.name.trim().length > 80) { setError(t('redesign.onboarding.nameError')); return; }
    if (invalidOptional(draft.age, 10, 120) || invalidOptional(draft.height_cm, 50, 300) || invalidOptional(draft.goal_weight_kg, 20, 500)) { setError(t('redesign.profile.invalidNumbers')); return; }
    const cleanList = (items?: string[]) => (items || []).map(item => item.trim()).filter(Boolean);
    const patch: Partial<UserProfile> = {
      ...draft, name: draft.name.trim(), units: 'metric',
      ui_language: i18n.language.startsWith('es') ? 'es' : 'en',
      intolerances: cleanList(draft.intolerances), disliked_foods: cleanList(draft.disliked_foods), preferred_cuisines: cleanList(draft.preferred_cuisines),
      updated_at: serverTimestamp(),
    };
    delete patch.training_avatar;
    setSaving(true); setError('');
    try {
      await setProfile(currentUser.uid, patch);
      const latest = useProfileStore.getState();
      if (latest.profileUid === currentUser.uid && latest.profile) latest.setProfile({ ...latest.profile, ...patch }, currentUser.uid);
      setDraft(previous => ({ ...previous, ...patch }));
      setSaved(true);
    } catch { setError(t('redesign.profile.saveError')); }
    finally { setSaving(false); }
  };
  const sections = [
    { id: 'about', icon: <PersonOutlineRoundedIcon />, title: 'redesign.profile.about', hint: 'redesign.profile.aboutHint', body: <Step1About draft={draft} onUpdate={update} /> },
    { id: 'training', icon: <FitnessCenterRoundedIcon />, title: 'redesign.profile.training', hint: 'redesign.profile.trainingHint', body: <Stack spacing={3}><Step3Exercise draft={draft} onUpdate={update} /><TextField select fullWidth label={t('weightInput.workoutUnit')} value={getWorkoutWeightUnit(draft)} helperText={t('redesign.profile.bodyUnits')} onChange={event => update({ workout_weight_unit: event.target.value as 'kg' | 'lb' })}><MenuItem value="lb">lb</MenuItem><MenuItem value="kg">kg</MenuItem></TextField></Stack> },
    { id: 'diet', icon: <RestaurantOutlinedIcon />, title: 'redesign.profile.nutrition', hint: 'redesign.profile.nutritionHint', body: <Step2Diet draft={draft} onUpdate={update} /> },
    { id: 'health', icon: <FavoriteBorderRoundedIcon />, title: 'redesign.profile.health', hint: 'redesign.profile.healthHint', body: <Step4Health draft={draft} onUpdate={update} /> },
    { id: 'coach', icon: <AutoAwesomeOutlinedIcon />, title: 'redesign.profile.coach', hint: 'redesign.profile.coachHint', body: <Step5Language draft={draft} onUpdate={update} /> },
  ];
  return <Container maxWidth="lg" sx={{ py: { xs: 3, md: 4 }, px: { xs: 2, sm: 3, md: 4 } }}>
    <Stack spacing={3}>
      <PageHeader eyebrow={t('redesign.profile.eyebrow')} title={t('redesign.profile.title')} description={t('redesign.profile.description')} />
      <Grid container spacing={3} alignItems="flex-start">
        <Grid size={{ xs: 12, md: 4 }}>
          <Card><CardContent>
            <Avatar sx={{ width: 64, height: 64, bgcolor: '#eee3fe', color: 'primary.main', fontWeight: 750, fontSize: 26, mb: 2 }}>{draft.name?.charAt(0).toUpperCase() || <PersonOutlineRoundedIcon />}</Avatar>
            <Typography variant="h6" sx={{ overflowWrap: 'anywhere' }}>{draft.name || currentUser?.displayName}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere', mt: 0.5 }}>{currentUser?.email}</Typography>
            {uid && <Box sx={{ mt: 3 }}>
              <TrainingAvatarSelector key={uid} total={points?.uid === uid ? points.total : undefined}
                defaultId={defaultAvatarId(profile?.age)} avatarControls={avatarControls} />
            </Box>}
            {username && <Stack spacing={1} sx={{ mt: 2 }}>
              <Typography>{t('access.pin.accountUsername', { username })}</Typography>
              <Button variant="outlined" onClick={() => setChangingPin(true)} sx={{ minHeight: 48 }}>{t('access.pin.change')}</Button>
              {hasGoogle ? <Typography>{t('access.pin.googleLinked')}</Typography>
                : <Button variant="outlined" onClick={() => { void linkGoogle(); }} disabled={linking} sx={{ minHeight: 48 }}>
                  {t('access.pin.linkGoogle')}
                </Button>}
              {linkError && <Alert severity="error">{t(linkError)}</Alert>}
            </Stack>}
            <Box sx={{ mt: 3, p: 2, bgcolor: '#f7f4fc', borderRadius: 3 }}><Typography variant="body2" fontWeight={650}>{t('redesign.profile.yourPace')}</Typography><Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>{t('redesign.profile.yourPaceHint')}</Typography></Box>
            <Box sx={{ mt: 3 }}><PrivacyLinks /></Box>
          </CardContent></Card>
        </Grid>
        <Grid size={{ xs: 12, md: 8 }}>
          <Stack spacing={2}>
            {error && <Alert severity="error" role="alert">{error}</Alert>}
            <Box inert={saving} sx={{ opacity: saving ? 0.65 : 1 }}>
              {sections.map((section, index) => <Accordion key={section.id} defaultExpanded={index === 0} disableGutters elevation={0} sx={{ mb: 1.5, border: 1, borderColor: 'divider', borderRadius: '18px !important', '&:before': { display: 'none' }, overflow: 'hidden' }}>
                <AccordionSummary expandIcon={<ExpandMoreRoundedIcon />} sx={{ px: { xs: 2, sm: 3 }, py: 1, minHeight: 82 }} id={'profile-' + section.id} aria-controls={'profile-' + section.id + '-content'}>
                  <Stack direction="row" spacing={1.5} alignItems="center"><Box sx={{ color: 'primary.main', bgcolor: '#f1eafb', borderRadius: 2.5, width: 38, height: 38, display: 'grid', placeItems: 'center', flexShrink: 0 }}>{section.icon}</Box><Box><Typography fontWeight={700} variant="body2">{t(section.title)}</Typography><Typography variant="caption" color="text.secondary">{t(section.hint)}</Typography></Box></Stack>
                </AccordionSummary>
                <AccordionDetails id={'profile-' + section.id + '-content'} sx={{ px: { xs: 2, sm: 3 }, pb: 3 }}>{section.body}</AccordionDetails>
              </Accordion>)}
            </Box>
            <Box sx={{ position: 'sticky', bottom: { xs: 82, md: 16 }, border: 1, borderColor: 'divider', bgcolor: 'rgba(255,255,255,0.96)', backdropFilter: 'blur(12px)', p: 2, borderRadius: 3, zIndex: 10 }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1.5}>
                <Typography variant="caption" color="text.secondary">{t('redesign.profile.saveHint')}</Typography>
                <Button variant="contained" disabled={saving} startIcon={!saving && <CheckRoundedIcon />} onClick={() => { void save(); }} sx={{ flexShrink: 0 }}>{t(saving ? 'redesign.profile.saving' : 'redesign.profile.save')}</Button>
              </Stack>
            </Box>
          </Stack>
        </Grid>
      </Grid>
    </Stack>
    <Snackbar open={saved} autoHideDuration={3500} onClose={() => setSaved(false)} sx={{ bottom: { xs: 150, md: 24 } }}><Alert severity="success" onClose={() => setSaved(false)}>{t('redesign.profile.saved')}</Alert></Snackbar>
    {changingPin && currentUser && username && <ChangePinDialog key={currentUser.uid}
      username={username} onClose={() => setChangingPin(false)} />}
  </Container>;
}

function ChangePinDialog({ username, onClose }: { username: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const valid = !!current && !!newPin && newPin === confirmation;
  if (changed) return <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="change-pin-title">
    <DialogTitle id="change-pin-title">{t('access.pin.change')}</DialogTitle>
    <DialogContent>
      <Stack spacing={2} sx={{ pt: 0.5 }}>
        <Alert severity="success">{t('access.pin.changed')}</Alert>
        <PinTextField readOnly label={t('access.pin.newPin')} value={newPin} autoComplete="off" />
      </Stack>
    </DialogContent>
    <DialogActions><Button onClick={onClose}>{t('common.close')}</Button></DialogActions>
  </Dialog>;
  return <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="change-pin-title">
    <Box component="form" onSubmit={event => {
      event.preventDefault();
      if (!valid || busy) return;
      setBusy(true); setError(false);
      void changeAccountPin(username, current, newPin).then(() => {
        setCurrent(''); setConfirmation(''); setChanged(true);
      })
        .catch(() => setError(true)).finally(() => setBusy(false));
    }}>
      <DialogTitle id="change-pin-title">{t('access.pin.change')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          <PinTextField label={t('access.pin.current')} value={current} onChange={event => setCurrent(event.target.value)}
            autoComplete="current-password" disabled={busy} />
          <PinCredentialFields pin={newPin} confirmation={confirmation} disabled={busy} onPinChange={setNewPin} onConfirmationChange={setConfirmation} />
          {error && <Alert severity="error">{t('access.pin.changeError')}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
        <Button type="submit" variant="contained" disabled={!valid || busy}>{t('common.save')}</Button>
      </DialogActions>
    </Box>
  </Dialog>;
}
