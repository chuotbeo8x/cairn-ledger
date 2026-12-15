import type { SystemErrorLogRecord } from '../services/systemAdminService.ts';
import { triggerBlobDownload } from './platformBridge.ts';

export interface AdminCsvColumn<T> {
  header: string;
  value: (row: T) => unknown;
}

export interface ErrorLogGroup {
  fingerprint: string;
  source: SystemErrorLogRecord['source'];
  code: string;
  message: string;
  route: string;
  count: number;
  uniqueUids: string[];
  latestAt: string;
  ids: string[];
  sample: SystemErrorLogRecord;
}

export function formatAdminIsoShort(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mo}/${d.getFullYear()} ${hh}:${mm}`;
}

export function escapeAdminCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  const neutralized =
    /^[\t\r\n=+\-@]/.test(str) || /^\s+[=+\-@]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function buildAdminCsv<T>(columns: Array<AdminCsvColumn<T>>, rows: T[]): string {
  const headerLine = columns.map((col) => escapeAdminCsvCell(col.header)).join(',');
  const bodyLines = rows.map((row) =>
    columns.map((col) => escapeAdminCsvCell(col.value(row))).join(','),
  );
  return `\uFEFF${[headerLine, ...bodyLines].join('\n')}`;
}

export function downloadAdminCsv<T>(
  filename: string,
  columns: Array<AdminCsvColumn<T>>,
  rows: T[],
): void {
  const csv = buildAdminCsv(columns, rows);
  triggerBlobDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename);
}

export function downloadAdminJson(filename: string, data: unknown): void {
  const json = JSON.stringify(data, null, 2);
  triggerBlobDownload(new Blob([json], { type: 'application/json;charset=utf-8' }), filename);
}

export function groupSystemErrorLogs(logs: SystemErrorLogRecord[]): ErrorLogGroup[] {
  const groups = new Map<string, ErrorLogGroup>();
  for (const log of logs) {
    const code = log.code || '';
    const route = log.route || '';
    const msgKey = (log.message || '').trim().slice(0, 120);
    const fingerprint = `${log.source}|${code}|${msgKey}|${route}`;
    const existing = groups.get(fingerprint);
    if (!existing) {
      groups.set(fingerprint, {
        fingerprint,
        source: log.source,
        code,
        message: log.message,
        route,
        count: 1,
        uniqueUids: log.uid ? [log.uid] : [],
        latestAt: log.created_at || '',
        ids: log.id ? [log.id] : [],
        sample: log,
      });
      continue;
    }
    existing.count += 1;
    if (log.id && !existing.ids.includes(log.id)) {
      existing.ids.push(log.id);
    }
    if (log.uid && !existing.uniqueUids.includes(log.uid)) {
      existing.uniqueUids.push(log.uid);
    }
    if ((log.created_at || '') > existing.latestAt) {
      existing.latestAt = log.created_at || '';
      existing.sample = log;
    }
  }
  return Array.from(groups.values()).sort((a, b) => b.latestAt.localeCompare(a.latestAt));
}
