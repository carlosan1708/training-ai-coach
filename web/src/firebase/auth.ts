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

export async function signInWithPin(username: string, pin: string, activation?: string) {
  const normalized = username.trim().toLowerCase();
  const key = `tac_pin_device:${normalized}`;
  const saved = localStorage.getItem(key);
  const device = activation
    ? Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
    : saved;
  if (!device) throw new Error('access.pin.needsActivation');
  const pendingKey = `${key}:activation`;
  const setupDevice = activation ? (sessionStorage.getItem(pendingKey) ?? device) : device;
  if (activation) sessionStorage.setItem(pendingKey, setupDevice);
  const invoke = httpsCallable<{ username: string; pin: string; device: string; activation?: string }, { token: string }>(functions, 'sign_in_with_pin');
  const result = await invoke({ username: normalized, pin, device: setupDevice, ...(activation ? { activation } : {}) });
  localStorage.setItem(key, setupDevice);
  sessionStorage.removeItem(pendingKey);
  const authenticated = await signInWithCustomToken(auth, result.data.token);
  localStorage.setItem(`tac_pin_account:${authenticated.user.uid}`, normalized);
  return authenticated;
}

export const pinUsername = (uid: string) => localStorage.getItem(`tac_pin_account:${uid}`);

export async function changeAccountPin(uid: string, currentPin: string, newPin: string) {
  const username = pinUsername(uid);
  const device = username && localStorage.getItem(`tac_pin_device:${username}`);
  if (!device) throw new Error('access.pin.needsActivation');
  const invoke = httpsCallable<{ currentPin: string; newPin: string; device: string }, { ok: boolean }>(functions, 'change_account_pin');
  await invoke({ currentPin, newPin, device });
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
