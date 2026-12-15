// Gọi Firestore qua REST bằng mã truy cập của khoá dịch vụ (bỏ qua luật bảo mật, chỉ dùng trên máy chủ).
import type { FirebaseTarget } from './firebaseEnv.ts';

export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { timestampValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export type PlainValue = null | boolean | number | string | PlainValue[] | { [key: string]: PlainValue };

export function toFirestoreValue(value: PlainValue): FirestoreValue {
  if (value === null) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toFirestoreValue) } };
  return { mapValue: { fields: toFirestoreFields(value) } };
}

export function toFirestoreFields(data: Record<string, PlainValue>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [key, value] of Object.entries(data)) {
    fields[key] = toFirestoreValue(value);
  }
  return fields;
}

export function fromFirestoreValue(value: FirestoreValue | undefined): PlainValue {
  if (!value) return null;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('stringValue' in value) return value.stringValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(fromFirestoreValue);
  if ('mapValue' in value) return fromFirestoreFields(value.mapValue.fields);
  return null;
}

export function fromFirestoreFields(
  fields: Record<string, FirestoreValue> | undefined,
): Record<string, PlainValue> {
  const data: Record<string, PlainValue> = {};
  for (const [key, value] of Object.entries(fields ?? {})) {
    data[key] = fromFirestoreValue(value);
  }
  return data;
}

export interface FirestoreFilter {
  field: string;
  op:
    | 'EQUAL'
    | 'GREATER_THAN_OR_EQUAL'
    | 'LESS_THAN'
    | 'LESS_THAN_OR_EQUAL'
    | 'GREATER_THAN'
    | 'ARRAY_CONTAINS';
  value: PlainValue;
  /** Đặt `'timestamp'` khi lọc trường lưu kiểu Firestore Timestamp (ví dụ expires_at). */
  valueType?: 'timestamp';
}

export interface CollectionQuery {
  collectionId: string;
  /** true = đếm trong mọi quỹ (collection group). */
  allDescendants?: boolean;
  filters?: FirestoreFilter[];
  /** Tài liệu cha, ví dụ "workspaces/abc" cho workspaces/abc/members. Bỏ trống = gốc. */
  parentPath?: string;
  orderBy?: { field: string; direction: 'ASCENDING' | 'DESCENDING' };
}

export interface QueriedDocument {
  id: string;
  data: Record<string, PlainValue>;
}

export const MAX_COMMIT_WRITES = 450;

export class FirestoreRestClient {
  private readonly root: string;

  constructor(
    target: FirebaseTarget,
    private readonly accessToken: string,
    private readonly fetchImpl: typeof fetch,
  ) {
    this.root = `projects/${target.projectId}/databases/${target.databaseId}/documents`;
  }

  private url(suffix: string, parentPath?: string): string {
    const parent = parentPath ? `${this.root}/${parentPath}` : this.root;
    return `https://firestore.googleapis.com/v1/${parent}${suffix}`;
  }

  private async call(url: string, init: RequestInit): Promise<Response> {
    return this.fetchImpl(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
    });
  }

  documentName(path: string): string {
    return `${this.root}/${path}`;
  }

  async getDocument(path: string): Promise<Record<string, PlainValue> | null> {
    const resp = await this.call(this.url(`/${path}`), { method: 'GET' });
    if (resp.status === 404) return null;
    if (!resp.ok) throw new Error(`Firestore get failed (${resp.status})`);
    const json = (await resp.json()) as { fields?: Record<string, FirestoreValue> };
    return fromFirestoreFields(json.fields);
  }

  /** Ghi đè toàn bộ một tài liệu. */
  async setDocument(path: string, data: Record<string, PlainValue>): Promise<void> {
    await this.commit([{ update: { name: this.documentName(path), fields: toFirestoreFields(data) } }]);
  }

  /** Chỉ ghi các trường được nêu, giữ nguyên trường khác của tài liệu (tài liệu phải tồn tại sẵn). */
  async updateFields(path: string, data: Record<string, PlainValue>): Promise<void> {
    await this.commit([
      {
        update: { name: this.documentName(path), fields: toFirestoreFields(data) },
        updateMask: { fieldPaths: Object.keys(data) },
        currentDocument: { exists: true },
      },
    ]);
  }

  /** Tạo tài liệu mới. Trả false nếu tài liệu đã có (không ghi đè). */
  async createDocument(path: string, data: Record<string, PlainValue>): Promise<boolean> {
    const resp = await this.call(this.url(':commit'), {
      method: 'POST',
      body: JSON.stringify({
        writes: [
          {
            update: { name: this.documentName(path), fields: toFirestoreFields(data) },
            currentDocument: { exists: false },
          },
        ],
      }),
    });
    if (resp.status === 409) return false;
    if (resp.status === 400 && /FAILED_PRECONDITION|ALREADY_EXISTS/.test(await resp.text())) return false;
    if (!resp.ok) throw new Error(`Firestore create failed (${resp.status})`);
    return true;
  }

  async deleteDocuments(paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    await this.commit(paths.map((path) => ({ delete: this.documentName(path) })));
  }

  async commit(writes: unknown[]): Promise<void> {
    if (writes.length === 0) return;
    for (let i = 0; i < writes.length; i += MAX_COMMIT_WRITES) {
      const chunk = writes.slice(i, i + MAX_COMMIT_WRITES);
      const resp = await this.call(this.url(':commit'), {
        method: 'POST',
        body: JSON.stringify({ writes: chunk }),
      });
      if (!resp.ok) throw new Error(`Firestore commit failed (${resp.status})`);
    }
  }

  private structuredQuery(query: CollectionQuery): Record<string, unknown> {
    const from = [{ collectionId: query.collectionId, allDescendants: query.allDescendants === true }];
    const filters = (query.filters ?? []).map((f) => ({
      fieldFilter: {
        field: { fieldPath: f.field },
        op: f.op,
        value: f.valueType === 'timestamp' ? { timestampValue: String(f.value) } : toFirestoreValue(f.value),
      },
    }));
    const orderBy = query.orderBy
      ? { orderBy: [{ field: { fieldPath: query.orderBy.field }, direction: query.orderBy.direction }] }
      : {};
    if (filters.length === 0) return { from, ...orderBy };
    if (filters.length === 1) return { from, where: filters[0], ...orderBy };
    return { from, where: { compositeFilter: { op: 'AND', filters } }, ...orderBy };
  }

  /** Đếm và cộng bằng phép tổng hợp của Firestore (khoảng 1 lượt đọc cho mỗi 1000 bản ghi). */
  async aggregate(
    query: CollectionQuery,
    sumField?: string,
  ): Promise<{ count: number; sum: number }> {
    const aggregations: unknown[] = [{ alias: 'n', count: {} }];
    if (sumField) aggregations.push({ alias: 's', sum: { field: { fieldPath: sumField } } });
    const resp = await this.call(this.url(':runAggregationQuery', query.parentPath), {
      method: 'POST',
      body: JSON.stringify({
        structuredAggregationQuery: { structuredQuery: this.structuredQuery(query), aggregations },
      }),
    });
    if (!resp.ok) throw new Error(`Firestore aggregation failed (${resp.status})`);
    const rows = (await resp.json()) as Array<{
      result?: { aggregateFields?: Record<string, FirestoreValue> };
    }>;
    const fields = rows.find((row) => row.result)?.result?.aggregateFields ?? {};
    const count = Number(fromFirestoreValue(fields.n) ?? 0);
    const sum = sumField ? Number(fromFirestoreValue(fields.s) ?? 0) : 0;
    return { count: Number.isFinite(count) ? count : 0, sum: Number.isFinite(sum) ? sum : 0 };
  }

  /** Lấy tên các tài liệu (không lấy nội dung) khớp điều kiện. */
  async listDocumentIds(query: CollectionQuery, maxItems: number): Promise<string[]> {
    const docs = await this.runQuery(query, maxItems, ['__name__']);
    return docs.map((d) => d.id);
  }

  /** Lấy tài liệu khớp điều kiện; `fields` giới hạn những trường được trả về. */
  async queryDocuments(query: CollectionQuery, maxItems: number, fields?: string[]): Promise<QueriedDocument[]> {
    return this.runQuery(query, maxItems, fields);
  }

  private async runQuery(query: CollectionQuery, maxItems: number, fields?: string[]): Promise<QueriedDocument[]> {
    const select = fields ? { select: { fields: fields.map((fieldPath) => ({ fieldPath })) } } : {};
    const resp = await this.call(this.url(':runQuery', query.parentPath), {
      method: 'POST',
      body: JSON.stringify({
        structuredQuery: { ...this.structuredQuery(query), ...select, limit: maxItems },
      }),
    });
    if (!resp.ok) throw new Error(`Firestore query failed (${resp.status})`);
    const rows = (await resp.json()) as Array<{
      document?: { name?: string; fields?: Record<string, FirestoreValue> };
    }>;
    return rows
      .filter((row) => row.document?.name)
      .map((row) => {
        const name = row.document?.name ?? '';
        return { id: name.slice(name.lastIndexOf('/') + 1), data: fromFirestoreFields(row.document?.fields) };
      });
  }
}
