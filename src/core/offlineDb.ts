import { OfflineQueuedTx } from '../types/ledger.ts';

const DB_NAME = 'cairn_ledger_offline_v1';
const DB_VERSION = 1;
const STORE_QUEUE = 'offline_tx_queue';
const STORE_CACHE = 'workspace_cache';

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openOfflineDb(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      cachedDbPromise = null;
      reject(new Error('IndexedDB is unavailable in this environment'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        const store = db.createObjectStore(STORE_QUEUE, { keyPath: 'client_tx_id' });
        store.createIndex('by_workspace', 'workspace_id', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_CACHE)) {
        db.createObjectStore(STORE_CACHE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        cachedDbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error ?? new Error('Failed to open IndexedDB'));
    };
  });
  return cachedDbPromise;
}

export async function enqueueOfflineTx(item: OfflineQueuedTx): Promise<void> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listOfflineQueue(workspaceId?: string, ownerUid?: string): Promise<OfflineQueuedTx[]> {
  try {
    const db = await openOfflineDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readonly');
      const store = tx.objectStore(STORE_QUEUE);
      const req = workspaceId ? store.index('by_workspace').getAll(workspaceId) : store.getAll();
      req.onsuccess = () => {
        let items = (req.result as OfflineQueuedTx[]) || [];
        if (ownerUid) {
          items = items.filter((item) => !item.owner_uid || item.owner_uid === ownerUid);
        }
        items.sort((a, b) => a.queued_at.localeCompare(b.queued_at));
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function removeOfflineTx(clientTxId: string): Promise<void> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).delete(clientTxId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveWorkspaceSnapshotCache(key: string, payload: unknown): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CACHE, 'readwrite');
      tx.objectStore(STORE_CACHE).put({
        key,
        payload,
        saved_at: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal cache write
  }
}

const pendingCacheWrites = new Map<string, { payload: unknown; timer: ReturnType<typeof setTimeout> }>();

/** Coalesces rapid snapshot writes (e.g. 6-12 Firestore listeners firing together) into 1 IndexedDB write. */
export function scheduleWorkspaceSnapshotCache(key: string, payload: unknown, delayMs = 450): void {
  const existing = pendingCacheWrites.get(key);
  if (existing) clearTimeout(existing.timer);
  const timer = setTimeout(() => {
    const entry = pendingCacheWrites.get(key);
    pendingCacheWrites.delete(key);
    if (entry) {
      void saveWorkspaceSnapshotCache(key, entry.payload);
    }
  }, delayMs);
  pendingCacheWrites.set(key, { payload, timer });
}

export function flushWorkspaceSnapshotCache(key?: string): void {
  if (key) {
    const entry = pendingCacheWrites.get(key);
    if (entry) {
      clearTimeout(entry.timer);
      pendingCacheWrites.delete(key);
      void saveWorkspaceSnapshotCache(key, entry.payload);
    }
    return;
  }
  for (const [k, entry] of pendingCacheWrites.entries()) {
    clearTimeout(entry.timer);
    pendingCacheWrites.delete(k);
    void saveWorkspaceSnapshotCache(k, entry.payload);
  }
}

export async function loadWorkspaceSnapshotCache<T>(key: string): Promise<{ payload: T; saved_at: string } | null> {
  try {
    const db = await openOfflineDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_CACHE, 'readonly');
      const req = tx.objectStore(STORE_CACHE).get(key);
      req.onsuccess = () => {
        resolve((req.result as { payload: T; saved_at: string }) || null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function countCachedWorkspaces(): Promise<number> {
  try {
    const db = await openOfflineDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_CACHE, 'readonly');
      const req = tx.objectStore(STORE_CACHE).count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return 0;
  }
}

export async function clearWorkspaceSnapshotCache(): Promise<void> {
  for (const [, entry] of pendingCacheWrites.entries()) clearTimeout(entry.timer);
  pendingCacheWrites.clear();
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CACHE, 'readwrite');
    tx.objectStore(STORE_CACHE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearAllOfflineData(): Promise<void> {
  for (const [, entry] of pendingCacheWrites.entries()) clearTimeout(entry.timer);
  pendingCacheWrites.clear();
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_CACHE, STORE_QUEUE], 'readwrite');
      tx.objectStore(STORE_CACHE).clear();
      tx.objectStore(STORE_QUEUE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal cleanup
  }
}
