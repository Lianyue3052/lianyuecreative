import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { GripVertical, Link2, MoreHorizontal } from 'lucide-react';
import type {
  Column,
  Priority,
  PresenceUser,
  Tag,
  Task,
} from '../types/kanban.ts';
import type { AnimationIntensity, CardDensity } from '../types/theme.ts';
import {
  formatFullDate,
  formatShortDate,
  getDueStatus,
  getProgressState,
  isBlockedTag,
} from '../utils/taskHelpers.ts';
import { TagChip } from './TagChip.tsx';

interface TaskCardProps {
  task: Task;
  tags: Tag[];
  columns?: Column[];
  activeTagFilter: string | null;
  focusedBy: PresenceUser[];
  isDone?: boolean;
  isDragging?: boolean;
  isOverlay?: boolean;
  isKeyboardGrabbed?: boolean;
  isFocusedInDrawer?: boolean;
  isUnsynced?: boolean;
  density: CardDensity;
  animationsEnabled: boolean;
  animationIntensity: AnimationIntensity;
  onSelect: (task: Task) => void;
  onTagClick: (tagId: string) => void;
  onInlineUpdate?: (taskId: string, patch: Partial<Task>) => void;
  onMoveToColumn?: (taskId: string, toColumnId: string) => void;
  onDuplicateTask?: (task: Task) => void;
  onSaveAsTemplate?: (task: Task) => void;
  onDeleteTask?: (taskId: string) => void;
  onDeleteForeverTask?: (taskId: string) => void;
  onPointerDragStart?: (e: React.PointerEvent<HTMLElement>, task: Task) => void;
  onKeyboardGrabToggle?: (task: Task) => void;
  onKeyboardMove?: (
    e: React.KeyboardEvent<HTMLElement>,
    task: Task
  ) => void;
  onArrowNavigate?: (
    e: React.KeyboardEvent<HTMLElement>,
    task: Task
  ) => void;
}

const PRIORITY_LABEL: Record<Priority, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

export function TaskCard({
  task,
  tags,
  columns = [],
  activeTagFilter,
  focusedBy,
  isDone = false,
  isDragging = false,
  isOverlay = false,
  isKeyboardGrabbed = false,
  isFocusedInDrawer = false,
  isUnsynced = false,
  density,
  animationsEnabled,
  animationIntensity,
  onSelect,
  onTagClick,
  onInlineUpdate,
  onMoveToColumn,
  onDuplicateTask,
  onSaveAsTemplate,
  onDeleteTask,
  onDeleteForeverTask,
  onPointerDragStart,
  onKeyboardGrabToggle,
  onKeyboardMove,
  onArrowNavigate,
}: TaskCardProps) {
  const prefersReduced = useReducedMotion();
  const motionOff =
    !animationsEnabled || animationIntensity === 'off' || Boolean(prefersReduced);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(task.title);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmForever, setConfirmForever] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setTitleDraft(task.title);
  }, [task.title]);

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

  const taskTags = task.tagIds
    .map((id) => tags.find((t) => t.id === id))
    .filter((t): t is Tag => Boolean(t));

  const progressState = getProgressState(task);
  const dueStatus = getDueStatus(task.dueDate, isDone);
  const isCompact = density === 'compact';

  const attachments = task.attachments ?? [];
  const hasLinks =
    attachments.some((a) => a.type === 'link') ||
    (Array.isArray(task.links) && task.links.length > 0);
  const isBlocked = taskTags.some((t) => isBlockedTag(t));

  const visibleTags = taskTags.slice(0, 2);
  const extraTagCount = Math.max(0, taskTags.length - visibleTags.length);

  if (isDragging && !isOverlay) {
    return null;
  }

  const commitInlineTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== task.title && onInlineUpdate) {
      onInlineUpdate(task.id, { title: trimmed });
    } else {
      setTitleDraft(task.title);
    }
  };

  const metaParts: React.ReactNode[] = [];
  if (task.dueDate) {
    metaParts.push(
      <span
        key="due"
        title={formatFullDate(task.dueDate)}
        className={
          dueStatus === 'overdue'
            ? 'text-[var(--accent)] font-medium whitespace-nowrap'
            : dueStatus === 'today'
            ? 'text-[var(--text-primary)] font-medium whitespace-nowrap'
            : 'whitespace-nowrap'
        }
      >
        {formatShortDate(task.dueDate)}
      </span>
    );
  }
  if (progressState.hasChecklist) {
    metaParts.push(
      <span key="checklist" className="whitespace-nowrap">
        {progressState.done} of {progressState.total}
      </span>
    );
  }
  if (hasLinks) {
    metaParts.push(
      <span
        key="links"
        title="Has reference link"
        className="inline-flex items-center"
      >
        <Link2 className="w-3.5 h-3.5" strokeWidth={1.5} />
      </span>
    );
  }
  if (task.priority === 'high') {
    metaParts.push(
      <span
        key="priority"
        className="text-[var(--text-primary)] font-medium whitespace-nowrap"
      >
        High
      </span>
    );
  }
  if (isBlocked) {
    metaParts.push(
      <span
        key="blocked"
        className="text-[var(--accent)] font-medium whitespace-nowrap"
      >
        Blocked
      </span>
    );
  }
  if (isUnsynced) {
    metaParts.push(
      <span
        key="unsynced"
        className="text-[var(--text-muted)] whitespace-nowrap"
      >
        Not synced yet
      </span>
    );
  }

  return (
    <motion.article
      layout={!motionOff && !isOverlay ? 'position' : false}
      initial={isOverlay ? false : { opacity: 0 }}
      animate={
        isOverlay
          ? { opacity: 1, scale: motionOff ? 1 : 1.02 }
          : isKeyboardGrabbed
          ? { opacity: 1, scale: motionOff ? 1 : 1.02 }
          : { opacity: 1, scale: 1 }
      }
      exit={{ opacity: 0, transition: { duration: 0.14 } }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      data-task-id={task.id}
      onPointerDown={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest('[data-card-menu]')) return;
        if (!isOverlay && !editingTitle && onPointerDragStart) {
          onPointerDragStart(e, task);
        }
      }}
      onClick={() => {
        if (!isOverlay && !editingTitle && !menuOpen) onSelect(task);
      }}
      tabIndex={isOverlay ? -1 : 0}
      role="button"
      aria-roledescription="draggable card"
      aria-grabbed={isKeyboardGrabbed || isOverlay}
      aria-label={`${task.title}, priority ${PRIORITY_LABEL[task.priority]}${
        isKeyboardGrabbed ? ', picked up for reordering' : ''
      }`}
      onKeyDown={(e) => {
        if (isOverlay || editingTitle || menuOpen) return;
        if (isKeyboardGrabbed && onKeyboardMove) {
          onKeyboardMove(e, task);
          return;
        }
        if (
          (e.key === 'ArrowUp' ||
            e.key === 'ArrowDown' ||
            e.key === 'ArrowLeft' ||
            e.key === 'ArrowRight') &&
          onArrowNavigate
        ) {
          onArrowNavigate(e, task);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          onSelect(task);
        } else if (
          (e.key === ' ' || e.key === 'g' || e.key === 'G') &&
          onKeyboardGrabToggle
        ) {
          e.preventDefault();
          onKeyboardGrabToggle(task);
        }
      }}
      style={{
        touchAction: isOverlay ? 'none' : 'pan-y',
      }}
      className={`group relative min-w-0 rounded-[6px] border select-none bg-[var(--bg-card)] transition-colors duration-150 ${
        isOverlay
          ? 'cursor-grabbing border-[var(--border-strong)] shadow-[var(--shadow-overlay)]'
          : isKeyboardGrabbed
          ? 'cursor-grabbing border-[var(--border-strong)] ring-2 ring-[var(--accent)]'
          : isFocusedInDrawer
          ? 'cursor-pointer border-[var(--border-strong)]'
          : 'cursor-grab border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
      }`}
    >
      {/* Hover-only subtle drag grip overlay at card edge without shifting title */}
      {!isOverlay && !editingTitle && (
        <span
          aria-hidden="true"
          className="hidden min-[700px]:inline-flex items-center justify-center pointer-events-none absolute left-0.5 top-3.5 text-[var(--text-muted)] opacity-0 group-hover:opacity-75 transition-opacity duration-150"
        >
          <GripVertical className="w-3 h-3" strokeWidth={1.5} />
        </span>
      )}

      <div className={isCompact ? 'px-3 py-2.5' : 'p-3'}>
        {focusedBy.length > 0 && (
          <div className="mb-1 text-[11px] text-[var(--text-secondary)] truncate">
            Editing: {focusedBy.map((u) => u.name).join(', ')}
          </div>
        )}

        {isKeyboardGrabbed && (
          <div className="mb-1.5 text-[11px] text-[var(--text-secondary)]">
            Arrow keys to move, Space to drop, Esc to cancel
          </div>
        )}

        {/* Title row flush left with meta line */}
        <div className="flex items-start gap-2 min-w-0">
          <div className="flex-1 min-w-0">
            {editingTitle ? (
              <input
                type="text"
                autoFocus
                value={titleDraft}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitInlineTitle}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') commitInlineTitle();
                  if (e.key === 'Escape') {
                    setTitleDraft(task.title);
                    setEditingTitle(false);
                  }
                }}
                className="w-full rounded-[6px] px-2 py-0.5 text-[14px] font-medium bg-[var(--bg-page)] border border-[var(--border-strong)] text-[var(--text-primary)] focus:outline-none"
              />
            ) : (
              <h4
                onDoubleClick={(e) => {
                  if (!isOverlay && onInlineUpdate) {
                    e.stopPropagation();
                    setEditingTitle(true);
                  }
                }}
                className={`text-[14px] font-medium leading-[1.45] wrap-anywhere line-clamp-2 ${
                  isDone
                    ? 'text-[var(--text-secondary)]'
                    : 'text-[var(--text-primary)]'
                }`}
              >
                {task.title}
              </h4>
            )}
          </div>

          {!isOverlay && !editingTitle && (
            <div className="relative shrink-0" ref={menuRef} data-card-menu>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  setConfirmForever(false);
                  setMenuOpen((prev) => !prev);
                }}
                aria-label={`Card actions for ${task.title}`}
                title="Card actions"
                aria-expanded={menuOpen}
                className={`p-1 -m-0.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-opacity duration-150 cursor-pointer ${
                  menuOpen
                    ? 'opacity-100'
                    : 'opacity-100 min-[700px]:opacity-0 min-[700px]:group-hover:opacity-100 min-[700px]:focus:opacity-100'
                }`}
              >
                <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
              </button>

              {menuOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 top-6 z-40 w-44 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onSelect(task);
                    }}
                    className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    Edit
                  </button>
                  {onInlineUpdate && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setEditingTitle(true);
                      }}
                      className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Rename
                    </button>
                  )}
                  {onDuplicateTask && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onDuplicateTask(task);
                      }}
                      className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Duplicate
                    </button>
                  )}
                  {onSaveAsTemplate && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onSaveAsTemplate(task);
                      }}
                      className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Save as template
                    </button>
                  )}
                  {onMoveToColumn && columns.length > 1 && (
                    <div className="my-1 border-t border-[var(--border-hairline)] pt-1">
                      <div className="px-3 py-1 text-[11px] text-[var(--text-secondary)]">
                        Move to
                      </div>
                      {columns
                        .filter((c) => c.id !== task.columnId)
                        .map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              setMenuOpen(false);
                              onMoveToColumn(task.id, c.id);
                            }}
                            className="w-full text-left px-3 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] truncate cursor-pointer"
                          >
                            {c.title}
                          </button>
                        ))}
                    </div>
                  )}
                  {(onDeleteTask || onDeleteForeverTask) && (
                    <div className="mt-1 border-t border-[var(--border-hairline)] pt-1">
                      {onDeleteTask && (
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            onDeleteTask(task.id);
                          }}
                          className="w-full text-left px-3 py-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          Delete
                        </button>
                      )}
                      {onDeleteForeverTask &&
                        (!confirmForever ? (
                          <button
                            type="button"
                            onClick={() => setConfirmForever(true)}
                            className="w-full text-left px-3 py-1.5 text-[12px] text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                          >
                            Delete forever
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setMenuOpen(false);
                              setConfirmForever(false);
                              onDeleteForeverTask(task.id);
                            }}
                            className="w-full text-left px-3 py-1.5 text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                          >
                            Confirm delete forever
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Single 12px meta line separated with middle dots */}
        {metaParts.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] leading-[1.4] text-[var(--text-secondary)] tabular-nums">
            {metaParts.map((part, idx) => (
              <span key={idx} className="inline-flex items-center gap-1.5">
                {idx > 0 && (
                  <span aria-hidden="true" className="text-[var(--text-muted)]">
                    ·
                  </span>
                )}
                {part}
              </span>
            ))}
          </div>
        )}

        {/* Plain #tag line (max 2 tags + +N) */}
        {visibleTags.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--text-secondary)]">
            {visibleTags.map((tag) => (
              <TagChip
                key={tag.id}
                tag={tag}
                active={activeTagFilter === tag.id}
                onClick={(e) => {
                  e.stopPropagation();
                  onTagClick(tag.id);
                }}
              />
            ))}
            {extraTagCount > 0 && (
              <span className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                +{extraTagCount}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Neutral 2px progress line inset above bottom card edge, only when checklist steps exist */}
      {progressState.hasChecklist && (
        <div
          className="mx-3 mb-2.5 h-[2px] bg-[var(--border-hairline)] overflow-hidden rounded-full"
          aria-label={`Checklist progress ${progressState.percent}%`}
        >
          <div
            className="h-full transition-all duration-200"
            style={{
              width: `${progressState.percent}%`,
              backgroundColor: 'var(--text-secondary)',
            }}
          />
        </div>
      )}
    </motion.article>
  );
}
