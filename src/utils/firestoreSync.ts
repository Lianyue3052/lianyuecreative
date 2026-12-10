import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  waitForPendingWrites,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  FIREBASE_CONFIG,
  handleFirestoreError,
  OperationType,
} from '../firebase.ts';
import type {
  ActivityEvent,
  ActivityEventType,
  CanvasElement,
  CanvasElementKind,
  ItemType,
  ItemVersion,
  WorkspaceItem,
} from '../types/workspace.ts';
import { ITEM_TYPES } from '../types/workspace.ts';
import { normalizeTagName } from './taskHelpers.ts';
import { recordFirestoreWrites } from './writeBudget.ts';

const VALID_ITEM_TYPES = new Set<ItemType>(ITEM_TYPES.map((d) => d.type));
const VALID_EVENT_TYPES = new Set<ActivityEventType>([
  'created',
  'moved',
  'completed',
  'reopened',
  'checklist_checked',
  'checklist_unchecked',
  'edited',
  'archived',
  'focus_finished',
  'habit_completed',
  'flashcard_reviewed',
  'journal_entry_logged',
]);
const VALID_CANVAS_ELEMENT_KINDS = new Set<CanvasElementKind>([
  'image',
  'text',
  'swatch',
  'frame',
  'link',
]);

export const FIRESTORE_BATCH_LIMIT = 450;
export const FIRESTORE_ITEMS_LIMIT = 3000;
export const FIRESTORE_EVENTS_LIMIT = 3000;
export const FIRESTORE_SETTINGS_LIMIT = 100;
export const FIRESTORE_ITEMS_WARNING_THRESHOLD = 2500;
export const FIRESTORE_EVENTS_WARNING_THRESHOLD = 2500;
export const FIRESTORE_SETTINGS_WARNING_THRESHOLD = 80;
export const ITEM_MAX_SERIALIZED_BYTES = 900_000;
export const STORAGE_CHECK_SETTING_KEY = 'storage_check_v1';

export function estimateSerializedByteSize(value: unknown): number {
  const json = JSON.stringify(value ?? null) ?? 'null';
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(json).length;
  }
  return json.length;
}

export type FirestoreSaveErrorKind =
  | 'permission-denied'
  | 'not-found'
  | 'oversized'
  | 'invalid-data'
  | 'unauthenticated'
  | 'offline'
  | 'unknown';

export interface ClassifiedFirestoreError {
  retryable: boolean;
  kind: FirestoreSaveErrorKind;
  code: string;
  reason: string;
}

function extractRawErrorDetails(err: unknown): { code: string; message: string } {
  if (!err || typeof err !== 'object') {
    return { code: '', message: String(err ?? '') };
  }
  const anyErr = err as { code?: unknown; message?: unknown };
  const rawCode = typeof anyErr.code === 'string' ? anyErr.code : '';
  const rawMsg = typeof anyErr.message === 'string' ? anyErr.message : String(err);

  // Unwrap JSON error wrapped by handleFirestoreError if present
  if (rawMsg.startsWith('{') && rawMsg.includes('"error"')) {
    try {
      const parsed = JSON.parse(rawMsg) as { error?: unknown };
      if (typeof parsed.error === 'string') {
        return { code: rawCode.toLowerCase(), message: parsed.error };
      }
    } catch {
      // Keep rawMsg
    }
  }
  return { code: rawCode.toLowerCase(), message: rawMsg };
}

export function extractFirestoreErrorCode(err: unknown): string {
  const { code, message } = extractRawErrorDetails(err);
  if (code) return code;
  const lower = message.toLowerCase();
  if (lower.includes('permission-denied') || lower.includes('permission_denied') || lower.includes('insufficient permissions')) {
    return 'permission-denied';
  }
  if (lower.includes('not-found') || lower.includes('not_found') || lower.includes('database') && lower.includes('does not exist')) {
    return 'not-found';
  }
  if (lower.includes('unauthenticated')) return 'unauthenticated';
  if (lower.includes('offline') || lower.includes('unavailable')) return 'unavailable';
  if (lower.includes('invalid-argument')) return 'invalid-argument';
  return 'unknown';
}

export function logFirestoreWriteFailure(err: unknown, path: string): void {
  const code = extractFirestoreErrorCode(err);
  console.error('Firestore write failed:', { code, path });
}

export async function waitForServerConfirmation(): Promise<void> {
  await waitForPendingWrites(db);
}

export function classifyFirestoreSaveError(err: unknown): ClassifiedFirestoreError {
  const { code, message } = extractRawErrorDetails(err);
  const lower = `${code} ${message}`.toLowerCase();

  if (
    code === 'permission-denied' ||
    lower.includes('permission-denied') ||
    lower.includes('permission_denied') ||
    lower.includes('missing or insufficient permissions')
  ) {
    return {
      retryable: false,
      kind: 'permission-denied',
      code: 'permission-denied',
      reason: 'Security rules rejected this write',
    };
  }

  if (
    code === 'not-found' ||
    lower.includes('not-found') ||
    lower.includes('not_found') ||
    (lower.includes('database') && lower.includes('does not exist'))
  ) {
    return {
      retryable: false,
      kind: 'not-found',
      code: 'not-found',
      reason: 'Database not found',
    };
  }

  if (
    code === 'unauthenticated' ||
    lower.includes('unauthenticated') ||
    lower.includes('auth/user-token-expired')
  ) {
    return {
      retryable: true,
      kind: 'unauthenticated',
      code: 'unauthenticated',
      reason: 'Not signed in',
    };
  }

  if (
    lower.includes('exceeds the maximum allowed size') ||
    lower.includes('1,048,576') ||
    lower.includes('1048576') ||
    lower.includes('too large') ||
    lower.includes('entity too large') ||
    lower.includes('maximum size')
  ) {
    return {
      retryable: false,
      kind: 'oversized',
      code: code || 'invalid-argument',
      reason: 'Too large to save. Split it into smaller items.',
    };
  }

  if (
    code === 'invalid-argument' ||
    lower.includes('invalid item') ||
    lower.includes('unsupported field value') ||
    lower.includes('function doc()') ||
    lower.includes('payload must be') ||
    lower.includes('title must be') ||
    lower.includes('tags must be')
  ) {
    return {
      retryable: false,
      kind: 'invalid-data',
      code: code || 'invalid-argument',
      reason: 'Invalid data',
    };
  }

  if (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    code === 'cancelled' ||
    code === 'internal' ||
    code === 'resource-exhausted' ||
    lower.includes('offline') ||
    lower.includes('network') ||
    lower.includes('failed to fetch') ||
    lower.includes('timeout') ||
    lower.includes('unavailable')
  ) {
    return {
      retryable: true,
      kind: 'offline',
      code: code || 'unavailable',
      reason: 'Offline',
    };
  }

  if (!code) {
    // Plain JS validation errors thrown before Firestore call are non-retryable
    if (err instanceof TypeError || (err instanceof Error && !lower.includes('network'))) {
      return {
        retryable: false,
        kind: 'invalid-data',
        code: 'invalid-argument',
        reason: message || 'Item could not be saved.',
      };
    }
  }

  return {
    retryable: true,
    kind: 'unknown',
    code: code || 'unknown',
    reason: message || 'Temporary save error. Will retry automatically.',
  };
}

export function formatCloudStorageErrorReason(err: unknown): string {
  const classified = classifyFirestoreSaveError(err);
  if (classified.kind === 'permission-denied') return 'Security rules rejected this write';
  if (classified.kind === 'not-found') return 'Database not found';
  if (classified.kind === 'unauthenticated') return 'Not signed in';
  if (classified.kind === 'offline') return 'Offline';
  if (classified.kind === 'oversized') return 'Too large to save';
  if (classified.kind === 'invalid-data') return 'Invalid data';
  return classified.reason;
}

export function sanitizeDocId(raw: string, fallbackPrefix = 'doc'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  if (cleaned.length > 0) return cleaned;
  return `${fallbackPrefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export function stripUndefinedDeep<T>(value: T): T {
  if (value === undefined) {
    return null as T;
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .filter((entry) => entry !== undefined)
      .map((entry) => stripUndefinedDeep(entry)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v === undefined) continue;
    out[k] = stripUndefinedDeep(v);
  }
  return out as T;
}

export function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableSerialize(v)).join(',')}]`;
  }
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys
    .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
    .map(
      (k) =>
        `${JSON.stringify(k)}:${stableSerialize(
          (value as Record<string, unknown>)[k]
        )}`
    )
    .join(',')}}`;
}

export interface KnownItemMeta {
  type: ItemType;
  createdAt: number;
  hash: string;
}

export function validateAndNormalizeItemForFirestore(
  rawItem: WorkspaceItem,
  existingMeta?: Pick<KnownItemMeta, 'type' | 'createdAt'>
): WorkspaceItem {
  if (!rawItem || typeof rawItem !== 'object') {
    throw new Error('Item payload must be an object.');
  }
  if (typeof rawItem.type !== 'string' || !VALID_ITEM_TYPES.has(rawItem.type)) {
    throw new Error(`Invalid item type: ${String(rawItem.type)}`);
  }
  if (typeof rawItem.title !== 'string') {
    throw new Error('Item title must be a string.');
  }
  if (!Array.isArray(rawItem.tags) || rawItem.tags.some((t) => typeof t !== 'string')) {
    throw new Error('Item tags must be a list of strings.');
  }

  const id = sanitizeDocId(rawItem.id, rawItem.type);
  const effectiveType = existingMeta ? existingMeta.type : rawItem.type;
  const createdAt = existingMeta
    ? existingMeta.createdAt
    : typeof rawItem.createdAt === 'number' && Number.isFinite(rawItem.createdAt)
    ? Math.max(0, rawItem.createdAt)
    : Date.now();
  const updatedAt =
    typeof rawItem.updatedAt === 'number' && Number.isFinite(rawItem.updatedAt)
      ? Math.max(0, rawItem.updatedAt)
      : Date.now();
  const archivedAt =
    typeof rawItem.archivedAt === 'number' && Number.isFinite(rawItem.archivedAt)
      ? Math.max(0, rawItem.archivedAt)
      : null;

  const cleanTags = Array.from(
    new Set(
      rawItem.tags
        .map((t) => normalizeTagName(t).slice(0, 64))
        .filter((t) => t.length > 0)
    )
  ).slice(0, 20);

  const cleanLinks = Array.isArray(rawItem.links)
    ? Array.from(
        new Set(
          rawItem.links
            .filter((l): l is string => typeof l === 'string' && l.trim().length > 0)
            .map((l) => l.trim().slice(0, 128))
        )
      ).slice(0, 200)
    : [];

  const body =
    typeof rawItem.body === 'string' ? rawItem.body.slice(0, 900_000) : '';

  const rawData =
    rawItem.data && typeof rawItem.data === 'object' && !Array.isArray(rawItem.data)
      ? stripUndefinedDeep(rawItem.data)
      : ({} as WorkspaceItem['data']);

  return {
    id,
    type: effectiveType,
    title: rawItem.title.slice(0, 500),
    body,
    tags: cleanTags,
    links: cleanLinks,
    createdAt,
    updatedAt,
    archivedAt,
    data: rawData,
  };
}

export function validateAndNormalizeVersionForFirestore(
  rawVersion: ItemVersion
): ItemVersion {
  if (!rawVersion || typeof rawVersion !== 'object') {
    throw new Error('Version payload must be an object.');
  }
  const normalizedSnapshot = validateAndNormalizeItemForFirestore(
    rawVersion.snapshot
  );
  const itemId = sanitizeDocId(
    rawVersion.itemId || normalizedSnapshot.id,
    normalizedSnapshot.type
  );
  const id = sanitizeDocId(rawVersion.id, 'ver');
  return {
    id,
    itemId,
    timestamp:
      typeof rawVersion.timestamp === 'number' && Number.isFinite(rawVersion.timestamp)
        ? Math.max(0, rawVersion.timestamp)
        : Date.now(),
    summary:
      typeof rawVersion.summary === 'string'
        ? rawVersion.summary.slice(0, 500)
        : 'Saved snapshot',
    ...(rawVersion.kind
      ? { kind: rawVersion.kind === 'auto' ? 'auto' : 'manual' }
      : {}),
    snapshot: {
      ...normalizedSnapshot,
      id: itemId,
    },
  };
}

export interface FirestoreSettingsDocument<T = unknown> {
  key: string;
  value: T;
  updatedAt: number;
}

export function validateAndNormalizeSettingsDoc<T>(
  rawKey: string,
  value: T,
  updatedAt = Date.now()
): FirestoreSettingsDocument<T> {
  const key = sanitizeDocId(rawKey, 'setting');
  return {
    key,
    value: stripUndefinedDeep(value === undefined ? (null as T) : value),
    updatedAt:
      typeof updatedAt === 'number' && Number.isFinite(updatedAt)
        ? Math.max(0, updatedAt)
        : Date.now(),
  };
}

export function validateAndNormalizeActivityEvent(
  raw: ActivityEvent
): ActivityEvent {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Activity event must be an object.');
  }
  if (!VALID_EVENT_TYPES.has(raw.type)) {
    throw new Error(`Invalid activity event type: ${String(raw.type)}`);
  }
  const id = sanitizeDocId(raw.id, 'evt');
  const timestamp =
    typeof raw.timestamp === 'number' && Number.isFinite(raw.timestamp)
      ? Math.max(0, raw.timestamp)
      : Date.now();
  const dateIso =
    typeof raw.dateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.dateIso)
      ? raw.dateIso
      : new Date(timestamp).toISOString().slice(0, 10);
  const itemId =
    typeof raw.itemId === 'string' && raw.itemId.trim().length > 0
      ? raw.itemId.trim().slice(0, 128)
      : 'workspace';

  const normalized: ActivityEvent = {
    id,
    type: raw.type,
    timestamp,
    dateIso,
    itemId,
  };

  if (typeof raw.itemTitle === 'string') {
    normalized.itemTitle = raw.itemTitle.slice(0, 500);
  }
  if (typeof raw.fromStage === 'string') {
    normalized.fromStage = raw.fromStage.slice(0, 120);
  }
  if (typeof raw.toStage === 'string') {
    normalized.toStage = raw.toStage.slice(0, 120);
  }
  if (typeof raw.subtaskTitle === 'string') {
    normalized.subtaskTitle = raw.subtaskTitle.slice(0, 300);
  }
  if (typeof raw.minutes === 'number' && Number.isFinite(raw.minutes)) {
    normalized.minutes = Math.max(0, Math.min(1440, Math.round(raw.minutes)));
  }
  if (typeof raw.dueDateAtCompletion === 'string') {
    normalized.dueDateAtCompletion = raw.dueDateAtCompletion.slice(0, 40);
  }
  if (typeof raw.subjectId === 'string') {
    normalized.subjectId = raw.subjectId.slice(0, 128);
  }
  if (typeof raw.subjectTitle === 'string') {
    normalized.subjectTitle = raw.subjectTitle.slice(0, 300);
  }
  if (typeof raw.deckId === 'string') {
    normalized.deckId = raw.deckId.slice(0, 128);
  }

  return normalized;
}

export interface WorkspaceSnapshotCallbacks {
  onItemsSnapshot: (
    items: WorkspaceItem[],
    meta: { fromCache: boolean; hasPendingWrites: boolean; docCount: number }
  ) => void;
  onSettingsSnapshot: (
    settings: Record<string, unknown>,
    meta: { fromCache: boolean; hasPendingWrites: boolean; docCount: number }
  ) => void;
  onEventsSnapshot: (
    events: ActivityEvent[],
    meta: { fromCache: boolean; hasPendingWrites: boolean; docCount: number }
  ) => void;
  onError: (err: Error) => void;
}

export function subscribeUserWorkspace(
  uid: string,
  callbacks: WorkspaceSnapshotCallbacks
): Unsubscribe {
  const itemsRef = query(
    collection(db, 'users', uid, 'items'),
    limit(FIRESTORE_ITEMS_LIMIT)
  );
  const settingsRef = query(
    collection(db, 'users', uid, 'settings'),
    limit(FIRESTORE_SETTINGS_LIMIT)
  );
  const eventsRef = query(
    collection(db, 'users', uid, 'events'),
    orderBy('timestamp', 'desc'),
    limit(FIRESTORE_EVENTS_LIMIT)
  );

  const reportError = (err: unknown, op: OperationType, path: string) => {
    try {
      handleFirestoreError(err, op, path);
    } catch (wrapped) {
      callbacks.onError(
        wrapped instanceof Error ? wrapped : new Error(String(wrapped))
      );
    }
  };

  const unsubItems = onSnapshot(
    itemsRef,
    { includeMetadataChanges: true },
    (snap) => {
      const items: WorkspaceItem[] = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data() as WorkspaceItem;
        if (data && typeof data.id === 'string' && typeof data.type === 'string') {
          items.push(data);
        }
      });
      callbacks.onItemsSnapshot(items, {
        fromCache: snap.metadata.fromCache,
        hasPendingWrites: snap.metadata.hasPendingWrites,
        docCount: snap.size,
      });
    },
    (err) => reportError(err, OperationType.LIST, `users/${uid}/items`)
  );

  const unsubSettings = onSnapshot(
    settingsRef,
    { includeMetadataChanges: true },
    (snap) => {
      const out: Record<string, unknown> = {};
      snap.forEach((docSnap) => {
        const data = docSnap.data() as Partial<FirestoreSettingsDocument>;
        const key = typeof data.key === 'string' ? data.key : docSnap.id;
        out[key] = data.value;
      });
      callbacks.onSettingsSnapshot(out, {
        fromCache: snap.metadata.fromCache,
        hasPendingWrites: snap.metadata.hasPendingWrites,
        docCount: snap.size,
      });
    },
    (err) => reportError(err, OperationType.LIST, `users/${uid}/settings`)
  );

  const unsubEvents = onSnapshot(
    eventsRef,
    { includeMetadataChanges: true },
    (snap) => {
      const events: ActivityEvent[] = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data() as ActivityEvent;
        if (data && typeof data.id === 'string' && typeof data.type === 'string') {
          events.push(data);
        }
      });
      callbacks.onEventsSnapshot(events, {
        fromCache: snap.metadata.fromCache,
        hasPendingWrites: snap.metadata.hasPendingWrites,
        docCount: snap.size,
      });
    },
    (err) => reportError(err, OperationType.LIST, `users/${uid}/events`)
  );

  return () => {
    unsubItems();
    unsubSettings();
    unsubEvents();
  };
}

export async function fetchUserWorkspaceOnce(uid: string): Promise<{
  items: WorkspaceItem[];
  settings: Record<string, unknown>;
  events: ActivityEvent[];
}> {
  try {
    const [itemsSnap, settingsSnap, eventsSnap] = await Promise.all([
      getDocs(
        query(collection(db, 'users', uid, 'items'), limit(FIRESTORE_ITEMS_LIMIT))
      ),
      getDocs(
        query(
          collection(db, 'users', uid, 'settings'),
          limit(FIRESTORE_SETTINGS_LIMIT)
        )
      ),
      getDocs(
        query(
          collection(db, 'users', uid, 'events'),
          orderBy('timestamp', 'desc'),
          limit(FIRESTORE_EVENTS_LIMIT)
        )
      ),
    ]);

    const items: WorkspaceItem[] = [];
    itemsSnap.forEach((d) => items.push(d.data() as WorkspaceItem));

    const settings: Record<string, unknown> = {};
    settingsSnap.forEach((d) => {
      const data = d.data() as Partial<FirestoreSettingsDocument>;
      settings[data.key ?? d.id] = data.value;
    });

    const events: ActivityEvent[] = [];
    eventsSnap.forEach((d) => events.push(d.data() as ActivityEvent));

    return { items, settings, events };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}`);
  }
}

export async function fetchSettingDoc<T>(
  uid: string,
  rawKey: string
): Promise<T | null> {
  const key = sanitizeDocId(rawKey, 'setting');
  const path = `users/${uid}/settings/${key}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'settings', key));
    if (!snap.exists()) return null;
    const data = snap.data() as Partial<FirestoreSettingsDocument<T>>;
    return (data.value ?? null) as T | null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function setSettingDoc<T>(
  uid: string,
  rawKey: string,
  value: T
): Promise<void> {
  const normalized = validateAndNormalizeSettingsDoc(rawKey, value);
  const path = `users/${uid}/settings/${normalized.key}`;
  try {
    await setDoc(doc(db, 'users', uid, 'settings', normalized.key), normalized);
    recordFirestoreWrites(1);
  } catch (err) {
    logFirestoreWriteFailure(err, path);
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function listItemVersions(
  uid: string,
  itemId: string
): Promise<ItemVersion[]> {
  const cleanItemId = sanitizeDocId(itemId, 'item');
  const path = `users/${uid}/items/${cleanItemId}/versions`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'users', uid, 'items', cleanItemId, 'versions'),
        orderBy('timestamp', 'desc'),
        limit(200)
      )
    );
    const out: ItemVersion[] = [];
    snap.forEach((d) => {
      out.push(d.data() as ItemVersion);
    });
    return out;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export function selectCreateOnlyVersions<
  T extends { id: string; itemId: string },
>(incoming: T[], existingKeys: Set<string>): T[] {
  const seen = new Set<string>(existingKeys);
  const out: T[] = [];
  for (const version of incoming) {
    const key = `${version.itemId}:${version.id}`;
    if (seen.has(key) || seen.has(version.id)) {
      continue;
    }
    seen.add(key);
    out.push(version);
  }
  return out;
}

export interface CreateOnlyVersionAdapter {
  exists: (itemId: string, versionId: string) => Promise<boolean>;
  createBatch: (versions: ItemVersion[]) => Promise<void>;
}

export async function createOnlyVersionsWithAdapter(
  versions: ItemVersion[],
  adapter: CreateOnlyVersionAdapter
): Promise<{ created: ItemVersion[]; skippedExisting: ItemVersion[] }> {
  if (versions.length === 0) {
    return { created: [], skippedExisting: [] };
  }
  const normalized = versions.map((raw) =>
    validateAndNormalizeVersionForFirestore(raw)
  );
  const uniqueIncoming = selectCreateOnlyVersions(normalized, new Set());
  const existingKeys = new Set<string>();
  const chunkSize = 10;
  for (let i = 0; i < uniqueIncoming.length; i += chunkSize) {
    const slice = uniqueIncoming.slice(i, i + chunkSize);
    const checks = await Promise.all(
      slice.map(async (v) => ({
        version: v,
        exists: await adapter.exists(v.itemId, v.id),
      }))
    );
    for (const check of checks) {
      if (check.exists) {
        existingKeys.add(`${check.version.itemId}:${check.version.id}`);
      }
    }
  }
  const toCreate = selectCreateOnlyVersions(uniqueIncoming, existingKeys);
  const createdKeys = new Set(toCreate.map((v) => `${v.itemId}:${v.id}`));
  const skippedExisting = uniqueIncoming.filter(
    (v) => !createdKeys.has(`${v.itemId}:${v.id}`)
  );
  if (toCreate.length > 0) {
    await adapter.createBatch(toCreate);
  }
  return { created: toCreate, skippedExisting };
}

export async function saveManualItemVersion(
  uid: string,
  item: WorkspaceItem,
  summary: string,
  kind: 'manual' | 'auto' = 'manual'
): Promise<ItemVersion> {
  const cleanItem = validateAndNormalizeItemForFirestore(item);
  const version = validateAndNormalizeVersionForFirestore({
    id: `ver-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    itemId: cleanItem.id,
    timestamp: Date.now(),
    summary: summary.trim() || 'Saved snapshot',
    kind,
    snapshot: cleanItem,
  });
  const ref = doc(db, 'users', uid, 'items', cleanItem.id, 'versions', version.id);
  const path = `users/${uid}/items/${cleanItem.id}/versions/${version.id}`;
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      return existing.data() as ItemVersion;
    }
    await setDoc(ref, version);
    recordFirestoreWrites(1);
    return version;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveScreenplayAutoVersionAndPrune(
  uid: string,
  item: WorkspaceItem,
  existingVersions: ItemVersion[],
  summary = 'Automatic snapshot',
  maxAutoVersions = 30
): Promise<ItemVersion[]> {
  const cleanItem = validateAndNormalizeItemForFirestore(item);
  const newVersion = validateAndNormalizeVersionForFirestore({
    id: `ver-auto-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    itemId: cleanItem.id,
    timestamp: Date.now(),
    summary: summary.trim() || 'Automatic snapshot',
    kind: 'auto',
    snapshot: cleanItem,
  });

  const existingAuto = existingVersions
    .filter((v) => v.kind === 'auto')
    .sort((a, b) => b.timestamp - a.timestamp);
  const keepCount = Math.max(0, maxAutoVersions - 1);
  const toPrune = existingAuto.slice(keepCount);
  const pruneIds = new Set(toPrune.map((v) => v.id));

  const newRef = doc(
    db,
    'users',
    uid,
    'items',
    cleanItem.id,
    'versions',
    newVersion.id
  );
  const existingSnap = await getDoc(newRef);
  const alreadyExists =
    existingSnap.exists() || existingVersions.some((v) => v.id === newVersion.id);

  const ops: BatchOperation[] = [
    ...(!alreadyExists
      ? [
          {
            kind: 'set' as const,
            ref: newRef,
            data: newVersion,
          },
        ]
      : []),
    ...toPrune.map((v) => ({
      kind: 'delete' as const,
      ref: doc(db, 'users', uid, 'items', cleanItem.id, 'versions', v.id),
    })),
  ];

  if (ops.length > 0) {
    await executeBatchedOperations(
      ops,
      `users/${uid}/items/${cleanItem.id}/versions`
    );
  }

  return [
    ...(!alreadyExists ? [newVersion] : []),
    ...existingVersions.filter((v) => !pruneIds.has(v.id)),
  ].sort((a, b) => b.timestamp - a.timestamp);
}

export async function fetchVersionsForItems(
  uid: string,
  items: WorkspaceItem[]
): Promise<ItemVersion[]> {
  const candidates = items.filter(
    (i) =>
      i.type === 'prompt' ||
      i.type === 'note' ||
      i.type === 'chain' ||
      i.type === 'recipe' ||
      i.type === 'screenplay'
  );
  const results: ItemVersion[] = [];
  const chunkSize = 8;
  for (let i = 0; i < candidates.length; i += chunkSize) {
    const slice = candidates.slice(i, i + chunkSize);
    const lists = await Promise.all(
      slice.map((item) => listItemVersions(uid, item.id))
    );
    for (const list of lists) {
      results.push(...list);
    }
  }
  return results.sort((a, b) => b.timestamp - a.timestamp);
}

function clampFiniteNumber(val: unknown, fallback: number, min: number, max: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

export function validateAndNormalizeCanvasElementForFirestore(
  raw: CanvasElement,
  boardIdOverride?: string
): CanvasElement {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Canvas element payload must be an object.');
  }
  const boardId = sanitizeDocId(boardIdOverride ?? raw.boardId, 'mb');
  const id = sanitizeDocId(raw.id, 'ce');
  const kind: CanvasElementKind = VALID_CANVAS_ELEMENT_KINDS.has(raw.kind)
    ? raw.kind
    : 'text';
  const now = Date.now();
  const createdAt =
    typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
      ? Math.max(0, raw.createdAt)
      : now;
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
      ? Math.max(0, raw.updatedAt)
      : now;

  const out: CanvasElement = {
    id,
    boardId,
    kind,
    x: clampFiniteNumber(raw.x, 0, -1_000_000, 1_000_000),
    y: clampFiniteNumber(raw.y, 0, -1_000_000, 1_000_000),
    width: clampFiniteNumber(raw.width, 200, 4, 100_000),
    height: clampFiniteNumber(raw.height, 140, 4, 100_000),
    rotation: clampFiniteNumber(raw.rotation, 0, -360, 360),
    zOrder: clampFiniteNumber(raw.zOrder, 0, -1_000_000, 1_000_000),
    content: typeof raw.content === 'string' ? raw.content.slice(0, 20_000) : '',
    caption: typeof raw.caption === 'string' ? raw.caption.slice(0, 1000) : '',
    sourceUrl:
      typeof raw.sourceUrl === 'string' ? raw.sourceUrl.slice(0, 2000) : '',
    createdAt,
    updatedAt,
  };

  if (typeof raw.parentFrameId === 'string' && raw.parentFrameId.trim()) {
    out.parentFrameId = sanitizeDocId(raw.parentFrameId, 'fr');
  } else if (raw.parentFrameId === null) {
    out.parentFrameId = null;
  }
  if (typeof raw.thumbnailRef === 'string' && raw.thumbnailRef.trim()) {
    out.thumbnailRef = raw.thumbnailRef.trim().slice(0, 200);
  } else if (raw.thumbnailRef === null) {
    out.thumbnailRef = null;
  }
  if (typeof raw.highDetail === 'boolean') {
    out.highDetail = raw.highDetail;
  }
  if (
    typeof raw.naturalWidth === 'number' &&
    Number.isFinite(raw.naturalWidth) &&
    raw.naturalWidth >= 1
  ) {
    out.naturalWidth = Math.min(20_000, Math.round(raw.naturalWidth));
  }
  if (
    typeof raw.naturalHeight === 'number' &&
    Number.isFinite(raw.naturalHeight) &&
    raw.naturalHeight >= 1
  ) {
    out.naturalHeight = Math.min(20_000, Math.round(raw.naturalHeight));
  }
  if (typeof raw.aspectLocked === 'boolean') {
    out.aspectLocked = raw.aspectLocked;
  }
  if (Array.isArray(raw.palette)) {
    const cleanPalette = raw.palette
      .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      .map((p) => p.trim().slice(0, 32))
      .slice(0, 12);
    if (cleanPalette.length > 0) {
      out.palette = cleanPalette;
    }
  }

  return out;
}

export async function listCanvasElements(
  uid: string,
  boardId: string
): Promise<CanvasElement[]> {
  const cleanBoardId = sanitizeDocId(boardId, 'mb');
  const path = `users/${uid}/items/${cleanBoardId}/elements`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'users', uid, 'items', cleanBoardId, 'elements'),
        limit(1500)
      )
    );
    const out: CanvasElement[] = [];
    snap.forEach((d) => {
      out.push(d.data() as CanvasElement);
    });
    return out.sort(
      (a, b) => a.zOrder - b.zOrder || a.createdAt - b.createdAt
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function commitCanvasElementsBatched(
  uid: string,
  boardId: string,
  options: {
    upserts?: CanvasElement[];
    deleteIds?: string[];
  }
): Promise<void> {
  const cleanBoardId = sanitizeDocId(boardId, 'mb');
  const ops: BatchOperation[] = [];
  const deleteSet = new Set(
    (options.deleteIds ?? []).map((id) => sanitizeDocId(id, 'ce'))
  );

  for (const raw of options.upserts ?? []) {
    const clean = validateAndNormalizeCanvasElementForFirestore(
      raw,
      cleanBoardId
    );
    if (deleteSet.has(clean.id)) continue;
    ops.push({
      kind: 'set',
      ref: doc(
        db,
        'users',
        uid,
        'items',
        cleanBoardId,
        'elements',
        clean.id
      ),
      data: clean,
    });
  }

  for (const delId of deleteSet) {
    ops.push({
      kind: 'delete',
      ref: doc(db, 'users', uid, 'items', cleanBoardId, 'elements', delId),
    });
  }

  if (ops.length > 0) {
    await executeBatchedOperations(
      ops,
      `users/${uid}/items/${cleanBoardId}/elements`
    );
  }
}

export async function fetchAllCanvasElements(
  uid: string,
  items: WorkspaceItem[]
): Promise<CanvasElement[]> {
  const boards = items.filter((i) => i.type === 'moodboard');
  const out: CanvasElement[] = [];
  const chunkSize = 8;
  for (let i = 0; i < boards.length; i += chunkSize) {
    const slice = boards.slice(i, i + chunkSize);
    const lists = await Promise.all(
      slice.map((b) => listCanvasElements(uid, b.id))
    );
    for (const list of lists) {
      out.push(...list);
    }
  }
  return out;
}

export async function deleteBoardCanvasElements(
  uid: string,
  boardId: string
): Promise<string[]> {
  const cleanBoardId = sanitizeDocId(boardId, 'mb');
  const existing = await listCanvasElements(uid, cleanBoardId);
  if (existing.length === 0) return [];
  const imageIds: string[] = [];
  for (const el of existing) {
    if (el.kind === 'image' && el.content.startsWith('file://')) {
      imageIds.push(el.content.slice('file://'.length));
    }
    if (el.thumbnailRef && el.thumbnailRef.startsWith('file://')) {
      imageIds.push(el.thumbnailRef.slice('file://'.length));
    }
  }
  await commitCanvasElementsBatched(uid, cleanBoardId, {
    deleteIds: existing.map((e) => e.id),
  });
  return imageIds;
}

interface BatchOperation {
  kind: 'set' | 'delete';
  ref: ReturnType<typeof doc>;
  data?: unknown;
  itemId?: string;
  settingKey?: string;
  path?: string;
}

export interface ChunkFallbackRunner<TOp> {
  commitBatch: (chunk: TOp[]) => Promise<void>;
  commitSingle: (op: TOp) => Promise<void>;
  getPath?: (op: TOp) => string;
  onRecordedWrites?: (count: number) => void;
  batchLimit?: number;
}

export interface ChunkFallbackOutcome<TOp> {
  succeededOps: TOp[];
  permanentFailures: Array<{
    op: TOp;
    code: string;
    reason: string;
    path: string;
    error: unknown;
  }>;
  retryableFailures: Array<{
    op: TOp;
    code: string;
    reason: string;
    path: string;
    error: unknown;
  }>;
}

export async function executeChunkedWritesWithFallback<TOp>(
  ops: TOp[],
  runner: ChunkFallbackRunner<TOp>
): Promise<ChunkFallbackOutcome<TOp>> {
  const succeededOps: TOp[] = [];
  const permanentFailures: Array<{
    op: TOp;
    code: string;
    reason: string;
    path: string;
    error: unknown;
  }> = [];
  const retryableFailures: Array<{
    op: TOp;
    code: string;
    reason: string;
    path: string;
    error: unknown;
  }> = [];
  const limitPerBatch = runner.batchLimit ?? FIRESTORE_BATCH_LIMIT;

  for (let i = 0; i < ops.length; i += limitPerBatch) {
    const chunk = ops.slice(i, i + limitPerBatch);
    try {
      await runner.commitBatch(chunk);
      runner.onRecordedWrites?.(chunk.length);
      succeededOps.push(...chunk);
    } catch {
      // Retry operations one by one so a single failing item never blocks sibling writes
      for (const op of chunk) {
        const path = runner.getPath?.(op) ?? 'unknown';
        try {
          await runner.commitSingle(op);
          runner.onRecordedWrites?.(1);
          succeededOps.push(op);
        } catch (singleErr) {
          logFirestoreWriteFailure(singleErr, path);
          const classified = classifyFirestoreSaveError(singleErr);
          if (classified.retryable) {
            retryableFailures.push({
              op,
              code: classified.code,
              reason: classified.reason,
              path,
              error: singleErr,
            });
          } else {
            permanentFailures.push({
              op,
              code: classified.code,
              reason: classified.reason,
              path,
              error: singleErr,
            });
          }
        }
      }
    }
  }

  return { succeededOps, permanentFailures, retryableFailures };
}

async function commitBatchOpsDirect(chunk: BatchOperation[]): Promise<void> {
  const batch = writeBatch(db);
  for (const op of chunk) {
    if (op.kind === 'set') {
      batch.set(op.ref, op.data);
    } else {
      batch.delete(op.ref);
    }
  }
  await batch.commit();
}

async function commitSingleOpDirect(op: BatchOperation): Promise<void> {
  if (op.kind === 'set') {
    await setDoc(op.ref, op.data);
  } else {
    await deleteDoc(op.ref);
  }
}

async function executeBatchedOperations(
  ops: BatchOperation[],
  errorPath: string
): Promise<void> {
  const outcome = await executeChunkedWritesWithFallback(ops, {
    commitBatch: commitBatchOpsDirect,
    commitSingle: commitSingleOpDirect,
    getPath: (op) => op.path || errorPath,
    onRecordedWrites: (count) => recordFirestoreWrites(count),
  });
  const firstFailure =
    outcome.retryableFailures[0] ?? outcome.permanentFailures[0];
  if (firstFailure) {
    handleFirestoreError(
      firstFailure.error,
      OperationType.WRITE,
      firstFailure.op.path || errorPath
    );
  }
}

export interface CouldNotSaveItem {
  item: WorkspaceItem;
  code?: string;
  path?: string;
  reason: string;
  failedAt: number;
}

export interface CommitWorkspaceFallbackResult {
  nextKnownItemMeta: Map<string, KnownItemMeta>;
  succeededItemIds: string[];
  succeededDeleteIds: string[];
  succeededSettingKeys: string[];
  permanentItemFailures: Array<{
    item: WorkspaceItem;
    code: string;
    path: string;
    reason: string;
    failedAt: number;
  }>;
  permanentSettingFailures: Array<{
    key: string;
    code: string;
    path: string;
    reason: string;
  }>;
  retryableItemIds: string[];
  retryableItemFailures: Array<{
    id: string;
    code: string;
    path: string;
    reason: string;
  }>;
  retryableDeleteIds: string[];
  retryableDeleteFailures: Array<{
    id: string;
    code: string;
    path: string;
    reason: string;
  }>;
  retryableSettings: Array<{
    key: string;
    value: unknown;
    code: string;
    path: string;
    reason: string;
  }>;
  firstRetryableError?: unknown;
}

export async function commitWorkspaceChangesWithFallback(
  uid: string,
  options: {
    itemsToWrite?: WorkspaceItem[];
    itemIdsToDelete?: string[];
    settingsToWrite?: Array<{ key: string; value: unknown }>;
    knownItemMeta?: Map<string, KnownItemMeta>;
  }
): Promise<CommitWorkspaceFallbackResult> {
  const nextKnownItemMeta = new Map(options.knownItemMeta ?? []);
  const permanentItemFailures: CommitWorkspaceFallbackResult['permanentItemFailures'] = [];
  const permanentSettingFailures: CommitWorkspaceFallbackResult['permanentSettingFailures'] = [];
  const rawItemById = new Map<string, WorkspaceItem>();
  const pendingMetaById = new Map<string, KnownItemMeta>();
  const ops: BatchOperation[] = [];
  const settingValueByKey = new Map<string, unknown>();
  const now = Date.now();

  for (const rawItem of options.itemsToWrite ?? []) {
    if (!rawItem || typeof rawItem !== 'object' || typeof rawItem.id !== 'string') {
      continue;
    }
    rawItemById.set(rawItem.id, rawItem);
    const itemPath = `users/${uid}/items/${sanitizeDocId(rawItem.id, rawItem.type || 'item')}`;

    // Pre-check serialized byte size before truncation in validateAndNormalizeItemForFirestore
    if (estimateSerializedByteSize(rawItem) > ITEM_MAX_SERIALIZED_BYTES) {
      const sizeErr = new Error('Too large to save. Split it into smaller items.');
      logFirestoreWriteFailure(sizeErr, itemPath);
      permanentItemFailures.push({
        item: rawItem,
        code: 'invalid-argument',
        path: itemPath,
        reason: 'Too large to save. Split it into smaller items.',
        failedAt: now,
      });
      continue;
    }

    const existing = nextKnownItemMeta.get(rawItem.id);
    if (existing && existing.type !== rawItem.type) {
      ops.push({
        kind: 'delete',
        itemId: rawItem.id,
        path: `users/${uid}/items/${rawItem.id}`,
        ref: doc(db, 'users', uid, 'items', rawItem.id),
      });
      nextKnownItemMeta.delete(rawItem.id);
    }

    let clean: WorkspaceItem;
    try {
      clean = validateAndNormalizeItemForFirestore(
        rawItem,
        nextKnownItemMeta.get(rawItem.id)
      );
    } catch (err) {
      logFirestoreWriteFailure(err, itemPath);
      const classified = classifyFirestoreSaveError(err);
      permanentItemFailures.push({
        item: rawItem,
        code: classified.code,
        path: itemPath,
        reason: classified.reason,
        failedAt: now,
      });
      continue;
    }

    const cleanPath = `users/${uid}/items/${clean.id}`;
    if (estimateSerializedByteSize(clean) > ITEM_MAX_SERIALIZED_BYTES) {
      const sizeErr = new Error('Too large to save. Split it into smaller items.');
      logFirestoreWriteFailure(sizeErr, cleanPath);
      permanentItemFailures.push({
        item: rawItem,
        code: 'invalid-argument',
        path: cleanPath,
        reason: 'Too large to save. Split it into smaller items.',
        failedAt: now,
      });
      continue;
    }

    const hash = stableSerialize(clean);
    const existingHash = nextKnownItemMeta.get(clean.id)?.hash;
    if (existingHash === hash) {
      continue;
    }

    ops.push({
      kind: 'set',
      itemId: clean.id,
      path: cleanPath,
      ref: doc(db, 'users', uid, 'items', clean.id),
      data: clean,
    });
    pendingMetaById.set(clean.id, {
      type: clean.type,
      createdAt: clean.createdAt,
      hash,
    });
  }

  for (const delId of options.itemIdsToDelete ?? []) {
    const cleanId = sanitizeDocId(delId, 'item');
    ops.push({
      kind: 'delete',
      itemId: cleanId,
      path: `users/${uid}/items/${cleanId}`,
      ref: doc(db, 'users', uid, 'items', cleanId),
    });
  }

  for (const s of options.settingsToWrite ?? []) {
    const normalized = validateAndNormalizeSettingsDoc(s.key, s.value);
    settingValueByKey.set(s.key, s.value);
    ops.push({
      kind: 'set',
      settingKey: s.key,
      path: `users/${uid}/settings/${normalized.key}`,
      ref: doc(db, 'users', uid, 'settings', normalized.key),
      data: normalized,
    });
  }

  const succeededItemIds: string[] = [];
  const succeededDeleteIds: string[] = [];
  const succeededSettingKeys: string[] = [];
  const retryableItemIdSet = new Set<string>();
  const retryableItemFailures: CommitWorkspaceFallbackResult['retryableItemFailures'] = [];
  const retryableDeleteIdSet = new Set<string>();
  const retryableDeleteFailures: CommitWorkspaceFallbackResult['retryableDeleteFailures'] = [];
  const retryableSettings: CommitWorkspaceFallbackResult['retryableSettings'] = [];
  let firstRetryableError: unknown = undefined;

  if (ops.length > 0) {
    const outcome = await executeChunkedWritesWithFallback(ops, {
      commitBatch: commitBatchOpsDirect,
      commitSingle: commitSingleOpDirect,
      getPath: (op) => op.path || `users/${uid}/items`,
      onRecordedWrites: (count) => recordFirestoreWrites(count),
    });

    for (const op of outcome.succeededOps) {
      if (op.itemId) {
        if (op.kind === 'set') {
          const meta = pendingMetaById.get(op.itemId);
          if (meta) {
            nextKnownItemMeta.set(op.itemId, meta);
          }
          succeededItemIds.push(op.itemId);
        } else {
          nextKnownItemMeta.delete(op.itemId);
          if (!pendingMetaById.has(op.itemId)) {
            succeededDeleteIds.push(op.itemId);
          }
        }
      } else if (op.settingKey) {
        succeededSettingKeys.push(op.settingKey);
      }
    }

    for (const fail of outcome.permanentFailures) {
      if (fail.op.itemId && fail.op.kind === 'set') {
        const failedItem = rawItemById.get(fail.op.itemId);
        if (failedItem) {
          permanentItemFailures.push({
            item: failedItem,
            code: fail.code,
            path: fail.path,
            reason: fail.reason,
            failedAt: Date.now(),
          });
        }
      } else if (fail.op.settingKey) {
        permanentSettingFailures.push({
          key: fail.op.settingKey,
          code: fail.code,
          path: fail.path,
          reason: fail.reason,
        });
      }
    }

    for (const retry of outcome.retryableFailures) {
      if (firstRetryableError === undefined) {
        firstRetryableError = retry.error;
      }
      if (retry.op.itemId) {
        if (retry.op.kind === 'set') {
          if (!retryableItemIdSet.has(retry.op.itemId)) {
            retryableItemIdSet.add(retry.op.itemId);
            retryableItemFailures.push({
              id: retry.op.itemId,
              code: retry.code,
              path: retry.path,
              reason: retry.reason,
            });
          }
        } else if (!pendingMetaById.has(retry.op.itemId)) {
          if (!retryableDeleteIdSet.has(retry.op.itemId)) {
            retryableDeleteIdSet.add(retry.op.itemId);
            retryableDeleteFailures.push({
              id: retry.op.itemId,
              code: retry.code,
              path: retry.path,
              reason: retry.reason,
            });
          }
        }
      } else if (retry.op.settingKey) {
        retryableSettings.push({
          key: retry.op.settingKey,
          value: settingValueByKey.get(retry.op.settingKey),
          code: retry.code,
          path: retry.path,
          reason: retry.reason,
        });
      }
    }
  }

  return {
    nextKnownItemMeta,
    succeededItemIds,
    succeededDeleteIds,
    succeededSettingKeys,
    permanentItemFailures,
    permanentSettingFailures,
    retryableItemIds: Array.from(retryableItemIdSet),
    retryableItemFailures,
    retryableDeleteIds: Array.from(retryableDeleteIdSet),
    retryableDeleteFailures,
    retryableSettings,
    firstRetryableError,
  };
}

export async function commitItemsAndMetaBatched(
  uid: string,
  options: {
    itemsToWrite?: WorkspaceItem[];
    itemIdsToDelete?: string[];
    settingsToWrite?: Array<{ key: string; value: unknown }>;
    knownItemMeta?: Map<string, KnownItemMeta>;
  }
): Promise<Map<string, KnownItemMeta>> {
  const res = await commitWorkspaceChangesWithFallback(uid, options);
  if (res.firstRetryableError !== undefined) {
    handleFirestoreError(
      res.firstRetryableError,
      OperationType.WRITE,
      `users/${uid}/items`
    );
  }
  if (res.permanentItemFailures.length > 0) {
    const first = res.permanentItemFailures[0];
    throw new Error(`${first.item.title || first.item.id}: ${first.reason}`);
  }
  return res.nextKnownItemMeta;
}

export async function commitVersionsBatched(
  uid: string,
  versions: ItemVersion[]
): Promise<void> {
  if (versions.length === 0) return;
  await createOnlyVersionsWithAdapter(versions, {
    exists: async (itemId, versionId) => {
      const snap = await getDoc(
        doc(db, 'users', uid, 'items', itemId, 'versions', versionId)
      );
      return snap.exists();
    },
    createBatch: async (toCreate) => {
      const ops: BatchOperation[] = toCreate.map((clean) => ({
        kind: 'set',
        path: `users/${uid}/items/${clean.itemId}/versions/${clean.id}`,
        ref: doc(db, 'users', uid, 'items', clean.itemId, 'versions', clean.id),
        data: clean,
      }));
      await executeBatchedOperations(ops, `users/${uid}/items/*/versions`);
    },
  });
}

export interface CloudStorageCheckResult {
  ok: boolean;
  checkedAt: number;
  email: string | null;
  projectId: string;
  databaseId: string;
  roundTripMs: number | null;
  itemCount: number;
  itemCountsByType: Partial<Record<ItemType, number>>;
  imagesCount: number | null;
  eventsCount: number | null;
  canvasElementsCount: number | null;
  errorCode?: string;
  errorReason?: string;
}

export async function runCloudStorageRoundTripCheck(options: {
  uid: string;
  email: string | null;
  items: WorkspaceItem[];
  eventsCountFallback?: number;
}): Promise<CloudStorageCheckResult> {
  const { uid, email, items, eventsCountFallback } = options;
  const projectId = FIREBASE_CONFIG.projectId || '(unknown)';
  const databaseId = FIREBASE_CONFIG.firestoreDatabaseId || '(default)';
  const checkedAt = Date.now();

  const itemCountsByType: Partial<Record<ItemType, number>> = {};
  const moodboardIds: string[] = [];
  for (const item of items) {
    itemCountsByType[item.type] = (itemCountsByType[item.type] ?? 0) + 1;
    if (item.type === 'moodboard') {
      moodboardIds.push(item.id);
    }
  }

  const checkPath = `users/${uid}/settings/${STORAGE_CHECK_SETTING_KEY}`;
  const checkRef = doc(db, 'users', uid, 'settings', STORAGE_CHECK_SETTING_KEY);
  const checkDoc = validateAndNormalizeSettingsDoc(
    STORAGE_CHECK_SETTING_KEY,
    {
      checkedAt,
      checkedIso: new Date(checkedAt).toISOString(),
    },
    checkedAt
  );

  const started =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();

  try {
    await setDoc(checkRef, checkDoc);
    recordFirestoreWrites(1);

    const serverSnap = await getDocFromServer(checkRef);
    const finished =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    const roundTripMs = Math.max(1, Math.round(finished - started));

    const serverData = serverSnap.exists()
      ? (serverSnap.data() as Partial<FirestoreSettingsDocument<{ checkedAt?: number }>>)
      : null;
    if (!serverSnap.exists() || serverData?.value?.checkedAt !== checkedAt) {
      return {
        ok: false,
        checkedAt,
        email,
        projectId,
        databaseId,
        roundTripMs,
        itemCount: items.length,
        itemCountsByType,
        imagesCount: null,
        eventsCount: eventsCountFallback ?? null,
        canvasElementsCount: null,
        errorCode: 'mismatch',
        errorReason: 'Round-trip read did not match what was written.',
      };
    }

    const [imagesCount, eventsCount, canvasElementsCount] = await Promise.all([
      getCountFromServer(collection(db, 'users', uid, 'images'))
        .then((res) => res.data().count)
        .catch(() => null),
      getCountFromServer(collection(db, 'users', uid, 'events'))
        .then((res) => res.data().count)
        .catch(() => eventsCountFallback ?? null),
      (async () => {
        try {
          if (moodboardIds.length === 0) return 0;
          let total = 0;
          const chunkSize = 8;
          for (let i = 0; i < moodboardIds.length; i += chunkSize) {
            const slice = moodboardIds.slice(i, i + chunkSize);
            const counts = await Promise.all(
              slice.map((boardId) =>
                getCountFromServer(
                  collection(db, 'users', uid, 'items', boardId, 'elements')
                ).then((res) => res.data().count)
              )
            );
            for (const c of counts) total += c;
          }
          return total;
        } catch {
          return null;
        }
      })(),
    ]);

    return {
      ok: true,
      checkedAt,
      email,
      projectId,
      databaseId,
      roundTripMs,
      itemCount: items.length,
      itemCountsByType,
      imagesCount,
      eventsCount,
      canvasElementsCount,
    };
  } catch (err) {
    logFirestoreWriteFailure(err, checkPath);
    return {
      ok: false,
      checkedAt,
      email,
      projectId,
      databaseId,
      roundTripMs: null,
      itemCount: items.length,
      itemCountsByType,
      imagesCount: null,
      eventsCount: eventsCountFallback ?? null,
      canvasElementsCount: null,
      errorCode: extractFirestoreErrorCode(err),
      errorReason: formatCloudStorageErrorReason(err),
    };
  }
}

export async function commitEventsBatched(
  uid: string,
  eventsToWrite: ActivityEvent[],
  eventIdsToDelete: string[] = []
): Promise<void> {
  const ops: BatchOperation[] = [];
  for (const evt of eventsToWrite) {
    const clean = validateAndNormalizeActivityEvent(evt);
    ops.push({
      kind: 'set',
      ref: doc(db, 'users', uid, 'events', clean.id),
      data: clean,
    });
  }
  for (const delId of eventIdsToDelete) {
    const cleanId = sanitizeDocId(delId, 'evt');
    ops.push({
      kind: 'delete',
      ref: doc(db, 'users', uid, 'events', cleanId),
    });
  }
  if (ops.length > 0) {
    await executeBatchedOperations(ops, `users/${uid}/events`);
  }
}

export async function commitSettingsBatched(
  uid: string,
  entries: Array<{ key: string; value: unknown }>
): Promise<void> {
  const ops: BatchOperation[] = entries.map((e) => {
    const docData = validateAndNormalizeSettingsDoc(e.key, e.value);
    return {
      kind: 'set',
      ref: doc(db, 'users', uid, 'settings', docData.key),
      data: docData,
    };
  });
  if (ops.length > 0) {
    await executeBatchedOperations(ops, `users/${uid}/settings`);
  }
}

export async function deleteAllUserWorkspaceData(
  uid: string,
  options: { includeImages?: boolean } = {}
): Promise<void> {
  const { items, events } = await fetchUserWorkspaceOnce(uid);
  const ops: BatchOperation[] = [];

  const [versions, canvasElements] = await Promise.all([
    fetchVersionsForItems(uid, items),
    fetchAllCanvasElements(uid, items),
  ]);
  for (const el of canvasElements) {
    ops.push({
      kind: 'delete',
      ref: doc(db, 'users', uid, 'items', el.boardId, 'elements', el.id),
    });
  }
  for (const v of versions) {
    ops.push({
      kind: 'delete',
      ref: doc(db, 'users', uid, 'items', v.itemId, 'versions', v.id),
    });
  }
  for (const item of items) {
    ops.push({
      kind: 'delete',
      ref: doc(db, 'users', uid, 'items', item.id),
    });
  }
  for (const evt of events) {
    ops.push({
      kind: 'delete',
      ref: doc(db, 'users', uid, 'events', evt.id),
    });
  }

  if (options.includeImages) {
    const imagesSnap = await getDocs(
      query(collection(db, 'users', uid, 'images'), limit(2000))
    );
    imagesSnap.forEach((d) => {
      ops.push({
        kind: 'delete',
        ref: doc(db, 'users', uid, 'images', d.id),
      });
    });
  }

  if (ops.length > 0) {
    await executeBatchedOperations(ops, `users/${uid}`);
  }
}

export const EVENT_FLUSH_INTERVAL_MS = 30_000;

/**
 * Coalesces repeated activity events in memory and flushes them in batches
 * every 30s, when the page goes hidden, or before sign-out.
 */
export class ActivityEventBatcher {
  private uid: string;
  private upserts = new Map<string, ActivityEvent>();
  private deletes = new Set<string>();
  private timer: number | null = null;
  private flushing: Promise<void> | null = null;
  private onDirtyChange?: (hasDirty: boolean) => void;

  constructor(uid: string, onDirtyChange?: (hasDirty: boolean) => void) {
    this.uid = uid;
    this.onDirtyChange = onDirtyChange;
  }

  hasPending(): boolean {
    return this.upserts.size > 0 || this.deletes.size > 0;
  }

  pendingCount(): number {
    return this.upserts.size + this.deletes.size;
  }

  enqueueUpsert(events: ActivityEvent[]): void {
    for (const raw of events) {
      const clean = validateAndNormalizeActivityEvent(raw);
      this.deletes.delete(clean.id);

      // Combine repeated updates sensibly within the current queue window
      if (clean.type === 'edited') {
        const existingEdited = Array.from(this.upserts.values()).find(
          (e) =>
            e.type === 'edited' &&
            e.itemId === clean.itemId &&
            e.dateIso === clean.dateIso
        );
        if (existingEdited) {
          this.upserts.set(existingEdited.id, {
            ...existingEdited,
            timestamp: Math.max(existingEdited.timestamp, clean.timestamp),
            ...(clean.itemTitle ? { itemTitle: clean.itemTitle } : {}),
          });
          continue;
        }
      }

      if (
        clean.type === 'checklist_checked' ||
        clean.type === 'checklist_unchecked'
      ) {
        const existingSub = Array.from(this.upserts.values()).find(
          (e) =>
            (e.type === 'checklist_checked' ||
              e.type === 'checklist_unchecked') &&
            e.itemId === clean.itemId &&
            e.subtaskTitle === clean.subtaskTitle &&
            e.dateIso === clean.dateIso
        );
        if (existingSub) {
          this.upserts.set(existingSub.id, {
            ...clean,
            id: existingSub.id,
          });
          continue;
        }
      }

      this.upserts.set(clean.id, clean);
    }
    this.scheduleFlush();
    this.onDirtyChange?.(this.hasPending());
  }

  enqueueDelete(eventIds: string[]): void {
    for (const rawId of eventIds) {
      const id = sanitizeDocId(rawId, 'evt');
      if (this.upserts.has(id)) {
        this.upserts.delete(id);
      } else {
        this.deletes.add(id);
      }
    }
    if (this.hasPending()) {
      this.scheduleFlush();
    } else {
      this.clearTimer();
    }
    this.onDirtyChange?.(this.hasPending());
  }

  private scheduleFlush(): void {
    if (typeof window === 'undefined' || this.timer !== null) return;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, EVENT_FLUSH_INTERVAL_MS);
  }

  private clearTimer(): void {
    if (this.timer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async flush(): Promise<void> {
    this.clearTimer();
    if (!this.hasPending()) {
      this.onDirtyChange?.(false);
      return;
    }
    if (this.flushing) {
      await this.flushing;
      if (!this.hasPending()) return;
    }

    const toWrite = Array.from(this.upserts.values());
    const toDelete = Array.from(this.deletes.values());
    this.upserts.clear();
    this.deletes.clear();

    const run = (async () => {
      try {
        await commitEventsBatched(this.uid, toWrite, toDelete);
      } catch (err) {
        // Restore unsent items so they retry on next flush
        for (const evt of toWrite) {
          if (!this.upserts.has(evt.id) && !this.deletes.has(evt.id)) {
            this.upserts.set(evt.id, evt);
          }
        }
        for (const id of toDelete) {
          if (!this.upserts.has(id)) {
            this.deletes.add(id);
          }
        }
        throw err;
      } finally {
        this.flushing = null;
        this.onDirtyChange?.(this.hasPending());
      }
    })();

    this.flushing = run;
    await run;
  }

  dispose(): void {
    this.clearTimer();
  }
}
