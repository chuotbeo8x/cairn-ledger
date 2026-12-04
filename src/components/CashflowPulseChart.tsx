import React, { useId, useMemo, useRef, useState } from 'react';
import { Lang } from '../types/ledger.ts';
import {
  formatCurrency,
  formatDate,
  formatShortDate,
  isGlobalPrivacyDisplayMaskEnabled,
} from '../core/ledgerMath.ts';

export interface CashflowDayPoint {
  day: string;
  inflow: number;
  outflow: number;
  txCount: number;
  balanceAfter: number;
}

interface CashflowPulseChartProps {
  points: CashflowDayPoint[];
  openingBalance: number;
  currency: string;
  lang: Lang;
  todayIso: string;
  activeDay: string | null;
  onSelectDay: (day: string) => void;
}

type ChartMode = 'flow' | 'balance';

function formatAxisTick(amount: number): string {
  if (isGlobalPrivacyDisplayMaskEnabled()) return '•••';
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}k`;
  return `${sign}${Math.round(abs)}`;
}

interface XY {
  x: number;
  y: number;
}

/**
 * Fritsch-Carlson monotone cubic spline path generator.
 * Produces smooth fintech curves that never overshoot or dip below zero.
 */
function buildMonotonePath(pts: XY[]): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) {
    return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  }
  if (pts.length === 2) {
    return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)} L ${pts[1].x.toFixed(2)} ${pts[1].y.toFixed(2)}`;
  }

  const n = pts.length;
  const dx: number[] = [];
  const dy: number[] = [];
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dxi = Math.max(0.001, pts[i + 1].x - pts[i].x);
    const dyi = pts[i + 1].y - pts[i].y;
    dx.push(dxi);
    dy.push(dyi);
    slopes.push(dyi / dxi);
  }

  const tangents: number[] = Array.from({ length: n }, () => 0);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i++) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (slopes[i - 1] + slopes[i]) / 2;
    }
  }

  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(slopes[i]) < 1e-6) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / slopes[i];
      const b = tangents[i + 1] / slopes[i];
      const sumSq = a * a + b * b;
      if (sumSq > 9) {
        const tau = 3 / Math.sqrt(sumSq);
        tangents[i] = tau * a * slopes[i];
        tangents[i + 1] = tau * b * slopes[i];
      }
    }
  }

  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const seg = dx[i] / 3;
    const cp1x = pts[i].x + seg;
    const cp1y = pts[i].y + tangents[i] * seg;
    const cp2x = pts[i + 1].x - seg;
    const cp2y = pts[i + 1].y - tangents[i + 1] * seg;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${pts[i + 1].x.toFixed(2)} ${pts[i + 1].y.toFixed(2)}`;
  }
  return d;
}

function buildAreaPath(linePath: string, pts: XY[], baselineY: number): string {
  if (!linePath || pts.length === 0) return '';
  if (pts.length === 1) return '';
  const first = pts[0];
  const last = pts[pts.length - 1];
  return `${linePath} L ${last.x.toFixed(2)} ${baselineY.toFixed(2)} L ${first.x.toFixed(2)} ${baselineY.toFixed(2)} Z`;
}

export const CashflowPulseChart: React.FC<CashflowPulseChartProps> = ({
  points,
  openingBalance,
  currency,
  lang,
  todayIso,
  activeDay,
  onSelectDay,
}) => {
  const [chartMode, setChartMode] = useState<ChartMode>('flow');
  const svgRef = useRef<SVGSVGElement | null>(null);
  const uid = useId().replace(/:/g, '');

  const inspectedIndex = useMemo(() => {
    if (points.length === 0) return -1;
    if (activeDay) {
      const idx = points.findIndex((p) => p.day === activeDay);
      if (idx >= 0) return idx;
    }
    return points.length - 1;
  }, [points, activeDay]);

  const inspected = inspectedIndex >= 0 ? points[inspectedIndex] : null;
  const hasToday = points.some((p) => p.day === todayIso);

  // SVG coordinate system
  const VB_W = 420;
  const VB_H = 126;
  const PAD_L = 10;
  const PAD_R = 44;
  const PAD_T = 12;
  const PAD_B = 22;
  const PLOT_W = VB_W - PAD_L - PAD_R;
  const PLOT_H = VB_H - PAD_T - PAD_B;
  const BASE_Y = PAD_T + PLOT_H;

  const geometry = useMemo(() => {
    const n = points.length;
    if (n === 0) return null;

    const xFor = (i: number) =>
      n === 1 ? PAD_L + PLOT_W / 2 : PAD_L + (i / (n - 1)) * PLOT_W;

    // Flow mode geometry (0 -> maxFlow)
    const rawMaxFlow = Math.max(1, ...points.map((p) => Math.max(p.inflow, p.outflow)));
    const yFlow = (v: number) => BASE_Y - (Math.max(0, v) / rawMaxFlow) * PLOT_H;

    const inflowPts: XY[] = points.map((p, i) => ({ x: xFor(i), y: yFlow(p.inflow) }));
    const outflowPts: XY[] = points.map((p, i) => ({ x: xFor(i), y: yFlow(p.outflow) }));

    // Balance mode geometry (minBal -> maxBal with comfortable breathing margin)
    const balValues = [openingBalance, ...points.map((p) => p.balanceAfter)];
    const minRawBal = Math.min(...balValues);
    const maxRawBal = Math.max(...balValues);
    const span = maxRawBal - minRawBal;
    const pad = span > 0 ? span * 0.14 : Math.max(1, Math.abs(maxRawBal) * 0.15);
    const minBal = minRawBal - pad;
    const maxBal = maxRawBal + pad;
    const balRange = Math.max(1, maxBal - minBal);

    const yBal = (v: number) => BASE_Y - ((v - minBal) / balRange) * PLOT_H;
    const balancePts: XY[] = points.map((p, i) => ({ x: xFor(i), y: yBal(p.balanceAfter) }));
    const openingY = yBal(openingBalance);

    const inflowLine = buildMonotonePath(inflowPts);
    const outflowLine = buildMonotonePath(outflowPts);
    const balanceLine = buildMonotonePath(balancePts);

    const inflowArea = buildAreaPath(inflowLine, inflowPts, BASE_Y);
    const outflowArea = buildAreaPath(outflowLine, outflowPts, BASE_Y);
    const balanceArea = buildAreaPath(balanceLine, balancePts, BASE_Y);

    // Pick at most 5 evenly distributed X-axis tick indices
    const tickIndices: number[] = [];
    if (n <= 5) {
      for (let i = 0; i < n; i++) tickIndices.push(i);
    } else {
      const steps = 4;
      for (let s = 0; s <= steps; s++) {
        const idx = Math.round((s / steps) * (n - 1));
        if (!tickIndices.includes(idx)) tickIndices.push(idx);
      }
    }

    const lastBalance = points[n - 1].balanceAfter;
    const isBalancePositiveTrend = lastBalance >= openingBalance;

    return {
      xFor,
      rawMaxFlow,
      minBal,
      maxBal,
      openingY,
      inflowPts,
      outflowPts,
      balancePts,
      inflowLine,
      outflowLine,
      balanceLine,
      inflowArea,
      outflowArea,
      balanceArea,
      tickIndices,
      isBalancePositiveTrend,
    };
  }, [points, openingBalance, BASE_Y, PLOT_H, PLOT_W]);

  const handlePointerScrub = (clientX: number) => {
    if (!svgRef.current || points.length <= 1) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relSvgX = ((clientX - rect.left) / rect.width) * VB_W;
    const clamped = Math.max(PAD_L, Math.min(PAD_L + PLOT_W, relSvgX));
    const ratio = (clamped - PAD_L) / PLOT_W;
    const idx = Math.round(ratio * (points.length - 1));
    const target = points[Math.max(0, Math.min(points.length - 1, idx))];
    if (target && target.day !== activeDay) {
      onSelectDay(target.day);
    }
  };

  const activePointIn = geometry && inspectedIndex >= 0 ? geometry.inflowPts[inspectedIndex] : null;
  const activePointOut = geometry && inspectedIndex >= 0 ? geometry.outflowPts[inspectedIndex] : null;
  const activePointBal = geometry && inspectedIndex >= 0 ? geometry.balancePts[inspectedIndex] : null;
  const activeX = geometry && inspectedIndex >= 0 ? geometry.xFor(inspectedIndex) : null;

  const balanceStroke =
    geometry && !geometry.isBalancePositiveTrend && (inspected?.balanceAfter ?? 0) < 0
      ? '#E11D48'
      : '#0080EE';

  return (
    <div className="space-y-2 sm:space-y-2.5 min-w-0">
      {/* Header Row: Title + Count + Segmented Mode Switch (single compact row on mobile) */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <h3 className="text-xs sm:text-sm font-bold text-slate-900 truncate">
            <span className="sm:hidden">{lang === 'vi' ? 'Nhịp dòng tiền' : 'Cashflow'}</span>
            <span className="hidden sm:inline">{lang === 'vi' ? 'Nhịp dòng tiền trong kỳ' : 'Cycle Cashflow Pulse'}</span>
          </h3>
          {points.length > 0 && (
            <span className="text-[11px] sm:text-xs font-mono text-slate-500 tabular-nums shrink-0">
              · {points.length} {lang === 'vi' ? 'ngày' : 'd'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {hasToday && inspected?.day !== todayIso && (
            <button
              type="button"
              onClick={() => onSelectDay(todayIso)}
              className="hidden sm:inline-flex px-2 py-1 rounded-lg text-[11px] font-semibold text-brand hover:bg-brand/10 transition-colors whitespace-nowrap"
            >
              {lang === 'vi' ? 'Hôm nay' : 'Today'}
            </button>
          )}
          <div
            role="group"
            aria-label={lang === 'vi' ? 'Kiểu biểu đồ dòng tiền' : 'Cashflow chart style'}
            className="inline-flex items-center rounded-lg bg-slate-100 p-0.5 border border-slate-200/80"
          >
            <button
              type="button"
              onClick={() => setChartMode('flow')}
              aria-pressed={chartMode === 'flow'}
              className={`h-6 sm:h-7 px-2 rounded-md text-[10px] sm:text-[11px] font-semibold transition-colors whitespace-nowrap inline-flex items-center ${
                chartMode === 'flow'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {lang === 'vi' ? 'Thu / Chi' : 'In / Out'}
            </button>
            <button
              type="button"
              onClick={() => setChartMode('balance')}
              aria-pressed={chartMode === 'balance'}
              className={`h-6 sm:h-7 px-2 rounded-md text-[10px] sm:text-[11px] font-semibold transition-colors whitespace-nowrap inline-flex items-center ${
                chartMode === 'balance'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {lang === 'vi' ? 'Số dư' : 'Balance'}
            </button>
          </div>
        </div>
      </div>

      {/* Live Inspected Day Readout Strip (Quiet Hairline — No Heavy Box) */}
      {inspected ? (
        <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 text-[11px] sm:text-xs font-mono tabular-nums pb-1 border-b border-slate-100">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={
                inspected.day === todayIso
                  ? 'text-brand font-bold'
                  : 'text-slate-800 font-semibold'
              }
            >
              {inspected.day === todayIso
                ? `${lang === 'vi' ? 'Hôm nay' : 'Today'} (${formatShortDate(inspected.day)})`
                : formatDate(inspected.day)}
            </span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="text-slate-500">
              {inspected.txCount} {lang === 'vi' ? 'GD' : 'tx'}
            </span>
            {hasToday && inspected.day !== todayIso && (
              <button
                type="button"
                onClick={() => onSelectDay(todayIso)}
                className="sm:hidden ml-0.5 px-1.5 py-0.5 rounded bg-brand/10 text-brand text-[10px] font-sans font-semibold whitespace-nowrap"
              >
                {lang === 'vi' ? 'Hôm nay' : 'Today'}
              </button>
            )}
          </div>

          {chartMode === 'flow' ? (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold sm:font-bold">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                +{formatCurrency(inspected.inflow, currency)}
              </span>
              <span className="inline-flex items-center gap-1 text-brand font-semibold sm:font-bold">
                <span className="w-1.5 h-1.5 rounded-full bg-brand shrink-0" />
                -{formatCurrency(inspected.outflow, currency)}
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-slate-900 font-bold">
                {formatCurrency(inspected.balanceAfter, currency)}
              </span>
              <span
                className={`font-semibold ${
                  inspected.inflow - inspected.outflow >= 0 ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                ({formatCurrency(inspected.inflow - inspected.outflow, currency, true)})
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="text-xs text-slate-500">
          {lang === 'vi' ? 'Chưa có biến động tiền quỹ trong kỳ' : 'No pool cashflow entries yet'}
        </div>
      )}

      {/* Interactive Smooth Area Spline Chart */}
      {geometry && points.length > 0 ? (
        <div className="relative select-none pt-0.5">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${VB_W} ${VB_H}`}
            className="w-full h-[126px] overflow-visible touch-pan-y cursor-crosshair"
            role="img"
            aria-label={
              chartMode === 'flow'
                ? lang === 'vi'
                  ? 'Biểu đồ đường thu chi theo ngày'
                  : 'Daily inflow and outflow area chart'
                : lang === 'vi'
                  ? 'Biểu đồ đường số dư quỹ theo ngày'
                  : 'Daily cumulative pool balance chart'
            }
            onPointerMove={(e) => handlePointerScrub(e.clientX)}
            onPointerDown={(e) => handlePointerScrub(e.clientX)}
          >
            <defs>
              <linearGradient id={`inflow-grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10B981" stopOpacity="0.26" />
                <stop offset="100%" stopColor="#10B981" stopOpacity="0.01" />
              </linearGradient>
              <linearGradient id={`outflow-grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0080EE" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#0080EE" stopOpacity="0.01" />
              </linearGradient>
              <linearGradient id={`balance-grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={balanceStroke} stopOpacity="0.24" />
                <stop offset="100%" stopColor={balanceStroke} stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {/* Horizontal Gridlines + Y-Axis Labels */}
            {[0, 0.5, 1].map((frac) => {
              const y = PAD_T + PLOT_H * frac;
              const tickVal =
                chartMode === 'flow'
                  ? geometry.rawMaxFlow * (1 - frac)
                  : geometry.maxBal - (geometry.maxBal - geometry.minBal) * frac;
              return (
                <g key={frac}>
                  <line
                    x1={PAD_L}
                    x2={PAD_L + PLOT_W}
                    y1={y}
                    y2={y}
                    stroke={frac === 1 ? '#CBD5E1' : '#E2E8F0'}
                    strokeWidth={1}
                    strokeDasharray={frac === 1 ? undefined : '3 3'}
                  />
                  <text
                    x={VB_W - 2}
                    y={y + 3}
                    textAnchor="end"
                    className="fill-slate-400 font-mono"
                    style={{ fontSize: '9.5px' }}
                  >
                    {formatAxisTick(tickVal)}
                  </text>
                </g>
              );
            })}

            {/* Opening balance reference line in Balance mode */}
            {chartMode === 'balance' &&
              geometry.openingY >= PAD_T + 4 &&
              geometry.openingY <= BASE_Y - 4 && (
                <line
                  x1={PAD_L}
                  x2={PAD_L + PLOT_W}
                  y1={geometry.openingY}
                  y2={geometry.openingY}
                  stroke="#94A3B8"
                  strokeWidth={1}
                  strokeDasharray="2 3"
                  opacity={0.75}
                />
              )}

            {/* Series Area + Smooth Spline Stroke */}
            {chartMode === 'flow' ? (
              <>
                {points.length > 1 ? (
                  <>
                    <path d={geometry.inflowArea} fill={`url(#inflow-grad-${uid})`} />
                    <path d={geometry.outflowArea} fill={`url(#outflow-grad-${uid})`} />
                    <path
                      d={geometry.inflowLine}
                      fill="none"
                      stroke="#10B981"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d={geometry.outflowLine}
                      fill="none"
                      stroke="#0080EE"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </>
                ) : (
                  /* Single-day clean pulse stem so Day 1 looks crisp */
                  activePointIn &&
                  activePointOut && (
                    <>
                      <line
                        x1={activePointIn.x - 14}
                        x2={activePointIn.x - 14}
                        y1={BASE_Y}
                        y2={activePointIn.y}
                        stroke="#10B981"
                        strokeWidth={4}
                        strokeLinecap="round"
                      />
                      <line
                        x1={activePointOut.x + 14}
                        x2={activePointOut.x + 14}
                        y1={BASE_Y}
                        y2={activePointOut.y}
                        stroke="#0080EE"
                        strokeWidth={4}
                        strokeLinecap="round"
                      />
                    </>
                  )
                )}
              </>
            ) : (
              <>
                {points.length > 1 ? (
                  <>
                    <path d={geometry.balanceArea} fill={`url(#balance-grad-${uid})`} />
                    <path
                      d={geometry.balanceLine}
                      fill="none"
                      stroke={balanceStroke}
                      strokeWidth={2.25}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </>
                ) : (
                  activePointBal && (
                    <line
                      x1={PAD_L}
                      x2={PAD_L + PLOT_W}
                      y1={activePointBal.y}
                      y2={activePointBal.y}
                      stroke={balanceStroke}
                      strokeWidth={2}
                      strokeDasharray="4 4"
                    />
                  )
                )}
              </>
            )}

            {/* Vertical Crosshair & Highlighted Nodes for Inspected Day */}
            {activeX !== null && (
              <g>
                <line
                  x1={activeX}
                  x2={activeX}
                  y1={PAD_T}
                  y2={BASE_Y}
                  stroke="#94A3B8"
                  strokeWidth={1}
                  strokeDasharray="2.5 2.5"
                />

                {chartMode === 'flow' && points.length > 1 && activePointIn && activePointOut && (
                  <>
                    <circle cx={activePointIn.x} cy={activePointIn.y} r={7.5} fill="#10B981" fillOpacity={0.16} />
                    <circle
                      cx={activePointIn.x}
                      cy={activePointIn.y}
                      r={4}
                      fill="#10B981"
                      stroke="#FFFFFF"
                      strokeWidth={2}
                    />
                    <circle cx={activePointOut.x} cy={activePointOut.y} r={7.5} fill="#0080EE" fillOpacity={0.16} />
                    <circle
                      cx={activePointOut.x}
                      cy={activePointOut.y}
                      r={4}
                      fill="#0080EE"
                      stroke="#FFFFFF"
                      strokeWidth={2}
                    />
                  </>
                )}

                {chartMode === 'balance' && activePointBal && (
                  <>
                    <circle cx={activePointBal.x} cy={activePointBal.y} r={8} fill={balanceStroke} fillOpacity={0.16} />
                    <circle
                      cx={activePointBal.x}
                      cy={activePointBal.y}
                      r={4.2}
                      fill={balanceStroke}
                      stroke="#FFFFFF"
                      strokeWidth={2}
                    />
                  </>
                )}
              </g>
            )}

            {/* X-Axis Date Labels */}
            {geometry.tickIndices.map((idx) => {
              const p = points[idx];
              const x = geometry.xFor(idx);
              const isHighlighted = idx === inspectedIndex || p.day === todayIso;
              const anchor =
                points.length === 1
                  ? 'middle'
                  : idx === 0
                    ? 'start'
                    : idx === points.length - 1
                      ? 'end'
                      : 'middle';
              return (
                <text
                  key={p.day}
                  x={x}
                  y={VB_H - 4}
                  textAnchor={anchor}
                  className={`font-mono ${
                    isHighlighted ? 'fill-brand font-bold' : 'fill-slate-500 font-medium'
                  }`}
                  style={{ fontSize: '9.5px' }}
                >
                  {formatShortDate(p.day)}
                </text>
              );
            })}
          </svg>
        </div>
      ) : (
        <div className="h-[116px] rounded-2xl bg-slate-50 border border-dashed border-slate-200 flex items-center justify-center text-xs text-slate-500 px-3 text-center">
          {lang === 'vi' ? 'Ghi nhận giao dịch để xem biểu đồ dòng tiền' : 'Log transactions to visualize cashflow'}
        </div>
      )}
    </div>
  );
};
