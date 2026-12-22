import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Box, Card, CardContent, Skeleton, Stack, Typography } from '@mui/material';
import { getRoutines, getWorkoutSessionsPage, type RoutineSessionsCursor } from '../../firebase/firestore';
import { localDateKey, shiftDateKey } from '../../lib/dates';
import { getScheduledWorkouts, hasRoutineSchedule, selectTrainingRoutine, workoutMatchesSession } from '../../lib/trainingSchedule';
import { useAuthStore } from '../../store/authStore';
import { useProfileStore } from '../../store/profileStore';
import type { Routine, WorkoutSession } from '../../types/routine';

export default function TrainingWeekCard() {
  const { t, i18n } = useTranslation();
  const uid = useAuthStore(state => state.currentUser?.uid);
  const profile = useProfileStore(state => state.profile);
  const today = localDateKey();
  const monday = new Date(`${today}T12:00:00`);
  const start = shiftDateKey(today, -((monday.getDay() + 6) % 7));
  const [week, setWeek] = useState<{ uid: string; start: string; routines: Routine[]; sessions: WorkoutSession[] }>();
  const [failedUid, setFailedUid] = useState<string>();

  useEffect(() => {
    if (!uid) return;
    let active = true;
    const loadWeek = async () => {
      const routines = (await getRoutines(uid)).filter(routine => !routine.archived);
      const sessions: WorkoutSession[] = [];
      let cursor: RoutineSessionsCursor | undefined;
      do {
        const page = await getWorkoutSessionsPage(uid, cursor);
        if (!active) return;
        sessions.push(...page.sessions);
        cursor = page.hasMore && page.cursor && page.cursor.date >= start ? page.cursor : undefined;
      } while (cursor);
      setWeek({ uid, start, routines, sessions });
      setFailedUid(undefined);
    };
    void loadWeek()
      .catch(() => { if (active) setFailedUid(uid); });
    return () => { active = false; };
  }, [uid, start]);

  if (!uid) return null;
  if (failedUid === uid) return <Alert severity="warning">{t('redesign.today.activityError')}</Alert>;
  if (week?.uid !== uid || week.start !== start) return <Skeleton height={96} />;
  const routine = selectTrainingRoutine(week.routines, week.sessions, profile?.preferred_routine_id);
  const completed = week.sessions.filter(session => session.status === 'completed' && session.date >= start && session.date <= today);
  const dates = Array.from({ length: 7 }, (_, index) => {
    const date = shiftDateKey(start, index);
    return { date, workouts: routine ? getScheduledWorkouts(routine, date) : [] };
  });
  const goal = routine && hasRoutineSchedule(routine)
    ? dates.reduce((count, day) => count + day.workouts.length, 0) : profile?.training_days_per_week || 3;
  const format = new Intl.DateTimeFormat(i18n.resolvedLanguage, { weekday: 'long', day: 'numeric' });

  return <Card variant="outlined"><CardContent>
    <Typography sx={{ mb: 1.5 }}>{t('redesign.today.weekProgress', { count: completed.length, goal })}</Typography>
    <Stack component="ul" spacing={1} sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {dates.map(({ date, workouts }) => {
        const logged = completed.filter(session => session.date === date);
        const pending = workouts.some(workout => !logged.some(session => workoutMatchesSession(workout, session)));
        const status = pending ? date > today ? 'schedule.scheduled' : 'schedule.pending'
          : logged.length ? 'schedule.completed' : routine && hasRoutineSchedule(routine) ? 'schedule.restDay' : 'schedule.noWorkout';
        const spokenStatus = {
          'schedule.scheduled': 'schedule.calendarPlanned', 'schedule.pending': 'schedule.calendarPending',
          'schedule.completed': 'redesign.today.trainedDay', 'schedule.restDay': 'schedule.calendarRest',
          'schedule.noWorkout': 'redesign.today.calendarDay',
        }[status];
        return <Box key={date} component="li" aria-label={t(spokenStatus, { date })} aria-current={date === today ? 'date' : undefined}
          sx={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 2,
          borderTop: 1, borderColor: 'divider', pt: 1 }}>
          <Typography sx={{ textTransform: 'capitalize', fontWeight: date === today ? 750 : 500 }}>{format.format(new Date(`${date}T12:00:00`))}</Typography>
          <Typography color="text.secondary">{t(status)}</Typography>
        </Box>;
      })}
    </Stack>
  </CardContent></Card>;
}
