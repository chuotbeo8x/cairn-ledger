import { beforeEach, describe, expect, it } from 'vitest';
import { handleAdminCore } from '../api/admin.ts';
import { resetIdTokenCacheForTests } from '../api/_lib/firebaseIdToken.ts';
import { resetGoogleAuthCacheForTests } from '../api/_lib/googleAuth.ts';
import {
  normalizePushDraft,
  pushBannerText,
  pushDayKey,
  pushDeviceId,
  pushTextFor,
  PUSH_BODY_MAX,
  PUSH_TITLE_MAX,
} from '../src/core/pushMessages.ts';
import { makeServiceAccountJson, makeSignedFirebaseToken } from './helpers/firebaseTestTokens.ts';
import { jsonResponse, makeFakeServer, type Docs } from './helpers/fakeAdminServer.ts';

const PROJECT_ID = 'fundhubcc';
// 2026-12-11 10:00 giờ Việt Nam.
const NOW_MS = Date.parse('2026-12-11T03:00:00.000Z');
const DAY_PATH = 'push_daily/2026-12-11';

const DRAFT = {
  titleVi: 'Bảo trì tối nay',
  bodyVi: 'fundhub tạm nghỉ từ 22 giờ đến 23 giờ.',
  titleEn: 'Maintenance tonight',
  bodyEn: 'fundhub is down from 10 to 11 PM.',
};

let serviceAccountJson = '';

function device(uid: string, token: string, extra: Record<string, unknown> = {}) {
  return {
    uid,
    token,
    platform: 'android',
    lang: 'vi',
    general_opt_in: true,
    updated_at: '2026-12-10T00:00:00.000Z',
    ...extra,
  };
}

async function setup(
  claims: Record<string, unknown> = { email: 'ghost@example.com', admin: true },
  startMs = NOW_MS,
) {
  const { token, jwk } = await makeSignedFirebaseToken({
    projectId: PROJECT_ID,
    uid: 'uid_ghost',
    nowSec: Math.floor(startMs / 1000),
    claims,
  });
  const server = makeFakeServer(PROJECT_ID, jwk, []);
  server.docs.set('system_config/global', { ai_enabled: true });
  server.docs.set('push_devices/uid_lan_a', device('uid_lan', 'tok-lan-android'));
  server.docs.set('push_devices/uid_lan_b', device('uid_lan', 'tok-lan-web', { platform: 'web', lang: 'en' }));
  server.docs.set('push_devices/uid_minh_a', device('uid_minh', 'tok-minh', { general_opt_in: false }));
  // Hai người dùng chung một máy: cùng mã thiết bị, chỉ gửi một lần.
  server.docs.set('push_devices/uid_hoa_a', device('uid_hoa', 'tok-lan-android'));
  const env = { FIREBASE_PROJECT_ID: PROJECT_ID, FIREBASE_SERVICE_ACCOUNT: serviceAccountJson };
  const call = (action: string, body: Record<string, unknown> = {}, nowMs = startMs) =>
    handleAdminCore({
      method: 'POST',
      authHeader: `Bearer ${token}`,
      body: { action, ...body },
      env,
      fetchImpl: server.fetchImpl,
      nowMs,
    });
  return { server, call };
}

function rows(docs: Docs, prefix: string) {
  return [...docs.entries()].filter(([path]) => path.startsWith(prefix)).map(([, d]) => d);
}

beforeEach(async () => {
  resetIdTokenCacheForTests();
  resetGoogleAuthCacheForTests();
  if (!serviceAccountJson) serviceAccountJson = await makeServiceAccountJson(PROJECT_ID);
});

describe('push message helpers', () => {
  it('falls back to Vietnamese when English is missing and refuses text that is too long', () => {
    expect(normalizePushDraft({ titleVi: ' A ', bodyVi: 'B', titleEn: 'C', bodyEn: '' })).toEqual({
      titleVi: 'A',
      bodyVi: 'B',
      titleEn: 'A',
      bodyEn: 'B',
    });
    expect(normalizePushDraft({ titleVi: '', bodyVi: 'B' })).toBeNull();
    expect(normalizePushDraft({ titleVi: 'x'.repeat(PUSH_TITLE_MAX + 1), bodyVi: 'B' })).toBeNull();
    expect(normalizePushDraft({ titleVi: 'A', bodyVi: 'B', titleEn: 'C', bodyEn: 'x'.repeat(PUSH_BODY_MAX + 1) })).toBeNull();
  });

  it('picks the language, joins banner text and keys the day in Vietnam time', () => {
    expect(pushTextFor(DRAFT, 'en').title).toBe('Maintenance tonight');
    expect(pushTextFor(DRAFT, 'fr').title).toBe('Bảo trì tối nay');
    expect(pushBannerText('Bảo trì', 'Tối nay.')).toBe('Bảo trì. Tối nay.');
    expect(pushBannerText('Có bản mới!', 'Cập nhật nhé.')).toBe('Có bản mới! Cập nhật nhé.');
    expect(pushDayKey(Date.parse('2026-12-11T17:30:00Z'))).toBe('2026-12-12');
    expect(pushDeviceId('uid_lan', 'a'.repeat(64))).toBe(`uid_lan_${'a'.repeat(40)}`);
  });
});

describe('admin gateway: push notifications', () => {
  it('previews how many devices will get it, by audience', async () => {
    const { call } = await setup();
    expect(await call('push.preview', { audience: 'all' })).toEqual({
      status: 200,
      body: { ok: true, deviceCount: 3, sentToday: false },
    });
    const web = await call('push.preview', { audience: 'web' });
    expect(web.body).toMatchObject({ deviceCount: 1 });
    expect((await call('push.preview', { audience: 'ios' })).status).toBe(400);
  });

  it('sends once per device in each person’s language, removes dead devices, records and logs it', async () => {
    const { server, call } = await setup();
    server.setFcmReply((token) =>
      token === 'tok-lan-web'
        ? jsonResponse({ error: { code: 404, status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }, 404)
        : jsonResponse({ name: 'ok' }),
    );

    const sent = await call('push.send', { ...DRAFT, audience: 'all', showBanner: false });
    expect(sent).toEqual({
      status: 200,
      body: { ok: true, targetCount: 2, delivered: 1, failed: 1, removed: 1 },
    });

    expect(server.fcmCalls).toHaveLength(2);
    const android = server.fcmCalls.find((c) => c.message.token === 'tok-lan-android')!.message;
    expect(android.notification).toEqual({ title: DRAFT.titleVi, body: DRAFT.bodyVi });
    const web = server.fcmCalls.find((c) => c.message.token === 'tok-lan-web')!.message;
    expect(web.data).toEqual({ title: DRAFT.titleEn, body: DRAFT.bodyEn, link: '/' });
    expect(server.fcmCalls.some((c) => c.message.token === 'tok-minh')).toBe(false);

    expect(server.docs.has('push_devices/uid_lan_b')).toBe(false);
    expect(server.docs.has('push_devices/uid_lan_a')).toBe(true);
    expect(server.docs.has(DAY_PATH)).toBe(true);
    const [record] = rows(server.docs, 'push_sends/');
    expect(record).toMatchObject({
      title_vi: DRAFT.titleVi,
      audience: 'all',
      show_banner: false,
      sent_by_email: 'ghost@example.com',
      target_count: 2,
      delivered_count: 1,
      removed_count: 1,
      status: 'sent',
    });
    const [log] = rows(server.docs, 'system_admin_logs/');
    expect(log).toMatchObject({ action: 'SEND_PUSH', target_type: 'push' });
    expect(server.docs.get('system_config/global')?.banner_enabled).toBeUndefined();
  });

  it('allows one send a day, counted in Vietnam time', async () => {
    // 23:30 giờ Việt Nam; 40 phút sau đã sang ngày mới.
    const lateMs = Date.parse('2026-12-11T16:30:00.000Z');
    const { server, call } = await setup(undefined, lateMs);
    expect((await call('push.send', { ...DRAFT, audience: 'android' })).status).toBe(200);
    const again = await call('push.send', { ...DRAFT, audience: 'android' });
    expect(again).toEqual({ status: 429, body: { code: 'DAILY_LIMIT' } });
    expect(rows(server.docs, 'push_sends/')).toHaveLength(1);
    const history = await call('push.history');
    expect(history.body).toMatchObject({ ok: true, sentToday: true });
    // Hôm sau gửi lại được.
    const tomorrow = await call('push.send', { ...DRAFT, audience: 'android' }, lateMs + 40 * 60_000);
    expect(tomorrow.status).toBe(200);
  });

  it('does not count a send that reached no device, so the admin can try again', async () => {
    const { server, call } = await setup();
    server.setFcmReply(() => jsonResponse({ error: { code: 503, status: 'UNAVAILABLE' } }, 503));
    const failed = await call('push.send', { ...DRAFT, audience: 'all' });
    expect(failed).toEqual({ status: 502, body: { code: 'SEND_FAILED' } });
    expect(server.docs.has(DAY_PATH)).toBe(false);
    expect(server.docs.has('push_devices/uid_lan_a')).toBe(true);
    expect(rows(server.docs, 'push_sends/')[0]).toMatchObject({ status: 'failed', delivered_count: 0 });
  });

  it('also shows the message on the banner when asked, even with no devices', async () => {
    const { server, call } = await setup();
    for (const key of server.docs.keys()) if (key.startsWith('push_devices/')) server.docs.delete(key);
    expect(await call('push.send', { ...DRAFT, audience: 'all' })).toEqual({
      status: 400,
      body: { code: 'NO_RECIPIENTS' },
    });
    const sent = await call('push.send', { ...DRAFT, audience: 'all', showBanner: true });
    expect(sent.body).toMatchObject({ ok: true, targetCount: 0, delivered: 0 });
    expect(server.docs.get('system_config/global')).toMatchObject({
      ai_enabled: true,
      banner_enabled: true,
      banner_text_vi: 'Bảo trì tối nay. fundhub tạm nghỉ từ 22 giờ đến 23 giờ.',
      banner_text_en: 'Maintenance tonight. fundhub is down from 10 to 11 PM.',
      banner_tone: 'info',
    });
  });

  it('refuses a bad message and lists history newest first', async () => {
    const { server, call } = await setup();
    expect((await call('push.send', { titleVi: '', bodyVi: 'x', audience: 'all' })).body).toEqual({ code: 'INVALID_MESSAGE' });
    server.docs.set('push_sends/old', { title_vi: 'Cũ', sent_at: '2026-12-01T00:00:00.000Z', audience: 'all' });
    server.docs.set('push_sends/new', {
      title_vi: 'Mới',
      sent_at: '2026-12-09T00:00:00.000Z',
      audience: 'web',
      show_banner: true,
      status: 'sent',
    });
    const history = await call('push.history');
    expect(history.status).toBe(200);
    const items = (history.body as { items: Array<{ id: string; showBanner: boolean }> }).items;
    expect(items.map((i) => i.id)).toEqual(['new', 'old']);
    expect(items[0].showBanner).toBe(true);
  });

  it('is only for admins', async () => {
    const { call } = await setup({ email: 'lan@example.com' });
    const res = await call('push.send', { ...DRAFT, audience: 'all' });
    expect(res.status).toBe(403);
  });
});
