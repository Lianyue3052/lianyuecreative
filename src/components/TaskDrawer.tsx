import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  GripVertical,
  Link2,
  MoreHorizontal,
  Plus,
  X,
} from 'lucide-react';
import type {
  AttachmentType,
  CardAttachment,
  CardTemplate,
  Column,
  Priority,
  Subtask,
  Tag,
  Task,
  TaskComment,
} from '../types/kanban.ts';
import {
  addDaysIso,
  formatFullDate,
  formatRelativeDue,
  formatRelativeTime,
  formatShortDate,
  getDueStatus,
  getTodayIso,
  isDoneColumn,
  isPlannedAfterDue,
  normalizeTagName,
} from '../utils/taskHelpers.ts';
import { saveImage } from '../utils/imageStore.ts';
import { isProjectItem } from '../utils/projectHelpers.ts';
import {
  getIncomingBacklinks,
  getOutgoingLinks,
} from '../utils/workspaceData.ts';
import type {
  ActivityEvent,
  ProjectItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  copyTextToClipboard,
  fillPromptText,
  isPromptItem,
} from '../utils/promptHelpers.ts';
import { BlobAwareImage } from './BlobAwareImage.tsx';
import { TagChip } from './TagChip.tsx';

const MAX_TAGS_PER_CARD = 8;

interface TaskDrawerProps {
  mode: 'edit' | 'create';
  initialColumnId: string;
  task?: Task;
  columns: Column[];
  tags: Tag[];
  allTasks?: Task[];
  allItems?: WorkspaceItem[];
  cardEvents?: ActivityEvent[];
  cardTemplates?: CardTemplate[];
  actorName?: string;
  saveStatus?: 'saved' | 'saving';
  onClose: () => void;
  onCreateTask: (task: Task) => void;
  onUpdateTask: (taskId: string, patch: Partial<Task>) => void;
  onDeleteTask: (taskId: string) => void;
  onDeleteForeverTask?: (taskId: string) => void;
  onDuplicateTask?: (task: Task) => void;
  onSaveAsTemplate?: (task: Task) => void;
  onCreateTag: (tag: Tag) => void;
  onOpenLinkedItem?: (item: WorkspaceItem) => void;
  onCopyLinkedPrompt?: (item: WorkspaceItem) => void;
  onConvertStepToCard?: (
    stepTitle: string,
    columnId: string,
    parentTitle: string
  ) => void;
}

type DrawerTab = 'details' | 'checklist' | 'activity' | 'links';

export function TaskDrawer({
  mode,
  initialColumnId,
  task,
  columns,
  tags,
  allTasks = [],
  allItems = [],
  cardEvents = [],
  cardTemplates = [],
  actorName = 'Alex Mercer',
  saveStatus = 'saved',
  onClose,
  onCreateTask,
  onUpdateTask,
  onDeleteTask,
  onDeleteForeverTask,
  onDuplicateTask,
  onSaveAsTemplate,
  onCreateTag,
  onOpenLinkedItem,
  onCopyLinkedPrompt,
  onConvertStepToCard,
}: TaskDrawerProps) {
  const isEdit = mode === 'edit' && Boolean(task);

  const [activeTab, setActiveTab] = useState<DrawerTab>('details');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('saved');

  const [title, setTitle] = useState(task?.title ?? '');
  const [notes, setNotes] = useState(task?.notes ?? '');
  const [columnId, setColumnId] = useState(task?.columnId ?? initialColumnId);
  const [priority, setPriority] = useState<Priority>(task?.priority ?? 'medium');
  const [dueDate, setDueDate] = useState<string>(
    task?.dueDate ?? getTodayIso()
  );
  const [plannedFor, setPlannedFor] = useState<string>(task?.plannedFor ?? '');
  const [projectId, setProjectId] = useState<string>(task?.projectId ?? '');
  const [tagIds, setTagIds] = useState<string[]>(task?.tagIds ?? []);
  const [itemLinks, setItemLinks] = useState<string[]>(task?.links ?? []);
  const [linkQuery, setLinkQuery] = useState('');
  const [copiedLinkedPromptId, setCopiedLinkedPromptId] = useState<string | null>(
    null
  );
  const [subtasks, setSubtasks] = useState<Subtask[]>(task?.subtasks ?? []);
  const [comments, setComments] = useState<TaskComment[]>(task?.comments ?? []);
  const [newComment, setNewComment] = useState('');

  const [newSubtask, setNewSubtask] = useState('');
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [editingStepDraft, setEditingStepDraft] = useState('');
  const [dragStepId, setDragStepId] = useState<string | null>(null);
  const stepInputRef = useRef<HTMLInputElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const imageFileInputRef = useRef<HTMLInputElement | null>(null);

  // Typing-based tag input state
  const [tagInput, setTagInput] = useState('');
  const [tagDropdownOpen, setTagDropdownOpen] = useState(false);
  const [highlightedSuggestionIdx, setHighlightedSuggestionIdx] = useState(-1);
  const [tagLimitNotice, setTagLimitNotice] = useState(false);
  const [localCreatedTags, setLocalCreatedTags] = useState<Tag[]>([]);
  const tagInputRef = useRef<HTMLInputElement | null>(null);

  const [stageMenuOpen, setStageMenuOpen] = useState(false);
  const [dueMenuOpen, setDueMenuOpen] = useState(false);
  const [plannedMenuOpen, setPlannedMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [confirmDeleteForever, setConfirmDeleteForever] = useState(false);

  const [attachments, setAttachments] = useState<CardAttachment[]>(
    task?.attachments ?? []
  );
  const [attType, setAttType] = useState<AttachmentType>('link');
  const [attLabel, setAttLabel] = useState('');
  const [attValue, setAttValue] = useState('');

  // Re-sync local draft state whenever switching directly between items (e.g. clicking a linked item)
  useEffect(() => {
    setTitle(task?.title ?? '');
    setNotes(task?.notes ?? '');
    setColumnId(task?.columnId ?? initialColumnId);
    setPriority(task?.priority ?? 'medium');
    setDueDate(task?.dueDate ?? getTodayIso());
    setPlannedFor(task?.plannedFor ?? '');
    setProjectId(task?.projectId ?? '');
    setTagIds(task?.tagIds ?? []);
    setItemLinks(task?.links ?? []);
    setSubtasks(task?.subtasks ?? []);
    setComments(task?.comments ?? []);
    setAttachments(task?.attachments ?? []);
    setLinkQuery('');
    setConfirmDeleteForever(false);
    setMoreMenuOpen(false);
    setPlannedMenuOpen(false);
  }, [task?.id, initialColumnId]);

  const knownTags = useMemo(() => {
    const map = new Map<string, Tag>();
    for (const t of tags) map.set(t.id, t);
    for (const t of localCreatedTags) map.set(t.id, t);
    return Array.from(map.values());
  }, [tags, localCreatedTags]);

  // Only existing tags currently used by at least one card on the board
  const usedTagIds = useMemo(() => {
    const set = new Set<string>();
    for (const t of allTasks) {
      if (isEdit && task && t.id === task.id) {
        for (const id of tagIds) set.add(id);
      } else {
        for (const id of t.tagIds) set.add(id);
      }
    }
    return set;
  }, [allTasks, isEdit, tagIds, task]);

  const tagSuggestions = useMemo(() => {
    if (tagIds.length >= MAX_TAGS_PER_CARD) return [];
    const query = normalizeTagName(tagInput);
    if (!query) return [];
    return knownTags.filter(
      (t) =>
        usedTagIds.has(t.id) &&
        !tagIds.includes(t.id) &&
        normalizeTagName(t.name).includes(query)
    );
  }, [knownTags, tagIds, tagInput, usedTagIds]);

  useEffect(() => {
    setHighlightedSuggestionIdx(-1);
  }, [tagInput]);

  useEffect(() => {
    if (!isEdit && window.innerWidth >= 700) {
      window.setTimeout(() => titleInputRef.current?.focus(), 40);
    }
  }, [isEdit]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editingStepId) {
        setEditingStepId(null);
        return;
      }
      if (tagInput.trim() || tagDropdownOpen) {
        setTagInput('');
        setTagDropdownOpen(false);
        setHighlightedSuggestionIdx(-1);
        return;
      }
      if (stageMenuOpen || dueMenuOpen || plannedMenuOpen || moreMenuOpen) {
        setStageMenuOpen(false);
        setDueMenuOpen(false);
        setPlannedMenuOpen(false);
        setMoreMenuOpen(false);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    dueMenuOpen,
    editingStepId,
    moreMenuOpen,
    onClose,
    plannedMenuOpen,
    stageMenuOpen,
    tagDropdownOpen,
    tagInput,
  ]);

  const pulseSaved = () => {
    setSaveState('saving');
    window.setTimeout(() => setSaveState('saved'), 300);
  };

  const handleFieldCommit = (patch: Partial<Task>) => {
    if (isEdit && task) {
      pulseSaved();
      onUpdateTask(task.id, patch);
    }
  };

  const handleApplyTemplate = (tplId: string) => {
    const tpl = cardTemplates.find((t) => t.id === tplId);
    if (!tpl) return;
    if (!title.trim()) setTitle(tpl.titlePattern || tpl.name);
    if (tpl.description) setNotes(tpl.description);
    setPriority(tpl.priority);

    const resolvedIds: string[] = [];
    for (const id of tpl.tagIds ?? []) {
      if (knownTags.some((t) => t.id === id) && !resolvedIds.includes(id)) {
        resolvedIds.push(id);
      }
    }
    const extraNames: string[] = [];
    for (const rawName of tpl.tags ?? []) {
      const norm = normalizeTagName(rawName);
      if (!norm) continue;
      const found = knownTags.find((t) => normalizeTagName(t.name) === norm);
      if (found) {
        if (!resolvedIds.includes(found.id)) resolvedIds.push(found.id);
      } else {
        extraNames.push(norm);
      }
    }
    const createdTags: Tag[] = [];
    for (const norm of extraNames) {
      if (resolvedIds.length >= MAX_TAGS_PER_CARD) break;
      const created: Tag = {
        id: `tag-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 5)}`,
        name: norm,
      };
      createdTags.push(created);
      onCreateTag(created);
      resolvedIds.push(created.id);
    }
    if (createdTags.length > 0) {
      setLocalCreatedTags((prev) => [...prev, ...createdTags]);
    }
    setTagIds(resolvedIds.slice(0, MAX_TAGS_PER_CARD));
    setSubtasks(
      tpl.checklist.map((item, idx) => ({
        id: `st-${Date.now().toString(36)}-${idx}`,
        title: item,
        completed: false,
      }))
    );
  };

  const addTagsByRawNames = (rawPieces: string[]) => {
    let nextTagIds = [...tagIds];
    const newlyCreated: Tag[] = [];

    for (const piece of rawPieces) {
      const normalized = normalizeTagName(piece);
      if (!normalized) continue;

      if (nextTagIds.length >= MAX_TAGS_PER_CARD) {
        setTagLimitNotice(true);
        break;
      }

      const existing = [...knownTags, ...newlyCreated].find(
        (t) => normalizeTagName(t.name) === normalized
      );

      if (existing) {
        if (!nextTagIds.includes(existing.id)) {
          nextTagIds.push(existing.id);
        }
      } else {
        const created: Tag = {
          id: `tag-${Date.now().toString(36)}-${Math.random()
            .toString(36)
            .slice(2, 5)}`,
          name: normalized,
        };
        newlyCreated.push(created);
        onCreateTag(created);
        nextTagIds.push(created.id);
      }
    }

    if (newlyCreated.length > 0) {
      setLocalCreatedTags((prev) => [...prev, ...newlyCreated]);
    }

    if (nextTagIds.length !== tagIds.length) {
      setTagIds(nextTagIds);
      handleFieldCommit({ tagIds: nextTagIds });
    }
    if (nextTagIds.length < MAX_TAGS_PER_CARD) {
      setTagLimitNotice(false);
    }
  };

  const handleRemoveTag = (tagId: string) => {
    const next = tagIds.filter((id) => id !== tagId);
    setTagIds(next);
    setTagLimitNotice(false);
    handleFieldCommit({ tagIds: next });
  };

  const handleSelectSuggestion = (tag: Tag) => {
    if (tagIds.length >= MAX_TAGS_PER_CARD) {
      setTagLimitNotice(true);
      return;
    }
    if (!tagIds.includes(tag.id)) {
      const next = [...tagIds, tag.id];
      setTagIds(next);
      handleFieldCommit({ tagIds: next });
    }
    setTagInput('');
    setTagDropdownOpen(false);
    setHighlightedSuggestionIdx(-1);
    window.requestAnimationFrame(() => tagInputRef.current?.focus());
  };

  const commitSubtasks = (next: Subtask[]) => {
    setSubtasks(next);
    if (next.length > 0) {
      const doneCount = next.filter((s) => s.completed).length;
      const pct = Math.round((doneCount / next.length) * 100);
      handleFieldCommit({ subtasks: next, progress: pct, progressManual: false });
    } else {
      handleFieldCommit({ subtasks: next, progress: 0, progressManual: false });
    }
  };

  const handleSubtaskToggle = (subtaskId: string) => {
    const next = subtasks.map((s) =>
      s.id === subtaskId ? { ...s, completed: !s.completed } : s
    );
    commitSubtasks(next);
  };

  const handleAddSubtask = () => {
    const trimmed = newSubtask.trim();
    if (!trimmed) return;
    const next = [
      ...subtasks,
      { id: `st-${Date.now().toString(36)}`, title: trimmed, completed: false },
    ];
    setNewSubtask('');
    commitSubtasks(next);
    window.requestAnimationFrame(() => stepInputRef.current?.focus());
  };

  const handlePasteSteps = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const raw = e.clipboardData.getData('text');
    if (!raw.includes('\n')) return;
    e.preventDefault();
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-*[\]\sx]+/i, '').trim())
      .filter(Boolean);
    if (lines.length === 0) return;
    const added: Subtask[] = lines.map((line, i) => ({
      id: `st-${Date.now().toString(36)}-${i}`,
      title: line,
      completed: false,
    }));
    commitSubtasks([...subtasks, ...added]);
    setNewSubtask('');
  };

  const handleStepDrop = (targetId: string) => {
    if (!dragStepId || dragStepId === targetId) {
      setDragStepId(null);
      return;
    }
    const fromIdx = subtasks.findIndex((s) => s.id === dragStepId);
    const toIdx = subtasks.findIndex((s) => s.id === targetId);
    if (fromIdx === -1 || toIdx === -1) {
      setDragStepId(null);
      return;
    }
    const copy = [...subtasks];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    setDragStepId(null);
    commitSubtasks(copy);
  };

  const handleRemoveSubtask = (subtaskId: string) => {
    commitSubtasks(subtasks.filter((s) => s.id !== subtaskId));
  };

  const handleCommitStepEdit = (subtaskId: string) => {
    const trimmed = editingStepDraft.trim();
    setEditingStepId(null);
    if (!trimmed) return;
    const next = subtasks.map((s) =>
      s.id === subtaskId ? { ...s, title: trimmed } : s
    );
    commitSubtasks(next);
  };

  const handleAddAttachment = (forcedType?: AttachmentType) => {
    const activeType = forcedType ?? attType;
    const val = attValue.trim();
    if (!val) return;
    const label =
      attLabel.trim() ||
      (activeType === 'swatch'
        ? val.toUpperCase()
        : activeType === 'image'
        ? 'Image'
        : val.replace(/^https?:\/\//, '').slice(0, 28));
    const item: CardAttachment = {
      id: `att-${Date.now().toString(36)}`,
      type: activeType,
      label,
      value: val,
    };
    const next = [...attachments, item];
    setAttachments(next);
    setAttLabel('');
    setAttValue(activeType === 'swatch' ? '#D9480F' : '');
    handleFieldCommit({
      attachments: next,
      attachmentsCount: Math.max(task?.attachmentsCount ?? 0, next.length),
    });
  };

  const handleRemoveAttachment = (attId: string) => {
    const next = attachments.filter((a) => a.id !== attId);
    setAttachments(next);
    handleFieldCommit({
      attachments: next,
      attachmentsCount: next.length,
    });
  };

  const handleAddComment = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newComment.trim();
    if (!trimmed) return;
    const entry: TaskComment = {
      id: `cmt-${Date.now().toString(36)}`,
      authorName: actorName,
      text: trimmed,
      createdAt: Date.now(),
    };
    const next = [entry, ...comments];
    setComments(next);
    setNewComment('');
    handleFieldCommit({
      comments: next,
      commentsCount: Math.max((task?.commentsCount ?? 0) + 1, next.length),
    });
  };

  const handleUploadImageBlob = async (file: File) => {
    try {
      const saved = await saveImage({
        file,
        ownerItemId: task?.id ?? 'card',
        name: file.name,
      });
      const label = attLabel.trim() || file.name || 'Image';
      const item: CardAttachment = {
        id: `att-${Date.now().toString(36)}`,
        type: 'image',
        label,
        value: saved.ref,
      };
      const next = [...attachments, item];
      setAttachments(next);
      setAttLabel('');
      setAttValue('');
      handleFieldCommit({
        attachments: next,
        attachmentsCount: Math.max(task?.attachmentsCount ?? 0, next.length),
      });
    } catch {
      // Skip non-image or oversized attachments cleanly
    }
  };

  const handleLinkItem = (targetId: string) => {
    if (task && targetId === task.id) return;
    if (itemLinks.includes(targetId)) return;
    const next = [...itemLinks, targetId];
    setItemLinks(next);
    setLinkQuery('');
    handleFieldCommit({ links: next });
  };

  const handleUnlinkItem = (targetId: string) => {
    const next = itemLinks.filter((id) => id !== targetId);
    setItemLinks(next);
    handleFieldCommit({ links: next });
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const doneCount = subtasks.filter((s) => s.completed).length;
    onCreateTask({
      id: `task-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 6)}`,
      columnId,
      order: 999,
      title: title.trim(),
      notes: notes.trim(),
      priority,
      progress:
        subtasks.length > 0 ? Math.round((doneCount / subtasks.length) * 100) : 0,
      progressManual: false,
      dueDate,
      ...(plannedFor ? { plannedFor } : {}),
      ...(projectId ? { projectId } : {}),
      tagIds: tagIds.slice(0, MAX_TAGS_PER_CARD),
      subtasks,
      attachmentsCount: attachments.length,
      commentsCount: comments.length,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      archivedAt: null,
      links: itemLinks,
      attachments: attachments.length > 0 ? attachments : undefined,
      comments: comments.length > 0 ? comments : undefined,
    });
    onClose();
  };

  const handleFocusCapture = (e: React.FocusEvent<HTMLFormElement>) => {
    const target = e.target as HTMLElement;
    if (
      window.innerWidth < 700 &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
    ) {
      window.setTimeout(() => {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 220);
    }
  };

  const currentColumn = columns.find((c) => c.id === columnId);
  const dueStatus = getDueStatus(dueDate, isDoneColumn(currentColumn));
  const afterDue = isPlannedAfterDue(plannedFor, dueDate);
  const selectableProjects = useMemo(() => {
    const allProjs = allItems.filter(
      (i): i is WorkspaceItem<ProjectItemData> =>
        isProjectItem(i) && i.archivedAt === null
    );
    return allProjs
      .filter((p) => p.data.status === 'active' || p.id === projectId)
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [allItems, projectId]);
  const linkAttachments = attachments.filter((a) => a.type === 'link');
  const mediaAttachments = attachments.filter((a) => a.type !== 'link');
  const doneSteps = subtasks.filter((s) => s.completed).length;
  const sortedCardEvents = useMemo(
    () => [...cardEvents].sort((a, b) => b.timestamp - a.timestamp),
    [cardEvents]
  );
  const focusSessionsForCard = useMemo(
    () => sortedCardEvents.filter((e) => e.type === 'focus_finished'),
    [sortedCardEvents]
  );
  const totalFocusMinutes = useMemo(
    () =>
      focusSessionsForCard.reduce((acc, e) => acc + (e.minutes ?? 0), 0),
    [focusSessionsForCard]
  );
  const activityCount =
    comments.length + mediaAttachments.length + sortedCardEvents.length;
  const attachedTags = tagIds
    .map((id) => knownTags.find((t) => t.id === id))
    .filter((t): t is Tag => Boolean(t));

  const outgoingItemLinks = useMemo(
    () => getOutgoingLinks({ links: itemLinks }, allItems),
    [itemLinks, allItems]
  );
  const incomingBacklinks = useMemo(
    () => (task ? getIncomingBacklinks(task.id, allItems) : []),
    [task, allItems]
  );
  const linkPickerMatches = useMemo(() => {
    const q = linkQuery.trim().toLowerCase();
    return allItems
      .filter(
        (item) =>
          item.archivedAt === null &&
          item.id !== task?.id &&
          !itemLinks.includes(item.id) &&
          (!q || item.title.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [allItems, itemLinks, linkQuery, task?.id]);
  const totalLinksTabCount =
    outgoingItemLinks.length + incomingBacklinks.length + linkAttachments.length;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className="fixed inset-0 z-50 flex justify-end bg-black/25"
      onClick={onClose}
    >
      <motion.aside
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        aria-label={isEdit ? 'Card details' : 'New card'}
        className="w-full min-[700px]:max-w-[480px] h-[100dvh] bg-[var(--bg-card)] min-[700px]:border-l border-[var(--border-hairline)] flex flex-col overflow-x-hidden shadow-[var(--shadow-overlay)]"
      >
        {/* Sticky Header */}
        <div className="sticky top-0 z-20 shrink-0 px-4 min-[700px]:px-6 py-3 min-[700px]:py-4 border-b border-[var(--border-hairline)] bg-[var(--bg-card)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              title="Back"
              aria-label="Back"
              data-tap-target
              className="min-[700px]:hidden p-2 -ml-2 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
            </button>
            <div className="flex items-baseline gap-2.5 min-w-0">
              <span className="text-[16px] font-medium text-[var(--text-primary)] truncate">
                {isEdit ? 'Card details' : 'New card'}
              </span>
              {isEdit && (
                <span className="text-[12px] text-[var(--text-muted)] shrink-0">
                  {saveState === 'saving' || saveStatus === 'saving'
                    ? 'Saving...'
                    : 'Saved'}
                </span>
              )}
            </div>
          </div>

          <div className="relative flex items-center gap-1 shrink-0">
            {isEdit && task && onDuplicateTask && (
              <button
                type="button"
                onClick={() => {
                  onDuplicateTask(task);
                  onClose();
                }}
                title="Duplicate card"
                aria-label="Duplicate card"
                data-tap-target
                className="p-2 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <Copy className="w-4 h-4" strokeWidth={1.5} />
              </button>
            )}

            {isEdit && task && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen((p) => !p);
                    setConfirmDeleteForever(false);
                  }}
                  title="More card actions"
                  aria-label="More card actions"
                  aria-expanded={moreMenuOpen}
                  data-tap-target
                  className="p-2 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
                </button>
                {moreMenuOpen && (
                  <div className="absolute right-0 top-10 z-40 w-48 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] p-1.5 space-y-0.5">
                    {onSaveAsTemplate && (
                      <button
                        type="button"
                        onClick={() => {
                          onSaveAsTemplate({
                            ...task,
                            title: title.trim() || task.title,
                            notes,
                            priority,
                            tagIds,
                            subtasks,
                          });
                          setMoreMenuOpen(false);
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-[6px] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        Save as template
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        onDeleteTask(task.id);
                        onClose();
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-[6px] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Delete card
                    </button>

                    {onDeleteForeverTask &&
                      (!confirmDeleteForever ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteForever(true)}
                          className="w-full text-left px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          Delete forever
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteForeverTask(task.id);
                            onClose();
                          }}
                          className="w-full text-left px-2.5 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:opacity-90 cursor-pointer"
                        >
                          Confirm delete forever
                        </button>
                      ))}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              title="Close panel"
              aria-label="Close panel"
              className="hidden min-[700px]:inline-flex p-2 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {/* Clean Tab Bar */}
        <div className="shrink-0 px-4 min-[700px]:px-6 border-b border-[var(--border-hairline)] flex items-center gap-4 min-[700px]:gap-5 overflow-x-auto kanban-scroll">
          {(
            [
              { id: 'details', label: 'Details' },
              {
                id: 'checklist',
                label: `Checklist (${subtasks.length})`,
              },
              {
                id: 'activity',
                label: `Activity (${activityCount})`,
              },
              {
                id: 'links',
                label: `Links (${totalLinksTabCount})`,
              },
            ] as { id: DrawerTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`py-2.5 text-[13px] font-medium whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                activeTab === t.id
                  ? 'border-[var(--accent)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <form
          onSubmit={handleCreateSubmit}
          onFocusCapture={handleFocusCapture}
          className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden kanban-scroll p-4 min-[700px]:p-6 space-y-6"
        >
          {activeTab === 'details' && (
            <>
              {!isEdit && cardTemplates.length > 0 && (
                <div className="flex items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
                  <span className="text-[12px] text-[var(--text-secondary)]">
                    Template
                  </span>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) handleApplyTemplate(e.target.value);
                    }}
                    className="rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
                  >
                    <option value="">Blank card</option>
                    {cardTemplates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Title */}
              <div className="min-w-0">
                <label className="block text-[12px] text-[var(--text-secondary)] mb-1.5">
                  Title
                </label>
                <input
                  ref={titleInputRef}
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onBlur={() => {
                    if (isEdit && task && title.trim() && title !== task.title) {
                      handleFieldCommit({ title: title.trim() });
                    }
                  }}
                  placeholder="Card title"
                  className="w-full min-w-0 rounded-[6px] px-3 py-2 text-[16px] font-medium bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                />
              </div>

              {/* Stage & Due date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-[var(--border-hairline)] min-w-0">
                <div className="relative min-w-0">
                  <label className="block text-[12px] text-[var(--text-secondary)] mb-1.5">
                    Stage
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setStageMenuOpen((p) => !p);
                      setDueMenuOpen(false);
                      setPlannedMenuOpen(false);
                    }}
                    className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-left hover:border-[var(--border-strong)] cursor-pointer truncate"
                  >
                    {currentColumn?.title ?? 'Select stage'}
                  </button>
                  {stageMenuOpen && (
                    <div className="absolute left-0 right-0 top-[62px] z-30 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] p-1 space-y-0.5">
                      {columns.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setColumnId(c.id);
                            handleFieldCommit({ columnId: c.id });
                            setStageMenuOpen(false);
                          }}
                          className={`w-full text-left px-2.5 py-1.5 rounded-[4px] text-[13px] flex items-center justify-between cursor-pointer ${
                            c.id === columnId
                              ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                          }`}
                        >
                          <span className="truncate">{c.title}</span>
                          {c.id === columnId && <Check className="w-4 h-4 shrink-0" strokeWidth={1.5} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="relative min-w-0">
                  <label className="block text-[12px] text-[var(--text-secondary)] mb-1.5">
                    Due date
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setDueMenuOpen((p) => !p);
                      setStageMenuOpen(false);
                      setPlannedMenuOpen(false);
                    }}
                    title={dueDate ? formatFullDate(dueDate) : 'Set due date'}
                    className="w-full rounded-[6px] px-3 py-2 text-[13px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] flex items-center justify-between gap-2 hover:border-[var(--border-strong)] cursor-pointer"
                  >
                    <span
                      className={
                        dueStatus === 'overdue'
                          ? 'text-[var(--accent)] font-medium'
                          : ''
                      }
                    >
                      {dueDate ? formatShortDate(dueDate) : 'No date'}
                    </span>
                    {dueDate && (
                      <span
                        className={`text-[12px] ${
                          dueStatus === 'overdue'
                            ? 'text-[var(--accent)]'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {formatRelativeDue(dueDate)}
                      </span>
                    )}
                  </button>
                  {dueMenuOpen && (
                    <div className="absolute left-0 right-0 top-[62px] z-30 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] p-2.5 space-y-2">
                      <div className="grid grid-cols-3 gap-1">
                        {[
                          { label: 'Today', days: 0 },
                          { label: 'Tomorrow', days: 1 },
                          { label: 'Next week', days: 7 },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                              const next = addDaysIso(preset.days);
                              setDueDate(next);
                              handleFieldCommit({ dueDate: next });
                              setDueMenuOpen(false);
                            }}
                            className="px-2 py-1 rounded-[4px] text-[12px] bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] text-[var(--text-secondary)] cursor-pointer"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                      <input
                        type="date"
                        value={dueDate}
                        onChange={(e) => {
                          setDueDate(e.target.value);
                          handleFieldCommit({ dueDate: e.target.value });
                        }}
                        className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Planned for & Project */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 min-w-0">
                <div className="relative min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-[12px] text-[var(--text-secondary)]">
                      Planned for
                    </label>
                    {afterDue && (
                      <span
                        className="text-[11px]"
                        style={{ color: 'var(--accent)', opacity: 0.85 }}
                      >
                        After due date
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPlannedMenuOpen((p) => !p);
                      setDueMenuOpen(false);
                      setStageMenuOpen(false);
                    }}
                    title={plannedFor ? formatFullDate(plannedFor) : 'Set planned day'}
                    className="w-full rounded-[6px] px-3 py-2 text-[13px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] flex items-center justify-between gap-2 hover:border-[var(--border-strong)] cursor-pointer"
                  >
                    <span className={plannedFor ? '' : 'text-[var(--text-secondary)]'}>
                      {plannedFor ? formatShortDate(plannedFor) : 'Unscheduled'}
                    </span>
                    {plannedFor && (
                      <span className="text-[12px] text-[var(--text-secondary)]">
                        {formatRelativeDue(plannedFor)}
                      </span>
                    )}
                  </button>
                  {plannedMenuOpen && (
                    <div className="absolute left-0 right-0 top-[62px] z-30 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] p-2.5 space-y-2">
                      <div className="grid grid-cols-3 gap-1">
                        {[
                          { label: 'Today', days: 0 },
                          { label: 'Tomorrow', days: 1 },
                          { label: 'Next week', days: 7 },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                              const next = addDaysIso(preset.days);
                              setPlannedFor(next);
                              handleFieldCommit({ plannedFor: next });
                              setPlannedMenuOpen(false);
                            }}
                            className="px-2 py-1 rounded-[4px] text-[12px] bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] text-[var(--text-secondary)] cursor-pointer"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                      <input
                        type="date"
                        value={plannedFor}
                        onChange={(e) => {
                          setPlannedFor(e.target.value);
                          handleFieldCommit({ plannedFor: e.target.value || undefined });
                        }}
                        className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      />
                      {plannedFor && (
                        <button
                          type="button"
                          onClick={() => {
                            setPlannedFor('');
                            handleFieldCommit({ plannedFor: '' });
                            setPlannedMenuOpen(false);
                          }}
                          className="w-full text-left px-2 py-1 rounded-[4px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          Clear planned date
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="min-w-0">
                  <label
                    htmlFor="card-project-select"
                    className="block text-[12px] text-[var(--text-secondary)] mb-1.5"
                  >
                    Project
                  </label>
                  <select
                    id="card-project-select"
                    value={projectId}
                    onChange={(e) => {
                      const nextProj = e.target.value;
                      setProjectId(nextProj);
                      handleFieldCommit({ projectId: nextProj || null });
                    }}
                    className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                  >
                    <option value="">None</option>
                    {selectableProjects.map((proj) => (
                      <option key={proj.id} value={proj.id}>
                        {proj.title}
                        {proj.data.status !== 'active'
                          ? ` (${proj.data.status})`
                          : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Priority */}
              <div className="pt-4 border-t border-[var(--border-hairline)]">
                <label className="block text-[12px] text-[var(--text-secondary)] mb-1.5">
                  Priority
                </label>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-[6px] bg-[var(--bg-subtle)] border border-[var(--border-hairline)]">
                  {(['low', 'medium', 'high'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => {
                        setPriority(p);
                        handleFieldCommit({ priority: p });
                      }}
                      className={`py-1.5 text-[12px] rounded-[4px] capitalize transition-colors cursor-pointer ${
                        priority === p
                          ? 'bg-[var(--bg-card)] text-[var(--text-primary)] font-medium border border-[var(--border-hairline)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              {/* Description */}
              <div className="pt-4 border-t border-[var(--border-hairline)] min-w-0">
                <label className="block text-[12px] text-[var(--text-secondary)] mb-1.5">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  onBlur={() => {
                    if (isEdit && task && notes !== task.notes) {
                      handleFieldCommit({ notes });
                    }
                  }}
                  placeholder="Add context or working notes"
                  className="w-full min-w-0 rounded-[6px] px-3 py-2 text-[14px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
              </div>

              {/* Tags by Typing */}
              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2.5 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] text-[var(--text-secondary)]">
                    Tags
                  </span>
                  {(tagLimitNotice || tagIds.length >= MAX_TAGS_PER_CARD) && (
                    <span className="text-[12px] text-[var(--text-secondary)]">
                      Up to {MAX_TAGS_PER_CARD} tags
                    </span>
                  )}
                </div>

                {attachedTags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                    {attachedTags.map((tag) => (
                      <TagChip
                        key={tag.id}
                        tag={tag}
                        onRemove={() => handleRemoveTag(tag.id)}
                      />
                    ))}
                  </div>
                )}

                <div className="relative">
                  <input
                    ref={tagInputRef}
                    type="text"
                    value={tagInput}
                    onFocus={() => setTagDropdownOpen(true)}
                    onBlur={() => {
                      window.setTimeout(() => setTagDropdownOpen(false), 140);
                    }}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val.includes(',')) {
                        const pieces = val.split(',');
                        const lastPiece = pieces.pop() ?? '';
                        addTagsByRawNames(pieces);
                        setTagInput(lastPiece);
                        return;
                      }
                      setTagInput(val);
                      setTagDropdownOpen(true);
                    }}
                    onPaste={(e) => {
                      const raw = e.clipboardData.getData('text');
                      if (/[,\r\n]/.test(raw)) {
                        e.preventDefault();
                        addTagsByRawNames(raw.split(/[,\r\n]+/));
                        setTagInput('');
                        window.requestAnimationFrame(() =>
                          tagInputRef.current?.focus()
                        );
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown' && tagSuggestions.length > 0) {
                        e.preventDefault();
                        setTagDropdownOpen(true);
                        setHighlightedSuggestionIdx((i) =>
                          (i + 1) % tagSuggestions.length
                        );
                        return;
                      }
                      if (e.key === 'ArrowUp' && tagSuggestions.length > 0) {
                        e.preventDefault();
                        setTagDropdownOpen(true);
                        setHighlightedSuggestionIdx((i) =>
                          i <= 0 ? tagSuggestions.length - 1 : i - 1
                        );
                        return;
                      }
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        if (
                          tagDropdownOpen &&
                          highlightedSuggestionIdx >= 0 &&
                          tagSuggestions[highlightedSuggestionIdx]
                        ) {
                          handleSelectSuggestion(
                            tagSuggestions[highlightedSuggestionIdx]
                          );
                          return;
                        }
                        if (tagInput.trim()) {
                          addTagsByRawNames([tagInput]);
                          setTagInput('');
                          setTagDropdownOpen(false);
                          window.requestAnimationFrame(() =>
                            tagInputRef.current?.focus()
                          );
                        }
                        return;
                      }
                      if (e.key === 'Backspace' && !tagInput && tagIds.length > 0) {
                        e.preventDefault();
                        handleRemoveTag(tagIds[tagIds.length - 1]);
                        return;
                      }
                      if (e.key === 'Escape') {
                        if (tagInput || tagDropdownOpen) {
                          e.preventDefault();
                          e.stopPropagation();
                          setTagInput('');
                          setTagDropdownOpen(false);
                          setHighlightedSuggestionIdx(-1);
                        }
                      }
                    }}
                    placeholder="Add tags, press Enter or comma"
                    aria-label="Add tags"
                    className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                  />

                  {tagDropdownOpen && tagSuggestions.length > 0 && (
                    <div
                      role="listbox"
                      aria-label="Existing tags"
                      className="absolute left-0 right-0 top-full mt-1 z-30 max-h-44 overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1"
                    >
                      {tagSuggestions.map((s, idx) => (
                        <button
                          key={s.id}
                          type="button"
                          role="option"
                          aria-selected={idx === highlightedSuggestionIdx}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectSuggestion(s);
                          }}
                          className={`w-full text-left px-3 py-1.5 text-[13px] cursor-pointer ${
                            idx === highlightedSuggestionIdx
                              ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          #{s.name.replace(/^#+/, '').toLowerCase()}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {activeTab === 'checklist' && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                  <span>Checklist steps</span>
                  <span className="tabular-nums text-[var(--text-primary)]">
                    {doneSteps} of {subtasks.length}
                  </span>
                </div>
                <div className="h-[2px] w-full bg-[var(--border-hairline)] overflow-hidden">
                  <div
                    className="h-full transition-all duration-200"
                    style={{
                      width: `${
                        subtasks.length > 0
                          ? Math.round((doneSteps / subtasks.length) * 100)
                          : 0
                      }%`,
                      backgroundColor: 'var(--text-secondary)',
                    }}
                  />
                </div>
              </div>

              <div className="divide-y divide-[var(--border-hairline)]">
                {subtasks.length === 0 && (
                  <p className="text-[13px] text-[var(--text-secondary)] py-4">
                    Add steps below, or paste a list to split lines automatically.
                  </p>
                )}
                {subtasks.map((st) => (
                  <div
                    key={st.id}
                    draggable
                    onDragStart={() => setDragStepId(st.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => handleStepDrop(st.id)}
                    className="group/step flex items-center justify-between gap-2 py-2.5 min-w-0"
                  >
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <span
                        className="text-[var(--text-secondary)] opacity-50 cursor-grab shrink-0"
                        title="Drag to reorder"
                      >
                        <GripVertical className="w-4 h-4" strokeWidth={1.5} />
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSubtaskToggle(st.id)}
                        aria-label={`Toggle ${st.title}`}
                        className={`w-4 h-4 rounded-[4px] border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                          st.completed
                            ? 'bg-[var(--text-primary)] border-[var(--text-primary)] text-[var(--bg-card)]'
                            : 'border-[var(--border-strong)] bg-[var(--bg-page)]'
                        }`}
                      >
                        {st.completed && <Check className="w-3 h-3" strokeWidth={2} />}
                      </button>

                      {editingStepId === st.id ? (
                        <input
                          type="text"
                          autoFocus
                          value={editingStepDraft}
                          onChange={(e) => setEditingStepDraft(e.target.value)}
                          onBlur={() => handleCommitStepEdit(st.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleCommitStepEdit(st.id);
                            }
                          }}
                          className="flex-1 min-w-0 rounded-[4px] px-1.5 py-0.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-strong)] text-[var(--text-primary)]"
                        />
                      ) : (
                        <span
                          onDoubleClick={() => {
                            setEditingStepId(st.id);
                            setEditingStepDraft(st.title);
                          }}
                          className={`text-[13px] wrap-anywhere cursor-text flex-1 ${
                            st.completed
                              ? 'line-through text-[var(--text-secondary)]'
                              : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {st.title}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {onConvertStepToCard && (
                        <button
                          type="button"
                          title="Convert step to card"
                          onClick={() => {
                            onConvertStepToCard(st.title, columnId, title || 'Card');
                            handleRemoveSubtask(st.id);
                          }}
                          className="opacity-100 min-[700px]:opacity-0 min-[700px]:group-hover/step:opacity-100 min-[700px]:focus:opacity-100 px-1.5 py-0.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                          <span>Card</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveSubtask(st.id)}
                        title="Remove step"
                        aria-label="Remove step"
                        className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <X className="w-4 h-4" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex gap-2 pt-2">
                <input
                  ref={stepInputRef}
                  type="text"
                  value={newSubtask}
                  onChange={(e) => setNewSubtask(e.target.value)}
                  onPaste={handlePasteSteps}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddSubtask();
                    }
                  }}
                  placeholder="Add step"
                  className="flex-1 min-w-0 rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
                <button
                  type="button"
                  onClick={handleAddSubtask}
                  disabled={!newSubtask.trim()}
                  className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium border border-[var(--border-hairline)] text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Plus className="w-4 h-4" strokeWidth={1.5} />
                  <span>Add</span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'activity' && (
            <div className="space-y-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                  <span>Notes and discussion</span>
                  <span className="tabular-nums">
                    {comments.length} {comments.length === 1 ? 'note' : 'notes'} ·{' '}
                    {mediaAttachments.length}{' '}
                    {mediaAttachments.length === 1 ? 'file' : 'files'}
                  </span>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newComment}
                    onChange={(e) => setNewComment(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddComment(e);
                      }
                    }}
                    placeholder="Write a note"
                    className="flex-1 min-w-0 rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                  />
                  <button
                    type="button"
                    onClick={handleAddComment}
                    disabled={!newComment.trim()}
                    className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium text-[var(--bg-card)] bg-[var(--text-primary)] hover:opacity-90 disabled:opacity-45 cursor-pointer shrink-0"
                  >
                    Post
                  </button>
                </div>

                {comments.length === 0 ? (
                  <p className="text-[13px] text-[var(--text-secondary)] py-3">
                    No notes yet.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {comments.map((c) => (
                      <div key={c.id} className="py-3 text-[13px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[var(--text-primary)]">
                            {c.authorName}
                          </span>
                          <span className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                            {formatRelativeTime(c.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1 text-[var(--text-secondary)] wrap-anywhere">
                          {c.text}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
                <span className="block text-[12px] text-[var(--text-secondary)]">
                  Swatches and images ({mediaAttachments.length})
                </span>
                {mediaAttachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center justify-between gap-2 py-2 border-b border-[var(--border-hairline)] text-[13px]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {att.type === 'swatch' ? (
                        <span
                          className="w-4 h-4 rounded-[4px] border border-[var(--border-hairline)] shrink-0"
                          style={{ backgroundColor: att.value }}
                        />
                      ) : (
                        <BlobAwareImage
                          value={att.value}
                          alt={att.label}
                          className="w-6 h-6 rounded-[4px] object-cover shrink-0"
                        />
                      )}
                      <span className="text-[var(--text-primary)] truncate">
                        {att.label}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveAttachment(att.id)}
                      title="Remove attachment"
                      aria-label="Remove attachment"
                      className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                  </div>
                ))}

                <input
                  ref={imageFileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleUploadImageBlob(file);
                    e.target.value = '';
                  }}
                  className="hidden"
                />

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <div className="inline-flex rounded-[6px] bg-[var(--bg-subtle)] p-0.5 border border-[var(--border-hairline)]">
                    {(
                      [
                        ['swatch', 'Swatch'],
                        ['image', 'Image'],
                      ] as const
                    ).map(([typeKey, label]) => (
                      <button
                        key={typeKey}
                        type="button"
                        onClick={() => {
                          setAttType(typeKey);
                          setAttValue(typeKey === 'swatch' ? '#D9480F' : '');
                        }}
                        className={`px-2.5 py-1 rounded-[4px] text-[12px] cursor-pointer ${
                          attType === typeKey
                            ? 'bg-[var(--bg-card)] text-[var(--text-primary)] font-medium'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={attLabel}
                    onChange={(e) => setAttLabel(e.target.value)}
                    placeholder="Label"
                    className="w-24 rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  />
                  {attType === 'swatch' ? (
                    <input
                      type="color"
                      value={attValue.startsWith('#') ? attValue : '#D9480F'}
                      onChange={(e) => setAttValue(e.target.value)}
                      className="w-9 h-8 rounded-[6px] cursor-pointer border border-[var(--border-hairline)] bg-transparent"
                    />
                  ) : (
                    <>
                      <input
                        type="url"
                        value={attValue}
                        onChange={(e) => setAttValue(e.target.value)}
                        placeholder="Image URL"
                        className="flex-1 min-w-[120px] rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      />
                      <button
                        type="button"
                        onClick={() => imageFileInputRef.current?.click()}
                        className="px-2.5 py-1.5 rounded-[6px] text-[12px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-primary)] cursor-pointer"
                      >
                        Upload
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      handleAddAttachment(attType === 'link' ? 'swatch' : attType)
                    }
                    disabled={!attValue.trim()}
                    className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  >
                    Attach
                  </button>
                </div>
              </div>

              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2.5">
                <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                  <span>Activity &amp; focus sessions</span>
                  {totalFocusMinutes > 0 && (
                    <span className="tabular-nums">
                      {totalFocusMinutes} min focused
                    </span>
                  )}
                </div>

                {sortedCardEvents.length === 0 ? (
                  <p className="text-[13px] text-[var(--text-secondary)] py-1">
                    No activity recorded yet.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {sortedCardEvents.slice(0, 30).map((evt) => {
                      let summary = 'Updated';
                      if (evt.type === 'focus_finished') {
                        summary = `Focus · ${evt.minutes ?? 25} min`;
                      } else if (evt.type === 'created') {
                        summary = evt.toStage
                          ? `Created in ${evt.toStage}`
                          : 'Created';
                      } else if (evt.type === 'moved') {
                        summary = `Moved ${evt.fromStage ?? ''} → ${evt.toStage ?? ''}`;
                      } else if (evt.type === 'completed') {
                        summary = evt.toStage
                          ? `Completed in ${evt.toStage}`
                          : 'Completed';
                      } else if (evt.type === 'reopened') {
                        summary = evt.toStage
                          ? `Reopened to ${evt.toStage}`
                          : 'Reopened';
                      } else if (evt.type === 'checklist_checked') {
                        summary = evt.subtaskTitle
                          ? `Checked "${evt.subtaskTitle}"`
                          : 'Checked step';
                      } else if (evt.type === 'checklist_unchecked') {
                        summary = evt.subtaskTitle
                          ? `Unchecked "${evt.subtaskTitle}"`
                          : 'Unchecked step';
                      } else if (evt.type === 'edited') {
                        summary = 'Edited card';
                      } else if (evt.type === 'archived') {
                        summary = 'Archived card';
                      }
                      return (
                        <div
                          key={evt.id}
                          className="py-2 flex items-center justify-between gap-3 text-[13px]"
                        >
                          <span className="text-[var(--text-primary)] truncate">
                            {summary}
                          </span>
                          <span className="text-[12px] text-[var(--text-secondary)] tabular-nums shrink-0">
                            {formatRelativeTime(evt.timestamp)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'links' && (
            <div className="space-y-6">
              {/* Item-to-item Link Picker */}
              <div className="space-y-2.5">
                <label className="block text-[12px] text-[var(--text-secondary)]">
                  Link to item
                </label>
                <input
                  type="text"
                  value={linkQuery}
                  onChange={(e) => setLinkQuery(e.target.value)}
                  placeholder="Link to... search items by title"
                  aria-label="Link to item"
                  className="w-full rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                {linkQuery.trim().length > 0 && (
                  <div className="max-h-40 overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] divide-y divide-[var(--border-hairline)]">
                    {linkPickerMatches.length === 0 ? (
                      <p className="px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                        No matching items.
                      </p>
                    ) : (
                      linkPickerMatches.map((candidate) => (
                        <button
                          key={candidate.id}
                          type="button"
                          onClick={() => handleLinkItem(candidate.id)}
                          className="w-full text-left px-3 py-2 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="truncate">{candidate.title}</span>
                          <span className="text-[11px] text-[var(--text-secondary)] capitalize shrink-0">
                            {candidate.type}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Outgoing Links */}
              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2">
                <span className="block text-[12px] text-[var(--text-secondary)]">
                  Links ({outgoingItemLinks.length})
                </span>
                {outgoingItemLinks.length === 0 ? (
                  <p className="text-[13px] text-[var(--text-secondary)] py-1">
                    No outgoing item links.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {outgoingItemLinks.map((linked) => (
                      <div
                        key={linked.id}
                        className="flex items-center justify-between gap-2 py-2 text-[13px]"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenLinkedItem?.(linked)}
                          className="text-left text-[var(--text-primary)] hover:underline truncate cursor-pointer min-w-0 flex-1"
                        >
                          {linked.title}
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] text-[var(--text-muted)] capitalize">
                            {linked.type}
                          </span>
                          {isPromptItem(linked) && (
                            <button
                              type="button"
                              onClick={() => {
                                const text = fillPromptText(
                                  linked.body,
                                  {},
                                  linked.data.variablePrefs
                                );
                                void copyTextToClipboard(text);
                                onCopyLinkedPrompt?.(linked);
                                setCopiedLinkedPromptId(linked.id);
                                window.setTimeout(
                                  () => setCopiedLinkedPromptId(null),
                                  2000
                                );
                              }}
                              className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              {copiedLinkedPromptId === linked.id
                                ? 'Copied'
                                : 'Copy'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleUnlinkItem(linked.id)}
                            title="Unlink item"
                            aria-label={`Unlink ${linked.title}`}
                            className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Incoming Backlinks */}
              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2">
                <span className="block text-[12px] text-[var(--text-secondary)]">
                  Linked from ({incomingBacklinks.length})
                </span>
                {incomingBacklinks.length === 0 ? (
                  <p className="text-[13px] text-[var(--text-secondary)] py-1">
                    No items link here yet.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {incomingBacklinks.map((source) => (
                      <div
                        key={source.id}
                        className="py-2 text-[13px] flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenLinkedItem?.(source)}
                          className="text-left text-[var(--text-primary)] hover:underline truncate cursor-pointer min-w-0 flex-1"
                        >
                          {source.title}
                        </button>
                        <span className="text-[11px] text-[var(--text-muted)] capitalize shrink-0">
                          {source.type}
                        </span>
                        {isPromptItem(source) && (
                          <button
                            type="button"
                            onClick={() => {
                              const text = fillPromptText(
                                source.body,
                                {},
                                source.data.variablePrefs
                              );
                              void copyTextToClipboard(text);
                              onCopyLinkedPrompt?.(source);
                              setCopiedLinkedPromptId(source.id);
                              window.setTimeout(
                                () => setCopiedLinkedPromptId(null),
                                2000
                              );
                            }}
                            className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                          >
                            {copiedLinkedPromptId === source.id
                              ? 'Copied'
                              : 'Copy'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* External Reference URLs */}
              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
                <span className="block text-[12px] text-[var(--text-secondary)]">
                  Reference links ({linkAttachments.length})
                </span>

                {linkAttachments.length === 0 ? (
                  <p className="text-[13px] text-[var(--text-secondary)] py-1">
                    Attach reference links below.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {linkAttachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-2 py-2.5 text-[13px]"
                      >
                        <a
                          href={att.value}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-2 min-w-0 text-[var(--text-primary)] hover:underline"
                        >
                          <Link2 className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.5} />
                          <span className="truncate">{att.label}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => handleRemoveAttachment(att.id)}
                          title="Remove link"
                          aria-label="Remove link"
                          className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                        >
                          <X className="w-4 h-4" strokeWidth={1.5} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-2">
                  <input
                    type="text"
                    value={attLabel}
                    onChange={(e) => setAttLabel(e.target.value)}
                    placeholder="Link title"
                    className="w-32 rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  />
                  <input
                    type="url"
                    value={attType === 'link' ? attValue : ''}
                    onChange={(e) => {
                      setAttType('link');
                      setAttValue(e.target.value);
                    }}
                    placeholder="https://"
                    className="flex-1 min-w-[140px] rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddAttachment('link')}
                    disabled={!attValue.trim()}
                    className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  >
                    Add link
                  </button>
                </div>
              </div>
            </div>
          )}

          {!isEdit && (
            <div className="pt-4 border-t border-[var(--border-hairline)] flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-[6px] text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!title.trim()}
                className="px-4 py-2 rounded-[6px] text-[13px] font-medium text-[var(--bg-card)] bg-[var(--text-primary)] hover:opacity-90 disabled:opacity-45 cursor-pointer"
              >
                Create card
              </button>
            </div>
          )}
        </form>
      </motion.aside>
    </motion.div>
  );
}
