import { useMemo, useState } from 'react';
import type { BoardState } from '../types/kanban.ts';
import type {
  ActivityEvent,
  ProductionItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  computeActivityGrid,
  computeOverviewNumbers,
  computeWeeklyCompletionBars,
  type ActivityGridCell,
} from '../utils/overviewHelpers.ts';
import {
  getProductionProgress,
  normalizeProductionData,
} from '../utils/pipelineHelpers.ts';
import type { TopFailureSummary } from '../utils/recipeFailureHelpers.ts';
import { formatFullDate, formatShortDate } from '../utils/taskHelpers.ts';

interface OverviewViewProps {
  board: BoardState;
  events: ActivityEvent[];
  trackingSince: string;
  weekStartsOn: 'monday' | 'sunday';
  focusTimerEnabled: boolean;
  productions?: WorkspaceItem<ProductionItemData>[];
  onOpenProduction?: (productionId: string) => void;
  topFailures?: TopFailureSummary[];
  onOpenFailure?: (failureId: string) => void;
  onOpenReview: () => void;
}

const LEVEL_STYLES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'var(--bg-subtle)',
  1: 'color-mix(in srgb, var(--text-primary) 18%, var(--bg-subtle))',
  2: 'color-mix(in srgb, var(--text-primary) 38%, var(--bg-subtle))',
  3: 'color-mix(in srgb, var(--text-primary) 62%, var(--bg-subtle))',
  4: 'color-mix(in srgb, var(--text-primary) 86%, var(--bg-subtle))',
};

export function OverviewView({
  board,
  events,
  trackingSince,
  weekStartsOn,
  focusTimerEnabled,
  productions = [],
  onOpenProduction,
  topFailures = [],
  onOpenFailure,
  onOpenReview,
}: OverviewViewProps) {
  const [barsAsTable, setBarsAsTable] = useState(false);
  const [gridAsTable, setGridAsTable] = useState(false);
  const [selectedCell, setSelectedCell] = useState<ActivityGridCell | null>(null);

  const numbers = useMemo(
    () => computeOverviewNumbers(board, events, trackingSince, weekStartsOn),
    [board, events, trackingSince, weekStartsOn]
  );

  const weeklyBars = useMemo(
    () => computeWeeklyCompletionBars(events, weekStartsOn, 8),
    [events, weekStartsOn]
  );

  const activityWeeks = useMemo(
    () => computeActivityGrid(events, weekStartsOn, 12),
    [events, weekStartsOn]
  );

  const maxBarCount = Math.max(1, ...weeklyBars.map((b) => b.count));

  const activeProductionsInProgress = useMemo(() => {
    return productions
      .filter((prod) => {
        if (prod.archivedAt !== null) return false;
        const data = normalizeProductionData(prod.data);
        const prog = getProductionProgress(data.stages);
        return !prog.isComplete;
      })
      .map((prod) => {
        const data = normalizeProductionData(prod.data);
        const prog = getProductionProgress(data.stages);
        return { prod, kind: data.kind, prog };
      });
  }, [productions]);

  const dayRowLabels =
    weekStartsOn === 'sunday'
      ? ['S', 'M', 'T', 'W', 'T', 'F', 'S']
      : ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-10 min-w-0">
      {/* Header & Sub-navigation */}
      <header className="pb-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-4 text-[14px]" role="tablist" aria-label="Track views">
            <button
              type="button"
              role="tab"
              aria-selected="true"
              className="relative pb-1 font-medium text-[var(--text-primary)] cursor-pointer"
            >
              <span>Overview</span>
              <span
                aria-hidden="true"
                className="absolute left-0 right-0 bottom-0 h-[2px]"
                style={{ backgroundColor: 'var(--accent)' }}
              />
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="false"
              onClick={onOpenReview}
              className="pb-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              Weekly review
            </button>
          </div>
        </div>

        <p className="text-[12px] text-[var(--text-muted)] tabular-nums">
          Tracking since {formatShortDate(trackingSince)}
        </p>
      </header>

      {/* Part 2: Plain Numbers */}
      <section aria-label="Key numbers">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-8 gap-y-7">
          {/* 1. Done this week */}
          <div className="space-y-1 min-w-0">
            <div className="text-[28px] font-medium leading-tight tabular-nums text-[var(--text-primary)]">
              {numbers.doneThisWeek}
            </div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Done this week
            </div>
            <div className="text-[12px] text-[var(--text-secondary)]">
              {numbers.doneComparisonText}
            </div>
          </div>

          {/* 2. On time rate */}
          <div className="space-y-1 min-w-0">
            <div className="text-[28px] font-medium leading-tight tabular-nums text-[var(--text-primary)]">
              {numbers.onTimeRatePct !== null ? `${numbers.onTimeRatePct}%` : '—'}
            </div>
            <div className="text-[12px] text-[var(--text-muted)]">
              On time rate (30 days)
            </div>
            {numbers.onTimeRatePct === null && (
              <div className="text-[12px] text-[var(--text-secondary)]">
                Needs 3+ completed cards with a due date
              </div>
            )}
          </div>

          {/* 3. Average days created to done */}
          <div className="space-y-1 min-w-0">
            <div className="text-[28px] font-medium leading-tight tabular-nums text-[var(--text-primary)]">
              {numbers.avgCycleDays !== null ? `${numbers.avgCycleDays}d` : '—'}
            </div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Average days to done (30 days)
            </div>
          </div>

          {/* 4. Overdue now and due in next 7 days */}
          <div className="space-y-1 min-w-0">
            <div className="text-[28px] font-medium leading-tight tabular-nums text-[var(--text-primary)]">
              <span>{numbers.overdueNow}</span>
              <span className="text-[var(--text-muted)] mx-1.5 font-normal">/</span>
              <span>{numbers.dueNext7Days}</span>
            </div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Overdue / Due next 7 days
            </div>
          </div>

          {/* 5. Doing now vs column limit */}
          <div className="space-y-1 min-w-0">
            <div className="text-[28px] font-medium leading-tight tabular-nums text-[var(--text-primary)]">
              {numbers.doingLimit !== null
                ? `${numbers.doingCount} / ${numbers.doingLimit}`
                : numbers.doingCount}
            </div>
            <div className="text-[12px] text-[var(--text-muted)]">
              {numbers.doingColumnTitle} now
              {numbers.doingLimit !== null ? ` (limit ${numbers.doingLimit})` : ''}
            </div>
          </div>

          {/* 6. Streak */}
          <div className="space-y-1 min-w-0">
            <div className="text-[28px] font-medium leading-tight tabular-nums text-[var(--text-primary)]">
              {numbers.streakDays !== null
                ? `${numbers.streakDays} ${numbers.streakDays === 1 ? 'day' : 'days'}`
                : '—'}
            </div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Streak
            </div>
          </div>

          {/* 7. Focus minutes this week (shown when focus timer enabled or study/focus logs exist) */}
          {(focusTimerEnabled || numbers.focusMinutesThisWeek > 0) && (
            <div className="space-y-1 min-w-0">
              <div className="text-[28px] font-medium leading-tight tabular-nums text-[var(--text-primary)]">
                {numbers.focusMinutesThisWeek} min
              </div>
              <div className="text-[12px] text-[var(--text-muted)]">
                Focus minutes this week
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Part 3.1: Cards finished per week (last 8 weeks) */}
      <section className="pt-6 border-t border-[var(--border-hairline)] space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
              Cards finished per week
            </h2>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Last 8 weeks
            </p>
          </div>
          <button
            type="button"
            onClick={() => setBarsAsTable((p) => !p)}
            className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
          >
            {barsAsTable ? 'View as chart' : 'View as table'}
          </button>
        </div>

        {barsAsTable ? (
          <div className="w-full">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)] font-normal">
                  <th className="py-2 pr-3 font-normal">Week</th>
                  <th className="py-2 pr-3 font-normal">Range</th>
                  <th className="py-2 text-right font-normal">Finished</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {weeklyBars.map((bucket) => (
                  <tr key={bucket.weekStartIso}>
                    <td
                      className={`py-2 pr-3 tabular-nums ${
                        bucket.isCurrent
                          ? 'font-medium text-[var(--accent)]'
                          : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {bucket.isCurrent ? 'This week' : bucket.label}
                    </td>
                    <td className="py-2 pr-3 text-[var(--text-secondary)] tabular-nums">
                      {bucket.rangeLabel}
                    </td>
                    <td className="py-2 text-right tabular-nums text-[var(--text-primary)]">
                      {bucket.count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="space-y-2">
            <div
              role="img"
              aria-label="Bar chart of cards finished per week over the last 8 weeks"
              className="grid grid-cols-8 gap-1.5 sm:gap-3 items-end h-40 pt-5 border-b border-[var(--border-hairline)] pb-1"
            >
              {weeklyBars.map((bucket) => {
                const heightPct =
                  bucket.count > 0
                    ? Math.max(8, Math.round((bucket.count / maxBarCount) * 100))
                    : 0;
                return (
                  <div
                    key={bucket.weekStartIso}
                    title={`${bucket.rangeLabel}: ${bucket.count} ${
                      bucket.count === 1 ? 'card' : 'cards'
                    }`}
                    className="h-full flex flex-col items-center justify-end gap-1 min-w-0"
                  >
                    <span className="text-[11px] tabular-nums text-[var(--text-secondary)]">
                      {bucket.count > 0 ? bucket.count : ''}
                    </span>
                    <div className="w-full flex-1 flex items-end justify-center">
                      {bucket.count > 0 ? (
                        <div
                          className="w-full max-w-[36px] rounded-t-[2px]"
                          style={{
                            height: `${heightPct}%`,
                            backgroundColor: bucket.isCurrent
                              ? 'var(--accent)'
                              : 'var(--border-strong)',
                          }}
                        />
                      ) : (
                        <div className="w-full max-w-[36px] h-[2px] bg-[var(--border-hairline)]" />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-8 gap-1.5 sm:gap-3 text-center">
              {weeklyBars.map((bucket, idx) => (
                <div
                  key={bucket.weekStartIso}
                  className={`text-[11px] tabular-nums truncate ${
                    bucket.isCurrent
                      ? 'font-medium text-[var(--accent)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  <span className={idx % 2 === 1 && !bucket.isCurrent ? 'hidden sm:inline' : ''}>
                    {bucket.isCurrent ? 'Now' : bucket.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Part 3.2: Activity Grid (12 weeks wide, 8 medium, 4 phones) */}
      <section className="pt-6 border-t border-[var(--border-hairline)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
              Activity
            </h2>
            <p className="text-[12px] text-[var(--text-secondary)]">
              {selectedCell
                ? `${formatFullDate(selectedCell.dateIso)} · ${selectedCell.count} ${
                    selectedCell.count === 1 ? 'event' : 'events'
                  }`
                : 'Hover or tap a day to see event count'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setGridAsTable((p) => !p)}
            className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
          >
            {gridAsTable ? 'View as chart' : 'View as table'}
          </button>
        </div>

        {gridAsTable ? (
          <div className="w-full">
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                  <th className="py-2 pr-2 font-normal">Week</th>
                  {dayRowLabels.map((lbl, idx) => (
                    <th key={idx} className="py-2 text-center font-normal">
                      {lbl}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {activityWeeks.map((week, wIdx) => {
                  const responsiveRowClass =
                    wIdx < 4
                      ? 'hidden min-[1024px]:table-row'
                      : wIdx < 8
                      ? 'hidden min-[700px]:table-row'
                      : '';
                  return (
                    <tr key={week.weekStartIso} className={responsiveRowClass}>
                      <td className="py-1.5 pr-2 text-[var(--text-secondary)] tabular-nums whitespace-nowrap">
                        {week.label}
                      </td>
                      {week.days.map((day) => (
                        <td
                          key={day.dateIso}
                          title={`${formatFullDate(day.dateIso)}: ${day.count}`}
                          className={`py-1.5 text-center tabular-nums ${
                            day.isToday
                              ? 'font-medium text-[var(--accent)]'
                              : day.count > 0
                              ? 'text-[var(--text-primary)]'
                              : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {day.isFuture ? '' : day.count}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-start gap-2 w-full">
              {/* Day-of-week labels */}
              <div className="grid grid-rows-7 gap-1.5 shrink-0 pt-0.5">
                {dayRowLabels.map((lbl, idx) => (
                  <span
                    key={idx}
                    className="h-4 sm:h-5 flex items-center text-[10px] text-[var(--text-muted)] leading-none"
                  >
                    {idx % 2 === 0 ? lbl : ''}
                  </span>
                ))}
              </div>

              {/* Week columns: 4 on phone, 8 on medium, 12 on wide */}
              <div className="flex-1 min-w-0 grid grid-cols-4 min-[700px]:grid-cols-8 min-[1024px]:grid-cols-12 gap-1.5">
                {activityWeeks.map((week, wIdx) => {
                  const responsiveColClass =
                    wIdx < 4
                      ? 'hidden min-[1024px]:grid'
                      : wIdx < 8
                      ? 'hidden min-[700px]:grid'
                      : 'grid';
                  return (
                    <div
                      key={week.weekStartIso}
                      className={`${responsiveColClass} grid-rows-7 gap-1.5 min-w-0`}
                    >
                      {week.days.map((day) => (
                        <button
                          key={day.dateIso}
                          type="button"
                          disabled={day.isFuture}
                          onMouseEnter={() => setSelectedCell(day)}
                          onFocus={() => setSelectedCell(day)}
                          onClick={() => setSelectedCell(day)}
                          title={`${formatFullDate(day.dateIso)} · ${day.count} ${
                            day.count === 1 ? 'event' : 'events'
                          }`}
                          aria-label={`${formatFullDate(day.dateIso)}: ${day.count} ${
                            day.count === 1 ? 'event' : 'events'
                          }`}
                          className={`w-full h-4 sm:h-5 rounded-[2px] transition-opacity ${
                            day.isFuture ? 'opacity-20 cursor-default' : 'cursor-pointer'
                          }`}
                          style={{
                            backgroundColor: LEVEL_STYLES[day.level],
                            ...(day.isToday
                              ? {
                                  outline: '1.5px solid var(--accent)',
                                  outlineOffset: '1px',
                                }
                              : {}),
                          }}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Quiet Neutral Level Key */}
            <div className="flex items-center justify-end gap-1.5 text-[11px] text-[var(--text-muted)]">
              <span>Less</span>
              {([0, 1, 2, 3, 4] as const).map((lvl) => (
                <span
                  key={lvl}
                  aria-hidden="true"
                  className="w-3 h-3 rounded-[2px]"
                  style={{ backgroundColor: LEVEL_STYLES[lvl] }}
                />
              ))}
              <span>More</span>
            </div>
          </div>
        )}
      </section>

      {/* Part 6: Productions in progress */}
      <section aria-label="Productions in progress" className="space-y-3">
        <div className="text-[13px] font-medium text-[var(--text-primary)]">
          Productions in progress
        </div>
        {activeProductionsInProgress.length === 0 ? (
          <p className="py-3 border-y border-[var(--border-hairline)] text-[13px] text-[var(--text-secondary)]">
            No productions in progress.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
            {activeProductionsInProgress.map(({ prod, kind, prog }) => (
              <button
                key={prod.id}
                type="button"
                onClick={() => onOpenProduction?.(prod.id)}
                className="w-full py-3 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1 sm:gap-4 text-left hover:bg-[var(--bg-subtle)]/40 transition-colors cursor-pointer"
              >
                <div className="min-w-0 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                  <span className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                    {prod.title}
                  </span>
                  {kind && (
                    <span className="text-[12px] text-[var(--text-muted)]">
                      {kind}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 text-[12px] text-[var(--text-secondary)] shrink-0">
                  <span>{prog.currentStageTitle}</span>
                  <span className="tabular-nums text-[var(--text-muted)]">
                    {prog.stageCountLabel}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Most common failures (last 30 days) */}
      <section aria-label="Most common failures" className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[13px] font-medium text-[var(--text-primary)]">
            Most common failures
          </span>
          <span className="text-[12px] text-[var(--text-muted)]">
            Last 30 days
          </span>
        </div>
        {topFailures.length === 0 ? (
          <p className="py-3 border-y border-[var(--border-hairline)] text-[13px] text-[var(--text-secondary)]">
            No failures recorded in the last 30 days.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
            {topFailures.map((entry) => (
              <button
                key={entry.failure.id}
                type="button"
                onClick={() => onOpenFailure?.(entry.failure.id)}
                className="w-full py-2.5 flex items-baseline justify-between gap-4 text-left hover:bg-[var(--bg-subtle)]/40 transition-colors cursor-pointer"
              >
                <span className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                  {entry.name}
                </span>
                <span className="text-[12px] text-[var(--text-secondary)] tabular-nums shrink-0">
                  {entry.count} {entry.count === 1 ? 'time' : 'times'}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
