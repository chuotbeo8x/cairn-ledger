import { UserPreferences } from '../types/ledger.ts';

const PREFS_KEY = 'cairn_user_prefs_v1';
const LAST_WS_KEY_PREFIX = 'cairn_last_ws_v1:';
const LAST_CYCLE_KEY_PREFIX = 'cairn_last_cycle_v1:';
export const USER_PREFS_EVENT = 'cairn-user-prefs-updated';

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  defaultCurrency: 'VND',
  defaultSplitMode: 'EQUAL',
  hapticFeedback: true,
  compactTables: false,
  privacyMode: false,
  privacyMaskNames: false,
  privacyAutoHideOnSwitch: false,
  rememberLastWorkspace: true,
};

export function loadUserPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_USER_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    return {
      defaultCurrency: parsed.defaultCurrency || DEFAULT_USER_PREFERENCES.defaultCurrency,
      defaultSplitMode:
        parsed.defaultSplitMode === 'EQUAL' ||
        parsed.defaultSplitMode === 'WEIGHTED' ||
        parsed.defaultSplitMode === 'EXACT_AMOUNT' ||
        parsed.defaultSplitMode === 'PERCENTAGE'
          ? parsed.defaultSplitMode
          : DEFAULT_USER_PREFERENCES.defaultSplitMode,
      hapticFeedback:
        typeof parsed.hapticFeedback === 'boolean'
          ? parsed.hapticFeedback
          : DEFAULT_USER_PREFERENCES.hapticFeedback,
      compactTables:
        typeof parsed.compactTables === 'boolean'
          ? parsed.compactTables
          : DEFAULT_USER_PREFERENCES.compactTables,
      privacyMode:
        typeof parsed.privacyMode === 'boolean'
          ? parsed.privacyMode
          : DEFAULT_USER_PREFERENCES.privacyMode,
      privacyMaskNames:
        typeof parsed.privacyMaskNames === 'boolean'
          ? parsed.privacyMaskNames
          : DEFAULT_USER_PREFERENCES.privacyMaskNames,
      privacyAutoHideOnSwitch:
        typeof parsed.privacyAutoHideOnSwitch === 'boolean'
          ? parsed.privacyAutoHideOnSwitch
          : DEFAULT_USER_PREFERENCES.privacyAutoHideOnSwitch,
      rememberLastWorkspace:
        typeof parsed.rememberLastWorkspace === 'boolean'
          ? parsed.rememberLastWorkspace
          : DEFAULT_USER_PREFERENCES.rememberLastWorkspace,
    };
  } catch {
    return { ...DEFAULT_USER_PREFERENCES };
  }
}

export function saveUserPreferences(prefs: UserPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    window.dispatchEvent(new CustomEvent<UserPreferences>(USER_PREFS_EVENT, { detail: prefs }));
  } catch {
    // Storage quota or private mode fallback
  }
}

/** Last viewed workspace id for a given user ('' = All Funds directory). Scoped per UID. */
export function loadLastWorkspaceId(uid: string): string | null {
  if (!uid) return null;
  try {
    return localStorage.getItem(LAST_WS_KEY_PREFIX + uid);
  } catch {
    return null;
  }
}

export function saveLastWorkspaceId(uid: string, workspaceId: string): void {
  if (!uid) return;
  try {
    localStorage.setItem(LAST_WS_KEY_PREFIX + uid, workspaceId);
  } catch {
    // Storage quota or private mode fallback
  }
}

export function clearLastWorkspaceId(uid: string): void {
  if (!uid) return;
  try {
    localStorage.removeItem(LAST_WS_KEY_PREFIX + uid);
  } catch {
    // ignore
  }
}

/** Last active cycle id per workspace so cold start subscribes cycle transactions immediately. */
export function loadLastCycleId(workspaceId: string): string | null {
  if (!workspaceId) return null;
  try {
    return localStorage.getItem(LAST_CYCLE_KEY_PREFIX + workspaceId);
  } catch {
    return null;
  }
}

export function saveLastCycleId(workspaceId: string, cycleId: string): void {
  if (!workspaceId || !cycleId) return;
  try {
    localStorage.setItem(LAST_CYCLE_KEY_PREFIX + workspaceId, cycleId);
  } catch {
    // Storage quota or private mode fallback
  }
}

export function clearLastCycleId(workspaceId: string): void {
  if (!workspaceId) return;
  try {
    localStorage.removeItem(LAST_CYCLE_KEY_PREFIX + workspaceId);
  } catch {
    // ignore
  }
}

/**
 * Checks whether localStorage holds a returning signed-in session hint before
 * Firebase Auth resolves, enabling instant AppShellSkeleton rendering.
 */
export function getSavedSessionWorkspaceHint(): {
  hasSavedSession: boolean;
  hasWorkspace: boolean;
} {
  try {
    const rememberLast = loadUserPreferences().rememberLastWorkspace;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(LAST_WS_KEY_PREFIX)) {
        const val = localStorage.getItem(key) || '';
        return {
          hasSavedSession: true,
          hasWorkspace: rememberLast && Boolean(val),
        };
      }
    }
  } catch {
    // Storage access blocked
  }
  return { hasSavedSession: false, hasWorkspace: false };
}

const PINNED_WS_KEY_PREFIX = 'cairn_pinned_ws_v1:';
const DIR_VIEW_MODE_KEY = 'cairn_dir_view_mode_v1';

export type DirectoryViewMode = 'grid' | 'compact';

export function loadPinnedWorkspaceIds(uid: string): string[] {
  if (!uid) return [];
  try {
    const raw = localStorage.getItem(PINNED_WS_KEY_PREFIX + uid);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function savePinnedWorkspaceIds(uid: string, ids: string[]): void {
  if (!uid) return;
  try {
    localStorage.setItem(PINNED_WS_KEY_PREFIX + uid, JSON.stringify(ids));
  } catch {
    // ignore
  }
}

export function loadDirectoryViewMode(): DirectoryViewMode {
  try {
    const raw = localStorage.getItem(DIR_VIEW_MODE_KEY);
    if (raw === 'grid' || raw === 'compact') return raw;
  } catch {
    // ignore
  }
  return 'grid';
}

export function saveDirectoryViewMode(mode: DirectoryViewMode): void {
  try {
    localStorage.setItem(DIR_VIEW_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

