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
  const cap =
    typeof window !== 'undefined'
      ? (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
      : undefined;
  if (cap?.isNativePlatform?.()) {
    throw new Error(
      'Bản APK Android hiện ưu tiên chế độ Lưu trên máy (offline). Đăng nhập Google trong APK cần cấu hình Firebase Android Native (google-services.json & SHA-1), hoặc bạn có thể mở FundHub trên Chrome để đồng bộ Google Cloud.',
    );
  }
  try {
    return await signInWithPopup(auth, googleProvider);
  } catch (error) {
    if (isAccountDisabledError(error)) throw new AccountLockedError();
    throw error;
  }
}
