import { useEffect, useRef, useState } from 'react';
import { appEnvironment } from '../firebase/config';
import { isDemoMode } from '../demo';

/** A status refresh opens a finite observation window. It never requests another analysis. */
export function useMeasurementJobPolling(jobKey: string | null, load: () => Promise<void>) {
  const windowMs = appEnvironment === 'qa' && !isDemoMode() ? 60_000 : 600_000;
  const latestLoad = useRef(load);
  useEffect(() => { latestLoad.current = load; }, [load]);
  const [attempt, setAttempt] = useState(0);
  const [expired, setExpired] = useState<{ jobKey: string; attempt: number } | null>(null);
  const paused = !!jobKey && expired?.jobKey === jobKey && expired.attempt === attempt;
  useEffect(() => {
    if (!jobKey || paused) return;
    let interval: number | undefined;
    let active = true;
    let loading = false;
    const deadline = Date.now() + windowMs;
    const stop = () => { if (interval !== undefined) window.clearInterval(interval); interval = undefined; };
    const poll = () => {
      if (!active || loading || document.visibilityState !== 'visible') return;
      if (Date.now() >= deadline) { stop(); return; }
      loading = true;
      void latestLoad.current().finally(() => { loading = false; });
    };
    const schedule = () => {
      stop();
      if (!active || document.visibilityState !== 'visible' || Date.now() >= deadline) return;
      interval = window.setInterval(poll, 1800);
    };
    schedule();
    document.addEventListener('visibilitychange', schedule);
    const timeout = window.setTimeout(() => {
      active = false; stop(); setExpired({ jobKey, attempt });
    }, windowMs);
    return () => {
      active = false; stop();
      window.clearTimeout(timeout);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [jobKey, windowMs, attempt, paused]);
  return {
    paused,
    resume: () => setAttempt(value => value + 1),
  };
}
