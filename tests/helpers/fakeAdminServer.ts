import {
  fromFirestoreFields,
  fromFirestoreValue,
  toFirestoreFields,
  type FirestoreValue,
  type PlainValue,
} from '../../api/_lib/firestoreRest.ts';

// Máy chủ giả cho cổng quản trị: Firestore REST + Identity Toolkit trong bộ nhớ.

export type Docs = Map<string, Record<string, PlainValue>>;

export interface AuthAccount {
  localId: string;
  email: string;
  displayName?: string;
  createdAt: string;
  lastLoginAt: string;
  disabled?: boolean;
  validSince?: string;
  customAttributes?: string;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Lọc tài liệu trong bộ nhớ giống truy vấn Firestore (đủ cho các truy vấn của cổng quản trị). */
export function runFakeQuery(docs: Docs, parent: string, query: any): Array<[string, Record<string, PlainValue>]> {
  const collectionId = query.from[0].collectionId as string;
  const prefix = parent ? `${parent}/${collectionId}/` : `${collectionId}/`;
  const raw = query.where;
  const filters: any[] = raw ? (raw.compositeFilter ? raw.compositeFilter.filters : [raw]) : [];
  let rows = [...docs.entries()].filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'));
  for (const f of filters) {
    const { field, op, value } = f.fieldFilter;
    const expected = fromFirestoreValue(value as FirestoreValue);
    rows = rows.filter(([, data]) => {
      const actual = data[field.fieldPath];
      if (op === 'EQUAL') return actual === expected;
      if (op === 'ARRAY_CONTAINS') return Array.isArray(actual) && actual.includes(expected);
      if (actual === undefined || actual === null || expected === undefined || expected === null) {
        return false;
      }
      const isIso = (v: unknown): v is string =>
        typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) && Number.isFinite(Date.parse(v));
      const cmp =
        typeof actual === 'number' && typeof expected === 'number'
          ? actual - expected
          : isIso(actual) && isIso(expected)
            ? Date.parse(actual) - Date.parse(expected)
            : String(actual).localeCompare(String(expected));
      if (op === 'LESS_THAN') return cmp < 0;
      if (op === 'LESS_THAN_OR_EQUAL') return cmp <= 0;
      if (op === 'GREATER_THAN') return cmp > 0;
      if (op === 'GREATER_THAN_OR_EQUAL') return cmp >= 0;
      throw new Error(`unsupported op ${op}`);
    });
  }
  const order = query.orderBy?.[0];
  if (order) {
    const key = order.field.fieldPath as string;
    rows.sort(([, a], [, b]) => String(a[key]).localeCompare(String(b[key])));
    if (order.direction === 'DESCENDING') rows.reverse();
  }
  return typeof query.limit === 'number' ? rows.slice(0, query.limit) : rows;
}

interface FakeWrite {
  update?: { name: string; fields: any };
  updateMask?: { fieldPaths: string[] };
  currentDocument?: { exists?: boolean };
  delete?: string;
}

class AlreadyExistsError extends Error {}

/** Tin gửi tới Firebase Cloud Messaging; `fcmReply` quyết định phản hồi cho từng mã thiết bị. */
export interface FcmCall {
  message: Record<string, any>;
}

export function makeFakeServer(projectId: string, jwk: JsonWebKey, accounts: AuthAccount[]) {
  const docsPrefix = `projects/${projectId}/databases/fundhubdb/documents/`;
  const docs: Docs = new Map();
  const fcmCalls: FcmCall[] = [];
  const lookupCalls: Array<{ localId?: string[]; email?: string[] }> = [];
  let fcmReply: (token: string) => Response = () => jsonResponse({ name: 'projects/x/messages/1' });
  const applyWrite = (write: FakeWrite) => {
    if (write.delete) {
      docs.delete(write.delete.replace(docsPrefix, ''));
      return;
    }
    if (!write.update) return;
    const path = write.update.name.replace(docsPrefix, '');
    const fields = fromFirestoreFields(write.update.fields);
    const existing = docs.get(path);
    if (write.currentDocument?.exists && !existing) throw new Error(`missing ${path}`);
    if (write.currentDocument?.exists === false && existing) throw new AlreadyExistsError(path);
    docs.set(path, write.updateMask ? { ...existing, ...fields } : fields);
  };
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.includes('/jwk/securetoken')) return jsonResponse({ keys: [jwk] });
    if (url === 'https://oauth2.googleapis.com/token') return jsonResponse({ access_token: 'tok', expires_in: 3600 });
    if (url.startsWith('https://fcm.googleapis.com/') && url.endsWith('/messages:send')) {
      const body = JSON.parse(String(init?.body)) as FcmCall;
      fcmCalls.push(body);
      return fcmReply(String(body.message.token));
    }
    if (url.endsWith('accounts:lookup')) {
      const body = JSON.parse(String(init?.body)) as { localId?: string[]; email?: string[] };
      lookupCalls.push(body);
      const found = accounts.filter(
        (a) => body.localId?.includes(a.localId) || body.email?.includes(a.email.toLowerCase()),
      );
      return jsonResponse(found.length ? { users: found } : {});
    }
    if (url.endsWith('accounts:update')) {
      const body = JSON.parse(String(init?.body));
      const account = accounts.find((a) => a.localId === body.localId);
      if (!account) return jsonResponse({ error: 'USER_NOT_FOUND' }, 400);
      account.disabled = body.disableUser === true;
      if (typeof body.validSince === 'string') account.validSince = body.validSince;
      return jsonResponse({ localId: account.localId });
    }
    const [, afterDocs = ''] = url.split('/documents');
    const parent = afterDocs.replace(/^\//, '').replace(/:(runQuery|runAggregationQuery|commit)$/, '');
    if (url.endsWith(':runQuery')) {
      const body = JSON.parse(String(init?.body));
      const rows = runFakeQuery(docs, parent, body.structuredQuery);
      return jsonResponse(
        rows.map(([path, data]) => ({ document: { name: `${docsPrefix}${path}`, fields: toFirestoreFields(data) } })),
      );
    }
    if (url.endsWith(':runAggregationQuery')) {
      const body = JSON.parse(String(init?.body));
      const rows = runFakeQuery(docs, parent, body.structuredAggregationQuery.structuredQuery);
      return jsonResponse([{ result: { aggregateFields: { n: { integerValue: String(rows.length) } } } }]);
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(String(init?.body)) as { writes: FakeWrite[] };
      try {
        body.writes.forEach(applyWrite);
      } catch (err) {
        if (err instanceof AlreadyExistsError) return jsonResponse({ error: { status: 'ALREADY_EXISTS' } }, 409);
        return jsonResponse({ error: String(err) }, 404);
      }
      return jsonResponse({});
    }
    if (method === 'GET' && parent) {
      const data = docs.get(parent);
      return data ? jsonResponse({ fields: toFirestoreFields(data) }) : jsonResponse({}, 404);
    }
    return jsonResponse({ error: `unexpected ${url}` }, 500);
  };
  return {
    docs,
    fetchImpl,
    fcmCalls,
    lookupCalls,
    setFcmReply(reply: (token: string) => Response) {
      fcmReply = reply;
    },
  };
}
