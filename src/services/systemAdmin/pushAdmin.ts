import type { PushAudience, PushDraft } from '../../core/pushMessages.ts';
import { callAdminGateway } from './adminGateway.ts';

// Gửi thông báo chung từ /ghost (tính năng F). Mọi việc đi qua cổng quản trị.

export type PushPreview = {
  deviceCount: number;
  sentToday: boolean;
};

export type PushSendResult = {
  targetCount: number;
  delivered: number;
  failed: number;
  removed: number;
};

export interface PushHistoryItem {
  id: string;
  titleVi: string;
  bodyVi: string;
  audience: PushAudience;
  showBanner: boolean;
  sentByEmail: string;
  sentAt: string;
  targetCount: number;
  delivered: number;
  failed: number;
  status: 'sent' | 'failed';
}

export function previewPush(audience: PushAudience): Promise<PushPreview> {
  return callAdminGateway<PushPreview>('push.preview', { audience });
}

export function sendPush(input: PushDraft & { audience: PushAudience; showBanner: boolean }): Promise<PushSendResult> {
  return callAdminGateway<PushSendResult>('push.send', { ...input });
}

export async function fetchPushHistory(): Promise<{ items: PushHistoryItem[]; sentToday: boolean }> {
  const data = await callAdminGateway<{ items?: PushHistoryItem[]; sentToday?: boolean }>('push.history');
  return { items: Array.isArray(data.items) ? data.items : [], sentToday: data.sentToday === true };
}
