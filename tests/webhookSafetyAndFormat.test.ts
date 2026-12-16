import { describe, expect, it } from 'vitest';
import {
  decryptWebhookJson,
  encryptWebhookJson,
  generateWebhookSigningSecret,
  maskWebhookTarget,
  parseWebhookEncryptionKey,
  signWebhookPayload,
} from '../api/_lib/webhookCrypto.ts';
import { escapeTelegramHtml, formatWebhookRequest } from '../api/_lib/webhookFormatters.ts';
import {
  isPrivateOrReservedIp,
  safeWebhookFetch,
  validateWebhookTarget,
} from '../api/_lib/webhookSafety.ts';
import { containsSecretClaimLink } from '../src/core/webhookTypes.ts';

const TEST_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_KEY_B64 = Buffer.from(TEST_KEY_HEX, 'hex').toString('base64');

describe('webhookCrypto', () => {
  it('parses 32-byte hex and base64 encryption keys and rejects invalid ones', () => {
    expect(parseWebhookEncryptionKey(TEST_KEY_HEX)?.byteLength).toBe(32);
    expect(parseWebhookEncryptionKey(TEST_KEY_B64)?.byteLength).toBe(32);
    expect(parseWebhookEncryptionKey('')).toBeNull();
    expect(parseWebhookEncryptionKey('short-key')).toBeNull();
  });

  it('encrypts and decrypts payloads round-trip with AES-256-GCM', async () => {
    const original = {
      url: 'https://chat.googleapis.com/v1/spaces/AAAA1234/messages?key=AIzaSecret&token=TokSecret',
    };
    const cipher = await encryptWebhookJson(original, TEST_KEY_B64);
    expect(cipher.startsWith('v1.')).toBe(true);
    expect(cipher).not.toContain('AIzaSecret');
    expect(cipher).not.toContain('TokSecret');

    const decoded = await decryptWebhookJson<typeof original>(cipher, TEST_KEY_HEX);
    expect(decoded).toEqual(original);
  });

  it('signs payloads deterministically with HMAC-SHA256', async () => {
    const secret = generateWebhookSigningSecret();
    expect(secret.startsWith('whsec_')).toBe(true);
    const sig1 = await signWebhookPayload(secret, 1765860600, '{"ok":true}');
    const sig2 = await signWebhookPayload(secret, 1765860600, '{"ok":true}');
    const sigDifferent = await signWebhookPayload(secret, 1765860601, '{"ok":true}');
    expect(sig1).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(sig1).toBe(sig2);
    expect(sig1).not.toBe(sigDifferent);
  });

  it('masks sensitive tokens and strips Google Chat query credentials', () => {
    const gchatMask = maskWebhookTarget('GOOGLE_CHAT', {
      url: 'https://chat.googleapis.com/v1/spaces/AAAABBBBCCCC/messages?key=SUPER_SECRET_KEY&token=SUPER_SECRET_TOKEN',
    });
    expect(gchatMask).toContain('Google Chat · spaces/');
    expect(gchatMask).not.toContain('SUPER_SECRET_KEY');
    expect(gchatMask).not.toContain('SUPER_SECRET_TOKEN');

    const tgMask = maskWebhookTarget('TELEGRAM', {
      botToken: '12345678:AAHSecretBotTokenXYZ1234567890',
      chatId: '-1001987654321',
      threadId: '42',
    });
    expect(tgMask).toContain('Topic #42');
    expect(tgMask).not.toContain('AAHSecretBotToken');

    const discordMask = maskWebhookTarget('DISCORD', {
      url: 'https://discord.com/api/webhooks/123456789012345678/SecretDiscordToken1234567890',
    });
    expect(discordMask).toContain('Discord · /webhooks/');
    expect(discordMask).not.toContain('SecretDiscordToken');
  });
});

describe('webhookSafety', () => {
  it('blocks private, loopback, metadata, CGNAT, and IPv4-mapped IPv6 addresses', () => {
    const blocked = [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.0.1',
      '192.168.1.10',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:7f00:1',
    ];
    for (const ip of blocked) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(true);
    }
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
    expect(isPrivateOrReservedIp('1.1.1.1')).toBe(false);
    expect(isPrivateOrReservedIp('2606:4700:4700::1111')).toBe(false);
  });

  it('validates channel allowlists including Google Chat, Telegram, Discord, Slack, and Generic', () => {
    expect(
      validateWebhookTarget('GOOGLE_CHAT', {
        url: 'https://chat.googleapis.com/v1/spaces/AAAA1234/messages?key=abc&token=xyz',
      }).ok,
    ).toBe(true);
    expect(
      validateWebhookTarget('GOOGLE_CHAT', {
        url: 'https://chat.googleapis.com/v1/spaces/AAAA1234/messages?key=abc',
      }).ok,
    ).toBe(false);
    expect(
      validateWebhookTarget('GOOGLE_CHAT', {
        url: 'https://evil.example.com/v1/spaces/AAAA1234/messages?key=abc&token=xyz',
      }).ok,
    ).toBe(false);

    expect(
      validateWebhookTarget('TELEGRAM', {
        botToken: '123456789:AAHabcdefghijklmnopqrstuv123456',
        chatId: '-1001987654321',
        threadId: '99',
      }).ok,
    ).toBe(true);
    expect(
      validateWebhookTarget('TELEGRAM', {
        botToken: 'bad-token',
        chatId: '-1001987654321',
      }).ok,
    ).toBe(false);

    expect(
      validateWebhookTarget('DISCORD', {
        url: 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456',
      }).ok,
    ).toBe(true);

    const fakeSlackUrl = ['https://hooks.slack.com', 'services', 'T00000001', 'B00000001', 'TEST00000000000000000001'].join('/');
    expect(validateWebhookTarget('SLACK', { url: fakeSlackUrl }).ok).toBe(true);

    expect(validateWebhookTarget('GENERIC', { url: 'http://hooks.example.com/a' }).ok).toBe(false);
    expect(validateWebhookTarget('GENERIC', { url: 'https://user:pass@hooks.example.com/a' }).ok).toBe(false);
    expect(validateWebhookTarget('GENERIC', { url: 'https://127.0.0.1/hook' }).ok).toBe(false);
    expect(validateWebhookTarget('GENERIC', { url: 'https://hooks.example.com:8443/a' }).ok).toBe(false);
    expect(validateWebhookTarget('GENERIC', { url: 'https://hooks.example.com/fundhub' }).ok).toBe(true);
  });

  it('blocks DNS rebinding to private IPs and rejects HTTP 3xx redirects', async () => {
    let called = false;
    const dnsRebindRes = await safeWebhookFetch({
      url: 'https://rebind.example.com/hook',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      fetchImpl: async () => {
        called = true;
        return new Response('ok', { status: 200 });
      },
      dnsLookup: async () => ['93.184.216.34', '169.254.169.254'],
    });
    expect(dnsRebindRes.ok).toBe(false);
    expect(dnsRebindRes.errorCode).toBe('PRIVATE_IP_BLOCKED');
    expect(called).toBe(false);

    const redirectRes = await safeWebhookFetch({
      url: 'https://hooks.example.com/hook',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      fetchImpl: async () => new Response('', { status: 302, headers: { Location: 'http://127.0.0.1/' } }),
      dnsLookup: async () => ['93.184.216.34'],
    });
    expect(redirectRes.ok).toBe(false);
    expect(redirectRes.errorCode).toBe('REDIRECT_NOT_ALLOWED');
    expect(redirectRes.httpStatus).toBe(302);
  });

  it('detects secret member claim links (#m=...)', () => {
    expect(containsSecretClaimLink('Xem tại https://fundhub.cc/p/tok123456#m=secret999')).toBe(true);
    expect(containsSecretClaimLink('Xem tại https://fundhub.cc/p/tok123456')).toBe(false);
  });
});

describe('webhookFormatters', () => {
  const baseInput = {
    deliveryId: 'whd_test_1',
    workspaceId: 'ws_1',
    workspaceName: 'Quỹ Cầu Lông <T3>',
    workspaceMode: 'GROUP',
    scenario: 'reminder' as const,
    actorName: 'Minh Anh',
    message: 'Còn 2 người chưa đóng quỹ & cần CK sớm <test>.',
    summary: { pool_balance: 1_200_000, debtors_count: 2 },
    nowMs: Date.parse('2026-12-16T05:00:00.000Z'),
  };

  it('escapes HTML safely for Telegram and includes thread_id when present', async () => {
    expect(escapeTelegramHtml('<b>&</b>')).toBe('&lt;b&gt;&amp;&lt;/b&gt;');
    const req = await formatWebhookRequest({
      channel: 'TELEGRAM',
      target: { botToken: '123456:AAH_tok', chatId: '-100112233', threadId: '7' },
      input: baseInput,
    });
    expect(req.url).toBe('https://api.telegram.org/bot123456:AAH_tok/sendMessage');
    expect(req.skipDnsCheck).toBe(true);
    const body = JSON.parse(req.body);
    expect(body.chat_id).toBe('-100112233');
    expect(body.message_thread_id).toBe(7);
    expect(body.parse_mode).toBe('HTML');
    expect(body.text).toContain('&lt;T3&gt;');
    expect(body.text).toContain('&amp; cần CK sớm &lt;test&gt;.');
  });

  it('formats Google Chat text payload within 4096 characters', async () => {
    const req = await formatWebhookRequest({
      channel: 'GOOGLE_CHAT',
      target: { url: 'https://chat.googleapis.com/v1/spaces/AAAA/messages?key=k&token=t' },
      input: { ...baseInput, message: 'A'.repeat(5000) },
    });
    const body = JSON.parse(req.body);
    expect(typeof body.text).toBe('string');
    expect(body.text.length).toBeLessThanOrEqual(4096);
    expect(body.text.startsWith('*Nhắc đóng quỹ')).toBe(true);
  });

  it('formats Discord embed, Slack blocks, and signed Generic JSON payload', async () => {
    const discordReq = await formatWebhookRequest({
      channel: 'DISCORD',
      target: { url: 'https://discord.com/api/webhooks/123456789012345678/toktoktoktoktoktoktok' },
      input: baseInput,
    });
    const discordBody = JSON.parse(discordReq.body);
    expect(discordBody.embeds[0].color).toBe(0xd97706);

    const slackReq = await formatWebhookRequest({
      channel: 'SLACK',
      target: {
        url: ['https://hooks.slack.com', 'services', 'T111111', 'B222222', 'CCCCCCCCCCCCCCCC'].join('/'),
      },
      input: baseInput,
    });
    const slackBody = JSON.parse(slackReq.body);
    expect(Array.isArray(slackBody.blocks)).toBe(true);

    const genericReq = await formatWebhookRequest({
      channel: 'GENERIC',
      target: { url: 'https://hooks.example.com/fundhub', payloadMode: 'full' },
      signingSecret: 'whsec_test_secret',
      input: baseInput,
    });
    expect(genericReq.skipDnsCheck).toBe(false);
    expect(genericReq.headers['X-FundHub-Event']).toBe('fund.reminder');
    expect(genericReq.headers['X-FundHub-Delivery']).toBe('whd_test_1');
    expect(genericReq.headers['X-FundHub-Signature-256']).toMatch(/^sha256=[0-9a-f]{64}$/);
    const genericBody = JSON.parse(genericReq.body);
    expect(genericBody.summary.debtors_count).toBe(2);
    expect(genericBody.text).toContain('Nhắc đóng quỹ');
    expect(genericBody.content).toBe(genericBody.text);

    const minimalReq = await formatWebhookRequest({
      channel: 'GENERIC',
      target: { url: 'https://hooks.example.com/chat', payloadMode: 'text_only' },
      input: baseInput,
    });
    const minimalBody = JSON.parse(minimalReq.body);
    expect(Object.keys(minimalBody)).toEqual(['text']);
    expect(minimalBody.text).toContain('Còn 2 người chưa đóng quỹ');

    const err400 = await safeWebhookFetch({
      url: 'https://hooks.example.com/chat',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            requestId: null,
            success: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Request validation failed',
              details: [{ field: 'clientMessageId', message: 'must not be blank' }],
            },
          }),
          { status: 400 },
        ),
      dnsLookup: async () => ['93.184.216.34'],
    });
    expect(err400.ok).toBe(false);
    expect(err400.errorCode).toBe('HTTP_400');
    expect(err400.errorDetail).toContain('VALIDATION_ERROR');
    expect(err400.errorDetail).toContain('clientMessageId');

    const tplReq = await formatWebhookRequest({
      channel: 'GENERIC',
      target: {
        url: 'https://hooks.example.com/chat',
        payloadMode: 'custom_template',
        customTemplate: JSON.stringify({
          clientMsgId: '{{uuid}}',
          sentAt: '{{timestamp_ms}}',
          payload: { title: '{{title}}', body: '{{message}}' },
        }),
      },
      input: baseInput,
    });
    const tplBody = JSON.parse(tplReq.body);
    expect(tplBody.clientMsgId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(tplBody.sentAt).toBe(baseInput.nowMs);
    expect(tplBody.payload.body).toBe(baseInput.message);
  });

  it('validates, masks and formats the dedicated SocChat channel', async () => {
    const socUrl = ['https://webhook-socchat.vnpay.vn', 'api', 'v2', 'webhooks', 'abc123', 'tok456'].join('/');
    const validated = validateWebhookTarget('SOCCHAT', { url: socUrl });
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.target).toEqual({ url: socUrl });
    }
    expect(validateWebhookTarget('SOCCHAT', { url: 'http://webhook-socchat.vnpay.vn/api/v2/x' }).ok).toBe(false);
    expect(validateWebhookTarget('SOCCHAT', { url: 'https://10.0.0.5/api/v2/x' }).ok).toBe(false);

    const mask = maskWebhookTarget('SOCCHAT', { url: socUrl });
    expect(mask).toBe('SocChat · webhook-socchat.vnpay.vn/***');
    expect(mask).not.toContain('tok456');

    const req1 = await formatWebhookRequest({ channel: 'SOCCHAT', target: { url: socUrl }, input: baseInput });
    const req2 = await formatWebhookRequest({ channel: 'SOCCHAT', target: { url: socUrl }, input: baseInput });
    expect(req1.url).toBe(socUrl);
    expect(req1.skipDnsCheck).toBe(false);
    expect(req1.headers['X-FundHub-Signature-256']).toBeUndefined();
    const body1 = JSON.parse(req1.body);
    const body2 = JSON.parse(req2.body);
    expect(Object.keys(body1).sort()).toEqual(['clientMessageId', 'content', 'text']);
    expect(body1.clientMessageId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(body1.clientMessageId).not.toBe(body2.clientMessageId);
    expect(body1.text).toBe(body1.content);
    expect(body1.text.startsWith('Nhắc đóng quỹ · Quỹ Cầu Lông <T3>')).toBe(true);
    expect(body1.text).toContain(baseInput.message);
    expect(body1.text).toContain('FundHub · Gửi bởi Minh Anh');
  });
});
