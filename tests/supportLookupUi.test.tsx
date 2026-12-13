// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  gatewayCalls: [] as Array<Record<string, unknown>>,
  gatewayResponses: [] as Array<{ status: number; body: Record<string, unknown> }>,
  codeDoc: null as null | { code: string; expires_at: { toMillis: () => number } },
  writes: [] as Array<Record<string, unknown>>,
  deletes: 0,
  locksList: { ok: true, items: [], aiBlocked: [] } as Record<string, unknown>,
  locksCalls: 0,
}));

vi.mock('firebase/firestore', () => {
  class Timestamp {
    constructor(private readonly ms: number) {}
    static fromMillis(ms: number) {
      return new Timestamp(ms);
    }
    toMillis() {
      return this.ms;
    }
  }
  return {
    Timestamp,
    doc: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
    serverTimestamp: () => 'SERVER_TIME',
    getDoc: async () => ({
      exists: () => store.codeDoc !== null,
      data: () => store.codeDoc,
    }),
    setDoc: async (_ref: unknown, data: Record<string, unknown>) => {
      store.writes.push(data);
    },
    deleteDoc: async () => {
      store.deletes += 1;
    },
  };
});

vi.mock('../src/lib/firebase.ts', () => ({
  db: {},
  auth: { currentUser: { getIdToken: async () => 'admin_id_token' } },
}));

vi.mock('../src/core/platformBridge.ts', () => ({ copyText: async () => true }));

import { Timestamp } from 'firebase/firestore';
import { SupportLookupPanel } from '../src/components/ghost/SupportLookupPanel.tsx';
import { SupportCodeCard } from '../src/components/settings/SupportCodeCard.tsx';
import { formatText, translations } from '../src/i18n/translations.ts';
import { AccountLockedScreen } from '../src/components/AccountLockedScreen.tsx';

const t = translations.vi.ghost.support;
const m = translations.vi.ghost.moderation;
const tc = translations.vi.supportCode;

const RESULT = {
  ok: true,
  method: 'code',
  account: {
    uid: 'uid_lan',
    email: 'lan@example.com',
    displayName: 'Lan',
    createdAt: '2026-03-01T00:00:00.000Z',
    lastActiveAt: '2026-12-10T12:00:00.000Z',
    disabled: false,
  },
  workspaces: [
    {
      id: 'ws_1',
      name: 'Quỹ lớp 12A',
      role: 'OWNER',
      memberCount: 2,
      createdAt: '2026-05-01T00:00:00.000Z',
      archived: false,
      hasPublicLink: true,
      hasActiveInvite: false,
    },
  ],
  errors: [],
  feedback: [],
  aiToday: 3,
};

beforeEach(() => {
  store.gatewayCalls = [];
  store.gatewayResponses = [];
  store.codeDoc = null;
  store.writes = [];
  store.deletes = 0;
  store.locksList = { ok: true, items: [], aiBlocked: [] };
  store.locksCalls = 0;
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    // The locked list under the lookup loads by itself; keep it out of the lookup calls.
    if (body.action === 'locks.list') {
      store.locksCalls += 1;
      return new Response(JSON.stringify(store.locksList), { status: 200 });
    }
    store.gatewayCalls.push(body);
    const next = store.gatewayResponses.shift() ?? { status: 200, body: RESULT };
    return new Response(JSON.stringify(next.body), { status: next.status });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('/ghost user support lookup', () => {
  it('looks up a pasted code and shows the account, funds and empty sections', async () => {
    render(<SupportLookupPanel lang="vi" currentUid="uid_ghost" />);
    fireEvent.change(screen.getByLabelText(t.codeLabel), { target: { value: 'k7q2mx' } });
    fireEvent.click(screen.getByRole('button', { name: t.lookup }));

    await screen.findByTestId('support-lookup-result');
    expect(store.gatewayCalls[0]).toEqual({ action: 'support.lookup', code: 'k7q2mx' });
    expect(screen.getByText('lan@example.com')).toBeTruthy();
    expect(screen.getByText('Quỹ lớp 12A')).toBeTruthy();
    expect(screen.getByText(translations.vi.roles.OWNER)).toBeTruthy();
    expect(screen.getByText(t.publicLinkOn)).toBeTruthy();
    expect(screen.getByText(t.errorsEmpty)).toBeTruthy();
    expect(screen.getByText(t.feedbackEmpty)).toBeTruthy();
    expect(screen.getByText(t.statusActive)).toBeTruthy();
    expect(screen.getByTestId('account-lock-delay-note').textContent).toBe(
      translations.vi.ghost.moderation.accountLockDelayNote,
    );
  });

  it('shows the plain error for a wrong code, and locks the box after too many tries', async () => {
    store.gatewayResponses = [
      { status: 404, body: { code: 'INVALID_CODE' } },
      { status: 429, body: { code: 'LOCKED', retryAfterSec: 600 } },
    ];
    render(<SupportLookupPanel lang="vi" currentUid="uid_ghost" />);
    const input = screen.getByLabelText(t.codeLabel) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'ZZZZZZ' } });
    fireEvent.click(screen.getByRole('button', { name: t.lookup }));
    expect((await screen.findByRole('alert')).textContent).toBe(t.invalidCode);

    fireEvent.click(screen.getByRole('button', { name: t.lookup }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(t.locked));
    expect(input.disabled).toBe(true);
  });

  it('asks for a reason before looking someone up without a code', async () => {
    render(<SupportLookupPanel lang="vi" currentUid="uid_ghost" />);
    fireEvent.click(screen.getByRole('button', { name: t.noCodeToggle }));
    fireEvent.change(screen.getByLabelText(t.emailOrUidLabel), { target: { value: 'lan@example.com' } });
    const buttons = screen.getAllByRole('button', { name: t.lookup });
    const noCodeButton = buttons[buttons.length - 1] as HTMLButtonElement;
    expect(noCodeButton.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(t.reasonLabel), { target: { value: 'nghi spam lời mời' } });
    expect(noCodeButton.disabled).toBe(false);
    fireEvent.click(noCodeButton);
    await screen.findByTestId('support-lookup-result');
    expect(store.gatewayCalls[0]).toEqual({
      action: 'support.lookup',
      email: 'lan@example.com',
      reason: 'nghi spam lời mời',
    });
  });

  it('opens the sender of a feedback straight away', async () => {
    render(<SupportLookupPanel lang="vi" currentUid="uid_ghost" feedbackRequest={{ feedbackId: 'fb_1', key: 1 }} />);
    await screen.findByTestId('support-lookup-result');
    expect(store.gatewayCalls).toEqual([{ action: 'support.lookup', feedbackId: 'fb_1' }]);
  });

  it('says the account was not found', async () => {
    store.gatewayResponses = [{ status: 404, body: { code: 'USER_NOT_FOUND' } }];
    render(<SupportLookupPanel lang="vi" currentUid="uid_ghost" feedbackRequest={{ feedbackId: 'fb_gone', key: 1 }} />);
    expect((await screen.findByRole('alert')).textContent).toBe(t.notFound);
  });
});

describe('/ghost lock account, AI and sharing', () => {
  async function lookUpLan() {
    render(<SupportLookupPanel lang="vi" currentUid="uid_ghost" />);
    fireEvent.change(screen.getByLabelText(t.codeLabel), { target: { value: 'k7q2mx' } });
    fireEvent.click(screen.getByRole('button', { name: t.lookup }));
    await screen.findByTestId('support-lookup-result');
  }

  it('locks an account after a listed reason, warning that the person owns funds', async () => {
    await lookUpLan();
    store.gatewayResponses = [{ status: 200, body: { ok: true } }];
    fireEvent.click(screen.getByRole('button', { name: m.lockAccount }));

    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(formatText(m.ownerWarning, { count: 1 }))).toBeTruthy();
    const confirm = dialog.getByRole('button', { name: m.confirmLock }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText(m.reasonLabel), { target: { value: 'SPAM_INVITES' } });
    fireEvent.change(dialog.getByLabelText(m.noteLabel), { target: { value: 'gửi 300 lời mời' } });
    fireEvent.click(confirm);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(store.gatewayCalls[1]).toEqual({
      action: 'account.lock',
      uid: 'uid_lan',
      reason: 'SPAM_INVITES',
      note: 'gửi 300 lời mời',
    });
    expect(screen.getByRole('button', { name: m.unlockAccount })).toBeTruthy();
    await waitFor(() => expect(store.locksCalls).toBe(2));
  });

  it('needs a written reason to unlock, and shows the plain error when the server refuses', async () => {
    store.locksList = {
      ok: true,
      items: [
        {
          targetType: 'workspace',
          targetId: 'ws_1',
          label: 'Quỹ lớp 12A',
          reason: 'FAKE_PUBLIC_LINK',
          note: '',
          lockedAt: '2026-12-10T12:00:00.000Z',
          lockedByEmail: 'ghost@example.com',
        },
      ],
      aiBlocked: [{ uid: 'uid_lan', label: 'lan@example.com' }],
    };
    render(<SupportLookupPanel lang="vi" currentUid="uid_ghost" />);
    const list = within(await screen.findByTestId('locked-list'));
    expect(await list.findByText('Quỹ lớp 12A', { exact: false })).toBeTruthy();
    expect(list.getByText(m.reasons.FAKE_PUBLIC_LINK, { exact: false })).toBeTruthy();
    expect(list.getByText('lan@example.com', { exact: false })).toBeTruthy();

    store.gatewayResponses = [{ status: 400, body: { code: 'NOTE_TOO_LONG' } }];
    fireEvent.click(list.getAllByRole('button', { name: m.unlockSharing })[0]);
    const dialog = within(screen.getByRole('dialog'));
    const confirm = dialog.getByRole('button', { name: m.confirmUnlock }) as HTMLButtonElement;
    fireEvent.change(dialog.getByLabelText(m.unlockNoteLabel), { target: { value: 'ok' } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText(m.unlockNoteLabel), { target: { value: 'đã giải thích' } });
    fireEvent.click(confirm);
    expect((await dialog.findByRole('alert')).textContent).toBe(m.noteTooLong);
    expect(store.gatewayCalls[0]).toEqual({ action: 'sharing.unlock', workspaceId: 'ws_1', note: 'đã giải thích' });
  });

  it('does not offer locks on your own account', async () => {
    render(<SupportLookupPanel lang="vi" currentUid="uid_lan" />);
    fireEvent.change(screen.getByLabelText(t.codeLabel), { target: { value: 'k7q2mx' } });
    fireEvent.click(screen.getByRole('button', { name: t.lookup }));
    await screen.findByTestId('support-lookup-result');
    expect(screen.getByText(m.selfNote)).toBeTruthy();
    expect(screen.queryByRole('button', { name: m.lockAccount })).toBeNull();
    expect(screen.queryByRole('button', { name: m.blockAi })).toBeNull();
  });
});

describe('Locked account screen', () => {
  it('tells the person the account is locked and who to contact', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      expect(url).toBe('/api/admin?task=contact');
      return new Response(JSON.stringify({ supportEmail: 'help@fundhub.cc' }), { status: 200 });
    });
    const onBack = vi.fn();
    render(<AccountLockedScreen lang="vi" onBack={onBack} />);
    const link = await screen.findByRole('link', { name: 'help@fundhub.cc' });
    expect(link.getAttribute('href')).toBe('mailto:help@fundhub.cc');
    expect(screen.getByTestId('account-locked').textContent).toContain(
      formatText(translations.vi.moderation.accountLocked, { email: 'help@fundhub.cc' }),
    );
    fireEvent.click(screen.getByRole('button', { name: translations.vi.moderation.backHome }));
    expect(onBack).toHaveBeenCalled();
  });
});

describe('Settings: support code', () => {
  it('creates a 6-character code that expires in 24 hours, then cancels it', async () => {
    const toasts: string[] = [];
    render(<SupportCodeCard lang="vi" userUid="uid_lan" isLocalMode={false} onToast={(m) => toasts.push(m)} />);
    fireEvent.click(await screen.findByRole('button', { name: tc.get }));

    const value = await screen.findByTestId('support-code-value');
    expect(value.textContent).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    const written = store.writes[0] as { code: string; uid: string; created_at: unknown; expires_at: { toMillis(): number } };
    expect(written.code).toBe(value.textContent);
    expect(written.uid).toBe('uid_lan');
    expect(written.created_at).toBe('SERVER_TIME');
    expect(Math.abs(written.expires_at.toMillis() - Date.now() - 24 * 3_600_000)).toBeLessThan(5_000);

    fireEvent.click(screen.getByRole('button', { name: tc.copy }));
    await waitFor(() => expect(toasts).toContain(tc.copied));

    fireEvent.click(screen.getByRole('button', { name: tc.cancel }));
    await screen.findByRole('button', { name: tc.get });
    expect(store.deletes).toBe(1);
  });

  it('shows the code that is still valid when the page opens', async () => {
    store.codeDoc = { code: 'K7Q2MX', expires_at: Timestamp.fromMillis(Date.now() + 3_600_000) };
    render(<SupportCodeCard lang="vi" userUid="uid_lan" isLocalMode={false} />);
    expect((await screen.findByTestId('support-code-value')).textContent).toBe('K7Q2MX');
  });

  it('asks people to sign in first in local mode', () => {
    render(<SupportCodeCard lang="vi" userUid="" isLocalMode />);
    expect(screen.getByText(tc.signInFirst)).toBeTruthy();
  });
});
