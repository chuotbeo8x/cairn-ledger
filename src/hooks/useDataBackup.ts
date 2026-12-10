import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  getDataBackupState,
  initDataBackup,
  setDataBackupSource,
  subscribeDataBackup,
  type DataBackupState,
} from '../services/dataBackup/dataBackupService.ts';
import type { SystemFullJsonParams } from '../core/exportEngine.ts';
import type { Lang, Workspace } from '../types/ledger.ts';

export function useDataBackupState(): DataBackupState {
  return useSyncExternalStore(subscribeDataBackup, getDataBackupState, getDataBackupState);
}

/** Current time for relative labels ("hôm qua 21:05"), refreshed whenever `key` changes. */
export function useBackupClock(key: unknown): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
  }, [key]);
  return now;
}

interface DataBackupSyncParams {
  uid: string;
  email: string;
  displayName: string;
  lang: Lang;
  workspaces: Workspace[];
  /** false while the workspace list is still loading, so a half-loaded list is never backed up. */
  ready: boolean;
}

/** Mount once in the signed-in shell: checks on open whether a Drive data backup is due. */
export function useDataBackupSync(params: DataBackupSyncParams): void {
  const latest = useRef(params);
  useEffect(() => {
    latest.current = params;
  });

  useEffect(() => {
    if (!params.uid) return;
    initDataBackup(params.uid);
  }, [params.uid]);

  useEffect(() => {
    if (!params.uid || !params.ready) {
      setDataBackupSource(null);
      return;
    }
    setDataBackupSource(async (): Promise<SystemFullJsonParams | null> => {
      const current = latest.current;
      if (!current.ready) return null;
      const { fetchAllWorkspacesFullSnapshot } = await import(
        '../services/ledger/offlineAndSharingService.ts'
      );
      const items = await fetchAllWorkspacesFullSnapshot(current.workspaces);
      return {
        account: {
          uid: current.uid,
          email: current.email,
          display_name: current.displayName || current.email,
          preferred_lang: current.lang,
        },
        items,
      };
    });
    return () => setDataBackupSource(null);
  }, [params.uid, params.ready]);
}
