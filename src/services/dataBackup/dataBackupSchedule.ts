/**
 * Pure rules for the Drive data backup: when a backup is due, how backup files are
 * named, and which old backups to delete. No I/O here so it is easy to test.
 */

export type DataBackupFrequency = 'daily' | 'weekly';

export const DAILY_BACKUPS_KEPT = 7;
export const MONTHLY_BACKUPS_KEPT = 12;
export const DATA_BACKUP_FOLDER_PATH = ['FundHub', 'Sao lưu dữ liệu'];

const DAY_MS = 24 * 60 * 60 * 1000;
const FREQUENCY_MS: Record<DataBackupFrequency, number> = {
  daily: DAY_MS,
  weekly: 7 * DAY_MS,
};

/** Local calendar date (the user's own day, not UTC) as YYYY-MM-DD. */
export function localDateKey(time: number): string {
  const d = new Date(time);
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

export function buildDataBackupFileName(dateKey: string): string {
  return `FundHub-sao-luu-${dateKey}.json`;
}

/**
 * A backup is due when nothing confirmed the Drive copy is current within the period.
 * `lastCheckedAt` is the last time the device either uploaded a backup or saw that
 * nothing changed since the last upload.
 */
export function isBackupDue(lastCheckedAt: number, frequency: DataBackupFrequency, now: number): boolean {
  if (!lastCheckedAt) return true;
  return now - lastCheckedAt >= FREQUENCY_MS[frequency];
}

/** Whole days since the last successful upload, for the reminder text. 0 when never or today. */
export function daysSince(time: number, now: number): number {
  if (!time) return 0;
  return Math.max(0, Math.floor((now - time) / DAY_MS));
}

export interface BackupFileDate {
  id: string;
  /** YYYY-MM-DD the backup belongs to. */
  date: string;
}

function monthKey(dateKey: string): string {
  return dateKey.slice(0, 7);
}

function recentMonthKeys(now: number, count: number): Set<string> {
  const keys = new Set<string>();
  const d = new Date(now);
  for (let i = 0; i < count; i += 1) {
    const m = new Date(d.getFullYear(), d.getMonth() - i, 1);
    keys.add(`${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
}

/**
 * Keep the newest DAILY_BACKUPS_KEPT backups, plus the newest backup of each of the
 * last MONTHLY_BACKUPS_KEPT calendar months. Everything else is returned for deletion.
 * Several files with the same date (two devices racing) keep only the newest one listed first.
 */
export function pickBackupsToDelete(files: BackupFileDate[], now: number): string[] {
  const sorted = [...files].sort((a, b) => b.date.localeCompare(a.date));
  const keep = new Set<string>();
  const seenDates = new Set<string>();
  const seenMonths = new Set<string>();
  const months = recentMonthKeys(now, MONTHLY_BACKUPS_KEPT);
  let dailyKept = 0;

  for (const file of sorted) {
    if (seenDates.has(file.date)) continue;
    seenDates.add(file.date);
    let kept = false;
    if (dailyKept < DAILY_BACKUPS_KEPT) {
      dailyKept += 1;
      kept = true;
    }
    const month = monthKey(file.date);
    if (months.has(month) && !seenMonths.has(month)) {
      seenMonths.add(month);
      kept = true;
    }
    if (kept) keep.add(file.id);
  }

  return files.filter((f) => !keep.has(f.id)).map((f) => f.id);
}

/** Fingerprint of the backup content, ignoring the export time so unchanged data gives the same value. */
export async function fingerprintBackup(payload: { exported_at: string }): Promise<string> {
  const stable = JSON.stringify({ ...payload, exported_at: '' });
  const bytes = new TextEncoder().encode(stable);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
