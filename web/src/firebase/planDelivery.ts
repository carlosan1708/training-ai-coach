import { collection, doc, onSnapshot, type Timestamp } from 'firebase/firestore';
import { db } from './config';
import { isDemoMode } from '../demo';
import { dismissPlanFn, type PlanResult } from './callables';
import type { TrainingPlanPreferences } from '../types/routine';

export type PlanDelivery = { request_id: string; focus?: string } & (
  | { status: 'processing'; plan: TrainingPlanPreferences; expires_at: Timestamp }
  | { status: 'ready'; plan: TrainingPlanPreferences; result: PlanResult }
  | { status: 'failed'; reason: string }
  | { status: 'closed' }
);

// Generate locally, including on browsers without crypto.randomUUID.
export const newPlanId = () => doc(collection(db, 'routines')).id;

export function watchPlan(uid: string, receive: (delivery: PlanDelivery) => void, unavailable: () => void) {
  if (isDemoMode()) return () => {};
  return onSnapshot(doc(db, 'users', uid, 'training_plan_drafts', 'current'), { includeMetadataChanges: true }, snapshot => {
    if (!snapshot.exists() || snapshot.metadata.fromCache) return;
    const delivery = snapshot.data() as PlanDelivery;
    try {
      if (localStorage.getItem('dismissed-plan:' + uid) === delivery.request_id) return;
    } catch { /* The server also checks the exact request ID on dismissal. */ }
    receive(delivery);
  }, unavailable);
}

export function dismissPlan(uid: string, requestId: string) {
  if (isDemoMode()) return;
  try { localStorage.setItem('dismissed-plan:' + uid, requestId); } catch { /* optional */ }
  void dismissPlanFn({ request_id: requestId, dismiss_draft: true }).catch(() => {
    // A newer request replaces the single recovery slot even if cleanup was offline.
  });
}
