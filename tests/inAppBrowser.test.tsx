// @vitest-environment jsdom
import React from 'react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { detectInAppBrowser, PlatformBridge } from '../src/core/platformBridge';
import { InAppBrowserNotice } from '../src/components/InAppBrowserNotice';
import { LandingPageView } from '../src/views/LandingPageView';
import { QuickJoinPage } from '../src/views/QuickJoinPage';
import { PublicCyclePage } from '../src/views/PublicCyclePage';
import { hashClaimToken } from '../src/services/ledger/shared';

const {
  mockFetchWorkspaceInvite,
  mockFetchPublicCycle,
  mockAuth,
} = vi.hoisted(() => ({
  mockFetchWorkspaceInvite: vi.fn(),
  mockFetchPublicCycle: vi.fn(),
  mockAuth: { currentUser: null as null | { uid: string; email?: string } },
}));

vi.mock('../src/lib/firebaseAuth.ts', () => ({
  auth: mockAuth,
  signInWithGoogle: vi.fn(),
}));

vi.mock('../src/lib/firebase.ts', () => ({
  auth: mockAuth,
  signInWithGoogle: vi.fn(),
}));

vi.mock('../src/services/ledger/offlineAndSharingService.ts', () => ({
  fetchWorkspaceInvite: (...args: unknown[]) => mockFetchWorkspaceInvite(...args),
  joinWorkspaceViaToken: vi.fn(),
  fetchPublicCycle: (...args: unknown[]) => mockFetchPublicCycle(...args),
  claimVirtualMemberViaMagicLink: vi.fn(),
}));

const ZALO_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo/24.01.01';
const MESSENGER_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 [FBAN/MessengerForiOS;FBAV/440.0.0.45.109]';
const FACEBOOK_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21E219 [FBAN/FBIOS;FBAV/450.0.0.42.109;FBBV/564789;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/17.4;FBSS/3;FBID/phone;FBLC/vi_VN;FBOP/5]';
const CHROME_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36';

describe('detectInAppBrowser', () => {
  it('identifies Zalo, Messenger, and Facebook WebViews and ignores Chrome/Safari', () => {
    expect(detectInAppBrowser(ZALO_UA)).toBe('zalo');
    expect(detectInAppBrowser(MESSENGER_UA)).toBe('messenger');
    expect(detectInAppBrowser(FACEBOOK_UA)).toBe('facebook');
    expect(detectInAppBrowser(CHROME_UA)).toBeNull();
    expect(detectInAppBrowser('')).toBeNull();
  });
});

describe('InAppBrowserNotice across sign-in flows', () => {
  const originalUa = navigator.userAgent;

  const setUserAgent = (ua: string) => {
    Object.defineProperty(window.navigator, 'userAgent', {
      value: ua,
      configurable: true,
    });
  };

  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
    mockAuth.currentUser = null;
    setUserAgent(CHROME_UA);
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    mockFetchWorkspaceInvite.mockResolvedValue({
      join_token: 'tok_join_1',
      workspace_id: 'ws_1',
      workspace_name: 'Quỹ Team',
      workspace_mode: 'GROUP',
      base_currency: 'VND',
      default_role: 'MEMBER',
      inviter_name: 'Chủ quỹ',
      is_active: true,
      created_at: '2026-12-01T00:00:00Z',
    });
  });

  afterAll(() => {
    setUserAgent(originalUa);
  });

  it('renders notice and copies link in Zalo WebView, stays hidden in Chrome', async () => {
    const copySpy = vi.spyOn(PlatformBridge, 'copyText').mockResolvedValue(true);

    render(<InAppBrowserNotice lang="vi" copyUrl="https://fundhub.app/join/abc" />);
    expect(screen.queryByTestId('in-app-browser-notice')).toBeNull();

    cleanup();
    setUserAgent(ZALO_UA);
    const { rerender } = render(<InAppBrowserNotice lang="vi" copyUrl="https://fundhub.app/join/abc" />);

    const notice = screen.getByTestId('in-app-browser-notice');
    expect(notice.getAttribute('data-browser')).toBe('zalo');
    expect(notice.textContent).toContain('Chrome');
    expect(notice.textContent).toContain('Safari');

    fireEvent.click(screen.getByRole('button', { name: /Chép link/i }));
    await waitFor(() => {
      expect(copySpy).toHaveBeenCalledWith('https://fundhub.app/join/abc');
    });
    expect(screen.getByRole('button', { name: /Đã chép link/i })).toBeTruthy();

    rerender(<InAppBrowserNotice lang="en" copyUrl="https://fundhub.app/join/abc" />);
    expect(screen.getByText(/Open in Chrome or Safari/i)).toBeTruthy();
  });

  it('shows notice above GoogleSignInButton on LandingPageView inside Zalo', () => {
    setUserAgent(ZALO_UA);
    render(
      <LandingPageView
        lang="vi"
        signingIn={false}
        toast=""
        onSignIn={vi.fn(async () => {})}
        onToggleLang={vi.fn()}
        onNavigateLegal={vi.fn()}
      />,
    );
    const notices = screen.getAllByTestId('in-app-browser-notice');
    expect(notices.length).toBeGreaterThanOrEqual(2);
    expect(notices[0].getAttribute('data-browser')).toBe('zalo');
  });

  it('shows notice above GoogleSignInButton on QuickJoinPage inside Messenger', async () => {
    setUserAgent(MESSENGER_UA);
    render(
      <QuickJoinPage
        joinToken="tok_join_1"
        user={null}
        userProfile={null}
        workspaces={[]}
        lang="vi"
        onToggleLang={vi.fn()}
        onJoinedWorkspace={vi.fn()}
        onExitToApp={vi.fn()}
      />,
    );

    const notice = await screen.findByTestId('in-app-browser-notice');
    expect(notice.getAttribute('data-browser')).toBe('messenger');
    expect(notice.textContent).toContain('Messenger');
  });

  it('shows notice on PublicCyclePage magic-link claim inside Facebook and preserves #m token when copying', async () => {
    setUserAgent(FACEBOOK_UA);
    const claimSecret = 'secret_claim_123';
    const claimHash = await hashClaimToken(claimSecret);
    const copySpy = vi.spyOn(PlatformBridge, 'copyText').mockResolvedValue(true);

    mockFetchPublicCycle.mockResolvedValue({
      public_token: 'pub_tok_1',
      workspace_id: 'ws_1',
      workspace_name: 'Quỹ Lớp',
      mode: 'GROUP',
      cycle_id: 'cyc_1',
      cycle_name: 'Kỳ 1',
      cycle_code: 'K1',
      currency: 'VND',
      total_in: 100000,
      total_out: 0,
      balance: 100000,
      updated_at: '2026-12-01T00:00:00Z',
      privacy_masked: false,
      bank_bin: '',
      account_number: '',
      account_holder: '',
      recent_transactions: [],
      transfers: [],
      members_summary: [
        {
          member_id: 'm_1',
          display_name: 'Minh',
          member_kind: 'VIRTUAL',
          claim_token_hash: claimHash,
          claim_role: 'MEMBER',
          inflow_amount: 0,
          outflow_amount: 0,
          net_position: 0,
          reference_code: 'K1 MINH',
        },
      ],
    });

    render(
      <PublicCyclePage
        publicToken="pub_tok_1"
        claimToken={claimSecret}
        lang="vi"
        onExitToApp={vi.fn()}
      />,
    );

    const notice = await screen.findByTestId('in-app-browser-notice');
    expect(notice.getAttribute('data-browser')).toBe('facebook');
    fireEvent.click(screen.getByRole('button', { name: /Chép link/i }));
    await waitFor(() => {
      expect(copySpy).toHaveBeenCalledWith(
        expect.stringContaining(`/p/pub_tok_1#m=${encodeURIComponent(claimSecret)}`),
      );
    });
  });
});
