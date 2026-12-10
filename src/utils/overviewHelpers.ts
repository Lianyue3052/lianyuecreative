import type { BoardState, Column, Task } from '../types/kanban.ts';
import type {
  ActivityEvent,
  NoteItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  addDaysIso,
  diffIsoDays,
  formatShortDate,
  getTodayIso,
  getWeekStartIso,
  isDoneColumn,
  isTaskArchived,
  isTodoOrDoingColumn,
  shiftIsoDate,
  toLocalIsoDate,
} from './taskHelpers.ts';

export interface OverviewNumbers {
  doneThisWeek: number;
  doneLastWeek: number | null;
  doneComparisonText: string;
  onTimeRatePct: number | null;
  onTimeSampleCount: number;
  avgCycleDays: number | null;
  avgCycleSampleCount: number;
  overdueNow: number;
  dueNext7Days: number;
  doingCount: number;
  doingLimit: number | null;
  doingColumnTitle: string;
  streakDays: number | null;
  focusMinutesThisWeek: number;
}

export interface WeeklyBarBucket {
  weekStartIso: string;
  weekEndIso: string;
  label: string;
  rangeLabel: string;
  count: number;
  isCurrent: boolean;
}

export interface ActivityGridCell {
  dateIso: string;
  label: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  isToday: boolean;
  isFuture: boolean;
}

export interface ActivityGridWeek {
  weekStartIso: string;
  label: string;
  days: ActivityGridCell[];
}

export interface WeeklyReviewSummaryData {
  weekStartIso: string;
  weekEndIso: string;
  rangeLabel: string;
  finished: { task: Task; timestamp: number }[];
  movedForward: {
    task: Task;
    fromStage: string;
    toStage: string;
    timestamp: number;
  }[];
  overdue: Task[];
  stalled: { task: Task; columnTitle: string; daysIdle: number }[];
  untouchedIdeas: { task: Task; columnTitle: string; daysIdle: number }[];
}

export function isNoteItem(
  item: WorkspaceItem
): item is WorkspaceItem<NoteItemData> {
  return item.type === 'note';
}

export function isReviewNoteItem(
  item: WorkspaceItem
): item is WorkspaceItem<NoteItemData> {
  if (!isNoteItem(item) || item.archivedAt !== null) return false;
  return item.tags.includes('review') || item.data?.kind === 'review';
}

function findDoingColumn(columns: Column[]): Column | undefined {
  return (
    columns.find((c) => c.id === 'col-progress') ??
    columns.find((c) => /\b(doing|progress|drafting|active)\b/i.test(c.title)) ??
    columns.find((c) => isTodoOrDoingColumn(c))
  );
}

function isIdeasColumn(column?: Column): boolean {
  if (!column) return false;
  return (
    column.id === 'col-ideas' ||
    /\b(ideas|pitches|backlog)\b/i.test(column.title)
  );
}

export function computeOverviewNumbers(
  board: BoardState,
  events: ActivityEvent[],
  trackingSinceIso: string,
  weekStartsOn: 'monday' | 'sunday' = 'monday',
  todayIso = getTodayIso()
): OverviewNumbers {
  const activeTasks = board.tasks.filter((t) => !isTaskArchived(t));
  const taskMap = new Map(board.tasks.map((t) => [t.id, t]));
  const colMap = new Map(board.columns.map((c) => [c.id, c]));

  const thisWeekStart = getWeekStartIso(todayIso, weekStartsOn);
  const thisWeekEnd = shiftIsoDate(thisWeekStart, 6);
  const lastWeekStart = shiftIsoDate(thisWeekStart, -7);
  const lastWeekEnd = shiftIsoDate(thisWeekStart, -1);

  const completedEvents = events.filter((e) => e.type === 'completed');

  const doneThisWeekIds = new Set<string>();
  const doneLastWeekIds = new Set<string>();
  for (const evt of completedEvents) {
    if (evt.dateIso >= thisWeekStart && evt.dateIso <= thisWeekEnd) {
      doneThisWeekIds.add(evt.itemId);
    } else if (evt.dateIso >= lastWeekStart && evt.dateIso <= lastWeekEnd) {
      doneLastWeekIds.add(evt.itemId);
    }
  }
  const doneThisWeek = doneThisWeekIds.size;
  const hasLastWeekHistory = trackingSinceIso <= lastWeekEnd || doneLastWeekIds.size > 0;
  const doneLastWeek = hasLastWeekHistory ? doneLastWeekIds.size : null;

  let doneComparisonText = 'Tracking started this week';
  if (doneLastWeek !== null) {
    const diff = doneThisWeek - doneLastWeek;
    if (diff > 0) {
      doneComparisonText = `${diff} more than last week`;
    } else if (diff < 0) {
      doneComparisonText = `${Math.abs(diff)} fewer than last week`;
    } else {
      doneComparisonText = 'Same as last week';
    }
  }

  // Last 30 days window
  const cutoff30Iso = shiftIsoDate(todayIso, -29);
  const latestCompletionByItem = new Map<string, ActivityEvent>();
  const createdTimeByItem = new Map<string, number>();

  for (const evt of events) {
    if (evt.type === 'created') {
      const existing = createdTimeByItem.get(evt.itemId);
      if (existing === undefined || evt.timestamp < existing) {
        createdTimeByItem.set(evt.itemId, evt.timestamp);
      }
    }
    if (evt.type === 'completed' && evt.dateIso >= cutoff30Iso && evt.dateIso <= todayIso) {
      const prev = latestCompletionByItem.get(evt.itemId);
      if (!prev || evt.timestamp > prev.timestamp) {
        latestCompletionByItem.set(evt.itemId, evt);
      }
    }
  }

  // On-time rate (last 30 days, dash if < 3 completed cards with a due date)
  let withDueCount = 0;
  let onTimeCount = 0;
  for (const [itemId, evt] of latestCompletionByItem.entries()) {
    const due = evt.dueDateAtCompletion || taskMap.get(itemId)?.dueDate || '';
    if (!due) continue;
    withDueCount += 1;
    if (evt.dateIso <= due) {
      onTimeCount += 1;
    }
  }
  const onTimeRatePct =
    withDueCount >= 3 ? Math.round((onTimeCount / withDueCount) * 100) : null;

  // Average days created -> done over last 30 days
  let cycleSumDays = 0;
  let cycleCount = 0;
  for (const [itemId, evt] of latestCompletionByItem.entries()) {
    const task = taskMap.get(itemId);
    const createdAt = createdTimeByItem.get(itemId) ?? task?.createdAt;
    if (!createdAt) continue;
    const days = Math.max(0, (evt.timestamp - createdAt) / 86_400_000);
    cycleSumDays += days;
    cycleCount += 1;
  }
  const avgCycleDays =
    cycleCount > 0 ? Math.round((cycleSumDays / cycleCount) * 10) / 10 : null;

  // Overdue now & due in next 7 days
  const next7Iso = shiftIsoDate(todayIso, 7);
  let overdueNow = 0;
  let dueNext7Days = 0;
  for (const t of activeTasks) {
    if (isDoneColumn(colMap.get(t.columnId))) continue;
    if (!t.dueDate) continue;
    if (t.dueDate < todayIso) {
      overdueNow += 1;
    } else if (t.dueDate >= todayIso && t.dueDate <= next7Iso) {
      dueNext7Days += 1;
    }
  }

  // Doing now vs WIP limit
  const doingCol = findDoingColumn(board.columns);
  const doingCount = doingCol
    ? activeTasks.filter((t) => t.columnId === doingCol.id).length
    : 0;
  const doingLimit = doingCol?.wipLimit ?? null;
  const doingColumnTitle = doingCol?.title ?? 'Doing';

  // Streak: consecutive days with >= 1 completed card, ticked checklist step, or habit completion
  const streakDaysSet = new Set<string>();
  for (const evt of events) {
    if (
      evt.type === 'completed' ||
      evt.type === 'checklist_checked' ||
      evt.type === 'habit_completed'
    ) {
      streakDaysSet.add(evt.dateIso);
    }
  }
  let streakDays: number | null = null;
  if (streakDaysSet.size > 0) {
    let cursor = streakDaysSet.has(todayIso)
      ? todayIso
      : shiftIsoDate(todayIso, -1);
    let count = 0;
    while (streakDaysSet.has(cursor)) {
      count += 1;
      cursor = shiftIsoDate(cursor, -1);
    }
    streakDays = count;
  }

  // Focus minutes this week
  let focusMinutesThisWeek = 0;
  for (const evt of events) {
    if (
      evt.type === 'focus_finished' &&
      evt.dateIso >= thisWeekStart &&
      evt.dateIso <= thisWeekEnd
    ) {
      focusMinutesThisWeek += evt.minutes ?? 0;
    }
  }

  return {
    doneThisWeek,
    doneLastWeek,
    doneComparisonText,
    onTimeRatePct,
    onTimeSampleCount: withDueCount,
    avgCycleDays,
    avgCycleSampleCount: cycleCount,
    overdueNow,
    dueNext7Days,
    doingCount,
    doingLimit,
    doingColumnTitle,
    streakDays,
    focusMinutesThisWeek,
  };
}

export function computeWeeklyCompletionBars(
  events: ActivityEvent[],
  weekStartsOn: 'monday' | 'sunday' = 'monday',
  numWeeks = 8,
  todayIso = getTodayIso()
): WeeklyBarBucket[] {
  const currentWeekStart = getWeekStartIso(todayIso, weekStartsOn);
  const completedEvents = events.filter((e) => e.type === 'completed');

  const buckets: WeeklyBarBucket[] = [];
  for (let i = numWeeks - 1; i >= 0; i--) {
    const weekStartIso = shiftIsoDate(currentWeekStart, -i * 7);
    const weekEndIso = shiftIsoDate(weekStartIso, 6);
    const ids = new Set<string>();
    for (const evt of completedEvents) {
      if (evt.dateIso >= weekStartIso && evt.dateIso <= weekEndIso) {
        ids.add(evt.itemId);
      }
    }
    buckets.push({
      weekStartIso,
      weekEndIso,
      label: formatShortDate(weekStartIso),
      rangeLabel: `${formatShortDate(weekStartIso)} – ${formatShortDate(weekEndIso)}`,
      count: ids.size,
      isCurrent: i === 0,
    });
  }
  return buckets;
}

export function computeActivityGrid(
  events: ActivityEvent[],
  weekStartsOn: 'monday' | 'sunday' = 'monday',
  numWeeks = 12,
  todayIso = getTodayIso()
): ActivityGridWeek[] {
  const currentWeekStart = getWeekStartIso(todayIso, weekStartsOn);
  const countByDate = new Map<string, number>();
  for (const evt of events) {
    countByDate.set(evt.dateIso, (countByDate.get(evt.dateIso) ?? 0) + 1);
  }

  const weeks: ActivityGridWeek[] = [];
  for (let w = numWeeks - 1; w >= 0; w--) {
    const weekStartIso = shiftIsoDate(currentWeekStart, -w * 7);
    const days: ActivityGridCell[] = [];
    for (let d = 0; d < 7; d++) {
      const dateIso = shiftIsoDate(weekStartIso, d);
      const isFuture = dateIso > todayIso;
      const count = isFuture ? 0 : countByDate.get(dateIso) ?? 0;
      let level: 0 | 1 | 2 | 3 | 4 = 0;
      if (count >= 7) level = 4;
      else if (count >= 4) level = 3;
      else if (count >= 2) level = 2;
      else if (count >= 1) level = 1;

      days.push({
        dateIso,
        label: formatShortDate(dateIso),
        count,
        level,
        isToday: dateIso === todayIso,
        isFuture,
      });
    }
    weeks.push({
      weekStartIso,
      label: formatShortDate(weekStartIso),
      days,
    });
  }
  return weeks;
}

export function computeWeeklyReviewSummary(
  board: BoardState,
  events: ActivityEvent[],
  weekOffset = 0,
  weekStartsOn: 'monday' | 'sunday' = 'monday',
  todayIso = getTodayIso()
): WeeklyReviewSummaryData {
  const currentWeekStart = getWeekStartIso(todayIso, weekStartsOn);
  const weekStartIso = shiftIsoDate(currentWeekStart, weekOffset * 7);
  const weekEndIso = shiftIsoDate(weekStartIso, 6);
  const rangeLabel = `${formatShortDate(weekStartIso)} – ${formatShortDate(weekEndIso)}`;

  const taskMap = new Map(board.tasks.map((t) => [t.id, t]));
  const colMap = new Map(board.columns.map((c) => [c.id, c]));
  const activeTasks = board.tasks.filter((t) => !isTaskArchived(t));

  // Finished in chosen week
  const finishedMap = new Map<string, { task: Task; timestamp: number }>();
  const movedForward: {
    task: Task;
    fromStage: string;
    toStage: string;
    timestamp: number;
  }[] = [];

  for (const evt of events) {
    if (evt.dateIso < weekStartIso || evt.dateIso > weekEndIso) continue;
    const task = taskMap.get(evt.itemId);
    if (!task) continue;
    if (evt.type === 'completed') {
      const prev = finishedMap.get(task.id);
      if (!prev || evt.timestamp > prev.timestamp) {
        finishedMap.set(task.id, { task, timestamp: evt.timestamp });
      }
    } else if (evt.type === 'moved' && evt.fromStage && evt.toStage) {
      movedForward.push({
        task,
        fromStage: evt.fromStage,
        toStage: evt.toStage,
        timestamp: evt.timestamp,
      });
    }
  }

  const finished = Array.from(finishedMap.values()).sort(
    (a, b) => b.timestamp - a.timestamp
  );
  movedForward.sort((a, b) => b.timestamp - a.timestamp);

  // Latest event per item across all recorded events
  const latestEventByItem = new Map<string, number>();
  for (const evt of events) {
    const prev = latestEventByItem.get(evt.itemId);
    if (prev === undefined || evt.timestamp > prev) {
      latestEventByItem.set(evt.itemId, evt.timestamp);
    }
  }

  const overdue = activeTasks
    .filter((t) => {
      if (isDoneColumn(colMap.get(t.columnId))) return false;
      return Boolean(t.dueDate && t.dueDate < todayIso);
    })
    .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));

  const now = Date.now();
  const stalled: { task: Task; columnTitle: string; daysIdle: number }[] = [];
  const untouchedIdeas: { task: Task; columnTitle: string; daysIdle: number }[] = [];

  for (const t of activeTasks) {
    const col = colMap.get(t.columnId);
    const lastTs = latestEventByItem.get(t.id) ?? t.updatedAt ?? t.createdAt ?? now;
    const lastIso = toLocalIsoDate(new Date(lastTs));
    const daysIdle = Math.max(0, diffIsoDays(lastIso, todayIso));

    if (isTodoOrDoingColumn(col) && daysIdle >= 7) {
      stalled.push({
        task: t,
        columnTitle: col?.title ?? 'To do',
        daysIdle,
      });
    } else if (isIdeasColumn(col) && daysIdle >= 14) {
      untouchedIdeas.push({
        task: t,
        columnTitle: col?.title ?? 'Ideas',
        daysIdle,
      });
    }
  }

  stalled.sort((a, b) => b.daysIdle - a.daysIdle);
  untouchedIdeas.sort((a, b) => b.daysIdle - a.daysIdle);

  return {
    weekStartIso,
    weekEndIso,
    rangeLabel,
    finished,
    movedForward,
    overdue,
    stalled,
    untouchedIdeas,
  };
}

export function buildReviewNoteItem(
  summary: WeeklyReviewSummaryData,
  answers: {
    wentWell: string;
    toChange: string;
    nextWeekFocus: string;
  }
): WorkspaceItem<NoteItemData> {
  const now = Date.now();
  const lines: string[] = [
    `Week: ${summary.rangeLabel}`,
    '',
    `Finished (${summary.finished.length}):`,
    ...(summary.finished.length > 0
      ? summary.finished.map((f) => `- ${f.task.title}`)
      : ['- None']),
    '',
    `Moved forward (${summary.movedForward.length}):`,
    ...(summary.movedForward.length > 0
      ? summary.movedForward.map(
          (m) => `- ${m.task.title} (${m.fromStage} -> ${m.toStage})`
        )
      : ['- None']),
    '',
    `Overdue (${summary.overdue.length}):`,
    ...(summary.overdue.length > 0
      ? summary.overdue.map((t) => `- ${t.title} (due ${formatShortDate(t.dueDate)})`)
      : ['- None']),
    '',
    `Stalled 7+ days (${summary.stalled.length}):`,
    ...(summary.stalled.length > 0
      ? summary.stalled.map((s) => `- ${s.task.title} (${s.daysIdle}d)`)
      : ['- None']),
    '',
    `Ideas untouched 14+ days (${summary.untouchedIdeas.length}):`,
    ...(summary.untouchedIdeas.length > 0
      ? summary.untouchedIdeas.map((i) => `- ${i.task.title} (${i.daysIdle}d)`)
      : ['- None']),
    '',
    'What went well:',
    answers.wentWell.trim() || '—',
    '',
    'What to change:',
    answers.toChange.trim() || '—',
    '',
    'Focus for next week:',
    answers.nextWeekFocus.trim() || '—',
  ];

  const finishedCardIds = Array.from(
    new Set(summary.finished.map((f) => f.task.id))
  );

  return {
    id: `note-review-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    type: 'note',
    title: `Weekly review · ${summary.rangeLabel}`,
    body: lines.join('\n'),
    tags: ['review'],
    links: finishedCardIds,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      kind: 'review',
      weekStartIso: summary.weekStartIso,
      weekEndIso: summary.weekEndIso,
      wentWell: answers.wentWell.trim(),
      toChange: answers.toChange.trim(),
      nextWeekFocus: answers.nextWeekFocus.trim(),
    },
  };
}

export function isSundayToday(todayIso = getTodayIso()): boolean {
  const parts = todayIso.split('-').map(Number);
  if (parts.length !== 3) return false;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.getDay() === 0;
}

export function formatTimerClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function shiftIsoWeek(iso: string, weeks: number): string {
  return addDaysIso(diffIsoDays(getTodayIso(), iso) + weeks * 7);
}
