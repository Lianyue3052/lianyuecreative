import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, ArrowRight, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import type {
  Column,
  PresenceUser,
  Tag,
  Task,
} from '../types/kanban.ts';
import type { AnimationIntensity, CardDensity } from '../types/theme.ts';
import { isDoneColumn } from '../utils/taskHelpers.ts';
import { TaskCard } from './TaskCard.tsx';

const INITIAL_CARD_LIMIT = 12;

interface KanbanColumnProps {
  column: Column;
  columnIndex: number;
  totalColumns: number;
  allColumns?: Column[];
  tasks: Task[];
  tags: Tag[];
  presence: PresenceUser[];
  currentClientId: string | null;
  activeTagFilter: string | null;
  draggingTaskId: string | null;
  keyboardGrabbedTaskId: string | null;
  focusedTaskId?: string | null;
  unsyncedItemIds?: Set<string>;
  isDropTarget: boolean;
  dropIndex: number | null;
  cardDensity: CardDensity;
  animationsEnabled: boolean;
  animationIntensity: AnimationIntensity;
  onSelectTask: (task: Task) => void;
  onAddTask: (columnId: string) => void;
  onQuickAddTask?: (columnId: string, title: string) => void;
  onTagClick: (tagId: string) => void;
  onInlineUpdateTask?: (taskId: string, patch: Partial<Task>) => void;
  onMoveTaskToColumn?: (taskId: string, toColumnId: string) => void;
  onDuplicateTask?: (task: Task) => void;
  onSaveAsTemplate?: (task: Task) => void;
  onDeleteTask?: (taskId: string) => void;
  onDeleteForeverTask?: (taskId: string) => void;
  onUpdateColumn: (columnId: string, patch: Partial<Column>) => void;
  onDeleteColumn: (columnId: string) => void;
  onMoveColumnOrder: (columnId: string, direction: 'left' | 'right') => void;
  onPointerDragStart: (e: React.PointerEvent<HTMLElement>, task: Task) => void;
  onKeyboardGrabToggle: (task: Task) => void;
  onKeyboardMove: (e: React.KeyboardEvent<HTMLElement>, task: Task) => void;
  onArrowNavigateTask?: (e: React.KeyboardEvent<HTMLElement>, task: Task) => void;
}

function DropPlaceholder({ compact }: { compact: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={`${
        compact ? 'h-14' : 'h-16'
      } rounded-[6px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)]`}
    />
  );
}

export function KanbanColumn({
  column,
  columnIndex,
  totalColumns,
  allColumns = [],
  tasks,
  tags,
  presence,
  currentClientId,
  activeTagFilter,
  draggingTaskId,
  keyboardGrabbedTaskId,
  focusedTaskId,
  unsyncedItemIds,
  isDropTarget,
  dropIndex,
  cardDensity,
  animationsEnabled,
  animationIntensity,
  onSelectTask,
  onAddTask,
  onQuickAddTask,
  onTagClick,
  onInlineUpdateTask,
  onMoveTaskToColumn,
  onDuplicateTask,
  onSaveAsTemplate,
  onDeleteTask,
  onDeleteForeverTask,
  onUpdateColumn,
  onDeleteColumn,
  onMoveColumnOrder,
  onPointerDragStart,
  onKeyboardGrabToggle,
  onKeyboardMove,
  onArrowNavigateTask,
}: KanbanColumnProps) {
  const prefersReduced = useReducedMotion();
  const motionOff =
    !animationsEnabled || animationIntensity === 'off' || Boolean(prefersReduced);

  const [menuOpen, setMenuOpen] = useState(false);
  const [titleDraft, setTitleDraft] = useState(column.title);
  const [wipDraft, setWipDraft] = useState(
    column.wipLimit ? String(column.wipLimit) : ''
  );
  const [addingInline, setAddingInline] = useState(false);
  const [quickTitle, setQuickTitle] = useState('');
  const [showAllCards, setShowAllCards] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const quickInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTitleDraft(column.title);
  }, [column.title]);

  useEffect(() => {
    setWipDraft(column.wipLimit ? String(column.wipLimit) : '');
  }, [column.wipLimit]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  useEffect(() => {
    if (addingInline) {
      window.requestAnimationFrame(() => quickInputRef.current?.focus());
    }
  }, [addingInline]);

  const isDone = isDoneColumn(column);
  const isOverWip =
    column.wipLimit !== undefined && tasks.length > column.wipLimit;

  const visibleTasks = tasks.filter((t) => t.id !== draggingTaskId);
  const hasMoreCards = visibleTasks.length > INITIAL_CARD_LIMIT;
  const displayedTasks =
    showAllCards || isDropTarget
      ? visibleTasks
      : visibleTasks.slice(0, INITIAL_CARD_LIMIT);

  const commitRename = () => {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== column.title) {
      onUpdateColumn(column.id, { title: trimmed });
    } else {
      setTitleDraft(column.title);
    }
  };

  const commitWipLimit = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      onUpdateColumn(column.id, { wipLimit: undefined });
      return;
    }
    const num = Math.max(1, Math.min(50, Math.round(Number(trimmed))));
    if (!Number.isNaN(num)) {
      onUpdateColumn(column.id, { wipLimit: num });
    }
  };

  const handleQuickAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickTitle.trim();
    if (!trimmed) {
      setAddingInline(false);
      return;
    }
    if (onQuickAddTask) {
      onQuickAddTask(column.id, trimmed);
      setQuickTitle('');
    } else {
      onAddTask(column.id);
      setAddingInline(false);
    }
  };

  return (
    <section
      data-column-id={column.id}
      aria-label={`${column.title} column`}
      className="group/col relative w-full min-w-0 flex flex-col"
    >
      {/* Containerless Column Header */}
      <div
        className={`flex items-start justify-between gap-2 pb-2.5 border-b transition-colors duration-150 ${
          isDropTarget
            ? 'border-[var(--border-strong)]'
            : 'border-[var(--border-hairline)]'
        }`}
      >
        <div className="flex items-baseline gap-2 min-w-0">
          <h3 className="text-[14px] font-medium leading-[1.4] text-[var(--text-primary)] wrap-anywhere">
            {column.title}
          </h3>
          <span
            className={`text-[12px] tabular-nums shrink-0 ${
              isOverWip
                ? 'text-[var(--text-primary)] font-medium'
                : 'text-[var(--text-secondary)]'
            }`}
            title={
              column.wipLimit
                ? `${tasks.length} of ${column.wipLimit} limit`
                : `${tasks.length} cards`
            }
          >
            {tasks.length}
            {column.wipLimit ? `/${column.wipLimit}` : ''}
          </span>
        </div>

        <div className="relative shrink-0" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label={`Column options for ${column.title}`}
            title="Column options"
            aria-expanded={menuOpen}
            className={`p-1 -mr-1 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-opacity duration-150 cursor-pointer ${
              menuOpen
                ? 'opacity-100'
                : 'opacity-100 min-[700px]:opacity-0 min-[700px]:group-hover/col:opacity-100 min-[700px]:focus:opacity-100'
            }`}
          >
            <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-7 z-40 w-60 max-w-[calc(100vw-32px)] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] p-3 space-y-3">
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                  Column name
                </label>
                <input
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      commitRename();
                      setMenuOpen(false);
                    }
                  }}
                  className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[12px] text-[var(--text-secondary)]">
                    Card limit
                  </label>
                  {column.wipLimit && (
                    <button
                      type="button"
                      onClick={() => {
                        setWipDraft('');
                        onUpdateColumn(column.id, { wipLimit: undefined });
                      }}
                      className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  min={1}
                  max={50}
                  placeholder="No limit"
                  value={wipDraft}
                  onChange={(e) => {
                    setWipDraft(e.target.value);
                    commitWipLimit(e.target.value);
                  }}
                  className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                />
              </div>

              <div className="pt-2 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={columnIndex === 0}
                    onClick={() => onMoveColumnOrder(column.id, 'left')}
                    aria-label="Move column left"
                    title="Move column left"
                    className="p-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    disabled={columnIndex >= totalColumns - 1}
                    onClick={() => onMoveColumnOrder(column.id, 'right')}
                    aria-label="Move column right"
                    title="Move column right"
                    className="p-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 cursor-pointer"
                  >
                    <ArrowRight className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                </div>

                {totalColumns > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onDeleteColumn(column.id);
                    }}
                    className="px-2 py-1 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                    <span>Delete</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Quiet Top Add Card Action */}
      <div className="py-2">
        {addingInline ? (
          <form onSubmit={handleQuickAddSubmit} className="space-y-1.5">
            <input
              ref={quickInputRef}
              type="text"
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setQuickTitle('');
                  setAddingInline(false);
                }
              }}
              placeholder="Card title"
              aria-label={`New card title in ${column.title}`}
              className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2 text-[12px]">
              <div className="flex items-center gap-1.5">
                <button
                  type="submit"
                  className="px-2.5 py-1 rounded-[6px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
                >
                  Add card
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuickTitle('');
                    setAddingInline(false);
                  }}
                  className="px-2 py-1 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAddingInline(false);
                  onAddTask(column.id);
                }}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Full form
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAddingInline(true)}
            className="inline-flex items-center gap-1.5 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Add card</span>
          </button>
        )}
      </div>

      {/* Full-height Card Stack (page scrolls vertically, no inner column scroll) */}
      <div className="space-y-2 pb-2 min-w-0">
        <AnimatePresence initial={false}>
          {displayedTasks.map((task, index) => {
            const focusedBy = presence.filter(
              (u) => u.clientId !== currentClientId && u.activeTaskId === task.id
            );
            const showDropBefore = isDropTarget && dropIndex === index;

            return (
              <div key={task.id} data-card-slot-index={index} className="min-w-0">
                {showDropBefore && (
                  <div className="mb-2">
                    <DropPlaceholder compact={cardDensity === 'compact'} />
                  </div>
                )}
                <TaskCard
                  task={task}
                  tags={tags}
                  columns={allColumns}
                  activeTagFilter={activeTagFilter}
                  focusedBy={focusedBy}
                  isDone={isDone}
                  isDragging={draggingTaskId === task.id}
                  isKeyboardGrabbed={keyboardGrabbedTaskId === task.id}
                  isFocusedInDrawer={focusedTaskId === task.id}
                  isUnsynced={unsyncedItemIds?.has(task.id) ?? false}
                  density={cardDensity}
                  animationsEnabled={animationsEnabled}
                  animationIntensity={animationIntensity}
                  onSelect={onSelectTask}
                  onTagClick={onTagClick}
                  onInlineUpdate={onInlineUpdateTask}
                  onMoveToColumn={onMoveTaskToColumn}
                  onDuplicateTask={onDuplicateTask}
                  onSaveAsTemplate={onSaveAsTemplate}
                  onDeleteTask={onDeleteTask}
                  onDeleteForeverTask={onDeleteForeverTask}
                  onPointerDragStart={onPointerDragStart}
                  onKeyboardGrabToggle={onKeyboardGrabToggle}
                  onKeyboardMove={onKeyboardMove}
                  onArrowNavigate={onArrowNavigateTask}
                />
              </div>
            );
          })}
        </AnimatePresence>

        {isDropTarget &&
          (dropIndex === null || dropIndex >= displayedTasks.length) && (
            <DropPlaceholder compact={cardDensity === 'compact'} />
          )}

        {hasMoreCards && (
          <button
            type="button"
            onClick={() => setShowAllCards((prev) => !prev)}
            className="w-full py-1.5 text-left text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            {showAllCards
              ? 'Show fewer'
              : `Show more (${visibleTasks.length - INITIAL_CARD_LIMIT})`}
          </button>
        )}

        {visibleTasks.length === 0 && !isDropTarget && !addingInline && (
          <div className="py-6 px-3 text-center rounded-[6px] border border-dashed border-[var(--border-hairline)]">
            <p className="text-[12px] text-[var(--text-secondary)]">
              No cards yet
            </p>
            <button
              type="button"
              onClick={() => setAddingInline(true)}
              className="mt-1 text-[12px] text-[var(--text-primary)] underline underline-offset-4 hover:opacity-80 cursor-pointer"
            >
              Add the first one
            </button>
          </div>
        )}
      </div>

      {!motionOff && <span className="sr-only">{column.id}</span>}
    </section>
  );
}
