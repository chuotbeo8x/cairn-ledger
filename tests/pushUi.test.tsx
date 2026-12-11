// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminGatewayError } from '../src/services/systemAdmin/adminGateway.ts';
import { translations } from '../src/i18n/translations.ts';

const store = vi.hoisted(() => ({
  preview: { deviceCount: 3, sentToday: false },
  history: { items: [] as Array<Record<string, unknown>>, sentToday: false },
  sendError: null as Error | null,
  sends: [] as Array<Record<string, unknown>>,
  permission: 'prompt' as string,
  optIn: true,
  optInWrites: [] as boolean[],
  registerCalls: [] as Array<Record<string, unknown>>,
  snoozed: false,
  snoozeCalls: 0,
  toasts: [] as string[],
}));

vi.mock('../src/services/systemAdmin/pushAdmin.ts', () => ({
  previewPush: async () => store.preview,
  fetchPushHistory: async () => store.history,
  sendPush: async (payload: Record<string, unknown>) => {
    if (store.sendError) throw store.sendError;
    store.sends.push(payload);
    store.history = { items: [], sentToday: true };
    return { targetCount: 3, delivered: 2, failed: 1, removed: 1 };
  },
}));

vi.mock('../src/services/push/pushService.ts', () => ({
  getPushPermission: async () => store.permission,
  readGeneralOptIn: async () => store.optIn,
  setGeneralOptIn: async (_uid: string, enabled: boolean) => {
    store.optInWrites.push(enabled);
  },
  registerPushDevice: async (params: Record<string, unknown>) => {
    store.registerCalls.push(params);
    if (params.ask && store.permission === 'prompt') store.permission = 'granted';
    return store.permission;
  },
  isPushPromptSnoozed: () => store.snoozed,
  snoozePushPrompt: () => {
    store.snoozeCalls += 1;
  },
}));

vi.mock('../src/components/ToastHost.tsx', () => ({
  emitToast: (msg: string) => store.toasts.push(msg),
}));

import { PushSendPanel } from '../src/components/ghost/PushSendPanel.tsx';
import { PushSettingsCard } from '../src/components/settings/PushSettingsCard.tsx';
import { PushPermissionPrompt } from '../src/components/PushPermissionPrompt.tsx';

const vi_ = translations.vi;

beforeEach(() => {
  store.preview = { deviceCount: 3, sentToday: false };
  store.history = { items: [], sentToday: false };
  store.sendError = null;
  store.sends = [];
  store.permission = 'prompt';
  store.optIn = true;
  store.optInWrites = [];
  store.registerCalls = [];
  store.snoozed = false;
  store.snoozeCalls = 0;
  store.toasts = [];
});

afterEach(cleanup);

function fillVietnamese() {
  fireEvent.change(screen.getByLabelText(vi_.ghost.push.titleVi), { target: { value: 'Bảo trì tối nay' } });
  fireEvent.change(screen.getByLabelText(vi_.ghost.push.bodyVi), { target: { value: 'Tạm nghỉ từ 22 giờ.' } });
}

describe('PushSendPanel on /ghost', () => {
  it('previews both languages and the device count, then sends after confirming', async () => {
    const onBannerChanged = vi.fn();
    render(<PushSendPanel lang="vi" onBannerChanged={onBannerChanged} />);
    await screen.findByText(vi_.ghost.push.historyEmpty);
    const sendButton = screen.getByRole('button', { name: vi_.ghost.push.send });
    expect((sendButton as HTMLButtonElement).disabled).toBe(true);

    fillVietnamese();
    fireEvent.click(screen.getByLabelText(vi_.ghost.push.showBanner, { exact: false }));
    fireEvent.click(screen.getByRole('button', { name: vi_.ghost.push.preview }));

    const preview = await screen.findByTestId('push-preview');
    // Không nhập tiếng Anh: bản tiếng Anh dùng lại tiếng Việt.
    expect(within(preview).getAllByText('Bảo trì tối nay')).toHaveLength(2);
    expect(within(preview).getByText('3 thiết bị sẽ nhận', { exact: false })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: vi_.ghost.push.send }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Gửi tới khoảng 3 thiết bị? Sau khi gửi sẽ không thu hồi được.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: vi_.ghost.push.send }));

    await waitFor(() => expect(store.sends).toHaveLength(1));
    expect(store.sends[0]).toMatchObject({
      titleVi: 'Bảo trì tối nay',
      titleEn: 'Bảo trì tối nay',
      audience: 'all',
      showBanner: true,
    });
    await waitFor(() => expect(store.toasts).toHaveLength(1));
    expect(onBannerChanged).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(vi_.ghost.push.dailyLimit)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows a plain message when today’s send is used up', async () => {
    store.sendError = new AdminGatewayError('DAILY_LIMIT');
    render(<PushSendPanel lang="vi" />);
    fillVietnamese();
    fireEvent.click(screen.getByRole('button', { name: vi_.ghost.push.preview }));
    await screen.findByTestId('push-preview');
    fireEvent.click(screen.getByRole('button', { name: vi_.ghost.push.send }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: vi_.ghost.push.send }));
    expect((await screen.findByRole('alert')).textContent).toBe(vi_.ghost.push.dailyLimit);
  });

  it('refuses to preview without Vietnamese text and lists earlier sends', async () => {
    store.history = {
      items: [
        {
          id: 'p1',
          titleVi: 'Có bản mới',
          bodyVi: 'Cập nhật nhé',
          audience: 'android',
          showBanner: true,
          sentByEmail: 'ghost@example.com',
          sentAt: '2026-12-10T03:00:00.000Z',
          targetCount: 10,
          delivered: 9,
          failed: 1,
          status: 'sent',
        },
      ],
      sentToday: false,
    };
    render(<PushSendPanel lang="vi" />);
    expect(await screen.findByText('Có bản mới')).toBeTruthy();
    expect(screen.getByText(vi_.ghost.push.bannerTag)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: vi_.ghost.push.preview }));
    expect((await screen.findByRole('alert')).textContent).toBe(vi_.ghost.push.invalid);
  });
});

describe('push settings and first-time prompt', () => {
  it('lets a person turn notifications on, then turn general news off', async () => {
    render(<PushSettingsCard lang="vi" userUid="uid_lan" isLocalMode={false} />);
    fireEvent.click(await screen.findByRole('button', { name: vi_.push.enable }));
    const toggle = await screen.findByLabelText(vi_.push.generalLabel, { exact: false });
    expect(store.registerCalls[0]).toMatchObject({ uid: 'uid_lan', ask: true });
    fireEvent.click(toggle);
    await waitFor(() => expect(store.optInWrites).toEqual([false]));
  });

  it('explains when the device cannot get notifications, and hides in local mode', async () => {
    store.permission = 'unsupported';
    const { rerender } = render(<PushSettingsCard lang="vi" userUid="uid_lan" isLocalMode={false} />);
    expect(await screen.findByText(vi_.push.unsupported)).toBeTruthy();
    rerender(<PushSettingsCard lang="vi" userUid="uid_lan" isLocalMode />);
    expect(screen.queryByTestId('push-settings-card')).toBeNull();
  });

  it('asks once, and "Later" waits before asking again', async () => {
    render(<PushPermissionPrompt lang="vi" uid="uid_lan" enabled />);
    expect(await screen.findByText(vi_.push.promptTitle)).toBeTruthy();
    expect(store.registerCalls[0]).toMatchObject({ ask: false });
    fireEvent.click(screen.getAllByRole('button', { name: vi_.push.later })[1]);
    expect(store.snoozeCalls).toBe(1);
    expect(screen.queryByText(vi_.push.promptTitle)).toBeNull();
  });

  it('does not show the prompt when snoozed or already answered', async () => {
    store.snoozed = true;
    render(<PushPermissionPrompt lang="vi" uid="uid_lan" enabled />);
    await waitFor(() => expect(store.registerCalls).toHaveLength(1));
    expect(screen.queryByTestId('push-permission-prompt')).toBeNull();
  });
});
