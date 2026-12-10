import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  ImagePlus,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ActivityEvent,
  DeckItemData,
  NoteItemData,
  StudyFlashcard,
  StudyResource,
  SubjectItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import { loadImage, saveImage } from '../utils/imageStore.ts';
import type { ActivityGridCell } from '../utils/overviewHelpers.ts';
import {
  buildStudyReviewQueue,
  collectStudyLogs,
  computeDeckCounts,
  computeStudy12WeekGrid,
  computeStudyStreak,
  computeTodayStudyGoal,
  createBlankDeckItem,
  createBlankSubjectItem,
  createFlashcard,
  createStudyResource,
  formatResourceProgress,
  formatResourceStatusLabel,
  getDerivedResourceStatus,
  isDeckItem,
  isDueFlashcard,
  isNewFlashcard,
  isSubjectItem,
  parseBulkFlashcards,
  parseResourceProgressText,
  previewGradeIntervalLabel,
  scheduleFlashcard,
  type StudyDailyLedger,
  type StudyGrade,
  type StudyQueueEntry,
} from '../utils/studyHelpers.ts';
import {
  formatFullDate,
  formatShortDate,
  getTodayIso,
  normalizeTagName,
} from '../utils/taskHelpers.ts';
import {
  getIncomingBacklinks,
  getOutgoingLinks,
  isItemArchived,
} from '../utils/workspaceData.ts';

interface StudyViewProps {
  allItems: WorkspaceItem[];
  events: ActivityEvent[];
  allWorkspaceTags: string[];
  dailyLedger: StudyDailyLedger;
  weekStartsOn: 'monday' | 'sunday';
  studyNewCardsPerDay: number;
  studyReviewsPerDay: number;
  studyGoalUnit: 'minutes' | 'cards';
  studyDailyGoalTarget: number;
  selectedSubjectId: string | null;
  subroute: 'review' | null;
  reviewFilter: { deckId?: string | null; subjectId?: string | null } | null;
  newSubjectSignal?: number;
  onSelectSubjectId: (id: string | null) => void;
  onStartReview: (filter?: {
    deckId?: string | null;
    subjectId?: string | null;
  }) => void;
  onExitReview: () => void;
  onUpsertItem: (
    item: WorkspaceItem,
    options?: { skipUndo?: boolean }
  ) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onRecordManualSession: (payload: {
    subjectId: string;
    subjectTitle: string;
    minutes: number;
    dateIso?: string;
    note?: string;
  }) => void;
  onRecordFlashcardReview: (payload: {
    deckId: string;
    cardId: string;
    grade: StudyGrade;
    todayIso?: string;
  }) => void;
  onStartSubjectTimer: (subjectId: string, subjectTitle: string) => void;
  onCreateExplainNote: (subject: WorkspaceItem<SubjectItemData>) => void;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
  onOpenStudySettings: () => void;
  onNotify?: (title: string, summary: string) => void;
}

const LEVEL_STYLES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'var(--bg-subtle)',
  1: 'color-mix(in srgb, var(--text-primary) 18%, var(--bg-subtle))',
  2: 'color-mix(in srgb, var(--text-primary) 38%, var(--bg-subtle))',
  3: 'color-mix(in srgb, var(--text-primary) 62%, var(--bg-subtle))',
  4: 'color-mix(in srgb, var(--text-primary) 86%, var(--bg-subtle))',
};

function sanitizeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function StudyFlashcardMedia({
  src,
  alt,
  compact = false,
}: {
  src: string;
  alt: string;
  compact?: boolean;
}) {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [shouldLoad, setShouldLoad] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const trimmed = src.trim();
    if (!trimmed) {
      setResolvedUrl(null);
      setShouldLoad(false);
      return;
    }
    if (!trimmed.startsWith('file://')) {
      setResolvedUrl(sanitizeHttpUrl(trimmed));
      return;
    }
    const el = anchorRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setShouldLoad(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldLoad(true);
          observer.disconnect();
        }
      },
      { rootMargin: '160px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [src]);

  useEffect(() => {
    const trimmed = src.trim();
    if (!trimmed.startsWith('file://') || !shouldLoad) return;
    let active = true;
    void loadImage(trimmed).then((rec) => {
      if (!active || !rec?.dataUrl) return;
      setResolvedUrl(rec.dataUrl);
    });
    return () => {
      active = false;
    };
  }, [shouldLoad, src]);

  const trimmed = src.trim();
  if (!trimmed) return null;

  if (!resolvedUrl) {
    return (
      <div
        ref={anchorRef}
        className={compact ? 'h-12 w-12 rounded-[4px] bg-[var(--bg-subtle)]' : 'h-24 w-24 mx-auto rounded-[6px] bg-[var(--bg-subtle)]'}
        aria-hidden="true"
      />
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      loading="lazy"
      className={
        compact
          ? 'max-h-20 w-auto rounded-[4px] border border-[var(--border-hairline)] object-contain bg-[var(--bg-page)]'
          : 'max-h-56 w-auto mx-auto rounded-[6px] border border-[var(--border-hairline)] object-contain bg-[var(--bg-page)]'
      }
    />
  );
}

export function StudyView({
  allItems,
  events,
  allWorkspaceTags,
  dailyLedger,
  weekStartsOn,
  studyNewCardsPerDay,
  studyReviewsPerDay,
  studyGoalUnit,
  studyDailyGoalTarget,
  selectedSubjectId,
  subroute,
  reviewFilter,
  newSubjectSignal = 0,
  onSelectSubjectId,
  onStartReview,
  onExitReview,
  onUpsertItem,
  onArchiveItem,
  onDeleteForeverItem,
  onRecordManualSession,
  onRecordFlashcardReview,
  onStartSubjectTimer,
  onCreateExplainNote,
  onOpenLinkedItem,
  onOpenStudySettings,
  onNotify,
}: StudyViewProps) {
  const todayIso = getTodayIso();

  const activeSubjects = useMemo(
    () =>
      allItems
        .filter(
          (i): i is WorkspaceItem<SubjectItemData> =>
            isSubjectItem(i) && !isItemArchived(i)
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [allItems]
  );

  const activeDecks = useMemo(
    () =>
      allItems
        .filter(
          (i): i is WorkspaceItem<DeckItemData> =>
            isDeckItem(i) && !isItemArchived(i)
        )
        .sort((a, b) => a.title.localeCompare(b.title)),
    [allItems]
  );

  const activeNotes = useMemo(
    () =>
      allItems.filter(
        (i): i is WorkspaceItem<NoteItemData> =>
          i.type === 'note' &&
          !isItemArchived(i) &&
          (i.data as NoteItemData | undefined)?.kind !== 'review'
      ),
    [allItems]
  );

  const subjectIdSet = useMemo(
    () => new Set(activeSubjects.map((s) => s.id)),
    [activeSubjects]
  );

  const standaloneDecks = useMemo(
    () =>
      activeDecks.filter(
        (d) => !d.data?.subjectId || !subjectIdSet.has(d.data.subjectId)
      ),
    [activeDecks, subjectIdSet]
  );

  const reviewLimits = useMemo(
    () => ({
      newCardsPerDay: Math.max(0, studyNewCardsPerDay),
      reviewsPerDay: Math.max(0, studyReviewsPerDay),
    }),
    [studyNewCardsPerDay, studyReviewsPerDay]
  );

  const globalReviewQueue = useMemo(
    () => buildStudyReviewQueue(activeDecks, dailyLedger, reviewLimits, undefined, todayIso),
    [activeDecks, dailyLedger, reviewLimits, todayIso]
  );

  const studyLogs = useMemo(
    () => collectStudyLogs(activeSubjects, events),
    [activeSubjects, events]
  );

  const goalSummary = useMemo(
    () =>
      computeTodayStudyGoal(
        studyLogs,
        dailyLedger,
        studyGoalUnit,
        studyDailyGoalTarget,
        todayIso
      ),
    [dailyLedger, studyDailyGoalTarget, studyGoalUnit, studyLogs, todayIso]
  );

  const streakDays = useMemo(
    () => computeStudyStreak(studyLogs, events, todayIso),
    [events, studyLogs, todayIso]
  );

  const activityWeeks = useMemo(
    () => computeStudy12WeekGrid(studyLogs, events, weekStartsOn, 12, todayIso),
    [events, studyLogs, todayIso, weekStartsOn]
  );

  const [gridAsTable, setGridAsTable] = useState(false);
  const [selectedCell, setSelectedCell] = useState<ActivityGridCell | null>(
    null
  );

  // Home: New subject form
  const [newSubjectOpen, setNewSubjectOpen] = useState(false);
  const [newSubjTitle, setNewSubjTitle] = useState('');
  const [newSubjGoal, setNewSubjGoal] = useState('');
  const [newSubjDate, setNewSubjDate] = useState('');
  const [newSubjTags, setNewSubjTags] = useState('');
  const newSubjInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (newSubjectSignal === 0) return;
    setNewSubjectOpen(true);
    window.setTimeout(() => newSubjInputRef.current?.focus(), 20);
  }, [newSubjectSignal]);

  // Home: Manual study log form
  const [homeLogSubjectId, setHomeLogSubjectId] = useState('');
  const [homeLogMinutes, setHomeLogMinutes] = useState('25');
  const [homeLogDate, setHomeLogDate] = useState(todayIso);
  const [homeLogNote, setHomeLogNote] = useState('');

  useEffect(() => {
    if (!homeLogSubjectId && activeSubjects.length > 0) {
      setHomeLogSubjectId(activeSubjects[0].id);
    } else if (
      homeLogSubjectId &&
      !activeSubjects.some((s) => s.id === homeLogSubjectId)
    ) {
      setHomeLogSubjectId(activeSubjects[0]?.id ?? '');
    }
  }, [activeSubjects, homeLogSubjectId]);

  // Standalone deck creation on Home
  const [newStandaloneDeckTitle, setNewStandaloneDeckTitle] = useState('');

  // Active Subject Detail state
  const selectedSubject = useMemo(
    () => activeSubjects.find((s) => s.id === selectedSubjectId) ?? null,
    [activeSubjects, selectedSubjectId]
  );

  const [confirmDeleteSubject, setConfirmDeleteSubject] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [linkQuery, setLinkQuery] = useState('');

  // Resource creation inside Subject Detail
  const [resTitle, setResTitle] = useState('');
  const [resKind, setResKind] = useState('course');
  const [resLink, setResLink] = useState('');
  const [resProgressText, setResProgressText] = useState('');
  const [resCurrent, setResCurrent] = useState('0');
  const [resTotal, setResTotal] = useState('10');

  // Deck creation & editing (Subject or Standalone)
  const [newSubjectDeckTitle, setNewSubjectDeckTitle] = useState('');
  const [expandedDeckId, setExpandedDeckId] = useState<string | null>(null);
  const [deckEditorMode, setDeckEditorMode] = useState<'single' | 'bulk'>(
    'single'
  );
  const [cardFront, setCardFront] = useState('');
  const [cardFrontImg, setCardFrontImg] = useState('');
  const [cardBack, setCardBack] = useState('');
  const [cardBackImg, setCardBackImg] = useState('');
  const [bulkInput, setBulkInput] = useState('');
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [editCardFront, setEditCardFront] = useState('');
  const [editCardBack, setEditCardBack] = useState('');

  // Manual study session inside Subject Detail
  const [subjLogMinutes, setSubjLogMinutes] = useState('25');
  const [subjLogDate, setSubjLogDate] = useState(todayIso);
  const [subjLogNote, setSubjLogNote] = useState('');

  useEffect(() => {
    setConfirmDeleteSubject(false);
    setTagDraft('');
    setLinkQuery('');
    setExpandedDeckId(null);
    setEditingCardId(null);
  }, [selectedSubjectId]);

  // Review session state
  const [sessionQueue, setSessionQueue] = useState<StudyQueueEntry[]>([]);
  const [sessionCursor, setSessionCursor] = useState(0);
  const [sessionCompletedCount, setSessionCompletedCount] = useState(0);
  const [sessionTotalCards, setSessionTotalCards] = useState(0);
  const [answerRevealed, setAnswerRevealed] = useState(false);
  const reviewFilterKey =
    subroute === 'review'
      ? `${reviewFilter?.deckId ?? ''}|${reviewFilter?.subjectId ?? ''}`
      : null;

  const initReviewSession = useCallback(() => {
    const queue = buildStudyReviewQueue(
      activeDecks,
      dailyLedger,
      reviewLimits,
      reviewFilter ?? undefined,
      todayIso
    );
    setSessionQueue(queue);
    setSessionCursor(0);
    setSessionCompletedCount(0);
    setSessionTotalCards(queue.length);
    setAnswerRevealed(false);
  }, [activeDecks, dailyLedger, reviewFilter, reviewLimits, todayIso]);

  useEffect(() => {
    if (subroute === 'review') {
      initReviewSession();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subroute, reviewFilterKey]);

  const currentReviewEntry =
    subroute === 'review' && sessionCursor < sessionQueue.length
      ? sessionQueue[sessionCursor]
      : null;

  const handleGradeCurrentCard = useCallback(
    (grade: StudyGrade) => {
      if (!currentReviewEntry) return;
      const result = scheduleFlashcard(
        currentReviewEntry.card,
        grade,
        todayIso
      );
      onRecordFlashcardReview({
        deckId: currentReviewEntry.deckId,
        cardId: currentReviewEntry.card.id,
        grade,
        todayIso,
      });

      if (result.requeueInSession) {
        const updatedEntry: StudyQueueEntry = {
          ...currentReviewEntry,
          card: result.card,
          isNew: false,
        };
        setSessionQueue((prev) => {
          const next = [...prev];
          const remaining = next.length - (sessionCursor + 1);
          const insertOffset =
            remaining >= 3 ? 3 : remaining > 0 ? remaining : 0;
          next.splice(sessionCursor + 1 + insertOffset, 0, updatedEntry);
          return next;
        });
        setSessionCursor((c) => c + 1);
        setAnswerRevealed(false);
      } else {
        setSessionCompletedCount((cnt) => cnt + 1);
        setSessionCursor((c) => c + 1);
        setAnswerRevealed(false);
      }
    },
    [currentReviewEntry, onRecordFlashcardReview, sessionCursor, todayIso]
  );

  // Review keyboard shortcuts: Space to reveal, 1/2/3/4 to grade
  useEffect(() => {
    if (subroute !== 'review' || !currentReviewEntry) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space' || e.key === ' ') {
        if (!answerRevealed) {
          e.preventDefault();
          setAnswerRevealed(true);
        }
        return;
      }

      if (answerRevealed) {
        if (e.key === '1') {
          e.preventDefault();
          handleGradeCurrentCard('again');
        } else if (e.key === '2') {
          e.preventDefault();
          handleGradeCurrentCard('hard');
        } else if (e.key === '3') {
          e.preventDefault();
          handleGradeCurrentCard('good');
        } else if (e.key === '4') {
          e.preventDefault();
          handleGradeCurrentCard('easy');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [answerRevealed, currentReviewEntry, handleGradeCurrentCard, subroute]);

  const updateSelectedSubject = useCallback(
    (
      updater: (
        current: WorkspaceItem<SubjectItemData>
      ) => WorkspaceItem<SubjectItemData>
    ) => {
      if (!selectedSubject) return;
      const next = updater(selectedSubject);
      onUpsertItem({
        ...next,
        updatedAt: Date.now(),
      });
    },
    [onUpsertItem, selectedSubject]
  );

  const handleUploadCardImage = async (
    file: File | undefined,
    side: 'front' | 'back'
  ) => {
    if (!file) return;
    try {
      const saved = await saveImage({
        file,
        ownerItemId: expandedDeckId || 'study_card',
        name: file.name,
      });
      if (side === 'front') {
        setCardFrontImg(saved.ref);
      } else {
        setCardBackImg(saved.ref);
      }
    } catch (err) {
      onNotify?.(
        'Image skipped',
        err instanceof Error ? err.message : 'Could not upload flashcard image.'
      );
    }
  };

  const handleAddSingleCardToDeck = (deck: WorkspaceItem<DeckItemData>) => {
    if (!cardFront.trim() || !cardBack.trim()) return;
    const card = createFlashcard(
      {
        frontText: cardFront,
        frontImage: cardFrontImg,
        backText: cardBack,
        backImage: cardBackImg,
      },
      todayIso
    );
    const existing = Array.isArray(deck.data?.cards) ? deck.data.cards : [];
    onUpsertItem({
      ...deck,
      updatedAt: Date.now(),
      data: {
        ...deck.data,
        cards: [...existing, card],
      },
    });
    setCardFront('');
    setCardFrontImg('');
    setCardBack('');
    setCardBackImg('');
    onNotify?.('Card added', `Added flashcard to "${deck.title}".`);
  };

  const handleBulkAddToDeck = (deck: WorkspaceItem<DeckItemData>) => {
    const parsed = parseBulkFlashcards(bulkInput, todayIso);
    if (parsed.length === 0) return;
    const existing = Array.isArray(deck.data?.cards) ? deck.data.cards : [];
    onUpsertItem({
      ...deck,
      updatedAt: Date.now(),
      data: {
        ...deck.data,
        cards: [...existing, ...parsed],
      },
    });
    setBulkInput('');
    onNotify?.(
      'Cards added',
      `Added ${parsed.length} ${parsed.length === 1 ? 'card' : 'cards'} to "${
        deck.title
      }".`
    );
  };

  const handleDeleteCardFromDeck = (
    deck: WorkspaceItem<DeckItemData>,
    cardId: string
  ) => {
    const existing = Array.isArray(deck.data?.cards) ? deck.data.cards : [];
    onUpsertItem({
      ...deck,
      updatedAt: Date.now(),
      data: {
        ...deck.data,
        cards: existing.filter((c) => c.id !== cardId),
      },
    });
  };

  const handleSaveCardEdit = (
    deck: WorkspaceItem<DeckItemData>,
    card: StudyFlashcard
  ) => {
    if (!editCardFront.trim() || !editCardBack.trim()) return;
    const existing = Array.isArray(deck.data?.cards) ? deck.data.cards : [];
    onUpsertItem({
      ...deck,
      updatedAt: Date.now(),
      data: {
        ...deck.data,
        cards: existing.map((c) =>
          c.id === card.id
            ? {
                ...c,
                frontText: editCardFront.trim(),
                backText: editCardBack.trim(),
              }
            : c
        ),
      },
    });
    setEditingCardId(null);
  };

  const renderDeckRow = (deck: WorkspaceItem<DeckItemData>) => {
    const counts = computeDeckCounts(deck, todayIso);
    const expanded = expandedDeckId === deck.id;
    const cards = Array.isArray(deck.data?.cards) ? deck.data.cards : [];

    return (
      <div key={deck.id} className="py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <div className="text-[14px] font-medium text-[var(--text-primary)] truncate">
              {deck.title}
            </div>
            <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
              {counts.label} · {counts.totalCards}{' '}
              {counts.totalCards === 1 ? 'card' : 'cards'}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onStartReview({ deckId: deck.id })}
              disabled={counts.dueCount + counts.newCount === 0}
              className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
            >
              Review
            </button>
            <button
              type="button"
              onClick={() => {
                setExpandedDeckId(expanded ? null : deck.id);
                setEditingCardId(null);
              }}
              className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <span>{expanded ? 'Hide cards' : 'Manage cards'}</span>
              {expanded ? (
                <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.5} />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
              )}
            </button>
            <button
              type="button"
              onClick={() => onArchiveItem(deck.id)}
              className="px-2 py-1 text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Archive
            </button>
          </div>
        </div>

        {expanded && (
          <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 sm:p-4 space-y-4">
            <div className="flex items-center gap-4 border-b border-[var(--border-hairline)] pb-2 text-[13px]">
              <button
                type="button"
                onClick={() => setDeckEditorMode('single')}
                className={`relative pb-1 cursor-pointer ${
                  deckEditorMode === 'single'
                    ? 'font-medium text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>Add card</span>
                {deckEditorMode === 'single' && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 right-0 bottom-0 h-[2px]"
                    style={{ backgroundColor: 'var(--accent)' }}
                  />
                )}
              </button>
              <button
                type="button"
                onClick={() => setDeckEditorMode('bulk')}
                className={`relative pb-1 cursor-pointer ${
                  deckEditorMode === 'bulk'
                    ? 'font-medium text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>Bulk add</span>
                {deckEditorMode === 'bulk' && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 right-0 bottom-0 h-[2px]"
                    style={{ backgroundColor: 'var(--accent)' }}
                  />
                )}
              </button>
            </div>

            {deckEditorMode === 'single' ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleAddSingleCardToDeck(deck);
                }}
                className="space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="block text-[12px] text-[var(--text-secondary)]">
                      Front
                    </label>
                    <textarea
                      rows={2}
                      value={cardFront}
                      onChange={(e) => setCardFront(e.target.value)}
                      placeholder="Question or prompt"
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer">
                        <ImagePlus className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{cardFrontImg ? 'Replace image' : 'Add image'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          onChange={(e) => {
                            void handleUploadCardImage(e.target.files?.[0], 'front');
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {cardFrontImg && (
                        <button
                          type="button"
                          onClick={() => setCardFrontImg('')}
                          className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          Remove image
                        </button>
                      )}
                    </div>
                    {cardFrontImg && (
                      <StudyFlashcardMedia
                        src={cardFrontImg}
                        alt="Front attachment"
                        compact
                      />
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-[12px] text-[var(--text-secondary)]">
                      Back
                    </label>
                    <textarea
                      rows={2}
                      value={cardBack}
                      onChange={(e) => setCardBack(e.target.value)}
                      placeholder="Answer or explanation"
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer">
                        <ImagePlus className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{cardBackImg ? 'Replace image' : 'Add image'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          onChange={(e) => {
                            void handleUploadCardImage(e.target.files?.[0], 'back');
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {cardBackImg && (
                        <button
                          type="button"
                          onClick={() => setCardBackImg('')}
                          className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          Remove image
                        </button>
                      )}
                    </div>
                    {cardBackImg && (
                      <StudyFlashcardMedia
                        src={cardBackImg}
                        alt="Back attachment"
                        compact
                      />
                    )}
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={!cardFront.trim() || !cardBack.trim()}
                    className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  >
                    Add card
                  </button>
                </div>
              </form>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleBulkAddToDeck(deck);
                }}
                className="space-y-2.5"
              >
                <label className="block text-[12px] text-[var(--text-secondary)]">
                  Paste lines formatted as front :: back
                </label>
                <textarea
                  rows={5}
                  value={bulkInput}
                  onChange={(e) => setBulkInput(e.target.value)}
                  placeholder={'Focal length :: Distance from lens optical center to sensor\nKey light :: Primary light source shaping the subject'}
                  className="w-full rounded-[6px] px-2.5 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                    {parseBulkFlashcards(bulkInput, todayIso).length} cards ready
                  </span>
                  <button
                    type="submit"
                    disabled={
                      parseBulkFlashcards(bulkInput, todayIso).length === 0
                    }
                    className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  >
                    Add all cards
                  </button>
                </div>
              </form>
            )}

            {cards.length > 0 && (
              <div className="pt-2 border-t border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)]">
                {cards.map((card) => {
                  const isEditing = editingCardId === card.id;
                  const statusText = isNewFlashcard(card)
                    ? 'New'
                    : isDueFlashcard(card, todayIso)
                    ? 'Due'
                    : `Due ${formatShortDate(card.dueDate)}`;

                  if (isEditing) {
                    return (
                      <div key={card.id} className="py-2.5 space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={editCardFront}
                            onChange={(e) => setEditCardFront(e.target.value)}
                            aria-label="Edit card front"
                            className="rounded-[6px] px-2.5 py-1 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                          <input
                            type="text"
                            value={editCardBack}
                            onChange={(e) => setEditCardBack(e.target.value)}
                            aria-label="Edit card back"
                            className="rounded-[6px] px-2.5 py-1 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                        </div>
                        <div className="flex justify-end gap-2 text-[12px]">
                          <button
                            type="button"
                            onClick={() => setEditingCardId(null)}
                            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveCardEdit(deck, card)}
                            className="font-medium text-[var(--text-primary)] cursor-pointer"
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={card.id}
                      className="py-2 flex items-start justify-between gap-3 text-[13px]"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-[var(--text-primary)] break-words">
                          {card.frontText}
                        </div>
                        <div className="text-[12px] text-[var(--text-secondary)] break-words">
                          {card.backText}
                        </div>
                        {(card.frontImage || card.backImage) && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {card.frontImage && (
                              <StudyFlashcardMedia
                                src={card.frontImage}
                                alt="Card front"
                                compact
                              />
                            )}
                            {card.backImage && (
                              <StudyFlashcardMedia
                                src={card.backImage}
                                alt="Card back"
                                compact
                              />
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0 text-[12px]">
                        <span className="text-[var(--text-muted)] tabular-nums">
                          {statusText}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCardId(card.id);
                            setEditCardFront(card.frontText);
                            setEditCardBack(card.backText);
                          }}
                          className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCardFromDeck(deck, card.id)}
                          aria-label="Delete flashcard"
                          className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  // --- SUBROUTE 1: REVIEW SESSION (#/study/review) ---
  if (subroute === 'review') {
    const scopeLabel = reviewFilter?.deckId
      ? activeDecks.find((d) => d.id === reviewFilter.deckId)?.title ?? 'Deck'
      : reviewFilter?.subjectId
      ? activeSubjects.find((s) => s.id === reviewFilter.subjectId)?.title ??
        'Subject'
      : 'All decks';

    return (
      <div className="max-w-2xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 min-w-0">
        <header className="pb-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onExitReview}
              className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
              <span>Study</span>
            </button>
            <span className="text-[var(--text-muted)]">/</span>
            <span className="text-[14px] font-medium text-[var(--text-primary)] truncate">
              {scopeLabel}
            </span>
          </div>

          {currentReviewEntry && sessionTotalCards > 0 && (
            <span className="text-[12px] text-[var(--text-secondary)] tabular-nums shrink-0">
              {Math.min(sessionCompletedCount + 1, sessionTotalCards)} of{' '}
              {sessionTotalCards}
            </span>
          )}
        </header>

        {!currentReviewEntry ? (
          <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-6 py-12 text-center space-y-3">
            <p className="text-[15px] font-medium text-[var(--text-primary)]">
              Done for today. Next review tomorrow.
            </p>
            {sessionCompletedCount > 0 && (
              <p className="text-[13px] text-[var(--text-secondary)] tabular-nums">
                Completed {sessionCompletedCount}{' '}
                {sessionCompletedCount === 1 ? 'card' : 'cards'} in this session.
              </p>
            )}
            <div className="pt-2">
              <button
                type="button"
                onClick={onExitReview}
                className="px-4 py-2 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[13px] font-medium text-[var(--text-primary)] cursor-pointer"
              >
                Back to Study
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 sm:p-8 space-y-6">
              <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
                <span className="truncate">{currentReviewEntry.deckTitle}</span>
                <span>{currentReviewEntry.isNew ? 'New card' : 'Review'}</span>
              </div>

              {/* Front */}
              <div className="space-y-4 py-2">
                <p className="text-[18px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words">
                  {currentReviewEntry.card.frontText}
                </p>
                {currentReviewEntry.card.frontImage && (
                  <StudyFlashcardMedia
                    src={currentReviewEntry.card.frontImage}
                    alt="Question attachment"
                  />
                )}
              </div>

              {!answerRevealed ? (
                <div className="pt-4 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
                  <span className="text-[12px] text-[var(--text-muted)]">
                    Press Space to show answer
                  </span>
                  <button
                    type="button"
                    onClick={() => setAnswerRevealed(true)}
                    className="px-4 py-2 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
                  >
                    Show answer
                  </button>
                </div>
              ) : (
                <>
                  {/* Back */}
                  <div className="pt-5 border-t border-[var(--border-hairline)] space-y-4">
                    <p className="text-[16px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words">
                      {currentReviewEntry.card.backText}
                    </p>
                    {currentReviewEntry.card.backImage && (
                      <StudyFlashcardMedia
                        src={currentReviewEntry.card.backImage}
                        alt="Answer attachment"
                      />
                    )}
                  </div>

                  {/* Grade buttons: plain text with hairline borders */}
                  <div className="pt-5 border-t border-[var(--border-hairline)] grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(
                      [
                        { id: 'again', label: 'Again', keyHint: '1' },
                        { id: 'hard', label: 'Hard', keyHint: '2' },
                        { id: 'good', label: 'Good', keyHint: '3' },
                        { id: 'easy', label: 'Easy', keyHint: '4' },
                      ] as const
                    ).map((gradeBtn) => {
                      const nextLabel = previewGradeIntervalLabel(
                        currentReviewEntry.card,
                        gradeBtn.id,
                        todayIso
                      );
                      return (
                        <button
                          key={gradeBtn.id}
                          type="button"
                          onClick={() => handleGradeCurrentCard(gradeBtn.id)}
                          className="min-h-[44px] px-3 py-2 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-page)] text-left flex flex-col justify-between gap-0.5 cursor-pointer transition-colors"
                        >
                          <div className="flex items-center justify-between gap-1 w-full">
                            <span className="text-[13px] font-medium text-[var(--text-primary)]">
                              {gradeBtn.label}
                            </span>
                            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                              {gradeBtn.keyHint}
                            </span>
                          </div>
                          <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                            {nextLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // --- SUBROUTE 2: SUBJECT DETAIL (#/study/SUBJECT_ID) ---
  if (selectedSubjectId) {
    if (!selectedSubject) {
      return (
        <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 space-y-4">
          <button
            type="button"
            onClick={() => onSelectSubjectId(null)}
            className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
            <span>Study</span>
          </button>
          <p className="text-[14px] text-[var(--text-secondary)]">
            Subject not found or archived.
          </p>
        </div>
      );
    }

    const subjData = selectedSubject.data;
    const resources = Array.isArray(subjData.resources)
      ? subjData.resources
      : [];
    const subjectDecks = activeDecks.filter(
      (d) => d.data?.subjectId === selectedSubject.id
    );
    const subjectQueueCount = buildStudyReviewQueue(
      subjectDecks,
      dailyLedger,
      reviewLimits,
      { subjectId: selectedSubject.id },
      todayIso
    ).length;

    const subjectNotes = activeNotes.filter(
      (n) =>
        n.links.includes(selectedSubject.id) ||
        selectedSubject.links.includes(n.id)
    );

    const subjectLogs = studyLogs.filter(
      (l) => l.subjectId === selectedSubject.id
    );

    const outgoingLinks = getOutgoingLinks(selectedSubject, allItems);
    const incomingBacklinks = getIncomingBacklinks(
      selectedSubject.id,
      allItems
    );
    const lowerLinkQuery = linkQuery.trim().toLowerCase();
    const linkPickerMatches = lowerLinkQuery
      ? allItems
          .filter(
            (i) =>
              i.id !== selectedSubject.id &&
              !isItemArchived(i) &&
              !selectedSubject.links.includes(i.id) &&
              i.title.toLowerCase().includes(lowerLinkQuery)
          )
          .slice(0, 8)
      : [];

    const handleAddResource = (e: React.FormEvent) => {
      e.preventDefault();
      if (!resTitle.trim()) return;
      const parsedFromText = parseResourceProgressText(resProgressText);
      const currentNum = parsedFromText
        ? parsedFromText.current
        : Math.max(0, Number(resCurrent) || 0);
      const totalNum = parsedFromText
        ? parsedFromText.total
        : Math.max(0, Number(resTotal) || 0);
      const unitStr = parsedFromText ? parsedFromText.unit : '';

      const resource = createStudyResource({
        title: resTitle,
        kind: resKind,
        link: resLink,
        current: currentNum,
        total: totalNum,
        unit: unitStr,
      });

      updateSelectedSubject((curr) => ({
        ...curr,
        data: {
          ...curr.data,
          resources: [...(curr.data.resources ?? []), resource],
        },
      }));
      setResTitle('');
      setResLink('');
      setResProgressText('');
      setResCurrent('0');
      setResTotal('10');
    };

    const handleStepResource = (resId: string, delta: number) => {
      updateSelectedSubject((curr) => ({
        ...curr,
        data: {
          ...curr.data,
          resources: (curr.data.resources ?? []).map((r: StudyResource) => {
            if (r.id !== resId) return r;
            const maxVal = r.total > 0 ? r.total : Number.MAX_SAFE_INTEGER;
            const nextVal = Math.max(0, Math.min(maxVal, (r.current || 0) + delta));
            return { ...r, current: nextVal };
          }),
        },
      }));
    };

    const handleUpdateResourceCount = (
      resId: string,
      field: 'current' | 'total',
      val: number
    ) => {
      updateSelectedSubject((curr) => ({
        ...curr,
        data: {
          ...curr.data,
          resources: (curr.data.resources ?? []).map((r: StudyResource) => {
            if (r.id !== resId) return r;
            const clean = Math.max(0, Math.round(val || 0));
            return { ...r, [field]: clean };
          }),
        },
      }));
    };

    const handleRemoveResource = (resId: string) => {
      updateSelectedSubject((curr) => ({
        ...curr,
        data: {
          ...curr.data,
          resources: (curr.data.resources ?? []).filter((r) => r.id !== resId),
        },
      }));
    };

    const handleAddTag = (raw: string) => {
      const clean = normalizeTagName(raw);
      if (!clean) return;
      updateSelectedSubject((curr) => {
        if (curr.tags.includes(clean)) return curr;
        return { ...curr, tags: [...curr.tags, clean].slice(0, 8) };
      });
      setTagDraft('');
    };

    return (
      <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 py-6 space-y-8 min-w-0">
        {/* Top Navigation & Actions */}
        <header className="pb-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onSelectSubjectId(null)}
            className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
            <span>Study</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                onStartSubjectTimer(
                  selectedSubject.id,
                  selectedSubject.title || 'Subject'
                )
              }
              className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer"
            >
              Start focus timer
            </button>
            <button
              type="button"
              disabled={subjectQueueCount === 0}
              onClick={() => onStartReview({ subjectId: selectedSubject.id })}
              className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer tabular-nums"
            >
              Review subject ({subjectQueueCount})
            </button>
            <button
              type="button"
              onClick={() => {
                onArchiveItem(selectedSubject.id);
                onSelectSubjectId(null);
              }}
              className="px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Archive
            </button>
            {confirmDeleteSubject ? (
              <button
                type="button"
                onClick={() => {
                  onDeleteForeverItem(selectedSubject.id);
                  onSelectSubjectId(null);
                }}
                className="px-2.5 py-1.5 rounded-[6px] text-[12px] font-medium text-[var(--accent)] border border-[var(--border-strong)] cursor-pointer"
              >
                Confirm delete
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteSubject(true)}
                className="px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Delete
              </button>
            )}
          </div>
        </header>

        {/* Subject Title, Goal, Target Date, Tags */}
        <section className="space-y-4">
          <input
            type="text"
            value={selectedSubject.title}
            onChange={(e) =>
              updateSelectedSubject((curr) => ({
                ...curr,
                title: e.target.value,
              }))
            }
            aria-label="Subject title"
            placeholder="Subject title"
            className="w-full bg-transparent text-[22px] font-medium tracking-tight text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />

          <input
            type="text"
            value={subjData.goal}
            onChange={(e) =>
              updateSelectedSubject((curr) => ({
                ...curr,
                data: { ...curr.data, goal: e.target.value },
              }))
            }
            aria-label="Subject goal"
            placeholder="Goal in one sentence"
            className="w-full rounded-[6px] px-3 py-2 text-[14px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
          />

          <div className="flex flex-wrap items-center gap-4 text-[13px]">
            <label className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
              <span>Target date</span>
              <input
                type="date"
                value={subjData.targetDate ?? ''}
                onChange={(e) =>
                  updateSelectedSubject((curr) => ({
                    ...curr,
                    data: { ...curr.data, targetDate: e.target.value },
                  }))
                }
                className="rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              />
              {subjData.targetDate && (
                <button
                  type="button"
                  onClick={() =>
                    updateSelectedSubject((curr) => ({
                      ...curr,
                      data: { ...curr.data, targetDate: '' },
                    }))
                  }
                  aria-label="Clear target date"
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                </button>
              )}
            </label>

            {/* Plain-text #tags */}
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {selectedSubject.tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)]"
                >
                  <span>#{tag}</span>
                  <button
                    type="button"
                    onClick={() =>
                      updateSelectedSubject((curr) => ({
                        ...curr,
                        tags: curr.tags.filter((t) => t !== tag),
                      }))
                    }
                    aria-label={`Remove tag ${tag}`}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3 h-3" strokeWidth={1.5} />
                  </button>
                </span>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleAddTag(tagDraft);
                }}
                className="inline-flex items-center"
              >
                <input
                  type="text"
                  list="study-subject-tags"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onBlur={() => {
                    if (tagDraft.trim()) handleAddTag(tagDraft);
                  }}
                  placeholder="+ #tag"
                  aria-label="Add tag"
                  className="w-24 bg-transparent text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
                <datalist id="study-subject-tags">
                  {allWorkspaceTags
                    .filter((t) => !selectedSubject.tags.includes(t))
                    .map((t) => (
                      <option key={t} value={t} />
                    ))}
                </datalist>
              </form>
            </div>
          </div>
        </section>

        {/* Section 1: Resources */}
        <section className="pt-6 border-t border-[var(--border-hairline)] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
              Resources
            </h2>
            <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
              {resources.length}
            </span>
          </div>

          <form
            onSubmit={handleAddResource}
            className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 space-y-2.5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                value={resTitle}
                onChange={(e) => setResTitle(e.target.value)}
                placeholder="Resource title"
                aria-label="Resource title"
                className="sm:col-span-2 rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <input
                type="text"
                value={resKind}
                onChange={(e) => setResKind(e.target.value)}
                placeholder="Kind (course, book, video)"
                aria-label="Resource kind"
                className="rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
              <input
                type="url"
                value={resLink}
                onChange={(e) => setResLink(e.target.value)}
                placeholder="Optional link (https://...)"
                aria-label="Resource URL"
                className="rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <input
                type="text"
                value={resProgressText}
                onChange={(e) => {
                  const val = e.target.value;
                  setResProgressText(val);
                  const parsed = parseResourceProgressText(val);
                  if (parsed) {
                    setResCurrent(String(parsed.current));
                    setResTotal(String(parsed.total));
                  }
                }}
                placeholder='Progress (e.g. "lesson 3 of 12")'
                aria-label="Resource progress text"
                className="rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <div className="flex items-center gap-1.5 text-[12px]">
                <input
                  type="number"
                  min={0}
                  value={resCurrent}
                  onChange={(e) => {
                    setResCurrent(e.target.value);
                    setResProgressText('');
                  }}
                  aria-label="Current count"
                  className="w-16 rounded-[6px] px-2 py-1.5 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] tabular-nums"
                />
                <span className="text-[var(--text-muted)]">of</span>
                <input
                  type="number"
                  min={0}
                  value={resTotal}
                  onChange={(e) => {
                    setResTotal(e.target.value);
                    setResProgressText('');
                  }}
                  aria-label="Total count"
                  className="w-16 rounded-[6px] px-2 py-1.5 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] tabular-nums"
                />
                <button
                  type="submit"
                  disabled={!resTitle.trim()}
                  className="ml-auto px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] disabled:opacity-40 cursor-pointer shrink-0"
                >
                  Add
                </button>
              </div>
            </div>
          </form>

          {resources.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)]">
              No resources yet. Add a course, book, or video above.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
              {resources.map((res) => {
                const status = getDerivedResourceStatus(res);
                const statusLabel = formatResourceStatusLabel(status);
                const pct =
                  res.total > 0
                    ? Math.min(100, Math.max(0, Math.round((res.current / res.total) * 100)))
                    : 0;
                const safeHref = res.link ? sanitizeHttpUrl(res.link) : null;

                return (
                  <div key={res.id} className="py-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex items-center gap-2 flex-wrap">
                        {res.kind && (
                          <span className="text-[12px] text-[var(--text-muted)]">
                            {res.kind}
                          </span>
                        )}
                        {safeHref ? (
                          <a
                            href={safeHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[14px] font-medium text-[var(--text-primary)] hover:underline inline-flex items-center gap-1 break-words"
                          >
                            <span>{res.title}</span>
                            <ExternalLink
                              className="w-3 h-3 text-[var(--text-muted)] shrink-0"
                              strokeWidth={1.5}
                            />
                          </a>
                        ) : (
                          <span className="text-[14px] font-medium text-[var(--text-primary)] break-words">
                            {res.title}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3 shrink-0 text-[12px]">
                        <span className="text-[var(--text-secondary)]">
                          {statusLabel}
                        </span>
                        <div className="inline-flex items-center gap-1 tabular-nums">
                          <button
                            type="button"
                            onClick={() => handleStepResource(res.id, -1)}
                            aria-label="Decrease progress"
                            className="w-6 h-6 rounded-[4px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-primary)] inline-flex items-center justify-center cursor-pointer"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            min={0}
                            value={res.current}
                            onChange={(e) =>
                              handleUpdateResourceCount(
                                res.id,
                                'current',
                                Number(e.target.value)
                              )
                            }
                            aria-label={`Progress current for ${res.title}`}
                            className="w-11 text-center rounded-[4px] px-1 py-0.5 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                          <span className="text-[var(--text-muted)]">of</span>
                          <input
                            type="number"
                            min={0}
                            value={res.total}
                            onChange={(e) =>
                              handleUpdateResourceCount(
                                res.id,
                                'total',
                                Number(e.target.value)
                              )
                            }
                            aria-label={`Progress total for ${res.title}`}
                            className="w-11 text-center rounded-[4px] px-1 py-0.5 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                          <button
                            type="button"
                            onClick={() => handleStepResource(res.id, 1)}
                            aria-label="Increase progress"
                            className="w-6 h-6 rounded-[4px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-primary)] inline-flex items-center justify-center cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                        <span className="text-[var(--text-secondary)] tabular-nums min-w-[44px] text-right">
                          {formatResourceProgress(res)}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveResource(res.id)}
                          aria-label={`Remove ${res.title}`}
                          className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                    </div>

                    {/* 2px neutral progress line */}
                    <div
                      role="progressbar"
                      aria-valuenow={pct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      className="w-full h-[2px] bg-[var(--bg-subtle)] overflow-hidden"
                    >
                      <div
                        className="h-full bg-[var(--text-primary)] transition-[width] duration-150"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Section 2: Notes */}
        <section className="pt-6 border-t border-[var(--border-hairline)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
              Notes
            </h2>
            <button
              type="button"
              onClick={() => onCreateExplainNote(selectedSubject)}
              className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>New explain-it-simply note</span>
            </button>
          </div>

          {subjectNotes.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)]">
              No linked notes yet. Create an explain-it-simply note or link an
              existing note below.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
              {subjectNotes.map((note) => (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => onOpenLinkedItem(note)}
                  className="w-full py-2.5 text-left flex items-center justify-between gap-3 hover:bg-[var(--bg-subtle)]/50 px-1 cursor-pointer"
                >
                  <span className="text-[14px] text-[var(--text-primary)] truncate">
                    {note.title || 'Untitled note'}
                  </span>
                  <span className="text-[12px] text-[var(--text-muted)] shrink-0">
                    Open note
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Section 3: Decks */}
        <section className="pt-6 border-t border-[var(--border-hairline)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
              Decks
            </h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const title = newSubjectDeckTitle.trim();
                if (!title) return;
                const deck = createBlankDeckItem(title, selectedSubject.id);
                onUpsertItem(deck);
                setNewSubjectDeckTitle('');
                setExpandedDeckId(deck.id);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={newSubjectDeckTitle}
                onChange={(e) => setNewSubjectDeckTitle(e.target.value)}
                placeholder="New deck name"
                aria-label="New deck name"
                className="w-40 rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <button
                type="submit"
                disabled={!newSubjectDeckTitle.trim()}
                className="px-3 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
              >
                Add deck
              </button>
            </form>
          </div>

          {subjectDecks.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)]">
              No flashcard decks yet.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
              {subjectDecks.map((deck) => renderDeckRow(deck))}
            </div>
          )}
        </section>

        {/* Section 4: Study log */}
        <section className="pt-6 border-t border-[var(--border-hairline)] space-y-3">
          <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
            Study log
          </h2>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const mins = Math.max(1, Number(subjLogMinutes) || 0);
              if (!mins) return;
              onRecordManualSession({
                subjectId: selectedSubject.id,
                subjectTitle: selectedSubject.title || 'Subject',
                minutes: mins,
                dateIso: subjLogDate || todayIso,
                note: subjLogNote,
              });
              setSubjLogNote('');
              onNotify?.('Session logged', `Logged ${mins} minutes.`);
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              type="number"
              min={1}
              max={600}
              value={subjLogMinutes}
              onChange={(e) => setSubjLogMinutes(e.target.value)}
              aria-label="Session minutes"
              className="w-20 rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] tabular-nums"
            />
            <span className="text-[12px] text-[var(--text-secondary)]">min</span>
            <input
              type="date"
              value={subjLogDate}
              onChange={(e) => setSubjLogDate(e.target.value)}
              aria-label="Session date"
              className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
            />
            <input
              type="text"
              value={subjLogNote}
              onChange={(e) => setSubjLogNote(e.target.value)}
              placeholder="Optional note"
              aria-label="Session note"
              className="flex-1 min-w-[140px] rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
            >
              Log session
            </button>
          </form>

          {subjectLogs.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)]">
              No sessions recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
              {subjectLogs.map((entry) => (
                <div
                  key={entry.id}
                  className="py-2 flex flex-wrap items-center justify-between gap-2 text-[13px]"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="tabular-nums text-[var(--text-primary)]">
                      {formatShortDate(entry.dateIso)}
                    </span>
                    <span className="text-[var(--text-muted)]">·</span>
                    <span className="text-[var(--text-secondary)] tabular-nums">
                      {entry.minutes} min
                    </span>
                    {entry.note && (
                      <>
                        <span className="text-[var(--text-muted)]">·</span>
                        <span className="text-[var(--text-secondary)] truncate">
                          {entry.note}
                        </span>
                      </>
                    )}
                  </div>
                  <span className="text-[12px] text-[var(--text-muted)] capitalize">
                    {entry.source}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Section 5: Shared Links & Linked from */}
        <section className="pt-6 border-t border-[var(--border-hairline)] space-y-4">
          <div className="space-y-2">
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Link to item
            </label>
            <input
              type="text"
              value={linkQuery}
              onChange={(e) => setLinkQuery(e.target.value)}
              placeholder="Search notes, cards, skills, or moodboards"
              aria-label="Link to item"
              className="w-full rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
            />
            {linkQuery.trim().length > 0 && (
              <div className="max-h-40 overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] divide-y divide-[var(--border-hairline)]">
                {linkPickerMatches.length === 0 ? (
                  <p className="px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                    No matching items.
                  </p>
                ) : (
                  linkPickerMatches.map((candidate) => (
                    <button
                      key={candidate.id}
                      type="button"
                      onClick={() => {
                        updateSelectedSubject((curr) => ({
                          ...curr,
                          links: Array.from(
                            new Set([...curr.links, candidate.id])
                          ),
                        }));
                        setLinkQuery('');
                      }}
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[13px]">
            <div className="space-y-1.5">
              <div className="text-[12px] text-[var(--text-secondary)]">
                Links ({outgoingLinks.length})
              </div>
              {outgoingLinks.length === 0 ? (
                <p className="text-[12px] text-[var(--text-muted)]">
                  No outgoing links.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {outgoingLinks.map((linked) => (
                    <div
                      key={linked.id}
                      className="py-1.5 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenLinkedItem(linked)}
                        className="text-left text-[var(--text-primary)] hover:underline truncate cursor-pointer"
                      >
                        {linked.title}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateSelectedSubject((curr) => ({
                            ...curr,
                            links: curr.links.filter((id) => id !== linked.id),
                          }))
                        }
                        className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
                      >
                        Unlink
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="text-[12px] text-[var(--text-secondary)]">
                Linked from ({incomingBacklinks.length})
              </div>
              {incomingBacklinks.length === 0 ? (
                <p className="text-[12px] text-[var(--text-muted)]">
                  Nothing links here yet.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {incomingBacklinks.map((source) => (
                    <div
                      key={source.id}
                      className="py-1.5 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenLinkedItem(source)}
                        className="text-left text-[var(--text-primary)] hover:underline truncate cursor-pointer"
                      >
                        {source.title}
                      </button>
                      <span className="text-[11px] text-[var(--text-muted)] capitalize shrink-0">
                        {source.type}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    );
  }

  // --- SUBROUTE 3: STUDY HOME (#/study) ---
  const dayRowLabels =
    weekStartsOn === 'sunday'
      ? ['S', 'M', 'T', 'W', 'T', 'F', 'S']
      : ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

  const handleCreateSubject = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newSubjTitle.trim();
    if (!title) return;
    const parsedTags = Array.from(
      new Set(
        newSubjTags
          .split(/[\s,]+/)
          .map((t) => normalizeTagName(t))
          .filter(Boolean)
      )
    ).slice(0, 8);
    const created = createBlankSubjectItem(
      title,
      newSubjGoal,
      newSubjDate,
      parsedTags
    );
    onUpsertItem(created);
    setNewSubjTitle('');
    setNewSubjGoal('');
    setNewSubjDate('');
    setNewSubjTags('');
    setNewSubjectOpen(false);
    onSelectSubjectId(created.id);
  };

  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-8 min-w-0">
      {/* Header & Primary Review CTA */}
      <header className="pb-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <h1 className="text-[18px] font-medium tracking-tight text-[var(--text-primary)]">
            Study
          </h1>
          <div className="flex flex-wrap items-center gap-3 text-[12px] text-[var(--text-secondary)]">
            <span className="tabular-nums">{goalSummary.label}</span>
            <button
              type="button"
              onClick={onOpenStudySettings}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
            >
              Goal settings
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setNewSubjectOpen((p) => !p);
              window.setTimeout(() => newSubjInputRef.current?.focus(), 20);
            }}
            className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[13px] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" strokeWidth={1.5} />
            <span>New subject</span>
          </button>

          <button
            type="button"
            onClick={() => onStartReview()}
            className="px-3.5 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer tabular-nums"
          >
            Start review ({globalReviewQueue.length})
          </button>
        </div>
      </header>

      {newSubjectOpen && (
        <form
          onSubmit={handleCreateSubject}
          className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[var(--text-primary)]">
              New subject
            </span>
            <button
              type="button"
              onClick={() => setNewSubjectOpen(false)}
              className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              ref={newSubjInputRef}
              type="text"
              value={newSubjTitle}
              onChange={(e) => setNewSubjTitle(e.target.value)}
              placeholder="Subject title"
              aria-label="New subject title"
              className="rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <input
              type="text"
              value={newSubjGoal}
              onChange={(e) => setNewSubjGoal(e.target.value)}
              placeholder="Goal in one sentence"
              aria-label="New subject goal"
              className="rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <input
              type="date"
              value={newSubjDate}
              onChange={(e) => setNewSubjDate(e.target.value)}
              aria-label="Optional target date"
              className="rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
            />
            <input
              type="text"
              value={newSubjTags}
              onChange={(e) => setNewSubjTags(e.target.value)}
              placeholder="Tags (optional, e.g. #optics #film)"
              aria-label="New subject tags"
              className="rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={!newSubjTitle.trim()}
              className="px-3.5 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] disabled:opacity-40 cursor-pointer"
            >
              Create subject
            </button>
          </div>
        </form>
      )}

      {/* Plain Metrics Row */}
      <section aria-label="Study summary">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-5">
          <div className="space-y-1 min-w-0">
            <div className="text-[28px] font-medium leading-tight tabular-nums text-[var(--text-primary)]">
              {streakDays !== null
                ? `${streakDays} ${streakDays === 1 ? 'day' : 'days'}`
                : '—'}
            </div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Study streak
            </div>
          </div>

          <div className="space-y-1 min-w-0">
            <div className="text-[28px] font-medium leading-tight tabular-nums text-[var(--text-primary)]">
              {goalSummary.current}
              <span className="text-[var(--text-muted)] mx-1 font-normal">/</span>
              {goalSummary.target}
            </div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Today ({goalSummary.unit})
            </div>
          </div>

          <div className="space-y-1 min-w-0">
            <div className="text-[28px] font-medium leading-tight tabular-nums text-[var(--text-primary)]">
              {activeSubjects.length}
            </div>
            <div className="text-[12px] text-[var(--text-muted)]">Subjects</div>
          </div>

          <div className="space-y-1 min-w-0">
            <div className="text-[28px] font-medium leading-tight tabular-nums text-[var(--text-primary)]">
              {globalReviewQueue.length}
            </div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Flashcards due
            </div>
          </div>
        </div>
      </section>

      {/* Subjects List */}
      <section className="pt-6 border-t border-[var(--border-hairline)] space-y-3">
        <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
          Subjects
        </h2>

        {activeSubjects.length === 0 ? (
          <p className="text-[13px] text-[var(--text-muted)]">
            No subjects yet. Create a subject to organize resources, notes,
            decks, and study logs.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
            {activeSubjects.map((subj) => {
              const subjDecks = activeDecks.filter(
                (d) => d.data?.subjectId === subj.id
              );
              let dueSum = 0;
              let newSum = 0;
              for (const d of subjDecks) {
                const c = computeDeckCounts(d, todayIso);
                dueSum += c.dueCount;
                newSum += c.newCount;
              }
              const resCount = (subj.data?.resources ?? []).length;

              return (
                <button
                  key={subj.id}
                  type="button"
                  onClick={() => onSelectSubjectId(subj.id)}
                  className="w-full py-3.5 px-1 text-left flex flex-wrap items-start justify-between gap-3 hover:bg-[var(--bg-subtle)]/50 transition-colors cursor-pointer"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-[14px] font-medium text-[var(--text-primary)] truncate">
                      {subj.title}
                    </div>
                    {subj.data?.goal && (
                      <div className="text-[13px] text-[var(--text-secondary)] line-clamp-1">
                        {subj.data.goal}
                      </div>
                    )}
                    {subj.tags.length > 0 && (
                      <div className="text-[12px] text-[var(--text-muted)]">
                        {subj.tags.map((t) => `#${t}`).join(' ')}
                      </div>
                    )}
                  </div>

                  <div className="text-right shrink-0 space-y-0.5 text-[12px] text-[var(--text-secondary)] tabular-nums">
                    {subjDecks.length > 0 && (
                      <div>
                        {dueSum} due, {newSum} new
                      </div>
                    )}
                    <div className="text-[var(--text-muted)]">
                      {resCount} {resCount === 1 ? 'resource' : 'resources'}
                      {subj.data?.targetDate
                        ? ` · Due ${formatShortDate(subj.data.targetDate)}`
                        : ''}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Standalone Decks (if any or create deck without subject) */}
      <section className="pt-6 border-t border-[var(--border-hairline)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
            Standalone decks
          </h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const title = newStandaloneDeckTitle.trim();
              if (!title) return;
              const deck = createBlankDeckItem(title, '');
              onUpsertItem(deck);
              setNewStandaloneDeckTitle('');
              setExpandedDeckId(deck.id);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={newStandaloneDeckTitle}
              onChange={(e) => setNewStandaloneDeckTitle(e.target.value)}
              placeholder="New deck name"
              aria-label="New standalone deck name"
              className="w-40 rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <button
              type="submit"
              disabled={!newStandaloneDeckTitle.trim()}
              className="px-3 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
            >
              Add deck
            </button>
          </form>
        </div>

        {standaloneDecks.length === 0 ? (
          <p className="text-[13px] text-[var(--text-muted)]">
            No standalone decks.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
            {standaloneDecks.map((deck) => renderDeckRow(deck))}
          </div>
        )}
      </section>

      {/* Study Heatmap (12 weeks, neutral levels matching Overview) */}
      <section className="pt-6 border-t border-[var(--border-hairline)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
              Study activity
            </h2>
            <p className="text-[12px] text-[var(--text-secondary)]">
              {selectedCell
                ? `${formatFullDate(selectedCell.dateIso)} · ${selectedCell.count} ${
                    selectedCell.count === 1 ? 'entry' : 'entries'
                  }`
                : 'Last 12 weeks across sessions and flashcard reviews'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setGridAsTable((p) => !p)}
            className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
          >
            {gridAsTable ? 'View as chart' : 'View as table'}
          </button>
        </div>

        {gridAsTable ? (
          <div className="w-full">
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                  <th className="py-2 pr-2 font-normal">Week</th>
                  {dayRowLabels.map((lbl, idx) => (
                    <th key={idx} className="py-2 text-center font-normal">
                      {lbl}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {activityWeeks.map((week, wIdx) => {
                  const responsiveRowClass =
                    wIdx < 4
                      ? 'hidden min-[1024px]:table-row'
                      : wIdx < 8
                      ? 'hidden min-[700px]:table-row'
                      : '';
                  return (
                    <tr key={week.weekStartIso} className={responsiveRowClass}>
                      <td className="py-1.5 pr-2 text-[var(--text-secondary)] tabular-nums whitespace-nowrap">
                        {week.label}
                      </td>
                      {week.days.map((day) => (
                        <td
                          key={day.dateIso}
                          title={`${formatFullDate(day.dateIso)}: ${day.count}`}
                          className={`py-1.5 text-center tabular-nums ${
                            day.isToday
                              ? 'font-medium text-[var(--accent)]'
                              : day.count > 0
                              ? 'text-[var(--text-primary)]'
                              : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {day.isFuture ? '' : day.count}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex items-start gap-2 w-full">
            <div className="grid grid-rows-7 gap-1.5 shrink-0 pt-0.5">
              {dayRowLabels.map((lbl, idx) => (
                <span
                  key={idx}
                  className="h-4 sm:h-5 flex items-center text-[10px] text-[var(--text-muted)] leading-none"
                >
                  {idx % 2 === 0 ? lbl : ''}
                </span>
              ))}
            </div>

            <div className="flex-1 min-w-0 grid grid-cols-4 min-[700px]:grid-cols-8 min-[1024px]:grid-cols-12 gap-1.5">
              {activityWeeks.map((week, wIdx) => {
                const responsiveColClass =
                  wIdx < 4
                    ? 'hidden min-[1024px]:grid'
                    : wIdx < 8
                    ? 'hidden min-[700px]:grid'
                    : 'grid';
                return (
                  <div
                    key={week.weekStartIso}
                    className={`${responsiveColClass} grid-rows-7 gap-1.5 min-w-0`}
                  >
                    {week.days.map((day) => (
                      <button
                        key={day.dateIso}
                        type="button"
                        disabled={day.isFuture}
                        onMouseEnter={() => setSelectedCell(day)}
                        onClick={() => setSelectedCell(day)}
                        aria-label={`${formatFullDate(day.dateIso)}: ${day.count}`}
                        title={`${formatFullDate(day.dateIso)}: ${day.count}`}
                        className={`h-4 sm:h-5 w-full rounded-[2px] border transition-colors ${
                          day.isToday
                            ? 'border-[var(--accent)]'
                            : 'border-[var(--border-hairline)]'
                        } ${day.isFuture ? 'opacity-25 cursor-default' : 'cursor-pointer'}`}
                        style={{
                          backgroundColor: day.isFuture
                            ? 'transparent'
                            : LEVEL_STYLES[day.level],
                        }}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Study Log & Manual Logger */}
      <section className="pt-6 border-t border-[var(--border-hairline)] space-y-3">
        <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
          Recent study log
        </h2>

        {activeSubjects.length > 0 && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const target = activeSubjects.find(
                (s) => s.id === homeLogSubjectId
              );
              const mins = Math.max(1, Number(homeLogMinutes) || 0);
              if (!target || !mins) return;
              onRecordManualSession({
                subjectId: target.id,
                subjectTitle: target.title || 'Subject',
                minutes: mins,
                dateIso: homeLogDate || todayIso,
                note: homeLogNote,
              });
              setHomeLogNote('');
              onNotify?.(
                'Session logged',
                `Logged ${mins} minutes for "${target.title}".`
              );
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <select
              value={homeLogSubjectId}
              onChange={(e) => setHomeLogSubjectId(e.target.value)}
              aria-label="Study session subject"
              className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] max-w-full"
            >
              {activeSubjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              max={600}
              value={homeLogMinutes}
              onChange={(e) => setHomeLogMinutes(e.target.value)}
              aria-label="Study minutes"
              className="w-20 rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] tabular-nums"
            />
            <span className="text-[12px] text-[var(--text-secondary)]">min</span>
            <input
              type="date"
              value={homeLogDate}
              onChange={(e) => setHomeLogDate(e.target.value)}
              aria-label="Study date"
              className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
            />
            <input
              type="text"
              value={homeLogNote}
              onChange={(e) => setHomeLogNote(e.target.value)}
              placeholder="Optional note"
              aria-label="Study log note"
              className="flex-1 min-w-[140px] rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
            >
              Log session
            </button>
          </form>
        )}

        {studyLogs.length === 0 ? (
          <p className="text-[13px] text-[var(--text-muted)]">
            No study sessions recorded yet.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
            {studyLogs.slice(0, 15).map((entry) => (
              <div
                key={entry.id}
                className="py-2 flex flex-wrap items-center justify-between gap-2 text-[13px]"
              >
                <div className="min-w-0 flex flex-wrap items-center gap-2">
                  <span className="tabular-nums text-[var(--text-primary)]">
                    {formatShortDate(entry.dateIso)}
                  </span>
                  <span className="text-[var(--text-muted)]">·</span>
                  <button
                    type="button"
                    onClick={() => onSelectSubjectId(entry.subjectId)}
                    className="font-medium text-[var(--text-primary)] hover:underline truncate cursor-pointer"
                  >
                    {entry.subjectTitle}
                  </button>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span className="text-[var(--text-secondary)] tabular-nums">
                    {entry.minutes} min
                  </span>
                  {entry.note && (
                    <>
                      <span className="text-[var(--text-muted)]">·</span>
                      <span className="text-[var(--text-secondary)] truncate">
                        {entry.note}
                      </span>
                    </>
                  )}
                </div>
                <span className="text-[12px] text-[var(--text-muted)] capitalize">
                  {entry.source}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
