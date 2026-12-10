import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, X } from 'lucide-react';
import type { Column, Priority, Tag, Task } from '../types/kanban.ts';
import {
  formatFullDate,
  formatShortDate,
  getDueStatus,
  getEffectiveProgress,
  getProgressState,
  isDoneColumn,
  normalizeTagName,
} from '../utils/taskHelpers.ts';

interface ListViewProps {
  columns: Column[];
  tasks: Task[];
  tags: Tag[];
  unsyncedItemIds?: Set<string>;
  onSelectTask: (task: Task) => void;
  onMoveTask: (taskId: string, toColumnId: string) => void;
  onInlineUpdateTask: (taskId: string, patch: Partial<Task>) => void;
  onBulkUpdateTasks: (
    taskIds: string[],
    patch: Partial<Task>,
    addTagId?: string
  ) => void;
}

type SortKey = 'title' | 'stage' | 'priority' | 'progress' | 'dueDate';
type DueFilter = 'all' | 'overdue' | 'today' | 'soon';

const PRIORITY_INFO: Record<Priority, { label: string; weight: number }> = {
  high: { label: 'High', weight: 3 },
  medium: { label: 'Medium', weight: 2 },
  low: { label: 'Low', weight: 1 },
};

export function ListView({
  columns,
  tasks,
  tags,
  unsyncedItemIds,
  onSelectTask,
  onMoveTask,
  onInlineUpdateTask,
  onBulkUpdateTasks,
}: ListViewProps) {
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const [stageFilter, setStageFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<Priority | 'all'>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [dueFilter, setDueFilter] = useState<DueFilter>('all');

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [editingDateId, setEditingDateId] = useState<string | null>(null);
  const [openPopover, setOpenPopover] = useState<{
    taskId: string;
    field: 'stage' | 'priority';
  } | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openPopover) return;
    const onOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [openPopover]);

  const colIndexMap = useMemo(
    () => new Map(columns.map((c, idx) => [c.id, idx])),
    [columns]
  );
  const colMap = useMemo(
    () => new Map(columns.map((c) => [c.id, c])),
    [columns]
  );
  const tagMap = useMemo(
    () => new Map(tags.map((t) => [t.id, t])),
    [tags]
  );

  const filteredAndSorted = useMemo(() => {
    const filtered = tasks.filter((task) => {
      if (stageFilter !== 'all' && task.columnId !== stageFilter) return false;
      if (priorityFilter !== 'all' && task.priority !== priorityFilter) return false;
      if (tagFilter !== 'all' && !task.tagIds.includes(tagFilter)) return false;
      if (dueFilter !== 'all') {
        const done = isDoneColumn(colMap.get(task.columnId));
        const st = getDueStatus(task.dueDate, done);
        if (st !== dueFilter) return false;
      }
      return true;
    });

    if (!sortKey) return filtered;

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'title') {
        cmp = a.title.localeCompare(b.title);
      } else if (sortKey === 'stage') {
        cmp = (colIndexMap.get(a.columnId) ?? 0) - (colIndexMap.get(b.columnId) ?? 0);
      } else if (sortKey === 'priority') {
        cmp = PRIORITY_INFO[a.priority].weight - PRIORITY_INFO[b.priority].weight;
      } else if (sortKey === 'progress') {
        cmp = getEffectiveProgress(a) - getEffectiveProgress(b);
      } else if (sortKey === 'dueDate') {
        cmp = (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99');
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [
    tasks,
    stageFilter,
    priorityFilter,
    tagFilter,
    dueFilter,
    sortKey,
    sortDir,
    colMap,
    colIndexMap,
  ]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const visibleIds = filteredAndSorted.map((t) => t.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds(Array.from(new Set([...selectedIds, ...visibleIds])));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const hasFilters =
    stageFilter !== 'all' ||
    priorityFilter !== 'all' ||
    tagFilter !== 'all' ||
    dueFilter !== 'all';

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 text-[var(--text-primary)]" strokeWidth={1.5} />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 text-[var(--text-primary)]" strokeWidth={1.5} />
    );
  };

  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-4">
      {/* Inline Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-hairline)]">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            aria-label="Filter by stage"
            className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
          >
            <option value="all">Stage: All</option>
            {columns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as Priority | 'all')}
            aria-label="Filter by priority"
            className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
          >
            <option value="all">Priority: All</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            aria-label="Filter by tag"
            className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
          >
            <option value="all">Tag: All</option>
            {tags.map((t) => (
              <option key={t.id} value={t.id}>
                #{normalizeTagName(t.name)}
              </option>
            ))}
          </select>

          <select
            value={dueFilter}
            onChange={(e) => setDueFilter(e.target.value as DueFilter)}
            aria-label="Filter by due date"
            className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
          >
            <option value="all">Due: All</option>
            <option value="overdue">Overdue</option>
            <option value="today">Today</option>
            <option value="soon">Due soon</option>
          </select>

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setStageFilter('all');
                setPriorityFilter('all');
                setTagFilter('all');
                setDueFilter('all');
              }}
              className="px-2 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Clear</span>
            </button>
          )}
        </div>

        <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
          {filteredAndSorted.length}{' '}
          {filteredAndSorted.length === 1 ? 'card' : 'cards'}
        </span>
      </div>

      {/* Bulk Action Strip */}
      {selectedIds.length > 0 && (
        <div className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 py-2 flex flex-wrap items-center justify-between gap-2.5">
          <span className="text-[12px] font-medium text-[var(--text-primary)]">
            {selectedIds.length} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              defaultValue=""
              onChange={(e) => {
                if (!e.target.value) return;
                onBulkUpdateTasks(selectedIds, { columnId: e.target.value });
                e.target.value = '';
              }}
              aria-label="Move selected cards"
              className="rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
            >
              <option value="" disabled>
                Move to stage
              </option>
              {columns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>

            <select
              defaultValue=""
              onChange={(e) => {
                if (!e.target.value) return;
                onBulkUpdateTasks(selectedIds, {
                  priority: e.target.value as Priority,
                });
                e.target.value = '';
              }}
              aria-label="Set priority for selected cards"
              className="rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
            >
              <option value="" disabled>
                Set priority
              </option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>

            <select
              defaultValue=""
              onChange={(e) => {
                if (!e.target.value) return;
                onBulkUpdateTasks(selectedIds, {}, e.target.value);
                e.target.value = '';
              }}
              aria-label="Add tag to selected cards"
              className="rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
            >
              <option value="" disabled>
                Add tag
              </option>
              {tags.map((t) => (
                <option key={t.id} value={t.id}>
                  #{normalizeTagName(t.name)}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Phone (< 700px): Stacked Editorial Rows */}
      <div className="min-[700px]:hidden divide-y divide-[var(--border-hairline)]">
        {filteredAndSorted.length === 0 ? (
          <p className="py-10 text-center text-[13px] text-[var(--text-secondary)]">
            No cards match these filters.
          </p>
        ) : (
          filteredAndSorted.map((task) => {
            const prog = getProgressState(task);
            const col = colMap.get(task.columnId);
            const isDone = isDoneColumn(col);
            const dueStatus = getDueStatus(task.dueDate, isDone);
            const taskTags = task.tagIds
              .map((id) => tagMap.get(id))
              .filter((t): t is Tag => Boolean(t));

            return (
              <button
                key={task.id}
                type="button"
                onClick={() => onSelectTask(task)}
                className="w-full text-left py-3.5 space-y-1.5 cursor-pointer hover:bg-[var(--bg-subtle)]/50 transition-colors"
              >
                <div
                  className={`text-[15px] font-medium leading-[1.35] wrap-anywhere ${
                    isDone
                      ? 'text-[var(--text-secondary)]'
                      : 'text-[var(--text-primary)]'
                  }`}
                >
                  {task.title}
                </div>

                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[var(--text-secondary)]">
                  <span>{col?.title ?? 'Stage'}</span>
                  {task.dueDate && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`tabular-nums ${
                          dueStatus === 'overdue'
                            ? 'text-[var(--accent)] font-medium'
                            : ''
                        }`}
                      >
                        {formatShortDate(task.dueDate)}
                      </span>
                    </>
                  )}
                  {prog.hasChecklist && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {prog.done} of {prog.total}
                      </span>
                    </>
                  )}
                </div>

                {taskTags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--text-secondary)]">
                    {taskTags.map((tg) => (
                      <span key={tg.id}>#{normalizeTagName(tg.name)}</span>
                    ))}
                  </div>
                )}
              </button>
            );
          })
        )}
      </div>

      {/* Tablet (700px-1099px) & Desktop (>= 1100px): Plain Table Without Horizontal Scroll */}
      <div className="hidden min-[700px]:block w-full">
        <table className="w-full table-fixed text-left border-collapse">
          <thead className="sticky top-14 z-10 bg-[var(--bg-page)] border-b border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-secondary)]">
            <tr>
              <th className="py-2.5 pr-2 w-8">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={allVisibleSelected}
                  aria-label="Select all visible cards"
                  onClick={toggleSelectAll}
                  className={`w-4 h-4 rounded-[4px] border flex items-center justify-center cursor-pointer transition-colors ${
                    allVisibleSelected
                      ? 'bg-[var(--text-primary)] border-[var(--text-primary)] text-[var(--bg-card)]'
                      : 'border-[var(--border-strong)] bg-[var(--bg-card)]'
                  }`}
                >
                  {allVisibleSelected && <Check className="w-3 h-3" strokeWidth={2} />}
                </button>
              </th>
              <th className="py-2.5 px-3 font-medium">
                <button
                  type="button"
                  onClick={() => toggleSort('title')}
                  className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <span>Task</span>
                  {renderSortIcon('title')}
                </button>
              </th>
              <th className="py-2.5 px-3 font-medium w-[130px]">
                <button
                  type="button"
                  onClick={() => toggleSort('stage')}
                  className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <span>Stage</span>
                  {renderSortIcon('stage')}
                </button>
              </th>
              <th className="py-2.5 px-3 font-medium w-[96px]">
                <button
                  type="button"
                  onClick={() => toggleSort('priority')}
                  className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <span>Priority</span>
                  {renderSortIcon('priority')}
                </button>
              </th>
              <th className="py-2.5 px-3 font-medium text-right w-[108px] hidden min-[1100px]:table-cell">
                <button
                  type="button"
                  onClick={() => toggleSort('progress')}
                  className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer ml-auto"
                >
                  <span>Checklist</span>
                  {renderSortIcon('progress')}
                </button>
              </th>
              <th className="py-2.5 pl-3 font-medium text-right w-[92px]">
                <button
                  type="button"
                  onClick={() => toggleSort('dueDate')}
                  className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer ml-auto"
                >
                  <span>Due</span>
                  {renderSortIcon('dueDate')}
                </button>
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-[var(--border-hairline)] text-[14px]">
            {filteredAndSorted.length === 0 && (
              <tr>
                <td
                  colSpan={6}
                  className="py-12 text-center text-[13px] text-[var(--text-secondary)]"
                >
                  No cards match these filters.
                </td>
              </tr>
            )}
            {filteredAndSorted.map((task) => {
              const prog = getProgressState(task);
              const isSelected = selectedIds.includes(task.id);
              const col = colMap.get(task.columnId);
              const isDone = isDoneColumn(col);
              const dueStatus = getDueStatus(task.dueDate, isDone);
              const taskTags = task.tagIds
                .map((id) => tagMap.get(id))
                .filter((t): t is Tag => Boolean(t));
              const stageMenuOpen =
                openPopover?.taskId === task.id && openPopover.field === 'stage';
              const priorityMenuOpen =
                openPopover?.taskId === task.id && openPopover.field === 'priority';

              return (
                <tr
                  key={task.id}
                  onClick={() => onSelectTask(task)}
                  className={`group transition-colors duration-150 cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--bg-subtle)]'
                      : 'hover:bg-[var(--bg-subtle)]/60'
                  }`}
                >
                  <td
                    className="py-3 pr-2 align-top"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isSelected}
                      aria-label={`Select ${task.title}`}
                      onClick={() => toggleSelectOne(task.id)}
                      className={`mt-0.5 w-4 h-4 rounded-[4px] border flex items-center justify-center cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-[var(--text-primary)] border-[var(--text-primary)] text-[var(--bg-card)]'
                          : 'border-[var(--border-strong)] bg-[var(--bg-card)]'
                      }`}
                    >
                      {isSelected && <Check className="w-3 h-3" strokeWidth={2} />}
                    </button>
                  </td>

                  <td className="py-3 px-3 min-w-0 align-top">
                    {editingTitleId === task.id ? (
                      <input
                        type="text"
                        autoFocus
                        value={titleDraft}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setTitleDraft(e.target.value)}
                        onBlur={() => {
                          const trimmed = titleDraft.trim();
                          if (trimmed && trimmed !== task.title) {
                            onInlineUpdateTask(task.id, { title: trimmed });
                          }
                          setEditingTitleId(null);
                        }}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') {
                            const trimmed = titleDraft.trim();
                            if (trimmed && trimmed !== task.title) {
                              onInlineUpdateTask(task.id, { title: trimmed });
                            }
                            setEditingTitleId(null);
                          }
                          if (e.key === 'Escape') {
                            setEditingTitleId(null);
                          }
                        }}
                        className="w-full rounded-[6px] px-2 py-0.5 text-[14px] font-medium bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--text-primary)]"
                      />
                    ) : (
                      <div className="space-y-1 min-w-0">
                        <span
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setTitleDraft(task.title);
                            setEditingTitleId(task.id);
                          }}
                          className={`font-medium block wrap-anywhere ${
                            isDone
                              ? 'text-[var(--text-secondary)]'
                              : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {task.title}
                        </span>

                        {(taskTags.length > 0 ||
                          prog.hasChecklist ||
                          unsyncedItemIds?.has(task.id)) && (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--text-secondary)]">
                            {taskTags.map((tg) => (
                              <span key={tg.id}>#{normalizeTagName(tg.name)}</span>
                            ))}
                            {prog.hasChecklist && (
                              <span className="min-[1100px]:hidden tabular-nums">
                                {taskTags.length > 0 ? '· ' : ''}
                                {prog.done} of {prog.total}
                              </span>
                            )}
                            {unsyncedItemIds?.has(task.id) && (
                              <span className="text-[var(--text-muted)]">
                                {taskTags.length > 0 || prog.hasChecklist ? '· ' : ''}
                                Not synced yet
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </td>

                  <td
                    className="py-3 px-3 relative align-top"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setOpenPopover(
                          stageMenuOpen ? null : { taskId: task.id, field: 'stage' }
                        )
                      }
                      className="text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer text-left wrap-anywhere"
                    >
                      {col?.title ?? 'Stage'}
                    </button>
                    {stageMenuOpen && (
                      <div
                        ref={popoverRef}
                        className="absolute left-3 top-10 z-30 w-40 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]"
                      >
                        {columns.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              onMoveTask(task.id, c.id);
                              setOpenPopover(null);
                            }}
                            className={`w-full text-left px-3 py-1.5 flex items-center justify-between hover:bg-[var(--bg-subtle)] cursor-pointer ${
                              c.id === task.columnId
                                ? 'text-[var(--text-primary)] font-medium'
                                : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            <span>{c.title}</span>
                            {c.id === task.columnId && (
                              <Check className="w-3.5 h-3.5" strokeWidth={1.5} />
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </td>

                  <td
                    className="py-3 px-3 relative align-top"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setOpenPopover(
                          priorityMenuOpen
                            ? null
                            : { taskId: task.id, field: 'priority' }
                        )
                      }
                      className={`text-[13px] cursor-pointer ${
                        task.priority === 'high'
                          ? 'text-[var(--text-primary)] font-medium'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {PRIORITY_INFO[task.priority].label}
                    </button>
                    {priorityMenuOpen && (
                      <div
                        ref={popoverRef}
                        className="absolute left-3 top-10 z-30 w-32 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]"
                      >
                        {(['high', 'medium', 'low'] as const).map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => {
                              onInlineUpdateTask(task.id, { priority: p });
                              setOpenPopover(null);
                            }}
                            className={`w-full text-left px-3 py-1.5 flex items-center justify-between hover:bg-[var(--bg-subtle)] cursor-pointer ${
                              p === task.priority
                                ? 'text-[var(--text-primary)] font-medium'
                                : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            <span>{PRIORITY_INFO[p].label}</span>
                            {p === task.priority && (
                              <Check className="w-3.5 h-3.5" strokeWidth={1.5} />
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </td>

                  <td className="py-3 px-3 text-right text-[12px] tabular-nums text-[var(--text-secondary)] whitespace-nowrap hidden min-[1100px]:table-cell align-top">
                    {prog.hasChecklist ? (
                      <span>
                        {prog.done} of {prog.total}
                      </span>
                    ) : (
                      <span>—</span>
                    )}
                  </td>

                  <td
                    className="py-3 pl-3 text-right text-[12px] tabular-nums whitespace-nowrap align-top"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {editingDateId === task.id ? (
                      <input
                        type="date"
                        autoFocus
                        value={task.dueDate}
                        onChange={(e) => {
                          if (e.target.value) {
                            onInlineUpdateTask(task.id, {
                              dueDate: e.target.value,
                            });
                          }
                          setEditingDateId(null);
                        }}
                        onBlur={() => setEditingDateId(null)}
                        className="rounded-[6px] px-1.5 py-0.5 text-[12px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--text-primary)]"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setEditingDateId(task.id)}
                        title={
                          task.dueDate
                            ? formatFullDate(task.dueDate)
                            : 'Set due date'
                        }
                        className={`hover:underline cursor-pointer ${
                          dueStatus === 'overdue'
                            ? 'text-[var(--accent)] font-medium'
                            : dueStatus === 'today'
                            ? 'text-[var(--text-primary)] font-medium'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {task.dueDate ? formatShortDate(task.dueDate) : '—'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
