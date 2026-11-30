import React from 'react';

export const WorkspaceDirectorySkeleton: React.FC = () => (
  <div className="space-y-5 animate-pulse" aria-busy="true">
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="space-y-2">
        <div className="h-7 w-48 rounded-lg bg-slate-200/90" />
        <div className="h-4 w-72 max-w-full rounded-md bg-slate-200/70" />
      </div>
      <div className="h-11 w-36 rounded-xl bg-slate-200/90" />
    </div>

    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-4 shadow-xs"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="w-11 h-11 rounded-2xl bg-slate-200/80" />
            <div className="flex gap-1.5">
              <div className="h-5 w-16 rounded-full bg-slate-200/80" />
              <div className="h-5 w-10 rounded-full bg-slate-200/70" />
            </div>
          </div>
          <div className="space-y-2">
            <div className="h-5 w-3/4 rounded-md bg-slate-200/90" />
            <div className="h-3.5 w-1/2 rounded-md bg-slate-200/70" />
          </div>
          <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
            <div className="h-3.5 w-20 rounded-md bg-slate-200/70" />
            <div className="h-3.5 w-16 rounded-md bg-slate-200/80" />
          </div>
        </div>
      ))}
    </div>
  </div>
);

export const WorkspaceOverviewSkeleton: React.FC = () => (
  <div className="space-y-6 animate-pulse" aria-busy="true">
    {/* Hero Balance Card Skeleton */}
    <div className="hero-obsidian rounded-3xl p-5 sm:p-6 space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div className="h-4 w-44 rounded-md bg-white/25" />
        <div className="h-6 w-20 rounded-full bg-white/20" />
      </div>
      <div className="space-y-2">
        <div className="h-10 w-56 max-w-full rounded-xl bg-white/30" />
        <div className="h-3.5 w-40 rounded-md bg-white/20" />
      </div>
      <div className="h-2.5 w-full rounded-full bg-white/20" />
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
        <div className="h-11 rounded-xl bg-white/20" />
        <div className="h-11 rounded-xl bg-white/20" />
        <div className="hidden sm:block h-11 rounded-xl bg-white/15" />
      </div>
    </div>

    {/* Secondary KPI Row */}
    <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className={`bg-white border border-slate-200/90 rounded-2xl p-4 space-y-2.5 shadow-xs ${
            i === 2 ? 'col-span-2 lg:col-span-1' : ''
          }`}
        >
          <div className="h-3.5 w-24 rounded-md bg-slate-200/80" />
          <div className="h-6 w-32 rounded-lg bg-slate-200/90" />
          <div className="h-3 w-20 rounded-md bg-slate-200/60" />
        </div>
      ))}
    </div>

    {/* Chart & Recent List Skeleton */}
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-7 bg-white border border-slate-200/90 rounded-2xl p-5 space-y-4 shadow-xs">
        <div className="h-4 w-44 rounded-md bg-slate-200/90" />
        <div className="h-36 rounded-xl bg-slate-100" />
      </div>
      <div className="lg:col-span-5 bg-white border border-slate-200/90 rounded-2xl p-5 space-y-3 shadow-xs">
        <div className="h-4 w-36 rounded-md bg-slate-200/90" />
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="flex items-center justify-between py-1.5">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-slate-200/80" />
              <div className="space-y-1.5">
                <div className="h-3.5 w-28 rounded-md bg-slate-200/90" />
                <div className="h-2.5 w-20 rounded-md bg-slate-200/70" />
              </div>
            </div>
            <div className="h-4 w-20 rounded-md bg-slate-200/80" />
          </div>
        ))}
      </div>
    </div>
  </div>
);

export const ViewChunkSkeleton: React.FC = () => (
  <div className="space-y-4 animate-pulse" aria-busy="true">
    <div className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-3 shadow-xs">
      <div className="h-5 w-48 rounded-lg bg-slate-200/90" />
      <div className="h-3.5 w-72 max-w-full rounded-md bg-slate-200/70" />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
        <div className="h-24 rounded-xl bg-slate-100" />
        <div className="h-24 rounded-xl bg-slate-100" />
      </div>
    </div>
    <div className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-3 shadow-xs">
      <div className="h-4 w-36 rounded-md bg-slate-200/80" />
      <div className="h-14 rounded-xl bg-slate-100" />
      <div className="h-14 rounded-xl bg-slate-100" />
    </div>
  </div>
);
