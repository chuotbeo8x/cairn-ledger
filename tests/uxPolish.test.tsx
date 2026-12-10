// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearLastCycleId,
  DEFAULT_USER_PREFERENCES,
  getSavedSessionWorkspaceHint,
  loadLastCycleId,
  saveLastCycleId,
  saveLastWorkspaceId,
  saveUserPreferences,
} from '../src/core/userPreferences.ts';
import { useEscapeKey } from '../src/hooks/useEscapeKey.ts';
import { useServiceWorkerUpdate } from '../src/hooks/usePWAInstall.ts';
import { MobileNavAndMenu } from '../src/components/MobileNavAndMenu.tsx';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

function NestedEscapeHarness({
  onCloseOuter,
  onCloseInner,
  innerOpen,
}: {
  onCloseOuter: () => void;
  onCloseInner: () => void;
  innerOpen: boolean;
}) {
  useEscapeKey(true, onCloseOuter);
  useEscapeKey(innerOpen, onCloseInner);
  return <div>harness</div>;
}

describe('useEscapeKey LIFO stack', () => {
  it('closes only the topmost active layer per Escape press and ignores IME composition', () => {
    const closeOuter = vi.fn();
    const closeInner = vi.fn();
    const { rerender } = render(
      <NestedEscapeHarness onCloseOuter={closeOuter} onCloseInner={closeInner} innerOpen={true} />,
    );

    // Ignore Escape while IME composition is active
    fireEvent.keyDown(window, { key: 'Escape', isComposing: true });
    expect(closeInner).not.toHaveBeenCalled();
    expect(closeOuter).not.toHaveBeenCalled();

    // First Escape closes only the inner modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closeInner).toHaveBeenCalledTimes(1);
    expect(closeOuter).not.toHaveBeenCalled();

    // Once inner closes, second Escape closes outer modal
    rerender(
      <NestedEscapeHarness onCloseOuter={closeOuter} onCloseInner={closeInner} innerOpen={false} />,
    );
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closeOuter).toHaveBeenCalledTimes(1);
  });
});

function SwUpdateHarness() {
  const { updateAvailable, dismissUpdate } = useServiceWorkerUpdate();
  return (
    <div>
      <span>{updateAvailable ? 'update-ready' : 'up-to-date'}</span>
      {updateAvailable && (
        <button type="button" onClick={dismissUpdate}>
          dismiss
        </button>
      )}
    </div>
  );
}

describe('useServiceWorkerUpdate', () => {
  it('ignores initial SW controller takeover and shows banner on subsequent controllerchange updates', () => {
    const listeners: Record<string, Array<() => void>> = {};
    const swMock = {
      controller: null as ServiceWorker | null,
      addEventListener(type: string, cb: () => void) {
        listeners[type] = listeners[type] || [];
        listeners[type].push(cb);
      },
      removeEventListener(type: string, cb: () => void) {
        listeners[type] = (listeners[type] || []).filter((fn) => fn !== cb);
      },
      getRegistration: async () => undefined,
    };

    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: swMock as unknown as ServiceWorkerContainer,
    });

    render(<SwUpdateHarness />);
    expect(screen.getByText('up-to-date')).toBeTruthy();

    // First controllerclaim on fresh visit should not nag with "new version"
    act(() => {
      swMock.controller = {} as ServiceWorker;
      (listeners.controllerchange || []).forEach((fn) => fn());
    });
    expect(screen.getByText('up-to-date')).toBeTruthy();

    // Subsequent controllerchange indicates a newly deployed SW replaced an active controller
    act(() => {
      (listeners.controllerchange || []).forEach((fn) => fn());
    });
    expect(screen.getByText('update-ready')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'dismiss' }));
    expect(screen.getByText('up-to-date')).toBeTruthy();
  });
});

describe('getSavedSessionWorkspaceHint', () => {
  it('detects returning users and whether they last viewed a workspace or directory', () => {
    expect(getSavedSessionWorkspaceHint()).toEqual({
      hasSavedSession: false,
      hasWorkspace: false,
    });

    saveLastWorkspaceId('user_1', 'ws_abc');
    expect(getSavedSessionWorkspaceHint()).toEqual({
      hasSavedSession: true,
      hasWorkspace: true,
    });

    saveUserPreferences({ ...DEFAULT_USER_PREFERENCES, rememberLastWorkspace: false });
    expect(getSavedSessionWorkspaceHint()).toEqual({
      hasSavedSession: true,
      hasWorkspace: false,
    });

    saveUserPreferences({ ...DEFAULT_USER_PREFERENCES, rememberLastWorkspace: true });
    saveLastWorkspaceId('user_1', '');
    expect(getSavedSessionWorkspaceHint()).toEqual({
      hasSavedSession: true,
      hasWorkspace: false,
    });
  });
});

describe('lastCycleId persistence', () => {
  it('saves, loads, and clears the last active cycle id per workspace', () => {
    expect(loadLastCycleId('ws_1')).toBeNull();
    saveLastCycleId('ws_1', 'cyc_nov');
    saveLastCycleId('ws_2', 'cyc_dec');
    expect(loadLastCycleId('ws_1')).toBe('cyc_nov');
    expect(loadLastCycleId('ws_2')).toBe('cyc_dec');

    clearLastCycleId('ws_1');
    expect(loadLastCycleId('ws_1')).toBeNull();
    expect(loadLastCycleId('ws_2')).toBe('cyc_dec');
  });
});

describe('MobileNavAndMenu directory menu', () => {
  it('omits duplicate All Funds and New Fund entries and opens Profile & System Settings', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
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

    const onSetMenuOpen = vi.fn();
    const onOpenSettings = vi.fn();

    const baseProps = {
      activeWorkspace: undefined,
      cycles: [],
      activeCycle: undefined,
      activeTab: 'overview' as const,
      navItems: [],
      menuOpen: true,
      lang: 'vi' as const,
      privacyMode: false,
      advancedMode: false,
      simulatedOffline: false,
      userDisplayName: 'Minh Anh',
      userEmail: 'minhanh@example.com',
      onSetMenuOpen,
      onNavigateTab: vi.fn(),
      onPreloadTab: vi.fn(),
      onSelectCycle: vi.fn(),
      onViewAllWorkspaces: vi.fn(),
      onOpenCreateWorkspace: vi.fn(),
      onOpenImportDb: vi.fn(),
      onOpenShareSheet: vi.fn(),
      onOpenSettings,
      onTogglePrivacyMode: vi.fn(),
      onToggleLang: vi.fn(),
      onExitSimulatedOffline: vi.fn(),
      onSignOut: vi.fn(),
    };

    const { rerender } = render(<MobileNavAndMenu {...baseProps} />);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByText('Tất cả các Quỹ')).toBeNull();
    expect(within(dialog).queryByText('Tạo quỹ mới')).toBeNull();
    expect(within(dialog).getByText('Hồ sơ & Cài đặt hệ thống')).toBeTruthy();
    expect(within(dialog).getByText('Khôi phục quỹ từ bản sao lưu')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: /Hồ sơ & Cài đặt hệ thống/i }));
    expect(onOpenSettings).toHaveBeenCalledWith('personal_profile');
    expect(onSetMenuOpen).toHaveBeenCalledWith(false);

    rerender(<MobileNavAndMenu {...baseProps} activeTab="settings" />);
    const updatedDialog = screen.getByRole('dialog');
    expect(within(updatedDialog).queryByText('Tất cả các Quỹ')).toBeNull();
    expect(within(updatedDialog).getByText('Hồ sơ & Cài đặt hệ thống')).toBeTruthy();
  });
});

