import {
  signInWithPopup,
  GoogleAuthProvider,
  signOut as firebaseSignOut,
  signInWithEmailAndPassword,
  signInWithCustomToken,
  linkWithPopup,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  inMemoryPersistence,
  type User,
} from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { auth, functions, isQaAuthenticationEnabled } from './config';
import { isDemoMode, disableDemoMode } from '../demo';

const googleProvider = new GoogleAuthProvider();
const pinPreferenceKey = 'tac_pin_sign_in';

export const signInWithGoogle = () => signInWithPopup(auth, googleProvider);
export const linkAccountWithGoogle = (user: User) => linkWithPopup(user, googleProvider);

function storedValue(key: string): string | null {
  try { return localStorage.getItem(key); }
  catch { return null; }
}

export function getPinSignInPreference() {
  try {
    const saved: { remember?: unknown; username?: unknown } | null = JSON.parse(storedValue(pinPreferenceKey) ?? 'null');
    const remember = saved?.remember !== false;
    return { remember, username: remember && typeof saved?.username === 'string' ? saved.username : '' };
  } catch { return { remember: true, username: '' }; }
}

export function setPinSignInPreference(remember: boolean, username = '') {
  try {
    localStorage.setItem(pinPreferenceKey, JSON.stringify({ remember, ...(remember && username ? { username } : {}) }));
  } catch { /* Browser storage is optional. */ }
}

export async function signInWithPin(username: string, pin: string, remember: boolean) {
  const normalized = username.trim().toLowerCase();
  const device = storedValue(`tac_pin_device:${normalized}`);
  const invoke = httpsCallable<{ username: string; pin: string; device?: string }, { token: string }>(functions, 'sign_in_with_pin');
  const result = await invoke({ username: normalized, pin, ...(device ? { device } : {}) });
  await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence)
    .catch(() => setPersistence(auth, inMemoryPersistence));
  const credential = await signInWithCustomToken(auth, result.data.token);
  setPinSignInPreference(remember, normalized);
  return credential;
}

export async function changeAccountPin(username: string, currentPin: string, newPin: string) {
  const device = storedValue(`tac_pin_device:${username}`);
  const invoke = httpsCallable<{ currentPin: string; newPin: string; device?: string }, { changed: boolean }>(functions, 'change_account_pin');
  await invoke({ currentPin, newPin, ...(device ? { device } : {}) });
  if (device) {
    try { localStorage.removeItem(`tac_pin_device:${username}`); }
    catch { /* The server already retired this device credential. */ }
  }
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
