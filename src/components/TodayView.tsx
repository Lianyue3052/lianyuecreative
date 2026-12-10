import { useMemo, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import type { BoardState, Task } from '../types/kanban.ts';
import type { DecisionItemData, WorkspaceItem } from '../types/workspace.ts';
import { isSundayToday } from '../utils/overviewHelpers.ts';
import {
  addDaysIso,
  formatShortDate,
  getActiveTasks,
  getTodayIso,
  isDoneColumn,
} from '../utils/taskHelpers.ts';

interface TodayViewProps {
  board: BoardState;
  sundayReviewReminder?: boolean;
  dueDecisions?: WorkspaceItem<DecisionItemData>[];
  onSelectTask: (task: Task) => void;
  onOpenDecision?: (decisionId: string) => void;
  onOpenNewTask: () => void;
  onJumpToWeek: () => void;
  onOpenWeeklyReview?: () => void;
  onUpdateTask: (taskId: string, patch: Partial<Task>) => void;
}

export function TodayView({
  board,
  sundayReviewReminder = false,
  dueDecisions = [],
  onSelectTask,
  onOpenDecision,
  onOpenNewTask,
  onJumpToWeek,
  onOpenWeeklyReview,
  onUpdateTask,
}: TodayViewProps) {
  const [showDone, setShowDone] = useState(false);
  const todayIso = getTodayIso();
  const tomorrowIso = addDaysIso(1);

  const colMap = useMemo(
    () => new Map(board.columns.map((c) => [c.id, c])),
    [board.columns]
  );

  const { overdueTasks, dueTodayTasks, plannedTodayTasks } = useMemo(() => {
    const active = getActiveTasks(board.tasks);
    const visible = showDone
      ? active
      : active.filter((t) => !isDoneColumn(colMap.get(t.columnId)));

    const overdue = visible
      .filter((t) => {
        const isDone = isDoneColumn(colMap.get(t.columnId));
        return !isDone && Boolean(t.dueDate && t.dueDate < todayIso);
      })
      .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));

    const dueToday = visible
      .filter((t) => t.dueDate === todayIso)
      .sort((a, b) => a.order - b.order);

    const plannedToday = visible
      .filter((t) => t.plannedFor === todayIso)
      .sort((a, b) => a.order - b.order);

    return {
      overdueTasks: overdue,
      dueTodayTasks: dueToday,
      plannedTodayTasks: plannedToday,
    };
  }, [board.tasks, colMap, showDone, todayIso]);

  const todayFormatted = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  const handleToggleSubtask = (task: Task, subtaskId: string) => {
    const nextSubtasks = task.subtasks.map((st) =>
      st.id === subtaskId ? { ...st, completed: !st.completed } : st
    );
    const doneCount = nextSubtasks.filter((s) => s.completed).length;
    const progress =
      nextSubtasks.length > 0
        ? Math.round((doneCount / nextSubtasks.length) * 100)
        : 0;
    onUpdateTask(task.id, {
      subtasks: nextSubtasks,
      progress,
      progressManual: false,
    });
  };

  const renderTaskRow = (task: Task) => {
    const isDone = isDoneColumn(colMap.get(task.columnId));
    const isOverdue = !isDone && Boolean(task.dueDate && task.dueDate < todayIso);

    return (
      <div
        key={task.id}
        className={`py-3 space-y-2 ${isDone ? 'opacity-55' : ''}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSelectTask(task)}
            className={`text-left text-[14px] font-medium hover:underline cursor-pointer min-w-0 flex-1 ${
              isDone
                ? 'text-[var(--text-muted)] line-through'
                : 'text-[var(--text-primary)]'
            }`}
          >
            {task.title}
          </button>

          <div className="flex items-center gap-3 shrink-0">
            {task.dueDate && (
              <span
                className={`text-[12px] tabular-nums ${
                  isOverdue
                    ? 'text-[var(--accent)] font-medium'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {formatShortDate(task.dueDate)}
              </span>
            )}

            <button
              type="button"
              onClick={() =>
                onUpdateTask(task.id, { plannedFor: tomorrowIso })
              }
              className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline cursor-pointer"
            >
              Plan for tomorrow
            </button>
          </div>
        </div>

        {task.subtasks.length > 0 && (
          <div className="pl-2 space-y-1">
            {task.subtasks.map((st) => (
              <label
                key={st.id}
                className="flex items-center gap-2 text-[13px] cursor-pointer select-none py-0.5"
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={st.completed}
                  onClick={() => handleToggleSubtask(task, st.id)}
                  className={`w-3.5 h-3.5 rounded-[4px] border flex items-center justify-center shrink-0 cursor-pointer ${
                    st.completed
                      ? 'bg-[var(--text-primary)] border-[var(--text-primary)] text-[var(--bg-card)]'
                      : 'border-[var(--border-strong)] bg-[var(--bg-page)]'
                  }`}
                >
                  {st.completed && <Check className="w-2.5 h-2.5" strokeWidth={2} />}
                </button>
                <span
                  className={
                    st.completed
                      ? 'line-through text-[var(--text-secondary)]'
                      : 'text-[var(--text-primary)]'
                  }
                >
                  {st.title}
                </span>
              </label>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderSection = (
    title: string,
    items: Task[],
    emptyNode?: React.ReactNode
  ) => (
    <section className="space-y-2">
      <div className="flex items-center justify-between pb-1.5 border-b border-[var(--border-hairline)]">
        <h2 className="text-[13px] font-medium text-[var(--text-primary)]">
          {title}
        </h2>
        <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
          {items.length}
        </span>
      </div>

      {items.length === 0 ? (
        emptyNode ?? (
          <p className="text-[13px] text-[var(--text-secondary)] py-2">
            None.
          </p>
        )
      ) : (
        <div className="divide-y divide-[var(--border-hairline)]">
          {items.map((t) => renderTaskRow(t))}
        </div>
      )}
    </section>
  );

  const nothingAtAll =
    overdueTasks.length === 0 &&
    dueTodayTasks.length === 0 &&
    plannedTodayTasks.length === 0;

  return (
    <div className="max-w-3xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header */}
      <header className="pb-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[12px] text-[var(--text-secondary)]">
            {todayFormatted}
          </p>
          <h1 className="text-[20px] font-medium text-[var(--text-primary)] mt-0.5">
            Today
          </h1>
        </div>

        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showDone}
              onChange={(e) => setShowDone(e.target.checked)}
              className="accent-[var(--text-primary)] w-3.5 h-3.5 cursor-pointer"
            />
            <span>Show done</span>
          </label>

          <button
            type="button"
            onClick={onOpenNewTask}
            className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" strokeWidth={1.5} />
            <span>New card</span>
          </button>
        </div>
      </header>

      {sundayReviewReminder && isSundayToday() && onOpenWeeklyReview && (
        <div className="text-[13px] text-[var(--text-secondary)]">
          <span>Sunday — time for your </span>
          <button
            type="button"
            onClick={onOpenWeeklyReview}
            className="text-[var(--text-primary)] underline underline-offset-2 hover:text-[var(--accent)] cursor-pointer"
          >
            Weekly review
          </button>
          <span>.</span>
        </div>
      )}

      {dueDecisions.length > 0 && (
        <div className="space-y-1">
          {dueDecisions.map((decision) => (
            <div
              key={decision.id}
              className="text-[13px] text-[var(--text-secondary)]"
            >
              <span>Review: </span>
              <button
                type="button"
                onClick={() => onOpenDecision?.(decision.id)}
                className="text-[var(--text-primary)] underline underline-offset-2 hover:text-[var(--accent)] cursor-pointer"
              >
                {decision.title}
              </button>
            </div>
          ))}
        </div>
      )}

      {nothingAtAll ? (
        <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 text-center space-y-3">
          <p className="text-[14px] text-[var(--text-primary)]">
            Nothing planned for today. Pick a card from Unscheduled.
          </p>
          <button
            type="button"
            onClick={onJumpToWeek}
            className="px-3.5 py-1.5 rounded-[6px] text-[13px] font-medium border border-[var(--border-hairline)] bg-[var(--bg-page)] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
          >
            Open Week
          </button>
        </div>
      ) : (
        <div className="space-y-7">
          {overdueTasks.length > 0 && renderSection('Overdue', overdueTasks)}

          {renderSection(
            'Due today',
            dueTodayTasks,
            <p className="text-[13px] text-[var(--text-secondary)] py-2">
              Nothing due today.
            </p>
          )}

          {renderSection(
            'Planned today',
            plannedTodayTasks,
            <div className="py-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] text-[var(--text-secondary)]">
                Nothing planned for today. Pick a card from Unscheduled.
              </p>
              <button
                type="button"
                onClick={onJumpToWeek}
                className="text-[13px] font-medium text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
              >
                Open Week
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
