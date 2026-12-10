import type { Column, Task } from '../types/kanban.ts';
import type {
  ProjectItemData,
  ProjectStatus,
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
  shiftIsoDate,
} from './taskHelpers.ts';

export type RoadmapZoom = 'month' | 'quarter';

export function isProjectItem(
  item: WorkspaceItem
): item is WorkspaceItem<ProjectItemData> {
  return item.type === 'project';
}

export function createBlankProjectItem(
  title = 'Untitled project',
  partial?: Partial<ProjectItemData>
): WorkspaceItem<ProjectItemData> {
  const now = Date.now();
  const startDate = partial?.startDate || getTodayIso();
  const dueDate =
    partial?.dueDate && partial.dueDate >= startDate
      ? partial.dueDate
      : addDaysIso(28);

  return {
    id: `proj-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'project',
    title: title.trim() || 'Untitled project',
    body: '',
    tags: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      goal: partial?.goal ?? '',
      startDate,
      dueDate,
      status: partial?.status ?? 'active',
      milestones: Array.isArray(partial?.milestones) ? partial.milestones : [],
    },
  };
}

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  active: 'Active',
  paused: 'Paused',
  done: 'Done',
};

export interface ProjectProgressSummary {
  done: number;
  total: number;
  percent: number;
}

export function getProjectProgress(
  projectId: string,
  tasks: Task[],
  columns: Column[]
): ProjectProgressSummary {
  const colMap = new Map(columns.map((c) => [c.id, c]));
  const cards = tasks.filter(
    (t) => !isTaskArchived(t) && t.projectId === projectId
  );
  const total = cards.length;
  const done = cards.filter((t) => isDoneColumn(colMap.get(t.columnId))).length;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return { done, total, percent };
}

export interface ProjectStageGroup {
  column: Column;
  cards: Task[];
}

export function getProjectCardsByStage(
  projectId: string,
  tasks: Task[],
  columns: Column[]
): ProjectStageGroup[] {
  const projectCards = tasks
    .filter((t) => !isTaskArchived(t) && t.projectId === projectId)
    .sort((a, b) => a.order - b.order);

  return columns.map((column) => ({
    column,
    cards: projectCards.filter((t) => t.columnId === column.id),
  }));
}

export interface RoadmapWeekTick {
  startIso: string;
  label: string;
  leftPct: number;
  widthPct: number;
}

export interface RoadmapTimelineRange {
  rangeStartIso: string;
  rangeEndIso: string;
  totalDays: number;
  weeks: RoadmapWeekTick[];
  todayPct: number | null;
}

export function getRoadmapTimelineRange(
  zoom: RoadmapZoom,
  periodOffset = 0,
  weekStartsOn: 'monday' | 'sunday' = 'monday'
): RoadmapTimelineRange {
  const todayIso = getTodayIso();
  const currentWeekStart = getWeekStartIso(todayIso, weekStartsOn);
  const numWeeks = zoom === 'month' ? 6 : 13;
  const stepWeeks = zoom === 'month' ? 2 : 4;
  const leadWeeks = zoom === 'month' ? -1 : -2;

  const rangeStartIso = shiftIsoDate(
    currentWeekStart,
    (leadWeeks + periodOffset * stepWeeks) * 7
  );
  const totalDays = numWeeks * 7;
  const rangeEndIso = shiftIsoDate(rangeStartIso, totalDays - 1);

  const weeks: RoadmapWeekTick[] = [];
  for (let w = 0; w < numWeeks; w++) {
    const startIso = shiftIsoDate(rangeStartIso, w * 7);
    weeks.push({
      startIso,
      label: formatShortDate(startIso),
      leftPct: (w / numWeeks) * 100,
      widthPct: (1 / numWeeks) * 100,
    });
  }

  const todayOffsetDays = diffIsoDays(rangeStartIso, todayIso);
  const todayPct =
    todayOffsetDays >= 0 && todayOffsetDays <= totalDays
      ? ((todayOffsetDays + 0.5) / totalDays) * 100
      : null;

  return {
    rangeStartIso,
    rangeEndIso,
    totalDays,
    weeks,
    todayPct,
  };
}

export interface ProjectBarMetrics {
  leftPct: number;
  widthPct: number;
  clippedLeft: boolean;
  clippedRight: boolean;
  visible: boolean;
}

export function getProjectBarMetrics(
  startDate: string,
  dueDate: string,
  rangeStartIso: string,
  totalDays: number
): ProjectBarMetrics {
  const safeStart = startDate || dueDate || rangeStartIso;
  const safeEnd = dueDate && dueDate >= safeStart ? dueDate : safeStart;

  const startOffset = diffIsoDays(rangeStartIso, safeStart);
  const endOffsetInclusive = diffIsoDays(rangeStartIso, safeEnd) + 1;

  if (endOffsetInclusive <= 0 || startOffset >= totalDays) {
    return {
      leftPct: 0,
      widthPct: 0,
      clippedLeft: endOffsetInclusive <= 0,
      clippedRight: startOffset >= totalDays,
      visible: false,
    };
  }

  const clampedStart = Math.max(0, startOffset);
  const clampedEnd = Math.min(totalDays, endOffsetInclusive);
  const leftPct = (clampedStart / totalDays) * 100;
  const widthPct = Math.max(
    (1 / totalDays) * 100,
    ((clampedEnd - clampedStart) / totalDays) * 100
  );

  return {
    leftPct,
    widthPct,
    clippedLeft: startOffset < 0,
    clippedRight: endOffsetInclusive > totalDays,
    visible: true,
  };
}

export function getDatePositionPct(
  isoDate: string,
  rangeStartIso: string,
  totalDays: number
): number | null {
  if (!isoDate) return null;
  const offset = diffIsoDays(rangeStartIso, isoDate);
  if (offset < 0 || offset >= totalDays) return null;
  return ((offset + 0.5) / totalDays) * 100;
}
