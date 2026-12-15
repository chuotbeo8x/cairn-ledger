import React from 'react';
import { Bot, CheckCircle2, Megaphone } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import type { SystemBannerTone, SystemGlobalConfig } from '../../services/systemAdminService.ts';
import { formatAdminIsoShort } from '../../core/adminExport.ts';
import { formatText, useDict } from '../../i18n/translations.ts';
import { AiUsageTodayCard } from './AiUsageTodayCard.tsx';
import { PushSendPanel } from './PushSendPanel.tsx';

interface GhostConfigTabProps {
  lang: Lang;
  canMutate: boolean;
  userUid: string;
  config: SystemGlobalConfig;
  savedConfig: SystemGlobalConfig;
  vipUidsDraft: string;
  savingConfig: boolean;
  onChangeConfig: (updater: (prev: SystemGlobalConfig) => SystemGlobalConfig) => void;
  onChangeVipDraft: (val: string) => void;
  onSaveConfig: (e: React.FormEvent) => void;
  onBannerChanged: () => void;
}

export const GhostConfigTab: React.FC<GhostConfigTabProps> = ({
  lang,
  canMutate,
  userUid,
  config,
  savedConfig,
  vipUidsDraft,
  savingConfig,
  onChangeConfig,
  onChangeVipDraft,
  onSaveConfig,
  onBannerChanged,
}) => {
  const ghostDict = useDict(lang).ghost;
  const portal = ghostDict.portal;
  const c = portal.config;
  const moderationText = ghostDict.moderation;

  return (
    <div className="space-y-5">
      {!canMutate && (
        <p role="status" className="text-xs text-slate-700 bg-slate-100 border border-slate-200 rounded-2xl px-4 py-3">
          {portal.superAdminRequired}
        </p>
      )}

      <form onSubmit={onSaveConfig} className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bot className="w-5 h-5 text-sky-600" />
              <h2 className="text-sm font-bold text-slate-900">{c.aiTitle}</h2>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={config.ai_enabled}
                disabled={!canMutate}
                onChange={(e) => onChangeConfig((prev) => ({ ...prev, ai_enabled: e.target.checked }))}
                className="rounded border-slate-300"
              />
              <span className={config.ai_enabled ? 'text-emerald-700' : 'text-rose-700'}>
                {config.ai_enabled ? c.aiEnabled : c.aiDisabled}
              </span>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ghost-daily-limit" className="block text-xs font-semibold text-slate-700 mb-1">
                {c.dailyLimitLabel}
              </label>
              <input
                id="ghost-daily-limit"
                type="number"
                min={1}
                max={5000}
                disabled={!canMutate}
                value={config.ai_daily_limit}
                onChange={(e) =>
                  onChangeConfig((prev) => ({ ...prev, ai_daily_limit: Number(e.target.value) || 25 }))
                }
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm disabled:bg-slate-50"
              />
            </div>
            <div>
              <label htmlFor="ghost-rpm-limit" className="block text-xs font-semibold text-slate-700 mb-1">
                {c.rpmLimitLabel}
              </label>
              <input
                id="ghost-rpm-limit"
                type="number"
                min={1}
                max={300}
                disabled={!canMutate}
                value={config.ai_rpm_limit}
                onChange={(e) =>
                  onChangeConfig((prev) => ({ ...prev, ai_rpm_limit: Number(e.target.value) || 6 }))
                }
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm disabled:bg-slate-50"
              />
            </div>
          </div>

          <div>
            <label htmlFor="ghost-primary-model" className="block text-xs font-semibold text-slate-700 mb-1">
              {c.primaryModelLabel}
            </label>
            <input
              id="ghost-primary-model"
              type="text"
              disabled={!canMutate}
              value={config.ai_primary_model}
              onChange={(e) => onChangeConfig((prev) => ({ ...prev, ai_primary_model: e.target.value }))}
              placeholder={c.primaryModelPlaceholder}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm font-mono disabled:bg-slate-50"
            />
          </div>

          <div>
            <label htmlFor="ghost-fallback-model" className="block text-xs font-semibold text-slate-700 mb-1">
              {c.fallbackModelLabel}
            </label>
            <input
              id="ghost-fallback-model"
              type="text"
              disabled={!canMutate}
              value={config.ai_fallback_model}
              onChange={(e) => onChangeConfig((prev) => ({ ...prev, ai_fallback_model: e.target.value }))}
              placeholder={c.fallbackModelPlaceholder}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm font-mono disabled:bg-slate-50"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="ghost-vip-uids" className="text-xs font-semibold text-slate-700">
                {c.vipListLabel}
              </label>
              {canMutate && (
                <button
                  type="button"
                  onClick={() => {
                    const lines = vipUidsDraft
                      .split(/[\n,;]+/)
                      .map((s) => s.trim())
                      .filter(Boolean);
                    if (!lines.includes(userUid)) {
                      onChangeVipDraft([...lines, userUid].join('\n'));
                    }
                  }}
                  className="text-[11px] font-semibold text-sky-600 hover:underline"
                >
                  {c.addMyUidBtn}
                </button>
              )}
            </div>
            <textarea
              id="ghost-vip-uids"
              rows={4}
              disabled={!canMutate}
              value={vipUidsDraft}
              onChange={(e) => onChangeVipDraft(e.target.value)}
              placeholder={c.vipPlaceholder}
              className="w-full p-3 rounded-xl border border-slate-200 text-xs font-mono disabled:bg-slate-50"
            />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Megaphone className="w-5 h-5 text-amber-600" />
                <h2 className="text-sm font-bold text-slate-900">{c.bannerTitle}</h2>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canMutate}
                  checked={config.banner_enabled}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({ ...prev, banner_enabled: e.target.checked }))
                  }
                  className="rounded border-slate-300"
                />
                <span>{config.banner_enabled ? c.bannerOn : c.bannerOff}</span>
              </label>
            </div>

            <div>
              <label htmlFor="ghost-banner-tone" className="block text-xs font-semibold text-slate-700 mb-1">
                {c.toneLabel}
              </label>
              <select
                id="ghost-banner-tone"
                disabled={!canMutate}
                value={config.banner_tone}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    banner_tone: e.target.value as SystemBannerTone,
                  }))
                }
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm bg-white disabled:bg-slate-50"
              >
                <option value="info">{c.toneInfo}</option>
                <option value="warning">{c.toneWarning}</option>
                <option value="emerald">{c.toneEmerald}</option>
              </select>
            </div>

            <div>
              <label htmlFor="ghost-banner-vi" className="block text-xs font-semibold text-slate-700 mb-1">
                {c.bannerViLabel}
              </label>
              <textarea
                id="ghost-banner-vi"
                rows={2}
                disabled={!canMutate}
                value={config.banner_text_vi}
                onChange={(e) =>
                  onChangeConfig((prev) => ({ ...prev, banner_text_vi: e.target.value }))
                }
                placeholder={c.bannerViPlaceholder}
                className="w-full p-3 rounded-xl border border-slate-200 text-sm disabled:bg-slate-50"
              />
            </div>

            <div>
              <label htmlFor="ghost-banner-en" className="block text-xs font-semibold text-slate-700 mb-1">
                {c.bannerEnLabel}
              </label>
              <textarea
                id="ghost-banner-en"
                rows={2}
                disabled={!canMutate}
                value={config.banner_text_en}
                onChange={(e) =>
                  onChangeConfig((prev) => ({ ...prev, banner_text_en: e.target.value }))
                }
                placeholder={c.bannerEnPlaceholder}
                className="w-full p-3 rounded-xl border border-slate-200 text-sm disabled:bg-slate-50"
              />
            </div>
          </div>

          <div className="space-y-1 pt-3 border-t border-slate-100">
            <label htmlFor="ghost-support-email" className="block text-xs font-semibold text-slate-700">
              {moderationText.supportEmailLabel}
            </label>
            <input
              id="ghost-support-email"
              type="email"
              disabled={!canMutate}
              value={config.support_email}
              onChange={(e) => onChangeConfig((prev) => ({ ...prev, support_email: e.target.value }))}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm disabled:bg-slate-50"
            />
            <p className="text-[11px] text-slate-500">{moderationText.supportEmailHint}</p>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
            <div className="text-[11px] text-slate-500">
              {formatText(c.lastUpdated, { time: formatAdminIsoShort(config.updated_at) })}
            </div>
            <button
              type="submit"
              disabled={!canMutate || savingConfig}
              className="h-10 px-5 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-bold inline-flex items-center gap-2 shadow-xs disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{savingConfig ? c.savingBtn : c.saveBtn}</span>
            </button>
          </div>
        </div>
      </form>

      <AiUsageTodayCard
        lang={lang}
        aiEnabled={savedConfig.ai_enabled}
        dailyLimit={savedConfig.ai_daily_limit}
        unlimitedUids={savedConfig.ai_vip_uids}
      />

      <PushSendPanel lang={lang} canSendPush={canMutate} onBannerChanged={onBannerChanged} />
    </div>
  );
};
