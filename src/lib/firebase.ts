import { signOut } from 'firebase/auth';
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
import {
  auth,
  firebaseApp,
  googleProvider,
  signInWithGoogle,
  targetFirestoreDatabaseId,
} from './firebaseAuth.ts';
import { clearAllOfflineData } from '../core/offlineDb.ts';
import { clearClientErrorTelemetry, reportClientError } from '../core/errorTelemetry.ts';
import { clearAccessToken } from '../services/receiptBackup/driveAuth.ts';
import { clearAllQueuedReceipts } from '../services/receiptBackup/receiptQueueDb.ts';
import { LOCAL_USER_UID } from './localMode.ts';

export { auth, googleProvider, signInWithGoogle };

function createOptimizedFirestore(): Firestore {
  try {
    return initializeFirestore(
      firebaseApp,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      targetFirestoreDatabaseId,
    );
  } catch {
    try {
      return initializeFirestore(
        firebaseApp,
        {
          localCache: persistentLocalCache({
            tabManager: persistentSingleTabManager({ forceOwnership: false }),
          }),
        },
        targetFirestoreDatabaseId,
      );
    } catch {
      return targetFirestoreDatabaseId
        ? getFirestore(firebaseApp, targetFirestoreDatabaseId)
        : getFirestore(firebaseApp);
    }
  }
}

export const db = createOptimizedFirestore();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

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

  reportClientError('Firestore', error, { operationType });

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

export async function purgeClientSessionCaches(): Promise<void> {
  clearAccessToken();
  await clearAllOfflineData();
  await clearAllQueuedReceipts().catch(() => {});
  clearClientErrorTelemetry();
  try {
    if (typeof localStorage !== 'undefined') {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (
          k &&
          (k === 'cairn_ws_usage_v1' ||
            k === 'cairn_csv_column_mapping_v1' ||
            k === 'cairn_user_prefs_v1' ||
            k === 'cairn_dir_view_mode_v1' ||
            k === 'cairn_groq_byok_v1' ||
            k.startsWith('cairn_drive_backup_v1:') ||
            (k.startsWith('cairn_last_ws_v1:') && k !== `cairn_last_ws_v1:${LOCAL_USER_UID}`) ||
            (k.startsWith('cairn_pinned_ws_v1:') && k !== `cairn_pinned_ws_v1:${LOCAL_USER_UID}`) ||
            k.startsWith('cairn_last_cycle_v1:'))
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
}

export async function logoutUser() {
  await purgeClientSessionCaches();
  await signOut(auth);
  // Purge Firestore SDK persistent IndexedDB cache so shared devices retain zero financial data
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
  } catch {
    // Non-fatal if another tab holds an active IndexedDB lock
  }
}
