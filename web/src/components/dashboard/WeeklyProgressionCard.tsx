import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Box, Card, CardContent, Stack, Typography } from '@mui/material';
import { getRoutineSessionsPage, type RoutineSessionsCursor } from '../../firebase/firestore';
import { shiftDateKey } from '../../lib/dates';
import { getScheduledWorkouts, workoutMatchesSession, type ScheduledWorkout } from '../../lib/trainingSchedule';
import type { WeeklyReport } from '../../types/report';
import type { Routine, WorkoutSession } from '../../types/routine';

interface Props { uid: string; routine: Routine; today: string; report?: WeeklyReport | null }

const previewLimit = 3;
type Movement = { name: string; day?: string; done: number; pending: number };

function summarizeWeek(routine: Routine, sessions: WorkoutSession[], start: string, today: string) {
  const movements = new Map<string, Movement>();
  const add = (name: string, day: string | undefined, done: number, pending: number) => {
    const key = JSON.stringify([day ?? '', name.trim().toLocaleLowerCase()]);
    const current = movements.get(key);
    if (current) { current.done += done; current.pending += pending; }
    else movements.set(key, { name, day, done, pending });
  };
  for (const session of sessions) {
    const day = routine.days?.find(item => item.id === session.day_id)?.name ?? session.day_name;
    for (const exercise of session.exercises) {
      const done = exercise.sets.filter(set => set.done).length;
      add(exercise.name, day, done, exercise.sets.length - done);
    }
  }
  // Count scheduled work on days already past. A session moved within the
  // same week can cover that plan. Use its actual sets for any unfinished work.
  const planned: { date: string; workout: ScheduledWorkout }[] = [];
  for (let date = start; date <= today; date = shiftDateKey(date, 1)) {
    for (const workout of getScheduledWorkouts(routine, date)) planned.push({ date, workout });
  }
  const unmatched = [...sessions];
  const unlogged = planned.filter(({ date, workout }) => {
    const exact = unmatched.findIndex(session => session.date === date && workoutMatchesSession(workout, session));
    if (exact < 0) return true;
    unmatched.splice(exact, 1);
    return false;
  });
  for (const { date, workout } of unlogged) {
    if (date === today) continue;
    const moved = unmatched.findIndex(session => workoutMatchesSession(workout, session));
    if (moved >= 0) { unmatched.splice(moved, 1); continue; }
    for (const exercise of workout.day?.exercises ?? routine.exercises) {
      add(exercise.name, workout.day?.name, 0, exercise.sets);
    }
  }
  return [...movements.values()];
}

export default function WeeklyProgressionCard({ uid, routine, today, report }: Props) {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const [review, setReview] = useState<{ key: string; sessions: WorkoutSession[] } | null>(null);
  const routineId = routine.id;
  const key = JSON.stringify([uid, routineId, today]);
  const start = shiftDateKey(today, -6);

  useEffect(() => {
    let canceled = false;
    const load = async () => {
      let cursor: RoutineSessionsCursor | undefined;
      let hasCompletedBeforeWeek = false;
      do {
        const page = await getRoutineSessionsPage(uid, routineId, cursor, 30, { through: shiftDateKey(start, -1) });
        if (canceled) return;
        hasCompletedBeforeWeek = page.sessions.some(session => session.status === 'completed');
        cursor = page.hasMore ? page.cursor ?? undefined : undefined;
      } while (!hasCompletedBeforeWeek && cursor);
      if (!hasCompletedBeforeWeek) return;

      cursor = undefined;
      const sessions: WorkoutSession[] = [];
      do {
        const page = await getRoutineSessionsPage(uid, routineId, cursor, 30, { from: start, through: today });
        if (canceled) return;
        sessions.push(...page.sessions.filter(session => session.status === 'completed'));
        cursor = page.hasMore ? page.cursor ?? undefined : undefined;
      } while (cursor);
      setReview({ key, sessions });
    };
    void load().catch(() => { if (!canceled) setReview(null); });
    return () => { canceled = true; };
  }, [uid, routineId, today, start, key]);

  if (review?.key !== key) return null;
  const movements = summarizeWeek(routine, review.sessions, start, today);
  const groups = [
    { key: 'done', movements: movements.filter(row => row.done > 0) },
    { key: 'pending', movements: movements.filter(row => row.pending > 0) },
  ];
  const renderMovement = (row: Movement) => <Box component="li" key={JSON.stringify([row.day, row.name])}
    sx={{ overflowWrap: 'anywhere' }}>
    {row.name}{row.day && movements.some(other => other !== row && other.name === row.name) ? ` · ${row.day}` : ''}
  </Box>;
  // The general report is account-wide. Show its workout narrative only when
  // it overlaps this review and refers to the same routine alone.
  const note = report && report.week_end >= start && report.week_end <= today
    && report.stats?.routines_done?.length === 1 && report.stats.routines_done[0] === routine.name
    && typeof report.workout_recap === 'string' ? report.workout_recap.trim() : '';
  const noteDate = note && report && report.week_end !== today ? new Intl.DateTimeFormat(i18n.resolvedLanguage,
    { day: 'numeric', month: 'long' }).format(new Date(`${report.week_end}T12:00:00`)) : null;

  return <Card component="section" aria-labelledby={titleId} variant="outlined"><CardContent>
    <Stack spacing={1.5}>
      <Typography id={titleId} component="h2" variant="h6">{t('progression.title')}</Typography>
      {note && <Box sx={{ overflowWrap: 'anywhere' }}>
        {noteDate && <Typography variant="body2" color="text.secondary">{t('progression.noteDate', { date: noteDate })}</Typography>}
        <Typography>{note}</Typography>
      </Box>}
      {movements.length === 0 && <Typography>{t('progression.noWorkouts')}</Typography>}
      {groups.map(group => {
        if (!group.movements.length) return null;
        return <Box key={group.key} component="section" aria-label={t(`progression.${group.key}`)}>
          <Typography component="h3" variant="subtitle1" fontWeight={700}>{t(`progression.${group.key}`)}</Typography>
          <Stack component="ul" spacing={0.5} sx={{ pl: 2.5, my: 0.5 }}>{group.movements.slice(0, previewLimit).map(renderMovement)}</Stack>
          {group.movements.length > previewLimit && <Box component="details">
            <Box component="summary" sx={{ minHeight: 44, py: 1.25, cursor: 'pointer', color: 'primary.dark',
              '&:focus-visible': { outline: '2px solid currentColor', outlineOffset: 2 } }}>
              {t('progression.seeMore', { count: group.movements.length - previewLimit })}
            </Box>
            <Stack component="ul" spacing={0.5} sx={{ pl: 2.5, my: 0.5 }}>{group.movements.slice(previewLimit).map(renderMovement)}</Stack>
          </Box>}
        </Box>;
      })}
    </Stack>
  </CardContent></Card>;
}
