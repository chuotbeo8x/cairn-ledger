import { callAdminGateway } from './adminGateway.ts';

export interface SystemHealthReport {
  checkedAt: string;
  status: 'healthy' | 'degraded';
  statsFresh: boolean;
  latestStatsDate: string | null;
  expectedStatsDate: string;
  errorsLast24h: number;
  newFeedbackCount: number;
  activeLocksCount: number;
  aiConfigured: boolean;
  pushConfigured: boolean;
  cronConfigured: boolean;
  webhookConfigured: boolean;
}

export async function fetchSystemHealth(): Promise<SystemHealthReport> {
  const result = await callAdminGateway<{ health?: SystemHealthReport }>('system.health');
  if (!result.health) {
    throw new Error('Missing health payload from admin gateway.');
  }
  return result.health;
}
