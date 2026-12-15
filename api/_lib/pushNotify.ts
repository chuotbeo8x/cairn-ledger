// Gửi thông báo chung tới điện thoại và trình duyệt qua Firebase Cloud Messaging (tính năng F).
// Chỉ quản trị viên, tối đa một lần mỗi ngày, mỗi lần gửi có một bản ghi và một dòng Nhật ký quản trị.
import {
  isPushAudience,
  normalizePushDraft,
  pushBannerText,
  pushDayKey,
  pushTextFor,
  PUSH_DAILY_COLLECTION,
  PUSH_DEVICES_COLLECTION,
  PUSH_SENDS_COLLECTION,
  type PushAudience,
  type PushDraft,
} from '../../src/core/pushMessages.ts';
import { adminError, appendAdminLog, type AdminAction, type AdminActionContext } from './adminGate.ts';
import type { FirestoreFilter, PlainValue } from './firestoreRest.ts';
import { SYSTEM_CONFIG_PATH } from './moderation.ts';

/** Số thiết bị tối đa mỗi lần gửi. Đủ cho số người dùng hiện tại; tăng khi cần. */
export const MAX_PUSH_DEVICES = 2000;
const SEND_CONCURRENCY = 10;
const HISTORY_LIMIT = 20;
const APP_LINK = '/';

interface PushDevice {
  id: string;
  token: string;
  lang: string;
  platform: string;
}

function deviceFilters(audience: PushAudience): FirestoreFilter[] {
  const filters: FirestoreFilter[] = [{ field: 'general_opt_in', op: 'EQUAL', value: true }];
  if (audience !== 'all') filters.push({ field: 'platform', op: 'EQUAL', value: audience });
  return filters;
}

async function loadDevices(ctx: AdminActionContext, audience: PushAudience): Promise<PushDevice[]> {
  const rows = await ctx.firestore.queryDocuments(
    { collectionId: PUSH_DEVICES_COLLECTION, filters: deviceFilters(audience) },
    MAX_PUSH_DEVICES,
    ['token', 'lang', 'platform'],
  );
  const seen = new Set<string>();
  const devices: PushDevice[] = [];
  for (const { id, data } of rows) {
    const token = typeof data.token === 'string' ? data.token : '';
    // Hai người dùng chung một máy có hai bản ghi cùng mã thiết bị: chỉ gửi một lần.
    if (!token || seen.has(token)) continue;
    seen.add(token);
    devices.push({ id, token, lang: String(data.lang ?? 'vi'), platform: String(data.platform ?? 'web') });
  }
  return devices;
}

function fcmMessage(device: PushDevice, draft: PushDraft): Record<string, unknown> {
  const { title, body } = pushTextFor(draft, device.lang);
  if (device.platform === 'android') {
    return {
      token: device.token,
      notification: { title, body },
      android: { priority: 'HIGH', ttl: '86400s' },
    };
  }
  // Trên web, service worker của app tự hiện thông báo từ phần data (public/push-sw.js).
  return {
    token: device.token,
    data: { title, body, link: APP_LINK },
    webpush: { headers: { Urgency: 'high', TTL: '86400' } },
  };
}

type SendOutcome = 'delivered' | 'gone' | 'failed';

/** Thiết bị đã gỡ app hoặc mã hết hạn: bỏ khỏi danh sách. Lỗi khác (mạng, nội dung) thì giữ lại. */
async function readFailure(resp: Response): Promise<SendOutcome> {
  if (resp.status === 404) return 'gone';
  try {
    const json = (await resp.json()) as {
      error?: { message?: string; details?: Array<{ errorCode?: string }> };
    };
    const codes = (json.error?.details ?? []).map((d) => d.errorCode);
    if (codes.includes('UNREGISTERED')) return 'gone';
    if (resp.status === 400 && /registration token/i.test(json.error?.message ?? '')) return 'gone';
  } catch {
    // Phản hồi không phải JSON: tính là lỗi tạm, giữ thiết bị.
  }
  return 'failed';
}

async function sendOne(ctx: AdminActionContext, device: PushDevice, draft: PushDraft): Promise<SendOutcome> {
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(ctx.target.projectId)}/messages:send`;
  try {
    const resp = await ctx.fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctx.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: fcmMessage(device, draft) }),
    });
    return resp.ok ? 'delivered' : await readFailure(resp);
  } catch {
    return 'failed';
  }
}

async function sendAll(
  ctx: AdminActionContext,
  devices: PushDevice[],
  draft: PushDraft,
): Promise<{ delivered: number; failed: number; goneIds: string[] }> {
  let delivered = 0;
  let failed = 0;
  const goneIds: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < devices.length) {
      const device = devices[next++];
      const outcome = await sendOne(ctx, device, draft);
      if (outcome === 'delivered') delivered += 1;
      else {
        failed += 1;
        if (outcome === 'gone') goneIds.push(device.id);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(SEND_CONCURRENCY, devices.length) }, worker));
  return { delivered, failed, goneIds };
}

async function showOnBanner(ctx: AdminActionContext, draft: PushDraft): Promise<void> {
  const fields: Record<string, PlainValue> = {
    banner_enabled: true,
    banner_text_vi: pushBannerText(draft.titleVi, draft.bodyVi),
    banner_text_en: pushBannerText(draft.titleEn, draft.bodyEn),
    banner_tone: 'info',
  };
  if (await ctx.firestore.getDocument(SYSTEM_CONFIG_PATH)) {
    await ctx.firestore.updateFields(SYSTEM_CONFIG_PATH, fields);
    return;
  }
  await ctx.firestore.setDocument(SYSTEM_CONFIG_PATH, fields);
}

function readRequest(body: Record<string, unknown>) {
  const draft = normalizePushDraft(body);
  const audience = body.audience;
  if (!draft || !isPushAudience(audience)) return null;
  return { draft, audience, showBanner: body.showBanner === true };
}

async function sentToday(ctx: AdminActionContext): Promise<boolean> {
  return (await ctx.firestore.getDocument(`${PUSH_DAILY_COLLECTION}/${pushDayKey(ctx.nowMs)}`)) !== null;
}

export const previewPush: AdminAction = async (ctx) => {
  const audience = ctx.body.audience;
  if (!isPushAudience(audience)) return adminError(400, 'INVALID_MESSAGE');
  const [counted, alreadySent] = await Promise.all([
    ctx.firestore.aggregate({ collectionId: PUSH_DEVICES_COLLECTION, filters: deviceFilters(audience) }),
    sentToday(ctx),
  ]);
  return { status: 200, body: { ok: true, deviceCount: counted.count, sentToday: alreadySent } };
};

export const sendPush: AdminAction = async (ctx) => {
  const request = readRequest(ctx.body);
  if (!request) return adminError(400, 'INVALID_MESSAGE');
  const { draft, audience, showBanner } = request;

  const devices = await loadDevices(ctx, audience);
  if (devices.length === 0 && !showBanner) return adminError(400, 'NO_RECIPIENTS');

  // Giữ chỗ trong ngày trước khi gửi, để hai lần bấm cùng lúc không gửi hai lần.
  const dayPath = `${PUSH_DAILY_COLLECTION}/${pushDayKey(ctx.nowMs)}`;
  const nowIso = new Date(ctx.nowMs).toISOString();
  const claimed = await ctx.firestore.createDocument(dayPath, { sent_by_uid: ctx.caller.uid, sent_at: nowIso });
  if (!claimed) return adminError(429, 'DAILY_LIMIT');

  let result: { delivered: number; failed: number; goneIds: string[] };
  try {
    result = await sendAll(ctx, devices, draft);
  } catch (error) {
    await ctx.firestore.deleteDocuments([dayPath]);
    throw error;
  }
  try {
    await ctx.firestore.deleteDocuments(result.goneIds.map((id) => `${PUSH_DEVICES_COLLECTION}/${id}`));
  } catch {
    // Cleanup thiết bị hết hạn là best-effort; không để lỗi xoá ngăn ghi nhận lịch sử và audit log.
  }

  // Không tới được thiết bị nào và không hiện trên dải thông báo: coi là gửi lỗi, không tính vào giới hạn.
  const totalFailure = devices.length > 0 && result.delivered === 0 && !showBanner;
  if (totalFailure) await ctx.firestore.deleteDocuments([dayPath]);
  else if (showBanner) await showOnBanner(ctx, draft);

  const id = `push_${ctx.nowMs.toString(36)}_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  await ctx.firestore.setDocument(`${PUSH_SENDS_COLLECTION}/${id}`, {
    title_vi: draft.titleVi,
    body_vi: draft.bodyVi,
    title_en: draft.titleEn,
    body_en: draft.bodyEn,
    audience,
    show_banner: showBanner,
    sent_by_uid: ctx.caller.uid,
    sent_by_email: ctx.caller.email ?? '',
    sent_at: nowIso,
    target_count: devices.length,
    delivered_count: result.delivered,
    failed_count: result.failed,
    removed_count: result.goneIds.length,
    status: totalFailure ? 'failed' : 'sent',
  });
  await appendAdminLog(ctx, {
    action: 'SEND_PUSH',
    targetType: 'push',
    targetId: id,
    summary: `${draft.titleVi}. Tới ${result.delivered}/${devices.length} thiết bị${showBanner ? ', có hiện trên dải thông báo' : ''}${totalFailure ? '. Gửi lỗi' : ''}.`,
  });

  if (totalFailure) return adminError(502, 'SEND_FAILED');
  return {
    status: 200,
    body: {
      ok: true,
      targetCount: devices.length,
      delivered: result.delivered,
      failed: result.failed,
      removed: result.goneIds.length,
    },
  };
};

export const listPushHistory: AdminAction = async (ctx) => {
  const rows = await ctx.firestore.queryDocuments(
    { collectionId: PUSH_SENDS_COLLECTION, orderBy: { field: 'sent_at', direction: 'DESCENDING' } },
    HISTORY_LIMIT,
  );
  const items = rows.map(({ id, data }) => ({
    id,
    titleVi: data.title_vi,
    bodyVi: data.body_vi,
    titleEn: data.title_en,
    bodyEn: data.body_en,
    audience: data.audience,
    showBanner: data.show_banner === true,
    sentByEmail: data.sent_by_email,
    sentAt: data.sent_at,
    targetCount: data.target_count,
    delivered: data.delivered_count,
    failed: data.failed_count,
    status: data.status,
  }));
  return { status: 200, body: { ok: true, items, sentToday: await sentToday(ctx) } };
};
