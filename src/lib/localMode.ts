export type StorageMode = 'cloud' | 'local';

export const LOCAL_USER_UID = 'local_device_user';
export const LOCAL_MODE_FLAG_KEY = 'cairn_local_mode_active_v1';
export const LOCAL_DISPLAY_NAME_KEY = 'cairn_local_display_name_v1';
export const LOCAL_SYNCED_MAP_KEY = 'cairn_local_synced_map_v1';

export interface AppSessionUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  providerData?: ReadonlyArray<{ photoURL?: string | null }>;
}

export interface LocalSyncRecord {
  cloudWorkspaceId: string;
  cloudWorkspaceName: string;
  syncedAt: string;
}

let activeStorageMode: StorageMode = 'cloud';

export function getActiveStorageMode(): StorageMode {
  return activeStorageMode;
}

export function setActiveStorageMode(mode: StorageMode): void {
  activeStorageMode = mode;
}

export function isLocalStorageMode(): boolean {
  return activeStorageMode === 'local';
}

export function isLocalUserUid(uid?: string | null): boolean {
  return uid === LOCAL_USER_UID;
}

export function isLocalModePreferred(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(LOCAL_MODE_FLAG_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setLocalModePreferred(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (enabled) {
      localStorage.setItem(LOCAL_MODE_FLAG_KEY, 'true');
    } else {
      localStorage.removeItem(LOCAL_MODE_FLAG_KEY);
    }
  } catch {
    // Non-fatal storage error
  }
}

export function loadLocalDisplayName(): string {
  try {
    if (typeof localStorage === 'undefined') return '';
    return (localStorage.getItem(LOCAL_DISPLAY_NAME_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function saveLocalDisplayName(name: string): void {
  const clean = name.trim().slice(0, 120);
  try {
    if (typeof localStorage === 'undefined') return;
    if (clean) {
      localStorage.setItem(LOCAL_DISPLAY_NAME_KEY, clean);
    } else {
      localStorage.removeItem(LOCAL_DISPLAY_NAME_KEY);
    }
  } catch {
    // Non-fatal storage error
  }
}

export function createLocalAuthUser(lang: 'vi' | 'en' = 'vi'): AppSessionUser {
  const savedName = loadLocalDisplayName();
  return {
    uid: LOCAL_USER_UID,
    email: null,
    displayName: savedName || (lang === 'vi' ? 'Sổ quỹ trên máy' : 'Local Ledger'),
    photoURL: null,
    providerData: [],
  };
}

function readAllSyncedMaps(): Record<string, Record<string, LocalSyncRecord>> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LOCAL_SYNCED_MAP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, Record<string, LocalSyncRecord>>;
  } catch {
    return {};
  }
}

function writeAllSyncedMaps(map: Record<string, Record<string, LocalSyncRecord>>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LOCAL_SYNCED_MAP_KEY, JSON.stringify(map));
  } catch {
    // Non-fatal storage error
  }
}

export function getLocalSyncedRecords(cloudUid: string): Record<string, LocalSyncRecord> {
  if (!cloudUid || isLocalUserUid(cloudUid)) return {};
  const all = readAllSyncedMaps();
  const entry = all[cloudUid];
  if (!entry || typeof entry !== 'object') return {};
  return { ...entry };
}

export function markLocalWorkspaceSynced(
  cloudUid: string,
  localWsId: string,
  record: LocalSyncRecord,
): void {
  if (!cloudUid || isLocalUserUid(cloudUid) || !localWsId) return;
  const all = readAllSyncedMaps();
  const prevForUid = all[cloudUid] && typeof all[cloudUid] === 'object' ? all[cloudUid] : {};
  all[cloudUid] = {
    ...prevForUid,
    [localWsId]: record,
  };
  writeAllSyncedMaps(all);
}

export function removeLocalWorkspaceSyncRecord(localWsId: string): void {
  if (!localWsId) return;
  const all = readAllSyncedMaps();
  let changed = false;
  for (const uid of Object.keys(all)) {
    const bucket = all[uid];
    if (bucket && typeof bucket === 'object' && localWsId in bucket) {
      delete bucket[localWsId];
      changed = true;
    }
  }
  if (changed) {
    writeAllSyncedMaps(all);
  }
}

export function clearAllLocalSyncRecords(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(LOCAL_SYNCED_MAP_KEY);
  } catch {
    // Non-fatal storage error
  }
}
