import {
  signInWithPopup,
  GoogleAuthProvider,
  signOut as firebaseSignOut,
  signInWithEmailAndPassword,
  signInWithCustomToken,
  linkWithPopup,
  type User,
} from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { auth, functions, isQaAuthenticationEnabled } from './config';
import { isDemoMode, disableDemoMode } from '../demo';

const googleProvider = new GoogleAuthProvider();

export const signInWithGoogle = () => signInWithPopup(auth, googleProvider);
export const linkAccountWithGoogle = (user: User) => linkWithPopup(user, googleProvider);

export async function signInWithPin(username: string, pin: string) {
  const normalized = username.trim().toLowerCase();
  const device = localStorage.getItem(`tac_pin_device:${normalized}`);
  const invoke = httpsCallable<{ username: string; pin: string; device?: string }, { token: string }>(functions, 'sign_in_with_pin');
  const result = await invoke({ username: normalized, pin, ...(device ? { device } : {}) });
  return signInWithCustomToken(auth, result.data.token);
}

export async function changeAccountPin(username: string, currentPin: string, newPin: string) {
  const device = localStorage.getItem(`tac_pin_device:${username}`);
  const invoke = httpsCallable<{ currentPin: string; newPin: string; device?: string }, { changed: boolean }>(functions, 'change_account_pin');
  await invoke({ currentPin, newPin, ...(device ? { device } : {}) });
  if (device) localStorage.removeItem(`tac_pin_device:${username}`);
}

export const signInForQa = (email: string, password: string) => {
  if (!isQaAuthenticationEnabled) throw new Error('Test sign-in is only available in the isolated QA environment.');
  return signInWithEmailAndPassword(auth, email, password);
};

export const signOut = async () => {
  if (isDemoMode()) {
    disableDemoMode(); // leaving demo mode = signing out
    return;
  }
  return firebaseSignOut(auth);
};
