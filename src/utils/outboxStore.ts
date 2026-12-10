import type { WorkspaceItem } from '../types/workspace.ts';
import type { BoardMetaSettings } from './workspaceData.ts';

const OUTBOX_DB_NAME = 'atelier_workspace_outbox_v1';
const OUTBOX_DB_VERSION = 1;
const OUTBOX_STORE_NAME = 'outbox';

export const BOARD_META_OUTBOX_ID = '__board_meta__';

export interface OutboxErrorInfo {
  code: string;
  reason: string;
  retryable: boolean;
  path: string;
  failedAt: number;
}

export interface OutboxRecord {
  key: string; // `${uid}:${id}`
  uid: string;
  id: string;
  kind: 'upsert' | 'delete' | 'board_meta';
  item?: WorkspaceItem;
  boardMeta?: BoardMetaSettings;
  queuedAt: number;
  revision: number;
  lastError?: OutboxErrorInfo | null;
}

export interface OutboxStorageAdapter {
  loadAll(uid: string): Promise<OutboxRecord[]>;
  putMany(records: OutboxRecord[]): Promise<void>;
  deleteKeys(keys: string[]): Promise<void>;
}

export function makeOutboxKey(uid: string, id: string): string {
  return `${uid}:${id}`;
}

export function createMemoryOutboxStorage(
  initialRecords: OutboxRecord[] = []
): OutboxStorageAdapter {
  const map = new Map<string, OutboxRecord>();
  for (const rec of initialRecords) {
    map.set(rec.key, structuredCloneSafe(rec));
  }

  return {
    async loadAll(uid: string): Promise<OutboxRecord[]> {
      const out: OutboxRecord[] = [];
      for (const rec of map.values()) {
        if (rec.uid === uid) {
          out.push(structuredCloneSafe(rec));
        }
      }
      out.sort((a, b) => a.queuedAt - b.queuedAt);
      return out;
    },
    async putMany(records: OutboxRecord[]): Promise<void> {
      for (const rec of records) {
        map.set(rec.key, structuredCloneSafe(rec));
      }
    },
    async deleteKeys(keys: string[]): Promise<void> {
      for (const key of keys) {
        map.delete(key);
      }
    },
  };
}

function structuredCloneSafe<T>(val: T): T {
  try {
    if (typeof structuredClone === 'function') {
      return structuredClone(val);
    }
  } catch {
    // Fall back to JSON clone below
  }
  return JSON.parse(JSON.stringify(val)) as T;
}

let outboxDbPromise: Promise<IDBDatabase> | null = null;

function openOutboxDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
  }
  if (outboxDbPromise) return outboxDbPromise;

  outboxDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(OUTBOX_DB_NAME, OUTBOX_DB_VERSION);
    req.onupgradeneeded = () => {
      const database = req.result;
      if (!database.objectStoreNames.contains(OUTBOX_STORE_NAME)) {
        const store = database.createObjectStore(OUTBOX_STORE_NAME, {
          keyPath: 'key',
        });
        store.createIndex('by_uid', 'uid', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      outboxDbPromise = null;
      reject(req.error ?? new Error('Failed to open outbox IndexedDB.'));
    };
  });

  return outboxDbPromise;
}

export const indexedDbOutboxStorage: OutboxStorageAdapter = {
  async loadAll(uid: string): Promise<OutboxRecord[]> {
    if (!uid || typeof indexedDB === 'undefined') return [];
    try {
      const db = await openOutboxDb();
      return await new Promise<OutboxRecord[]>((resolve, reject) => {
        const tx = db.transaction(OUTBOX_STORE_NAME, 'readonly');
        const store = tx.objectStore(OUTBOX_STORE_NAME);
        const idx = store.index('by_uid');
        const req = idx.getAll(IDBKeyRange.only(uid));
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? (req.result as OutboxRecord[]) : [];
          rows.sort((a, b) => a.queuedAt - b.queuedAt);
          resolve(rows);
        };
        req.onerror = () => reject(req.error ?? new Error('Outbox read failed.'));
      });
    } catch {
      return [];
    }
  },

  async putMany(records: OutboxRecord[]): Promise<void> {
    if (records.length === 0 || typeof indexedDB === 'undefined') return;
    try {
      const db = await openOutboxDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(OUTBOX_STORE_NAME, 'readwrite');
        const store = tx.objectStore(OUTBOX_STORE_NAME);
        for (const rec of records) {
          store.put(structuredCloneSafe(rec));
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Outbox write failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('Outbox write aborted.'));
      });
    } catch {
      // Do not crash caller if storage quota or IDB is temporarily blocked
    }
  },

  async deleteKeys(keys: string[]): Promise<void> {
    if (keys.length === 0 || typeof indexedDB === 'undefined') return;
    try {
      const db = await openOutboxDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(OUTBOX_STORE_NAME, 'readwrite');
        const store = tx.objectStore(OUTBOX_STORE_NAME);
        for (const key of keys) {
          store.delete(key);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Outbox delete failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('Outbox delete aborted.'));
      });
    } catch {
      // Ignore cleanup errors
    }
  },
};

export interface OutboxFlushTransport {
  commitBatchAndItemFallback: (input: {
    itemsToWrite: WorkspaceItem[];
    itemIdsToDelete: string[];
    boardMetaToWrite: BoardMetaSettings | null;
  }) => Promise<{
    succeededItemIds: string[];
    succeededDeleteIds: string[];
    boardMetaSucceeded: boolean;
    permanentItemFailures: Array<{
      item: WorkspaceItem;
      code: string;
      reason: string;
      path: string;
      failedAt: number;
    }>;
    retryableItemFailures: Array<{
      id: string;
      code: string;
      reason: string;
      path: string;
    }>;
    retryableDeleteFailures: Array<{
      id: string;
      code: string;
      reason: string;
      path: string;
    }>;
    boardMetaFailure?: {
      code: string;
      reason: string;
      retryable: boolean;
      path: string;
    };
  }>;
  waitForServer: () => Promise<void>;
  isOnline?: () => boolean;
}

export interface FlushOutboxResult {
  confirmedKeys: string[];
  confirmedItemIds: string[];
  confirmedDeleteIds: string[];
  boardMetaConfirmed: boolean;
  permanentFailures: Array<{
    item: WorkspaceItem;
    code: string;
    reason: string;
    path: string;
    failedAt: number;
  }>;
  retryableFailures: Array<{
    id: string;
    code: string;
    reason: string;
    path: string;
  }>;
  waitError: { code: string; reason: string; retryable: boolean } | null;
}

/**
 * Sends a snapshot of outbox records to Firestore (using batch + single-item fallback)
 * and deletes outbox entries ONLY AFTER waitForServer() confirms server receipt AND
 * the outbox revision has not been superseded by newer local edits.
 */
export async function flushOutboxBatch(options: {
  uid: string;
  records: OutboxRecord[];
  storage: OutboxStorageAdapter;
  transport: OutboxFlushTransport;
  getLatestRevision?: (key: string) => number | undefined;
  classifyError: (err: unknown) => {
    code: string;
    reason: string;
    retryable: boolean;
  };
}): Promise<FlushOutboxResult> {
  const {
    uid,
    records,
    storage,
    transport,
    getLatestRevision,
    classifyError,
  } = options;

  const itemsToWrite: WorkspaceItem[] = [];
  const itemIdsToDelete: string[] = [];
  let boardMetaToWrite: BoardMetaSettings | null = null;
  const revisionByKey = new Map<string, number>();
  const recordByKey = new Map<string, OutboxRecord>();

  for (const rec of records) {
    if (rec.uid !== uid) continue;
    revisionByKey.set(rec.key, rec.revision);
    recordByKey.set(rec.key, rec);
    if (rec.kind === 'upsert' && rec.item) {
      itemsToWrite.push(rec.item);
    } else if (rec.kind === 'delete') {
      itemIdsToDelete.push(rec.id);
    } else if (rec.kind === 'board_meta' && rec.boardMeta) {
      boardMetaToWrite = rec.boardMeta;
    }
  }

  if (
    itemsToWrite.length === 0 &&
    itemIdsToDelete.length === 0 &&
    boardMetaToWrite === null
  ) {
    return {
      confirmedKeys: [],
      confirmedItemIds: [],
      confirmedDeleteIds: [],
      boardMetaConfirmed: false,
      permanentFailures: [],
      retryableFailures: [],
      waitError: null,
    };
  }

  const commitOutcome = await transport.commitBatchAndItemFallback({
    itemsToWrite,
    itemIdsToDelete,
    boardMetaToWrite,
  });

  const errorUpdates: OutboxRecord[] = [];
  const now = Date.now();

  for (const perm of commitOutcome.permanentItemFailures) {
    const key = makeOutboxKey(uid, perm.item.id);
    const prev = recordByKey.get(key);
    if (prev) {
      errorUpdates.push({
        ...prev,
        lastError: {
          code: perm.code,
          reason: perm.reason,
          retryable: false,
          path: perm.path,
          failedAt: perm.failedAt || now,
        },
      });
    }
  }

  for (const retryItem of commitOutcome.retryableItemFailures) {
    const key = makeOutboxKey(uid, retryItem.id);
    const prev = recordByKey.get(key);
    if (prev) {
      errorUpdates.push({
        ...prev,
        lastError: {
          code: retryItem.code,
          reason: retryItem.reason,
          retryable: true,
          path: retryItem.path,
          failedAt: now,
        },
      });
    }
  }

  for (const retryDel of commitOutcome.retryableDeleteFailures) {
    const key = makeOutboxKey(uid, retryDel.id);
    const prev = recordByKey.get(key);
    if (prev) {
      errorUpdates.push({
        ...prev,
        lastError: {
          code: retryDel.code,
          reason: retryDel.reason,
          retryable: true,
          path: retryDel.path,
          failedAt: now,
        },
      });
    }
  }

  if (commitOutcome.boardMetaFailure) {
    const key = makeOutboxKey(uid, BOARD_META_OUTBOX_ID);
    const prev = recordByKey.get(key);
    if (prev) {
      errorUpdates.push({
        ...prev,
        lastError: {
          code: commitOutcome.boardMetaFailure.code,
          reason: commitOutcome.boardMetaFailure.reason,
          retryable: commitOutcome.boardMetaFailure.retryable,
          path: commitOutcome.boardMetaFailure.path,
          failedAt: now,
        },
      });
    }
  }

  if (errorUpdates.length > 0) {
    await storage.putMany(errorUpdates);
  }

  const candidateItemIds = commitOutcome.succeededItemIds;
  const candidateDeleteIds = commitOutcome.succeededDeleteIds;
  const candidateBoardMeta = commitOutcome.boardMetaSucceeded;

  const hasAnySucceededWrite =
    candidateItemIds.length > 0 ||
    candidateDeleteIds.length > 0 ||
    candidateBoardMeta;

  const allRetryableFailures = [
    ...commitOutcome.retryableItemFailures,
    ...commitOutcome.retryableDeleteFailures,
    ...(commitOutcome.boardMetaFailure?.retryable
      ? [
          {
            id: BOARD_META_OUTBOX_ID,
            code: commitOutcome.boardMetaFailure.code,
            reason: commitOutcome.boardMetaFailure.reason,
            path: commitOutcome.boardMetaFailure.path,
          },
        ]
      : []),
  ];

  // Never empty outbox entries if nothing succeeded or if browser reports offline
  const onlineNow = transport.isOnline ? transport.isOnline() : true;
  if (!hasAnySucceededWrite || !onlineNow) {
    return {
      confirmedKeys: [],
      confirmedItemIds: [],
      confirmedDeleteIds: [],
      boardMetaConfirmed: false,
      permanentFailures: commitOutcome.permanentItemFailures,
      retryableFailures: allRetryableFailures,
      waitError: !onlineNow
        ? { code: 'unavailable', reason: 'Offline', retryable: true }
        : null,
    };
  }

  // Wait for Firestore server confirmation BEFORE removing outbox entries
  try {
    await transport.waitForServer();
  } catch (err) {
    const classified = classifyError(err);
    return {
      confirmedKeys: [],
      confirmedItemIds: [],
      confirmedDeleteIds: [],
      boardMetaConfirmed: false,
      permanentFailures: commitOutcome.permanentItemFailures,
      retryableFailures: allRetryableFailures,
      waitError: classified,
    };
  }

  const confirmedKeys: string[] = [];
  const confirmedItemIds: string[] = [];
  const confirmedDeleteIds: string[] = [];
  let boardMetaConfirmed = false;

  const canConfirmKey = (key: string): boolean => {
    const flushedRev = revisionByKey.get(key);
    if (flushedRev === undefined) return false;
    if (!getLatestRevision) return true;
    const latest = getLatestRevision(key);
    return latest === undefined || latest === flushedRev;
  };

  for (const id of candidateItemIds) {
    const key = makeOutboxKey(uid, id);
    if (canConfirmKey(key)) {
      confirmedKeys.push(key);
      confirmedItemIds.push(id);
    }
  }

  for (const id of candidateDeleteIds) {
    const key = makeOutboxKey(uid, id);
    if (canConfirmKey(key)) {
      confirmedKeys.push(key);
      confirmedDeleteIds.push(id);
    }
  }

  if (candidateBoardMeta) {
    const key = makeOutboxKey(uid, BOARD_META_OUTBOX_ID);
    if (canConfirmKey(key)) {
      confirmedKeys.push(key);
      boardMetaConfirmed = true;
    }
  }

  if (confirmedKeys.length > 0) {
    await storage.deleteKeys(confirmedKeys);
  }

  return {
    confirmedKeys,
    confirmedItemIds,
    confirmedDeleteIds,
    boardMetaConfirmed,
    permanentFailures: commitOutcome.permanentItemFailures,
    retryableFailures: allRetryableFailures,
    waitError: null,
  };
}

export interface MergeRemoteWithOutboxResult {
  items: WorkspaceItem[];
  boardMeta: BoardMetaSettings | null;
  unsyncedItemIds: Set<string>;
  failedRecords: OutboxRecord[];
  retryableRecords: OutboxRecord[];
  hasPendingChanges: boolean;
}

/**
 * Merges Firestore items/meta with local IndexedDB outbox records so unsynced or
 * rejected local items never vanish on refresh or when remote snapshots lag/reject.
 */
export function mergeRemoteWithOutbox(options: {
  remoteItems: WorkspaceItem[];
  remoteBoardMeta: BoardMetaSettings | null;
  outboxRecords: OutboxRecord[];
}): MergeRemoteWithOutboxResult {
  const { remoteItems, remoteBoardMeta, outboxRecords } = options;
  const merged = new Map<string, WorkspaceItem>();
  const deleteIds = new Set<string>();
  const upsertById = new Map<string, OutboxRecord>();
  const unsyncedItemIds = new Set<string>();
  const failedRecords: OutboxRecord[] = [];
  const retryableRecords: OutboxRecord[] = [];
  let boardMeta = remoteBoardMeta;

  for (const rec of outboxRecords) {
    if (rec.kind === 'delete') {
      deleteIds.add(rec.id);
      if (rec.lastError && !rec.lastError.retryable) {
        failedRecords.push(rec);
      } else {
        retryableRecords.push(rec);
      }
    } else if (rec.kind === 'upsert' && rec.item) {
      upsertById.set(rec.id, rec);
      unsyncedItemIds.add(rec.id);
      if (rec.lastError && !rec.lastError.retryable) {
        failedRecords.push(rec);
      } else {
        retryableRecords.push(rec);
      }
    } else if (rec.kind === 'board_meta' && rec.boardMeta) {
      boardMeta = rec.boardMeta;
      if (rec.lastError && !rec.lastError.retryable) {
        failedRecords.push(rec);
      } else {
        retryableRecords.push(rec);
      }
    }
  }

  for (const remote of remoteItems) {
    if (deleteIds.has(remote.id)) continue;
    const pending = upsertById.get(remote.id);
    if (pending?.item) {
      merged.set(remote.id, pending.item);
    } else {
      merged.set(remote.id, remote);
    }
  }

  for (const [id, rec] of upsertById.entries()) {
    if (deleteIds.has(id)) continue;
    if (rec.item) {
      merged.set(id, rec.item);
    }
  }

  return {
    items: Array.from(merged.values()),
    boardMeta,
    unsyncedItemIds,
    failedRecords,
    retryableRecords,
    hasPendingChanges: outboxRecords.length > 0,
  };
}

export interface SyncBannerState {
  kind: 'error' | 'waiting';
  message: string;
  reason?: string;
  unsavedItems: WorkspaceItem[];
}

export function deriveSyncBannerState(options: {
  isOnline: boolean;
  startupCheckError: {
    reason: string;
    projectId: string;
    databaseId: string;
  } | null;
  couldNotSaveItems: Array<{ item: WorkspaceItem; reason: string }>;
  lastWriteErrorReason: string | null;
  outboxRecords: OutboxRecord[];
  showWaitingBanner: boolean;
}): SyncBannerState | null {
  const {
    isOnline,
    startupCheckError,
    couldNotSaveItems,
    lastWriteErrorReason,
    outboxRecords,
    showWaitingBanner,
  } = options;

  const unsavedById = new Map<string, WorkspaceItem>();
  for (const entry of couldNotSaveItems) {
    unsavedById.set(entry.item.id, entry.item);
  }
  for (const rec of outboxRecords) {
    if (rec.kind === 'upsert' && rec.item && !unsavedById.has(rec.id)) {
      unsavedById.set(rec.id, rec.item);
    }
  }
  const unsavedItems = Array.from(unsavedById.values());

  if (startupCheckError) {
    return {
      kind: 'error',
      reason: startupCheckError.reason,
      message: `Cloud storage check failed: ${startupCheckError.reason} (Project: ${startupCheckError.projectId}, Database: ${startupCheckError.databaseId})`,
      unsavedItems,
    };
  }

  if (couldNotSaveItems.length > 0) {
    const first = couldNotSaveItems[0];
    const countLabel =
      couldNotSaveItems.length === 1
        ? '1 item could not be saved'
        : `${couldNotSaveItems.length} items could not be saved`;
    return {
      kind: 'error',
      reason: first.reason,
      message: `${countLabel}: ${first.reason}`,
      unsavedItems,
    };
  }

  if (!isOnline && outboxRecords.length > 0) {
    const n = outboxRecords.length;
    return {
      kind: 'waiting',
      reason: 'Offline',
      message: `Offline: ${n} ${n === 1 ? 'item' : 'items'} waiting to sync`,
      unsavedItems,
    };
  }

  if (lastWriteErrorReason && outboxRecords.length > 0) {
    return {
      kind: 'error',
      reason: lastWriteErrorReason,
      message: `Changes not saved: ${lastWriteErrorReason}`,
      unsavedItems,
    };
  }

  if (lastWriteErrorReason) {
    return {
      kind: 'error',
      reason: lastWriteErrorReason,
      message: `Changes not saved: ${lastWriteErrorReason}`,
      unsavedItems,
    };
  }

  if (showWaitingBanner && outboxRecords.length > 0) {
    const n = outboxRecords.length;
    return {
      kind: 'waiting',
      message: `${n} ${n === 1 ? 'item' : 'items'} waiting to sync`,
      unsavedItems,
    };
  }

  return null;
}

export function deriveTopBarSyncStatus(options: {
  isOnline: boolean;
  startupCheckError: { reason: string } | null;
  couldNotSaveItems: Array<{ reason: string }>;
  lastWriteErrorReason: string | null;
  isSaving: boolean;
  hasUnconfirmedOutbox: boolean;
}): {
  status: 'saved' | 'saving' | 'offline' | 'error';
  label: string;
} {
  const {
    isOnline,
    startupCheckError,
    couldNotSaveItems,
    lastWriteErrorReason,
    isSaving,
    hasUnconfirmedOutbox,
  } = options;

  if (!isOnline) {
    return {
      status: 'offline',
      label: 'Offline, changes will sync later',
    };
  }

  if (isSaving || hasUnconfirmedOutbox) {
    return {
      status: 'saving',
      label: 'Saving',
    };
  }

  if (startupCheckError) {
    return {
      status: 'error',
      label: `Not saved: ${startupCheckError.reason}`,
    };
  }

  if (couldNotSaveItems.length > 0) {
    return {
      status: 'error',
      label: `Not saved: ${couldNotSaveItems[0].reason}`,
    };
  }

  if (lastWriteErrorReason) {
    return {
      status: 'error',
      label: `Not saved: ${lastWriteErrorReason}`,
    };
  }

  return {
    status: 'saved',
    label: 'Saved',
  };
}
