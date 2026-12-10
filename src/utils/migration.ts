import type { BoardState, SavedView, Tag } from '../types/kanban.ts';
import type { AppearanceSettings } from '../types/theme.ts';
import type {
  ActivityEvent,
  ItemVersion,
  StoredFileRecord,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  commitEventsBatched,
  commitItemsAndMetaBatched,
  commitVersionsBatched,
  fetchUserWorkspaceOnce,
  setSettingDoc,
  stableSerialize,
  type KnownItemMeta,
} from './firestoreSync.ts';
import {
  batchUploadImageRecords,
  compressImageForFirestore,
  isUnsupportedMediaFile,
  listUserImages,
  type StoredImageRecord,
} from './imageStore.ts';
import {
  clearAllLocalDataStores,
  getAllEvents,
  getAllFiles,
  getAllItems,
  getAllSettings,
  getAllVersions,
  getLegacyKv,
  LEGACY_LS_KEYS,
} from './storageDb.ts';
import { migrateBoardState, normalizeTagName } from './taskHelpers.ts';
import {
  boardStateToItems,
  extractBoardMeta,
  SETTING_ACTOR_NAME,
  SETTING_APPEARANCE,
  SETTING_BOARD_META,
  SETTING_CLOUD_MIGRATION,
  SETTING_LEGACY_BACKUP,
  SETTING_MIGRATION_COMPLETE,
  SETTING_SAVED_VIEWS,
  type BoardMetaSettings,
} from './workspaceData.ts';

export interface MigrationCounts {
  cards: number;
  notes: number;
  tags: number;
  images: number;
  otherItems: number;
  totalItems: number;
  versions: number;
  events: number;
}

export interface LocalDataInspection {
  hasData: boolean;
  counts: MigrationCounts;
  items: WorkspaceItem[];
  versions: ItemVersion[];
  events: ActivityEvent[];
  files: StoredFileRecord[];
  settings: Record<string, unknown>;
}

export interface CloudMigrationResult {
  verified: boolean;
  expected: MigrationCounts;
  actual: {
    cards: number;
    notes: number;
    tags: number;
    images: number;
    totalItems: number;
  };
  skippedImages: number;
  completedAt: number;
}

const DISMISS_PREFIX = 'atelier_cloud_migration_dismissed_';

export function isMigrationPromptDismissed(uid: string): boolean {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return false;
  }
  try {
    return localStorage.getItem(`${DISMISS_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

export function setMigrationPromptDismissed(
  uid: string,
  dismissed: boolean
): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return;
  }
  try {
    if (dismissed) {
      localStorage.setItem(`${DISMISS_PREFIX}${uid}`, '1');
    } else {
      localStorage.removeItem(`${DISMISS_PREFIX}${uid}`);
    }
  } catch {
    // Ignore localStorage error
  }
}

export function computeMigrationCounts(
  items: WorkspaceItem[],
  tagsList: Tag[] = [],
  filesCount = 0,
  versionsCount = 0,
  eventsCount = 0
): MigrationCounts {
  let cards = 0;
  let notes = 0;
  let otherItems = 0;
  const tagSet = new Set<string>();

  for (const tg of tagsList) {
    const norm = normalizeTagName(tg.name);
    if (norm) tagSet.add(norm);
  }

  for (const item of items) {
    if (item.type === 'card') {
      cards += 1;
    } else if (item.type === 'note') {
      notes += 1;
    } else {
      otherItems += 1;
    }
    for (const t of item.tags ?? []) {
      const norm = normalizeTagName(t);
      if (norm) tagSet.add(norm);
    }
  }

  return {
    cards,
    notes,
    tags: tagSet.size,
    images: filesCount,
    otherItems,
    totalItems: items.length,
    versions: versionsCount,
    events: eventsCount,
  };
}

function readLegacyLocalStorage(): {
  board: BoardState | null;
  appearance: Partial<AppearanceSettings> | null;
  savedViews: SavedView[] | null;
  actorName: string | null;
} {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return { board: null, appearance: null, savedViews: null, actorName: null };
  }

  let board: BoardState | null = null;
  let appearance: Partial<AppearanceSettings> | null = null;
  let savedViews: SavedView[] | null = null;
  let actorName: string | null = null;

  try {
    const rawBoard = localStorage.getItem(LEGACY_LS_KEYS[0]);
    if (rawBoard) {
      const parsed = JSON.parse(rawBoard) as BoardState;
      if (parsed && Array.isArray(parsed.tasks) && Array.isArray(parsed.columns)) {
        board = migrateBoardState(parsed);
      }
    }
  } catch {
    // Ignore parse error
  }

  try {
    const rawApp = localStorage.getItem(LEGACY_LS_KEYS[1]);
    if (rawApp) {
      appearance = JSON.parse(rawApp) as Partial<AppearanceSettings>;
    }
  } catch {
    // Ignore
  }

  try {
    const rawViews = localStorage.getItem(LEGACY_LS_KEYS[2]);
    if (rawViews) {
      const parsed = JSON.parse(rawViews);
      if (Array.isArray(parsed)) savedViews = parsed as SavedView[];
    }
  } catch {
    // Ignore
  }

  try {
    const rawActor = localStorage.getItem(LEGACY_LS_KEYS[3]);
    if (rawActor && rawActor.trim()) actorName = rawActor.trim();
  } catch {
    // Ignore
  }

  return { board, appearance, savedViews, actorName };
}

export async function inspectLocalDataForMigration(): Promise<LocalDataInspection> {
  const [idbItems, idbVersions, idbEvents, idbFiles, idbSettings, kvBoard] =
    await Promise.all([
      getAllItems(),
      getAllVersions(),
      getAllEvents(),
      getAllFiles(),
      getAllSettings(),
      getLegacyKv<BoardState>('board'),
    ]);

  const ls = readLegacyLocalStorage();
  const settingsOut: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(idbSettings)) {
    if (
      key === SETTING_LEGACY_BACKUP ||
      key === SETTING_MIGRATION_COMPLETE ||
      key === SETTING_CLOUD_MIGRATION
    ) {
      continue;
    }
    settingsOut[key] = value;
  }

  let items = [...idbItems];
  let boardTags: Tag[] = [];

  const storedMeta = settingsOut[SETTING_BOARD_META] as
    | Partial<BoardMetaSettings>
    | undefined;
  if (storedMeta && Array.isArray(storedMeta.tags)) {
    boardTags = storedMeta.tags;
  }

  // Fallback for pre-IDB or v1 KV users who still have board data only in kv/localStorage
  if (items.length === 0) {
    const legacyBoard = kvBoard && Array.isArray(kvBoard.tasks)
      ? migrateBoardState(kvBoard)
      : ls.board;
    if (legacyBoard) {
      items = boardStateToItems(legacyBoard);
      boardTags = legacyBoard.tags;
      if (!settingsOut[SETTING_BOARD_META]) {
        settingsOut[SETTING_BOARD_META] = extractBoardMeta(legacyBoard);
      }
    }
  }

  if (!settingsOut[SETTING_APPEARANCE] && ls.appearance) {
    settingsOut[SETTING_APPEARANCE] = ls.appearance;
  }
  if (!settingsOut[SETTING_SAVED_VIEWS] && ls.savedViews) {
    settingsOut[SETTING_SAVED_VIEWS] = ls.savedViews;
  }
  if (!settingsOut[SETTING_ACTOR_NAME] && ls.actorName) {
    settingsOut[SETTING_ACTOR_NAME] = ls.actorName;
  }

  const imageFiles = idbFiles.filter(
    (f) => f && f.blob && !isUnsupportedMediaFile(f.blob)
  );

  const counts = computeMigrationCounts(
    items,
    boardTags,
    imageFiles.length,
    idbVersions.length,
    idbEvents.length
  );

  const hasData =
    items.length > 0 ||
    imageFiles.length > 0 ||
    idbVersions.length > 0 ||
    idbEvents.length > 0 ||
    Boolean(settingsOut[SETTING_BOARD_META]) ||
    Boolean(settingsOut[SETTING_APPEARANCE]);

  return {
    hasData,
    counts,
    items,
    versions: idbVersions,
    events: idbEvents,
    files: imageFiles,
    settings: settingsOut,
  };
}

export async function uploadLocalDataToFirebase(
  uid: string,
  onProgress?: (stage: string) => void
): Promise<CloudMigrationResult> {
  onProgress?.('Reading local data...');
  const local = await inspectLocalDataForMigration();
  if (!local.hasData) {
    throw new Error('No local browser data was found to upload.');
  }

  onProgress?.('Preparing images...');
  const preparedImages: StoredImageRecord[] = [];
  let skippedImages = 0;
  for (const fileRec of local.files) {
    try {
      const compressed = await compressImageForFirestore({
        file: fileRec.blob,
        ownerItemId: 'migrated',
        name: fileRec.name || 'image.jpg',
        variant: 'image',
        forcedId: fileRec.id,
        createdAt: fileRec.createdAt || Date.now(),
      });
      preparedImages.push(compressed);
    } catch {
      skippedImages += 1;
    }
  }

  onProgress?.('Checking existing cloud records...');
  const existingRemote = await fetchUserWorkspaceOnce(uid);
  const knownMeta = new Map<string, KnownItemMeta>();
  for (const item of existingRemote.items) {
    knownMeta.set(item.id, {
      type: item.type,
      createdAt: item.createdAt,
      hash: stableSerialize(item),
    });
  }

  const settingsToWrite = Object.entries(local.settings).map(([key, value]) => ({
    key,
    value,
  }));

  onProgress?.(`Uploading ${local.items.length} items and settings...`);
  await commitItemsAndMetaBatched(uid, {
    itemsToWrite: local.items,
    settingsToWrite,
    knownItemMeta: knownMeta,
  });

  if (local.versions.length > 0) {
    onProgress?.(`Uploading ${local.versions.length} saved versions...`);
    await commitVersionsBatched(uid, local.versions);
  }

  if (local.events.length > 0) {
    onProgress?.(`Uploading ${local.events.length} activity events...`);
    await commitEventsBatched(uid, local.events);
  }

  if (preparedImages.length > 0) {
    onProgress?.(`Uploading ${preparedImages.length} images...`);
    await batchUploadImageRecords(uid, preparedImages);
  }

  onProgress?.('Verifying uploaded counts...');
  const [verifiedRemote, verifiedImages] = await Promise.all([
    fetchUserWorkspaceOnce(uid),
    listUserImages(uid),
  ]);

  const remoteMeta = verifiedRemote.settings[SETTING_BOARD_META] as
    | Partial<BoardMetaSettings>
    | undefined;
  const actualCounts = computeMigrationCounts(
    verifiedRemote.items,
    Array.isArray(remoteMeta?.tags) ? remoteMeta.tags : [],
    verifiedImages.length
  );

  const remoteItemIds = new Set(verifiedRemote.items.map((i) => i.id));
  const remoteImageIds = new Set(verifiedImages.map((img) => img.id));
  const allItemsPresent = local.items.every((i) => remoteItemIds.has(i.id));
  const allImagesPresent = preparedImages.every((img) =>
    remoteImageIds.has(img.id)
  );

  const verified =
    allItemsPresent &&
    allImagesPresent &&
    actualCounts.cards >= local.counts.cards &&
    actualCounts.notes >= local.counts.notes &&
    actualCounts.images >= preparedImages.length;

  const completedAt = Date.now();
  if (verified) {
    await setSettingDoc(uid, SETTING_CLOUD_MIGRATION, {
      completedAt,
      verified: true,
      expectedCounts: {
        ...local.counts,
        images: preparedImages.length,
      },
      actualCounts: {
        cards: actualCounts.cards,
        notes: actualCounts.notes,
        tags: actualCounts.tags,
        images: actualCounts.images,
        totalItems: actualCounts.totalItems,
      },
      skippedImages,
    });
  }

  return {
    verified,
    expected: local.counts,
    actual: {
      cards: actualCounts.cards,
      notes: actualCounts.notes,
      tags: actualCounts.tags,
      images: actualCounts.images,
      totalItems: actualCounts.totalItems,
    },
    skippedImages,
    completedAt,
  };
}

export async function clearLocalBackupData(): Promise<void> {
  await clearAllLocalDataStores();
}

export { hasLocalWorkspaceStorage } from './storageDb.ts';
