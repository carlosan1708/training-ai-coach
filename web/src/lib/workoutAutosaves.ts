const pending = new Map<string, Promise<void>>();

export function trackWorkoutAutosave(uid: string, write: Promise<void>) {
  const settled = Promise.allSettled([pending.get(uid), write]).then(() => {
    if (pending.get(uid) === settled) pending.delete(uid);
  });
  pending.set(uid, settled);
}

export const waitForWorkoutAutosaves = (uid: string) => pending.get(uid);
