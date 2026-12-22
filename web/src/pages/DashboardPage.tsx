import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Box, Button, Card, CardContent, Container, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Radio, RadioGroup, Skeleton, Stack, Typography } from '@mui/material';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import { useProfileStore } from '../store/profileStore';
import { useAuthStore } from '../store/authStore';
import { useDailyLog } from '../hooks/useDailyLog';
import { completeWorkoutSession, getActiveWorkoutSessions, getRoutines, getWorkoutPoints, getWorkoutSessionsPage, subscribeToWorkoutPoints } from '../firebase/firestore';
import { isDateKey, localDateKey } from '../lib/dates';
import { compareWorkoutSessionsNewestFirst } from '../lib/sessionOrder';
import { buildWorkoutDaySwap, getScheduledWorkouts, hasRoutineSchedule, selectTrainingRoutine, workoutMatchesSession } from '../lib/trainingSchedule';
import { sessionEstimate } from '../lib/sessionEstimate';
import { startSavedWorkout } from '../lib/startWorkout';
import { waitForWorkoutAutosaves } from '../lib/workoutAutosaves';
import { getWorkoutWeightUnit } from '../lib/units';
import { useTrainingAvatar } from '../hooks/useTrainingAvatar';
import type { Routine, RoutineDay, WorkoutSession } from '../types/routine';
import WeeklyReportCard from '../components/dashboard/WeeklyReportCard';
import WeeklyProgressionCard from '../components/dashboard/WeeklyProgressionCard';
import WorkoutPointsCard from '../components/dashboard/WorkoutPointsCard';
import GoalForecastCard from '../components/dashboard/GoalForecastCard';
import NutritionCard from '../components/dashboard/NutritionCard';
import PendingWorkoutCard from '../components/dashboard/PendingWorkoutCard';
import { isDemoMode } from '../demo';
import { DB_KEY } from '../demo/db';
import { defaultAvatarId } from '../lib/trainingAvatar';

export default function DashboardPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const completedSessionId = (location.state as { completedSessionId?: string } | null)?.completedSessionId;
  const uid = useAuthStore(state => state.currentUser?.uid);
  const profile = useProfileStore(state => state.profileUid === uid ? state.profile : null);
  const avatarControls = useTrainingAvatar(uid);
  const [today, setToday] = useState(localDateKey);
  const [starting, setStarting] = useState(false);
  const startLock = useRef(false);
  const [startError, setStartError] = useState(false);
  const [chooseDayOpen, setChooseDayOpen] = useState(false);
  const [chosenWorkoutKey, setChosenWorkoutKey] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const { log } = useDailyLog(today);
  const [activity, setActivity] = useState<{ uid?: string; sessions: WorkoutSession[]; routines: Routine[]; failed: boolean }>({ sessions: [], routines: [], failed: false });
  const [points, setPoints] = useState<{ uid: string; total: number | null }>();
  const pointsRefresh = useRef<{ uid: string; run: () => Promise<void> } | null>(null);
  const refreshAvatarPoints = useCallback(async () => {
    const refresh = pointsRefresh.current;
    if (refresh && refresh.uid === uid) await refresh.run();
  }, [uid]);
  const loading = activity.uid !== uid;
  const loadError = !loading && activity.failed;
  useEffect(() => {
    const updateDate = () => setToday(localDateKey());
    const timer = window.setInterval(updateDate, 60_000);
    window.addEventListener('focus', updateDate);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', updateDate);
    };
  }, []);
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    let revision = 0;
    let livePointsFailed = false;
    const current = () => !cancelled && useAuthStore.getState().currentUser?.uid === uid;
    const refresh = async () => {
      const request = ++revision;
      try {
        const total = await getWorkoutPoints(uid, { fromServer: true });
        if (current() && revision === request) setPoints({ uid, total });
      } catch (error) {
        if (current() && revision === request) setPoints({ uid, total: null });
        throw error;
      }
    };
    const demo = isDemoMode();
    if (!demo) pointsRefresh.current = { uid, run: refresh };

    const load = async () => {
      await waitForWorkoutAutosaves(uid);
      if (!current()) return;
      if (!demo) {
        let sessions: WorkoutSession[] | undefined;
        let routines: Routine[] | undefined;
        let routinesFailed = false;
        const publishActivity = () => {
          if (current() && sessions && routines) {
            setActivity({ uid, sessions, routines, failed: routinesFailed || livePointsFailed });
          }
        };
        unsubscribe = subscribeToWorkoutPoints(uid, (latest, total, failed) => {
          if (!current()) return;
          revision++;
          sessions = latest;
          livePointsFailed = failed;
          setPoints({ uid, total });
          publishActivity();
        });
        try {
          routines = await getRoutines(uid);
        } catch {
          routines = [];
          routinesFailed = true;
        }
        publishActivity();
        return;
      }
      const request = ++revision;
      const [history, routines, activeSessions] = await Promise.allSettled([
        getWorkoutSessionsPage(uid, undefined, 100), getRoutines(uid), getActiveWorkoutSessions(uid),
      ]);
      if (!current()) return;
      const recent = history.status === 'fulfilled' ? history.value.sessions : [];
      const active = activeSessions.status === 'fulfilled' ? activeSessions.value : [];
      const sessions = new Map([...recent, ...active].map(session => [session.id, session]));
      setActivity({ uid, sessions: [...sessions.values()], routines: routines.status === 'fulfilled' ? routines.value : [],
        failed: history.status === 'rejected' || routines.status === 'rejected' || activeSessions.status === 'rejected' });

      if (history.status === 'rejected' || activeSessions.status === 'rejected') {
        if (revision === request) setPoints({ uid, total: null });
        return;
      }

      const total = await getWorkoutPoints(uid, { history: history.value, active });
      if (current() && revision === request) setPoints({ uid, total });
    };
    const syncPoints = (event: StorageEvent) => {
      if (event.key !== DB_KEY || !event.oldValue || !event.newValue) return;
      const before = JSON.parse(event.oldValue).sessions;
      const after = JSON.parse(event.newValue).sessions;
      if (JSON.stringify(before) === JSON.stringify(after)) return;
      if (current()) void refresh().catch(() => {});
    };
    if (demo) window.addEventListener('storage', syncPoints);
    void load().catch(() => { if (current()) setPoints({ uid, total: null }); });
    return () => {
      cancelled = true;
      unsubscribe?.();
      pointsRefresh.current = null;
      window.removeEventListener('storage', syncPoints);
    };
  }, [uid]);
  const sessions = [...(loading ? [] : activity.sessions)].sort(compareWorkoutSessionsNewestFirst);
  const routines = activity.routines.filter(routine => !routine.archived);
  const nextRoutine = loading ? undefined : selectTrainingRoutine(routines, sessions, profile?.preferred_routine_id);
  const choiceRoutine = routines.length === 1 || nextRoutine?.id === profile?.preferred_routine_id
    ? nextRoutine : undefined;
  const archivedIds = new Set(activity.routines.filter(routine => routine.archived).map(routine => routine.id));
  const drafts = sessions.filter(session => session.status === 'active' && !archivedIds.has(session.routine_id));
  const active = drafts.find(session => session.date === today) ?? drafts.find(session => !isDateKey(session.date));
  const pendingWorkout = choiceRoutine && drafts.find(session => session.routine_id === choiceRoutine.id
    && session.date < today && isDateKey(session.date));
  const closePendingWorkout = async (session: WorkoutSession, allSetsCompleted: boolean, durationMinutes: number) => {
    if (!uid) return;
    await waitForWorkoutAutosaves(uid);
    if (useAuthStore.getState().currentUser?.uid !== uid) return;
    const completed = await completeWorkoutSession(uid, session.id,
      { allSetsCompleted, durationMinutes }, getWorkoutWeightUnit(profile));
    setActivity(previous => previous.uid === uid ? {
      ...previous, sessions: previous.sessions.map(workout => workout.id === completed.id ? completed : workout),
    } : previous);
    if (isDemoMode()) {
      void getWorkoutPoints(uid).then(total => {
        if (useAuthStore.getState().currentUser?.uid === uid) setPoints({ uid, total });
      }).catch(() => {});
    }
  };
  const scheduled = nextRoutine ? getScheduledWorkouts(nextRoutine, today) : [];
  const completedToday = sessions.filter(session => session.status === 'completed' && session.date === today);
  const pending = scheduled.filter(workout => !completedToday.some(session => workoutMatchesSession(workout, session)));
  const todayWorkout = pending[0] ?? scheduled[0];
  const hasSchedule = !!nextRoutine && hasRoutineSchedule(nextRoutine);
  const heroRoutine = active ? routines.find(routine => routine.id === active.routine_id) : nextRoutine;
  const heroExercises = active ? undefined : todayWorkout?.day?.exercises
    ?? (heroRoutine?.days?.length ? undefined : heroRoutine?.exercises);
  const heroDay = active
    ? active.day_name ?? heroRoutine?.days?.find(day => day.id === active.day_id)?.name
    : todayWorkout?.day?.name;
  const statusKey = active ? 'redesign.today.inProgress' : scheduled.length
    ? pending.length ? 'schedule.pending' : 'schedule.completed'
    : hasSchedule ? 'schedule.restDay' : 'redesign.today.nextUp';
  const name = profile?.name?.trim().split(' ')[0];
  const locale = i18n.language.startsWith('es') ? 'es' : 'en';
  const dateLabel = new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(today + 'T12:00:00'));
  const routinePath = (routine: Routine, dayId?: string) => '/routines/' + encodeURIComponent(routine.id)
    + (dayId ? '?day=' + encodeURIComponent(dayId) : '');
  const workoutChoices = !choiceRoutine ? [] : choiceRoutine.days?.length
    ? choiceRoutine.days.filter(day => day.exercises.length)
      .map(day => ({ routine: choiceRoutine, day, key: `${choiceRoutine.id}/${day.id}` }))
    : choiceRoutine.exercises.length ? [{ routine: choiceRoutine, day: undefined, key: `${choiceRoutine.id}/` }] : [];
  const chooseDay = () => {
    setChosenWorkoutKey(workoutChoices.find(choice => choice.day?.id === todayWorkout?.day?.id)?.key
      ?? workoutChoices[0]?.key ?? '');
    setStartError(false);
    setChooseDayOpen(true);
  };
  const beginWorkout = async (routine: Routine, day?: RoutineDay, options?: Parameters<typeof startSavedWorkout>[4]) => {
    if (!uid) return;
    const sessionId = await startSavedWorkout(uid, routine, day, profile, options);
    navigate('/routines/' + encodeURIComponent(routine.id) + '/session/' + encodeURIComponent(sessionId));
  };
  const quickStart = async (routine: Routine, day?: RoutineDay) => {
    if (startLock.current) return;
    startLock.current = true; setStarting(true); setStartError(false);
    try { await beginWorkout(routine, day); }
    catch { setStartError(true); }
    finally { startLock.current = false; setStarting(false); }
  };
  const viewRoutine = !!scheduled.length && !pending.length;
  const canQuickStart = todayWorkout?.day ? !!todayWorkout.day.exercises.length
    : !nextRoutine?.days?.length && !!nextRoutine?.exercises.length;
  const openTraining = () => {
    if (active) { navigate('/routines/' + active.routine_id + '/session/' + active.id); return; }
    if (nextRoutine && viewRoutine) { navigate(routinePath(nextRoutine, todayWorkout?.day?.id)); return; }
    if (nextRoutine && canQuickStart) { void quickStart(nextRoutine, todayWorkout?.day); return; }
    if (workoutChoices.length) { chooseDay(); return; }
    navigate('/routines');
  };
  const chosenWorkout = workoutChoices.find(choice => choice.key === chosenWorkoutKey);
  const chosenDay = chosenWorkout?.day;
  const displacedDay = pending[0]?.day;
  const swap = chosenWorkout && chosenDay
    && !scheduled.some(workout => workout.day?.id === chosenDay.id)
    && !drafts.some(session => (session.date === today || !isDateKey(session.date)) && workoutMatchesSession(chosenWorkout, session))
    ? buildWorkoutDaySwap(chosenWorkout.routine, today, chosenDay.id, displacedDay?.id) : undefined;
  const confirmDay = async (updateSchedule: boolean) => {
    if (!uid || !chosenWorkout || startLock.current) return;
    startLock.current = true; setStarting(true); setStartError(false);
    try {
      await beginWorkout(chosenWorkout.routine, chosenDay, {
        swap: updateSchedule && swap?.fromDate ? { displacedDayId: displacedDay?.id } : undefined,
      });
      setChooseDayOpen(false);
    } catch { setStartError(true); }
    finally { startLock.current = false; setStarting(false); }
  };
  const actionKey = active ? 'redesign.today.resumeWorkout' : viewRoutine ? 'schedule.viewRoutine'
    : canQuickStart ? 'dashboard.startWorkout' : workoutChoices.length ? 'schedule.chooseDay' : 'schedule.chooseRoutine';

  return <Container maxWidth="sm" sx={{ py: { xs: 3, md: 4 }, px: { xs: 2, sm: 3 } }}>
    <Stack spacing={3}>
      {completedSessionId && <Alert severity="success" action={<Button color="inherit" size="small" component={Link}
        to={`/workout-history?session=${encodeURIComponent(completedSessionId)}&saved=1`}>{t('workoutHistory.viewSets')}</Button>}>
        {t('workoutHistory.savedToday')}
      </Alert>}
      <Box>
        <Typography color="text.secondary" sx={{ textTransform: 'capitalize' }}>{dateLabel}</Typography>
        <Typography component="h1" variant="h4" sx={{ mt: 0.5 }}>{name ? t('dashboard.welcome', { name }) : t('redesign.nav.today')}</Typography>
      </Box>

      {pendingWorkout && <PendingWorkoutCard key={uid + '/' + pendingWorkout.id} session={pendingWorkout}
        onComplete={(all, minutes) => closePendingWorkout(pendingWorkout, all, minutes)} />}

      <Card variant="outlined">
        <CardContent sx={{ p: 3 }}>
          <Stack spacing={2}>
            {loading ? <Skeleton height={72} /> : <Box>
              <Typography color="text.secondary" fontWeight={650}>{t(statusKey)}</Typography>
              <Typography component="h2" variant="h5" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
                {active?.routine_name || nextRoutine?.name || t('redesign.today.heroTitle')}
              </Typography>
              {heroDay && <Typography sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>{heroDay}</Typography>}
              {heroRoutine?.training_plan?.minutes_per_session && <Typography color="text.secondary">
                {heroExercises?.length ? t('trainingPlan.estimatedMinutes', { count: Math.round(sessionEstimate(heroExercises).total / 60) })
                  : t('trainingPlan.targetMinutes', { count: heroRoutine.training_plan.target_minutes ?? heroRoutine.training_plan.minutes_per_session })}
              </Typography>}
            </Box>}
            <Button onClick={openTraining} variant="contained" disabled={loading || starting} startIcon={<PlayArrowRoundedIcon />}
              sx={{ minHeight: 56, fontSize: '1rem' }}>{t(starting ? 'routines.startingSession' : actionKey)}</Button>
            {!!workoutChoices.length && (!!active || workoutChoices.length > 1 || !!scheduled.length) &&
              actionKey !== 'schedule.chooseDay' && <Button variant="outlined" onClick={chooseDay} disabled={starting}
              sx={{ minHeight: 52, fontSize: '1rem' }}>{t('schedule.changeDay')}</Button>}
          </Stack>
        </CardContent>
      </Card>
      {loadError && <Alert severity="warning">{t('redesign.today.activityError')}</Alert>}
      {startError && !chooseDayOpen && <Alert severity="error">{t('schedule.startError')}</Alert>}

      {uid && nextRoutine && <WeeklyProgressionCard uid={uid} routine={nextRoutine} today={today} />}
      {uid && <WorkoutPointsCard key={uid} total={points?.uid === uid ? points.total : undefined}
        defaultId={defaultAvatarId(profile?.age)} avatarPreference={avatarControls.preference} />}
      <Button fullWidth variant="text" sx={{ minHeight: 48 }} onClick={() => navigate('/log')}>{t('dashboard.logToday')}</Button>
      <Box component="details" onToggle={event => setDetailsOpen(event.currentTarget.open)}>
        <Typography component="summary" sx={{ minHeight: 48, py: 1.5, cursor: 'pointer' }}>{t('redesign.today.moreOptions')}</Typography>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <Button fullWidth sx={{ minHeight: 48 }} onClick={() => navigate('/log?tab=3')}>{t('redesign.today.meals')}</Button>
            <Button fullWidth sx={{ minHeight: 48 }} onClick={() => navigate('/plans')}>{t('redesign.today.plans')}</Button>
          </Stack>
          {log && <Card variant="outlined"><CardContent>
            <Typography>{t('redesign.today.yourSnapshot')}</Typography>
            {log.weight_kg != null && <><Typography component="h2" variant="h6">{log.weight_kg} kg</Typography>
              {profile?.goal_weight_kg && <Typography color="text.secondary">{t('dashboard.goalWeight', { kg: profile.goal_weight_kg })}</Typography>}</>}
            {log.energy != null && <Typography color="text.secondary">{t('dailyLog.energy')} · {log.energy} / 5</Typography>}
          </CardContent></Card>}
          {detailsOpen && <><GoalForecastCard /><NutritionCard /></>}
          <WeeklyReportCard key={uid} avatarControls={avatarControls}
            avatarPoints={points?.uid === uid ? points?.total : undefined} refreshAvatarPoints={refreshAvatarPoints} />
        </Stack>
      </Box>
    </Stack>
    <Dialog open={chooseDayOpen} onClose={() => !starting && setChooseDayOpen(false)} fullWidth maxWidth="xs"
      aria-labelledby="choose-training-day-title">
      <DialogTitle id="choose-training-day-title">{t('schedule.changeDay')}</DialogTitle>
      <DialogContent>
        <RadioGroup aria-label={t('routines.trainingDay')} value={chosenWorkoutKey}
          onChange={event => setChosenWorkoutKey(event.target.value)} sx={{ gap: 1 }}>
          {workoutChoices.map(({ routine, day, key }) => <FormControlLabel key={key} value={key} control={<Radio />} disabled={starting}
            label={<Box component="span" sx={{ display: 'block', overflowWrap: 'anywhere' }}>
              <Typography component="span" display="block" fontWeight={650}>{day?.name ?? routine.name}</Typography>
              {!!(day || routine.training_plan?.minutes_per_session) && <Typography component="span" display="block" color="text.secondary">
                {[day ? routine.name : '', routine.training_plan?.minutes_per_session
                  ? t('trainingPlan.estimatedMinutes', { count: Math.round(sessionEstimate(day?.exercises ?? routine.exercises).total / 60) }) : ''].filter(Boolean).join(' · ')}
              </Typography>}
            </Box>} sx={{ m: 0, px: 0.5, py: 0.5, minHeight: 56, border: 1, borderRadius: 2,
              borderColor: key === chosenWorkoutKey ? 'primary.main' : 'divider',
              bgcolor: key === chosenWorkoutKey ? 'action.selected' : 'transparent', '& .MuiFormControlLabel-label': { minWidth: 0 } }} />)}
        </RadioGroup>
        {swap?.fromDate && <Typography sx={{ mt: 2 }} color="text.secondary">{t(displacedDay ? 'schedule.swapHint' : 'schedule.moveHint', {
          day: displacedDay?.name, date: swap.fromDate,
        })}</Typography>}
        {startError && <Alert severity="error" sx={{ mt: 2 }}>{t('schedule.startError')}</Alert>}
      </DialogContent>
      <DialogActions disableSpacing sx={{ p: 2, flexDirection: 'column', gap: 0.5, alignItems: 'stretch' }}>
        <Button variant="contained" disabled={starting || !chosenWorkout} onClick={() => { void confirmDay(false); }} sx={{ minHeight: 52 }}>
          {t(starting ? 'routines.startingSession' : 'schedule.startTodayOnly')}
        </Button>
        {swap?.fromDate && <Button disabled={starting} onClick={() => { void confirmDay(true); }} sx={{ minHeight: 48 }}>
          {t('schedule.swapAndStart')}
        </Button>}
        <Button disabled={starting} onClick={() => setChooseDayOpen(false)} sx={{ minHeight: 48 }}>{t('common.cancel')}</Button>
      </DialogActions>
    </Dialog>
  </Container>;
}
