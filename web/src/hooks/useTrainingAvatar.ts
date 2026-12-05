import { create } from 'zustand';
import { saveTrainingAvatar } from '../firebase/firestore';
import type { AvatarChange, AvatarPreference } from '../lib/trainingAvatar';
import { useAuthStore } from '../store/authStore';
import { useProfileStore } from '../store/profileStore';

// Keep the account busy across navigation while a write is pending.
const useAvatarSaves = create<{ pending: string[] }>(() => ({ pending: [] }));

export interface AvatarControls {
  preference?: AvatarPreference;
  busy: boolean;
  save: (change: AvatarChange) => Promise<void>;
}

export function useTrainingAvatar(uid?: string): AvatarControls {
  const profile = useProfileStore(state => state.profileUid === uid ? state.profile : null);
  const saving = useAvatarSaves(state => !!uid && state.pending.includes(uid));

  return {
    preference: profile?.training_avatar,
    busy: !profile || saving,
    save: async (change: AvatarChange) => {
      const current = useProfileStore.getState();
      if (!uid || current.profileUid !== uid || !current.profile
        || useAuthStore.getState().currentUser?.uid !== uid || useAvatarSaves.getState().pending.includes(uid)) {
        throw new Error('Avatar preference is unavailable.');
      }
      useAvatarSaves.setState(state => ({ pending: [...state.pending, uid] }));
      try {
        const preference = await saveTrainingAvatar(uid, change);
        const latest = useProfileStore.getState();
        if (useAuthStore.getState().currentUser?.uid === uid && latest.profileUid === uid && latest.profile
          && latest.profile.training_avatar === current.profile.training_avatar) {
          latest.setProfile({ ...latest.profile, training_avatar: preference }, uid);
        }
      } finally {
        useAvatarSaves.setState(state => ({ pending: state.pending.filter(account => account !== uid) }));
      }
    },
  };
}
