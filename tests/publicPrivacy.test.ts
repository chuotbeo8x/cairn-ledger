// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmPublicPrivacyChange, DEFAULT_CYCLE_PRIVACY_MASKED } from '../src/core/publicPrivacy.ts';
import { ConfirmHost } from '../src/components/ConfirmHost.tsx';
import { translations } from '../src/i18n/translations.ts';

function askToShowNames(lang: 'vi' | 'en'): Promise<boolean> {
  let answer!: Promise<boolean>;
  act(() => {
    answer = confirmPublicPrivacyChange(false, lang);
  });
  return answer;
}

describe('public share privacy', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('hides names on the public page by default for new cycles', () => {
    expect(DEFAULT_CYCLE_PRIVACY_MASKED).toBe(true);
  });

  it('does not ask when hiding names', async () => {
    render(React.createElement(ConfirmHost));
    await expect(confirmPublicPrivacyChange(true, 'vi')).resolves.toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('never uses the browser confirm box', async () => {
    const browserConfirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(React.createElement(ConfirmHost));
    const answer = askToShowNames('vi');
    fireEvent.click(screen.getByRole('button', { name: translations.vi.common.cancel }));
    await expect(answer).resolves.toBe(false);
    expect(browserConfirm).not.toHaveBeenCalled();
  });

  it('asks in the app before showing real names, and Cancel keeps names hidden', async () => {
    render(React.createElement(ConfirmHost));
    const answer = askToShowNames('vi');
    expect(screen.getByRole('alertdialog').textContent).toContain(translations.vi.publicShare.confirmShowNames);
    fireEvent.click(screen.getByRole('button', { name: translations.vi.common.cancel }));
    await expect(answer).resolves.toBe(false);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('returns true when the person agrees, in the chosen language', async () => {
    render(React.createElement(ConfirmHost));
    const answer = askToShowNames('en');
    expect(screen.getByRole('alertdialog').textContent).toContain(translations.en.publicShare.confirmShowNames);
    fireEvent.click(screen.getByRole('button', { name: translations.en.common.confirm }));
    await expect(answer).resolves.toBe(true);
  });

  it('treats Escape as Cancel', async () => {
    render(React.createElement(ConfirmHost));
    const answer = askToShowNames('vi');
    fireEvent.keyDown(window, { key: 'Escape' });
    await expect(answer).resolves.toBe(false);
  });

  it('changes nothing when no confirm box can be shown', async () => {
    await expect(confirmPublicPrivacyChange(false, 'vi')).resolves.toBe(false);
  });
});
