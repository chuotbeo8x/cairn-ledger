import type { Lang } from '../../types/ledger.ts';

function hhmm(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** "vừa xong", "hôm nay 08:10", "hôm qua 21:05", or "03/12 21:05" in the user's own time. */
export function formatBackupTime(time: number, now: number, lang: Lang): string {
  const vi = lang === 'vi';
  if (now - time < 60_000) return vi ? 'vừa xong' : 'just now';
  const d = new Date(time);
  const today = new Date(now);
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (sameDay(d, today)) return `${vi ? 'hôm nay' : 'today'} ${hhmm(d)}`;
  if (sameDay(d, yesterday)) return `${vi ? 'hôm qua' : 'yesterday'} ${hhmm(d)}`;
  const dayMonth = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  const year = d.getFullYear() === today.getFullYear() ? '' : `/${d.getFullYear()}`;
  return `${dayMonth}${year} ${hhmm(d)}`;
}

export function formatCount(value: number, lang: Lang): string {
  return value.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US');
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
