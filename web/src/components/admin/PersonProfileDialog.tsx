import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { collection, documentId, getDocsFromServer, limit, orderBy, query, startAfter } from 'firebase/firestore';
import { getBlob, list, ref } from 'firebase/storage';
import { db, storage } from '../../firebase/config';
import { isDemoMode } from '../../demo';
import type { Person } from '../../firebase/access';

const sections = ['profile', 'routines', 'workout_sessions', 'logs', 'measurement_entries', 'measurement_imports',
  'body_composition_reports', 'progress_insights', 'meal_plans', 'chat_sessions', 'chat_memory', 'measurement_memory', 'weekly_reports',
  'body_files', 'plan_files', 'photo_files'] as const;
type Section = typeof sections[number];
const folders = { body_files: 'body_composition_reports', plan_files: 'meal_plans', photo_files: 'meal_photos' } as const;
const pageSize = 20;
type Entry = { id: string; data?: Record<string, unknown>; path?: string };
type Page = { entries: Entry[]; next?: string };

async function readPage(person: Person, section: Section, cursor?: string): Promise<Page> {
  if (isDemoMode()) {
    return { entries: person.uid === 'demo-sam' && section === 'profile'
      ? [{ id: 'data', data: { name: person.displayName, training_goal: 'general' } }] : [] };
  }
  if (section === 'body_files' || section === 'plan_files' || section === 'photo_files') {
    const page = await list(ref(storage, `users/${person.uid}/${folders[section]}`), { maxResults: pageSize, pageToken: cursor });
    return { entries: page.items.map(item => ({ id: item.name, path: item.fullPath })), next: page.nextPageToken };
  }
  const records = await getDocsFromServer(query(collection(db, 'users', person.uid, section),
    orderBy(documentId()), ...(cursor ? [startAfter(cursor)] : []), limit(pageSize + 1)));
  const entries = records.docs.slice(0, pageSize).map(document => ({ id: document.id, data: document.data() }));
  return { entries, next: records.size > pageSize ? entries.at(-1)?.id : undefined };
}

function valueForDisplay(value: unknown, language: string): React.ReactNode {
  if (value == null) return '—';
  if (typeof value === 'boolean') return value ? '✓' : '—';
  if (typeof value === 'string') return /^https?:.*[?&]token=/i.test(value) ? '—' : value;
  if (typeof value === 'number') return new Intl.NumberFormat(language, { maximumFractionDigits: 8 }).format(value);
  if (Array.isArray(value)) return value.length ? <Stack component="ul" spacing={0.5} sx={{ pl: 2.5, my: 0 }}>
    {value.map((entry, index) => <Box component="li" key={index}>{valueForDisplay(entry, language)}</Box>)}
  </Stack> : '—';
  if (typeof value === 'object') {
    if ('toDate' in value && typeof value.toDate === 'function') return (value.toDate() as Date).toLocaleString(language);
    return <RecordFields data={value as Record<string, unknown>} language={language} />;
  }
  return '—';
}

function RecordFields({ data, language }: { data: Record<string, unknown>; language: string }) {
  const { t } = useTranslation();
  return <Stack component="dl" spacing={0.75} sx={{ my: 0, minWidth: 0 }}>
    {Object.entries(data).map(([field, value]) => <Box key={field} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      <Typography component="dt" variant="body2" fontWeight={700}>
        {t(`access.personProfile.fields.${field}`, { defaultValue: field.replaceAll('_', ' ') })}
      </Typography>
      <Box component="dd" sx={{ ml: 0, pl: 1, whiteSpace: 'pre-wrap' }}>{valueForDisplay(value, language)}</Box>
    </Box>)}
  </Stack>;
}

export default function PersonProfileDialog({ person, onClose, signInSetup }: {
  person: Person;
  onClose: () => void;
  signInSetup?: React.ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const [section, setSection] = useState<Section>('profile');
  const [request, setRequest] = useState(0);
  const [page, setPage] = useState<Page & { section: Section }>();
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const current = page?.section === section ? page : undefined;

  useEffect(() => {
    let active = true;
    void readPage(person, section).then(result => {
      if (active) setPage({ ...result, section });
    }).catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [person, section, request]);

  const nextPage = async () => {
    if (!current?.next || loading) return;
    setLoading(true); setError(false);
    try {
      const result = await readPage(person, section, current.next);
      setPage(previous => previous?.section === section ? { ...result, section, entries: [...previous.entries, ...result.entries] } : previous);
    } catch { setError(true); }
    finally { setLoading(false); }
  };
  const download = async (entry: Entry) => {
    if (!entry.path?.startsWith(`users/${person.uid}/`)) return;
    setError(false);
    try {
      const blob = await getBlob(ref(storage, entry.path), 20 * 1024 * 1024);
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = entry.id;
      link.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
    } catch { setError(true); }
  };

  return <Dialog open onClose={onClose} fullWidth maxWidth="md" aria-labelledby="person-profile-title">
    <DialogTitle id="person-profile-title">{person.displayName || person.email}</DialogTitle>
    <DialogContent dividers>
      <Stack spacing={2}>
        {!!person.email && <Typography color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{person.email}</Typography>}
        {signInSetup}
        <TextField select fullWidth value={section} disabled={loading && !!current} label={t('access.personProfile.section')}
          onChange={event => { setLoading(true); setError(false); setSection(event.target.value as Section); }}>
          {sections.map(value => <MenuItem key={value} value={value}>{t(`access.personProfile.sections.${value}`)}</MenuItem>)}
        </TextField>
        {loading && <LinearProgress aria-label={t('common.loading')} />}
        {error && <Alert severity="error" action={<Button onClick={() => {
          setLoading(true); setError(false); setRequest(value => value + 1);
        }}>{t('access.retry')}</Button>}>{t('access.personProfile.error')}</Alert>}
        {!loading && !error && !current?.entries.length && <Typography>{t('access.personProfile.empty')}</Typography>}
        {current?.entries.map(entry => entry.path
          ? <Button key={entry.path} onClick={() => { void download(entry); }} sx={{ alignSelf: 'flex-start', textTransform: 'none', overflowWrap: 'anywhere' }}>{entry.id}</Button>
          : entry.data && (section === 'profile' ? <RecordFields key={entry.id} data={entry.data} language={i18n.language} />
            : <Box key={entry.id} component="details" sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
                <Typography component="summary" sx={{ cursor: 'pointer', overflowWrap: 'anywhere' }}>
                  {String(entry.data.name ?? entry.data.title ?? entry.data.routine_name ?? entry.data.headline ?? entry.data.source_name ?? entry.data.date ?? entry.id)}
                  {entry.data.date && entry.data.date !== entry.id && entry.data.date !== (entry.data.name ?? entry.data.title)
                    && (entry.data.routine_name || entry.data.name) ? ` · ${String(entry.data.date)}` : ''}
                </Typography>
                <Box sx={{ mt: 1 }}><RecordFields data={entry.data} language={i18n.language} /></Box>
              </Box>))}
        {current?.next && <Button disabled={loading} onClick={() => { void nextPage(); }}>{t('access.loadMore')}</Button>}
      </Stack>
    </DialogContent>
    <DialogActions><Button onClick={onClose} sx={{ minHeight: 48 }}>{t('access.personProfile.close')}</Button></DialogActions>
  </Dialog>;
}
