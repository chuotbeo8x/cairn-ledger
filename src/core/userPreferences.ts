import { UserPreferences } from '../types/ledger.ts';

const PREFS_KEY = 'cairn_user_prefs_v1';
export const USER_PREFS_EVENT = 'cairn-user-prefs-updated';

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  defaultCurrency: 'VND',
  defaultSplitMode: 'EQUAL',
  hapticFeedback: true,
  compactTables: false,
  privacyMode: false,
  privacyMaskNames: false,
  privacyAutoHideOnSwitch: false,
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
