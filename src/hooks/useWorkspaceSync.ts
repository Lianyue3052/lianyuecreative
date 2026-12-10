import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applyBoardMessage } from '../utils/boardEngine.ts';
import { createInitialBoardState } from '../data/seedBoard.ts';
import type {
  BoardState,
  ClientWsMessage,
  PresenceUser,
  SavedView,
  TransitionEvent,
} from '../types/kanban.ts';
import type { AppearanceSettings } from '../types/theme.ts';
import type {
  ActivityEvent,
  CharacterItemData,
  DeckItemData,
  FailureItemData,
  FocusTimerSessionState,
  ItemVersion,
  MoodboardItemData,
  ProductionItemData,
  PromptItemData,
  PropItemData,
  RecipeItemData,
  RoadmapItemData,
  SceneItemData,
  ScreenplayItemData,
  ShotItemData,
  SkillItemData,
  StoredFileRecord,
  SubjectItemData,
  TakeItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import { extractBibleItemFileIds } from '../utils/bibleHelpers.ts';
import {
  ActivityEventBatcher,
  classifyFirestoreSaveError,
  type CloudStorageCheckResult,
  commitVersionsBatched,
  commitWorkspaceChangesWithFallback,
  deleteBoardCanvasElements,
  listItemVersions,
  runCloudStorageRoundTripCheck,
  sanitizeDocId,
  saveManualItemVersion,
  saveScreenplayAutoVersionAndPrune,
  setSettingDoc,
  stableSerialize,
  subscribeUserWorkspace,
  waitForServerConfirmation,
  type CouldNotSaveItem,
  type KnownItemMeta,
} from '../utils/firestoreSync.ts';
import {
  BOARD_META_OUTBOX_ID,
  deriveSyncBannerState,
  deriveTopBarSyncStatus,
  indexedDbOutboxStorage,
  makeOutboxKey,
  mergeRemoteWithOutbox,
  type OutboxRecord,
  type SyncBannerState,
} from '../utils/outboxStore.ts';
import {
  normalizeScreenplayData,
  SCREENPLAY_MAX_AUTO_VERSIONS,
  shouldCreateAutoVersion,
} from '../utils/screenplayHelpers.ts';
import { isHabitItem, toggleHabitDateList } from '../utils/habitHelpers.ts';
import {
  batchUploadImageRecords,
  compressImageForFirestore,
  deleteImage,
  type StoredImageRecord,
} from '../utils/imageStore.ts';
import {
  extractJournalFileIds,
  normalizeJournalEntryData,
} from '../utils/journalHelpers.ts';
import { ensureUniquePromptTitle } from '../utils/promptHelpers.ts';
import {
  extractRecipeFileIds,
  normalizeFailureData,
  normalizeRecipeData,
} from '../utils/recipeFailureHelpers.ts';
import {
  createStudyLogEntry,
  isDeckItem,
  isSubjectItem,
  normalizeDailyLedger,
  scheduleFlashcard,
  type StudyDailyLedger,
  type StudyGrade,
} from '../utils/studyHelpers.ts';
import {
  getTodayIso,
  isDoneColumn,
  migrateBoardState,
  toLocalIsoDate,
} from '../utils/taskHelpers.ts';
import {
  boardStateToItems,
  buildBoardFromItemsAndMeta,
  extractBoardMeta,
  SETTING_ACTOR_NAME,
  SETTING_APPEARANCE,
  SETTING_BOARD_META,
  SETTING_CLOUD_MIGRATION,
  SETTING_FOCUS_TIMER,
  SETTING_SAVED_VIEWS,
  SETTING_STUDY_DAILY_COUNTS,
  SETTING_TRACKING_SINCE,
  type BoardMetaSettings,
} from '../utils/workspaceData.ts';
import {
  getLastSuccessfulSaveAt,
  subscribeWriteBudget,
} from '../utils/writeBudget.ts';

const MAX_HISTORY = 25;
const DEBOUNCE_WRITE_MS = 1500;
const WAITING_BANNER_DELAY_MS = 2000;

function normalizeBoard(b: BoardState): BoardState {
  const fresh = createInitialBoardState();
  return migrateBoardState({
    ...b,
    cardTemplates: b.cardTemplates ?? fresh.cardTemplates,
  });
}

interface WorkspaceSnapshot {
  board: BoardState;
  extraItems: WorkspaceItem[];
}

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting';
export type SaveStatus = 'saved' | 'saving';
export type SyncStatus = 'synced' | 'syncing' | 'offline';

export interface WorkspaceCollectionCounts {
  items: number;
  settings: number;
  events: number;
}

export interface StartupCheckErrorInfo {
  reason: string;
  projectId: string;
  databaseId: string;
}

export interface ToastNotice {
  id: string;
  title: string;
  summary: string;
  automated: boolean;
  actionLabel?: 'Undo' | 'Redo' | 'Open';
  onAction?: () => void;
}

export interface UseWorkspaceSyncOptions {
  uid: string | null;
  userEmail?: string | null;
  onFirestoreError?: (err: Error) => void;
}

async function waitForServerConfirmationWithOfflineRace(): Promise<
  'confirmed' | 'offline'
> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'offline';
  }
  if (typeof window === 'undefined') {
    await waitForServerConfirmation();
    return 'confirmed';
  }
  return await new Promise<'confirmed' | 'offline'>((resolve, reject) => {
    let settled = false;
    const onOffline = () => {
      if (settled) return;
      settled = true;
      window.removeEventListener('offline', onOffline);
      resolve('offline');
    };
    window.addEventListener('offline', onOffline);
    waitForServerConfirmation()
      .then(() => {
        if (settled) return;
        settled = true;
        window.removeEventListener('offline', onOffline);
        resolve('confirmed');
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('offline', onOffline);
        reject(err);
      });
  });
}

export function useWorkspaceSync(options: UseWorkspaceSyncOptions) {
  const { uid, userEmail = null, onFirestoreError } = options;

  const [board, setBoard] = useState<BoardState>(() => createInitialBoardState());
  const [extraItems, setExtraItems] = useState<WorkspaceItem[]>([]);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [trackingSince, setTrackingSince] = useState<string>(() => getTodayIso());
  const [actorName, setActorName] = useState<string>('Alex Mercer');
  const [savedViews, setSavedViews] = useState<SavedView[]>([]);
  const [studyDailyLedger, setStudyDailyLedger] = useState<StudyDailyLedger>(
    () => ({
      dateIso: getTodayIso(),
      newReviewed: 0,
      reviewsCompleted: 0,
    })
  );
  const [remoteAppearance, setRemoteAppearance] =
    useState<Partial<AppearanceSettings> | null>(null);
  const [remoteFocusTimer, setRemoteFocusTimer] =
    useState<FocusTimerSessionState | null>(null);
  const [remoteCloudMigrationDone, setRemoteCloudMigrationDone] = useState<
    boolean | null
  >(null);
  const [customSettings, setCustomSettings] = useState<Record<string, unknown>>({});
  const [isRemoteSettingsHydrated, setIsRemoteSettingsHydrated] =
    useState(false);

  const [isHydrated, setIsHydrated] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [hasPendingLocalWrites, setHasPendingLocalWrites] = useState(false);
  const [hasPendingSnapshotWrites, setHasPendingSnapshotWrites] =
    useState(false);
  const [hasPendingEventWrites, setHasPendingEventWrites] = useState(false);
  const [isFlushingWrites, setIsFlushingWrites] = useState(false);
  const [awaitingServerConfirm, setAwaitingServerConfirm] = useState(false);
  const [localPendingOpsCount, setLocalPendingOpsCount] = useState(0);
  const [eventPendingOpsCount, setEventPendingOpsCount] = useState(0);

  const [outboxCount, setOutboxCount] = useState(0);
  const [outboxItems, setOutboxItems] = useState<WorkspaceItem[]>([]);
  const [unsyncedItemIds, setUnsyncedItemIds] = useState<Set<string>>(
    () => new Set()
  );
  const [showWaitingBanner, setShowWaitingBanner] = useState(false);
  const [lastWriteErrorReason, setLastWriteErrorReason] = useState<
    string | null
  >(null);
  const [startupCheckError, setStartupCheckError] =
    useState<StartupCheckErrorInfo | null>(null);

  const [couldNotSaveItems, setCouldNotSaveItems] = useState<CouldNotSaveItem[]>(
    []
  );
  const [workspaceCounts, setWorkspaceCounts] =
    useState<WorkspaceCollectionCounts>({
      items: 0,
      settings: 0,
      events: 0,
    });
  const [lastSuccessfulSaveAt, setLastSuccessfulSaveAt] = useState<
    number | null
  >(() => getLastSuccessfulSaveAt());

  const [presence] = useState<PresenceUser[]>([]);
  const [clientId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [historyVersion, setHistoryVersion] = useState(0);

  const uidRef = useRef<string | null>(uid);
  uidRef.current = uid;
  const userEmailRef = useRef<string | null>(userEmail);
  userEmailRef.current = userEmail;
  const boardRef = useRef<BoardState>(board);
  boardRef.current = board;
  const extraItemsRef = useRef<WorkspaceItem[]>(extraItems);
  extraItemsRef.current = extraItems;
  const actorNameRef = useRef<string>(actorName);
  actorNameRef.current = actorName;
  const savedViewsRef = useRef<SavedView[]>(savedViews);
  savedViewsRef.current = savedViews;
  const studyDailyLedgerRef = useRef<StudyDailyLedger>(studyDailyLedger);
  studyDailyLedgerRef.current = studyDailyLedger;
  const eventsRef = useRef<ActivityEvent[]>(events);
  eventsRef.current = events;

  const knownItemMetaRef = useRef<Map<string, KnownItemMeta>>(new Map());
  const remoteBoardMetaExistsRef = useRef(false);
  const remoteItemCountRef = useRef(0);
  const lastSavedBoardMetaHashRef = useRef<string | null>(null);
  const couldNotSaveMapRef = useRef<Map<string, CouldNotSaveItem>>(new Map());

  const outboxMapRef = useRef<Map<string, OutboxRecord>>(new Map());
  const outboxRevisionRef = useRef<number>(0);
  const outboxWriteChainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingConfirmationRevsRef = useRef<Map<string, number>>(new Map());
  const waitingBannerTimerRef = useRef<number | null>(null);
  const startupCheckDoneRef = useRef(false);

  const pendingItemIdsRef = useRef<Set<string>>(new Set());
  const deletedItemIdsRef = useRef<Set<string>>(new Set());
  const pendingBoardMetaRef = useRef(false);
  const pendingSettingsRef = useRef<Map<string, unknown>>(new Map());
  const debounceTimerRef = useRef<number | null>(null);
  const flushInFlightRef = useRef<Promise<void> | null>(null);
  const confirmInFlightRef = useRef<Promise<void> | null>(null);

  const remoteItemsRef = useRef<WorkspaceItem[]>([]);
  const remoteSettingsRef = useRef<Record<string, unknown>>({});
  const remoteEventsRef = useRef<ActivityEvent[]>([]);
  const itemsLoadedRef = useRef(false);
  const settingsLoadedRef = useRef(false);
  const eventsLoadedRef = useRef(false);
  const outboxLoadedRef = useRef(false);
  const localOptimisticEventsRef = useRef<Map<string, ActivityEvent>>(new Map());
  const localDeletedEventIdsRef = useRef<Set<string>>(new Set());

  const eventBatcherRef = useRef<ActivityEventBatcher | null>(null);

  const undoStackRef = useRef<WorkspaceSnapshot[]>([]);
  const redoStackRef = useRef<WorkspaceSnapshot[]>([]);

  const onFirestoreErrorRef = useRef(onFirestoreError);
  onFirestoreErrorRef.current = onFirestoreError;

  const items = useMemo<WorkspaceItem[]>(
    () => [...boardStateToItems(board), ...extraItems],
    [board, extraItems]
  );

  // Track lastSuccessfulSaveAt updates across any Firestore write helper
  useEffect(() => {
    setLastSuccessfulSaveAt(getLastSuccessfulSaveAt());
    return subscribeWriteBudget((next) => {
      setLastSuccessfulSaveAt(next.lastSuccessfulSaveAt ?? null);
    });
  }, []);

  const syncCouldNotSaveState = useCallback(() => {
    setCouldNotSaveItems(Array.from(couldNotSaveMapRef.current.values()));
  }, []);

  const syncOutboxDerivedState = useCallback(() => {
    const records = Array.from(outboxMapRef.current.values());
    setOutboxCount(records.length);
    const unsynced = new Set<string>();
    const itemsList: WorkspaceItem[] = [];
    for (const rec of records) {
      if (rec.kind === 'upsert' && rec.item) {
        unsynced.add(rec.id);
        itemsList.push(rec.item);
      }
    }
    setUnsyncedItemIds(unsynced);
    setOutboxItems(itemsList);

    if (records.length === 0) {
      if (waitingBannerTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(waitingBannerTimerRef.current);
        waitingBannerTimerRef.current = null;
      }
      setShowWaitingBanner(false);
    } else if (
      waitingBannerTimerRef.current === null &&
      typeof window !== 'undefined'
    ) {
      waitingBannerTimerRef.current = window.setTimeout(() => {
        waitingBannerTimerRef.current = null;
        if (outboxMapRef.current.size > 0) {
          setShowWaitingBanner(true);
        }
      }, WAITING_BANNER_DELAY_MS);
    }
  }, []);

  const queueOutboxIdbOp = useCallback(
    (op: () => Promise<void>): Promise<void> => {
      const next = outboxWriteChainRef.current.then(op, op);
      outboxWriteChainRef.current = next;
      return next;
    },
    []
  );

  const enqueueOutboxMutations = useCallback(
    (payload: {
      upserts?: WorkspaceItem[];
      deleteIds?: string[];
      boardMeta?: BoardMetaSettings | null;
    }) => {
      const activeUid = uidRef.current;
      if (!activeUid) return;

      const toPut: OutboxRecord[] = [];
      const toDeleteKeys: string[] = [];
      const now = Date.now();

      for (const item of payload.upserts ?? []) {
        const key = makeOutboxKey(activeUid, item.id);
        outboxRevisionRef.current += 1;
        const prev = outboxMapRef.current.get(key);
        const rec: OutboxRecord = {
          key,
          uid: activeUid,
          id: item.id,
          kind: 'upsert',
          item,
          queuedAt: prev?.queuedAt ?? now,
          revision: outboxRevisionRef.current,
          lastError: null,
        };
        outboxMapRef.current.set(key, rec);
        toPut.push(rec);
      }

      for (const delId of payload.deleteIds ?? []) {
        const cleanId = sanitizeDocId(delId, 'item');
        const key = makeOutboxKey(activeUid, cleanId);
        // If item was never saved to remote, dropping it locally removes the need to keep a delete tombstoned
        if (!knownItemMetaRef.current.has(cleanId)) {
          outboxMapRef.current.delete(key);
          toDeleteKeys.push(key);
          continue;
        }
        outboxRevisionRef.current += 1;
        const prev = outboxMapRef.current.get(key);
        const rec: OutboxRecord = {
          key,
          uid: activeUid,
          id: cleanId,
          kind: 'delete',
          queuedAt: prev?.queuedAt ?? now,
          revision: outboxRevisionRef.current,
          lastError: null,
        };
        outboxMapRef.current.set(key, rec);
        toPut.push(rec);
      }

      if (payload.boardMeta) {
        const key = makeOutboxKey(activeUid, BOARD_META_OUTBOX_ID);
        outboxRevisionRef.current += 1;
        const prev = outboxMapRef.current.get(key);
        const rec: OutboxRecord = {
          key,
          uid: activeUid,
          id: BOARD_META_OUTBOX_ID,
          kind: 'board_meta',
          boardMeta: payload.boardMeta,
          queuedAt: prev?.queuedAt ?? now,
          revision: outboxRevisionRef.current,
          lastError: null,
        };
        outboxMapRef.current.set(key, rec);
        toPut.push(rec);
      }

      if (toPut.length > 0 || toDeleteKeys.length > 0) {
        syncOutboxDerivedState();
        void queueOutboxIdbOp(async () => {
          if (toPut.length > 0) {
            await indexedDbOutboxStorage.putMany(toPut);
          }
          if (toDeleteKeys.length > 0) {
            await indexedDbOutboxStorage.deleteKeys(toDeleteKeys);
          }
        });
      }
    },
    [queueOutboxIdbOp, syncOutboxDerivedState]
  );

  const refreshPendingFlag = useCallback(() => {
    const count =
      pendingItemIdsRef.current.size +
      deletedItemIdsRef.current.size +
      (pendingBoardMetaRef.current ? 1 : 0) +
      pendingSettingsRef.current.size;
    setLocalPendingOpsCount(count);
    setHasPendingLocalWrites(count > 0);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notifyToast = useCallback(
    (
      title: string,
      summary: string,
      options?: {
        automated?: boolean;
        actionLabel?: 'Undo' | 'Redo' | 'Open';
        onAction?: () => void;
        durationMs?: number;
      }
    ) => {
      const notice: ToastNotice = {
        id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title,
        summary,
        automated: Boolean(options?.automated),
        actionLabel: options?.actionLabel,
        onAction: options?.onAction,
      };
      setToasts((prev) => [notice, ...prev].slice(0, 3));
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== notice.id));
      }, options?.durationMs ?? 5000);
    },
    []
  );

  const buildCurrentItemMap = useCallback((): Map<string, WorkspaceItem> => {
    const map = new Map<string, WorkspaceItem>();
    for (const cardItem of boardStateToItems(boardRef.current)) {
      map.set(cardItem.id, cardItem);
    }
    for (const extra of extraItemsRef.current) {
      if (extra.type !== 'card') {
        map.set(extra.id, extra);
      }
    }
    return map;
  }, []);

  const confirmOutboxOnServer = useCallback(async (activeUid: string) => {
    if (confirmInFlightRef.current) {
      return confirmInFlightRef.current;
    }

    const run = (async () => {
      if (pendingConfirmationRevsRef.current.size === 0) {
        setAwaitingServerConfirm(false);
        return;
      }
      setAwaitingServerConfirm(true);
      try {
        while (pendingConfirmationRevsRef.current.size > 0) {
          if (uidRef.current !== activeUid) return;
          const snapshot = Array.from(
            pendingConfirmationRevsRef.current.entries()
          );
          const status = await waitForServerConfirmationWithOfflineRace();
          if (uidRef.current !== activeUid) return;

          if (status === 'offline') {
            return;
          }

          const keysToDelete: string[] = [];
          for (const [key, flushedRev] of snapshot) {
            const currentOutbox = outboxMapRef.current.get(key);
            if (!currentOutbox || currentOutbox.revision === flushedRev) {
              if (currentOutbox) {
                outboxMapRef.current.delete(key);
                keysToDelete.push(key);
              }
              pendingConfirmationRevsRef.current.delete(key);
            } else {
              // Newer edit occurred while waiting; remove old pending rev only if already overwritten in pendingConfirmationRevsRef
              if (pendingConfirmationRevsRef.current.get(key) === flushedRev) {
                pendingConfirmationRevsRef.current.delete(key);
              }
            }
          }

          if (keysToDelete.length > 0) {
            syncOutboxDerivedState();
            await queueOutboxIdbOp(() =>
              indexedDbOutboxStorage.deleteKeys(keysToDelete)
            );
          }
          setLastSuccessfulSaveAt(Date.now());
          if (
            outboxMapRef.current.size === 0 &&
            couldNotSaveMapRef.current.size === 0
          ) {
            setLastWriteErrorReason(null);
          }
        }
      } catch (err) {
        const classified = classifyFirestoreSaveError(err);
        if (classified.reason !== 'Offline') {
          setLastWriteErrorReason(classified.reason);
        }
      } finally {
        confirmInFlightRef.current = null;
        if (pendingConfirmationRevsRef.current.size === 0) {
          setAwaitingServerConfirm(false);
        }
      }
    })();

    confirmInFlightRef.current = run;
    await run;
  }, [queueOutboxIdbOp, syncOutboxDerivedState]);

  const flushDirtyItemsAndMeta = useCallback(async () => {
    const activeUid = uidRef.current;
    if (!activeUid) return;

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    if (flushInFlightRef.current) {
      await flushInFlightRef.current;
    }

    await outboxWriteChainRef.current;

    const itemIds = Array.from(pendingItemIdsRef.current);
    const deleteIds = Array.from(deletedItemIdsRef.current);
    const writeMeta = pendingBoardMetaRef.current;
    const settingsEntries = Array.from(pendingSettingsRef.current.entries());

    if (
      itemIds.length === 0 &&
      deleteIds.length === 0 &&
      !writeMeta &&
      settingsEntries.length === 0
    ) {
      if (pendingConfirmationRevsRef.current.size > 0) {
        await confirmOutboxOnServer(activeUid);
      }
      refreshPendingFlag();
      return;
    }

    pendingItemIdsRef.current.clear();
    deletedItemIdsRef.current.clear();
    pendingBoardMetaRef.current = false;
    pendingSettingsRef.current.clear();
    refreshPendingFlag();

    const currentItemMap = buildCurrentItemMap();
    const itemsToWrite: WorkspaceItem[] = [];
    const flushedItemRevs = new Map<string, number>();

    for (const id of itemIds) {
      const found = currentItemMap.get(id);
      if (found) {
        itemsToWrite.push(found);
        const key = makeOutboxKey(activeUid, id);
        const rec = outboxMapRef.current.get(key);
        if (rec) {
          flushedItemRevs.set(key, rec.revision);
        }
      }
    }

    const flushedDeleteRevs = new Map<string, number>();
    for (const delId of deleteIds) {
      const cleanId = sanitizeDocId(delId, 'item');
      const key = makeOutboxKey(activeUid, cleanId);
      const rec = outboxMapRef.current.get(key);
      if (rec) {
        flushedDeleteRevs.set(key, rec.revision);
      }
    }

    const settingsToWrite: Array<{ key: string; value: unknown }> = [];
    let flushedMetaRev: number | undefined;
    if (writeMeta) {
      const meta = extractBoardMeta(boardRef.current);
      const metaHash = stableSerialize(meta);
      if (lastSavedBoardMetaHashRef.current !== metaHash) {
        settingsToWrite.push({ key: SETTING_BOARD_META, value: meta });
        const metaKey = makeOutboxKey(activeUid, BOARD_META_OUTBOX_ID);
        flushedMetaRev = outboxMapRef.current.get(metaKey)?.revision;
      }
    }
    for (const [key, value] of settingsEntries) {
      settingsToWrite.push({ key, value });
    }

    if (
      itemsToWrite.length === 0 &&
      deleteIds.length === 0 &&
      settingsToWrite.length === 0
    ) {
      // Check if any outbox entries matched remote identically and can be cleared after server confirmation
      if (pendingConfirmationRevsRef.current.size > 0) {
        await confirmOutboxOnServer(activeUid);
      }
      return;
    }

    const run = (async () => {
      setIsFlushingWrites(true);
      try {
        const result = await commitWorkspaceChangesWithFallback(activeUid, {
          itemsToWrite,
          itemIdsToDelete: deleteIds,
          settingsToWrite,
          knownItemMeta: knownItemMetaRef.current,
        });

        // Only advance confirmed knownItemMeta after waitForServerConfirmation resolves;
        // keep a local copy so type transitions know previous type safely
        const succeededItemSet = new Set(result.succeededItemIds);
        const succeededDelSet = new Set(result.succeededDeleteIds);
        const permanentFailedIds = new Set(
          result.permanentItemFailures.map((f) => f.item.id)
        );
        const retryableIdSet = new Set(result.retryableItemIds);
        const errorOutboxUpdates: OutboxRecord[] = [];
        let couldNotSaveChanged = false;
        const now = Date.now();

        for (const item of itemsToWrite) {
          if (
            !permanentFailedIds.has(item.id) &&
            !retryableIdSet.has(item.id) &&
            couldNotSaveMapRef.current.has(item.id)
          ) {
            couldNotSaveMapRef.current.delete(item.id);
            couldNotSaveChanged = true;
          }
        }
        for (const delId of result.succeededDeleteIds) {
          if (couldNotSaveMapRef.current.has(delId)) {
            couldNotSaveMapRef.current.delete(delId);
            couldNotSaveChanged = true;
          }
        }

        // Permanent failures MUST stay visible in memory AND in the IndexedDB outbox across reloads
        for (const fail of result.permanentItemFailures) {
          couldNotSaveMapRef.current.set(fail.item.id, {
            item: fail.item,
            code: fail.code,
            path: fail.path,
            reason: fail.reason,
            failedAt: fail.failedAt,
          });
          couldNotSaveChanged = true;
          const key = makeOutboxKey(activeUid, fail.item.id);
          const existingRec = outboxMapRef.current.get(key);
          const updatedRec: OutboxRecord = {
            key,
            uid: activeUid,
            id: fail.item.id,
            kind: 'upsert',
            item: fail.item,
            queuedAt: existingRec?.queuedAt ?? now,
            revision: existingRec?.revision ?? ++outboxRevisionRef.current,
            lastError: {
              code: fail.code,
              reason: fail.reason,
              retryable: false,
              path: fail.path,
              failedAt: fail.failedAt,
            },
          };
          outboxMapRef.current.set(key, updatedRec);
          errorOutboxUpdates.push(updatedRec);
          pendingConfirmationRevsRef.current.delete(key);
        }

        for (const retryFail of result.retryableItemFailures) {
          const key = makeOutboxKey(activeUid, retryFail.id);
          const existingRec = outboxMapRef.current.get(key);
          if (existingRec) {
            const updatedRec: OutboxRecord = {
              ...existingRec,
              lastError: {
                code: retryFail.code,
                reason: retryFail.reason,
                retryable: true,
                path: retryFail.path,
                failedAt: now,
              },
            };
            outboxMapRef.current.set(key, updatedRec);
            errorOutboxUpdates.push(updatedRec);
          }
          pendingConfirmationRevsRef.current.delete(key);
        }

        for (const retryDel of result.retryableDeleteFailures) {
          const key = makeOutboxKey(activeUid, retryDel.id);
          const existingRec = outboxMapRef.current.get(key);
          if (existingRec) {
            const updatedRec: OutboxRecord = {
              ...existingRec,
              lastError: {
                code: retryDel.code,
                reason: retryDel.reason,
                retryable: true,
                path: retryDel.path,
                failedAt: now,
              },
            };
            outboxMapRef.current.set(key, updatedRec);
            errorOutboxUpdates.push(updatedRec);
          }
          pendingConfirmationRevsRef.current.delete(key);
        }

        if (errorOutboxUpdates.length > 0) {
          syncOutboxDerivedState();
          await queueOutboxIdbOp(() =>
            indexedDbOutboxStorage.putMany(errorOutboxUpdates)
          );
        }

        if (couldNotSaveChanged) {
          syncCouldNotSaveState();
        }

        // Update error banner state from permanent or non-offline retryable errors
        if (result.permanentItemFailures.length > 0) {
          setLastWriteErrorReason(result.permanentItemFailures[0].reason);
        } else if (result.permanentSettingFailures.length > 0) {
          setLastWriteErrorReason(result.permanentSettingFailures[0].reason);
        } else if (
          result.firstRetryableError !== undefined &&
          (typeof navigator === 'undefined' || navigator.onLine !== false)
        ) {
          const classified = classifyFirestoreSaveError(
            result.firstRetryableError
          );
          if (classified.reason !== 'Offline') {
            setLastWriteErrorReason(classified.reason);
          }
        }

        // Track items/deletes/meta that succeeded in local SDK and now need server confirmation before removing from outbox
        for (const item of itemsToWrite) {
          if (
            !permanentFailedIds.has(item.id) &&
            !retryableIdSet.has(item.id)
          ) {
            const key = makeOutboxKey(activeUid, item.id);
            const rev = flushedItemRevs.get(key);
            if (rev !== undefined) {
              // If skipped only because remote matched knownHash OR written in succeededItemSet:
              pendingConfirmationRevsRef.current.set(key, rev);
            }
          }
        }
        for (const delId of result.succeededDeleteIds) {
          const key = makeOutboxKey(activeUid, delId);
          const rev = flushedDeleteRevs.get(key);
          if (rev !== undefined) {
            pendingConfirmationRevsRef.current.set(key, rev);
          }
        }
        const metaKey = makeOutboxKey(activeUid, BOARD_META_OUTBOX_ID);
        if (result.succeededSettingKeys.includes(SETTING_BOARD_META)) {
          lastSavedBoardMetaHashRef.current = stableSerialize(
            extractBoardMeta(boardRef.current)
          );
          remoteBoardMetaExistsRef.current = true;
          if (flushedMetaRev !== undefined) {
            pendingConfirmationRevsRef.current.set(metaKey, flushedMetaRev);
          }
        } else if (writeMeta && !result.retryableSettings.some((s) => s.key === SETTING_BOARD_META) && !result.permanentSettingFailures.some((s) => s.key === SETTING_BOARD_META)) {
          if (flushedMetaRev !== undefined) {
            pendingConfirmationRevsRef.current.set(metaKey, flushedMetaRev);
          }
        }

        // Advance knownItemMeta for items that were sent without failure (server wait runs below)
        if (succeededItemSet.size > 0 || succeededDelSet.size > 0) {
          knownItemMetaRef.current = result.nextKnownItemMeta;
        }

        // Re-queue ONLY retryable failures so offline/temporary errors retry automatically
        for (const retryItemId of result.retryableItemIds) {
          pendingItemIdsRef.current.add(retryItemId);
        }
        for (const retryDelId of result.retryableDeleteIds) {
          deletedItemIdsRef.current.add(retryDelId);
        }
        for (const retrySetting of result.retryableSettings) {
          if (retrySetting.key === SETTING_BOARD_META) {
            pendingBoardMetaRef.current = true;
          } else if (!pendingSettingsRef.current.has(retrySetting.key)) {
            pendingSettingsRef.current.set(retrySetting.key, retrySetting.value);
          }
        }
        refreshPendingFlag();

        if (result.firstRetryableError !== undefined) {
          const errObj =
            result.firstRetryableError instanceof Error
              ? result.firstRetryableError
              : new Error(String(result.firstRetryableError));
          onFirestoreErrorRef.current?.(errObj);
        }
      } catch (err) {
        // Fallback safety net if orchestration itself throws unexpectedly
        for (const item of itemsToWrite) {
          pendingItemIdsRef.current.add(item.id);
        }
        for (const delId of deleteIds) {
          deletedItemIdsRef.current.add(delId);
        }
        if (writeMeta) {
          pendingBoardMetaRef.current = true;
        }
        for (const [k, v] of settingsEntries) {
          if (!pendingSettingsRef.current.has(k)) {
            pendingSettingsRef.current.set(k, v);
          }
        }
        refreshPendingFlag();
        const classified = classifyFirestoreSaveError(err);
        if (classified.reason !== 'Offline') {
          setLastWriteErrorReason(classified.reason);
        }
        const errObj = err instanceof Error ? err : new Error(String(err));
        onFirestoreErrorRef.current?.(errObj);
      } finally {
        flushInFlightRef.current = null;
        setIsFlushingWrites(false);
      }

      if (pendingConfirmationRevsRef.current.size > 0) {
        await confirmOutboxOnServer(activeUid);
      }
    })();

    flushInFlightRef.current = run;
    await run;
  }, [
    buildCurrentItemMap,
    confirmOutboxOnServer,
    queueOutboxIdbOp,
    refreshPendingFlag,
    syncCouldNotSaveState,
    syncOutboxDerivedState,
  ]);

  const scheduleDebouncedFlush = useCallback(
    (immediate = false) => {
      refreshPendingFlag();
      if (!uidRef.current) return;
      if (immediate) {
        void flushDirtyItemsAndMeta();
        return;
      }
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void flushDirtyItemsAndMeta();
      }, DEBOUNCE_WRITE_MS);
    },
    [flushDirtyItemsAndMeta, refreshPendingFlag]
  );

  const flushAllPendingWrites = useCallback(async () => {
    await flushDirtyItemsAndMeta();
    if (eventBatcherRef.current) {
      try {
        await eventBatcherRef.current.flush();
      } catch (err) {
        onFirestoreErrorRef.current?.(
          err instanceof Error ? err : new Error(String(err))
        );
      }
    }
  }, [flushDirtyItemsAndMeta]);

  const runStartupStorageCheck = useCallback(async (activeUid: string) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }
    startupCheckDoneRef.current = true;
    const res = await runCloudStorageRoundTripCheck({
      uid: activeUid,
      email: userEmailRef.current,
      items: [],
      eventsCountFallback: eventsRef.current.length,
    });
    if (uidRef.current !== activeUid) return;
    if (!res.ok) {
      if (
        res.errorCode === 'unavailable' &&
        typeof navigator !== 'undefined' &&
        navigator.onLine === false
      ) {
        return;
      }
      setStartupCheckError({
        reason: res.errorReason || 'Cloud storage check failed',
        projectId: res.projectId,
        databaseId: res.databaseId,
      });
    } else {
      setStartupCheckError(null);
    }
  }, []);

  const runManualCloudCheck = useCallback(async (): Promise<CloudStorageCheckResult> => {
    const activeUid = uidRef.current ?? '';
    const allCurrentItems = [
      ...boardStateToItems(boardRef.current),
      ...extraItemsRef.current.filter((i) => i.type !== 'card'),
    ];
    const res = await runCloudStorageRoundTripCheck({
      uid: activeUid,
      email: userEmailRef.current,
      items: allCurrentItems,
      eventsCountFallback: eventsRef.current.length,
    });
    if (res.ok) {
      setStartupCheckError(null);
      if (
        outboxMapRef.current.size === 0 &&
        couldNotSaveMapRef.current.size === 0
      ) {
        setLastWriteErrorReason(null);
      }
    } else {
      setStartupCheckError({
        reason: res.errorReason || 'Cloud storage check failed',
        projectId: res.projectId,
        databaseId: res.databaseId,
      });
    }
    return res;
  }, []);

  const retrySyncNow = useCallback(async () => {
    const activeUid = uidRef.current;
    if (!activeUid) return;

    if (startupCheckError) {
      await runStartupStorageCheck(activeUid);
    }

    // Re-queue everything currently in the outbox (including previously rejected items)
    for (const rec of outboxMapRef.current.values()) {
      if (rec.kind === 'upsert' && rec.item) {
        pendingItemIdsRef.current.add(rec.id);
      } else if (rec.kind === 'delete') {
        deletedItemIdsRef.current.add(rec.id);
      } else if (rec.kind === 'board_meta') {
        pendingBoardMetaRef.current = true;
      }
    }
    setLastWriteErrorReason(null);
    refreshPendingFlag();
    await flushAllPendingWrites();
  }, [
    flushAllPendingWrites,
    refreshPendingFlag,
    runStartupStorageCheck,
    startupCheckError,
  ]);

  const discardOutboxItem = useCallback(
    async (itemId: string) => {
      const activeUid = uidRef.current;
      if (!activeUid) return;
      const key = makeOutboxKey(activeUid, itemId);
      outboxMapRef.current.delete(key);
      pendingConfirmationRevsRef.current.delete(key);
      pendingItemIdsRef.current.delete(itemId);
      deletedItemIdsRef.current.delete(itemId);
      if (couldNotSaveMapRef.current.delete(itemId)) {
        syncCouldNotSaveState();
      }
      if (couldNotSaveMapRef.current.size === 0 && outboxMapRef.current.size === 0) {
        setLastWriteErrorReason(null);
      }
      syncOutboxDerivedState();
      refreshPendingFlag();
      await queueOutboxIdbOp(() => indexedDbOutboxStorage.deleteKeys([key]));
    },
    [
      queueOutboxIdbOp,
      refreshPendingFlag,
      syncCouldNotSaveState,
      syncOutboxDerivedState,
    ]
  );

  // Track browser online / offline transitions and retry queued writes on reconnect
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      const activeUid = uidRef.current;
      if (activeUid) {
        if (!startupCheckDoneRef.current) {
          void runStartupStorageCheck(activeUid);
        }
        // Re-enqueue any non-permanently-failed outbox entries on reconnect
        for (const rec of outboxMapRef.current.values()) {
          if (rec.lastError && !rec.lastError.retryable) continue;
          if (rec.kind === 'upsert') pendingItemIdsRef.current.add(rec.id);
          else if (rec.kind === 'delete') deletedItemIdsRef.current.add(rec.id);
          else if (rec.kind === 'board_meta') pendingBoardMetaRef.current = true;
        }
        refreshPendingFlag();
        if (
          pendingItemIdsRef.current.size > 0 ||
          deletedItemIdsRef.current.size > 0 ||
          pendingBoardMetaRef.current ||
          pendingSettingsRef.current.size > 0 ||
          pendingConfirmationRevsRef.current.size > 0
        ) {
          void flushDirtyItemsAndMeta();
        }
        if (eventBatcherRef.current?.hasPending()) {
          void eventBatcherRef.current.flush().catch(() => {});
        }
      }
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [flushDirtyItemsAndMeta, refreshPendingFlag, runStartupStorageCheck]);

  // Flush queued writes & activity events when tab becomes hidden or page unloads
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushAllPendingWrites();
      }
    };
    const onPageHide = () => {
      void flushAllPendingWrites();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [flushAllPendingWrites]);

  // Warn before closing or reloading if any unsaved or unconfirmed outbox items exist
  useEffect(() => {
    const hasUnsavedWork =
      outboxCount > 0 ||
      localPendingOpsCount > 0 ||
      eventPendingOpsCount > 0 ||
      isFlushingWrites ||
      awaitingServerConfirm;
    if (!hasUnsavedWork || typeof window === 'undefined') return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [
    awaitingServerConfirm,
    eventPendingOpsCount,
    isFlushingWrites,
    localPendingOpsCount,
    outboxCount,
  ]);

  const reconcileWorkspaceFromRemote = useCallback(
    (opts?: { allowBeforeRemoteLoad?: boolean }) => {
      const remoteReady = itemsLoadedRef.current && settingsLoadedRef.current;
      if (!remoteReady && !opts?.allowBeforeRemoteLoad) return;

      const remoteItems = remoteItemsRef.current;
      const remoteSettings = remoteSettingsRef.current;
      const hasRemoteBoardMeta =
        remoteSettings[SETTING_BOARD_META] &&
        typeof remoteSettings[SETTING_BOARD_META] === 'object';

      const outboxRecords = Array.from(outboxMapRef.current.values());

      // Fresh brand-new user with zero remote data AND zero local outbox/pending items:
      // Keep starter board in memory WITHOUT writing anything to Firestore until user edits.
      if (
        remoteReady &&
        remoteItems.length === 0 &&
        !hasRemoteBoardMeta &&
        outboxRecords.length === 0 &&
        pendingItemIdsRef.current.size === 0 &&
        deletedItemIdsRef.current.size === 0 &&
        couldNotSaveMapRef.current.size === 0
      ) {
        const starter = createInitialBoardState();
        setBoard(starter);
        boardRef.current = starter;
        setExtraItems([]);
        extraItemsRef.current = [];
        setIsHydrated(true);
        return;
      }

      const localMap = buildCurrentItemMap();
      const baseRemoteMeta = hasRemoteBoardMeta
        ? (remoteSettings[SETTING_BOARD_META] as BoardMetaSettings)
        : null;

      // Merge remote items with durable outbox items first
      const outboxMerged = mergeRemoteWithOutbox({
        remoteItems,
        remoteBoardMeta: baseRemoteMeta,
        outboxRecords,
      });

      const mergedMap = new Map<string, WorkspaceItem>();
      for (const item of outboxMerged.items) {
        if (deletedItemIdsRef.current.has(item.id)) continue;
        mergedMap.set(item.id, item);
      }

      for (const dirtyId of pendingItemIdsRef.current) {
        if (deletedItemIdsRef.current.has(dirtyId)) continue;
        const localItem = localMap.get(dirtyId);
        if (localItem) {
          mergedMap.set(dirtyId, localItem);
        }
      }

      for (const failedId of couldNotSaveMapRef.current.keys()) {
        if (deletedItemIdsRef.current.has(failedId)) continue;
        const localItem =
          localMap.get(failedId) ?? couldNotSaveMapRef.current.get(failedId)?.item;
        if (localItem) {
          mergedMap.set(failedId, localItem);
        }
      }

      // When outbox is restored before remote snapshot arrives, merge onto current board/extraItems so existing cards don't flash away
      if (!remoteReady) {
        for (const existing of localMap.values()) {
          if (!mergedMap.has(existing.id) && !deletedItemIdsRef.current.has(existing.id)) {
            mergedMap.set(existing.id, existing);
          }
        }
      }

      const mergedItems = Array.from(mergedMap.values());
      const metaToUse = pendingBoardMetaRef.current
        ? extractBoardMeta(boardRef.current)
        : outboxMerged.boardMeta ?? extractBoardMeta(createInitialBoardState());

      const nextBoard = buildBoardFromItemsAndMeta(mergedItems, metaToUse);
      const nextExtra = mergedItems.filter((i) => i.type !== 'card');

      setBoard(nextBoard);
      boardRef.current = nextBoard;
      setExtraItems(nextExtra);
      extraItemsRef.current = nextExtra;
      if (remoteReady) {
        setIsHydrated(true);
      }
    },
    [buildCurrentItemMap]
  );

  const reconcileEventsFromRemote = useCallback(() => {
    const remote = remoteEventsRef.current;
    const merged = new Map<string, ActivityEvent>();
    for (const evt of remote) {
      if (!localDeletedEventIdsRef.current.has(evt.id)) {
        merged.set(evt.id, evt);
      }
    }
    for (const [id, evt] of localOptimisticEventsRef.current.entries()) {
      if (!localDeletedEventIdsRef.current.has(id)) {
        merged.set(id, evt);
      }
    }
    const sorted = Array.from(merged.values()).sort(
      (a, b) => b.timestamp - a.timestamp
    );
    setEvents(sorted);

    // Derive in-memory trackingSince if settings doesn't have an explicit one (never writes on load)
    const remoteSince = remoteSettingsRef.current[SETTING_TRACKING_SINCE];
    if (typeof remoteSince === 'string' && remoteSince) {
      setTrackingSince(remoteSince);
    } else if (sorted.length > 0) {
      const earliest = sorted[sorted.length - 1];
      setTrackingSince(
        earliest.dateIso || toLocalIsoDate(new Date(earliest.timestamp))
      );
    } else {
      setTrackingSince(getTodayIso());
    }
  }, []);

  // Load outbox, run startup round-trip check, and subscribe to user's Firestore collections
  useEffect(() => {
    let cancelled = false;

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (waitingBannerTimerRef.current !== null) {
      window.clearTimeout(waitingBannerTimerRef.current);
      waitingBannerTimerRef.current = null;
    }
    eventBatcherRef.current?.dispose();
    eventBatcherRef.current = null;

    knownItemMetaRef.current.clear();
    remoteBoardMetaExistsRef.current = false;
    remoteItemCountRef.current = 0;
    lastSavedBoardMetaHashRef.current = null;
    couldNotSaveMapRef.current.clear();
    outboxMapRef.current.clear();
    pendingConfirmationRevsRef.current.clear();
    startupCheckDoneRef.current = false;
    outboxLoadedRef.current = false;

    setCouldNotSaveItems([]);
    setOutboxCount(0);
    setOutboxItems([]);
    setUnsyncedItemIds(new Set());
    setShowWaitingBanner(false);
    setLastWriteErrorReason(null);
    setStartupCheckError(null);
    setAwaitingServerConfirm(false);
    setWorkspaceCounts({ items: 0, settings: 0, events: 0 });
    pendingItemIdsRef.current.clear();
    deletedItemIdsRef.current.clear();
    pendingBoardMetaRef.current = false;
    pendingSettingsRef.current.clear();
    localOptimisticEventsRef.current.clear();
    localDeletedEventIdsRef.current.clear();
    remoteItemsRef.current = [];
    remoteSettingsRef.current = {};
    remoteEventsRef.current = [];
    itemsLoadedRef.current = false;
    settingsLoadedRef.current = false;
    eventsLoadedRef.current = false;
    undoStackRef.current = [];
    redoStackRef.current = [];

    setLocalPendingOpsCount(0);
    setEventPendingOpsCount(0);
    setHasPendingLocalWrites(false);
    setHasPendingSnapshotWrites(false);
    setHasPendingEventWrites(false);
    setRemoteAppearance(null);
    setRemoteFocusTimer(null);
    setRemoteCloudMigrationDone(null);
    setCustomSettings({});
    setIsRemoteSettingsHydrated(false);

    if (!uid) {
      const fresh = createInitialBoardState();
      setBoard(fresh);
      boardRef.current = fresh;
      setExtraItems([]);
      extraItemsRef.current = [];
      setEvents([]);
      setSavedViews([]);
      savedViewsRef.current = [];
      setActorName('Alex Mercer');
      setTrackingSince(getTodayIso());
      setIsHydrated(false);
      return;
    }

    setIsHydrated(false);

    // 1. Load any unsynced or previously rejected items from IndexedDB outbox immediately on startup
    void indexedDbOutboxStorage.loadAll(uid).then((records) => {
      if (cancelled || uidRef.current !== uid) return;
      outboxLoadedRef.current = true;

      let retryableCount = 0;
      let firstErrorReason: string | null = null;

      for (const rec of records) {
        outboxRevisionRef.current = Math.max(
          outboxRevisionRef.current,
          rec.revision || 1
        );
        outboxMapRef.current.set(rec.key, rec);

        if (rec.lastError && !rec.lastError.retryable) {
          if (rec.kind === 'upsert' && rec.item) {
            couldNotSaveMapRef.current.set(rec.id, {
              item: rec.item,
              code: rec.lastError.code,
              path: rec.lastError.path,
              reason: rec.lastError.reason,
              failedAt: rec.lastError.failedAt,
            });
          }
          if (!firstErrorReason) {
            firstErrorReason = rec.lastError.reason;
          }
        } else {
          retryableCount += 1;
          if (rec.kind === 'upsert') {
            pendingItemIdsRef.current.add(rec.id);
          } else if (rec.kind === 'delete') {
            deletedItemIdsRef.current.add(rec.id);
          } else if (rec.kind === 'board_meta') {
            pendingBoardMetaRef.current = true;
          }
        }
      }

      if (records.length > 0) {
        setShowWaitingBanner(true);
      }
      if (firstErrorReason) {
        setLastWriteErrorReason(firstErrorReason);
      }
      syncOutboxDerivedState();
      syncCouldNotSaveState();
      refreshPendingFlag();
      reconcileWorkspaceFromRemote({ allowBeforeRemoteLoad: true });

      if (retryableCount > 0) {
        void flushDirtyItemsAndMeta();
      }
    });

    // 2. Run startup server round-trip check
    void runStartupStorageCheck(uid);

    const batcher = new ActivityEventBatcher(uid, (dirty) => {
      setHasPendingEventWrites(dirty);
      setEventPendingOpsCount(batcher.pendingCount());
      if (!dirty) {
        localOptimisticEventsRef.current.clear();
        localDeletedEventIdsRef.current.clear();
      }
    });
    eventBatcherRef.current = batcher;

    let itemPending = false;
    let settingPending = false;
    let eventPending = false;
    const syncSnapshotPending = () => {
      setHasPendingSnapshotWrites(itemPending || settingPending || eventPending);
    };

    const unsub = subscribeUserWorkspace(uid, {
      onItemsSnapshot: (incomingItems, meta) => {
        itemPending = meta.hasPendingWrites;
        syncSnapshotPending();
        itemsLoadedRef.current = true;
        remoteItemsRef.current = incomingItems;
        remoteItemCountRef.current = incomingItems.length;
        setWorkspaceCounts((prev) => ({
          ...prev,
          items: meta.docCount,
        }));

        // Only update knownItemMetaRef from server-confirmed items (!meta.hasPendingWrites)
        // so optimistic local-cache writes never mask pending outbox retries.
        if (!meta.hasPendingWrites) {
          const nextKnown = new Map<string, KnownItemMeta>();
          for (const item of incomingItems) {
            nextKnown.set(item.id, {
              type: item.type,
              createdAt: item.createdAt,
              hash: stableSerialize(item),
            });
          }
          knownItemMetaRef.current = nextKnown;
        }

        reconcileWorkspaceFromRemote();
      },
      onSettingsSnapshot: (incomingSettings, meta) => {
        settingPending = meta.hasPendingWrites;
        syncSnapshotPending();
        settingsLoadedRef.current = true;
        remoteSettingsRef.current = incomingSettings;
        setIsRemoteSettingsHydrated(true);
        setWorkspaceCounts((prev) => ({
          ...prev,
          settings: meta.docCount,
        }));

        const rawMeta = incomingSettings[SETTING_BOARD_META];
        remoteBoardMetaExistsRef.current = Boolean(
          rawMeta && typeof rawMeta === 'object'
        );
        if (rawMeta && typeof rawMeta === 'object' && !meta.hasPendingWrites) {
          lastSavedBoardMetaHashRef.current = stableSerialize(rawMeta);
        }

        const appVal = incomingSettings[SETTING_APPEARANCE];
        setRemoteAppearance(
          appVal && typeof appVal === 'object'
            ? (appVal as Partial<AppearanceSettings>)
            : null
        );

        if (!pendingSettingsRef.current.has(SETTING_SAVED_VIEWS)) {
          const sv = incomingSettings[SETTING_SAVED_VIEWS];
          const nextSv = Array.isArray(sv) ? (sv as SavedView[]) : [];
          savedViewsRef.current = nextSv;
          setSavedViews(nextSv);
        }

        if (!pendingSettingsRef.current.has(SETTING_ACTOR_NAME)) {
          const an = incomingSettings[SETTING_ACTOR_NAME];
          setActorName(
            typeof an === 'string' && an.trim() ? an.trim() : 'Alex Mercer'
          );
        }

        if (!pendingSettingsRef.current.has(SETTING_STUDY_DAILY_COUNTS)) {
          const ledger = incomingSettings[SETTING_STUDY_DAILY_COUNTS] as
            | StudyDailyLedger
            | undefined;
          const normLedger = normalizeDailyLedger(
            ledger ?? null,
            getTodayIso()
          );
          studyDailyLedgerRef.current = normLedger;
          setStudyDailyLedger(normLedger);
        }

        if (!pendingSettingsRef.current.has(SETTING_FOCUS_TIMER)) {
          const ft = incomingSettings[SETTING_FOCUS_TIMER] as
            | FocusTimerSessionState
            | null
            | undefined;
          setRemoteFocusTimer(ft ?? null);
        }

        const mig = incomingSettings[SETTING_CLOUD_MIGRATION] as
          | { completedAt?: number }
          | undefined;
        setRemoteCloudMigrationDone(Boolean(mig && mig.completedAt));

        const since = incomingSettings[SETTING_TRACKING_SINCE];
        if (typeof since === 'string' && since) {
          setTrackingSince(since);
        }

        setCustomSettings((prevCustom) => {
          const nextCustom: Record<string, unknown> = { ...incomingSettings };
          for (const pKey of pendingSettingsRef.current.keys()) {
            if (Object.prototype.hasOwnProperty.call(prevCustom, pKey)) {
              nextCustom[pKey] = prevCustom[pKey];
            }
          }
          return nextCustom;
        });

        reconcileWorkspaceFromRemote();
        reconcileEventsFromRemote();
      },
      onEventsSnapshot: (incomingEvents, meta) => {
        eventPending = meta.hasPendingWrites;
        syncSnapshotPending();
        eventsLoadedRef.current = true;
        remoteEventsRef.current = incomingEvents;
        setWorkspaceCounts((prev) => ({
          ...prev,
          events: meta.docCount,
        }));
        reconcileEventsFromRemote();
      },
      onError: (err) => {
        const classified = classifyFirestoreSaveError(err);
        if (classified.reason !== 'Offline') {
          setLastWriteErrorReason(classified.reason);
        }
        onFirestoreErrorRef.current?.(err);
      },
    });

    return () => {
      cancelled = true;
      unsub();
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (waitingBannerTimerRef.current !== null) {
        window.clearTimeout(waitingBannerTimerRef.current);
        waitingBannerTimerRef.current = null;
      }
      batcher.dispose();
    };
  }, [
    flushDirtyItemsAndMeta,
    reconcileEventsFromRemote,
    reconcileWorkspaceFromRemote,
    refreshPendingFlag,
    runStartupStorageCheck,
    syncCouldNotSaveState,
    syncOutboxDerivedState,
    uid,
  ]);

  const queueStarterSeedIfFirstMutation = useCallback(
    (nextBoard: BoardState) => {
      if (
        remoteItemCountRef.current === 0 &&
        !remoteBoardMetaExistsRef.current
      ) {
        pendingBoardMetaRef.current = true;
        const starterItems = boardStateToItems(nextBoard);
        for (const item of starterItems) {
          pendingItemIdsRef.current.add(item.id);
        }
        enqueueOutboxMutations({
          upserts: starterItems,
          boardMeta: extractBoardMeta(nextBoard),
        });
      }
    },
    [enqueueOutboxMutations]
  );

  const markBoardDiffDirty = useCallback(
    (prevBoard: BoardState, nextBoard: BoardState, immediate = false) => {
      const prevItems = new Map(
        boardStateToItems(prevBoard).map((i) => [i.id, stableSerialize(i)])
      );
      const nextItems = boardStateToItems(nextBoard);
      const nextIds = new Set(nextItems.map((i) => i.id));
      let couldNotSaveChanged = false;
      let hasNewItem = false;

      const upserts: WorkspaceItem[] = [];
      const deletes: string[] = [];

      for (const item of nextItems) {
        const hash = stableSerialize(item);
        const knownHash = knownItemMetaRef.current.get(item.id)?.hash;
        if (prevItems.get(item.id) !== hash || knownHash !== hash) {
          if (!prevItems.has(item.id) && !knownItemMetaRef.current.has(item.id)) {
            hasNewItem = true;
          }
          deletedItemIdsRef.current.delete(item.id);
          pendingItemIdsRef.current.add(item.id);
          upserts.push(item);
        }
      }

      for (const prevId of prevItems.keys()) {
        if (!nextIds.has(prevId)) {
          pendingItemIdsRef.current.delete(prevId);
          if (couldNotSaveMapRef.current.delete(prevId)) {
            couldNotSaveChanged = true;
          }
          if (knownItemMetaRef.current.has(prevId)) {
            deletedItemIdsRef.current.add(prevId);
          }
          deletes.push(prevId);
        }
      }

      if (couldNotSaveChanged) {
        syncCouldNotSaveState();
      }

      const nextMeta = extractBoardMeta(nextBoard);
      const prevMetaHash = stableSerialize(extractBoardMeta(prevBoard));
      const nextMetaHash = stableSerialize(nextMeta);
      let metaToQueue: BoardMetaSettings | null = null;
      if (
        prevMetaHash !== nextMetaHash ||
        !remoteBoardMetaExistsRef.current ||
        lastSavedBoardMetaHashRef.current !== nextMetaHash
      ) {
        pendingBoardMetaRef.current = true;
        metaToQueue = nextMeta;
      }

      if (upserts.length > 0 || deletes.length > 0 || metaToQueue) {
        enqueueOutboxMutations({
          upserts,
          deleteIds: deletes,
          boardMeta: metaToQueue,
        });
      }

      queueStarterSeedIfFirstMutation(nextBoard);
      scheduleDebouncedFlush(immediate || hasNewItem);
    },
    [
      enqueueOutboxMutations,
      queueStarterSeedIfFirstMutation,
      scheduleDebouncedFlush,
      syncCouldNotSaveState,
    ]
  );

  const pushUndoSnapshot = useCallback(() => {
    undoStackRef.current.push({
      board: boardRef.current,
      extraItems: extraItemsRef.current,
    });
    if (undoStackRef.current.length > MAX_HISTORY) {
      undoStackRef.current.shift();
    }
    redoStackRef.current = [];
    setHistoryVersion((v) => v + 1);
  }, []);

  const updateSavedViews = useCallback(
    (updater: SavedView[] | ((prev: SavedView[]) => SavedView[])) => {
      const next =
        typeof updater === 'function' ? updater(savedViewsRef.current) : updater;
      savedViewsRef.current = next;
      setSavedViews(next);
      pendingSettingsRef.current.set(SETTING_SAVED_VIEWS, next);
      scheduleDebouncedFlush(true);
    },
    [scheduleDebouncedFlush]
  );

  const updateActorName = useCallback(
    (nextName: string) => {
      const trimmed = nextName.trim() || 'Alex Mercer';
      setActorName(trimmed);
      pendingSettingsRef.current.set(SETTING_ACTOR_NAME, trimmed);
      scheduleDebouncedFlush(false);
    },
    [scheduleDebouncedFlush]
  );

  const updateCustomSetting = useCallback(
    (rawKey: string, value: unknown, immediate = true) => {
      const safeKey = sanitizeDocId(rawKey);
      if (!safeKey) return;
      setCustomSettings((prev) => ({ ...prev, [safeKey]: value }));
      pendingSettingsRef.current.set(safeKey, value);
      scheduleDebouncedFlush(immediate);
    },
    [scheduleDebouncedFlush]
  );

  const persistFocusTimerSession = useCallback(
    (next: FocusTimerSessionState | null) => {
      setRemoteFocusTimer(next);
      if (!uidRef.current) return;
      void setSettingDoc(uidRef.current, SETTING_FOCUS_TIMER, next).catch(
        (err) => {
          onFirestoreErrorRef.current?.(
            err instanceof Error ? err : new Error(String(err))
          );
        }
      );
    },
    []
  );

  const appendActivityEvents = useCallback((newEvents: ActivityEvent[]) => {
    if (newEvents.length === 0) return;
    for (const evt of newEvents) {
      localDeletedEventIdsRef.current.delete(evt.id);
      localOptimisticEventsRef.current.set(evt.id, evt);
    }
    setEvents((prev) => {
      const incomingIds = new Set(newEvents.map((e) => e.id));
      return [...newEvents, ...prev.filter((e) => !incomingIds.has(e.id))].sort(
        (a, b) => b.timestamp - a.timestamp
      );
    });
    eventBatcherRef.current?.enqueueUpsert(newEvents);
  }, []);

  const applySnapshotDiffForUndoRedo = useCallback(
    (
      prevBoard: BoardState,
      prevExtra: WorkspaceItem[],
      nextBoard: BoardState,
      nextExtra: WorkspaceItem[]
    ) => {
      const prevIds = new Set<string>([
        ...prevBoard.tasks.map((t) => t.id),
        ...prevExtra.map((i) => i.id),
      ]);
      const nextItemsMap = new Map<string, WorkspaceItem>();
      for (const item of boardStateToItems(nextBoard)) {
        nextItemsMap.set(item.id, item);
      }
      for (const item of nextExtra) {
        if (item.type !== 'card') nextItemsMap.set(item.id, item);
      }

      const upserts: WorkspaceItem[] = [];
      const deletes: string[] = [];
      let hasNewItem = false;
      let couldNotSaveChanged = false;

      for (const [id, item] of nextItemsMap.entries()) {
        const hash = stableSerialize(item);
        if (knownItemMetaRef.current.get(id)?.hash !== hash) {
          if (!prevIds.has(id) && !knownItemMetaRef.current.has(id)) {
            hasNewItem = true;
          }
          deletedItemIdsRef.current.delete(id);
          pendingItemIdsRef.current.add(id);
          upserts.push(item);
        }
      }
      for (const prevId of prevIds) {
        if (!nextItemsMap.has(prevId)) {
          pendingItemIdsRef.current.delete(prevId);
          if (couldNotSaveMapRef.current.delete(prevId)) {
            couldNotSaveChanged = true;
          }
          if (knownItemMetaRef.current.has(prevId)) {
            deletedItemIdsRef.current.add(prevId);
          }
          deletes.push(prevId);
        }
      }
      if (couldNotSaveChanged) {
        syncCouldNotSaveState();
      }
      const meta = extractBoardMeta(nextBoard);
      pendingBoardMetaRef.current = true;
      enqueueOutboxMutations({
        upserts,
        deleteIds: deletes,
        boardMeta: meta,
      });
      scheduleDebouncedFlush(hasNewItem);
    },
    [enqueueOutboxMutations, scheduleDebouncedFlush, syncCouldNotSaveState]
  );

  const undo = useCallback(() => {
    const previous = undoStackRef.current.pop();
    if (!previous) return;
    const curBoard = boardRef.current;
    const curExtra = extraItemsRef.current;

    redoStackRef.current.push({
      board: curBoard,
      extraItems: curExtra,
    });
    if (redoStackRef.current.length > MAX_HISTORY) {
      redoStackRef.current.shift();
    }
    setHistoryVersion((v) => v + 1);

    const normalized = normalizeBoard(previous.board);
    setBoard(normalized);
    boardRef.current = normalized;
    setExtraItems(previous.extraItems);
    extraItemsRef.current = previous.extraItems;
    applySnapshotDiffForUndoRedo(
      curBoard,
      curExtra,
      normalized,
      previous.extraItems
    );

    notifyToast('Undid last change', 'Restored previous workspace state', {
      actionLabel: 'Redo',
      durationMs: 6000,
      onAction: () => {
        const nextState = redoStackRef.current.pop();
        if (!nextState) return;
        const beforeRedoBoard = boardRef.current;
        const beforeRedoExtra = extraItemsRef.current;
        undoStackRef.current.push({
          board: beforeRedoBoard,
          extraItems: beforeRedoExtra,
        });
        setHistoryVersion((v) => v + 1);
        const normNext = normalizeBoard(nextState.board);
        setBoard(normNext);
        boardRef.current = normNext;
        setExtraItems(nextState.extraItems);
        extraItemsRef.current = nextState.extraItems;
        applySnapshotDiffForUndoRedo(
          beforeRedoBoard,
          beforeRedoExtra,
          normNext,
          nextState.extraItems
        );
      },
    });
  }, [applySnapshotDiffForUndoRedo, notifyToast]);

  const redo = useCallback(() => {
    const nextState = redoStackRef.current.pop();
    if (!nextState) return;
    const curBoard = boardRef.current;
    const curExtra = extraItemsRef.current;

    undoStackRef.current.push({
      board: curBoard,
      extraItems: curExtra,
    });
    if (undoStackRef.current.length > MAX_HISTORY) {
      undoStackRef.current.shift();
    }
    setHistoryVersion((v) => v + 1);

    const normalized = normalizeBoard(nextState.board);
    setBoard(normalized);
    boardRef.current = normalized;
    setExtraItems(nextState.extraItems);
    extraItemsRef.current = nextState.extraItems;
    applySnapshotDiffForUndoRedo(
      curBoard,
      curExtra,
      normalized,
      nextState.extraItems
    );

    notifyToast('Redid change', 'Reapplied undone state', {
      actionLabel: 'Undo',
      durationMs: 6000,
      onAction: undo,
    });
  }, [applySnapshotDiffForUndoRedo, notifyToast, undo]);

  const pushToasts = useCallback(
    (autoSourceEvents?: TransitionEvent[]) => {
      if (!autoSourceEvents || autoSourceEvents.length === 0) return;
      const autoEvents = autoSourceEvents.filter((e) => e.automated);
      if (autoEvents.length === 0) return;

      const newNotices: ToastNotice[] = autoEvents.map((e) => ({
        id: e.id,
        title: e.ruleName ? `Automation: ${e.ruleName}` : e.taskTitle,
        summary: `${e.taskTitle}: ${e.summary}`,
        automated: true,
        actionLabel: e.undoSnapshot ? 'Undo' : undefined,
        onAction: e.undoSnapshot
          ? () => {
              const msg: ClientWsMessage = {
                type: 'event:undo',
                eventId: e.id,
                actorName: actorNameRef.current,
              };
              const prevB = boardRef.current;
              const { board: next } = applyBoardMessage(prevB, msg);
              const norm = normalizeBoard(next);
              setBoard(norm);
              boardRef.current = norm;
              markBoardDiffDirty(prevB, norm, true);
            }
          : undefined,
      }));

      setToasts((prev) => [...newNotices, ...prev].slice(0, 3));
      newNotices.forEach((notice) => {
        window.setTimeout(() => {
          setToasts((prev) => prev.filter((item) => item.id !== notice.id));
        }, 5000);
      });
    },
    [markBoardDiffDirty]
  );

  const recordFocusSession = useCallback(
    (payload: {
      minutes: number;
      cardId: string | null;
      cardTitle?: string | null;
      subjectId?: string | null;
      subjectTitle?: string | null;
      timestamp?: number;
    }) => {
      const ts = payload.timestamp ?? Date.now();
      const dateIso = toLocalIsoDate(new Date(ts));
      const mins = Math.max(1, Math.round(payload.minutes));
      const evt: ActivityEvent = {
        id: `evt-focus-${ts.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'focus_finished',
        timestamp: ts,
        dateIso,
        itemId: payload.subjectId ?? payload.cardId ?? 'workspace',
        ...(payload.subjectTitle
          ? { itemTitle: payload.subjectTitle }
          : payload.cardTitle
          ? { itemTitle: payload.cardTitle }
          : {}),
        ...(payload.subjectId ? { subjectId: payload.subjectId } : {}),
        ...(payload.subjectTitle ? { subjectTitle: payload.subjectTitle } : {}),
        minutes: mins,
      };
      appendActivityEvents([evt]);

      if (payload.subjectId) {
        const entry = createStudyLogEntry({
          minutes: mins,
          dateIso,
          source: 'focus',
          timestamp: ts,
        });
        let updatedSubject: WorkspaceItem | null = null;
        const next = extraItemsRef.current.map((item) => {
          if (item.id !== payload.subjectId || !isSubjectItem(item)) return item;
          const sData = item.data as SubjectItemData;
          updatedSubject = {
            ...item,
            updatedAt: ts,
            data: {
              ...sData,
              sessions: [entry, ...(sData.sessions ?? [])],
            },
          };
          return updatedSubject;
        });
        if (updatedSubject) {
          extraItemsRef.current = next;
          setExtraItems(next);
          pendingItemIdsRef.current.add(payload.subjectId);
          enqueueOutboxMutations({ upserts: [updatedSubject] });
          scheduleDebouncedFlush(false);
        }
      }
    },
    [appendActivityEvents, enqueueOutboxMutations, scheduleDebouncedFlush]
  );

  const recordManualStudySession = useCallback(
    (payload: {
      subjectId: string;
      subjectTitle: string;
      minutes: number;
      dateIso?: string;
      note?: string;
    }) => {
      const dateIso = payload.dateIso || getTodayIso();
      const mins = Math.max(1, Math.round(payload.minutes));
      const ts = Date.now();
      const entry = createStudyLogEntry({
        minutes: mins,
        dateIso,
        source: 'manual',
        note: payload.note,
        timestamp: ts,
      });

      pushUndoSnapshot();
      let updatedSubject: WorkspaceItem | null = null;
      const next = extraItemsRef.current.map((item) => {
        if (item.id !== payload.subjectId || !isSubjectItem(item)) return item;
        const sData = item.data as SubjectItemData;
        updatedSubject = {
          ...item,
          updatedAt: ts,
          data: {
            ...sData,
            sessions: [entry, ...(sData.sessions ?? [])],
          },
        };
        return updatedSubject;
      });
      if (updatedSubject) {
        extraItemsRef.current = next;
        setExtraItems(next);
        pendingItemIdsRef.current.add(payload.subjectId);
        enqueueOutboxMutations({ upserts: [updatedSubject] });
        scheduleDebouncedFlush(false);
      }

      const evt: ActivityEvent = {
        id: `evt-study-${ts.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'focus_finished',
        timestamp: ts,
        dateIso,
        itemId: payload.subjectId,
        itemTitle: payload.subjectTitle,
        subjectId: payload.subjectId,
        subjectTitle: payload.subjectTitle,
        minutes: mins,
      };
      appendActivityEvents([evt]);
    },
    [
      appendActivityEvents,
      enqueueOutboxMutations,
      pushUndoSnapshot,
      scheduleDebouncedFlush,
    ]
  );

  const recordFlashcardReview = useCallback(
    (payload: {
      deckId: string;
      cardId: string;
      grade: StudyGrade;
      todayIso?: string;
    }) => {
      const todayIso = payload.todayIso || getTodayIso();
      const now = Date.now();
      let requeueInSession = false;
      let updatedCardTitle = '';
      let subjectId: string | undefined;
      let gradedWasNew = false;
      let updatedDeck: WorkspaceItem | null = null;

      const next = extraItemsRef.current.map((item) => {
        if (item.id !== payload.deckId || !isDeckItem(item)) return item;
        const dData = item.data as DeckItemData;
        const targetCard = (dData.cards ?? []).find(
          (c) => c.id === payload.cardId
        );
        if (!targetCard) return item;
        subjectId = dData.subjectId || undefined;
        updatedCardTitle = targetCard.frontText || item.title;
        const res = scheduleFlashcard(targetCard, payload.grade, todayIso, now);
        requeueInSession = res.requeueInSession;
        gradedWasNew = res.wasNew;
        updatedDeck = {
          ...item,
          updatedAt: now,
          data: {
            ...dData,
            cards: dData.cards.map((c) =>
              c.id === payload.cardId ? res.card : c
            ),
          },
        };
        return updatedDeck;
      });

      if (updatedDeck) {
        extraItemsRef.current = next;
        setExtraItems(next);
        pendingItemIdsRef.current.add(payload.deckId);
        enqueueOutboxMutations({ upserts: [updatedDeck] });
        scheduleDebouncedFlush(false);
      }

      if (!requeueInSession) {
        const normalized = normalizeDailyLedger(
          studyDailyLedgerRef.current,
          todayIso
        );
        const nextLedger: StudyDailyLedger = {
          dateIso: todayIso,
          newReviewed: normalized.newReviewed + (gradedWasNew ? 1 : 0),
          reviewsCompleted:
            normalized.reviewsCompleted + (gradedWasNew ? 0 : 1),
        };
        studyDailyLedgerRef.current = nextLedger;
        setStudyDailyLedger(nextLedger);
        pendingSettingsRef.current.set(SETTING_STUDY_DAILY_COUNTS, nextLedger);
        scheduleDebouncedFlush(false);
      }

      const evt: ActivityEvent = {
        id: `evt-fc-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'flashcard_reviewed',
        timestamp: now,
        dateIso: todayIso,
        itemId: payload.cardId,
        itemTitle: updatedCardTitle || 'Flashcard',
        deckId: payload.deckId,
        ...(subjectId ? { subjectId } : {}),
      };
      appendActivityEvents([evt]);

      return { requeueInSession };
    },
    [appendActivityEvents, enqueueOutboxMutations, scheduleDebouncedFlush]
  );

  const dispatch = useCallback(
    (msg: ClientWsMessage) => {
      if (msg.type === 'presence:focus' || msg.type === 'presence:identify') {
        return;
      }

      const isMutation = msg.type !== 'board:evaluate_due';
      if (isMutation) {
        pushUndoSnapshot();
      }

      const prevBoard = boardRef.current;
      const { board: next, events: lastEvents } = applyBoardMessage(prevBoard, msg);
      const norm = normalizeBoard(next);

      const now = Date.now();
      const dateIso = toLocalIsoDate(new Date(now));
      const recorded: ActivityEvent[] = [];
      const prevColMap = new Map(prevBoard.columns.map((c) => [c.id, c]));
      const nextColMap = new Map(norm.columns.map((c) => [c.id, c]));
      const prevTaskMap = new Map(prevBoard.tasks.map((t) => [t.id, t]));

      const makeId = (suffix: string) =>
        `evt-${now.toString(36)}-${suffix}-${Math.random()
          .toString(36)
          .slice(2, 6)}`;

      if (msg.type === 'task:create') {
        const created = norm.tasks.find((t) => t.id === msg.task.id);
        if (created) {
          recorded.push({
            id: makeId('cr'),
            type: 'created',
            timestamp: now,
            dateIso,
            itemId: created.id,
            itemTitle: created.title,
          });
          const col = nextColMap.get(created.columnId);
          if (isDoneColumn(col)) {
            recorded.push({
              id: makeId('cmp'),
              type: 'completed',
              timestamp: now + 1,
              dateIso,
              itemId: created.id,
              itemTitle: created.title,
              ...(created.dueDate
                ? { dueDateAtCompletion: created.dueDate }
                : {}),
            });
          }
        }
      } else if (msg.type === 'task:archive') {
        const prevTask = prevTaskMap.get(msg.taskId);
        recorded.push({
          id: makeId('arc'),
          type: 'archived',
          timestamp: now,
          dateIso,
          itemId: msg.taskId,
          itemTitle: prevTask?.title,
        });
      } else if (
        msg.type === 'task:move' ||
        msg.type === 'task:update' ||
        msg.type === 'tasks:bulk_update'
      ) {
        const targetIds =
          msg.type === 'tasks:bulk_update' ? msg.taskIds : [msg.taskId];
        for (const tid of targetIds) {
          const prevTask = prevTaskMap.get(tid);
          const nextTask = norm.tasks.find((t) => t.id === tid);
          if (!prevTask || !nextTask) continue;

          const prevCol = prevColMap.get(prevTask.columnId);
          const nextCol = nextColMap.get(nextTask.columnId);
          if (prevTask.columnId !== nextTask.columnId) {
            recorded.push({
              id: makeId('mv'),
              type: 'moved',
              timestamp: now,
              dateIso,
              itemId: nextTask.id,
              itemTitle: nextTask.title,
              fromStage: prevCol?.title ?? prevTask.columnId,
              toStage: nextCol?.title ?? nextTask.columnId,
            });
            if (!isDoneColumn(prevCol) && isDoneColumn(nextCol)) {
              recorded.push({
                id: makeId('cmp'),
                type: 'completed',
                timestamp: now + 1,
                dateIso,
                itemId: nextTask.id,
                itemTitle: nextTask.title,
                ...(nextTask.dueDate
                  ? { dueDateAtCompletion: nextTask.dueDate }
                  : {}),
              });
            } else if (isDoneColumn(prevCol) && !isDoneColumn(nextCol)) {
              recorded.push({
                id: makeId('rop'),
                type: 'reopened',
                timestamp: now + 1,
                dateIso,
                itemId: nextTask.id,
                itemTitle: nextTask.title,
              });
            }
          }

          if (msg.type === 'task:update') {
            const prevSubMap = new Map(
              prevTask.subtasks.map((s) => [s.id, s])
            );
            let toggledStep = false;
            for (const sub of nextTask.subtasks) {
              const prevSub = prevSubMap.get(sub.id);
              if (prevSub && prevSub.completed !== sub.completed) {
                toggledStep = true;
                recorded.push({
                  id: makeId(sub.completed ? 'chk' : 'uchk'),
                  type: sub.completed
                    ? 'checklist_checked'
                    : 'checklist_unchecked',
                  timestamp: now,
                  dateIso,
                  itemId: nextTask.id,
                  itemTitle: nextTask.title,
                  subtaskTitle: sub.title,
                });
              } else if (!prevSub && sub.completed) {
                toggledStep = true;
                recorded.push({
                  id: makeId('chk'),
                  type: 'checklist_checked',
                  timestamp: now,
                  dateIso,
                  itemId: nextTask.id,
                  itemTitle: nextTask.title,
                  subtaskTitle: sub.title,
                });
              }
            }

            const patchKeys = Object.keys(msg.patch);
            const nonStageOrToggleKeys = patchKeys.filter(
              (k) =>
                k !== 'columnId' &&
                k !== 'order' &&
                !(
                  toggledStep &&
                  (k === 'subtasks' ||
                    k === 'progress' ||
                    k === 'progressManual')
                )
            );
            if (nonStageOrToggleKeys.length > 0) {
              recorded.push({
                id: makeId('ed'),
                type: 'edited',
                timestamp: now,
                dateIso,
                itemId: nextTask.id,
                itemTitle: nextTask.title,
              });
            }
          } else if (msg.type === 'tasks:bulk_update') {
            const patchKeys = Object.keys(msg.patch).filter(
              (k) => k !== 'columnId' && k !== 'order'
            );
            if (patchKeys.length > 0 || msg.addTagId) {
              recorded.push({
                id: makeId('ed'),
                type: 'edited',
                timestamp: now,
                dateIso,
                itemId: nextTask.id,
                itemTitle: nextTask.title,
              });
            }
          }
        }
      }

      setBoard(norm);
      boardRef.current = norm;

      // New card creations, drag & drop moves, and deletions start immediately; repeated typing edits debounce 1.5s
      const commitImmediate =
        msg.type === 'task:create' ||
        msg.type === 'task:move' ||
        msg.type === 'task:delete' ||
        msg.type === 'board:replace';
      markBoardDiffDirty(prevBoard, norm, commitImmediate);

      if (recorded.length > 0) {
        appendActivityEvents(recorded);
      }
      if (lastEvents.length > 0) {
        pushToasts(lastEvents);
      }
    },
    [
      appendActivityEvents,
      markBoardDiffDirty,
      pushToasts,
      pushUndoSnapshot,
    ]
  );

  // --- Shared Non-Card Workspace Item Operations ---

  const replaceWorkspaceState = useCallback(
    (nextBoard: BoardState, nextExtraItems: WorkspaceItem[]) => {
      pushUndoSnapshot();
      const prevBoard = boardRef.current;
      const prevExtra = extraItemsRef.current;
      const norm = normalizeBoard(nextBoard);
      setBoard(norm);
      boardRef.current = norm;
      setExtraItems(nextExtraItems);
      extraItemsRef.current = nextExtraItems;
      applySnapshotDiffForUndoRedo(prevBoard, prevExtra, norm, nextExtraItems);
      void flushDirtyItemsAndMeta();
    },
    [applySnapshotDiffForUndoRedo, flushDirtyItemsAndMeta, pushUndoSnapshot]
  );

  const upsertWorkspaceItem = useCallback(
    (
      item: WorkspaceItem,
      upsertOptions?: { skipUndo?: boolean; immediate?: boolean }
    ) => {
      const prev = extraItemsRef.current;
      const existing = prev.find((i) => i.id === item.id);
      if (existing && stableSerialize(existing) === stableSerialize(item)) {
        return;
      }

      if (!upsertOptions?.skipUndo) {
        pushUndoSnapshot();
      }

      const activeUid = uidRef.current;
      const outboxKey = activeUid ? makeOutboxKey(activeUid, item.id) : '';
      const isNewItem =
        !existing &&
        !knownItemMetaRef.current.has(item.id) &&
        !(outboxKey && outboxMapRef.current.has(outboxKey));

      const next = existing
        ? prev.map((i) => (i.id === item.id ? item : i))
        : [item, ...prev];
      extraItemsRef.current = next;
      setExtraItems(next);

      deletedItemIdsRef.current.delete(item.id);
      pendingItemIdsRef.current.add(item.id);
      enqueueOutboxMutations({ upserts: [item] });
      queueStarterSeedIfFirstMutation(boardRef.current);
      scheduleDebouncedFlush(isNewItem || Boolean(upsertOptions?.immediate));
    },
    [
      enqueueOutboxMutations,
      pushUndoSnapshot,
      queueStarterSeedIfFirstMutation,
      scheduleDebouncedFlush,
    ]
  );

  const upsertWorkspaceItems = useCallback(
    (
      itemsList: WorkspaceItem[],
      upsertOptions?: { skipUndo?: boolean; immediate?: boolean }
    ) => {
      if (itemsList.length === 0) return;

      const prev = extraItemsRef.current;
      const prevMap = new Map(prev.map((p) => [p.id, p]));
      const updateMap = new Map<string, WorkspaceItem>();
      const changedItems: WorkspaceItem[] = [];
      let hasNewItem = false;
      const activeUid = uidRef.current;

      for (const item of itemsList) {
        const existing = prevMap.get(item.id);
        if (!existing || stableSerialize(existing) !== stableSerialize(item)) {
          updateMap.set(item.id, item);
          changedItems.push(item);
          const outboxKey = activeUid ? makeOutboxKey(activeUid, item.id) : '';
          if (
            !existing &&
            !knownItemMetaRef.current.has(item.id) &&
            !(outboxKey && outboxMapRef.current.has(outboxKey))
          ) {
            hasNewItem = true;
          }
        }
      }
      if (updateMap.size === 0) return;

      if (!upsertOptions?.skipUndo) {
        pushUndoSnapshot();
      }

      const next = prev.map((item) => updateMap.get(item.id) ?? item);
      for (const item of itemsList) {
        if (!prevMap.has(item.id) && updateMap.has(item.id)) {
          next.unshift(item);
        }
      }
      extraItemsRef.current = next;
      setExtraItems(next);

      for (const item of changedItems) {
        deletedItemIdsRef.current.delete(item.id);
        pendingItemIdsRef.current.add(item.id);
      }
      enqueueOutboxMutations({ upserts: changedItems });
      queueStarterSeedIfFirstMutation(boardRef.current);
      scheduleDebouncedFlush(hasNewItem || Boolean(upsertOptions?.immediate));
    },
    [
      enqueueOutboxMutations,
      pushUndoSnapshot,
      queueStarterSeedIfFirstMutation,
      scheduleDebouncedFlush,
    ]
  );

  const restoreWorkspaceItem = useCallback(
    (itemId: string) => {
      let restoredItem: WorkspaceItem | null = null;
      const next = extraItemsRef.current.map((i) => {
        if (i.id !== itemId) return i;
        restoredItem = { ...i, archivedAt: null, updatedAt: Date.now() };
        return restoredItem;
      });
      if (!restoredItem) return;
      extraItemsRef.current = next;
      setExtraItems(next);
      deletedItemIdsRef.current.delete(itemId);
      pendingItemIdsRef.current.add(itemId);
      enqueueOutboxMutations({ upserts: [restoredItem] });
      scheduleDebouncedFlush(true);
    },
    [enqueueOutboxMutations, scheduleDebouncedFlush]
  );

  const archiveWorkspaceItem = useCallback(
    (itemId: string) => {
      const target = extraItemsRef.current.find((i) => i.id === itemId);
      if (!target) return;
      pushUndoSnapshot();
      const now = Date.now();
      const archivedItem: WorkspaceItem = {
        ...target,
        archivedAt: now,
        updatedAt: now,
      };
      const next = extraItemsRef.current.map((i) =>
        i.id === itemId ? archivedItem : i
      );
      extraItemsRef.current = next;
      setExtraItems(next);

      deletedItemIdsRef.current.delete(itemId);
      pendingItemIdsRef.current.add(itemId);
      enqueueOutboxMutations({ upserts: [archivedItem] });
      scheduleDebouncedFlush(true);

      if (target.type !== 'journal_entry') {
        appendActivityEvents([
          {
            id: `evt-${now.toString(36)}-arc-${Math.random().toString(36).slice(2, 6)}`,
            type: 'archived',
            timestamp: now,
            dateIso: toLocalIsoDate(new Date(now)),
            itemId: target.id,
            itemTitle: target.title,
          },
        ]);
      }

      notifyToast(
        'Deleted. Undo',
        target.type === 'journal_entry'
          ? 'Removed journal entry from active library.'
          : `Removed "${target.title || 'Untitled'}" from active library.`,
        {
          actionLabel: 'Undo',
          durationMs: 8000,
          onAction: () => restoreWorkspaceItem(itemId),
        }
      );
    },
    [
      appendActivityEvents,
      enqueueOutboxMutations,
      notifyToast,
      pushUndoSnapshot,
      restoreWorkspaceItem,
      scheduleDebouncedFlush,
    ]
  );

  const deleteForeverWorkspaceItem = useCallback(
    (itemId: string) => {
      const target = extraItemsRef.current.find((i) => i.id === itemId);
      if (!target) return;
      pushUndoSnapshot();

      const candidateFileIds = new Set<string>();
      if (target.type === 'prompt') {
        const examples = (target.data as PromptItemData).examples ?? [];
        for (const ex of examples) {
          if (ex.kind === 'image' && ex.content.startsWith('file://')) {
            candidateFileIds.add(ex.content.slice('file://'.length));
          }
        }
      } else if (target.type === 'moodboard') {
        const mbItems = (target.data as MoodboardItemData).items ?? [];
        for (const el of mbItems) {
          if (el.kind === 'image' && el.content.startsWith('file://')) {
            candidateFileIds.add(el.content.slice('file://'.length));
          }
        }
      } else if (target.type === 'note' && target.body) {
        const matches = target.body.matchAll(/file:\/\/([a-zA-Z0-9_-]+)/g);
        for (const m of matches) {
          if (m[1]) candidateFileIds.add(m[1]);
        }
      } else if (target.type === 'deck') {
        const cards = (target.data as DeckItemData).cards ?? [];
        for (const card of cards) {
          if (card.frontImage?.startsWith('file://')) {
            candidateFileIds.add(card.frontImage.slice('file://'.length));
          }
          if (card.backImage?.startsWith('file://')) {
            candidateFileIds.add(card.backImage.slice('file://'.length));
          }
        }
      } else if (target.type === 'take') {
        const fid = (target.data as TakeItemData).thumbnailFileId;
        if (fid) {
          candidateFileIds.add(
            fid.startsWith('file://') ? fid.slice('file://'.length) : fid
          );
        }
      } else if (target.type === 'character' || target.type === 'location') {
        for (const fid of extractBibleItemFileIds(target)) {
          candidateFileIds.add(fid);
        }
      } else if (target.type === 'journal_entry') {
        for (const fid of extractJournalFileIds(target)) {
          candidateFileIds.add(fid);
        }
      } else if (target.type === 'recipe') {
        for (const fid of extractRecipeFileIds(target)) {
          candidateFileIds.add(fid);
        }
      } else if (target.type === 'prop') {
        for (const img of (target.data as PropItemData).images ?? []) {
          if (img.fileId?.startsWith('file://')) {
            candidateFileIds.add(img.fileId.slice('file://'.length));
          }
        }
      }

      if (candidateFileIds.size > 0) {
        const stillReferenced = new Set<string>();
        for (const task of boardRef.current.tasks) {
          for (const att of task.attachments ?? []) {
            if (att.value?.startsWith('file://')) {
              stillReferenced.add(att.value.slice('file://'.length));
            }
          }
        }
        for (const other of extraItemsRef.current) {
          if (other.id === itemId) continue;
          if (other.type === 'prompt') {
            for (const ex of (other.data as PromptItemData).examples ?? []) {
              if (ex.kind === 'image' && ex.content.startsWith('file://')) {
                stillReferenced.add(ex.content.slice('file://'.length));
              }
            }
          } else if (other.type === 'moodboard') {
            for (const el of (other.data as MoodboardItemData).items ?? []) {
              if (el.kind === 'image' && el.content.startsWith('file://')) {
                stillReferenced.add(el.content.slice('file://'.length));
              }
            }
          } else if (other.type === 'note' && other.body) {
            for (const m of other.body.matchAll(/file:\/\/([a-zA-Z0-9_-]+)/g)) {
              if (m[1]) stillReferenced.add(m[1]);
            }
          } else if (other.type === 'deck') {
            for (const card of (other.data as DeckItemData).cards ?? []) {
              if (card.frontImage?.startsWith('file://')) {
                stillReferenced.add(card.frontImage.slice('file://'.length));
              }
              if (card.backImage?.startsWith('file://')) {
                stillReferenced.add(card.backImage.slice('file://'.length));
              }
            }
          } else if (other.type === 'take') {
            const fid = (other.data as TakeItemData).thumbnailFileId;
            if (fid) {
              stillReferenced.add(
                fid.startsWith('file://') ? fid.slice('file://'.length) : fid
              );
            }
          } else if (other.type === 'character' || other.type === 'location') {
            for (const fid of extractBibleItemFileIds(other)) {
              stillReferenced.add(fid);
            }
          } else if (other.type === 'journal_entry') {
            for (const fid of extractJournalFileIds(other)) {
              stillReferenced.add(fid);
            }
          } else if (other.type === 'recipe') {
            for (const fid of extractRecipeFileIds(other)) {
              stillReferenced.add(fid);
            }
          } else if (other.type === 'prop') {
            for (const img of (other.data as PropItemData).images ?? []) {
              if (img.fileId?.startsWith('file://')) {
                stillReferenced.add(img.fileId.slice('file://'.length));
              }
            }
          }
        }
        const activeUid = uidRef.current;
        if (activeUid) {
          for (const fid of candidateFileIds) {
            if (!stillReferenced.has(fid)) {
              void deleteImage(fid, activeUid).catch(() => {});
            }
          }
          if (target.type === 'moodboard') {
            void deleteBoardCanvasElements(activeUid, itemId)
              .then((subFileIds) => {
                for (const sfid of subFileIds) {
                  if (!stillReferenced.has(sfid)) {
                    void deleteImage(sfid, activeUid).catch(() => {});
                  }
                }
              })
              .catch(() => {});
          }
        }
      } else if (target.type === 'moodboard' && uidRef.current) {
        const activeUid = uidRef.current;
        void deleteBoardCanvasElements(activeUid, itemId)
          .then((subFileIds) => {
            for (const sfid of subFileIds) {
              void deleteImage(sfid, activeUid).catch(() => {});
            }
          })
          .catch(() => {});
      }

      const changedExtraIds: string[] = [];
      const changedExtraItems: WorkspaceItem[] = [];
      const nextExtra = extraItemsRef.current
        .filter((i) => i.id !== itemId)
        .map((i) => {
          const nextLinks = i.links.filter((l) => l !== itemId);
          if (i.type === 'chain') {
            const cData = i.data as { description: string; promptIds: string[] };
            const nextPromptIds = cData.promptIds.filter((p) => p !== itemId);
            if (
              nextLinks.length !== i.links.length ||
              nextPromptIds.length !== cData.promptIds.length
            ) {
              changedExtraIds.push(i.id);
              const updated = {
                ...i,
                links: nextLinks,
                data: { ...cData, promptIds: nextPromptIds },
              };
              changedExtraItems.push(updated);
              return updated;
            }
            return i;
          }
          if (i.type === 'skill') {
            const sData = i.data as SkillItemData;
            const nextPrereqs = (sData.prerequisites ?? []).filter(
              (p) => p !== itemId
            );
            if (
              nextLinks.length !== i.links.length ||
              nextPrereqs.length !== (sData.prerequisites ?? []).length
            ) {
              changedExtraIds.push(i.id);
              const updated = {
                ...i,
                links: nextLinks,
                data: { ...sData, prerequisites: nextPrereqs },
              };
              changedExtraItems.push(updated);
              return updated;
            }
            return i;
          }
          if (i.type === 'roadmap') {
            const rData = i.data as RoadmapItemData;
            let stagesChanged = false;
            const nextStages = (rData.stages ?? []).map((st) => {
              const filtered = (st.entries ?? []).filter(
                (e) => e.skillId !== itemId
              );
              if (filtered.length !== (st.entries ?? []).length) {
                stagesChanged = true;
                return { ...st, entries: filtered };
              }
              return st;
            });
            if (nextLinks.length !== i.links.length || stagesChanged) {
              changedExtraIds.push(i.id);
              const updated = {
                ...i,
                links: nextLinks,
                data: { ...rData, stages: nextStages },
              };
              changedExtraItems.push(updated);
              return updated;
            }
            return i;
          }
          if (i.type === 'character') {
            const chData = i.data as CharacterItemData;
            const nextRels = (chData.relationships ?? []).filter(
              (r) => r.characterId !== itemId
            );
            if (
              nextLinks.length !== i.links.length ||
              nextRels.length !== (chData.relationships ?? []).length
            ) {
              changedExtraIds.push(i.id);
              const updated = {
                ...i,
                links: nextLinks,
                data: { ...chData, relationships: nextRels },
              };
              changedExtraItems.push(updated);
              return updated;
            }
            return i;
          }
          if (i.type === 'production') {
            const pData = i.data as ProductionItemData;
            if (pData.lookId === itemId || nextLinks.length !== i.links.length) {
              changedExtraIds.push(i.id);
              const updated = {
                ...i,
                links: nextLinks,
                data: {
                  ...pData,
                  ...(pData.lookId === itemId ? { lookId: '' } : {}),
                },
              };
              changedExtraItems.push(updated);
              return updated;
            }
            return i;
          }
          if (i.type === 'scene') {
            const scData = i.data as SceneItemData;
            const hasCharState =
              scData.characterStates &&
              Object.prototype.hasOwnProperty.call(scData.characterStates, itemId);
            if (
              scData.locationId === itemId ||
              hasCharState ||
              nextLinks.length !== i.links.length
            ) {
              changedExtraIds.push(i.id);
              const nextCharStates = scData.characterStates
                ? { ...scData.characterStates }
                : undefined;
              if (nextCharStates) delete nextCharStates[itemId];
              const updated = {
                ...i,
                links: nextLinks,
                data: {
                  ...scData,
                  ...(nextCharStates ? { characterStates: nextCharStates } : {}),
                  ...(scData.locationId === itemId ? { locationId: '' } : {}),
                },
              };
              changedExtraItems.push(updated);
              return updated;
            }
            return i;
          }
          if (i.type === 'shot') {
            const shData = i.data as ShotItemData;
            const nextCharIds = (shData.characterIds ?? []).filter(
              (id) => id !== itemId
            );
            const nextPropIds = (shData.propIds ?? []).filter(
              (id) => id !== itemId
            );
            const hasWard =
              shData.wardrobeByCharacter &&
              Object.prototype.hasOwnProperty.call(
                shData.wardrobeByCharacter,
                itemId
              );
            if (
              nextLinks.length !== i.links.length ||
              nextCharIds.length !== (shData.characterIds ?? []).length ||
              nextPropIds.length !== (shData.propIds ?? []).length ||
              shData.dialogueSpeakerId === itemId ||
              shData.locationId === itemId ||
              hasWard
            ) {
              changedExtraIds.push(i.id);
              const nextWard = shData.wardrobeByCharacter
                ? { ...shData.wardrobeByCharacter }
                : undefined;
              if (nextWard) delete nextWard[itemId];
              const updated = {
                ...i,
                links: nextLinks,
                data: {
                  ...shData,
                  characterIds: nextCharIds,
                  ...(shData.propIds ? { propIds: nextPropIds } : {}),
                  ...(shData.dialogueSpeakerId === itemId
                    ? { dialogueSpeakerId: '' }
                    : {}),
                  ...(nextWard ? { wardrobeByCharacter: nextWard } : {}),
                  ...(shData.locationId === itemId
                    ? { locationId: '', locationVariantId: '' }
                    : {}),
                },
              };
              changedExtraItems.push(updated);
              return updated;
            }
            return i;
          }
          if (i.type === 'prop') {
            const prData = i.data as PropItemData;
            if (
              prData.ownerCharacterId === itemId ||
              nextLinks.length !== i.links.length
            ) {
              changedExtraIds.push(i.id);
              const updated = {
                ...i,
                links: nextLinks,
                data: {
                  ...prData,
                  ...(prData.ownerCharacterId === itemId
                    ? { ownerCharacterId: '' }
                    : {}),
                },
              };
              changedExtraItems.push(updated);
              return updated;
            }
            return i;
          }
          if (i.type === 'screenplay') {
            const spData = normalizeScreenplayData(
              i.data as Partial<ScreenplayItemData>
            );
            if (
              spData.productionId === itemId ||
              nextLinks.length !== i.links.length
            ) {
              changedExtraIds.push(i.id);
              const updated = {
                ...i,
                links: nextLinks,
                data: {
                  ...spData,
                  ...(spData.productionId === itemId
                    ? { productionId: '' }
                    : {}),
                },
              };
              changedExtraItems.push(updated);
              return updated;
            }
            return i;
          }
          if (nextLinks.length !== i.links.length) {
            changedExtraIds.push(i.id);
            const updated = { ...i, links: nextLinks };
            changedExtraItems.push(updated);
            return updated;
          }
          return i;
        });

      const changedTaskIds: string[] = [];
      const nextBoard = {
        ...boardRef.current,
        tasks: boardRef.current.tasks.map((t) => {
          const hasLink = t.links && t.links.includes(itemId);
          const hasProj = t.projectId === itemId;
          if (!hasLink && !hasProj) return t;
          changedTaskIds.push(t.id);
          return {
            ...t,
            ...(hasLink ? { links: t.links!.filter((l) => l !== itemId) } : {}),
            ...(hasProj ? { projectId: undefined } : {}),
          };
        }),
      };

      setBoard(nextBoard);
      boardRef.current = nextBoard;
      setExtraItems(nextExtra);
      extraItemsRef.current = nextExtra;

      if (couldNotSaveMapRef.current.delete(itemId)) {
        syncCouldNotSaveState();
      }
      pendingItemIdsRef.current.delete(itemId);
      deletedItemIdsRef.current.add(itemId);
      for (const cid of changedExtraIds) pendingItemIdsRef.current.add(cid);
      for (const tid of changedTaskIds) pendingItemIdsRef.current.add(tid);

      const changedCardItems = boardStateToItems(nextBoard).filter((c) =>
        changedTaskIds.includes(c.id)
      );
      enqueueOutboxMutations({
        upserts: [...changedExtraItems, ...changedCardItems],
        deleteIds: [itemId],
      });

      scheduleDebouncedFlush(true);
      notifyToast(
        'Deleted forever',
        target.type === 'journal_entry'
          ? 'Removed journal entry.'
          : `Removed "${target.title}".`
      );
    },
    [
      enqueueOutboxMutations,
      notifyToast,
      pushUndoSnapshot,
      scheduleDebouncedFlush,
      syncCouldNotSaveState,
    ]
  );

  const duplicateWorkspaceItem = useCallback(
    (source: WorkspaceItem): WorkspaceItem => {
      pushUndoSnapshot();
      const now = Date.now();
      const activeTitles = extraItemsRef.current
        .filter((i) => i.archivedAt === null && i.type === source.type)
        .map((i) => i.title);
      const uniqueTitle =
        source.type === 'journal_entry'
          ? source.title.trim()
            ? `${source.title.trim()} copy`
            : ''
          : ensureUniquePromptTitle(source.title, activeTitles);
      const newId = `${source.type}-${now.toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 6)}`;

      let copy: WorkspaceItem;
      if (source.type === 'prompt') {
        copy = {
          ...source,
          id: newId,
          title: uniqueTitle,
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          data: {
            ...(source.data as PromptItemData),
            useCount: 0,
            lastUsedAt: null,
          },
        };
      } else if (source.type === 'journal_entry') {
        const jData = normalizeJournalEntryData(
          source.data as Partial<import('../types/workspace.ts').JournalEntryData>
        );
        copy = {
          ...source,
          id: newId,
          title: uniqueTitle,
          tags: [...source.tags],
          links: [...source.links],
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          data: {
            ...jData,
            people: [...jData.people],
            places: [...jData.places],
            emotions: jData.emotions.map((e) => ({ ...e })),
            sketches: [...jData.sketches],
            reflectionResponses: jData.reflectionResponses.map((r) => ({ ...r })),
          },
        };
      } else if (source.type === 'recipe') {
        const rData = normalizeRecipeData(
          source.data as Partial<RecipeItemData>,
          source.body
        );
        copy = {
          ...source,
          id: newId,
          title: uniqueTitle,
          tags: [...source.tags],
          links: [...source.links],
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          data: {
            ...rData,
            referenceStills: [...rData.referenceStills],
            useCount: 0,
            lastUsedAt: null,
          },
        };
      } else if (source.type === 'failure') {
        const fData = normalizeFailureData(
          source.data as Partial<FailureItemData>,
          source.title
        );
        copy = {
          ...source,
          id: newId,
          title: uniqueTitle,
          tags: [...source.tags],
          links: [...source.links],
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          data: {
            ...fData,
            name: uniqueTitle,
            possibleCauses: [...fData.possibleCauses],
            fixes: fData.fixes.map((fx) => ({ ...fx })),
          },
        };
      } else if (source.type === 'screenplay') {
        const spData = normalizeScreenplayData(
          source.data as Partial<ScreenplayItemData>
        );
        copy = {
          ...source,
          id: newId,
          title: uniqueTitle,
          tags: [...source.tags],
          links: [...source.links],
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          data: { ...spData },
        };
      } else if (source.type === 'prop') {
        const prData = source.data as Partial<PropItemData>;
        copy = {
          ...source,
          id: newId,
          title: uniqueTitle,
          tags: [...source.tags],
          links: [...source.links],
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          data: {
            category: prData.category ?? 'hero prop',
            description: prData.description ?? '',
            identityBlock: prData.identityBlock ?? '',
            images: Array.isArray(prData.images)
              ? prData.images.map((im) => ({ ...im }))
              : [],
            ownerCharacterId: prData.ownerCharacterId ?? '',
            status: prData.status ?? 'Needed',
            notes: prData.notes ?? '',
          },
        };
      } else {
        copy = {
          ...source,
          id: newId,
          title: uniqueTitle,
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
        };
      }

      const next = [copy, ...extraItemsRef.current];
      extraItemsRef.current = next;
      setExtraItems(next);
      pendingItemIdsRef.current.add(copy.id);
      enqueueOutboxMutations({ upserts: [copy] });
      queueStarterSeedIfFirstMutation(boardRef.current);
      scheduleDebouncedFlush(true);

      notifyToast(
        'Duplicated',
        source.type === 'journal_entry'
          ? 'Created copy of journal entry.'
          : `Created "${copy.title}".`,
        {
          actionLabel: 'Undo',
          onAction: undo,
        }
      );
      return copy;
    },
    [
      enqueueOutboxMutations,
      notifyToast,
      pushUndoSnapshot,
      queueStarterSeedIfFirstMutation,
      scheduleDebouncedFlush,
      undo,
    ]
  );

  const recordPromptUse = useCallback(
    (promptId: string) => {
      const now = Date.now();
      let updatedPrompt: WorkspaceItem | null = null;
      const next = extraItemsRef.current.map((i) => {
        if (i.id !== promptId || i.type !== 'prompt') return i;
        const pData = i.data as PromptItemData;
        updatedPrompt = {
          ...i,
          data: {
            ...pData,
            useCount: (pData.useCount ?? 0) + 1,
            lastUsedAt: now,
          },
        };
        return updatedPrompt;
      });
      if (!updatedPrompt) return;
      extraItemsRef.current = next;
      setExtraItems(next);
      pendingItemIdsRef.current.add(promptId);
      enqueueOutboxMutations({ upserts: [updatedPrompt] });
      scheduleDebouncedFlush(false);
    },
    [enqueueOutboxMutations, scheduleDebouncedFlush]
  );

  const recordRecipeUse = useCallback(
    (recipeId: string) => {
      const now = Date.now();
      let updatedRecipe: WorkspaceItem | null = null;
      const next = extraItemsRef.current.map((i) => {
        if (i.id !== recipeId || i.type !== 'recipe') return i;
        const rData = normalizeRecipeData(
          i.data as Partial<RecipeItemData>,
          i.body
        );
        updatedRecipe = {
          ...i,
          data: {
            ...rData,
            useCount: (rData.useCount ?? 0) + 1,
            lastUsedAt: now,
          },
        };
        return updatedRecipe;
      });
      if (!updatedRecipe) return;
      extraItemsRef.current = next;
      setExtraItems(next);
      pendingItemIdsRef.current.add(recipeId);
      enqueueOutboxMutations({ upserts: [updatedRecipe] });
      scheduleDebouncedFlush(false);
    },
    [enqueueOutboxMutations, scheduleDebouncedFlush]
  );

  const loadItemVersions = useCallback(
    async (itemId: string): Promise<ItemVersion[]> => {
      const activeUid = uidRef.current;
      if (!activeUid) return [];
      try {
        return await listItemVersions(activeUid, itemId);
      } catch (err) {
        onFirestoreErrorRef.current?.(
          err instanceof Error ? err : new Error(String(err))
        );
        return [];
      }
    },
    []
  );

  // Manual version snapshots ONLY — create-only
  const savePromptVersion = useCallback(
    async (item: WorkspaceItem, summary: string): Promise<ItemVersion> => {
      const activeUid = uidRef.current;
      if (!activeUid) {
        throw new Error('Sign in required to save a version snapshot.');
      }
      await flushDirtyItemsAndMeta();
      if (!knownItemMetaRef.current.has(item.id)) {
        pendingItemIdsRef.current.add(item.id);
        await flushDirtyItemsAndMeta();
      }
      return saveManualItemVersion(activeUid, item, summary, 'manual');
    },
    [flushDirtyItemsAndMeta]
  );

  const saveScreenplayAutoVersion = useCallback(
    async (
      item: WorkspaceItem,
      cachedVersions?: ItemVersion[]
    ): Promise<ItemVersion[] | null> => {
      const activeUid = uidRef.current;
      if (!activeUid || item.type !== 'screenplay') return null;
      const existing =
        cachedVersions ?? (await listItemVersions(activeUid, item.id));
      if (
        !shouldCreateAutoVersion({
          currentBody: item.body,
          versions: existing,
        })
      ) {
        return null;
      }
      await flushDirtyItemsAndMeta();
      if (!knownItemMetaRef.current.has(item.id)) {
        pendingItemIdsRef.current.add(item.id);
        await flushDirtyItemsAndMeta();
      }
      return saveScreenplayAutoVersionAndPrune(
        activeUid,
        item,
        existing,
        'Automatic snapshot',
        SCREENPLAY_MAX_AUTO_VERSIONS
      );
    },
    [flushDirtyItemsAndMeta]
  );

  const importPrompts = useCallback(
    async (
      incomingItems: WorkspaceItem[],
      incomingVersions: ItemVersion[] = [],
      incomingFiles: StoredFileRecord[] = []
    ) => {
      if (incomingItems.length === 0) return;
      const activeUid = uidRef.current;
      if (!activeUid) return;

      pushUndoSnapshot();

      if (incomingFiles.length > 0) {
        const imageRecords: StoredImageRecord[] = [];
        for (const f of incomingFiles) {
          try {
            const compressed = await compressImageForFirestore({
              file: f.blob,
              ownerItemId: 'imported_prompt',
              name: f.name,
              variant: 'image',
              forcedId: f.id,
              createdAt: f.createdAt,
            });
            imageRecords.push(compressed);
          } catch {
            // Skip invalid/oversized media
          }
        }
        if (imageRecords.length > 0) {
          await batchUploadImageRecords(activeUid, imageRecords);
        }
      }

      const next = [...incomingItems, ...extraItemsRef.current];
      extraItemsRef.current = next;
      setExtraItems(next);
      for (const item of incomingItems) {
        deletedItemIdsRef.current.delete(item.id);
        pendingItemIdsRef.current.add(item.id);
      }
      enqueueOutboxMutations({ upserts: incomingItems });
      queueStarterSeedIfFirstMutation(boardRef.current);
      await flushDirtyItemsAndMeta();

      if (incomingVersions.length > 0) {
        await commitVersionsBatched(activeUid, incomingVersions);
      }
    },
    [
      enqueueOutboxMutations,
      flushDirtyItemsAndMeta,
      pushUndoSnapshot,
      queueStarterSeedIfFirstMutation,
    ]
  );

  const renamePromptCategory = useCallback(
    (oldName: string, newName: string) => {
      const from = oldName.trim();
      const to = newName.trim();
      if (!from || !to || from === to) return;
      const changedIds: string[] = [];
      const changedItems: WorkspaceItem[] = [];
      const next = extraItemsRef.current.map((item) => {
        if (item.type !== 'prompt') return item;
        const pData = item.data as PromptItemData;
        if (pData.category === from) {
          changedIds.push(item.id);
          const updated: WorkspaceItem = {
            ...item,
            updatedAt: Date.now(),
            data: { ...pData, category: to },
          };
          changedItems.push(updated);
          return updated;
        }
        return item;
      });
      if (changedIds.length === 0) return;
      extraItemsRef.current = next;
      setExtraItems(next);
      for (const id of changedIds) pendingItemIdsRef.current.add(id);
      enqueueOutboxMutations({ upserts: changedItems });
      scheduleDebouncedFlush(true);
    },
    [enqueueOutboxMutations, scheduleDebouncedFlush]
  );

  const toggleHabitCompletion = useCallback(
    (habitId: string, dateIso: string) => {
      const target = extraItemsRef.current.find(
        (i) => i.id === habitId && isHabitItem(i)
      );
      if (!target || !isHabitItem(target)) return;

      pushUndoSnapshot();
      const { nextCompletions, completedNow } = toggleHabitDateList(
        target.data?.completions ?? [],
        dateIso
      );
      const updatedHabit: WorkspaceItem = {
        ...target,
        updatedAt: Date.now(),
        data: {
          ...target.data,
          completions: nextCompletions,
        },
      };

      const next = extraItemsRef.current.map((i) =>
        i.id === habitId ? updatedHabit : i
      );
      extraItemsRef.current = next;
      setExtraItems(next);
      pendingItemIdsRef.current.add(habitId);
      enqueueOutboxMutations({ upserts: [updatedHabit] });
      queueStarterSeedIfFirstMutation(boardRef.current);
      scheduleDebouncedFlush(false);

      const evtId = `evt-habit-${habitId}-${dateIso}`;
      if (completedNow) {
        const evt: ActivityEvent = {
          id: evtId,
          type: 'habit_completed',
          timestamp: Date.now(),
          dateIso,
          itemId: habitId,
          itemTitle: target.title,
        };
        appendActivityEvents([evt]);
      } else {
        localOptimisticEventsRef.current.delete(evtId);
        localDeletedEventIdsRef.current.add(evtId);
        setEvents((prev) => prev.filter((e) => e.id !== evtId));
        eventBatcherRef.current?.enqueueDelete([evtId]);
      }
    },
    [
      appendActivityEvents,
      enqueueOutboxMutations,
      pushUndoSnapshot,
      queueStarterSeedIfFirstMutation,
      scheduleDebouncedFlush,
    ]
  );

  const recordJournalOverviewEvent = useCallback(
    (itemId: string, dateIso: string) => {
      const evtId = `evt-jrn-${itemId}`;
      const existing = eventsRef.current.find((e) => e.id === evtId);
      if (existing && existing.dateIso === dateIso) return;
      const evt: ActivityEvent = {
        id: evtId,
        type: 'journal_entry_logged',
        timestamp: Date.now(),
        dateIso: /^\d{4}-\d{2}-\d{2}$/.test(dateIso) ? dateIso : getTodayIso(),
        itemId,
      };
      appendActivityEvents([evt]);
    },
    [appendActivityEvents]
  );

  void historyVersion;
  const canUndo = undoStackRef.current.length > 0;
  const canRedo = redoStackRef.current.length > 0;

  const hasRetryableOutbox = useMemo(() => {
    void outboxCount;
    for (const rec of outboxMapRef.current.values()) {
      if (!(rec.lastError && !rec.lastError.retryable)) {
        return true;
      }
    }
    return false;
  }, [outboxCount]);

  const isActivelySaving =
    hasPendingLocalWrites ||
    hasPendingSnapshotWrites ||
    hasPendingEventWrites ||
    isFlushingWrites ||
    awaitingServerConfirm ||
    hasRetryableOutbox;

  const topBarSyncStatus = useMemo(
    () =>
      deriveTopBarSyncStatus({
        isOnline,
        startupCheckError,
        couldNotSaveItems,
        lastWriteErrorReason,
        isSaving:
          hasPendingLocalWrites ||
          hasPendingSnapshotWrites ||
          hasPendingEventWrites ||
          isFlushingWrites ||
          awaitingServerConfirm,
        hasUnconfirmedOutbox: hasRetryableOutbox,
      }),
    [
      awaitingServerConfirm,
      couldNotSaveItems,
      hasPendingEventWrites,
      hasPendingLocalWrites,
      hasPendingSnapshotWrites,
      hasRetryableOutbox,
      isFlushingWrites,
      isOnline,
      lastWriteErrorReason,
      startupCheckError,
    ]
  );

  const syncBanner = useMemo<SyncBannerState | null>(() => {
    void outboxCount;
    return deriveSyncBannerState({
      isOnline,
      startupCheckError,
      couldNotSaveItems,
      lastWriteErrorReason,
      outboxRecords: Array.from(outboxMapRef.current.values()),
      showWaitingBanner,
    });
  }, [
    couldNotSaveItems,
    isOnline,
    lastWriteErrorReason,
    outboxCount,
    showWaitingBanner,
    startupCheckError,
  ]);

  const syncStatus: SyncStatus = !isOnline
    ? 'offline'
    : isActivelySaving
    ? 'syncing'
    : 'synced';

  const saveStatus: SaveStatus =
    syncStatus === 'syncing' ? 'saving' : 'saved';

  const connectionState: ConnectionState = !isOnline
    ? 'reconnecting'
    : isHydrated
    ? 'connected'
    : 'connecting';

  const pendingWritesCount =
    localPendingOpsCount +
    eventPendingOpsCount +
    pendingConfirmationRevsRef.current.size;

  return {
    board,
    extraItems,
    items,
    events,
    trackingSince,
    studyDailyLedger,
    remoteAppearance,
    remoteFocusTimer,
    remoteCloudMigrationDone,
    isRemoteSettingsHydrated,
    syncStatus,
    topBarSyncStatus,
    syncBanner,
    outboxCount,
    outboxItems,
    unsyncedItemIds,
    startupCheckError,
    lastWriteErrorReason,
    couldNotSaveItems,
    workspaceCounts,
    pendingWritesCount,
    lastSuccessfulSaveAt,
    retrySyncNow,
    discardOutboxItem,
    runManualCloudCheck,
    recordFocusSession,
    recordManualStudySession,
    recordFlashcardReview,
    recordJournalOverviewEvent,
    actorName,
    updateActorName,
    customSettings,
    updateCustomSetting,
    savedViews,
    updateSavedViews,
    persistFocusTimerSession,
    flushAllPendingWrites,
    isHydrated,
    saveStatus,
    presence,
    clientId,
    connectionState,
    toasts,
    dismissToast,
    notifyToast,
    dispatch,
    replaceWorkspaceState,
    upsertWorkspaceItem,
    upsertWorkspaceItems,
    archiveWorkspaceItem,
    restoreWorkspaceItem,
    deleteForeverWorkspaceItem,
    duplicateWorkspaceItem,
    recordPromptUse,
    recordRecipeUse,
    loadItemVersions,
    savePromptVersion,
    saveScreenplayAutoVersion,
    importPrompts,
    renamePromptCategory,
    toggleHabitCompletion,
    undo,
    redo,
    canUndo,
    canRedo,
  };
}
