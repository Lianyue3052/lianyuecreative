import type { HabitItemData, WorkspaceItem } from '../types/workspace.ts';
import {
  formatShortDate,
  getTodayIso,
  getWeekStartIso,
  parseLocalIsoDate,
  shiftIsoDate,
} from './taskHelpers.ts';

export function isHabitItem(
  item: WorkspaceItem
): item is WorkspaceItem<HabitItemData> {
  return item.type === 'habit';
}

export function clampTargetDays(target: number): number {
  if (!Number.isFinite(target)) return 5;
  return Math.max(1, Math.min(7, Math.round(target)));
}

export function createBlankHabitItem(
  title = 'New habit',
  targetDaysPerWeek = 5
): WorkspaceItem<HabitItemData> {
  const now = Date.now();
  return {
    id: `habit-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'habit',
    title: title.trim() || 'New habit',
    body: '',
    tags: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      targetDaysPerWeek: clampTargetDays(targetDaysPerWeek),
      paused: false,
      completions: [],
    },
  };
}

export interface HabitDaySlot {
  dateIso: string;
  shortDay: string;
  dayNum: number;
  label: string;
  isToday: boolean;
}

export function getHabitLast7Days(todayIso = getTodayIso()): HabitDaySlot[] {
  const slots: HabitDaySlot[] = [];
  for (let offset = -6; offset <= 0; offset++) {
    const dateIso = shiftIsoDate(todayIso, offset);
    const parsed = parseLocalIsoDate(dateIso);
    const shortDay = parsed
      ? parsed.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 2)
      : '';
    const dayNum = parsed ? parsed.getDate() : 0;
    slots.push({
      dateIso,
      shortDay,
      dayNum,
      label: formatShortDate(dateIso),
      isToday: dateIso === todayIso,
    });
  }
  return slots;
}

export interface HabitWeekProgress {
  doneCount: number;
  target: number;
  label: string;
  weekStartIso: string;
  weekEndIso: string;
}

export function getHabitWeekProgress(
  habit: WorkspaceItem<HabitItemData>,
  weekStartsOn: 'monday' | 'sunday' = 'monday',
  todayIso = getTodayIso()
): HabitWeekProgress {
  const weekStartIso = getWeekStartIso(todayIso, weekStartsOn);
  const weekEndIso = shiftIsoDate(weekStartIso, 6);
  const target = clampTargetDays(habit.data?.targetDaysPerWeek ?? 5);
  const completions = new Set(habit.data?.completions ?? []);
  let doneCount = 0;
  for (const dateIso of completions) {
    if (dateIso >= weekStartIso && dateIso <= weekEndIso && dateIso <= todayIso) {
      doneCount += 1;
    }
  }
  return {
    doneCount,
    target,
    label: `${doneCount} of ${target} this week`,
    weekStartIso,
    weekEndIso,
  };
}

export function computeHabitStreak(
  completions: string[],
  todayIso = getTodayIso()
): number {
  const set = new Set(completions);
  if (set.size === 0) return 0;

  let cursor = set.has(todayIso) ? todayIso : shiftIsoDate(todayIso, -1);
  if (!set.has(cursor)) return 0;

  let streak = 0;
  while (set.has(cursor)) {
    streak += 1;
    cursor = shiftIsoDate(cursor, -1);
  }
  return streak;
}

export interface HabitGridCell {
  dateIso: string;
  label: string;
  done: boolean;
  isToday: boolean;
  isFuture: boolean;
}

export interface HabitGridWeek {
  weekStartIso: string;
  label: string;
  days: HabitGridCell[];
}

export function computeHabit12WeekGrid(
  habit: WorkspaceItem<HabitItemData>,
  weekStartsOn: 'monday' | 'sunday' = 'monday',
  numWeeks = 12,
  todayIso = getTodayIso()
): HabitGridWeek[] {
  const currentWeekStart = getWeekStartIso(todayIso, weekStartsOn);
  const completedSet = new Set(habit.data?.completions ?? []);

  const weeks: HabitGridWeek[] = [];
  for (let w = numWeeks - 1; w >= 0; w--) {
    const weekStartIso = shiftIsoDate(currentWeekStart, -w * 7);
    const days: HabitGridCell[] = [];
    for (let d = 0; d < 7; d++) {
      const dateIso = shiftIsoDate(weekStartIso, d);
      const isFuture = dateIso > todayIso;
      days.push({
        dateIso,
        label: formatShortDate(dateIso),
        done: !isFuture && completedSet.has(dateIso),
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

export function toggleHabitDateList(
  completions: string[],
  dateIso: string
): { nextCompletions: string[]; completedNow: boolean } {
  const set = new Set(completions);
  let completedNow: boolean;
  if (set.has(dateIso)) {
    set.delete(dateIso);
    completedNow = false;
  } else {
    set.add(dateIso);
    completedNow = true;
  }
  return {
    nextCompletions: Array.from(set).sort(),
    completedNow,
  };
}
