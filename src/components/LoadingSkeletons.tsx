import React from 'react';

export const WorkspaceDirectorySkeleton: React.FC = () => (
  <div className="space-y-4 sm:space-y-5 animate-pulse" aria-busy="true">
    {/* 1. Portfolio Hero Anchor (matches hero-obsidian in WorkspaceDirectoryView) */}
    <div className="hero-obsidian rounded-2xl sm:rounded-3xl p-4 sm:p-5 shadow-md">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="space-y-2.5 min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <div className="h-3.5 w-48 max-w-full rounded-md bg-white/25" />
            <div className="h-5 w-14 rounded-full bg-white/18" />
          </div>
          <div className="h-8 sm:h-9 w-52 max-w-full rounded-xl bg-white/30" />
          <div className="h-3.5 w-40 rounded-md bg-white/20" />
        </div>
        <div className="w-full grid grid-cols-2 sm:w-auto sm:flex items-center gap-2 pt-3 border-t border-white/15 sm:pt-0 sm:border-t-0 shrink-0">
          <div className="h-[40px] sm:h-[44px] sm:w-32 rounded-xl bg-white/18 border border-white/20" />
          <div className="h-[40px] sm:h-[44px] sm:w-36 rounded-xl bg-white/90" />
        </div>
      </div>
    </div>

    {/* 2. Controls Toolbar: Search + Filter Chips + View Toggle */}
    <div className="space-y-2.5">
      <div className="flex items-center gap-2">
        <div className="h-10 flex-1 rounded-xl bg-white border border-slate-200/90" />
        <div className="h-10 w-24 sm:w-32 rounded-xl bg-white border border-slate-200/90 shrink-0" />
      </div>
      <div className="flex items-center gap-1.5 overflow-hidden">
        <div className="h-8 w-28 rounded-full bg-slate-200/80 shrink-0" />
        <div className="h-8 w-20 rounded-full bg-white border border-slate-200/80 shrink-0" />
        <div className="h-8 w-20 rounded-full bg-white border border-slate-200/80 shrink-0" />
      </div>
    </div>

    {/* 3. Workspace Cards Grid */}
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="bg-white border border-slate-200/90 rounded-2xl p-4 space-y-3.5 shadow-xs"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="w-9 h-9 rounded-xl bg-slate-200/85 shrink-0" />
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="h-4 w-3/4 rounded-md bg-slate-200/90" />
                <div className="h-3 w-1/2 rounded-md bg-slate-200/70" />
              </div>
            </div>
            <div className="h-5 w-14 rounded-full bg-slate-100 shrink-0" />
          </div>
          <div className="space-y-1.5">
            <div className="h-6 w-36 rounded-lg bg-slate-200/90" />
            <div className="h-3 w-28 rounded-md bg-slate-200/70" />
          </div>
          <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
            <div className="flex gap-1.5">
              <div className="h-[34px] w-16 rounded-lg bg-sky-50 border border-sky-100" />
              <div className="h-[34px] w-16 rounded-lg bg-slate-100" />
            </div>
            <div className="h-4 w-10 rounded-md bg-slate-200/80" />
          </div>
        </div>
      ))}
    </div>
  </div>
);

export const WorkspaceOverviewSkeleton: React.FC = () => (
  <div className="space-y-5 animate-pulse" aria-busy="true">
    {/* 1. HERO 2-COLUMN SPLIT (matches OverviewView lg:col-span-7 + lg:col-span-5) */}
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
      <div className="lg:col-span-7 hero-mode-group rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4">
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2 min-w-0 flex-1">
              <div className="h-7 sm:h-8 w-52 max-w-full rounded-lg bg-white/30" />
              <div className="h-4 w-44 max-w-full rounded-full bg-white/20" />
            </div>
            <div className="h-7 w-28 rounded-full bg-white/18 shrink-0" />
          </div>
          <div className="space-y-2 pt-1">
            <div className="h-3.5 w-32 rounded-md bg-white/20" />
            <div className="h-10 sm:h-11 w-56 max-w-full rounded-xl bg-white/30" />
            <div className="h-3.5 w-48 rounded-md bg-white/20" />
          </div>
          <div className="grid grid-cols-2 gap-3 pt-1">
            <div className="h-12 rounded-xl bg-white/16" />
            <div className="h-12 rounded-xl bg-white/16" />
          </div>
        </div>
        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 pt-3 border-t border-white/20">
          <div className="h-[40px] sm:w-32 rounded-xl bg-white/85" />
          <div className="h-[40px] sm:w-28 rounded-xl bg-white/18" />
          <div className="col-span-2 sm:col-span-1 sm:ml-auto h-[40px] sm:w-24 rounded-xl bg-white/18" />
        </div>
      </div>

      {/* Right: Cashflow Pulse Chart & Purpose Funds Health */}
      <div className="lg:col-span-5 app-surface rounded-3xl p-3.5 sm:p-5 flex flex-col justify-between gap-3 sm:gap-4">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="h-4 w-36 rounded-md bg-slate-200/90" />
            <div className="h-7 w-28 rounded-lg bg-slate-100" />
          </div>
          <div className="h-36 sm:h-40 rounded-2xl bg-slate-100" />
        </div>
        <div className="pt-3.5 border-t border-slate-200/80 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="h-3.5 w-36 rounded-md bg-slate-200/85" />
            <div className="h-3 w-14 rounded-md bg-slate-200/70" />
          </div>
          <div className="space-y-2">
            <div className="h-3.5 w-full rounded-md bg-slate-100" />
            <div className="h-2 w-full rounded-full bg-slate-200/80" />
          </div>
        </div>
      </div>
    </section>

    {/* 2a. Mobile Compact KPI Strip (matches sm:hidden grid-cols-2) */}
    <section className="sm:hidden grid grid-cols-2 gap-2.5">
      {[0, 1].map((i) => (
        <div key={i} className="app-surface rounded-2xl p-3 flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-slate-200/80 shrink-0" />
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="h-3 w-14 rounded bg-slate-200/75" />
            <div className="h-4 w-20 rounded bg-slate-200/95" />
          </div>
        </div>
      ))}
    </section>

    {/* 2b. Tablet/Desktop 3-Column KPI Strip (matches hidden sm:grid sm:grid-cols-3) */}
    <section className="hidden sm:grid sm:grid-cols-3 gap-4">
      {[0, 1, 2].map((i) => (
        <div key={i} className="app-surface rounded-2xl p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-slate-200/80 shrink-0" />
          <div className="space-y-2 min-w-0 flex-1">
            <div className="h-3 w-20 rounded bg-slate-200/75" />
            <div className="h-5 w-28 rounded-md bg-slate-200/95" />
            <div className="h-2.5 w-24 rounded bg-slate-200/60" />
          </div>
        </div>
      ))}
    </section>

    {/* 3. Bottom 12-Col Grid (xl:col-span-7 + xl:col-span-5) */}
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
      <div className="xl:col-span-7 app-surface rounded-3xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200/80 flex items-center justify-between">
          <div className="space-y-1.5">
            <div className="h-4 w-44 rounded-md bg-slate-200/90" />
            <div className="h-3 w-56 max-w-full rounded-md bg-slate-200/65" />
          </div>
          <div className="h-4 w-16 rounded-md bg-slate-200/75" />
        </div>
        <div className="divide-y divide-slate-100">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="h-3.5 w-36 rounded bg-slate-200/85" />
                <div className="h-3 w-24 rounded bg-slate-200/60" />
              </div>
              <div className="h-4 w-24 rounded bg-slate-200/85 shrink-0" />
            </div>
          ))}
        </div>
      </div>

      <div className="xl:col-span-5 app-surface rounded-3xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200/80 flex items-center justify-between">
          <div className="h-4 w-36 rounded-md bg-slate-200/90" />
          <div className="h-4 w-14 rounded-md bg-slate-200/75" />
        </div>
        <div className="divide-y divide-slate-100">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="px-4 sm:px-5 py-3 flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="w-8 h-8 rounded-xl bg-slate-200/80 shrink-0" />
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="h-3.5 w-32 rounded bg-slate-200/85" />
                  <div className="h-2.5 w-20 rounded bg-slate-200/65" />
                </div>
              </div>
              <div className="h-4 w-20 rounded bg-slate-200/85 shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </div>
  </div>
);

export const ViewChunkSkeleton: React.FC = () => (
  <div className="space-y-4 animate-pulse" aria-busy="true">
    <div className="app-surface rounded-3xl p-4 sm:p-5 space-y-3">
      <div className="h-5 w-48 rounded-lg bg-slate-200/90" />
      <div className="h-3.5 w-72 max-w-full rounded-md bg-slate-200/70" />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
        <div className="h-24 rounded-2xl bg-slate-100" />
        <div className="h-24 rounded-2xl bg-slate-100" />
      </div>
    </div>
    <div className="app-surface rounded-3xl p-4 sm:p-5 space-y-3">
      <div className="h-4 w-36 rounded-md bg-slate-200/80" />
      <div className="h-14 rounded-2xl bg-slate-100" />
      <div className="h-14 rounded-2xl bg-slate-100" />
    </div>
  </div>
);

/**
 * Full-page Suspense shell matching AuthenticatedApp's exact sidebar (`252px`),
 * sticky top header (`h-14`), and centered `max-w-6xl` canvas so loading
 * the lazy AuthenticatedApp chunk produces zero layout shift.
 */
export const AppShellSkeleton: React.FC<{ hasWorkspaceHint?: boolean }> = ({
  hasWorkspaceHint = false,
}) => (
  <div className="min-h-screen flex flex-col lg:flex-row">
    {hasWorkspaceHint && (
      <aside className="hidden lg:flex lg:flex-col lg:w-[252px] lg:fixed lg:inset-y-0 bg-white/95 border-r border-slate-200/80 z-30 animate-pulse">
        <div className="h-14 px-4 border-b border-slate-200/80 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-200/80" />
            <div className="space-y-1">
              <div className="h-3.5 w-16 rounded bg-slate-200/90" />
              <div className="h-2.5 w-24 rounded bg-slate-200/65" />
            </div>
          </div>
          <div className="h-8 w-10 rounded-lg bg-slate-100 border border-slate-200/70" />
        </div>
        <div className="p-2.5 border-b border-slate-200/80 space-y-2">
          <div className="h-11 rounded-xl bg-slate-100" />
          <div className="h-9 rounded-xl bg-slate-100/80" />
        </div>
        <div className="flex-1 p-2.5 space-y-4">
          {[0, 1].map((g) => (
            <div key={g} className="space-y-1.5">
              <div className="mx-3 h-2.5 w-20 rounded bg-slate-200/65" />
              {[0, 1, 2, 3].map((item) => (
                <div key={item} className="h-[38px] mx-1 rounded-xl bg-slate-100/80" />
              ))}
            </div>
          ))}
        </div>
        <div className="p-2.5 border-t border-slate-200/90">
          <div className="h-11 rounded-xl bg-slate-100/80" />
        </div>
      </aside>
    )}

    <div className={`flex-1 ${hasWorkspaceHint ? 'lg:pl-[252px]' : ''} flex flex-col min-w-0`}>
      <header className="sticky top-0 z-20 h-14 bg-white/98 lg:bg-white/95 border-b border-slate-200/95 shadow-[0_1px_2px_rgba(15,23,42,0.04)] px-3.5 sm:px-4 lg:px-6 flex items-center">
        <div
          className={`w-full flex items-center justify-between gap-2 lg:gap-3 animate-pulse ${
            !hasWorkspaceHint ? 'max-w-6xl mx-auto' : ''
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1 lg:flex-initial">
            <div className={`${hasWorkspaceHint ? 'lg:hidden' : ''} w-7 h-7 rounded-lg bg-slate-200/85 shrink-0`} />
            <div
              className={`h-9 ${
                hasWorkspaceHint ? 'flex-1 max-w-[210px] lg:w-56' : 'w-40'
              } rounded-xl bg-slate-100 border border-slate-200/80`}
            />
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <div className="h-9 w-9 lg:w-24 rounded-xl bg-slate-100 border border-slate-200/80" />
            <div className="h-9 w-9 rounded-xl bg-slate-100 border border-slate-200/80" />
            {hasWorkspaceHint ? (
              <div className="hidden lg:block h-10 w-28 rounded-xl bg-brand/20" />
            ) : (
              <div className="hidden lg:block h-9 w-36 rounded-xl bg-slate-100 border border-slate-200/80" />
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 p-4 lg:p-6 pb-36 lg:pb-10 max-w-6xl w-full mx-auto">
        {hasWorkspaceHint ? <WorkspaceOverviewSkeleton /> : <WorkspaceDirectorySkeleton />}
      </main>
    </div>
  </div>
);
