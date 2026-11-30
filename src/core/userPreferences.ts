import { UserPreferences } from '../types/ledger.ts';

const PREFS_KEY = 'cairn_user_prefs_v1';
const LAST_WS_KEY_PREFIX = 'cairn_last_ws_v1:';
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
