import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmPublicPrivacyChange, DEFAULT_CYCLE_PRIVACY_MASKED } from '../src/core/publicPrivacy.ts';
import { translations } from '../src/i18n/translations.ts';

describe('public share privacy', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('hides names on the public page by default for new cycles', () => {
    expect(DEFAULT_CYCLE_PRIVACY_MASKED).toBe(true);
  });

  it('does not ask when hiding names', () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('window', { confirm });
    expect(confirmPublicPrivacyChange(true, 'vi')).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks before showing real names and respects the answer', () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('window', { confirm });
    expect(confirmPublicPrivacyChange(false, 'vi')).toBe(false);
    expect(confirm).toHaveBeenCalledWith(translations.vi.publicShare.confirmShowNames);
    confirm.mockReturnValueOnce(true);
    expect(confirmPublicPrivacyChange(false, 'en')).toBe(true);
    expect(confirm).toHaveBeenLastCalledWith(translations.en.publicShare.confirmShowNames);
  });
});
