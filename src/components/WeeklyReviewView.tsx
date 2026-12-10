import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import type { BoardState, Task } from '../types/kanban.ts';
import type {
  ActivityEvent,
  NoteItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  buildReviewNoteItem,
  computeWeeklyReviewSummary,
  isReviewNoteItem,
} from '../utils/overviewHelpers.ts';
import { formatShortDate } from '../utils/taskHelpers.ts';

interface WeeklyReviewViewProps {
  board: BoardState;
  events: ActivityEvent[];
  allItems: WorkspaceItem[];
  weekStartsOn: 'monday' | 'sunday';
  selectedReviewId?: string | null;
  onBackToOverview: () => void;
  onSelectTask: (task: Task) => void;
  onSaveReviewNote: (note: WorkspaceItem<NoteItemData>) => void;
  onDeleteReviewNote?: (itemId: string) => void;
}

export function WeeklyReviewView({
  board,
  events,
  allItems,
  weekStartsOn,
  selectedReviewId,
  onBackToOverview,
  onSelectTask,
  onSaveReviewNote,
  onDeleteReviewNote,
}: WeeklyReviewViewProps) {
  const [weekOffset, setWeekOffset] = useState(0);
  const [wentWell, setWentWell] = useState('');
  const [toChange, setToChange] = useState('');
  const [nextWeekFocus, setNextWeekFocus] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [expandedReviewId, setExpandedReviewId] = useState<string | null>(
    selectedReviewId ?? null
  );

  const summary = useMemo(
    () => computeWeeklyReviewSummary(board, events, weekOffset, weekStartsOn),
    [board, events, weekOffset, weekStartsOn]
  );

  const pastReviews = useMemo(
    () =>
      allItems
        .filter((i): i is WorkspaceItem<NoteItemData> => isReviewNoteItem(i))
        .sort((a, b) => b.createdAt - a.createdAt),
    [allItems]
  );

  const taskMap = useMemo(
    () => new Map(board.tasks.map((t) => [t.id, t])),
    [board.tasks]
  );

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const note = buildReviewNoteItem(summary, {
      wentWell,
      toChange,
      nextWeekFocus,
    });
    onSaveReviewNote(note);
    setWentWell('');
    setToChange('');
    setNextWeekFocus('');
    setExpandedReviewId(note.id);
    setSavedNotice(`Saved "${note.title}".`);
    window.setTimeout(() => setSavedNotice(null), 4000);
  };

  return (
    <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 py-6 space-y-8 min-w-0">
      {/* Header & Sub-navigation */}
      <header className="pb-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex items-center gap-4 text-[14px]"
          role="tablist"
          aria-label="Track views"
        >
          <button
            type="button"
            role="tab"
            aria-selected="false"
            onClick={onBackToOverview}
            className="pb-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
          >
            Overview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected="true"
            className="relative pb-1 font-medium text-[var(--text-primary)] cursor-pointer"
          >
            <span>Weekly review</span>
            <span
              aria-hidden="true"
              className="absolute left-0 right-0 bottom-0 h-[2px]"
              style={{ backgroundColor: 'var(--accent)' }}
            />
          </button>
        </div>

        {/* Week Selector */}
        <div className="flex items-center gap-2 text-[13px]">
          <button
            type="button"
            onClick={() => setWeekOffset((w) => w - 1)}
            aria-label="Previous week"
            className="p-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" strokeWidth={1.5} />
          </button>
          <span className="tabular-nums text-[var(--text-primary)] px-1">
            {summary.rangeLabel}
          </span>
          <button
            type="button"
            disabled={weekOffset >= 0}
            onClick={() => setWeekOffset((w) => Math.min(0, w + 1))}
            aria-label="Next week"
            className="p-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-35 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" strokeWidth={1.5} />
          </button>
          {weekOffset !== 0 && (
            <button
              type="button"
              onClick={() => setWeekOffset(0)}
              className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 ml-1 cursor-pointer"
            >
              This week
            </button>
          )}
        </div>
      </header>

      {/* Plain Weekly Lists */}
      <section aria-label="Week summary" className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-6">
        {/* Finished */}
        <div className="space-y-2 min-w-0">
          <div className="flex items-baseline justify-between pb-1.5 border-b border-[var(--border-hairline)]">
            <h2 className="text-[13px] font-medium text-[var(--text-primary)]">
              Finished
            </h2>
            <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
              {summary.finished.length}
            </span>
          </div>
          {summary.finished.length === 0 ? (
            <p className="text-[13px] text-[var(--text-secondary)] py-1">
              None this week.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]">
              {summary.finished.map(({ task }) => (
                <li key={task.id} className="py-2">
                  <button
                    type="button"
                    onClick={() => onSelectTask(task)}
                    className="text-[13px] text-[var(--text-primary)] hover:underline text-left cursor-pointer"
                  >
                    {task.title}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Moved forward */}
        <div className="space-y-2 min-w-0">
          <div className="flex items-baseline justify-between pb-1.5 border-b border-[var(--border-hairline)]">
            <h2 className="text-[13px] font-medium text-[var(--text-primary)]">
              Moved forward
            </h2>
            <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
              {summary.movedForward.length}
            </span>
          </div>
          {summary.movedForward.length === 0 ? (
            <p className="text-[13px] text-[var(--text-secondary)] py-1">
              No stage changes recorded this week.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]">
              {summary.movedForward.map((item, idx) => (
                <li
                  key={`${item.task.id}-${item.timestamp}-${idx}`}
                  className="py-2 flex items-baseline justify-between gap-2 text-[13px]"
                >
                  <button
                    type="button"
                    onClick={() => onSelectTask(item.task)}
                    className="text-[var(--text-primary)] hover:underline text-left truncate cursor-pointer min-w-0"
                  >
                    {item.task.title}
                  </button>
                  <span className="text-[12px] text-[var(--text-secondary)] shrink-0">
                    {item.fromStage} → {item.toStage}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Overdue */}
        <div className="space-y-2 min-w-0">
          <div className="flex items-baseline justify-between pb-1.5 border-b border-[var(--border-hairline)]">
            <h2 className="text-[13px] font-medium text-[var(--text-primary)]">
              Overdue
            </h2>
            <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
              {summary.overdue.length}
            </span>
          </div>
          {summary.overdue.length === 0 ? (
            <p className="text-[13px] text-[var(--text-secondary)] py-1">
              No overdue cards.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]">
              {summary.overdue.map((task) => (
                <li
                  key={task.id}
                  className="py-2 flex items-baseline justify-between gap-2 text-[13px]"
                >
                  <button
                    type="button"
                    onClick={() => onSelectTask(task)}
                    className="text-[var(--text-primary)] hover:underline text-left truncate cursor-pointer min-w-0"
                  >
                    {task.title}
                  </button>
                  <span className="text-[12px] tabular-nums text-[var(--accent)] shrink-0">
                    {formatShortDate(task.dueDate)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Stalled (7+ days) */}
        <div className="space-y-2 min-w-0">
          <div className="flex items-baseline justify-between pb-1.5 border-b border-[var(--border-hairline)]">
            <h2 className="text-[13px] font-medium text-[var(--text-primary)]">
              Stalled (7+ days)
            </h2>
            <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
              {summary.stalled.length}
            </span>
          </div>
          {summary.stalled.length === 0 ? (
            <p className="text-[13px] text-[var(--text-secondary)] py-1">
              No stalled cards.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]">
              {summary.stalled.map(({ task, columnTitle, daysIdle }) => (
                <li
                  key={task.id}
                  className="py-2 flex items-baseline justify-between gap-2 text-[13px]"
                >
                  <button
                    type="button"
                    onClick={() => onSelectTask(task)}
                    className="text-[var(--text-primary)] hover:underline text-left truncate cursor-pointer min-w-0"
                  >
                    {task.title}
                  </button>
                  <span className="text-[12px] tabular-nums text-[var(--text-secondary)] shrink-0">
                    {columnTitle} · {daysIdle}d
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Ideas untouched for 14+ days */}
        <div className="space-y-2 min-w-0 md:col-span-2">
          <div className="flex items-baseline justify-between pb-1.5 border-b border-[var(--border-hairline)]">
            <h2 className="text-[13px] font-medium text-[var(--text-primary)]">
              Ideas untouched (14+ days)
            </h2>
            <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
              {summary.untouchedIdeas.length}
            </span>
          </div>
          {summary.untouchedIdeas.length === 0 ? (
            <p className="text-[13px] text-[var(--text-secondary)] py-1">
              No untouched ideas over 14 days.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]">
              {summary.untouchedIdeas.map(({ task, columnTitle, daysIdle }) => (
                <li
                  key={task.id}
                  className="py-2 flex items-baseline justify-between gap-2 text-[13px]"
                >
                  <button
                    type="button"
                    onClick={() => onSelectTask(task)}
                    className="text-[var(--text-primary)] hover:underline text-left truncate cursor-pointer min-w-0"
                  >
                    {task.title}
                  </button>
                  <span className="text-[12px] tabular-nums text-[var(--text-secondary)] shrink-0">
                    {columnTitle} · {daysIdle}d
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Reflection Inputs & Save */}
      <section className="pt-6 border-t border-[var(--border-hairline)]">
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label
              htmlFor="review-went-well"
              className="block text-[13px] font-medium text-[var(--text-primary)] mb-1.5"
            >
              What went well
            </label>
            <textarea
              id="review-went-well"
              rows={3}
              value={wentWell}
              onChange={(e) => setWentWell(e.target.value)}
              placeholder="Write a brief note..."
              className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none resize-y"
            />
          </div>

          <div>
            <label
              htmlFor="review-what-to-change"
              className="block text-[13px] font-medium text-[var(--text-primary)] mb-1.5"
            >
              What to change
            </label>
            <textarea
              id="review-what-to-change"
              rows={3}
              value={toChange}
              onChange={(e) => setToChange(e.target.value)}
              placeholder="Write a brief note..."
              className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none resize-y"
            />
          </div>

          <div>
            <label
              htmlFor="review-focus-next"
              className="block text-[13px] font-medium text-[var(--text-primary)] mb-1.5"
            >
              Focus for next week
            </label>
            <textarea
              id="review-focus-next"
              rows={3}
              value={nextWeekFocus}
              onChange={(e) => setNextWeekFocus(e.target.value)}
              placeholder="Write a brief note..."
              className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none resize-y"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="px-4 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
            >
              Save
            </button>
            {savedNotice && (
              <span className="text-[12px] text-[var(--text-secondary)]">
                {savedNotice}
              </span>
            )}
          </div>
        </form>
      </section>

      {/* Past Reviews (newest first) */}
      <section className="pt-6 border-t border-[var(--border-hairline)] space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
            Past reviews
          </h2>
          <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
            {pastReviews.length}
          </span>
        </div>

        {pastReviews.length === 0 ? (
          <p className="text-[13px] text-[var(--text-secondary)]">
            No saved reviews yet.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)]">
            {pastReviews.map((review) => {
              const isOpen = expandedReviewId === review.id;
              const linkedCards = review.links
                .map((id) => taskMap.get(id))
                .filter((t): t is Task => Boolean(t));
              return (
                <div key={review.id} className="py-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedReviewId(isOpen ? null : review.id)
                      }
                      className="text-left text-[13px] font-medium text-[var(--text-primary)] hover:underline cursor-pointer min-w-0 truncate"
                    >
                      {review.title}
                    </button>
                    <div className="flex items-center gap-3 shrink-0 text-[12px] text-[var(--text-secondary)]">
                      <span className="tabular-nums">
                        {new Date(review.createdAt).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                        })}
                      </span>
                      {onDeleteReviewNote && (
                        <button
                          type="button"
                          onClick={() => onDeleteReviewNote(review.id)}
                          aria-label={`Delete ${review.title}`}
                          className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                      )}
                    </div>
                  </div>

                  {isOpen && (
                    <div className="space-y-3 pt-1">
                      <pre className="whitespace-pre-wrap font-sans text-[13px] text-[var(--text-secondary)] leading-relaxed">
                        {review.body}
                      </pre>
                      {linkedCards.length > 0 && (
                        <div className="text-[12px] text-[var(--text-secondary)] flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="text-[var(--text-muted)]">
                            Linked cards:
                          </span>
                          {linkedCards.map((card) => (
                            <button
                              key={card.id}
                              type="button"
                              onClick={() => onSelectTask(card)}
                              className="text-[var(--text-primary)] hover:underline cursor-pointer"
                            >
                              {card.title}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
