import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import type { User } from 'firebase/auth';
import '../../src/i18n';
import DashboardPage from '../../src/pages/DashboardPage';
import WorkoutSessionPage from '../../src/pages/WorkoutSessionPage';
import { useAuthStore } from '../../src/store/authStore';
import { useProfileStore } from '../../src/store/profileStore';
import type { UserProfile } from '../../src/types/user';

const uid = 'synthetic-athlete';
useAuthStore.setState({ currentUser: { uid } as User, loading: false });
useProfileStore.getState().setProfile({ name: 'Synthetic athlete', age: 45 } as UserProfile, uid);
createRoot(document.getElementById('root')!).render(<BrowserRouter><Routes>
  <Route path="/__avatar-dashboard" element={<DashboardPage />} />
  <Route path="/routines/:routineId/session/:sessionId" element={<WorkoutSessionPage />} />
</Routes></BrowserRouter>);
