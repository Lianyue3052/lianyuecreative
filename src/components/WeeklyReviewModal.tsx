import { useMemo } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import type { BoardState, Task } from '../types/kanban.ts';
import {
  formatRelativeTime,
  getActiveTasks,
  getDueStatus,
  getEffectiveProgress,
  isDoneColumn,
} from '../utils/taskHelpers.ts';

interface WeeklyReviewModalProps {
  open: boolean;
  board: BoardState;
  onClose: () => void;
  onSelectTask: (task: Task) => void;
}

const THREE_DAYS_MS = 3 * 86_400_000;
const SEVEN_DAYS_MS = 7 * 86_400_000;

export function WeeklyReviewModal({
  open,
  board,
  onClose,
  onSelectTask,
}: WeeklyReviewModalProps) {
  const { movedEvents, stalledTasks, untouchedIdeas, completedCount } =
    useMemo(() => {
      const now = Date.now();
      const colMap = new Map(board.columns.map((c) => [c.id, c]));
      const activeTasks = getActiveTasks(board.tasks);

      const moved = board.transitionLog
        .filter((e) => now - e.timestamp <= SEVEN_DAYS_MS && !e.undone)
        .slice(0, 8);

      const stalled = activeTasks.filter((task) => {
        const col = colMap.get(task.columnId);
        if (isDoneColumn(col) || task.columnId === 'col-ideas') return false;
        const due = getDueStatus(task.dueDate, false);
        const stale = now - task.updatedAt >= THREE_DAYS_MS;
        return due === 'overdue' || stale || task.columnId === 'col-blocked';
      });

      const ideas = activeTasks
        .filter((task) => {
          const isIdeaCol =
            task.columnId === 'col-ideas' ||
            /idea/i.test(colMap.get(task.columnId)?.title ?? '');
          const untouchedTodo =
            task.columnId === 'col-todo' && getEffectiveProgress(task) === 0;
          return isIdeaCol || untouchedTodo;
        })
        .sort((a, b) => b.updatedAt - a.updatedAt);

      const doneTotal = activeTasks.filter((t) =>
        isDoneColumn(colMap.get(t.columnId))
      ).length;

      return {
        movedEvents: moved,
        stalledTasks: stalled,
        untouchedIdeas: ideas,
        completedCount: doneTotal,
      };
    }, [board]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/25"
        >
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Weekly review"
            className="w-full max-w-3xl max-h-[82dvh] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-6 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-4">
              <div>
                <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                  Weekly review
                </h2>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Recent transitions, stalled cards, and untouched ideas.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
                  {completedCount} completed
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close weekly review"
                  className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  <X className="w-4 h-4" strokeWidth={1.5} />
                </button>
              </div>
            </div>

            {/* Three Review Columns */}
            <div className="flex-1 overflow-y-auto kanban-scroll p-5 grid grid-cols-1 md:grid-cols-3 gap-5">
              {/* What moved */}
              <div className="space-y-3 min-w-0">
                <div className="flex items-baseline justify-between pb-2 border-b border-[var(--border-hairline)]">
                  <span className="text-[13px] font-medium text-[var(--text-primary)]">
                    What moved
                  </span>
                  <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
                    {movedEvents.length}
                  </span>
                </div>
                {movedEvents.length === 0 ? (
                  <p className="text-[12px] text-[var(--text-secondary)] py-4">
                    No transitions in the last 7 days.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {movedEvents.map((evt) => (
                      <div key={evt.id} className="py-2.5 text-[12px]">
                        <div className="font-medium text-[var(--text-primary)] truncate">
                          {evt.taskTitle}
                        </div>
                        <div className="text-[var(--text-secondary)] mt-0.5 wrap-anywhere">
                          {evt.summary}
                        </div>
                        <div className="text-[var(--text-secondary)] tabular-nums mt-0.5">
                          {formatRelativeTime(evt.timestamp)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* What stalled */}
              <div className="space-y-3 min-w-0">
                <div className="flex items-baseline justify-between pb-2 border-b border-[var(--border-hairline)]">
                  <span className="text-[13px] font-medium text-[var(--text-primary)]">
                    What stalled
                  </span>
                  <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
                    {stalledTasks.length}
                  </span>
                </div>
                {stalledTasks.length === 0 ? (
                  <p className="text-[12px] text-[var(--text-secondary)] py-4">
                    Nothing stalled right now.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {stalledTasks.map((task) => {
                      const col = board.columns.find(
                        (c) => c.id === task.columnId
                      );
                      const due = getDueStatus(task.dueDate, false);
                      return (
                        <button
                          key={task.id}
                          type="button"
                          onClick={() => {
                            onClose();
                            onSelectTask(task);
                          }}
                          className="w-full text-left py-2.5 hover:bg-[var(--bg-subtle)]/50 transition-colors cursor-pointer text-[12px]"
                        >
                          <div className="font-medium text-[var(--text-primary)] truncate">
                            {task.title}
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5 text-[var(--text-secondary)]">
                            <span>{col?.title}</span>
                            <span
                              className={
                                due === 'overdue'
                                  ? 'text-[var(--accent)] font-medium'
                                  : 'tabular-nums'
                              }
                            >
                              {due === 'overdue'
                                ? 'Overdue'
                                : `Updated ${formatRelativeTime(task.updatedAt)}`}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Untouched ideas */}
              <div className="space-y-3 min-w-0">
                <div className="flex items-baseline justify-between pb-2 border-b border-[var(--border-hairline)]">
                  <span className="text-[13px] font-medium text-[var(--text-primary)]">
                    Untouched ideas
                  </span>
                  <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
                    {untouchedIdeas.length}
                  </span>
                </div>
                {untouchedIdeas.length === 0 ? (
                  <p className="text-[12px] text-[var(--text-secondary)] py-4">
                    No untouched ideas waiting.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {untouchedIdeas.map((task) => (
                      <button
                        key={task.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          onSelectTask(task);
                        }}
                        className="w-full text-left py-2.5 hover:bg-[var(--bg-subtle)]/50 transition-colors cursor-pointer text-[12px]"
                      >
                        <div className="font-medium text-[var(--text-primary)] truncate">
                          {task.title}
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5 text-[var(--text-secondary)]">
                          <span>
                            {
                              board.columns.find((c) => c.id === task.columnId)
                                ?.title
                            }
                          </span>
                          <span className="tabular-nums">
                            Updated {formatRelativeTime(task.updatedAt)}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
