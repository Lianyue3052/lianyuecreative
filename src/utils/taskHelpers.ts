import type {
  AutomationActionType,
  AutomationRule,
  AutomationTriggerType,
  BoardState,
  Column,
  Priority,
  Tag,
  Task,
} from '../types/kanban.ts';

export function normalizeTagName(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .slice(0, 24);
}

export function isBlockedTag(tag: Pick<Tag, 'id' | 'name'>): boolean {
  const norm = normalizeTagName(tag.name);
  return tag.id === 'tag-blocked' || norm === 'blocked' || norm === 'waiting';
}

export function migrateBoardState(board: BoardState): BoardState {
  const tags: Tag[] = [];
  const seenNames = new Set<string>();
  const idRemap = new Map<string, string>();

  for (const rawTag of board.tags ?? []) {
    const norm = normalizeTagName(rawTag.name || '') || 'tag';
    const existing = tags.find((t) => t.name === norm);
    if (existing) {
      idRemap.set(rawTag.id, existing.id);
    } else if (!seenNames.has(norm)) {
      seenNames.add(norm);
      tags.push({ id: rawTag.id, name: norm });
      idRemap.set(rawTag.id, rawTag.id);
    }
  }

  const tasks: Task[] = (board.tasks ?? []).map((raw) => {
    const subtasks = Array.isArray(raw.subtasks) ? raw.subtasks : [];
    const mappedTags = (raw.tagIds ?? []).map((id) => idRemap.get(id) ?? id);
    const dedupTags = Array.from(new Set(mappedTags)).slice(0, 8);
    const progress =
      subtasks.length > 0
        ? Math.round(
            (subtasks.filter((s) => s.completed).length / subtasks.length) * 100
          )
        : raw.progress ?? 0;

    return {
      id: raw.id,
      columnId: raw.columnId,
      order: raw.order ?? 0,
      title: raw.title,
      notes: raw.notes ?? '',
      priority: raw.priority ?? 'medium',
      progress,
      progressManual: subtasks.length > 0 ? false : raw.progressManual,
      dueDate: raw.dueDate ?? '',
      ...(raw.plannedFor ? { plannedFor: raw.plannedFor } : {}),
      ...(raw.projectId ? { projectId: raw.projectId } : {}),
      tagIds: dedupTags,
      subtasks,
      attachmentsCount: raw.attachmentsCount ?? raw.attachments?.length ?? 0,
      commentsCount: raw.commentsCount ?? raw.comments?.length ?? 0,
      createdAt: raw.createdAt ?? raw.updatedAt ?? Date.now(),
      updatedAt: raw.updatedAt ?? Date.now(),
      archivedAt: raw.archivedAt ?? null,
      links: Array.isArray(raw.links) ? Array.from(new Set(raw.links)) : [],
      ...(raw.attachments ? { attachments: raw.attachments } : {}),
      ...(raw.comments ? { comments: raw.comments } : {}),
    };
  });

  const rules: AutomationRule[] = (board.rules ?? []).filter(
    (r) => (r.actionType as string) !== 'assign_person'
  );

  const cardTemplates = (board.cardTemplates ?? []).map((tpl) => ({
    id: tpl.id,
    name: tpl.name,
    ...(tpl.titlePattern ? { titlePattern: tpl.titlePattern } : {}),
    ...(tpl.description ? { description: tpl.description } : {}),
    priority: tpl.priority,
    tagIds: Array.from(
      new Set((tpl.tagIds ?? []).map((id) => idRemap.get(id) ?? id))
    ),
    ...(Array.isArray(tpl.tags)
      ? {
          tags: Array.from(
            new Set(tpl.tags.map((t) => normalizeTagName(t)).filter(Boolean))
          ).slice(0, 8),
        }
      : {}),
    checklist: Array.isArray(tpl.checklist) ? tpl.checklist : [],
  }));

  const transitionLog = Array.isArray(board.transitionLog)
    ? [...board.transitionLog]
        .map((evt) => ({
          ...evt,
          undoSnapshot: evt.undoSnapshot
            ? {
                taskId: evt.undoSnapshot.taskId,
                columnId: evt.undoSnapshot.columnId,
                order: evt.undoSnapshot.order,
                progress: evt.undoSnapshot.progress,
                progressManual: evt.undoSnapshot.progressManual,
                priority: evt.undoSnapshot.priority,
                tagIds: Array.isArray(evt.undoSnapshot.tagIds)
                  ? evt.undoSnapshot.tagIds.map((id) => idRemap.get(id) ?? id)
                  : [],
              }
            : undefined,
        }))
        .sort((a, b) => b.timestamp - a.timestamp)
    : [];

  return {
    projectTitle: board.projectTitle || 'Atelier Board',
    clientName: board.clientName || 'Studio Archive',
    timelineLabel: board.timelineLabel || 'Autumn issue',
    columns: board.columns ?? [],
    tasks,
    tags,
    rules,
    transitionLog,
    cardTemplates,
  };
}

export function isTaskArchived(task: Pick<Task, 'archivedAt'>): boolean {
  return typeof task.archivedAt === 'number' && task.archivedAt > 0;
}

export function getActiveTasks(tasks: Task[]): Task[] {
  return tasks.filter((t) => !isTaskArchived(t));
}

export function isDoneColumn(column?: Column): boolean {
  if (!column) return false;
  return (
    column.id === 'col-done' ||
    /\b(done|complete|completed|finished)\b/i.test(column.title)
  );
}

export interface ProgressState {
  hasProgress: boolean;
  hasChecklist: boolean;
  percent: number;
  isManual: boolean;
  done: number;
  total: number;
}

export function getProgressState(task: Task): ProgressState {
  const total = task.subtasks.length;
  if (total > 0) {
    const done = task.subtasks.filter((s) => s.completed).length;
    return {
      hasProgress: true,
      hasChecklist: true,
      percent: Math.round((done / total) * 100),
      isManual: false,
      done,
      total,
    };
  }
  if (task.progressManual) {
    return {
      hasProgress: true,
      hasChecklist: false,
      percent: Math.max(0, Math.min(100, Math.round(task.progress))),
      isManual: true,
      done: 0,
      total: 0,
    };
  }
  return {
    hasProgress: false,
    hasChecklist: false,
    percent: 0,
    isManual: false,
    done: 0,
    total: 0,
  };
}

export function getEffectiveProgress(task: Task): number {
  return getProgressState(task).percent;
}

export type DueStatus = 'overdue' | 'today' | 'soon' | 'upcoming' | 'none';

export function parseLocalIsoDate(iso: string): Date | null {
  if (!iso) return null;
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const [y, m, d] = parts;
  const date = new Date(y, m - 1, d);
  date.setHours(0, 0, 0, 0);
  return date;
}

export function toLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysIso(days: number): string {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  now.setDate(now.getDate() + days);
  return toLocalIsoDate(now);
}

export function getTodayIso(): string {
  return addDaysIso(0);
}

export function shiftIsoDate(iso: string, days: number): string {
  const base = parseLocalIsoDate(iso) ?? new Date();
  base.setHours(0, 0, 0, 0);
  base.setDate(base.getDate() + days);
  return toLocalIsoDate(base);
}

export function diffIsoDays(fromIso: string, toIso: string): number {
  const a = parseLocalIsoDate(fromIso);
  const b = parseLocalIsoDate(toIso);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24));
}

export function getWeekStartIso(
  anchorIso: string,
  weekStartsOn: 'monday' | 'sunday' = 'monday'
): string {
  const date = parseLocalIsoDate(anchorIso) ?? new Date();
  date.setHours(0, 0, 0, 0);
  const dow = date.getDay(); // 0 = Sun, 1 = Mon, ...
  const offset = weekStartsOn === 'sunday' ? dow : (dow + 6) % 7;
  date.setDate(date.getDate() - offset);
  return toLocalIsoDate(date);
}

export function formatDayHeader(iso: string): string {
  const date = parseLocalIsoDate(iso);
  if (!date) return iso;
  const weekday = date.toLocaleDateString('en-US', { weekday: 'short' });
  return `${weekday} ${date.getDate()}`;
}

export interface WeekDayInfo {
  iso: string;
  weekdayShort: string;
  dayNum: number;
  label: string;
  isToday: boolean;
}

export function getWeekDays(weekStartIso: string): WeekDayInfo[] {
  const todayIso = getTodayIso();
  const days: WeekDayInfo[] = [];
  for (let i = 0; i < 7; i++) {
    const iso = shiftIsoDate(weekStartIso, i);
    const d = parseLocalIsoDate(iso)!;
    const weekdayShort = d.toLocaleDateString('en-US', { weekday: 'short' });
    const dayNum = d.getDate();
    days.push({
      iso,
      weekdayShort,
      dayNum,
      label: `${weekdayShort} ${dayNum}`,
      isToday: iso === todayIso,
    });
  }
  return days;
}

export function isPlannedAfterDue(
  plannedFor?: string,
  dueDate?: string
): boolean {
  return Boolean(plannedFor && dueDate && plannedFor > dueDate);
}

export function isTodoOrDoingColumn(column?: Column): boolean {
  if (!column) return false;
  if (isDoneColumn(column)) return false;
  if (
    column.id === 'col-ideas' ||
    /\b(ideas|pitches|backlog)\b/i.test(column.title)
  ) {
    return false;
  }
  return true;
}

export function getDueStatus(dueDate: string, isDone = false): DueStatus {
  if (!dueDate || isDone) return 'none';
  const parts = dueDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return 'none';

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  target.setHours(0, 0, 0, 0);

  const diffDays = Math.round(
    (target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
  );

  if (diffDays < 0) return 'overdue';
  if (diffDays === 0) return 'today';
  if (diffDays <= 2) return 'soon';
  return 'upcoming';
}

export function formatShortDate(isoDate: string): string {
  if (!isoDate) return '';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export function formatFullDate(isoDate: string): string {
  if (!isoDate) return '';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatRelativeDue(isoDate: string): string {
  if (!isoDate) return '';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  target.setHours(0, 0, 0, 0);

  const diffDays = Math.round(
    (target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
  );

  if (diffDays === 0) return 'today';
  if (diffDays === 1) return 'tomorrow';
  if (diffDays === -1) return 'yesterday';
  if (diffDays > 1) return `in ${diffDays} days`;
  return `${Math.abs(diffDays)} days ago`;
}

export function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 45) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} ${diffMin === 1 ? 'min' : 'mins'} ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} ${diffHr === 1 ? 'hour' : 'hours'} ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays} ${diffDays === 1 ? 'day' : 'days'} ago`;
  return new Date(timestamp).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export interface ParsedQuickAdd {
  title: string;
  priority: Priority;
  dueDate: string;
  matchedTagIds: string[];
  newTagNames: string[];
}

const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

function nextWeekdayIso(targetDay: number): string {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const diff = (targetDay - now.getDay() + 7) % 7 || 7;
  now.setDate(now.getDate() + diff);
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseQuickAddPhrase(
  input: string,
  existingTags: Tag[]
): ParsedQuickAdd {
  const tokens = input.trim().split(/\s+/).filter(Boolean);
  let priority: Priority = 'medium';
  let dueDate = getTodayIso();
  const matchedTagIds: string[] = [];
  const newTagNames: string[] = [];
  const titleParts: string[] = [];

  for (const tok of tokens) {
    const lower = tok.toLowerCase();

    if (tok.startsWith('#') && tok.length > 1) {
      const normalized = normalizeTagName(tok);
      if (!normalized) continue;
      const found = existingTags.find(
        (t) => normalizeTagName(t.name) === normalized
      );
      if (found) {
        if (!matchedTagIds.includes(found.id)) matchedTagIds.push(found.id);
      } else if (!newTagNames.includes(normalized)) {
        newTagNames.push(normalized);
      }
      continue;
    }

    if (lower === 'high' || lower === '!high' || lower === 'p1') {
      priority = 'high';
      continue;
    }
    if (lower === 'medium' || lower === 'med' || lower === '!med' || lower === 'p2') {
      priority = 'medium';
      continue;
    }
    if (lower === 'low' || lower === '!low' || lower === 'p3') {
      priority = 'low';
      continue;
    }

    if (lower === 'today') {
      dueDate = addDaysIso(0);
      continue;
    }
    if (lower === 'tomorrow' || lower === 'tmrw') {
      dueDate = addDaysIso(1);
      continue;
    }
    const weekdayIdx = WEEKDAYS.indexOf(lower);
    if (weekdayIdx !== -1) {
      dueDate = nextWeekdayIso(weekdayIdx);
      continue;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(tok)) {
      dueDate = tok;
      continue;
    }

    titleParts.push(tok);
  }

  return {
    title: titleParts.join(' ').trim(),
    priority,
    dueDate,
    matchedTagIds: matchedTagIds.slice(0, 8),
    newTagNames: newTagNames.slice(0, Math.max(0, 8 - matchedTagIds.length)),
  };
}

export function doesTaskHasMatchingTag(
  taskTagIds: string[],
  triggerValue: string,
  allTags: Tag[]
): boolean {
  if (taskTagIds.includes(triggerValue)) return true;
  const targetTag = allTags.find((t) => t.id === triggerValue);
  const targetNorm = normalizeTagName(targetTag ? targetTag.name : triggerValue);
  if (!targetNorm) return false;
  return taskTagIds.some((tid) => {
    const t = allTags.find((tg) => tg.id === tid);
    return t ? normalizeTagName(t.name) === targetNorm : false;
  });
}

export function doesTaskMatchTrigger(
  task: Task,
  triggerType: AutomationTriggerType,
  triggerValue: string,
  doneColumnId?: string,
  allTags: Tag[] = []
): boolean {
  switch (triggerType) {
    case 'column_enter':
      return task.columnId === triggerValue;
    case 'subtasks_complete':
      return (
        task.subtasks.length > 0 && task.subtasks.every((s) => s.completed)
      );
    case 'subtasks_half': {
      if (task.subtasks.length === 0) return false;
      const done = task.subtasks.filter((s) => s.completed).length;
      return done / task.subtasks.length >= 0.5;
    }
    case 'tag_added':
      return doesTaskHasMatchingTag(task.tagIds, triggerValue, allTags);
    case 'tag_removed':
      return !doesTaskHasMatchingTag(task.tagIds, triggerValue, allTags);
    case 'due_soon': {
      const status = getDueStatus(
        task.dueDate,
        doneColumnId ? task.columnId === doneColumnId : false
      );
      return status === 'overdue' || status === 'today' || status === 'soon';
    }
    case 'priority_changed':
      return task.priority === triggerValue;
    default:
      return false;
  }
}

export function previewRuleDryRun(
  board: BoardState,
  triggerType: AutomationTriggerType,
  triggerValue: string,
  actionType: AutomationActionType,
  actionValue: string
): Task[] {
  const doneCol = board.columns.find((c) => isDoneColumn(c));
  return getActiveTasks(board.tasks).filter((task) => {
    if (
      !doesTaskMatchTrigger(
        task,
        triggerType,
        triggerValue,
        doneCol?.id,
        board.tags
      )
    ) {
      return false;
    }
    if (actionType === 'move_column') return task.columnId !== actionValue;
    if (actionType === 'set_priority') return task.priority !== actionValue;
    if (actionType === 'set_progress') {
      return getEffectiveProgress(task) !== Number(actionValue);
    }
    if (actionType === 'add_tag') {
      return !doesTaskHasMatchingTag(task.tagIds, actionValue, board.tags);
    }
    return true;
  });
}

export function detectRuleConflicts(
  rules: AutomationRule[],
  triggerType: AutomationTriggerType,
  triggerValue: string,
  actionType: AutomationActionType,
  actionValue: string
): string[] {
  const warnings: string[] = [];

  if (
    triggerType === 'column_enter' &&
    actionType === 'move_column' &&
    triggerValue === actionValue
  ) {
    warnings.push('Self-loop: Trigger column and target column are identical.');
  }
  if (
    triggerType === 'tag_added' &&
    actionType === 'add_tag' &&
    triggerValue === actionValue
  ) {
    warnings.push('Self-loop: Adding the same tag that triggered the rule.');
  }

  for (const r of rules) {
    if (!r.enabled) continue;

    if (
      r.triggerType === triggerType &&
      r.triggerValue === triggerValue &&
      r.actionType === actionType &&
      r.actionValue !== actionValue
    ) {
      warnings.push(
        `Contradicts "${r.name}" which sets a different outcome for the same trigger.`
      );
    }

    if (
      triggerType === 'column_enter' &&
      actionType === 'move_column' &&
      r.triggerType === 'column_enter' &&
      r.actionType === 'move_column' &&
      r.triggerValue === actionValue &&
      r.actionValue === triggerValue
    ) {
      warnings.push(
        `Loop hazard: "${r.name}" moves cards back in the opposite direction.`
      );
    }

    if (
      triggerType === 'tag_added' &&
      r.triggerType === 'tag_added' &&
      r.triggerValue === triggerValue &&
      r.actionType === 'move_column' &&
      actionType === 'move_column' &&
      r.actionValue !== actionValue
    ) {
      warnings.push(
        `Conflict: "${r.name}" already routes this tag to a different column.`
      );
    }
  }

  return warnings;
}
