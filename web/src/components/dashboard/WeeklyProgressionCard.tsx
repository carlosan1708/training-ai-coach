import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, Chip, Stack, Typography } from '@mui/material';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import { getRoutineSessionsPage, type RoutineSessionsCursor } from '../../firebase/firestore';
import { shiftDateKey } from '../../lib/dates';
import { weeklyProgression } from '../../lib/weeklyProgression';
import type { Routine, WorkoutSession } from '../../types/routine';

interface Props { uid: string; routine: Routine; today: string }

export default function WeeklyProgressionCard({ uid, routine, today }: Props) {
  const { t } = useTranslation();
  const [review, setReview] = useState<{ key: string; ready: boolean; sessions: WorkoutSession[] } | null>(null);
  const [errorKey, setErrorKey] = useState('');
  const routineId = routine.id;
  const key = `${uid}:${routineId}:${today}`;

  useEffect(() => {
    let canceled = false;
    const from = shiftDateKey(today, -7);
    const load = async () => {
      const sessions: WorkoutSession[] = [];
      let cursor: RoutineSessionsCursor | undefined;
      do {
        const page = await getRoutineSessionsPage(uid, routineId, cursor, 30, { from, through: today });
        if (canceled) return;
        sessions.push(...page.sessions.filter(session => session.status === 'completed'));
        cursor = page.hasMore ? page.cursor ?? undefined : undefined;
      } while (cursor);

      let ready = sessions.some(session => session.date === from);
      if (!ready) {
        do {
          const page = await getRoutineSessionsPage(uid, routineId, cursor, 30, { through: shiftDateKey(from, -1) });
          if (canceled) return;
          ready = page.sessions.some(session => session.status === 'completed');
          cursor = page.hasMore ? page.cursor ?? undefined : undefined;
        } while (!ready && cursor);
      }
      setReview({ key, ready, sessions });
      setErrorKey('');
    };
    void load().catch(() => { if (!canceled) setErrorKey(key); });
    return () => { canceled = true; };
  }, [uid, routineId, today, key]);

  const current = review?.key === key ? review : null;
  if (!current && errorKey !== key) return null;
  const rows = current?.ready ? weeklyProgression(routine, current.sessions) : [];
  return <Card component="section" aria-labelledby="weekly-progression-title" variant="outlined"><CardContent>
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1} alignItems="center">
        <TrendingUpIcon color="primary" fontSize="small" />
        <Typography id="weekly-progression-title" component="h2" variant="subtitle1" fontWeight={700}>{t('progression.title')}</Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary">{t(errorKey === key ? 'progression.error' : !current?.ready
        ? 'progression.waiting' : !current.sessions.length ? 'progression.noRecent' : 'progression.context', { routine: routine.name })}</Typography>
      {!!current?.sessions.length && rows.map(row => <Stack key={row.key} spacing={0.5} sx={{ borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
        <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center" justifyContent="space-between">
          <Typography variant="body2" fontWeight={650} sx={{ overflowWrap: 'anywhere' }}>{row.exercise}{row.day && ` · ${row.day}`}</Typography>
          <Chip size="small" color={row.advice === 'weight' || row.advice === 'reps' ? 'success' : 'default'} label={t(`progression.${row.advice}`)} />
        </Stack>
        <Typography variant="caption" color="text.secondary">{t(`progression.${row.advice}Hint`)}</Typography>
      </Stack>)}
    </Stack>
  </CardContent></Card>;
}
