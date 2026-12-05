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
  const authenticated = await signInWithCustomToken(auth, result.data.token);
  localStorage.setItem(`tac_pin_account:${authenticated.user.uid}`, normalized);
  return authenticated;
}

export const pinUsername = (uid: string) => localStorage.getItem(`tac_pin_account:${uid}`);

export async function changeAccountPin(currentPin: string) {
  const uid = auth.currentUser?.uid;
  const username = uid && pinUsername(uid);
  const device = username && localStorage.getItem(`tac_pin_device:${username}`);
  const invoke = httpsCallable<{ currentPin: string; device?: string }, { pin: string }>(functions, 'change_account_pin');
  const result = await invoke({ currentPin, ...(device ? { device } : {}) });
  if (device) localStorage.removeItem(`tac_pin_device:${username}`);
  return result.data.pin;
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
