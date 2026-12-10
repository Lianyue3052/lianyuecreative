import type { ActivityGridWeek } from './overviewHelpers.ts';
import type {
  ActivityEvent,
  DeckItemData,
  StudyFlashcard,
  StudyLogEntry,
  StudyResource,
  StudyResourceStatus,
  SubjectItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  formatShortDate,
  getTodayIso,
  getWeekStartIso,
  shiftIsoDate,
} from './taskHelpers.ts';

export type StudyGrade = 'again' | 'hard' | 'good' | 'easy';

export interface StudyDailyLedger {
  dateIso: string;
  newReviewed: number;
  reviewsCompleted: number;
}

export interface StudyDeckCounts {
  dueCount: number;
  newCount: number;
  totalCards: number;
  label: string;
}

export interface StudyQueueEntry {
  deckId: string;
  deckTitle: string;
  subjectId: string;
  card: StudyFlashcard;
  isNew: boolean;
}

export function isSubjectItem(
  item: WorkspaceItem
): item is WorkspaceItem<SubjectItemData> {
  return item.type === 'subject';
}

export function isDeckItem(
  item: WorkspaceItem
): item is WorkspaceItem<DeckItemData> {
  return item.type === 'deck';
}

export function createBlankSubjectItem(
  title = 'Untitled subject',
  goal = '',
  targetDate = '',
  tags: string[] = []
): WorkspaceItem<SubjectItemData> {
  const now = Date.now();
  return {
    id: `subj-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'subject',
    title: title.trim() || 'Untitled subject',
    body: '',
    tags,
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      goal: goal.trim(),
      targetDate,
      resources: [],
      sessions: [],
    },
  };
}

export function createBlankDeckItem(
  title = 'Untitled deck',
  subjectId = ''
): WorkspaceItem<DeckItemData> {
  const now = Date.now();
  return {
    id: `deck-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'deck',
    title: title.trim() || 'Untitled deck',
    body: '',
    tags: [],
    links: subjectId ? [subjectId] : [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      subjectId,
      cards: [],
    },
  };
}

export function parseResourceProgressText(raw: string): {
  current: number;
  total: number;
  unit: string;
} | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const m = trimmed.match(/^(?:([a-zA-Z\s]+?)\s+)?(\d+)\s*(?:of|\/)\s*(\d+)$/i);
  if (!m) return null;
  const unit = (m[1] || '').trim();
  const current = Math.max(0, Number(m[2]) || 0);
  const total = Math.max(0, Number(m[3]) || 0);
  return { current, total, unit };
}

export function createStudyResource(input: {
  title: string;
  link?: string;
  kind?: string;
  current?: number;
  total?: number;
  unit?: string;
}): StudyResource {
  const now = Date.now();
  const total = Math.max(0, Math.round(input.total ?? 0));
  const current = Math.max(0, Math.round(input.current ?? 0));
  return {
    id: `res-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: input.title.trim() || 'Untitled resource',
    link: (input.link ?? '').trim(),
    kind: (input.kind ?? '').trim(),
    current,
    total,
    unit: (input.unit ?? '').trim(),
  };
}

export function getDerivedResourceStatus(
  resource: Pick<StudyResource, 'current' | 'total'>
): StudyResourceStatus {
  const current = Math.max(0, resource.current || 0);
  const total = Math.max(0, resource.total || 0);
  if (total > 0 && current >= total) return 'done';
  if (current > 0) return 'in_progress';
  return 'not_started';
}

export function formatResourceStatusLabel(status: StudyResourceStatus): string {
  if (status === 'done') return 'Done';
  if (status === 'in_progress') return 'In progress';
  return 'Not started';
}

export function formatResourceProgress(
  resource: Pick<StudyResource, 'current' | 'total'>
): string {
  const current = Math.max(0, Math.round(resource.current || 0));
  const total = Math.max(0, Math.round(resource.total || 0));
  return `${current} of ${total}`;
}

export function createFlashcard(
  input: {
    frontText: string;
    frontImage?: string;
    backText: string;
    backImage?: string;
  },
  todayIso = getTodayIso(),
  now = Date.now()
): StudyFlashcard {
  return {
    id: `fc-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    frontText: input.frontText.trim(),
    frontImage: (input.frontImage ?? '').trim(),
    backText: input.backText.trim(),
    backImage: (input.backImage ?? '').trim(),
    interval: 0,
    ease: 2.5,
    dueDate: todayIso,
    repetitions: 0,
    createdAt: now,
    lastReviewedAt: null,
  };
}

export function parseBulkFlashcards(
  rawText: string,
  todayIso = getTodayIso()
): StudyFlashcard[] {
  const lines = rawText.split(/\r?\n/);
  const cards: StudyFlashcard[] = [];
  const baseNow = Date.now();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const sepIdx = line.indexOf('::');
    if (sepIdx === -1) continue;
    const front = line.slice(0, sepIdx).trim();
    const back = line.slice(sepIdx + 2).trim();
    if (!front || !back) continue;
    cards.push(
      createFlashcard(
        { frontText: front, backText: back },
        todayIso,
        baseNow + i
      )
    );
  }
  return cards;
}

export function isNewFlashcard(card: StudyFlashcard): boolean {
  return card.repetitions === 0 && card.lastReviewedAt === null;
}

export function isDueFlashcard(
  card: StudyFlashcard,
  todayIso = getTodayIso()
): boolean {
  return !isNewFlashcard(card) && card.dueDate <= todayIso;
}

export function computeDeckCounts(
  deck: WorkspaceItem<DeckItemData>,
  todayIso = getTodayIso()
): StudyDeckCounts {
  const cards = Array.isArray(deck.data?.cards) ? deck.data.cards : [];
  let dueCount = 0;
  let newCount = 0;
  for (const card of cards) {
    if (isNewFlashcard(card)) {
      newCount += 1;
    } else if (card.dueDate <= todayIso) {
      dueCount += 1;
    }
  }
  return {
    dueCount,
    newCount,
    totalCards: cards.length,
    label: `${dueCount} due, ${newCount} new`,
  };
}

export interface ScheduledFlashcardResult {
  card: StudyFlashcard;
  requeueInSession: boolean;
  wasNew: boolean;
}

export function scheduleFlashcard(
  card: StudyFlashcard,
  grade: StudyGrade,
  todayIso = getTodayIso(),
  now = Date.now()
): ScheduledFlashcardResult {
  const wasNew = isNewFlashcard(card);
  const currentEase =
    typeof card.ease === 'number' && !Number.isNaN(card.ease)
      ? Math.max(1.3, card.ease)
      : 2.5;
  const currentReps = Math.max(0, Math.round(card.repetitions || 0));
  const currentInterval = Math.max(0, Math.round(card.interval || 0));

  if (grade === 'again') {
    const nextEase = Math.max(1.3, Number((currentEase - 0.2).toFixed(2)));
    return {
      card: {
        ...card,
        ease: nextEase,
        repetitions: 0,
        interval: 0,
        dueDate: todayIso,
        lastReviewedAt: now,
      },
      requeueInSession: true,
      wasNew,
    };
  }

  if (grade === 'hard') {
    const nextEase = Math.max(1.3, Number((currentEase - 0.15).toFixed(2)));
    const base = currentInterval > 0 ? currentInterval : 1;
    const nextInterval = Math.max(1, Math.round(base * 1.2));
    return {
      card: {
        ...card,
        ease: nextEase,
        repetitions: currentReps + 1,
        interval: nextInterval,
        dueDate: shiftIsoDate(todayIso, nextInterval),
        lastReviewedAt: now,
      },
      requeueInSession: false,
      wasNew,
    };
  }

  if (grade === 'good') {
    let nextInterval: number;
    if (currentReps === 0) {
      nextInterval = 1;
    } else if (currentReps === 1) {
      nextInterval = 3;
    } else {
      nextInterval = Math.max(1, Math.round(Math.max(1, currentInterval) * currentEase));
    }
    return {
      card: {
        ...card,
        ease: currentEase,
        repetitions: currentReps + 1,
        interval: nextInterval,
        dueDate: shiftIsoDate(todayIso, nextInterval),
        lastReviewedAt: now,
      },
      requeueInSession: false,
      wasNew,
    };
  }

  // Easy
  const nextEase = Number((currentEase + 0.15).toFixed(2));
  const base =
    currentReps === 0
      ? 1
      : currentReps === 1 && currentInterval <= 1
      ? 3
      : Math.max(1, currentInterval);
  const nextInterval = Math.max(1, Math.round(base * nextEase * 1.3));
  return {
    card: {
      ...card,
      ease: nextEase,
      repetitions: currentReps + 1,
      interval: nextInterval,
      dueDate: shiftIsoDate(todayIso, nextInterval),
      lastReviewedAt: now,
    },
    requeueInSession: false,
    wasNew,
  };
}

export function previewGradeIntervalLabel(
  card: StudyFlashcard,
  grade: StudyGrade,
  todayIso = getTodayIso()
): string {
  if (grade === 'again') return 'Later today';
  const res = scheduleFlashcard(card, grade, todayIso, 0);
  return `${res.card.interval}d`;
}

export function normalizeDailyLedger(
  ledger: StudyDailyLedger | null | undefined,
  todayIso = getTodayIso()
): StudyDailyLedger {
  if (!ledger || ledger.dateIso !== todayIso) {
    return { dateIso: todayIso, newReviewed: 0, reviewsCompleted: 0 };
  }
  return {
    dateIso: todayIso,
    newReviewed: Math.max(0, ledger.newReviewed || 0),
    reviewsCompleted: Math.max(0, ledger.reviewsCompleted || 0),
  };
}

export function buildStudyReviewQueue(
  decks: WorkspaceItem<DeckItemData>[],
  dailyLedger: StudyDailyLedger,
  limits: { newCardsPerDay: number; reviewsPerDay: number },
  filter?: { deckId?: string | null; subjectId?: string | null },
  todayIso = getTodayIso()
): StudyQueueEntry[] {
  const ledger = normalizeDailyLedger(dailyLedger, todayIso);
  const remainingNew = Math.max(0, limits.newCardsPerDay - ledger.newReviewed);
  const remainingReviews = Math.max(
    0,
    limits.reviewsPerDay - ledger.reviewsCompleted
  );

  const scopedDecks = decks.filter((d) => {
    if (d.archivedAt !== null) return false;
    if (filter?.deckId && d.id !== filter.deckId) return false;
    if (filter?.subjectId && d.data?.subjectId !== filter.subjectId) return false;
    return true;
  });

  const dueEntries: StudyQueueEntry[] = [];
  const newEntries: StudyQueueEntry[] = [];

  for (const deck of scopedDecks) {
    const cards = Array.isArray(deck.data?.cards) ? deck.data.cards : [];
    for (const card of cards) {
      if (isNewFlashcard(card)) {
        newEntries.push({
          deckId: deck.id,
          deckTitle: deck.title,
          subjectId: deck.data?.subjectId ?? '',
          card,
          isNew: true,
        });
      } else if (card.dueDate <= todayIso) {
        dueEntries.push({
          deckId: deck.id,
          deckTitle: deck.title,
          subjectId: deck.data?.subjectId ?? '',
          card,
          isNew: false,
        });
      }
    }
  }

  dueEntries.sort((a, b) => a.card.dueDate.localeCompare(b.card.dueDate));

  const cappedDue = dueEntries.slice(0, remainingReviews);
  const cappedNew = newEntries.slice(0, remainingNew);
  return [...cappedDue, ...cappedNew];
}

export function computeSidebarDueCount(
  allItems: WorkspaceItem[],
  dailyLedger: StudyDailyLedger,
  limits: { newCardsPerDay: number; reviewsPerDay: number },
  todayIso = getTodayIso()
): number {
  const decks = allItems.filter(
    (i): i is WorkspaceItem<DeckItemData> =>
      isDeckItem(i) && i.archivedAt === null
  );
  return buildStudyReviewQueue(decks, dailyLedger, limits, undefined, todayIso)
    .length;
}

export function createStudyLogEntry(input: {
  minutes: number;
  dateIso?: string;
  source?: 'focus' | 'manual';
  note?: string;
  timestamp?: number;
}): StudyLogEntry {
  const ts = input.timestamp ?? Date.now();
  return {
    id: `slog-${ts.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    dateIso: input.dateIso ?? getTodayIso(),
    minutes: Math.max(1, Math.round(input.minutes)),
    timestamp: ts,
    source: input.source ?? 'manual',
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
  };
}

export interface HydratedStudyLogItem {
  id: string;
  subjectId: string;
  subjectTitle: string;
  dateIso: string;
  minutes: number;
  timestamp: number;
  source: 'focus' | 'manual';
  note?: string;
}

export function collectStudyLogs(
  subjects: WorkspaceItem<SubjectItemData>[],
  events: ActivityEvent[]
): HydratedStudyLogItem[] {
  const subjectTitleMap = new Map(
    subjects.map((s) => [s.id, s.title || 'Untitled subject'])
  );
  const logs: HydratedStudyLogItem[] = [];
  const seenKeys = new Set<string>();

  for (const subj of subjects) {
    if (subj.archivedAt !== null) continue;
    for (const s of subj.data?.sessions ?? []) {
      const key = `${subj.id}|${s.timestamp}|${s.minutes}`;
      seenKeys.add(key);
      logs.push({
        id: s.id,
        subjectId: subj.id,
        subjectTitle: subj.title || 'Untitled subject',
        dateIso: s.dateIso,
        minutes: s.minutes,
        timestamp: s.timestamp,
        source: s.source,
        note: s.note,
      });
    }
  }

  for (const evt of events) {
    if (evt.type !== 'focus_finished' || !evt.subjectId) continue;
    const mins = Math.max(1, Math.round(evt.minutes ?? 0));
    const key = `${evt.subjectId}|${evt.timestamp}|${mins}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    logs.push({
      id: evt.id,
      subjectId: evt.subjectId,
      subjectTitle:
        evt.subjectTitle || subjectTitleMap.get(evt.subjectId) || 'Study session',
      dateIso: evt.dateIso,
      minutes: mins,
      timestamp: evt.timestamp,
      source: 'focus',
    });
  }

  return logs.sort((a, b) => b.timestamp - a.timestamp);
}

export function computeTodayStudyGoal(
  logs: HydratedStudyLogItem[],
  dailyLedger: StudyDailyLedger,
  unit: 'minutes' | 'cards',
  target: number,
  todayIso = getTodayIso()
): { current: number; target: number; unit: 'minutes' | 'cards'; label: string } {
  const safeTarget = Math.max(1, Math.round(target || 20));
  const ledger = normalizeDailyLedger(dailyLedger, todayIso);
  let current = 0;
  if (unit === 'cards') {
    current = ledger.newReviewed + ledger.reviewsCompleted;
  } else {
    for (const entry of logs) {
      if (entry.dateIso === todayIso) {
        current += entry.minutes;
      }
    }
  }
  const unitWord = unit === 'cards' ? 'cards' : 'minutes';
  return {
    current,
    target: safeTarget,
    unit,
    label: `Today: ${current} of ${safeTarget} ${unitWord}`,
  };
}

export function computeStudyStreak(
  logs: HydratedStudyLogItem[],
  events: ActivityEvent[],
  todayIso = getTodayIso()
): number | null {
  const activeDates = new Set<string>();
  for (const l of logs) {
    if (l.minutes > 0) activeDates.add(l.dateIso);
  }
  for (const evt of events) {
    if (evt.type === 'flashcard_reviewed' || (evt.type === 'focus_finished' && evt.subjectId)) {
      activeDates.add(evt.dateIso);
    }
  }
  if (activeDates.size === 0) return null;

  let cursor = activeDates.has(todayIso)
    ? todayIso
    : shiftIsoDate(todayIso, -1);
  let count = 0;
  while (activeDates.has(cursor)) {
    count += 1;
    cursor = shiftIsoDate(cursor, -1);
  }
  return count;
}

export function computeStudy12WeekGrid(
  logs: HydratedStudyLogItem[],
  events: ActivityEvent[],
  weekStartsOn: 'monday' | 'sunday' = 'monday',
  numWeeks = 12,
  todayIso = getTodayIso()
): ActivityGridWeek[] {
  const currentWeekStart = getWeekStartIso(todayIso, weekStartsOn);
  const countByDate = new Map<string, number>();

  for (const l of logs) {
    // Each 10 minutes or manual session adds activity weight cleanly
    const weight = Math.max(1, Math.round(l.minutes / 10));
    countByDate.set(l.dateIso, (countByDate.get(l.dateIso) ?? 0) + weight);
  }
  for (const evt of events) {
    if (evt.type === 'flashcard_reviewed') {
      countByDate.set(evt.dateIso, (countByDate.get(evt.dateIso) ?? 0) + 1);
    }
  }

  const weeks: ActivityGridWeek[] = [];
  for (let w = numWeeks - 1; w >= 0; w--) {
    const weekStartIso = shiftIsoDate(currentWeekStart, -w * 7);
    const days = [];
    for (let d = 0; d < 7; d++) {
      const dateIso = shiftIsoDate(weekStartIso, d);
      const isFuture = dateIso > todayIso;
      const count = isFuture ? 0 : countByDate.get(dateIso) ?? 0;
      let level: 0 | 1 | 2 | 3 | 4 = 0;
      if (count >= 12) level = 4;
      else if (count >= 6) level = 3;
      else if (count >= 3) level = 2;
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
