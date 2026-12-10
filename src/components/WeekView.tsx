import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  Plus,
  X,
} from 'lucide-react';
import type { BoardState, Task } from '../types/kanban.ts';
import {
  formatDayHeader,
  formatShortDate,
  getActiveTasks,
  getProgressState,
  getTodayIso,
  getWeekDays,
  getWeekStartIso,
  isDoneColumn,
  isPlannedAfterDue,
  isTodoOrDoingColumn,
  shiftIsoDate,
} from '../utils/taskHelpers.ts';

interface WeekViewProps {
  board: BoardState;
  weekStartsOn: 'monday' | 'sunday';
  onSelectTask: (task: Task) => void;
  onSetPlannedFor: (taskId: string, plannedFor: string) => void;
}

export function WeekView({
  board,
  weekStartsOn,
  onSelectTask,
  onSetPlannedFor,
}: WeekViewProps) {
  const todayIso = getTodayIso();
  const [weekOffset, setWeekOffset] = useState(0);
  const [unscheduledOpen, setUnscheduledOpen] = useState(true);
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);

  // Mobile (<700px) single-day pager + Plan a card sheet + Move to day menu
  const [mobileDayIso, setMobileDayIso] = useState<string>(() => todayIso);
  const [planSheetOpen, setPlanSheetOpen] = useState(false);
  const [moveSheetTask, setMoveSheetTask] = useState<Task | null>(null);

  const weekStartIso = useMemo(
    () =>
      shiftIsoDate(getWeekStartIso(todayIso, weekStartsOn), weekOffset * 7),
    [todayIso, weekStartsOn, weekOffset]
  );

  const weekDays = useMemo(() => getWeekDays(weekStartIso), [weekStartIso]);
  const weekEndIso = weekDays[6]?.iso ?? weekStartIso;

  const colMap = useMemo(
    () => new Map(board.columns.map((c) => [c.id, c])),
    [board.columns]
  );

  const activeTasks = useMemo(() => getActiveTasks(board.tasks), [board.tasks]);

  const unscheduledTasks = useMemo(() => {
    return activeTasks
      .filter((t) => {
        if (t.plannedFor) return false;
        const col = colMap.get(t.columnId);
        return isTodoOrDoingColumn(col);
      })
      .sort((a, b) => {
        const da = a.dueDate || '9999-12-31';
        const db = b.dueDate || '9999-12-31';
        if (da !== db) return da.localeCompare(db);
        return a.order - b.order;
      });
  }, [activeTasks, colMap]);

  const tasksByDay = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const day of weekDays) {
      map.set(day.iso, []);
    }
    for (const t of activeTasks) {
      if (t.plannedFor && map.has(t.plannedFor)) {
        map.get(t.plannedFor)!.push(t);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        const aDone = isDoneColumn(colMap.get(a.columnId)) ? 1 : 0;
        const bDone = isDoneColumn(colMap.get(b.columnId)) ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        return a.order - b.order;
      });
    }
    return map;
  }, [activeTasks, weekDays, colMap]);

  const activeMobileDayTasks = useMemo(() => {
    return activeTasks
      .filter((t) => t.plannedFor === mobileDayIso)
      .sort((a, b) => {
        const aDone = isDoneColumn(colMap.get(a.columnId)) ? 1 : 0;
        const bDone = isDoneColumn(colMap.get(b.columnId)) ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        return a.order - b.order;
      });
  }, [activeTasks, mobileDayIso, colMap]);

  const handleDropOnDay = (dayIso: string) => {
    if (draggingTaskId) {
      onSetPlannedFor(draggingTaskId, dayIso);
    }
    setDraggingTaskId(null);
    setDragOverTarget(null);
  };

  const handleDropOnUnscheduled = () => {
    if (draggingTaskId) {
      onSetPlannedFor(draggingTaskId, '');
    }
    setDraggingTaskId(null);
    setDragOverTarget(null);
  };

  const renderCardItem = (task: Task, showMobileMenu = false) => {
    const isDone = isDoneColumn(colMap.get(task.columnId));
    const prog = getProgressState(task);
    const afterDue = isPlannedAfterDue(task.plannedFor, task.dueDate);

    return (
      <div
        key={task.id}
        draggable={!showMobileMenu}
        onDragStart={(e) => {
          setDraggingTaskId(task.id);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', task.id);
        }}
        onDragEnd={() => {
          setDraggingTaskId(null);
          setDragOverTarget(null);
        }}
        className={`rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-2 space-y-1 transition-colors ${
          isDone ? 'opacity-50 text-[var(--text-muted)]' : ''
        } ${!showMobileMenu ? 'cursor-grab active:cursor-grabbing hover:border-[var(--border-strong)]' : ''}`}
      >
        <div className="flex items-start justify-between gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => onSelectTask(task)}
            className={`text-left text-[13px] font-medium wrap-anywhere flex-1 min-w-0 hover:underline cursor-pointer ${
              isDone ? 'text-[var(--text-muted)] line-through' : 'text-[var(--text-primary)]'
            }`}
          >
            {task.title}
          </button>

          {showMobileMenu && (
            <button
              type="button"
              data-tap-target
              onClick={() => setMoveSheetTask(task)}
              aria-label={`Card actions for ${task.title}`}
              className="p-1 -mr-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
            >
              <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
            </button>
          )}
        </div>

        {(prog.hasChecklist || afterDue) && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
            {prog.hasChecklist && (
              <span className="text-[var(--text-secondary)]">
                {prog.done} of {prog.total}
              </span>
            )}
            {afterDue && (
              <span style={{ color: 'var(--accent)', opacity: 0.85 }}>
                After due date
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="w-full px-4 sm:px-6 py-6 space-y-5 overflow-x-hidden">
      {/* Header & Week Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
        <div className="min-w-0">
          <h1 className="text-[18px] font-medium text-[var(--text-primary)]">
            Week
          </h1>
          <p className="text-[12px] tabular-nums text-[var(--text-secondary)]">
            {formatShortDate(weekStartIso)} – {formatShortDate(weekEndIso)}
          </p>
        </div>

        {/* Desktop & Medium Week Navigation */}
        <div className="hidden min-[700px]:flex items-center gap-1.5 text-[12px]">
          <button
            type="button"
            onClick={() => setWeekOffset((o) => o - 1)}
            aria-label="Previous week"
            className="p-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={() => setWeekOffset(0)}
            className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
          >
            This week
          </button>
          <button
            type="button"
            onClick={() => setWeekOffset((o) => o + 1)}
            aria-label="Next week"
            className="p-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {/* Collapsible Unscheduled Section (Wide & Medium) */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setDragOverTarget('unscheduled');
        }}
        onDragLeave={() => {
          if (dragOverTarget === 'unscheduled') setDragOverTarget(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          handleDropOnUnscheduled();
        }}
        className={`hidden min-[700px]:block rounded-[6px] border bg-[var(--bg-card)] transition-colors ${
          dragOverTarget === 'unscheduled'
            ? 'border-[var(--border-strong)]'
            : 'border-[var(--border-hairline)]'
        }`}
      >
        <button
          type="button"
          onClick={() => setUnscheduledOpen((o) => !o)}
          aria-expanded={unscheduledOpen}
          className="w-full px-4 py-2.5 flex items-center justify-between text-[13px] font-medium text-[var(--text-primary)] cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <ChevronDown
              className={`w-4 h-4 text-[var(--text-secondary)] transition-transform ${
                unscheduledOpen ? 'rotate-0' : '-rotate-90'
              }`}
              strokeWidth={1.5}
            />
            <span>Unscheduled</span>
            <span className="text-[12px] font-normal tabular-nums text-[var(--text-secondary)]">
              {unscheduledTasks.length}
            </span>
          </span>
          <span className="text-[12px] font-normal text-[var(--text-secondary)]">
            Drag onto a day to plan
          </span>
        </button>

        {unscheduledOpen && (
          <div className="px-4 pb-3 pt-1 border-t border-[var(--border-hairline)]">
            {unscheduledTasks.length === 0 ? (
              <p className="text-[12px] text-[var(--text-secondary)] py-2">
                All To do and Doing cards have a planned day.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-2">
                {unscheduledTasks.map((t) => {
                  const prog = getProgressState(t);
                  return (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={(e) => {
                        setDraggingTaskId(t.id);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', t.id);
                      }}
                      onDragEnd={() => {
                        setDraggingTaskId(null);
                        setDragOverTarget(null);
                      }}
                      className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2.5 py-2 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing hover:border-[var(--border-strong)] min-w-0"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectTask(t)}
                        className="text-left text-[13px] text-[var(--text-primary)] truncate hover:underline cursor-pointer flex-1 min-w-0"
                      >
                        {t.title}
                      </button>
                      <div className="flex items-center gap-2 text-[11px] tabular-nums text-[var(--text-secondary)] shrink-0">
                        {prog.hasChecklist && (
                          <span>
                            {prog.done} of {prog.total}
                          </span>
                        )}
                        {t.dueDate && <span>{formatShortDate(t.dueDate)}</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Wide (>= 1024px): 7 Equal-Width Day Columns */}
      <div
        className="hidden lg:grid gap-3 w-full"
        style={{ gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }}
      >
        {weekDays.map((day) => {
          const dayTasks = tasksByDay.get(day.iso) ?? [];
          const isDropHere = dragOverTarget === day.iso;
          return (
            <div
              key={day.iso}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverTarget(day.iso);
              }}
              onDragLeave={() => {
                if (dragOverTarget === day.iso) setDragOverTarget(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                handleDropOnDay(day.iso);
              }}
              className={`min-w-0 min-h-[260px] rounded-[6px] border p-2.5 flex flex-col gap-2 transition-colors ${
                isDropHere
                  ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)]/50'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)]/30'
              }`}
            >
              <div className="flex items-center justify-between pb-1.5 border-b border-[var(--border-hairline)]">
                <span
                  className="text-[13px] font-medium tabular-nums"
                  style={day.isToday ? { color: 'var(--accent)' } : undefined}
                >
                  {day.label}
                </span>
                <span className="text-[11px] tabular-nums text-[var(--text-secondary)]">
                  {dayTasks.length}
                </span>
              </div>

              <div className="space-y-2 flex-1">
                {dayTasks.map((t) => renderCardItem(t, false))}
              </div>
            </div>
          );
        })}
      </div>

      {/* Medium (700px - 1023px): 7 Days Stacked Vertically as a List */}
      <div className="hidden min-[700px]:block lg:hidden space-y-3">
        {weekDays.map((day) => {
          const dayTasks = tasksByDay.get(day.iso) ?? [];
          const isDropHere = dragOverTarget === day.iso;
          return (
            <section
              key={day.iso}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverTarget(day.iso);
              }}
              onDragLeave={() => {
                if (dragOverTarget === day.iso) setDragOverTarget(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                handleDropOnDay(day.iso);
              }}
              className={`rounded-[6px] border bg-[var(--bg-card)] p-3 space-y-2 ${
                isDropHere
                  ? 'border-[var(--border-strong)]'
                  : 'border-[var(--border-hairline)]'
              }`}
            >
              <div className="flex items-center justify-between pb-1.5 border-b border-[var(--border-hairline)]">
                <span
                  className="text-[14px] font-medium tabular-nums"
                  style={day.isToday ? { color: 'var(--accent)' } : undefined}
                >
                  {day.label}
                </span>
                <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
                  {dayTasks.length} {dayTasks.length === 1 ? 'card' : 'cards'}
                </span>
              </div>

              {dayTasks.length === 0 ? (
                <p className="text-[12px] text-[var(--text-secondary)] py-1">
                  Nothing planned.
                </p>
              ) : (
                <div className="space-y-2">
                  {dayTasks.map((t) => renderCardItem(t, true))}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Phones (< 700px): Single Day at a Time + Pill + Plan a Card Sheet */}
      <div className="min-[700px]:hidden space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              data-tap-target
              onClick={() => setMobileDayIso((iso) => shiftIsoDate(iso, -1))}
              aria-label="Previous day"
              className="p-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" strokeWidth={1.5} />
            </button>

            <button
              type="button"
              data-tap-target
              onClick={() => setMobileDayIso(todayIso)}
              className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-1.5 text-[13px] font-medium tabular-nums cursor-pointer"
              style={
                mobileDayIso === todayIso
                  ? { color: 'var(--accent)' }
                  : { color: 'var(--text-primary)' }
              }
            >
              {formatDayHeader(mobileDayIso)}
            </button>

            <button
              type="button"
              data-tap-target
              onClick={() => setMobileDayIso((iso) => shiftIsoDate(iso, 1))}
              aria-label="Next day"
              className="p-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>

          <button
            type="button"
            data-tap-target
            onClick={() => setPlanSheetOpen(true)}
            className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Plan a card</span>
          </button>
        </div>

        {activeMobileDayTasks.length === 0 ? (
          <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 text-center space-y-2">
            <p className="text-[13px] text-[var(--text-secondary)]">
              Nothing planned for {formatDayHeader(mobileDayIso)}.
            </p>
            <button
              type="button"
              onClick={() => setPlanSheetOpen(true)}
              className="text-[13px] font-medium text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
            >
              Plan a card
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {activeMobileDayTasks.map((t) => renderCardItem(t, true))}
          </div>
        )}
      </div>

      {/* Sheet: Plan a card from Unscheduled (Phones) */}
      {planSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end min-[700px]:items-center justify-center bg-black/25 p-0 min-[700px]:p-4"
          onClick={() => setPlanSheetOpen(false)}
        >
          <div
            role="dialog"
            aria-label="Plan a card"
            onClick={(e) => e.stopPropagation()}
            className="w-full min-[700px]:max-w-md max-h-[80dvh] flex flex-col rounded-t-[10px] min-[700px]:rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between">
              <span className="text-[14px] font-medium text-[var(--text-primary)]">
                Plan for {formatDayHeader(mobileDayIso)}
              </span>
              <button
                type="button"
                data-tap-target
                onClick={() => setPlanSheetOpen(false)}
                aria-label="Close"
                className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)] px-4">
              {unscheduledTasks.length === 0 ? (
                <p className="py-6 text-[13px] text-[var(--text-secondary)]">
                  No unscheduled cards in To do or Doing.
                </p>
              ) : (
                unscheduledTasks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    data-tap-target
                    onClick={() => {
                      onSetPlannedFor(t.id, mobileDayIso);
                      setPlanSheetOpen(false);
                    }}
                    className="w-full py-3 text-left flex items-center justify-between gap-3 hover:bg-[var(--bg-subtle)]/40 cursor-pointer"
                  >
                    <span className="text-[14px] text-[var(--text-primary)] truncate">
                      {t.title}
                    </span>
                    {t.dueDate && (
                      <span className="text-[12px] tabular-nums text-[var(--text-secondary)] shrink-0">
                        {formatShortDate(t.dueDate)}
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Sheet: Move to day (Mobile & Medium card menu) */}
      {moveSheetTask && (
        <div
          className="fixed inset-0 z-50 flex items-end min-[700px]:items-center justify-center bg-black/25 p-0 min-[700px]:p-4"
          onClick={() => setMoveSheetTask(null)}
        >
          <div
            role="dialog"
            aria-label={`Move ${moveSheetTask.title} to day`}
            onClick={(e) => e.stopPropagation()}
            className="w-full min-[700px]:max-w-sm rounded-t-[10px] min-[700px]:rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                  Move to day
                </div>
                <div className="text-[12px] text-[var(--text-secondary)] truncate">
                  {moveSheetTask.title}
                </div>
              </div>
              <button
                type="button"
                data-tap-target
                onClick={() => setMoveSheetTask(null)}
                aria-label="Close"
                className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>

            <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
              {weekDays.map((day) => (
                <button
                  key={day.iso}
                  type="button"
                  data-tap-target
                  onClick={() => {
                    onSetPlannedFor(moveSheetTask.id, day.iso);
                    setMoveSheetTask(null);
                  }}
                  className="w-full py-2.5 text-left flex items-center justify-between text-[13px] hover:bg-[var(--bg-subtle)]/40 cursor-pointer"
                >
                  <span
                    className="font-medium tabular-nums"
                    style={day.isToday ? { color: 'var(--accent)' } : undefined}
                  >
                    {day.label}
                  </span>
                  {moveSheetTask.plannedFor === day.iso && (
                    <span className="text-[12px] text-[var(--text-secondary)]">
                      Current
                    </span>
                  )}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <input
                type="date"
                value={moveSheetTask.plannedFor ?? ''}
                onChange={(e) => {
                  onSetPlannedFor(moveSheetTask.id, e.target.value);
                  setMoveSheetTask(null);
                }}
                aria-label="Choose custom planned date"
                className="flex-1 rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              />
              {moveSheetTask.plannedFor && (
                <button
                  type="button"
                  onClick={() => {
                    onSetPlannedFor(moveSheetTask.id, '');
                    setMoveSheetTask(null);
                  }}
                  className="px-3 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-hairline)] cursor-pointer"
                >
                  Unschedule
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
