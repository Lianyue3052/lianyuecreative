import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, MoreHorizontal, Plus } from 'lucide-react';
import type { HabitItemData, WorkspaceItem } from '../types/workspace.ts';
import {
  clampTargetDays,
  computeHabit12WeekGrid,
  computeHabitStreak,
  createBlankHabitItem,
  getHabitLast7Days,
  getHabitWeekProgress,
  isHabitItem,
} from '../utils/habitHelpers.ts';
import { formatFullDate, getTodayIso } from '../utils/taskHelpers.ts';

interface HabitsViewProps {
  allItems: WorkspaceItem[];
  weekStartsOn?: 'monday' | 'sunday';
  newHabitSignal?: number;
  onUpsertItem: (item: WorkspaceItem, options?: { skipUndo?: boolean }) => void;
  onArchiveItem: (itemId: string) => void;
  onRestoreItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onToggleCompletion: (habitId: string, dateIso: string) => void;
}

export function HabitsView({
  allItems,
  weekStartsOn = 'monday',
  newHabitSignal = 0,
  onUpsertItem,
  onArchiveItem,
  onRestoreItem,
  onDeleteForeverItem,
  onToggleCompletion,
}: HabitsViewProps) {
  const todayIso = getTodayIso();
  const last7Days = useMemo(() => getHabitLast7Days(todayIso), [todayIso]);

  const [addingNew, setAddingNew] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newTarget, setNewTarget] = useState<number>(5);
  const [showArchived, setShowArchived] = useState(false);
  const [expandedWeekIds, setExpandedWeekIds] = useState<Record<string, boolean>>({});
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [editingHabitId, setEditingHabitId] = useState<string | null>(null);
  const [editTitleDraft, setEditTitleDraft] = useState('');
  const [editTargetDraft, setEditTargetDraft] = useState<number>(5);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const newInputRef = useRef<HTMLInputElement | null>(null);
  const lastSignalRef = useRef(newHabitSignal);

  useEffect(() => {
    if (newHabitSignal !== lastSignalRef.current) {
      lastSignalRef.current = newHabitSignal;
      setAddingNew(true);
      window.setTimeout(() => newInputRef.current?.focus(), 30);
    }
  }, [newHabitSignal]);

  useEffect(() => {
    if (!openMenuId) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-habit-menu]')) return;
      setOpenMenuId(null);
      setConfirmDeleteId(null);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [openMenuId]);

  const { activeHabits, pausedHabits, archivedHabits } = useMemo(() => {
    const habits = allItems.filter(isHabitItem);
    const active: WorkspaceItem<HabitItemData>[] = [];
    const paused: WorkspaceItem<HabitItemData>[] = [];
    const archived: WorkspaceItem<HabitItemData>[] = [];

    for (const h of habits) {
      if (h.archivedAt !== null) {
        archived.push(h);
      } else if (h.data?.paused) {
        paused.push(h);
      } else {
        active.push(h);
      }
    }

    const byCreated = (a: WorkspaceItem, b: WorkspaceItem) =>
      a.createdAt - b.createdAt;
    active.sort(byCreated);
    paused.sort(byCreated);
    archived.sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));

    return { activeHabits: active, pausedHabits: paused, archivedHabits: archived };
  }, [allItems]);

  const handleCreateHabit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    const created = createBlankHabitItem(trimmed, newTarget);
    onUpsertItem(created);
    setNewTitle('');
    setNewTarget(5);
    setAddingNew(false);
  };

  const handleTogglePaused = (habit: WorkspaceItem<HabitItemData>) => {
    onUpsertItem({
      ...habit,
      updatedAt: Date.now(),
      data: {
        ...habit.data,
        paused: !habit.data?.paused,
      },
    });
  };

  const handleCommitEdit = (habit: WorkspaceItem<HabitItemData>) => {
    const nextTitle = editTitleDraft.trim();
    const nextTarget = clampTargetDays(editTargetDraft);
    setEditingHabitId(null);
    if (
      !nextTitle ||
      (nextTitle === habit.title && nextTarget === habit.data?.targetDaysPerWeek)
    ) {
      return;
    }
    onUpsertItem({
      ...habit,
      title: nextTitle,
      updatedAt: Date.now(),
      data: {
        ...habit.data,
        targetDaysPerWeek: nextTarget,
      },
    });
  };

  const renderHabitRow = (
    habit: WorkspaceItem<HabitItemData>,
    isPausedRow = false
  ) => {
    const completions = habit.data?.completions ?? [];
    const completionSet = new Set(completions);
    const weekProgress = getHabitWeekProgress(habit, weekStartsOn, todayIso);
    const streak = computeHabitStreak(completions, todayIso);
    const gridWeeks = computeHabit12WeekGrid(habit, weekStartsOn, 12, todayIso);
    const weekExpandedPhone = Boolean(expandedWeekIds[habit.id]);
    const isEditing = editingHabitId === habit.id;
    const todayDone = completionSet.has(todayIso);

    return (
      <article
        key={habit.id}
        className={`py-4 border-b border-[var(--border-hairline)] space-y-3 min-w-0 ${
          isPausedRow ? 'opacity-65' : ''
        }`}
      >
        <div className="flex flex-col min-[700px]:flex-row min-[700px]:items-center justify-between gap-3 min-w-0">
          {/* Title & metrics */}
          <div className="min-w-0 flex-1 space-y-1">
            {isEditing ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleCommitEdit(habit);
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="text"
                  autoFocus
                  value={editTitleDraft}
                  onChange={(e) => setEditTitleDraft(e.target.value)}
                  aria-label="Edit habit title"
                  className="flex-1 min-w-[140px] rounded-[6px] px-2.5 py-1 text-[14px] bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--text-primary)] focus:outline-none"
                />
                <select
                  value={editTargetDraft}
                  onChange={(e) => setEditTargetDraft(Number(e.target.value))}
                  aria-label="Edit target days per week"
                  className="rounded-[6px] px-2 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                >
                  {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                    <option key={n} value={n}>
                      {n} days/wk
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="px-2.5 py-1 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] cursor-pointer"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingHabitId(null)}
                  className="px-2 py-1 text-[12px] text-[var(--text-secondary)] cursor-pointer"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <div className="flex items-center justify-between gap-2 min-w-0">
                <div className="flex items-baseline gap-2 min-w-0">
                  <h2 className="text-[14px] font-medium text-[var(--text-primary)] wrap-anywhere">
                    {habit.title}
                  </h2>
                  {isPausedRow && (
                    <span className="text-[12px] text-[var(--text-muted)] shrink-0">
                      Paused
                    </span>
                  )}
                </div>

                {/* Phone-only today circle + overflow menu next to title */}
                <div className="flex items-center gap-2 min-[700px]:hidden shrink-0">
                  <button
                    type="button"
                    onClick={() => onToggleCompletion(habit.id, todayIso)}
                    aria-label={`${habit.title} today (${formatFullDate(todayIso)}): ${
                      todayDone ? 'done' : 'not done'
                    }`}
                    aria-pressed={todayDone}
                    className={`w-7 h-7 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
                      todayDone
                        ? 'bg-[var(--text-primary)] border-[var(--text-primary)] text-[var(--bg-card)]'
                        : 'bg-[var(--bg-page)] border-[var(--border-strong)] text-transparent hover:border-[var(--text-primary)]'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--text-secondary)] tabular-nums">
              <span>{weekProgress.label}</span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">
                ·
              </span>
              <span>
                {streak > 0
                  ? `${streak} ${streak === 1 ? 'day' : 'days'} streak`
                  : '0 day streak'}
              </span>
              <button
                type="button"
                onClick={() =>
                  setExpandedWeekIds((prev) => ({
                    ...prev,
                    [habit.id]: !prev[habit.id],
                  }))
                }
                className="min-[700px]:hidden text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] underline underline-offset-2 ml-1 cursor-pointer"
              >
                {weekExpandedPhone ? 'Hide week' : 'Show week'}
              </button>
            </div>
          </div>

          {/* Desktop & Medium: Last 7 days circles + menu */}
          <div className="hidden min-[700px]:flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-2">
              {last7Days.map((slot) => {
                const done = completionSet.has(slot.dateIso);
                return (
                  <div
                    key={slot.dateIso}
                    className="flex flex-col items-center gap-1"
                  >
                    <span
                      className={`text-[10px] leading-none ${
                        slot.isToday
                          ? 'text-[var(--text-primary)] font-medium'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {slot.shortDay}
                    </span>
                    <button
                      type="button"
                      onClick={() => onToggleCompletion(habit.id, slot.dateIso)}
                      title={`${formatFullDate(slot.dateIso)}: ${
                        done ? 'Done' : 'Not done'
                      }`}
                      aria-label={`${habit.title} on ${formatFullDate(slot.dateIso)}: ${
                        done ? 'done' : 'not done'
                      }`}
                      aria-pressed={done}
                      className={`w-6 h-6 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
                        done
                          ? 'bg-[var(--text-primary)] border-[var(--text-primary)] text-[var(--bg-card)]'
                          : slot.isToday
                          ? 'bg-[var(--bg-page)] border-[var(--text-primary)] text-transparent hover:bg-[var(--bg-subtle)]'
                          : 'bg-[var(--bg-page)] border-[var(--border-strong)] text-transparent hover:border-[var(--text-primary)]'
                      }`}
                    >
                      {done && <Check className="w-3 h-3" strokeWidth={2} />}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="relative" data-habit-menu>
              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteId(null);
                  setOpenMenuId((prev) => (prev === habit.id ? null : habit.id));
                }}
                aria-label={`Habit actions for ${habit.title}`}
                className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
              </button>
              {openMenuId === habit.id && (
                <div className="absolute right-0 top-8 z-30 w-40 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenuId(null);
                      setEditingHabitId(habit.id);
                      setEditTitleDraft(habit.title);
                      setEditTargetDraft(habit.data?.targetDaysPerWeek ?? 5);
                    }}
                    className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenuId(null);
                      handleTogglePaused(habit);
                    }}
                    className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    {isPausedRow ? 'Resume' : 'Pause'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenuId(null);
                      onArchiveItem(habit.id);
                    }}
                    className="w-full text-left px-3 py-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    Archive
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Phone expanded 7-day strip (grid-cols-7 fits 320px with zero horizontal scroll) */}
        {weekExpandedPhone && (
          <div className="min-[700px]:hidden pt-1 space-y-2">
            <div className="grid grid-cols-7 gap-1 w-full">
              {last7Days.map((slot) => {
                const done = completionSet.has(slot.dateIso);
                return (
                  <div
                    key={slot.dateIso}
                    className="flex flex-col items-center gap-1 min-w-0"
                  >
                    <span
                      className={`text-[10px] leading-none ${
                        slot.isToday
                          ? 'text-[var(--text-primary)] font-medium'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {slot.shortDay}
                    </span>
                    <button
                      type="button"
                      onClick={() => onToggleCompletion(habit.id, slot.dateIso)}
                      aria-label={`${habit.title} on ${formatFullDate(slot.dateIso)}: ${
                        done ? 'done' : 'not done'
                      }`}
                      aria-pressed={done}
                      className={`w-7 h-7 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
                        done
                          ? 'bg-[var(--text-primary)] border-[var(--text-primary)] text-[var(--bg-card)]'
                          : slot.isToday
                          ? 'bg-[var(--bg-page)] border-[var(--text-primary)] text-transparent'
                          : 'bg-[var(--bg-page)] border-[var(--border-strong)] text-transparent'
                      }`}
                    >
                      {done && <Check className="w-3.5 h-3.5" strokeWidth={2} />}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-3 text-[12px] text-[var(--text-secondary)] pt-1">
              <button
                type="button"
                onClick={() => {
                  setEditingHabitId(habit.id);
                  setEditTitleDraft(habit.title);
                  setEditTargetDraft(habit.data?.targetDaysPerWeek ?? 5);
                }}
                className="hover:text-[var(--text-primary)] cursor-pointer"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => handleTogglePaused(habit)}
                className="hover:text-[var(--text-primary)] cursor-pointer"
              >
                {isPausedRow ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                onClick={() => onArchiveItem(habit.id)}
                className="hover:text-[var(--text-primary)] cursor-pointer"
              >
                Archive
              </button>
            </div>
          </div>
        )}

        {/* Quiet 12-week neutral grid (fits cleanly within 320px without horizontal scroll) */}
        <div className="pt-0.5 flex items-center justify-between gap-3">
          <div
            role="img"
            aria-label={`12 week history for ${habit.title}`}
            className="grid grid-cols-12 gap-[3px] w-full max-w-[216px]"
          >
            {gridWeeks.map((week) => (
              <div
                key={week.weekStartIso}
                className="grid grid-rows-7 gap-[3px] min-w-0"
              >
                {week.days.map((day) => {
                  let bg = 'var(--bg-subtle)';
                  if (day.done) {
                    bg = isPausedRow
                      ? 'var(--text-secondary)'
                      : 'var(--text-primary)';
                  }
                  return (
                    <button
                      key={day.dateIso}
                      type="button"
                      disabled={day.isFuture}
                      onClick={() => onToggleCompletion(habit.id, day.dateIso)}
                      title={`${formatFullDate(day.dateIso)} · ${
                        day.done ? 'Done' : 'Not done'
                      }`}
                      aria-label={`${habit.title} ${formatFullDate(day.dateIso)}: ${
                        day.done ? 'done' : 'not done'
                      }`}
                      className={`w-full h-[9px] rounded-[1px] ${
                        day.isFuture ? 'opacity-25 cursor-default' : 'cursor-pointer'
                      }`}
                      style={{
                        backgroundColor: bg,
                        ...(day.isToday
                          ? {
                              outline: '1px solid var(--border-strong)',
                              outlineOffset: '1px',
                            }
                          : {}),
                      }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
          <span className="text-[11px] text-[var(--text-muted)] shrink-0">
            12 weeks
          </span>
        </div>
      </article>
    );
  };

  return (
    <div className="max-w-3xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 min-w-0">
      <header className="pb-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-medium text-[var(--text-primary)]">
            Habits
          </h1>
          <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
            Quiet daily check-ins towards weekly targets.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setAddingNew((prev) => !prev);
            window.setTimeout(() => newInputRef.current?.focus(), 30);
          }}
          className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" strokeWidth={1.5} />
          <span>New habit</span>
        </button>
      </header>

      {addingNew && (
        <form
          onSubmit={handleCreateHabit}
          className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              ref={newInputRef}
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Habit name (e.g. Sketch 20 minutes)"
              aria-label="Habit name"
              className="sm:col-span-2 rounded-[6px] px-3 py-2 text-[14px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
            />
            <select
              value={newTarget}
              onChange={(e) => setNewTarget(Number(e.target.value))}
              aria-label="Days per week target"
              className="rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
            >
              {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? 'day' : 'days'} per week
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setAddingNew(false);
                setNewTitle('');
              }}
              className="px-3 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!newTitle.trim()}
              className="px-3.5 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-45 cursor-pointer"
            >
              Add habit
            </button>
          </div>
        </form>
      )}

      {/* Active Habits */}
      {activeHabits.length === 0 && pausedHabits.length === 0 ? (
        <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-8 text-center space-y-3">
          <p className="text-[14px] text-[var(--text-primary)]">
            No habits yet.
          </p>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Add a steady weekly habit to track check-ins alongside your work.
          </p>
          <button
            type="button"
            onClick={() => {
              setAddingNew(true);
              window.setTimeout(() => newInputRef.current?.focus(), 30);
            }}
            className="px-3.5 py-1.5 rounded-[6px] text-[13px] font-medium border border-[var(--border-hairline)] bg-[var(--bg-page)] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
          >
            Create first habit
          </button>
        </div>
      ) : (
        <div>
          {activeHabits.map((habit) => renderHabitRow(habit, false))}
        </div>
      )}

      {/* Paused Habits */}
      {pausedHabits.length > 0 && (
        <section className="pt-2 space-y-2">
          <h2 className="text-[12px] font-medium text-[var(--text-muted)]">
            Paused ({pausedHabits.length})
          </h2>
          <div>
            {pausedHabits.map((habit) => renderHabitRow(habit, true))}
          </div>
        </section>
      )}

      {/* Archived Habits */}
      {archivedHabits.length > 0 && (
        <section className="pt-2 space-y-3">
          <button
            type="button"
            onClick={() => setShowArchived((prev) => !prev)}
            className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
          >
            {showArchived
              ? 'Hide archived habits'
              : `Show archived (${archivedHabits.length})`}
          </button>

          {showArchived && (
            <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)]">
              {archivedHabits.map((habit) => (
                <div
                  key={habit.id}
                  className="py-3 flex flex-wrap items-center justify-between gap-2 text-[13px]"
                >
                  <span className="text-[var(--text-secondary)]">
                    {habit.title}
                  </span>
                  <div className="flex items-center gap-3 text-[12px]">
                    <button
                      type="button"
                      onClick={() => onRestoreItem(habit.id)}
                      className="text-[var(--text-primary)] hover:underline cursor-pointer"
                    >
                      Restore
                    </button>
                    {confirmDeleteId === habit.id ? (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onDeleteForeverItem(habit.id);
                        }}
                        className="font-medium cursor-pointer"
                        style={{ color: 'var(--accent)' }}
                      >
                        Confirm delete
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(habit.id)}
                        className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        Delete forever
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
