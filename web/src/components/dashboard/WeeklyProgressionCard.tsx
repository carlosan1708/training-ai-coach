import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, Stack, Typography } from '@mui/material';
import { getRoutineSessionsPage, type RoutineSessionsCursor } from '../../firebase/firestore';
import { shiftDateKey } from '../../lib/dates';
import { getScheduledWorkouts, workoutMatchesSession, type ScheduledWorkout } from '../../lib/trainingSchedule';
import type { Routine, WorkoutSession } from '../../types/routine';

interface Props { uid: string; routine: Routine; today: string }

function countUnloggedWorkouts(routine: Routine, sessions: WorkoutSession[], start: string, today: string) {
  // Match exact dates first, so a workout completed on its planned date
  // cannot also cover a different day that has no matching session.
  const planned: { date: string; workout: ScheduledWorkout }[] = [];
  for (let date = start; date <= today; date = shiftDateKey(date, 1)) {
    for (const workout of getScheduledWorkouts(routine, date)) {
      if ((workout.day?.exercises ?? routine.exercises).length) planned.push({ date, workout });
    }
  }
  const unmatched = [...sessions];
  const unlogged = planned.filter(({ date, workout }) => {
    const exact = unmatched.findIndex(session => session.date === date && workoutMatchesSession(workout, session));
    if (exact < 0) return true;
    unmatched.splice(exact, 1);
    return false;
  });
  let count = 0;
  for (const { date, workout } of unlogged) {
    if (date === today) continue;
    const moved = unmatched.findIndex(session => workoutMatchesSession(workout, session));
    if (moved >= 0) unmatched.splice(moved, 1);
    else count += 1;
  }
  return count;
}

export default function WeeklyProgressionCard({ uid, routine, today }: Props) {
  const { t } = useTranslation();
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
  const unlogged = countUnloggedWorkouts(routine, review.sessions, start, today);

  return <Card component="section" aria-labelledby={titleId} variant="outlined"><CardContent>
    <Stack spacing={1}>
      <Typography id={titleId} component="h2" variant="h6">{t('progression.title')}</Typography>
      <Typography>{t('progression.workouts', { count: review.sessions.length })}</Typography>
      {unlogged > 0 && <Typography>{t('progression.unloggedWorkouts', { count: unlogged })}</Typography>}
    </Stack>
  </CardContent></Card>;
}
