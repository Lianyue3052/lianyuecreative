import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  JournalEncryptionMetadata,
  JournalPinHash,
} from '../types/theme.ts';
import type {
  JournalDreamType,
  JournalEmotion,
  JournalEntryData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  isUnsupportedMediaFile,
  loadImage,
  saveImage,
} from '../utils/imageStore.ts';
import {
  unlockJournalWithPassphrase,
  unlockJournalWithRecoveryCode,
} from '../utils/journalCrypto.ts';
import {
  type BrowserSpeechRecognitionLike,
  countEntriesInMonth,
  createBlankDailyEntry,
  createBlankDreamEntry,
  filterJournalEntries,
  findDailyEntryForDate,
  getCurrentLocalTimeHHMM,
  getJournalEntryDisplayTitle,
  getJournalKindLabel,
  getSpeechRecognitionConstructor,
  groupJournalEntriesByMonth,
  isJournalEntryMeaningfulForSave,
  JOURNAL_DREAM_TYPES,
  normalizeJournalEntryData,
  verifyJournalPasscode,
} from '../utils/journalHelpers.ts';
import type { JournalMigrationProgress } from '../utils/journalMigration.ts';
import { getTodayIso, normalizeTagName } from '../utils/taskHelpers.ts';
import { getIncomingBacklinks, getOutgoingLinks } from '../utils/workspaceData.ts';

export interface JournalDraftRequest {
  seq: number;
  kind: 'dream' | 'daily';
  initialText?: string;
  targetDate?: string;
}

interface JournalViewProps {
  uid: string;
  entries: WorkspaceItem<JournalEntryData>[];
  allLinkableItems: WorkspaceItem[];
  allWorkspaceTags: string[];
  unsyncedItemIds?: Set<string>;
  selectedEntryId: string | null;
  draftRequest: JournalDraftRequest | null;
  hasPin: boolean;
  encryptionEnabled?: boolean;
  encryptionMeta?: JournalEncryptionMetadata | null;
  encryptionKey?: CryptoKey | null;
  migrationProgress?: JournalMigrationProgress | null;
  isLocked: boolean;
  pinHash: JournalPinHash | null;
  dictationEnabled: boolean;
  dailyPrompts: [string, string, string];
  countInOverview: boolean;
  onSelectEntry: (id: string | null) => void;
  onSaveEntry: (
    entry: WorkspaceItem<JournalEntryData>,
    options?: { skipUndo?: boolean }
  ) => void;
  onRecordOverview?: (itemId: string, dateIso: string) => void;
  onDuplicateEntry: (
    entry: WorkspaceItem<JournalEntryData>
  ) => WorkspaceItem | null;
  onArchiveEntry: (id: string) => void;
  onDeleteForeverEntry: (id: string) => void;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
  onUnlockSuccess: () => void;
  onUnlockWithKey?: (dek: CryptoKey) => void;
  onLockNow: () => void;
  registerFlushPending?: (fn: () => void) => () => void;
}

const AUTOSAVE_DEBOUNCE_MS = 1500;

function JournalSketchThumb({
  fileRef,
  uid,
  encryptionKey,
  onOpen,
  onRemove,
}: {
  fileRef: string;
  uid: string;
  encryptionKey?: CryptoKey | null;
  onOpen: (dataUrl: string, name: string) => void;
  onRemove: () => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [name, setName] = useState<string>('Sketch');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    if (fileRef.startsWith('https://')) {
      setSrc(fileRef);
      setLoading(false);
      return;
    }
    setLoading(true);
    void loadImage(fileRef, uid, encryptionKey)
      .then((rec) => {
        if (!active) return;
        if (rec?.dataUrl) {
          setSrc(rec.dataUrl);
          setName(rec.name || 'Sketch');
        } else {
          setSrc(null);
        }
      })
      .catch(() => {
        if (active) setSrc(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [encryptionKey, fileRef, uid]);

  return (
    <div className="border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)] overflow-hidden flex flex-col">
      <button
        type="button"
        disabled={!src}
        onClick={() => src && onOpen(src, name)}
        className="aspect-[4/3] w-full bg-[var(--bg-subtle)] flex items-center justify-center overflow-hidden cursor-pointer disabled:cursor-default"
      >
        {loading ? (
          <span className="text-[11px] text-[var(--text-muted)]">Loading</span>
        ) : src ? (
          <img
            src={src}
            alt={name}
            className="w-full h-full object-cover"
          />
        ) : (
          <span className="text-[11px] text-[var(--text-muted)]">
            Unavailable
          </span>
        )}
      </button>
      <div className="px-2 py-1.5 flex items-center justify-between gap-2 text-[11px] border-t border-[var(--border-hairline)]">
        <span className="truncate text-[var(--text-secondary)]">{name}</span>
        <button
          type="button"
          onClick={onRemove}
          className="text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
        >
          Remove
        </button>
      </div>
    </div>
  );
}

export function JournalView({
  uid,
  entries,
  allLinkableItems,
  allWorkspaceTags,
  unsyncedItemIds,
  selectedEntryId,
  draftRequest,
  hasPin,
  encryptionEnabled = false,
  encryptionMeta = null,
  encryptionKey = null,
  migrationProgress = null,
  isLocked,
  pinHash,
  dictationEnabled,
  dailyPrompts,
  countInOverview,
  onSelectEntry,
  onSaveEntry,
  onRecordOverview,
  onDuplicateEntry,
  onArchiveEntry,
  onDeleteForeverEntry,
  onOpenLinkedItem,
  onUnlockSuccess,
  onUnlockWithKey,
  onLockNow,
  registerFlushPending,
}: JournalViewProps) {
  // Lock screen state (when encrypted or hasPin && isLocked)
  const [passcodeInput, setPasscodeInput] = useState('');
  const [useRecoveryMode, setUseRecoveryMode] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [verifyingPin, setVerifyingPin] = useState(false);
  const hasLockControl = encryptionEnabled || hasPin;

  // List filters
  const [kindFilter, setKindFilter] = useState<'all' | 'dream' | 'daily'>('all');
  const [listQuery, setListQuery] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [hasSketchOnly, setHasSketchOnly] = useState(false);

  // Active editor draft state
  const [draft, setDraft] = useState<WorkspaceItem<JournalEntryData> | null>(
    null
  );
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>(
    'idle'
  );
  const [mobileEditorOpen, setMobileEditorOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Sub-field inputs inside Details & Links
  const [personInput, setPersonInput] = useState('');
  const [placeInput, setPlaceInput] = useState('');
  const [emotionInput, setEmotionInput] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [linkQuery, setLinkQuery] = useState('');
  const [sketchError, setSketchError] = useState<string | null>(null);
  const [uploadingSketch, setUploadingSketch] = useState(false);
  const [lightbox, setLightbox] = useState<{
    dataUrl: string;
    name: string;
  } | null>(null);

  // Dictation state (browser SpeechRecognition only)
  const speechCtor = useMemo(() => getSpeechRecognitionConstructor(), []);
  const recognitionRef = useRef<BrowserSpeechRecognitionLike | null>(null);
  const [isDictating, setIsDictating] = useState(false);
  const [dictationError, setDictationError] = useState<string | null>(null);
  const activePromptIdxRef = useRef<number | null>(null);

  // Refs for debounced save and focus
  const draftRef = useRef<WorkspaceItem<JournalEntryData> | null>(null);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const firstPromptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastDraftRequestSeqRef = useRef<number>(0);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const stopDictation = useCallback(() => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.stop();
      } catch {
        // Ignore browser stop errors
      }
    }
    setIsDictating(false);
  }, []);

  const commitEntryNow = useCallback(
    (
      itemToCommit: WorkspaceItem<JournalEntryData>,
      options?: { skipUndo?: boolean }
    ) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (!isJournalEntryMeaningfulForSave(itemToCommit)) {
        dirtyRef.current = false;
        setSaveState('idle');
        return false;
      }
      const nextItem: WorkspaceItem<JournalEntryData> = {
        ...itemToCommit,
        updatedAt: Date.now(),
      };
      dirtyRef.current = false;
      draftRef.current = nextItem;
      onSaveEntry(nextItem, options);
      if (countInOverview) {
        onRecordOverview?.(nextItem.id, nextItem.data.date);
      }
      onSelectEntry(nextItem.id);
      setSaveState('saved');
      return true;
    },
    [countInOverview, onRecordOverview, onSaveEntry, onSelectEntry]
  );

  const flushPendingDraft = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const current = draftRef.current;
    if (current && dirtyRef.current) {
      commitEntryNow(current);
    }
  }, [commitEntryNow]);

  useEffect(() => {
    if (!registerFlushPending) return;
    return registerFlushPending(flushPendingDraft);
  }, [flushPendingDraft, registerFlushPending]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingDraft();
      }
    };
    const handlePageHide = () => {
      flushPendingDraft();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [flushPendingDraft]);

  useEffect(() => {
    return () => {
      stopDictation();
      flushPendingDraft();
    };
  }, [flushPendingDraft, stopDictation]);

  // Stop dictation and clear transient sensitive UI and filters immediately upon lock
  useEffect(() => {
    if (isLocked) {
      stopDictation();
      flushPendingDraft();
      setDraft(null);
      draftRef.current = null;
      dirtyRef.current = false;
      setMobileEditorOpen(false);
      setDetailsOpen(false);
      setLightbox(null);
      setConfirmDelete(false);
      setUnlockError(null);
      setPasscodeInput('');
      setUseRecoveryMode(false);
      setListQuery('');
      setTagFilter('');
      setHasSketchOnly(false);
      setKindFilter('all');
      setPersonInput('');
      setPlaceInput('');
      setEmotionInput('');
      setTagInput('');
      setLinkQuery('');
    }
  }, [flushPendingDraft, isLocked, stopDictation]);

  const scheduleAutosave = useCallback(
    (nextDraft: WorkspaceItem<JournalEntryData>, immediate = false) => {
      draftRef.current = nextDraft;
      dirtyRef.current = true;
      setConfirmDelete(false);

      const isMeaningful = isJournalEntryMeaningfulForSave(nextDraft);
      const isNewEntry = !entries.some((e) => e.id === nextDraft.id);
      if (immediate || (isMeaningful && isNewEntry)) {
        commitEntryNow(nextDraft);
        return;
      }

      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }

      if (!isMeaningful) {
        setSaveState('idle');
        timerRef.current = null;
        return;
      }

      setSaveState('saving');
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        const latest = draftRef.current;
        if (latest && dirtyRef.current) {
          commitEntryNow(latest);
        }
      }, AUTOSAVE_DEBOUNCE_MS);
    },
    [commitEntryNow, entries]
  );

  // Sync draft when selectedEntryId changes externally (and not actively dirty on another item)
  useEffect(() => {
    if (isLocked) return;
    if (!selectedEntryId) {
      // Only clear if we weren't composing an unsaved blank draft
      if (draftRef.current && entries.some((e) => e.id === draftRef.current?.id)) {
        flushPendingDraft();
        setDraft(null);
        setSaveState('idle');
      }
      return;
    }
    if (draftRef.current?.id === selectedEntryId) {
      // Avoid clobbering active typing buffer
      if (!dirtyRef.current) {
        const found = entries.find((e) => e.id === selectedEntryId);
        if (found && found.updatedAt !== draftRef.current.updatedAt) {
          setDraft({
            ...found,
            data: normalizeJournalEntryData(found.data, dailyPrompts),
          });
        }
      }
      return;
    }

    flushPendingDraft();
    stopDictation();
    const target = entries.find((e) => e.id === selectedEntryId);
    if (target) {
      setDraft({
        ...target,
        data: normalizeJournalEntryData(target.data, dailyPrompts),
      });
      dirtyRef.current = false;
      setSaveState('saved');
      setDetailsOpen(false);
      setConfirmDelete(false);
      setSketchError(null);
      setDictationError(null);
    }
  }, [
    dailyPrompts,
    entries,
    flushPendingDraft,
    isLocked,
    selectedEntryId,
    stopDictation,
  ]);

  const openBlankDream = useCallback(
    (initialText?: string, targetDate?: string) => {
      if (isLocked) return;
      flushPendingDraft();
      stopDictation();
      const blank = createBlankDreamEntry({
        date: targetDate ?? getTodayIso(),
        time: getCurrentLocalTimeHHMM(),
        body: initialText ?? '',
      });
      setDraft(blank);
      draftRef.current = blank;
      dirtyRef.current = Boolean(initialText?.trim());
      setSaveState(dirtyRef.current ? 'saving' : 'idle');
      onSelectEntry(null);
      setMobileEditorOpen(true);
      setDetailsOpen(false);
      setConfirmDelete(false);
      setSketchError(null);
      setDictationError(null);

      if (dirtyRef.current) {
        commitEntryNow(blank);
      }

      window.requestAnimationFrame(() => {
        bodyTextareaRef.current?.focus();
      });
    },
    [commitEntryNow, flushPendingDraft, isLocked, onSelectEntry, stopDictation]
  );

  const openDailyReflection = useCallback(
    (targetDate?: string) => {
      if (isLocked) return;
      flushPendingDraft();
      stopDictation();
      const dateIso = targetDate ?? getTodayIso();
      const existing = findDailyEntryForDate(entries, dateIso);
      if (existing) {
        const normalized: WorkspaceItem<JournalEntryData> = {
          ...existing,
          data: normalizeJournalEntryData(existing.data, dailyPrompts),
        };
        setDraft(normalized);
        draftRef.current = normalized;
        dirtyRef.current = false;
        setSaveState('saved');
        onSelectEntry(existing.id);
        setMobileEditorOpen(true);
        setDetailsOpen(false);
        setConfirmDelete(false);
        setSketchError(null);
        setDictationError(null);
        window.requestAnimationFrame(() => {
          firstPromptTextareaRef.current?.focus();
        });
        return;
      }

      const blankDaily = createBlankDailyEntry(dailyPrompts, {
        date: dateIso,
        time: getCurrentLocalTimeHHMM(),
      });
      setDraft(blankDaily);
      draftRef.current = blankDaily;
      dirtyRef.current = false;
      setSaveState('idle');
      onSelectEntry(null);
      setMobileEditorOpen(true);
      setDetailsOpen(false);
      setConfirmDelete(false);
      setSketchError(null);
      setDictationError(null);
      window.requestAnimationFrame(() => {
        firstPromptTextareaRef.current?.focus();
      });
    },
    [dailyPrompts, entries, flushPendingDraft, isLocked, onSelectEntry, stopDictation]
  );

  // Handle external draft requests (D shortcut, Morning shortcut, + menu, Command Palette)
  useEffect(() => {
    if (isLocked || !draftRequest) return;
    if (draftRequest.seq === lastDraftRequestSeqRef.current) return;
    lastDraftRequestSeqRef.current = draftRequest.seq;
    if (draftRequest.kind === 'daily') {
      openDailyReflection(draftRequest.targetDate);
    } else {
      openBlankDream(draftRequest.initialText, draftRequest.targetDate);
    }
  }, [draftRequest, isLocked, openBlankDream, openDailyReflection]);

  // Derived list & tag options (only when unlocked)
  const journalTags = useMemo(() => {
    if (isLocked) return [];
    const set = new Set<string>();
    for (const entry of entries) {
      if (entry.archivedAt !== null) continue;
      for (const tg of entry.tags) {
        const norm = normalizeTagName(tg);
        if (norm) set.add(norm);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [entries, isLocked]);

  const filteredEntries = useMemo(() => {
    if (isLocked) return [];
    return filterJournalEntries(entries, {
      kind: kindFilter,
      query: listQuery,
      tag: tagFilter,
      hasSketch: hasSketchOnly,
    });
  }, [entries, hasSketchOnly, isLocked, kindFilter, listQuery, tagFilter]);

  const monthGroups = useMemo(
    () => groupJournalEntriesByMonth(filteredEntries),
    [filteredEntries]
  );

  const entriesThisMonth = useMemo(() => {
    if (isLocked) return 0;
    return countEntriesInMonth(entries);
  }, [entries, isLocked]);

  const handleSelectRow = (entry: WorkspaceItem<JournalEntryData>) => {
    if (draftRef.current?.id === entry.id && !dirtyRef.current) {
      setMobileEditorOpen(true);
      return;
    }
    flushPendingDraft();
    stopDictation();
    const normalized: WorkspaceItem<JournalEntryData> = {
      ...entry,
      data: normalizeJournalEntryData(entry.data, dailyPrompts),
    };
    setDraft(normalized);
    draftRef.current = normalized;
    dirtyRef.current = false;
    setSaveState('saved');
    setDetailsOpen(false);
    setConfirmDelete(false);
    setSketchError(null);
    setDictationError(null);
    onSelectEntry(entry.id);
    setMobileEditorOpen(true);
  };

  const updateDraft = useCallback(
    (
      updater: (
        prev: WorkspaceItem<JournalEntryData>
      ) => WorkspaceItem<JournalEntryData>,
      options?: { immediate?: boolean }
    ) => {
      setDraft((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        scheduleAutosave(next, Boolean(options?.immediate));
        return next;
      });
    },
    [scheduleAutosave]
  );

  // Links & Backlinks
  const isPersistedEntry = Boolean(
    draft && entries.some((e) => e.id === draft.id && e.archivedAt === null)
  );

  const outgoingLinks = useMemo(() => {
    if (!draft || isLocked) return [];
    return getOutgoingLinks(draft, allLinkableItems);
  }, [allLinkableItems, draft, isLocked]);

  const incomingBacklinks = useMemo(() => {
    if (!draft || isLocked) return [];
    return getIncomingBacklinks(draft.id, allLinkableItems);
  }, [allLinkableItems, draft, isLocked]);

  const linkPickerMatches = useMemo(() => {
    if (!draft || isLocked) return [];
    const q = linkQuery.trim().toLowerCase();
    if (!q) return [];
    const linkedSet = new Set(draft.links);
    return allLinkableItems
      .filter(
        (item) =>
          item.archivedAt === null &&
          item.id !== draft.id &&
          !linkedSet.has(item.id) &&
          (item.title.toLowerCase().includes(q) ||
            item.type.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [allLinkableItems, draft, isLocked, linkQuery]);

  // Sketches upload / drop / paste handler
  const handleSketchFiles = useCallback(
    async (files: FileList | File[]) => {
      const current = draftRef.current;
      if (!current) return;
      const list = Array.from(files);
      if (list.length === 0) return;

      setSketchError(null);
      setUploadingSketch(true);
      try {
        const addedRefs: string[] = [];
        for (const file of list) {
          if (isUnsupportedMediaFile(file)) {
            setSketchError('Audio and video files are not supported.');
            continue;
          }
          if (!file.type.startsWith('image/')) {
            setSketchError('Only image files can be attached as sketches.');
            continue;
          }
          const saved = await saveImage({
            file,
            uid,
            ownerItemId: current.id,
            name: encryptionEnabled ? 'Sketch' : file.name || 'Sketch',
            variant: 'image',
            encryptionKey: encryptionEnabled ? encryptionKey : null,
          });
          addedRefs.push(saved.ref);
        }
        if (addedRefs.length > 0) {
          updateDraft(
            (prev) => ({
              ...prev,
              data: {
                ...prev.data,
                sketches: Array.from(
                  new Set([...prev.data.sketches, ...addedRefs])
                ).slice(0, 12),
              },
            }),
            { immediate: true }
          );
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Could not save sketch image.';
        setSketchError(msg);
      } finally {
        setUploadingSketch(false);
      }
    },
    [encryptionEnabled, encryptionKey, uid, updateDraft]
  );

  const handleToggleDictation = () => {
    if (!dictationEnabled || !speechCtor || !draft) return;
    if (isDictating) {
      stopDictation();
      return;
    }

    setDictationError(null);
    try {
      const rec = new speechCtor();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang =
        typeof navigator !== 'undefined' && navigator.language
          ? navigator.language
          : 'en-US';

      rec.onresult = (event) => {
        let finalized = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (result?.isFinal && result[0]?.transcript) {
            finalized += result[0].transcript;
          }
        }
        const cleaned = finalized.trim();
        if (!cleaned) return;

        updateDraft((prev) => {
          if (prev.data.kind === 'daily') {
            const idx =
              activePromptIdxRef.current !== null &&
              activePromptIdxRef.current >= 0 &&
              activePromptIdxRef.current < prev.data.reflectionResponses.length
                ? activePromptIdxRef.current
                : 0;
            const nextResponses = prev.data.reflectionResponses.map((r, rIdx) => {
              if (rIdx !== idx) return r;
              const prefix = r.answer.trimEnd();
              return {
                ...r,
                answer: prefix ? `${prefix} ${cleaned}` : cleaned,
              };
            });
            return {
              ...prev,
              data: {
                ...prev.data,
                reflectionResponses: nextResponses,
              },
            };
          }
          const prefix = prev.body.trimEnd();
          return {
            ...prev,
            body: prefix ? `${prefix} ${cleaned}` : cleaned,
          };
        });
      };

      rec.onerror = (event) => {
        setDictationError(
          event?.error === 'not-allowed'
            ? 'Microphone access was denied.'
            : 'Dictation stopped.'
        );
        stopDictation();
      };

      rec.onend = () => {
        recognitionRef.current = null;
        setIsDictating(false);
      };

      recognitionRef.current = rec;
      rec.start();
      setIsDictating(true);
    } catch {
      setDictationError('Could not start browser dictation.');
      stopDictation();
    }
  };

  // Unlock form submit (E2EE passphrase / recovery code OR legacy PIN)
  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyingPin) return;

    if (encryptionEnabled && encryptionMeta?.enabled) {
      if (!passcodeInput.trim()) {
        setUnlockError(
          useRecoveryMode ? 'Enter your recovery code.' : 'Enter your passphrase.'
        );
        return;
      }
      setVerifyingPin(true);
      setUnlockError(null);
      try {
        const dek = useRecoveryMode
          ? await unlockJournalWithRecoveryCode(passcodeInput, encryptionMeta)
          : await unlockJournalWithPassphrase(passcodeInput, encryptionMeta);
        if (dek) {
          setPasscodeInput('');
          setUseRecoveryMode(false);
          setUnlockError(null);
          if (onUnlockWithKey) {
            onUnlockWithKey(dek);
          } else {
            onUnlockSuccess();
          }
        } else {
          setUnlockError(
            useRecoveryMode
              ? 'Incorrect recovery code.'
              : 'Incorrect passphrase.'
          );
        }
      } catch {
        setUnlockError('Could not verify credentials.');
      } finally {
        setVerifyingPin(false);
      }
      return;
    }

    if (!pinHash) return;
    if (!passcodeInput) {
      setUnlockError('Enter your PIN or passphrase.');
      return;
    }
    setVerifyingPin(true);
    setUnlockError(null);
    try {
      const ok = await verifyJournalPasscode(passcodeInput, pinHash);
      if (ok) {
        setPasscodeInput('');
        setUnlockError(null);
        onUnlockSuccess();
      } else {
        setUnlockError('Incorrect PIN or passphrase.');
      }
    } catch {
      setUnlockError('Could not verify PIN or passphrase.');
    } finally {
      setVerifyingPin(false);
    }
  };

  // Escape closes lightbox
  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightbox(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightbox]);

  // Locked UI — never reveal entries, counts, or metadata while locked
  if (hasLockControl && isLocked) {
    const isEncryptedLock = encryptionEnabled && encryptionMeta?.enabled;
    return (
      <div className="w-full max-w-md mx-auto px-4 py-16">
        <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 space-y-4">
          <div className="space-y-1">
            <h1 className="text-[18px] font-medium text-[var(--text-primary)]">
              Journal locked
            </h1>
            <p className="text-[13px] text-[var(--text-secondary)]">
              {isEncryptedLock
                ? useRecoveryMode
                  ? 'Enter your recovery code to unlock your encrypted journal.'
                  : 'Enter your passphrase to unlock your encrypted journal.'
                : 'Enter your PIN or passphrase to open Journal.'}
            </p>
          </div>

          <form onSubmit={(e) => void handleUnlockSubmit(e)} className="space-y-3">
            <div>
              <label
                htmlFor="journal-unlock-input"
                className="block text-[12px] text-[var(--text-secondary)] mb-1"
              >
                {isEncryptedLock
                  ? useRecoveryMode
                    ? 'Recovery code'
                    : 'Passphrase'
                  : 'PIN or passphrase'}
              </label>
              <input
                id="journal-unlock-input"
                type={isEncryptedLock && useRecoveryMode ? 'text' : 'password'}
                autoFocus
                autoComplete={
                  isEncryptedLock && useRecoveryMode ? 'off' : 'current-password'
                }
                spellCheck={false}
                value={passcodeInput}
                onChange={(e) => {
                  setPasscodeInput(e.target.value);
                  if (unlockError) setUnlockError(null);
                }}
                placeholder={
                  isEncryptedLock
                    ? useRecoveryMode
                      ? 'XXXX-XXXX-XXXX-XXXX-XXXX-XXXX'
                      : 'Enter passphrase'
                    : 'Enter PIN or passphrase'
                }
                className="w-full rounded-[6px] px-3 py-2 text-[14px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </div>

            {unlockError && (
              <p className="text-[12px]" style={{ color: 'var(--accent)' }}>
                {unlockError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <button
                type="submit"
                disabled={verifyingPin}
                className="px-4 py-2 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {verifyingPin
                  ? isEncryptedLock
                    ? 'Unlocking...'
                    : 'Checking...'
                  : 'Unlock'}
              </button>

              {isEncryptedLock && (
                <button
                  type="button"
                  onClick={() => {
                    setUseRecoveryMode((prev) => !prev);
                    setPasscodeInput('');
                    setUnlockError(null);
                  }}
                  className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                >
                  {useRecoveryMode ? 'Use passphrase instead' : 'Use recovery code'}
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    );
  }

  const tagSuggestions = useMemo(() => {
    if (!draft) return [];
    const norm = normalizeTagName(tagInput);
    return allWorkspaceTags
      .filter((t) => !draft.tags.includes(t) && (!norm || t.includes(norm)))
      .slice(0, 8);
  }, [allWorkspaceTags, draft, tagInput]);

  const detailsCountSummary = useMemo(() => {
    if (!draft) return '';
    const parts: string[] = [];
    if (draft.data.people.length > 0) {
      parts.push(`${draft.data.people.length} people`);
    }
    if (draft.data.places.length > 0) {
      parts.push(`${draft.data.places.length} places`);
    }
    if (draft.data.emotions.length > 0) {
      parts.push(`${draft.data.emotions.length} emotions`);
    }
    if (draft.data.dreamType) {
      parts.push(draft.data.dreamType);
    }
    if (draft.tags.length > 0) {
      parts.push(`${draft.tags.length} tags`);
    }
    if (draft.data.sketches.length > 0) {
      parts.push(
        `${draft.data.sketches.length} ${
          draft.data.sketches.length === 1 ? 'sketch' : 'sketches'
        }`
      );
    }
    return parts.join(', ');
  }, [draft]);

  const addPerson = () => {
    const val = personInput.trim();
    if (!val || !draft) return;
    if (!draft.data.people.includes(val)) {
      updateDraft(
        (prev) => ({
          ...prev,
          data: {
            ...prev.data,
            people: [...prev.data.people, val].slice(0, 50),
          },
        }),
        { immediate: true }
      );
    }
    setPersonInput('');
  };

  const addPlace = () => {
    const val = placeInput.trim();
    if (!val || !draft) return;
    if (!draft.data.places.includes(val)) {
      updateDraft(
        (prev) => ({
          ...prev,
          data: {
            ...prev.data,
            places: [...prev.data.places, val].slice(0, 50),
          },
        }),
        { immediate: true }
      );
    }
    setPlaceInput('');
  };

  const addEmotion = () => {
    const val = emotionInput.trim();
    if (!val || !draft) return;
    const exists = draft.data.emotions.some(
      (em) => em.name.toLowerCase() === val.toLowerCase()
    );
    if (!exists) {
      const nextEmotion: JournalEmotion = {
        id: `emo-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 5)}`,
        name: val,
      };
      updateDraft(
        (prev) => ({
          ...prev,
          data: {
            ...prev.data,
            emotions: [...prev.data.emotions, nextEmotion].slice(0, 30),
          },
        }),
        { immediate: true }
      );
    }
    setEmotionInput('');
  };

  const addTag = (raw?: string) => {
    const norm = normalizeTagName(raw ?? tagInput);
    if (!norm || !draft) return;
    if (!draft.tags.includes(norm) && draft.tags.length < 8) {
      updateDraft(
        (prev) => ({
          ...prev,
          tags: [...prev.tags, norm],
        }),
        { immediate: true }
      );
    }
    setTagInput('');
  };

  const handleDuplicate = () => {
    if (!draft) return;
    const target = isPersistedEntry
      ? draft
      : commitEntryNow(draft)
      ? draftRef.current
      : null;
    if (!target) return;
    const copy = onDuplicateEntry(target);
    if (copy && copy.type === 'journal_entry') {
      const normalized: WorkspaceItem<JournalEntryData> = {
        ...(copy as WorkspaceItem<JournalEntryData>),
        data: normalizeJournalEntryData(
          (copy as WorkspaceItem<JournalEntryData>).data,
          dailyPrompts
        ),
      };
      setDraft(normalized);
      draftRef.current = normalized;
      dirtyRef.current = false;
      setSaveState('saved');
      onSelectEntry(normalized.id);
    }
  };

  const handleArchive = () => {
    if (!draft) return;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    stopDictation();
    const id = draft.id;
    dirtyRef.current = false;
    setDraft(null);
    setMobileEditorOpen(false);
    onSelectEntry(null);
    if (entries.some((e) => e.id === id)) {
      onArchiveEntry(id);
    }
  };

  const handleDeleteForever = () => {
    if (!draft) return;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    stopDictation();
    const id = draft.id;
    dirtyRef.current = false;
    setDraft(null);
    setConfirmDelete(false);
    setMobileEditorOpen(false);
    onSelectEntry(null);
    if (entries.some((e) => e.id === id)) {
      onDeleteForeverEntry(id);
    }
  };

  const showListPane = !mobileEditorOpen;
  const showEditorPane = Boolean(draft) || mobileEditorOpen;

  return (
    <div className="w-full max-w-6xl mx-auto min-w-0 flex flex-col min-[700px]:flex-row min-h-[calc(100dvh-56px)]">
      {/* Left List Pane */}
      <aside
        className={`w-full min-[700px]:w-80 lg:w-[340px] shrink-0 min-[700px]:border-r border-[var(--border-hairline)] bg-[var(--bg-page)] flex flex-col ${
          showListPane ? 'flex' : 'hidden min-[700px]:flex'
        }`}
      >
        <div className="p-4 space-y-3 border-b border-[var(--border-hairline)]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openBlankDream()}
              className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
            >
              New dream
            </button>
            <button
              type="button"
              onClick={() => openDailyReflection()}
              className="px-3 py-1.5 rounded-[6px] text-[13px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
            >
              Daily reflection
            </button>
            {hasLockControl && (
              <button
                type="button"
                onClick={() => {
                  flushPendingDraft();
                  onLockNow();
                }}
                className="ml-auto px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] cursor-pointer"
              >
                Lock now
              </button>
            )}
          </div>

          {/* Plain kind switch: All | Dreams | Daily */}
          <div
            role="tablist"
            aria-label="Journal entry kind"
            className="flex items-center gap-5 border-b border-[var(--border-hairline)] text-[13px]"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'dream', label: 'Dreams' },
                { id: 'daily', label: 'Daily' },
              ] as const
            ).map((tab) => {
              const active = kindFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setKindFilter(tab.id)}
                  className={`relative pb-1.5 cursor-pointer transition-colors ${
                    active
                      ? 'font-medium text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span>{tab.label}</span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 right-0 bottom-0 h-[2px]"
                      style={{ backgroundColor: 'var(--accent)' }}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Search + Tag filter + Has sketch toggle */}
          <div className="space-y-2">
            <input
              type="text"
              value={listQuery}
              onChange={(e) => setListQuery(e.target.value)}
              placeholder="Search journal"
              aria-label="Search journal entries"
              className="w-full rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <select
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                aria-label="Filter by tag"
                className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              >
                <option value="">All tags</option>
                {journalTags.map((tg) => (
                  <option key={tg} value={tg}>
                    #{tg}
                  </option>
                ))}
              </select>

              <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] shrink-0 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hasSketchOnly}
                  onChange={(e) => setHasSketchOnly(e.target.checked)}
                  className="accent-[var(--text-primary)] w-3.5 h-3.5 cursor-pointer"
                />
                <span>Has sketch</span>
              </label>
            </div>
          </div>

          <p className="text-[12px] text-[var(--text-muted)] tabular-nums">
            Entries this month: {entriesThisMonth}
          </p>
          {migrationProgress && migrationProgress.total > 0 && (
            <p className="text-[12px] text-[var(--text-secondary)] tabular-nums">
              {migrationProgress.mode === 'encrypting'
                ? `Encrypting entries: ${migrationProgress.completed} of ${migrationProgress.total}`
                : `Decrypting entries: ${migrationProgress.completed} of ${migrationProgress.total}`}
            </p>
          )}
        </div>

        {/* Grouped entries list (newest first) */}
        <div className="flex-1 overflow-y-auto kanban-scroll">
          {monthGroups.length === 0 ? (
            <div className="p-5 text-[13px] text-[var(--text-secondary)]">
              {entries.length === 0
                ? 'No journal entries yet.'
                : 'No entries match these filters.'}
            </div>
          ) : (
            monthGroups.map((group) => (
              <div key={group.monthKey} className="border-b border-[var(--border-hairline)]">
                <div className="px-4 py-2 text-[11px] font-medium text-[var(--text-muted)] bg-[var(--bg-subtle)]/50 border-b border-[var(--border-hairline)]">
                  {group.label}
                </div>
                <div className="divide-y divide-[var(--border-hairline)]">
                  {group.entries.map((entry) => {
                    const data = normalizeJournalEntryData(
                      entry.data,
                      dailyPrompts
                    );
                    const isSelected = draft?.id === entry.id;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => handleSelectRow(entry)}
                        className={`w-full text-left px-4 py-2.5 min-h-[44px] flex items-baseline justify-between gap-2 cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[var(--bg-card)]'
                            : 'hover:bg-[var(--bg-subtle)]/60'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div
                            className={`text-[13px] truncate ${
                              isSelected
                                ? 'font-medium text-[var(--text-primary)]'
                                : 'text-[var(--text-primary)]'
                            }`}
                          >
                            {getJournalEntryDisplayTitle(entry)}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                            {data.date}
                            {unsyncedItemIds?.has(entry.id) && ' · Not synced yet'}
                          </div>
                        </div>
                        <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                          {getJournalKindLabel(data.kind)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Right Editor Pane */}
      <section
        className={`flex-1 min-w-0 flex flex-col bg-[var(--bg-page)] ${
          showEditorPane ? 'flex' : 'hidden min-[700px]:flex'
        }`}
      >
        {!draft ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
            <p className="text-[14px] text-[var(--text-secondary)]">
              Select an entry or start writing.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => openBlankDream()}
                className="px-3.5 py-2 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
              >
                New dream
              </button>
              <button
                type="button"
                onClick={() => openDailyReflection()}
                className="px-3.5 py-2 rounded-[6px] text-[13px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
              >
                Daily reflection
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col max-w-3xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-6 space-y-5 min-w-0">
            {/* Top Editor Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    flushPendingDraft();
                    stopDictation();
                    setMobileEditorOpen(false);
                  }}
                  className="min-[700px]:hidden px-2.5 py-1.5 min-h-[36px] rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                >
                  All entries
                </button>

                <input
                  type="date"
                  value={draft.data.date}
                  aria-label="Entry date"
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return;
                    updateDraft(
                      (prev) => ({
                        ...prev,
                        data: { ...prev.data, date: nextDate },
                      }),
                      { immediate: true }
                    );
                  }}
                  className="rounded-[6px] px-2 py-1 text-[12px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                />

                <input
                  type="time"
                  value={draft.data.time}
                  aria-label="Entry time"
                  onChange={(e) => {
                    const nextTime = e.target.value;
                    if (!/^\d{2}:\d{2}$/.test(nextTime)) return;
                    updateDraft(
                      (prev) => ({
                        ...prev,
                        data: { ...prev.data, time: nextTime },
                      }),
                      { immediate: true }
                    );
                  }}
                  className="rounded-[6px] px-2 py-1 text-[12px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                />

                <span className="text-[12px] text-[var(--text-muted)]">
                  {getJournalKindLabel(draft.data.kind)}
                </span>

                <span className="text-[11px] text-[var(--text-muted)]">
                  {unsyncedItemIds?.has(draft.id)
                    ? 'Not synced yet'
                    : saveState === 'saving'
                    ? 'Saving...'
                    : saveState === 'saved'
                    ? 'Saved'
                    : 'Draft'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {dictationEnabled && speechCtor && (
                  <button
                    type="button"
                    onClick={handleToggleDictation}
                    className={`px-2.5 py-1 rounded-[6px] border text-[12px] cursor-pointer ${
                      isDictating
                        ? 'border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--accent)] font-medium'
                        : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    {isDictating ? 'Stop dictation' : 'Dictate'}
                  </button>
                )}

                {hasPin && (
                  <button
                    type="button"
                    onClick={() => {
                      flushPendingDraft();
                      onLockNow();
                    }}
                    className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                  >
                    Lock now
                  </button>
                )}

                {isPersistedEntry && (
                  <>
                    <button
                      type="button"
                      onClick={handleDuplicate}
                      className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      onClick={handleArchive}
                      className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                    >
                      Archive
                    </button>
                    {confirmDelete ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleDeleteForever}
                          className="px-2.5 py-1 rounded-[6px] border border-[var(--border-strong)] text-[12px] font-medium cursor-pointer"
                          style={{ color: 'var(--accent)' }}
                        >
                          Confirm delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="px-2 py-1 text-[12px] text-[var(--text-secondary)] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                      >
                        Delete forever
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {dictationError && (
              <p className="text-[12px] text-[var(--text-secondary)]">
                {dictationError}
              </p>
            )}

            {/* Optional title */}
            <input
              type="text"
              value={draft.title}
              onChange={(e) =>
                updateDraft((prev) => ({
                  ...prev,
                  title: e.target.value,
                }))
              }
              placeholder="Title (optional)"
              aria-label="Entry title"
              className="w-full bg-transparent text-[18px] font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />

            {/* Primary Writing Surface */}
            {draft.data.kind === 'daily' ? (
              <div className="space-y-5">
                {draft.data.reflectionResponses.map((resp, idx) => (
                  <div key={`${idx}-${resp.prompt}`} className="space-y-1.5">
                    <label
                      htmlFor={`journal-daily-prompt-${idx}`}
                      className="block text-[13px] font-medium text-[var(--text-primary)]"
                    >
                      {resp.prompt || `Prompt ${idx + 1}`}
                    </label>
                    <textarea
                      ref={idx === 0 ? firstPromptTextareaRef : undefined}
                      id={`journal-daily-prompt-${idx}`}
                      rows={4}
                      value={resp.answer}
                      onFocus={() => {
                        activePromptIdxRef.current = idx;
                      }}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateDraft((prev) => ({
                          ...prev,
                          data: {
                            ...prev.data,
                            reflectionResponses:
                              prev.data.reflectionResponses.map((item, rIdx) =>
                                rIdx === idx ? { ...item, answer: val } : item
                              ),
                          },
                        }));
                      }}
                      placeholder="Write your reflection..."
                      className="w-full rounded-[6px] px-3 py-2 text-[14px] leading-relaxed bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none resize-y"
                    />
                  </div>
                ))}

                <div className="space-y-1.5">
                  <label
                    htmlFor="journal-one-word"
                    className="block text-[12px] text-[var(--text-secondary)]"
                  >
                    One word for today (optional)
                  </label>
                  <input
                    id="journal-one-word"
                    type="text"
                    value={draft.data.oneWord}
                    onChange={(e) =>
                      updateDraft((prev) => ({
                        ...prev,
                        data: {
                          ...prev.data,
                          oneWord: e.target.value.slice(0, 64),
                        },
                      }))
                    }
                    placeholder="One word"
                    className="w-full max-w-xs rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                  />
                </div>
              </div>
            ) : (
              <div
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes('Files')) {
                    e.preventDefault();
                  }
                }}
                onDrop={(e) => {
                  if (e.dataTransfer.files?.length > 0) {
                    e.preventDefault();
                    void handleSketchFiles(e.dataTransfer.files);
                  }
                }}
                className="flex-1 flex flex-col min-h-[280px]"
              >
                <textarea
                  ref={bodyTextareaRef}
                  value={draft.body}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      body: e.target.value,
                    }))
                  }
                  onPaste={(e) => {
                    const files: File[] = [];
                    for (const item of Array.from(
                      e.clipboardData?.items ?? []
                    )) {
                      if (item.kind === 'file') {
                        const file = item.getAsFile();
                        if (file) files.push(file);
                      }
                    }
                    if (files.length > 0) {
                      e.preventDefault();
                      void handleSketchFiles(files);
                    }
                  }}
                  placeholder="Write what happened while it is still fresh..."
                  aria-label="Journal entry text"
                  className="w-full flex-1 min-h-[280px] rounded-[6px] p-3 text-[15px] leading-relaxed bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none resize-y"
                />
              </div>
            )}

            {/* Collapsed-by-default Details Section */}
            <div className="border-t border-[var(--border-hairline)] pt-4 space-y-4">
              <button
                type="button"
                aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen((prev) => !prev)}
                className="w-full flex items-center justify-between gap-2 text-left text-[13px] font-medium text-[var(--text-primary)] cursor-pointer"
              >
                <span>{detailsOpen ? 'Hide details' : 'Details'}</span>
                <span className="text-[12px] font-normal text-[var(--text-muted)] truncate">
                  {detailsCountSummary || 'Optional metadata, tags, and sketches'}
                </span>
              </button>

              {detailsOpen && (
                <div className="space-y-5 pt-1">
                  {/* People */}
                  <div className="space-y-2">
                    <label
                      htmlFor="journal-person-input"
                      className="block text-[12px] text-[var(--text-secondary)]"
                    >
                      People
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="journal-person-input"
                        type="text"
                        value={personInput}
                        onChange={(e) => setPersonInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addPerson();
                          }
                        }}
                        placeholder="Add person"
                        className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={addPerson}
                        className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                    {draft.data.people.length > 0 && (
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
                        {draft.data.people.map((person) => (
                          <span
                            key={person}
                            className="inline-flex items-center gap-1.5 text-[var(--text-primary)]"
                          >
                            <span>{person}</span>
                            <button
                              type="button"
                              aria-label={`Remove ${person}`}
                              onClick={() =>
                                updateDraft(
                                  (prev) => ({
                                    ...prev,
                                    data: {
                                      ...prev.data,
                                      people: prev.data.people.filter(
                                        (p) => p !== person
                                      ),
                                    },
                                  }),
                                  { immediate: true }
                                )
                              }
                              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Places */}
                  <div className="space-y-2">
                    <label
                      htmlFor="journal-place-input"
                      className="block text-[12px] text-[var(--text-secondary)]"
                    >
                      Places
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="journal-place-input"
                        type="text"
                        value={placeInput}
                        onChange={(e) => setPlaceInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addPlace();
                          }
                        }}
                        placeholder="Add place"
                        className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={addPlace}
                        className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                    {draft.data.places.length > 0 && (
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
                        {draft.data.places.map((place) => (
                          <span
                            key={place}
                            className="inline-flex items-center gap-1.5 text-[var(--text-primary)]"
                          >
                            <span>{place}</span>
                            <button
                              type="button"
                              aria-label={`Remove ${place}`}
                              onClick={() =>
                                updateDraft(
                                  (prev) => ({
                                    ...prev,
                                    data: {
                                      ...prev.data,
                                      places: prev.data.places.filter(
                                        (p) => p !== place
                                      ),
                                    },
                                  }),
                                  { immediate: true }
                                )
                              }
                              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Emotions with optional 1-5 strength */}
                  <div className="space-y-2">
                    <label
                      htmlFor="journal-emotion-input"
                      className="block text-[12px] text-[var(--text-secondary)]"
                    >
                      Emotions (optional strength 1–5)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="journal-emotion-input"
                        type="text"
                        value={emotionInput}
                        onChange={(e) => setEmotionInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addEmotion();
                          }
                        }}
                        placeholder="Add emotion"
                        className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={addEmotion}
                        className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                    {draft.data.emotions.length > 0 && (
                      <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)]">
                        {draft.data.emotions.map((em) => (
                          <div
                            key={em.id}
                            className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[13px]"
                          >
                            <span className="text-[var(--text-primary)]">
                              {em.name}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {([1, 2, 3, 4, 5] as const).map((level) => {
                                const selected = em.strength === level;
                                return (
                                  <button
                                    key={level}
                                    type="button"
                                    onClick={() =>
                                      updateDraft(
                                        (prev) => ({
                                          ...prev,
                                          data: {
                                            ...prev.data,
                                            emotions: prev.data.emotions.map(
                                              (row) => {
                                                if (row.id !== em.id) return row;
                                                if (row.strength === level) {
                                                  const {
                                                    strength: _s,
                                                    ...rest
                                                  } = row;
                                                  return rest;
                                                }
                                                return {
                                                  ...row,
                                                  strength: level,
                                                };
                                              }
                                            ),
                                          },
                                        }),
                                        { immediate: true }
                                      )
                                    }
                                    className={`w-6 h-6 rounded-[4px] border text-[11px] tabular-nums cursor-pointer ${
                                      selected
                                        ? 'border-[var(--border-strong)] bg-[var(--text-primary)] text-[var(--bg-card)]'
                                        : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                                    }`}
                                  >
                                    {level}
                                  </button>
                                );
                              })}
                              <button
                                type="button"
                                aria-label={`Remove ${em.name}`}
                                onClick={() =>
                                  updateDraft(
                                    (prev) => ({
                                      ...prev,
                                      data: {
                                        ...prev.data,
                                        emotions: prev.data.emotions.filter(
                                          (row) => row.id !== em.id
                                        ),
                                      },
                                    }),
                                    { immediate: true }
                                  )
                                }
                                className="ml-1 text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                ×
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Dream type */}
                  {draft.data.kind !== 'daily' && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="journal-dream-type"
                        className="block text-[12px] text-[var(--text-secondary)]"
                      >
                        Dream type
                      </label>
                      <select
                        id="journal-dream-type"
                        value={draft.data.dreamType}
                        onChange={(e) =>
                          updateDraft(
                            (prev) => ({
                              ...prev,
                              data: {
                                ...prev.data,
                                dreamType: e.target.value as JournalDreamType,
                              },
                            }),
                            { immediate: true }
                          )
                        }
                        className="w-full max-w-xs rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                      >
                        <option value="">Not specified</option>
                        {JOURNAL_DREAM_TYPES.map((dt) => (
                          <option key={dt.id} value={dt.id}>
                            {dt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Waking life note */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="journal-waking-note"
                      className="block text-[12px] text-[var(--text-secondary)]"
                    >
                      Waking life note
                    </label>
                    <input
                      id="journal-waking-note"
                      type="text"
                      value={draft.data.wakingLifeNote}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          data: {
                            ...prev.data,
                            wakingLifeNote: e.target.value.slice(0, 500),
                          },
                        }))
                      }
                      placeholder="Short note on what was going on that day"
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>

                  {/* Tags (shared autocomplete) */}
                  <div className="space-y-2">
                    <label
                      htmlFor="journal-tag-input"
                      className="block text-[12px] text-[var(--text-secondary)]"
                    >
                      Tags
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="journal-tag-input"
                        type="text"
                        list="journal-tag-datalist"
                        value={tagInput}
                        onChange={(e) => setTagInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addTag();
                          }
                        }}
                        placeholder="Add tag"
                        className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                      <datalist id="journal-tag-datalist">
                        {tagSuggestions.map((tg) => (
                          <option key={tg} value={tg} />
                        ))}
                      </datalist>
                      <button
                        type="button"
                        onClick={() => addTag()}
                        className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                    {draft.tags.length > 0 && (
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
                        {draft.tags.map((tg) => (
                          <span
                            key={tg}
                            className="inline-flex items-center gap-1 text-[var(--text-primary)]"
                          >
                            <span>#{tg}</span>
                            <button
                              type="button"
                              aria-label={`Remove tag ${tg}`}
                              onClick={() =>
                                updateDraft(
                                  (prev) => ({
                                    ...prev,
                                    tags: prev.tags.filter((t) => t !== tg),
                                  }),
                                  { immediate: true }
                                )
                              }
                              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    {tagSuggestions.length > 0 && (
                      <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] text-[var(--text-muted)]">
                        {tagSuggestions.slice(0, 6).map((tg) => (
                          <button
                            key={tg}
                            type="button"
                            onClick={() => addTag(tg)}
                            className="hover:text-[var(--text-primary)] hover:underline cursor-pointer"
                          >
                            +{tg}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Sketches (imageStore) */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12px] text-[var(--text-secondary)]">
                        Sketches
                      </span>
                      <label className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer">
                        {uploadingSketch ? 'Uploading...' : 'Add image'}
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          className="sr-only"
                          disabled={uploadingSketch}
                          onChange={(e) => {
                            if (e.target.files) {
                              void handleSketchFiles(e.target.files);
                              e.target.value = '';
                            }
                          }}
                        />
                      </label>
                    </div>
                    {sketchError && (
                      <p className="text-[12px]" style={{ color: 'var(--accent)' }}>
                        {sketchError}
                      </p>
                    )}
                    {draft.data.sketches.length === 0 ? (
                      <p className="text-[12px] text-[var(--text-muted)]">
                        Paste, drop, or add an image sketch.
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        {draft.data.sketches.map((fileRef) => (
                          <JournalSketchThumb
                            key={fileRef}
                            fileRef={fileRef}
                            uid={uid}
                            encryptionKey={encryptionEnabled ? encryptionKey : null}
                            onOpen={(dataUrl, name) =>
                              setLightbox({ dataUrl, name })
                            }
                            onRemove={() =>
                              updateDraft(
                                (prev) => ({
                                  ...prev,
                                  data: {
                                    ...prev.data,
                                    sketches: prev.data.sketches.filter(
                                      (ref) => ref !== fileRef
                                    ),
                                  },
                                }),
                                { immediate: true }
                              )
                            }
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Links & Linked from */}
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-4">
              <div className="space-y-2">
                <label
                  htmlFor="journal-link-search"
                  className="block text-[12px] text-[var(--text-secondary)]"
                >
                  Link to item
                </label>
                <input
                  id="journal-link-search"
                  type="text"
                  value={linkQuery}
                  onChange={(e) => setLinkQuery(e.target.value)}
                  placeholder="Link to... search cards, notes, moodboards, or entries"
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
                            updateDraft(
                              (prev) => ({
                                ...prev,
                                links: Array.from(
                                  new Set([...prev.links, candidate.id])
                                ),
                              }),
                              { immediate: true }
                            );
                            setLinkQuery('');
                          }}
                          className="w-full text-left px-3 py-2 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="truncate">
                            {candidate.type === 'journal_entry'
                              ? getJournalEntryDisplayTitle(
                                  candidate as WorkspaceItem<JournalEntryData>
                                )
                              : candidate.title}
                          </span>
                          <span className="text-[11px] text-[var(--text-secondary)] capitalize shrink-0">
                            {candidate.type === 'journal_entry'
                              ? 'journal'
                              : candidate.type}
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
                            {linked.type === 'journal_entry'
                              ? getJournalEntryDisplayTitle(
                                  linked as WorkspaceItem<JournalEntryData>
                                )
                              : linked.title}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateDraft(
                                (prev) => ({
                                  ...prev,
                                  links: prev.links.filter(
                                    (id) => id !== linked.id
                                  ),
                                }),
                                { immediate: true }
                              )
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
                            {source.type === 'journal_entry'
                              ? getJournalEntryDisplayTitle(
                                  source as WorkspaceItem<JournalEntryData>
                                )
                              : source.title}
                          </button>
                          <span className="text-[11px] text-[var(--text-muted)] capitalize shrink-0">
                            {source.type === 'journal_entry'
                              ? 'journal'
                              : source.type}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Lightbox for Sketch preview */}
      {lightbox && (
        <div
          role="dialog"
          aria-label={lightbox.name}
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-3xl max-h-[85vh] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] overflow-hidden flex flex-col"
          >
            <div className="px-4 py-2 border-b border-[var(--border-hairline)] flex items-center justify-between gap-4 text-[13px]">
              <span className="truncate text-[var(--text-primary)]">
                {lightbox.name}
              </span>
              <button
                type="button"
                onClick={() => setLightbox(null)}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="p-3 overflow-auto flex items-center justify-center bg-[var(--bg-subtle)]">
              <img
                src={lightbox.dataUrl}
                alt={lightbox.name}
                className="max-w-full max-h-[75vh] object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
