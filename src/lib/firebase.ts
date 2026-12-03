import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import {
  clearIndexedDbPersistence,
  doc,
  Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  persistentSingleTabManager,
  terminate,
} from 'firebase/firestore';
import firebaseAppletConfig from '../../firebase-applet-config.json';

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

const app = initializeApp(firebaseConfig);
const targetDatabaseId =
  firestoreDatabaseId && firestoreDatabaseId !== '(default)' ? firestoreDatabaseId : undefined;

function createOptimizedFirestore(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      targetDatabaseId,
    );
  } catch {
    try {
      return initializeFirestore(
        app,
        {
          localCache: persistentLocalCache({
            tabManager: persistentSingleTabManager({ forceOwnership: false }),
          }),
        },
        targetDatabaseId,
      );
    } catch {
      return targetDatabaseId ? getFirestore(app, targetDatabaseId) : getFirestore(app);
    }
  }
}

export const db = createOptimizedFirestore();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

import { clearAllOfflineData } from '../core/offlineDb.ts';

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const isPermissionDenied = /permission[-_ ]denied|missing or insufficient permissions/i.test(rawMessage);
  const safeMessage = isPermissionDenied
    ? 'Bạn không có quyền thực hiện thao tác này.'
    : 'Không thể đồng bộ dữ liệu với máy chủ. Vui lòng thử lại.';

  if (import.meta.env.DEV) {
    console.error('Firestore Error:', { operationType, path, rawMessage });
  }

  const errInfo: FirestoreErrorInfo = {
    error: import.meta.env.DEV ? rawMessage : safeMessage,
    operationType,
    path: import.meta.env.DEV ? path : null,
  };
  throw new Error(import.meta.env.DEV ? JSON.stringify(errInfo) : safeMessage);
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firestore client is offline — please verify Firebase configuration.');
    }
  }
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function logoutUser() {
  await clearAllOfflineData();
  try {
    if (typeof localStorage !== 'undefined') {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (
          k &&
          (k === 'cairn_ws_usage_v1' ||
            k === 'cairn_csv_column_mapping_v1' ||
            k.startsWith('cairn_last_ws_v1:') ||
            k.startsWith('cairn_pinned_ws_v1:'))
        ) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        localStorage.removeItem(k);
      }
    }
  } catch {
    // Non-fatal storage cleanup
  }
  await signOut(auth);
  // Purge Firestore SDK persistent IndexedDB cache so shared devices retain zero financial data
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
  } catch {
    // Non-fatal if another tab holds an active IndexedDB lock
  }
}
