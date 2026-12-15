import type { UserProfile, Workspace, WorkspaceMember } from '../types/ledger.ts';
import type { WorkspaceHydratedData } from '../services/ledger/shared.ts';
import { LOCAL_USER_UID } from './localMode.ts';

const DB_NAME = 'cairn_ledger_local_store_v1';
const DB_VERSION = 1;
const STORE_DOCUMENTS = 'documents';
const BROADCAST_CHANNEL_NAME = 'cairn_local_store_sync_v1';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface LocalDocRef {
  __localRef: 'doc';
  path: string;
  id: string;
}

export interface LocalCollectionRef {
  __localRef: 'collection';
  path: string;
}

export type LocalQueryConstraint =
  | {
      __localConstraint: 'where';
      field: string;
      op: '==' | 'array-contains';
      value: unknown;
    }
  | {
      __localConstraint: 'orderBy';
      field: string;
      direction: 'asc' | 'desc';
    }
  | {
      __localConstraint: 'limit';
      n: number;
    };

export interface LocalQuery {
  __localRef: 'query';
  path: string;
  constraints: LocalQueryConstraint[];
}

export type LocalFieldSentinel =
  | { __localSentinel: 'arrayUnion'; items: unknown[] }
  | { __localSentinel: 'arrayRemove'; items: unknown[] }
  | { __localSentinel: 'deleteField' };

export interface LocalDocSnapshot {
  id: string;
  ref: LocalDocRef;
  exists: () => boolean;
  data: () => Record<string, unknown> | undefined;
  metadata: { fromCache: boolean; hasPendingWrites: boolean };
}

export interface LocalQueryDocSnapshot {
  id: string;
  ref: LocalDocRef;
  exists: () => true;
  data: () => Record<string, unknown>;
  metadata: { fromCache: boolean; hasPendingWrites: boolean };
}

export interface LocalQuerySnapshot {
  empty: boolean;
  size: number;
  docs: LocalQueryDocSnapshot[];
  forEach: (cb: (docSnap: LocalQueryDocSnapshot) => void) => void;
  metadata: { fromCache: boolean; hasPendingWrites: boolean };
}

export interface LocalWriteBatch {
  set: (ref: LocalDocRef, data: Record<string, unknown>, options?: { merge?: boolean }) => LocalWriteBatch;
  update: (ref: LocalDocRef, patch: Record<string, unknown>) => LocalWriteBatch;
  delete: (ref: LocalDocRef) => LocalWriteBatch;
  commit: () => Promise<void>;
}

export interface LocalTransactionContext {
  get: (ref: LocalDocRef) => Promise<LocalDocSnapshot>;
  set: (
    ref: LocalDocRef,
    data: Record<string, unknown>,
    options?: { merge?: boolean },
  ) => LocalTransactionContext;
  update: (ref: LocalDocRef, patch: Record<string, unknown>) => LocalTransactionContext;
  delete: (ref: LocalDocRef) => LocalTransactionContext;
}

interface StoredDocumentRow {
  path: string;
  data: Record<string, unknown>;
}

interface ActiveListener {
  targetType: 'collection' | 'doc';
  path: string;
  constraints: LocalQueryConstraint[];
  onNext: (snap: unknown) => void;
  onError?: (err: Error) => void;
  disposed: boolean;
}

const memoryStore = new Map<string, Record<string, unknown>>();
let loaded = false;
let loadPromise: Promise<void> | null = null;
let cachedIdbPromise: Promise<IDBDatabase> | null = null;
let txQueue: Promise<unknown> = Promise.resolve();
const activeListeners = new Set<ActiveListener>();
let syncChannel: BroadcastChannel | null = null;

function cloneValue<T>(value: T): T {
  if (value === undefined || value === null || typeof value !== 'object') {
    return value;
  }
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // Fallback for edge values
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function isSentinel(val: unknown): val is LocalFieldSentinel {
  return Boolean(val && typeof val === 'object' && '__localSentinel' in (val as Record<string, unknown>));
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function stripUndefinedDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item));
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k) || v === undefined) continue;
      out[k] = stripUndefinedDeep(v);
    }
    return out;
  }
  return value;
}

function normalizePathSegments(segments: string[]): string[] {
  const out: string[] = [];
  for (const seg of segments) {
    for (const part of String(seg).split('/')) {
      const clean = part.trim();
      if (clean) out.push(clean);
    }
  }
  return out;
}

function getParentCollectionPath(docPath: string): string {
  const idx = docPath.lastIndexOf('/');
  return idx > 0 ? docPath.slice(0, idx) : '';
}

function getDocIdFromPath(docPath: string): string {
  const idx = docPath.lastIndexOf('/');
  return idx >= 0 ? docPath.slice(idx + 1) : docPath;
}

function generateLocalDocId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  }
  return `loc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function isLocalRef(val: unknown): val is LocalDocRef | LocalCollectionRef | LocalQuery {
  return Boolean(val && typeof val === 'object' && '__localRef' in (val as Record<string, unknown>));
}

export function isLocalConstraint(val: unknown): val is LocalQueryConstraint {
  return Boolean(val && typeof val === 'object' && '__localConstraint' in (val as Record<string, unknown>));
}

export function isLocalSentinel(val: unknown): val is LocalFieldSentinel {
  return isSentinel(val);
}

function openLocalIdb(): Promise<IDBDatabase> {
  if (cachedIdbPromise) return cachedIdbPromise;
  cachedIdbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      cachedIdbPromise = null;
      reject(new Error('IndexedDB is unavailable in this environment'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_DOCUMENTS)) {
        db.createObjectStore(STORE_DOCUMENTS, { keyPath: 'path' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        cachedIdbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        cachedIdbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedIdbPromise = null;
      reject(req.error ?? new Error('Failed to open local document IndexedDB'));
    };
    req.onblocked = () => {
      cachedIdbPromise = null;
      reject(new Error('Local document IndexedDB blocked by another tab'));
    };
  });
  return cachedIdbPromise;
}

async function readAllFromIdb(): Promise<StoredDocumentRow[]> {
  const db = await openLocalIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DOCUMENTS, 'readonly');
    const req = tx.objectStore(STORE_DOCUMENTS).getAll();
    req.onsuccess = () => resolve((req.result as StoredDocumentRow[]) || []);
    req.onerror = () => reject(req.error ?? new Error('Failed to read local documents'));
    tx.onabort = () => reject(tx.error ?? new Error('Local document read aborted'));
  });
}

async function persistChanges(
  upserts: Array<[string, Record<string, unknown>]>,
  deletes: string[],
): Promise<void> {
  if (upserts.length === 0 && deletes.length === 0) return;
  const db = await openLocalIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DOCUMENTS, 'readwrite');
    const store = tx.objectStore(STORE_DOCUMENTS);
    for (const [path, data] of upserts) {
      store.put({ path, data: cloneValue(data) } satisfies StoredDocumentRow);
    }
    for (const path of deletes) {
      store.delete(path);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to persist local document changes'));
    tx.onabort = () => reject(tx.error ?? new Error('Local document write transaction aborted'));
  });
}

async function clearIdbStore(): Promise<void> {
  const db = await openLocalIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DOCUMENTS, 'readwrite');
    tx.objectStore(STORE_DOCUMENTS).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to clear local document store'));
    tx.onabort = () => reject(tx.error ?? new Error('Local document clear aborted'));
  });
}

function initBroadcastChannel(): BroadcastChannel | null {
  if (syncChannel) return syncChannel;
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    const ch = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    ch.onmessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string; collections?: string[]; docPaths?: string[] } | undefined;
      if (!msg || typeof msg !== 'object') return;
      void reloadMemoryFromIdbAndNotify(
        Array.isArray(msg.collections) ? msg.collections : undefined,
        Array.isArray(msg.docPaths) ? msg.docPaths : undefined,
      );
    };
    syncChannel = ch;
    return ch;
  } catch {
    return null;
  }
}

async function ensureLoaded(): Promise<void> {
  initBroadcastChannel();
  if (loaded) return;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const rows = await readAllFromIdb();
    memoryStore.clear();
    for (const row of rows) {
      if (row && typeof row.path === 'string' && row.data && typeof row.data === 'object') {
        memoryStore.set(row.path, cloneValue(row.data));
      }
    }
    loaded = true;
  })().catch((err) => {
    loadPromise = null;
    throw err;
  });
  return loadPromise;
}

async function reloadMemoryFromIdbAndNotify(
  affectedCollections?: string[],
  affectedDocPaths?: string[],
): Promise<void> {
  try {
    const rows = await readAllFromIdb();
    memoryStore.clear();
    for (const row of rows) {
      if (row && typeof row.path === 'string' && row.data && typeof row.data === 'object') {
        memoryStore.set(row.path, cloneValue(row.data));
      }
    }
    loaded = true;
    const colSet = affectedCollections ? new Set(affectedCollections) : null;
    const docSet = affectedDocPaths ? new Set(affectedDocPaths) : null;
    notifyListeners(colSet, docSet);
  } catch {
    // Non-fatal cross-tab refresh failure
  }
}

function broadcastMutation(affectedCollections: Set<string>, affectedDocPaths: Set<string>): void {
  const ch = initBroadcastChannel();
  if (!ch) return;
  try {
    ch.postMessage({
      type: 'mutated',
      collections: Array.from(affectedCollections),
      docPaths: Array.from(affectedDocPaths),
    });
  } catch {
    // Non-fatal broadcast error
  }
}

function isParentWorkspaceRestoring(path: string): boolean {
  const match = path.match(/^workspaces\/([^/]+)\//);
  if (!match) return false;
  const parentWs = memoryStore.get(`workspaces/${match[1]}`);
  return parentWs?.restoring === true;
}

function assertWritable(
  path: string,
  mode: 'update' | 'delete',
  existing?: Record<string, unknown>,
  patch?: Record<string, unknown>,
): void {
  if (/^workspaces\/[^/]+$/.test(path)) {
    if (mode === 'delete' && existing?.restoring !== true) {
      throw new Error('Không được phép xóa trực tiếp workspace đang hoạt động.');
    }
    if (mode === 'update' && existing?.restoring !== true && patch?.restoring === true) {
      throw new Error('Không được phép bật cờ restoring trên workspace đã tồn tại.');
    }
    return;
  }
  if (/^workspaces\/[^/]+\/audit_logs\/[^/]+$/.test(path)) {
    if (mode === 'delete' && isParentWorkspaceRestoring(path)) {
      return;
    }
    throw new Error('Không được phép chỉnh sửa hoặc xóa nhật ký kiểm toán (audit_logs).');
  }
  if (/^workspaces\/[^/]+\/transactions\/[^/]+$/.test(path)) {
    if (mode === 'delete') {
      if (isParentWorkspaceRestoring(path)) {
        return;
      }
      throw new Error('Không được phép xóa giao dịch đã ghi sổ.');
    }
    if (existing?.status === 'APPROVED' || existing?.status === 'REJECTED') {
      throw new Error('Không được phép chỉnh sửa giao dịch đã duyệt hoặc đã từ chối.');
    }
  }
}

function applySentinelValue(current: unknown, sentinel: LocalFieldSentinel): unknown {
  if (sentinel.__localSentinel === 'arrayUnion') {
    const prev = Array.isArray(current) ? [...current] : [];
    for (const item of sentinel.items) {
      if (!prev.some((existingItem) => existingItem === item)) {
        prev.push(cloneValue(item));
      }
    }
    return prev;
  }
  if (sentinel.__localSentinel === 'arrayRemove') {
    if (!Array.isArray(current)) return [];
    return current.filter((existingItem) => !sentinel.items.includes(existingItem));
  }
  return undefined;
}

function applyPatch(
  target: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const next = cloneValue(target);
  for (const [rawKey, rawVal] of Object.entries(patch)) {
    if (rawVal === undefined) continue;
    const parts = rawKey.includes('.') ? rawKey.split('.') : [rawKey];
    if (parts.some((p) => !p || FORBIDDEN_KEYS.has(p))) {
      throw new Error(`Invalid field path: ${rawKey}`);
    }

    let cursor: Record<string, unknown> = next;
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      const existingChild = cursor[part];
      if (!isPlainObject(existingChild)) {
        cursor[part] = {};
      }
      cursor = cursor[part] as Record<string, unknown>;
    }

    const leaf = parts[parts.length - 1];
    if (isSentinel(rawVal)) {
      if (rawVal.__localSentinel === 'deleteField') {
        delete cursor[leaf];
      } else {
        cursor[leaf] = applySentinelValue(cursor[leaf], rawVal);
      }
    } else {
      cursor[leaf] = cloneValue(stripUndefinedDeep(rawVal)) as unknown;
    }
  }
  return next;
}

function getFieldValue(obj: Record<string, unknown>, fieldPath: string): unknown {
  if (!fieldPath.includes('.')) {
    return obj[fieldPath];
  }
  const parts = fieldPath.split('.');
  let cursor: unknown = obj;
  for (const part of parts) {
    if (!cursor || typeof cursor !== 'object') return undefined;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return cursor;
}

function compareOrderValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === undefined || a === null) return -1;
  if (b === undefined || b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  const sa = String(a);
  const sb = String(b);
  if (sa < sb) return -1;
  if (sa > sb) return 1;
  return 0;
}

function buildDocSnapshot(path: string, data: Record<string, unknown> | undefined): LocalDocSnapshot {
  const id = getDocIdFromPath(path);
  return {
    id,
    ref: { __localRef: 'doc', path, id },
    exists: () => data !== undefined,
    data: () => (data !== undefined ? cloneValue(data) : undefined),
    metadata: { fromCache: false, hasPendingWrites: false },
  };
}

function executeCollectionQuerySync(
  collectionPath: string,
  constraints: LocalQueryConstraint[],
): LocalQuerySnapshot {
  const prefix = collectionPath ? `${collectionPath}/` : '';
  let entries: Array<{ path: string; id: string; data: Record<string, unknown> }> = [];

  for (const [docPath, raw] of memoryStore.entries()) {
    if (prefix) {
      if (!docPath.startsWith(prefix)) continue;
      const rest = docPath.slice(prefix.length);
      if (!rest || rest.includes('/')) continue;
    } else if (docPath.includes('/')) {
      continue;
    }
    entries.push({
      path: docPath,
      id: getDocIdFromPath(docPath),
      data: raw,
    });
  }

  for (const c of constraints) {
    if (c.__localConstraint === 'where') {
      entries = entries.filter((entry) => {
        const val = getFieldValue(entry.data, c.field);
        if (c.op === '==') return val === c.value;
        if (c.op === 'array-contains') return Array.isArray(val) && val.includes(c.value);
        return false;
      });
    }
  }

  const orderConstraints = constraints.filter(
    (c): c is Extract<LocalQueryConstraint, { __localConstraint: 'orderBy' }> =>
      c.__localConstraint === 'orderBy',
  );
  if (orderConstraints.length > 0) {
    entries.sort((a, b) => {
      for (const oc of orderConstraints) {
        const cmp = compareOrderValues(
          getFieldValue(a.data, oc.field),
          getFieldValue(b.data, oc.field),
        );
        if (cmp !== 0) return oc.direction === 'desc' ? -cmp : cmp;
      }
      return 0;
    });
  }

  for (const c of constraints) {
    if (c.__localConstraint === 'limit') {
      entries = entries.slice(0, Math.max(0, c.n));
    }
  }

  const docs: LocalQueryDocSnapshot[] = entries.map((entry) => {
    const cloned = cloneValue(entry.data);
    return {
      id: entry.id,
      ref: { __localRef: 'doc', path: entry.path, id: entry.id },
      exists: () => true,
      data: () => cloneValue(cloned),
      metadata: { fromCache: false, hasPendingWrites: false },
    };
  });

  return {
    empty: docs.length === 0,
    size: docs.length,
    docs,
    forEach: (cb) => {
      for (const d of docs) cb(d);
    },
    metadata: { fromCache: false, hasPendingWrites: false },
  };
}

function notifyListeners(
  affectedCollections: Set<string> | null,
  affectedDocPaths: Set<string> | null,
): void {
  if (activeListeners.size === 0) return;
  const snapshotListeners = Array.from(activeListeners);
  queueMicrotask(() => {
    for (const listener of snapshotListeners) {
      if (listener.disposed) continue;
      if (listener.targetType === 'collection') {
        if (affectedCollections && !affectedCollections.has(listener.path)) continue;
        try {
          listener.onNext(executeCollectionQuerySync(listener.path, listener.constraints));
        } catch (err) {
          listener.onError?.(err instanceof Error ? err : new Error(String(err)));
        }
      } else {
        if (affectedDocPaths && !affectedDocPaths.has(listener.path)) continue;
        try {
          listener.onNext(buildDocSnapshot(listener.path, memoryStore.get(listener.path)));
        } catch (err) {
          listener.onError?.(err instanceof Error ? err : new Error(String(err)));
        }
      }
    }
  });
}

function collectAffectedTargets(paths: Iterable<string>): {
  collections: Set<string>;
  docPaths: Set<string>;
} {
  const collections = new Set<string>();
  const docPaths = new Set<string>();
  for (const p of paths) {
    docPaths.add(p);
    collections.add(getParentCollectionPath(p));
  }
  return { collections, docPaths };
}

export function localDoc(
  baseOrPathSegment: unknown,
  ...segments: string[]
): LocalDocRef {
  let parts: string[];
  if (isLocalRef(baseOrPathSegment)) {
    parts = normalizePathSegments([baseOrPathSegment.path, ...segments]);
  } else if (typeof baseOrPathSegment === 'string') {
    parts = normalizePathSegments([baseOrPathSegment, ...segments]);
  } else {
    parts = normalizePathSegments(segments);
  }
  if (parts.length % 2 === 1) {
    parts.push(generateLocalDocId());
  }
  const path = parts.join('/');
  return {
    __localRef: 'doc',
    path,
    id: parts[parts.length - 1] || '',
  };
}

export function localCollection(
  baseOrPathSegment: unknown,
  ...segments: string[]
): LocalCollectionRef {
  let parts: string[];
  if (isLocalRef(baseOrPathSegment)) {
    parts = normalizePathSegments([baseOrPathSegment.path, ...segments]);
  } else if (typeof baseOrPathSegment === 'string') {
    parts = normalizePathSegments([baseOrPathSegment, ...segments]);
  } else {
    parts = normalizePathSegments(segments);
  }
  return {
    __localRef: 'collection',
    path: parts.join('/'),
  };
}

export function localWhere(
  field: string,
  op: '==' | 'array-contains',
  value: unknown,
): LocalQueryConstraint {
  return { __localConstraint: 'where', field, op, value };
}

export function localOrderBy(
  field: string,
  direction: 'asc' | 'desc' = 'asc',
): LocalQueryConstraint {
  return { __localConstraint: 'orderBy', field, direction };
}

export function localLimit(n: number): LocalQueryConstraint {
  return { __localConstraint: 'limit', n };
}

export function localQuery(
  target: LocalCollectionRef | LocalQuery,
  ...constraints: LocalQueryConstraint[]
): LocalQuery {
  const prevConstraints = target.__localRef === 'query' ? target.constraints : [];
  return {
    __localRef: 'query',
    path: target.path,
    constraints: [...prevConstraints, ...constraints],
  };
}

export function localArrayUnion(...items: unknown[]): LocalFieldSentinel {
  return { __localSentinel: 'arrayUnion', items };
}

export function localArrayRemove(...items: unknown[]): LocalFieldSentinel {
  return { __localSentinel: 'arrayRemove', items };
}

export function localDeleteField(): LocalFieldSentinel {
  return { __localSentinel: 'deleteField' };
}

export async function localGetDoc(ref: LocalDocRef): Promise<LocalDocSnapshot> {
  await ensureLoaded();
  return buildDocSnapshot(ref.path, memoryStore.get(ref.path));
}

export async function localGetDocs(
  q: LocalCollectionRef | LocalQuery,
): Promise<LocalQuerySnapshot> {
  await ensureLoaded();
  const constraints = q.__localRef === 'query' ? q.constraints : [];
  return executeCollectionQuerySync(q.path, constraints);
}

type BufferedOp =
  | { type: 'set'; path: string; data: Record<string, unknown>; merge?: boolean }
  | { type: 'update'; path: string; patch: Record<string, unknown> }
  | { type: 'delete'; path: string };

async function applyCommittedOps(ops: BufferedOp[]): Promise<void> {
  await ensureLoaded();
  const backup = new Map<string, Record<string, unknown>>();
  for (const [k, v] of memoryStore.entries()) {
    backup.set(k, cloneValue(v));
  }

  const upserts: Array<[string, Record<string, unknown>]> = [];
  const deletes: string[] = [];
  const touchedPaths: string[] = [];

  try {
    for (const op of ops) {
      touchedPaths.push(op.path);
      if (op.type === 'set') {
        const cleanData = stripUndefinedDeep(op.data) as Record<string, unknown>;
        const existing = memoryStore.get(op.path);
        if (existing) {
          assertWritable(op.path, 'update', existing, cleanData);
        }
        const nextDoc =
          op.merge && existing
            ? applyPatch(existing, cleanData)
            : applyPatch({}, cleanData);
        memoryStore.set(op.path, nextDoc);
        upserts.push([op.path, nextDoc]);
      } else if (op.type === 'update') {
        const existing = memoryStore.get(op.path);
        if (!existing) {
          throw new Error(`Không tìm thấy tài liệu để cập nhật: ${op.path}`);
        }
        assertWritable(op.path, 'update', existing, op.patch);
        const nextDoc = applyPatch(existing, op.patch);
        memoryStore.set(op.path, nextDoc);
        upserts.push([op.path, nextDoc]);
      } else {
        const existing = memoryStore.get(op.path);
        assertWritable(op.path, 'delete', existing);
        memoryStore.delete(op.path);
        deletes.push(op.path);
      }
    }

    await persistChanges(upserts, deletes);
  } catch (err) {
    memoryStore.clear();
    for (const [k, v] of backup.entries()) {
      memoryStore.set(k, v);
    }
    throw err;
  }

  const { collections, docPaths } = collectAffectedTargets(touchedPaths);
  notifyListeners(collections, docPaths);
  broadcastMutation(collections, docPaths);
}

export async function localSetDoc(
  ref: LocalDocRef,
  data: Record<string, unknown>,
  options?: { merge?: boolean },
): Promise<void> {
  await applyCommittedOps([{ type: 'set', path: ref.path, data, merge: options?.merge }]);
}

export async function localUpdateDoc(
  ref: LocalDocRef,
  patch: Record<string, unknown>,
): Promise<void> {
  await applyCommittedOps([{ type: 'update', path: ref.path, patch }]);
}

export async function localDeleteDoc(ref: LocalDocRef): Promise<void> {
  await applyCommittedOps([{ type: 'delete', path: ref.path }]);
}

export function localWriteBatch(): LocalWriteBatch {
  const ops: BufferedOp[] = [];
  const batch: LocalWriteBatch = {
    set: (ref, data, options) => {
      ops.push({ type: 'set', path: ref.path, data, merge: options?.merge });
      return batch;
    },
    update: (ref, patch) => {
      ops.push({ type: 'update', path: ref.path, patch });
      return batch;
    },
    delete: (ref) => {
      ops.push({ type: 'delete', path: ref.path });
      return batch;
    },
    commit: () => applyCommittedOps(ops),
  };
  return batch;
}

export function localRunTransaction<T>(
  fn: (tx: LocalTransactionContext) => Promise<T>,
): Promise<T> {
  const run = async (): Promise<T> => {
    await ensureLoaded();
    const ops: BufferedOp[] = [];
    const stagedView = new Map<string, Record<string, unknown> | null>();

    const txApi: LocalTransactionContext = {
      get: async (ref) => {
        if (stagedView.has(ref.path)) {
          const staged = stagedView.get(ref.path);
          return buildDocSnapshot(ref.path, staged ?? undefined);
        }
        return buildDocSnapshot(ref.path, memoryStore.get(ref.path));
      },
      set: (ref, data, options) => {
        ops.push({ type: 'set', path: ref.path, data, merge: options?.merge });
        const cleanData = stripUndefinedDeep(data) as Record<string, unknown>;
        const prev = stagedView.has(ref.path)
          ? stagedView.get(ref.path) ?? undefined
          : memoryStore.get(ref.path);
        stagedView.set(
          ref.path,
          options?.merge && prev ? applyPatch(prev, cleanData) : applyPatch({}, cleanData),
        );
        return txApi;
      },
      update: (ref, patch) => {
        ops.push({ type: 'update', path: ref.path, patch });
        const prev = stagedView.has(ref.path)
          ? stagedView.get(ref.path) ?? undefined
          : memoryStore.get(ref.path);
        if (prev) {
          stagedView.set(ref.path, applyPatch(prev, patch));
        }
        return txApi;
      },
      delete: (ref) => {
        ops.push({ type: 'delete', path: ref.path });
        stagedView.set(ref.path, null);
        return txApi;
      },
    };

    const result = await fn(txApi);
    if (ops.length > 0) {
      await applyCommittedOps(ops);
    }
    return result;
  };

  const queued = txQueue.then(run, run);
  txQueue = queued.then(
    () => undefined,
    () => undefined,
  );
  return queued;
}

export function localOnSnapshot(
  target: LocalDocRef | LocalCollectionRef | LocalQuery,
  onNext: (snap: unknown) => void,
  onError?: (err: Error) => void,
): () => void {
  const listener: ActiveListener = {
    targetType: target.__localRef === 'doc' ? 'doc' : 'collection',
    path: target.path,
    constraints: target.__localRef === 'query' ? target.constraints : [],
    onNext,
    onError,
    disposed: false,
  };
  activeListeners.add(listener);

  void ensureLoaded()
    .then(() => {
      if (listener.disposed) return;
      if (listener.targetType === 'collection') {
        listener.onNext(executeCollectionQuerySync(listener.path, listener.constraints));
      } else {
        listener.onNext(buildDocSnapshot(listener.path, memoryStore.get(listener.path)));
      }
    })
    .catch((err) => {
      if (!listener.disposed) {
        listener.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    });

  return () => {
    listener.disposed = true;
    activeListeners.delete(listener);
  };
}

// ==========================================
// DIRECT LOCAL STORAGE HELPERS (MODE-INDEPENDENT)
// ==========================================

export async function listLocalWorkspaces(): Promise<Workspace[]> {
  try {
    await ensureLoaded();
    const snap = executeCollectionQuerySync('workspaces', []);
    return snap.docs
      .map((d) => d.data() as unknown as Workspace)
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  } catch {
    return [];
  }
}

export async function countLocalWorkspaces(): Promise<number> {
  const list = await listLocalWorkspaces();
  return list.length;
}

export async function exportLocalUserProfile(): Promise<UserProfile | null> {
  try {
    await ensureLoaded();
    const raw = memoryStore.get(`users/${LOCAL_USER_UID}`);
    return raw ? (cloneValue(raw) as unknown as UserProfile) : null;
  } catch {
    return null;
  }
}

function readSubCollectionDirect<T>(workspaceId: string, subName: string): T[] {
  const snap = executeCollectionQuerySync(`workspaces/${workspaceId}/${subName}`, []);
  return snap.docs.map((d) => d.data() as unknown as T);
}

export async function exportLocalWorkspaceSnapshot(
  workspaceId: string,
): Promise<{ workspace: Workspace; data: WorkspaceHydratedData } | null> {
  await ensureLoaded();
  const wsRaw = memoryStore.get(`workspaces/${workspaceId}`);
  if (!wsRaw) return null;
  const workspace = cloneValue(wsRaw) as unknown as Workspace;

  const subGroups = readSubCollectionDirect<WorkspaceHydratedData['subGroups'][number]>(
    workspaceId,
    'sub_groups',
  );
  const rawMembers = readSubCollectionDirect<WorkspaceMember>(workspaceId, 'members');
  const secrets = readSubCollectionDirect<{ id: string; claim_token: string }>(
    workspaceId,
    'member_secrets',
  );
  const secretMap = new Map<string, string>();
  for (const s of secrets) {
    if (s.id && s.claim_token) secretMap.set(s.id, s.claim_token);
  }
  const members = rawMembers
    .map((m) => (secretMap.get(m.id) ? { ...m, claim_token: secretMap.get(m.id)! } : m))
    .sort((a, b) => (a.display_name || '').localeCompare(b.display_name || ''));

  const funds = readSubCollectionDirect<WorkspaceHydratedData['funds'][number]>(workspaceId, 'funds').sort(
    (a, b) => (a.name || '').localeCompare(b.name || ''),
  );
  const fundPermissions = readSubCollectionDirect<WorkspaceHydratedData['fundPermissions'][number]>(
    workspaceId,
    'fund_permissions',
  ).sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
  const accounts = readSubCollectionDirect<WorkspaceHydratedData['accounts'][number]>(
    workspaceId,
    'payment_accounts',
  ).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const cycles = readSubCollectionDirect<WorkspaceHydratedData['cycles'][number]>(
    workspaceId,
    'cycles',
  ).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const transactions = readSubCollectionDirect<WorkspaceHydratedData['transactions'][number]>(
    workspaceId,
    'transactions',
  ).sort((a, b) => (a.server_seq || 0) - (b.server_seq || 0));
  const recurringRules = readSubCollectionDirect<WorkspaceHydratedData['recurringRules'][number]>(
    workspaceId,
    'recurring_rules',
  ).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const contributionRequests = readSubCollectionDirect<
    WorkspaceHydratedData['contributionRequests'][number]
  >(workspaceId, 'contribution_requests').sort((a, b) =>
    (b.created_at || '').localeCompare(a.created_at || ''),
  );
  const unmatchedIncoming = readSubCollectionDirect<WorkspaceHydratedData['unmatchedIncoming'][number]>(
    workspaceId,
    'unmatched_incoming',
  ).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const settlementItems = readSubCollectionDirect<WorkspaceHydratedData['settlementItems'][number]>(
    workspaceId,
    'settlement_items',
  ).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const overdueDebts = readSubCollectionDirect<WorkspaceHydratedData['overdueDebts'][number]>(
    workspaceId,
    'overdue_debts',
  ).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const syncQuarantine = readSubCollectionDirect<WorkspaceHydratedData['syncQuarantine'][number]>(
    workspaceId,
    'sync_quarantine',
  ).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const auditLogs = readSubCollectionDirect<WorkspaceHydratedData['auditLogs'][number]>(
    workspaceId,
    'audit_logs',
  ).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const exportBundles = readSubCollectionDirect<WorkspaceHydratedData['exportBundles'][number]>(
    workspaceId,
    'export_bundles',
  ).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

  return {
    workspace,
    data: {
      subGroups: [...subGroups].sort((a, b) => (a.name || '').localeCompare(b.name || '')),
      members,
      funds,
      fundPermissions,
      accounts,
      cycles,
      transactions,
      recurringRules,
      contributionRequests,
      unmatchedIncoming,
      settlementItems,
      overdueDebts,
      syncQuarantine,
      auditLogs,
      exportBundles,
    },
  };
}

export async function deleteLocalWorkspace(workspaceId: string): Promise<void> {
  await ensureLoaded();
  const rootPath = `workspaces/${workspaceId}`;
  const prefix = `${rootPath}/`;
  const toDelete: string[] = [];
  for (const key of memoryStore.keys()) {
    if (key === rootPath || key.startsWith(prefix)) {
      toDelete.push(key);
    }
  }
  if (toDelete.length === 0) return;

  for (const key of toDelete) {
    memoryStore.delete(key);
  }
  await persistChanges([], toDelete);
  const { collections, docPaths } = collectAffectedTargets(toDelete);
  notifyListeners(collections, docPaths);
  broadcastMutation(collections, docPaths);
}

export async function clearAllLocalDocuments(): Promise<void> {
  await ensureLoaded();
  const existingKeys = Array.from(memoryStore.keys());
  memoryStore.clear();
  await clearIdbStore();
  const { collections, docPaths } = collectAffectedTargets(existingKeys);
  notifyListeners(collections, docPaths);
  broadcastMutation(collections, docPaths);
}

export function resetLocalDocumentDbCacheForTests(): void {
  memoryStore.clear();
  loaded = false;
  loadPromise = null;
}
