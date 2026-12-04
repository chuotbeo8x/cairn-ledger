// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSavedSessionWorkspaceHint, saveLastWorkspaceId, saveUserPreferences, DEFAULT_USER_PREFERENCES } from '../src/core/userPreferences.ts';
import { useEscapeKey } from '../src/hooks/useEscapeKey.ts';
import { useServiceWorkerUpdate } from '../src/hooks/usePWAInstall.ts';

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
