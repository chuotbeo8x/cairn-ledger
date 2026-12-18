import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import firebaseAppletConfig from '../../firebase-applet-config.json';
import { AccountLockedError, isAccountDisabledError } from '../core/moderation.ts';

const hasEnvFirebaseConfig = Boolean(
  import.meta.env.VITE_FIREBASE_API_KEY && import.meta.env.VITE_FIREBASE_PROJECT_ID,
);

const firebaseConfig = hasEnvFirebaseConfig
  ? {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: import.meta.env.VITE_FIREBASE_APP_ID,
      measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || undefined,
    }
  : firebaseAppletConfig;

const firestoreDatabaseId = hasEnvFirebaseConfig
  ? import.meta.env.VITE_FIREBASE_DATABASE_ID
  : firebaseAppletConfig.firestoreDatabaseId;

export const firebaseApp = initializeApp(firebaseConfig);
export const targetFirestoreDatabaseId =
  firestoreDatabaseId && firestoreDatabaseId !== '(default)' ? firestoreDatabaseId : undefined;

export const auth = getAuth(firebaseApp);
export const googleProvider = new GoogleAuthProvider();

export async function signInWithGoogle() {
  try {
    return await signInWithPopup(auth, googleProvider);
  } catch (error) {
    if (isAccountDisabledError(error)) throw new AccountLockedError();
    throw error;
  }
}
