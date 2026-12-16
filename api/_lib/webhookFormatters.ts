// Chuyển đổi nội dung thông báo sang đúng định dạng của Telegram, Discord, Slack, Google Chat và Generic JSON.
import type {
  WorkspaceWebhookChannel,
  WorkspaceWebhookScenario,
  WorkspaceWebhookSendSummaryPayload,
} from '../../src/core/webhookTypes.ts';
import {
  signWebhookPayload,
  type StoredTelegramTarget,
  type StoredUrlTarget,
  type StoredWebhookTarget,
} from './webhookCrypto.ts';

export interface WebhookDispatchInput {
  deliveryId: string;
  workspaceId: string;
  workspaceName: string;
  workspaceMode: string;
  scenario: WorkspaceWebhookScenario;
  actorName: string;
  message: string;
  summary?: WorkspaceWebhookSendSummaryPayload;
  nowMs: number;
}

export interface FormattedWebhookRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
  skipDnsCheck: boolean;
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(0, maxLen - 1))}…`;
}

export function escapeTelegramHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function scenarioTitle(scenario: WorkspaceWebhookScenario, workspaceName: string): string {
  if (scenario === 'reminder') return `Nhắc đóng quỹ · ${workspaceName}`;
  if (scenario === 'test') return `Kiểm tra kết nối · ${workspaceName}`;
  return `Báo cáo quỹ · ${workspaceName}`;
}

function genericEventName(scenario: WorkspaceWebhookScenario): string {
  if (scenario === 'reminder') return 'fund.reminder';
  if (scenario === 'test') return 'webhook.test';
  return 'fund.summary';
}

function discordEmbedColor(scenario: WorkspaceWebhookScenario): number {
  if (scenario === 'reminder') return 0xd97706; // amber
  if (scenario === 'test') return 0x059669; // emerald
  return 0x0284c7; // sky/brand
}

function splitSlackBlocks(text: string, chunkSize = 2900): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];
  let remaining = text;
  while (remaining.length > 0 && blocks.length < 4) {
    if (remaining.length <= chunkSize) {
      blocks.push({ type: 'section', text: { type: 'mrkdwn', text: remaining } });
      break;
    }
    let cut = remaining.lastIndexOf('\n', chunkSize);
    if (cut < Math.floor(chunkSize * 0.5)) cut = chunkSize;
    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: remaining.slice(0, cut) } });
    remaining = remaining.slice(cut).replace(/^\n+/, '');
  }
  return blocks;
}

export async function formatWebhookRequest(params: {
  channel: WorkspaceWebhookChannel;
  target: StoredWebhookTarget;
  signingSecret?: string;
  input: WebhookDispatchInput;
}): Promise<FormattedWebhookRequest> {
  const { channel, target, signingSecret, input } = params;
  const title = scenarioTitle(input.scenario, input.workspaceName);
  const footerText = `FundHub · Gửi bởi ${input.actorName}`;
  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'User-Agent': 'FundHub-Webhook/1.0',
  };

  if (channel === 'TELEGRAM') {
    const tg = target as StoredTelegramTarget;
    const escapedTitle = escapeTelegramHtml(title);
    const escapedBody = escapeTelegramHtml(input.message);
    const escapedFooter = escapeTelegramHtml(footerText);
    const fullHtml = truncateText(
      `<b>${escapedTitle}</b>\n\n${escapedBody}\n\n<i>${escapedFooter}</i>`,
      4096,
    );
    const payload: Record<string, unknown> = {
      chat_id: tg.chatId,
      text: fullHtml,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(tg.threadId ? { message_thread_id: Number(tg.threadId) } : {}),
    };
    return {
      url: `https://api.telegram.org/bot${tg.botToken}/sendMessage`,
      headers: baseHeaders,
      body: JSON.stringify(payload),
      skipDnsCheck: true,
    };
  }

  if (channel === 'DISCORD') {
    const { url } = target as StoredUrlTarget;
    const payload = {
      embeds: [
        {
          title: truncateText(title, 256),
          description: truncateText(input.message, 4096),
          color: discordEmbedColor(input.scenario),
          footer: { text: truncateText(footerText, 128) },
          timestamp: new Date(input.nowMs).toISOString(),
        },
      ],
    };
    return {
      url,
      headers: baseHeaders,
      body: JSON.stringify(payload),
      skipDnsCheck: true,
    };
  }

  if (channel === 'SLACK') {
    const { url } = target as StoredUrlTarget;
    const payload = {
      text: truncateText(`${title}\n${input.message}`, 3900),
      blocks: [
        { type: 'header', text: { type: 'plain_text', text: truncateText(title, 150), emoji: false } },
        ...splitSlackBlocks(input.message),
        { type: 'context', elements: [{ type: 'mrkdwn', text: `_${footerText}_` }] },
      ],
    };
    return {
      url,
      headers: baseHeaders,
      body: JSON.stringify(payload),
      skipDnsCheck: true,
    };
  }

  if (channel === 'GOOGLE_CHAT') {
    const { url } = target as StoredUrlTarget;
    // Dùng định dạng text của Google Chat (*in đậm*, _in nghiêng_, tối đa 4096 ký tự)
    // để thông báo đẩy trên điện thoại hiển thị rõ nội dung và giữ nguyên xuống dòng.
    const cleanTitle = title.replace(/\*/g, '');
    const cleanFooter = footerText.replace(/_/g, '');
    const text = truncateText(`*${cleanTitle}*\n\n${input.message}\n\n_${cleanFooter}_`, 4096);
    return {
      url,
      headers: baseHeaders,
      body: JSON.stringify({ text }),
      skipDnsCheck: true,
    };
  }

  if (channel === 'SOCCHAT') {
    const { url } = target as StoredUrlTarget;
    // SocChat bắt buộc clientMessageId (chống trùng) + text; content giữ để tương thích phiên bản API cũ.
    const text = truncateText(`${title}\n\n${input.message}\n\n(${footerText})`, 4096);
    return {
      url,
      headers: baseHeaders,
      body: JSON.stringify({ clientMessageId: crypto.randomUUID(), text, content: text }),
      skipDnsCheck: false,
    };
  }

  // GENERIC HTTPS (JSON v1 + HMAC-SHA256, hỗ trợ tối giản { text } hoặc mẫu JSON tùy chỉnh)
  const { url, payloadMode, customTemplate } = target as StoredUrlTarget;
  const eventName = genericEventName(input.scenario);
  const timestampSec = Math.floor(input.nowMs / 1000);
  const isoTime = new Date(input.nowMs).toISOString();
  const formattedText = truncateText(`${title}\n\n${input.message}\n\n(${footerText})`, 4096);

  const renderTemplateNode = (node: unknown, vars: Record<string, string | number>): unknown => {
    if (typeof node === 'string') {
      if (node === '{{timestamp_ms}}') return vars.timestamp_ms;
      return node.replace(/\{\{([a-z_]+)\}\}/g, (full, key: string) =>
        key in vars ? String(vars[key]) : full,
      );
    }
    if (Array.isArray(node)) {
      return node.map((item) => renderTemplateNode(item, vars));
    }
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        out[k] = renderTemplateNode(v, vars);
      }
      return out;
    }
    return node;
  };

  let bodyObj: unknown;
  if (payloadMode === 'custom_template' && customTemplate) {
    const vars: Record<string, string | number> = {
      text: formattedText,
      message: input.message,
      title,
      delivery_id: input.deliveryId,
      uuid: crypto.randomUUID(),
      timestamp: isoTime,
      timestamp_ms: input.nowMs,
      workspace_name: input.workspaceName,
      actor_name: input.actorName,
    };
    try {
      bodyObj = renderTemplateNode(JSON.parse(customTemplate), vars);
    } catch {
      bodyObj = { text: formattedText };
    }
  } else if (payloadMode === 'text_only') {
    bodyObj = { text: formattedText };
  } else {
    bodyObj = {
      schema_version: '1.0',
      delivery_id: input.deliveryId,
      event: eventName,
      occurred_at: isoTime,
      workspace: {
        id: input.workspaceId,
        name: input.workspaceName,
        mode: input.workspaceMode,
      },
      actor: {
        display_name: input.actorName,
      },
      scenario: input.scenario,
      text: formattedText,
      content: formattedText,
      message: input.message,
      summary: input.summary ?? null,
    };
  }
  const rawBody = JSON.stringify(bodyObj);
  const headers: Record<string, string> = {
    ...baseHeaders,
    'X-FundHub-Event': eventName,
    'X-FundHub-Delivery': input.deliveryId,
    'X-FundHub-Timestamp': String(timestampSec),
  };
  if (signingSecret) {
    headers['X-FundHub-Signature-256'] = await signWebhookPayload(signingSecret, timestampSec, rawBody);
  }
  return {
    url,
    headers,
    body: rawBody,
    skipDnsCheck: false,
  };
}
