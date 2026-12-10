import { createInitialBoardState } from '../data/seedBoard.ts';
import { DEFAULT_APPEARANCE } from '../data/presets.ts';
import type {
  AutomationRule,
  BoardState,
  CardTemplate,
  Column,
  SavedView,
  Tag,
  Task,
  TransitionEvent,
} from '../types/kanban.ts';
import type { AppearanceSettings } from '../types/theme.ts';
import {
  ITEM_TYPES,
  type CanvasElement,
  type CardItemData,
  type ChainItemData,
  type CharacterItemData,
  type DecisionItemData,
  type DeckItemData,
  type FailureItemData,
  type ItemType,
  type ItemVersion,
  type JournalEntryData,
  type LocationItemData,
  type LookItemData,
  type MoodboardItemData,
  type PipelineTemplateItemData,
  type ProductionItemData,
  type PromptExample,
  type PromptExportPayload,
  type PromptItemData,
  type RecipeItemData,
  type SceneItemData,
  type ScreenplayItemData,
  type SerializedFileRecord,
  type ShotItemData,
  type SkillItemData,
  type StoredFileRecord,
  type SubjectItemData,
  type TakeItemData,
  type WorkspaceExportPayload,
  type WorkspaceItem,
} from '../types/workspace.ts';
import {
  commitCanvasElementsBatched,
  commitEventsBatched,
  commitItemsAndMetaBatched,
  commitSettingsBatched,
  commitVersionsBatched,
  deleteAllUserWorkspaceData,
  fetchAllCanvasElements,
  fetchUserWorkspaceOnce,
  fetchVersionsForItems,
  listCanvasElements,
  stableSerialize,
  type KnownItemMeta,
} from './firestoreSync.ts';
import { extractBibleItemFileIds } from './bibleHelpers.ts';
import {
  listUserImages,
  saveSerializedImagesBatched,
  serializeAllUserImages,
} from './imageStore.ts';
import { extractJournalFileIds } from './journalHelpers.ts';
import { ensureUniquePromptTitle } from './promptHelpers.ts';
import { extractRecipeFileIds } from './recipeFailureHelpers.ts';
import { isTaskArchived, migrateBoardState, normalizeTagName } from './taskHelpers.ts';

export const SETTING_BOARD_META = 'board_meta_v1';
export const SETTING_APPEARANCE = 'appearance_v1';
export const SETTING_SAVED_VIEWS = 'saved_views_v1';
export const SETTING_ACTOR_NAME = 'actor_name_v1';
export const SETTING_MIGRATION_COMPLETE = 'migration_complete_v1';
export const SETTING_CLOUD_MIGRATION = 'cloud_migration_v1';
export const SETTING_LEGACY_BACKUP = 'legacy_backup_v1';
export const SETTING_PROMPTS_SEEDED = 'prompts_seeded_v1';
export const SETTING_TRACKING_SINCE = 'tracking_since_v1';
export const SETTING_FOCUS_TIMER = 'focus_timer_state_v1';
export const SETTING_TEMPLATES_V2_SEEDED = 'templates_v2_seeded_v1';
export const SETTING_STUDY_DAILY_COUNTS = 'study_daily_counts_v1';
export const SETTING_PIPELINE_TEMPLATES_SEEDED = 'pipeline_templates_seeded_v1';

export function isItemArchived(item: Pick<WorkspaceItem, 'archivedAt'>): boolean {
  return item.archivedAt !== null && item.archivedAt !== undefined;
}

export interface BoardMetaSettings {
  projectTitle: string;
  clientName: string;
  timelineLabel: string;
  columns: Column[];
  tags: Tag[];
  rules: AutomationRule[];
  transitionLog: TransitionEvent[];
  cardTemplates: CardTemplate[];
}

export function extractBoardMeta(board: BoardState): BoardMetaSettings {
  return {
    projectTitle: board.projectTitle,
    clientName: board.clientName,
    timelineLabel: board.timelineLabel,
    columns: board.columns,
    tags: board.tags,
    rules: board.rules,
    transitionLog: board.transitionLog,
    cardTemplates: board.cardTemplates ?? [],
  };
}

export function taskToWorkspaceItem(
  task: Task,
  tags: Tag[]
): WorkspaceItem<CardItemData> {
  const tagMap = new Map(tags.map((t) => [t.id, normalizeTagName(t.name)]));
  const tagNames = Array.from(
    new Set(
      (task.tagIds ?? [])
        .map((id) => tagMap.get(id) ?? normalizeTagName(id))
        .filter(Boolean)
    )
  ).slice(0, 8);

  return {
    id: task.id,
    type: 'card',
    title: task.title,
    body: task.notes ?? '',
    tags: tagNames,
    links: Array.isArray(task.links) ? Array.from(new Set(task.links)) : [],
    createdAt: task.createdAt ?? task.updatedAt ?? Date.now(),
    updatedAt: task.updatedAt ?? Date.now(),
    archivedAt: task.archivedAt ?? null,
    data: {
      columnId: task.columnId,
      order: task.order ?? 0,
      dueDate: task.dueDate ?? '',
      ...(task.plannedFor ? { plannedFor: task.plannedFor } : {}),
      ...(task.projectId ? { projectId: task.projectId } : {}),
      priority: task.priority ?? 'medium',
      subtasks: Array.isArray(task.subtasks) ? task.subtasks : [],
      progress: task.progress ?? 0,
      progressManual: task.progressManual,
      attachmentsCount: task.attachmentsCount ?? task.attachments?.length ?? 0,
      commentsCount: task.commentsCount ?? task.comments?.length ?? 0,
      ...(task.attachments ? { attachments: task.attachments } : {}),
      ...(task.comments ? { comments: task.comments } : {}),
    },
  };
}

export function workspaceItemToTask(
  item: WorkspaceItem<CardItemData>,
  tags: Tag[]
): { task: Task; tags: Tag[] } {
  const nextTags = [...tags];
  const tagIds: string[] = [];

  for (const rawTag of item.tags ?? []) {
    const norm = normalizeTagName(rawTag);
    if (!norm) continue;
    let found = nextTags.find((t) => normalizeTagName(t.name) === norm);
    if (!found) {
      found = {
        id: `tag-${norm}`,
        name: norm,
      };
      nextTags.push(found);
    }
    if (!tagIds.includes(found.id) && tagIds.length < 8) {
      tagIds.push(found.id);
    }
  }

  const task: Task = {
    id: item.id,
    columnId: item.data?.columnId ?? 'col-todo',
    order: item.data?.order ?? 0,
    title: item.title,
    notes: item.body ?? '',
    priority: item.data?.priority ?? 'medium',
    progress: item.data?.progress ?? 0,
    progressManual: item.data?.progressManual,
    dueDate: item.data?.dueDate ?? '',
    ...(item.data?.plannedFor ? { plannedFor: item.data.plannedFor } : {}),
    ...(item.data?.projectId ? { projectId: item.data.projectId } : {}),
    tagIds,
    subtasks: Array.isArray(item.data?.subtasks) ? item.data.subtasks : [],
    attachmentsCount:
      item.data?.attachmentsCount ?? item.data?.attachments?.length ?? 0,
    commentsCount: item.data?.commentsCount ?? item.data?.comments?.length ?? 0,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    archivedAt: item.archivedAt ?? null,
    links: Array.isArray(item.links) ? Array.from(new Set(item.links)) : [],
    ...(item.data?.attachments ? { attachments: item.data.attachments } : {}),
    ...(item.data?.comments ? { comments: item.data.comments } : {}),
  };

  return { task, tags: nextTags };
}

export function boardStateToItems(board: BoardState): WorkspaceItem<CardItemData>[] {
  return board.tasks.map((t) => taskToWorkspaceItem(t, board.tags));
}

export function buildBoardFromItemsAndMeta(
  items: WorkspaceItem[],
  meta: BoardMetaSettings
): BoardState {
  let tags = [...(meta.tags ?? [])];
  const tasks: Task[] = [];

  for (const item of items) {
    if (item.type !== 'card') continue;
    const converted = workspaceItemToTask(item as WorkspaceItem<CardItemData>, tags);
    tags = converted.tags;
    tasks.push(converted.task);
  }

  return migrateBoardState({
    projectTitle: meta.projectTitle,
    clientName: meta.clientName,
    timelineLabel: meta.timelineLabel,
    columns: meta.columns,
    tasks,
    tags,
    rules: meta.rules,
    transitionLog: meta.transitionLog,
    cardTemplates: meta.cardTemplates,
  });
}

export function computeBoardCounts(board: BoardState) {
  const uniqueTags = new Set<string>();
  let checklistSteps = 0;
  for (const t of board.tasks) {
    checklistSteps += Array.isArray(t.subtasks) ? t.subtasks.length : 0;
    for (const tid of t.tagIds ?? []) {
      const tag = board.tags.find((tg) => tg.id === tid);
      const norm = normalizeTagName(tag?.name ?? tid);
      if (norm) uniqueTags.add(norm);
    }
  }
  return {
    cards: board.tasks.length,
    checklistSteps,
    tags: uniqueTags.size,
  };
}

export function computeItemsCounts(items: WorkspaceItem[]) {
  const uniqueTags = new Set<string>();
  let checklistSteps = 0;
  let cards = 0;
  for (const item of items) {
    if (item.type === 'card') {
      cards += 1;
      const subtasks = (item.data as CardItemData | undefined)?.subtasks;
      checklistSteps += Array.isArray(subtasks) ? subtasks.length : 0;
    }
    for (const tag of item.tags ?? []) {
      const norm = normalizeTagName(tag);
      if (norm) uniqueTags.add(norm);
    }
  }
  return {
    cards,
    checklistSteps,
    tags: uniqueTags.size,
  };
}

// --- Export & Import ---

function dataUrlToBlob(dataUrl: string, mimeType: string): Blob {
  const parts = dataUrl.split(',');
  if (parts.length < 2) {
    return new Blob([], { type: mimeType });
  }
  const byteString = atob(parts[1]);
  const ab = new ArrayBuffer(byteString.length);
  const ia = new Uint8Array(ab);
  for (let i = 0; i < byteString.length; i++) {
    ia[i] = byteString.charCodeAt(i);
  }
  return new Blob([ab], { type: mimeType });
}

export function collectNonJournalReferencedFileIds(items: WorkspaceItem[]): Set<string> {
  const ids = new Set<string>();
  for (const item of items) {
    if (item.type === 'journal_entry') continue;
    if (item.type === 'card') {
      const cData = item.data as Partial<CardItemData> | undefined;
      for (const att of cData?.attachments ?? []) {
        if (att.value?.startsWith('file://')) {
          ids.add(att.value.slice('file://'.length));
        }
      }
    } else if (item.type === 'prompt') {
      const pData = item.data as Partial<PromptItemData> | undefined;
      for (const ex of pData?.examples ?? []) {
        if (ex.kind === 'image' && ex.content.startsWith('file://')) {
          ids.add(ex.content.slice('file://'.length));
        }
      }
    } else if (item.type === 'moodboard') {
      const mData = item.data as Partial<MoodboardItemData> | undefined;
      for (const el of mData?.items ?? []) {
        if (el.kind === 'image' && el.content.startsWith('file://')) {
          ids.add(el.content.slice('file://'.length));
        }
      }
    } else if (item.type === 'note' && item.body) {
      for (const match of item.body.matchAll(/file:\/\/([a-zA-Z0-9_-]+)/g)) {
        if (match[1]) ids.add(match[1]);
      }
    } else if (item.type === 'deck') {
      const dData = item.data as Partial<DeckItemData> | undefined;
      for (const card of dData?.cards ?? []) {
        if (card.frontImage?.startsWith('file://')) {
          ids.add(card.frontImage.slice('file://'.length));
        }
        if (card.backImage?.startsWith('file://')) {
          ids.add(card.backImage.slice('file://'.length));
        }
      }
    } else if (item.type === 'take') {
      const tData = item.data as Partial<TakeItemData> | undefined;
      if (tData?.thumbnailFileId) {
        ids.add(
          tData.thumbnailFileId.startsWith('file://')
            ? tData.thumbnailFileId.slice('file://'.length)
            : tData.thumbnailFileId
        );
      }
    } else if (item.type === 'character' || item.type === 'location') {
      for (const fid of extractBibleItemFileIds(item)) {
        ids.add(fid);
      }
    } else if (item.type === 'recipe') {
      for (const fid of extractRecipeFileIds(item)) {
        ids.add(fid);
      }
    } else if (item.type === 'prop') {
      const propData = item.data as { images?: { fileId?: string }[] } | undefined;
      for (const img of propData?.images ?? []) {
        if (img?.fileId?.startsWith('file://')) {
          ids.add(img.fileId.slice('file://'.length));
        }
      }
    }
  }
  return ids;
}

export async function buildWorkspaceExport(
  uid: string,
  currentBoard: BoardState,
  currentAppearance: AppearanceSettings,
  currentSavedViews: SavedView[],
  options?: { includeJournal?: boolean }
): Promise<WorkspaceExportPayload> {
  const includeJournal = Boolean(options?.includeJournal);
  const [{ items: storedItems, settings: allSettings, events }, serializedFiles] =
    await Promise.all([
      fetchUserWorkspaceOnce(uid),
      serializeAllUserImages(uid),
    ]);

  const rawItems =
    storedItems.length > 0 ? storedItems : boardStateToItems(currentBoard);
  const excludedJournalIds = new Set(
    includeJournal
      ? []
      : rawItems.filter((i) => i.type === 'journal_entry').map((i) => i.id)
  );
  const items = includeJournal
    ? rawItems
    : rawItems
        .filter((i) => i.type !== 'journal_entry')
        .map((i) => ({
          ...i,
          links: i.links.filter((l) => !excludedJournalIds.has(l)),
        }));

  const [rawVersions, canvasElements] = await Promise.all([
    fetchVersionsForItems(uid, items),
    fetchAllCanvasElements(uid, items),
  ]);
  const versions = includeJournal
    ? rawVersions
    : rawVersions.filter(
        (v) =>
          !excludedJournalIds.has(v.itemId) &&
          v.snapshot?.type !== 'journal_entry'
      );

  const filteredEvents = includeJournal
    ? events
    : events.filter(
        (e) =>
          e.type !== 'journal_entry_logged' &&
          !excludedJournalIds.has(e.itemId)
      );

  let filteredFiles = serializedFiles;
  if (!includeJournal && excludedJournalIds.size > 0) {
    const journalFileIds = new Set<string>();
    for (const item of rawItems) {
      if (item.type !== 'journal_entry') continue;
      for (const fid of extractJournalFileIds(item)) {
        journalFileIds.add(fid);
      }
    }
    if (journalFileIds.size > 0) {
      const publicFileIds = collectNonJournalReferencedFileIds(items);
      for (const el of canvasElements) {
        if (el.kind === 'image' && el.content.startsWith('file://')) {
          publicFileIds.add(el.content.slice('file://'.length));
        }
        if (el.thumbnailRef?.startsWith('file://')) {
          publicFileIds.add(el.thumbnailRef.slice('file://'.length));
        }
      }
      filteredFiles = serializedFiles.filter(
        (f) =>
          (!journalFileIds.has(f.id) || publicFileIds.has(f.id)) &&
          (f.mimeType !== 'application/octet-stream' || publicFileIds.has(f.id))
      );
    } else {
      filteredFiles = serializedFiles.filter(
        (f) => f.mimeType !== 'application/octet-stream'
      );
    }
  }

  const sanitizedSettings: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(allSettings)) {
    if (k === SETTING_LEGACY_BACKUP || k === SETTING_CLOUD_MIGRATION) continue;
    sanitizedSettings[k] = v;
  }
  sanitizedSettings[SETTING_BOARD_META] = extractBoardMeta(currentBoard);
  sanitizedSettings[SETTING_APPEARANCE] = includeJournal
    ? currentAppearance
    : { ...currentAppearance, journalPinHash: null, journalEncryption: null };
  sanitizedSettings[SETTING_SAVED_VIEWS] = currentSavedViews;

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    items,
    versions,
    ...(canvasElements.length > 0 ? { canvasElements } : {}),
    events: filteredEvents,
    settings: sanitizedSettings,
    files: filteredFiles,
  };
}

export interface ValidatedWorkspaceImport {
  valid: true;
  payload: WorkspaceExportPayload;
  summary: {
    itemCount: number;
    versionCount: number;
    fileCount: number;
  };
}

export interface InvalidWorkspaceImport {
  valid: false;
  error: string;
}

export function validateWorkspaceImport(
  raw: unknown
): ValidatedWorkspaceImport | InvalidWorkspaceImport {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'File does not contain a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;

  if (typeof obj.version !== 'number') {
    return { valid: false, error: 'Missing numeric schema version field.' };
  }
  if (!Array.isArray(obj.items)) {
    return { valid: false, error: 'Missing items array.' };
  }

  for (let i = 0; i < obj.items.length; i++) {
    const item = obj.items[i] as Record<string, unknown> | null;
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.id !== 'string' ||
      typeof item.type !== 'string' ||
      typeof item.title !== 'string'
    ) {
      return {
        valid: false,
        error: `Item at index ${i} is missing id, type, or title.`,
      };
    }
  }

  if (obj.versions !== undefined && !Array.isArray(obj.versions)) {
    return { valid: false, error: 'Versions field must be an array.' };
  }
  if (
    obj.settings !== undefined &&
    (typeof obj.settings !== 'object' ||
      obj.settings === null ||
      Array.isArray(obj.settings))
  ) {
    return { valid: false, error: 'Settings field must be an object.' };
  }
  if (obj.files !== undefined && !Array.isArray(obj.files)) {
    return { valid: false, error: 'Files field must be an array.' };
  }

  const normalizedItems: WorkspaceItem[] = (obj.items as WorkspaceItem[]).map(
    (item) => ({
      ...item,
      body: typeof item.body === 'string' ? item.body : '',
      tags: Array.isArray(item.tags)
        ? Array.from(
            new Set(item.tags.map((t) => normalizeTagName(String(t))).filter(Boolean))
          ).slice(0, 8)
        : [],
      links: Array.isArray(item.links)
        ? Array.from(new Set(item.links.map(String)))
        : [],
      createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
      updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
      archivedAt: typeof item.archivedAt === 'number' ? item.archivedAt : null,
      data: (item.data ?? {}) as CardItemData,
    })
  );

  const payload: WorkspaceExportPayload = {
    version: obj.version,
    exportedAt:
      typeof obj.exportedAt === 'string'
        ? obj.exportedAt
        : new Date().toISOString(),
    items: normalizedItems,
    versions: Array.isArray(obj.versions)
      ? (obj.versions as ItemVersion[])
      : [],
    ...(Array.isArray(obj.canvasElements)
      ? { canvasElements: obj.canvasElements as CanvasElement[] }
      : {}),
    ...(Array.isArray(obj.events)
      ? { events: obj.events as WorkspaceExportPayload['events'] }
      : {}),
    settings: (obj.settings as Record<string, unknown>) ?? {},
    files: Array.isArray(obj.files)
      ? (obj.files as SerializedFileRecord[])
      : [],
  };

  return {
    valid: true,
    payload,
    summary: {
      itemCount: payload.items.length,
      versionCount: payload.versions.length,
      fileCount: payload.files?.length ?? 0,
    },
  };
}

export async function applyWorkspaceImport(
  uid: string,
  payload: WorkspaceExportPayload,
  mode: 'merge' | 'replace',
  currentBoard: BoardState,
  currentAppearance: AppearanceSettings,
  currentSavedViews: SavedView[],
  currentExtraItems: WorkspaceItem[] = []
): Promise<{
  board: BoardState;
  extraItems: WorkspaceItem[];
  appearance: Partial<AppearanceSettings>;
  savedViews: SavedView[];
}> {
  const importedMeta = payload.settings[SETTING_BOARD_META] as
    | Partial<BoardMetaSettings>
    | undefined;
  const importedAppearance = payload.settings[SETTING_APPEARANCE] as
    | Partial<AppearanceSettings>
    | undefined;
  const importedSavedViews = payload.settings[SETTING_SAVED_VIEWS] as
    | SavedView[]
    | undefined;

  const currentItems = [
    ...boardStateToItems(currentBoard),
    ...currentExtraItems.filter((i) => i.type !== 'card'),
  ];

  let nextItems: WorkspaceItem[];
  let nextMeta: BoardMetaSettings;
  let nextAppearance: Partial<AppearanceSettings>;
  let nextSavedViews: SavedView[];

  if (mode === 'replace') {
    nextItems = payload.items;
    const baseMeta = extractBoardMeta(createInitialBoardState());
    nextMeta = {
      ...baseMeta,
      ...(importedMeta ?? {}),
      columns:
        importedMeta?.columns && importedMeta.columns.length > 0
          ? importedMeta.columns
          : baseMeta.columns,
    };
    nextAppearance = importedAppearance ?? DEFAULT_APPEARANCE;
    nextSavedViews = Array.isArray(importedSavedViews) ? importedSavedViews : [];

    await deleteAllUserWorkspaceData(uid, {
      includeImages: Boolean(payload.files),
    });
    await commitItemsAndMetaBatched(uid, {
      itemsToWrite: nextItems,
    });
    if (payload.versions.length > 0) {
      await commitVersionsBatched(uid, payload.versions);
    }
    if (Array.isArray(payload.canvasElements) && payload.canvasElements.length > 0) {
      const byBoard = new Map<string, CanvasElement[]>();
      for (const el of payload.canvasElements) {
        if (!el?.boardId) continue;
        const list = byBoard.get(el.boardId) ?? [];
        list.push(el);
        byBoard.set(el.boardId, list);
      }
      for (const [bId, list] of byBoard.entries()) {
        await commitCanvasElementsBatched(uid, bId, { upserts: list });
      }
    }
    if (Array.isArray(payload.events) && payload.events.length > 0) {
      await commitEventsBatched(uid, payload.events);
    }
    if (payload.files && payload.files.length > 0) {
      await saveSerializedImagesBatched(uid, payload.files, false);
    }
  } else {
    const existingRemote = await fetchUserWorkspaceOnce(uid);
    const knownMeta = new Map<string, KnownItemMeta>();
    for (const item of existingRemote.items) {
      knownMeta.set(item.id, {
        type: item.type,
        createdAt: item.createdAt,
        hash: stableSerialize(item),
      });
    }

    const itemMap = new Map<string, WorkspaceItem>();
    for (const item of currentItems) itemMap.set(item.id, item);
    const itemsToWrite: WorkspaceItem[] = [];
    for (const incoming of payload.items) {
      const existing = itemMap.get(incoming.id);
      if (!existing || incoming.updatedAt >= existing.updatedAt) {
        itemMap.set(incoming.id, incoming);
        itemsToWrite.push(incoming);
      }
    }
    nextItems = Array.from(itemMap.values());

    const curMeta = extractBoardMeta(currentBoard);
    const colMap = new Map(curMeta.columns.map((c) => [c.id, c]));
    for (const c of importedMeta?.columns ?? []) {
      if (!colMap.has(c.id)) colMap.set(c.id, c);
    }
    const tagMap = new Map(curMeta.tags.map((t) => [t.id, t]));
    for (const t of importedMeta?.tags ?? []) {
      if (!tagMap.has(t.id)) tagMap.set(t.id, t);
    }
    const ruleMap = new Map(curMeta.rules.map((r) => [r.id, r]));
    for (const r of importedMeta?.rules ?? []) {
      if (!ruleMap.has(r.id)) ruleMap.set(r.id, r);
    }
    const tplMap = new Map(curMeta.cardTemplates.map((tp) => [tp.id, tp]));
    for (const tp of importedMeta?.cardTemplates ?? []) {
      if (!tplMap.has(tp.id)) tplMap.set(tp.id, tp);
    }
    const evtMap = new Map(curMeta.transitionLog.map((e) => [e.id, e]));
    for (const e of importedMeta?.transitionLog ?? []) {
      if (!evtMap.has(e.id)) evtMap.set(e.id, e);
    }

    nextMeta = {
      ...curMeta,
      columns: Array.from(colMap.values()),
      tags: Array.from(tagMap.values()),
      rules: Array.from(ruleMap.values()),
      cardTemplates: Array.from(tplMap.values()),
      transitionLog: Array.from(evtMap.values())
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, 100),
    };
    nextAppearance = { ...currentAppearance, ...(importedAppearance ?? {}) };
    const svMap = new Map(currentSavedViews.map((sv) => [sv.id, sv]));
    for (const sv of importedSavedViews ?? []) {
      if (!svMap.has(sv.id)) svMap.set(sv.id, sv);
    }
    nextSavedViews = Array.from(svMap.values());

    await commitItemsAndMetaBatched(uid, {
      itemsToWrite,
      knownItemMeta: knownMeta,
    });

    if (payload.versions.length > 0) {
      const existingVersions = await fetchVersionsForItems(uid, existingRemote.items);
      const existingVerIds = new Set(existingVersions.map((v) => `${v.itemId}:${v.id}`));
      const newVersions = payload.versions.filter(
        (v) => !existingVerIds.has(`${v.itemId}:${v.id}`)
      );
      if (newVersions.length > 0) {
        await commitVersionsBatched(uid, newVersions);
      }
    }

    if (Array.isArray(payload.canvasElements) && payload.canvasElements.length > 0) {
      const byBoard = new Map<string, CanvasElement[]>();
      for (const el of payload.canvasElements) {
        if (!el?.boardId) continue;
        const list = byBoard.get(el.boardId) ?? [];
        list.push(el);
        byBoard.set(el.boardId, list);
      }
      for (const [bId, incomingList] of byBoard.entries()) {
        const existingEls = await listCanvasElements(uid, bId);
        const existingMap = new Map(existingEls.map((e) => [e.id, e]));
        const toWrite = incomingList.filter((inc) => {
          const ex = existingMap.get(inc.id);
          return !ex || (inc.updatedAt ?? 0) >= (ex.updatedAt ?? 0);
        });
        if (toWrite.length > 0) {
          await commitCanvasElementsBatched(uid, bId, { upserts: toWrite });
        }
      }
    }

    if (Array.isArray(payload.events) && payload.events.length > 0) {
      const existingEventIds = new Set(existingRemote.events.map((e) => e.id));
      const newEvents = payload.events.filter((e) => !existingEventIds.has(e.id));
      if (newEvents.length > 0) {
        await commitEventsBatched(uid, newEvents);
      }
    }

    if (payload.files && payload.files.length > 0) {
      const existingImages = await listUserImages(uid);
      const existingImageIds = new Set(existingImages.map((img) => img.id));
      const missingFiles = payload.files.filter(
        (f) => !existingImageIds.has(f.id)
      );
      if (missingFiles.length > 0) {
        await saveSerializedImagesBatched(uid, missingFiles, false);
      }
    }
  }

  const nextBoard = buildBoardFromItemsAndMeta(nextItems, nextMeta);
  const nextExtraItems = nextItems.filter((i) => i.type !== 'card');
  const settingsToCommit: Array<{ key: string; value: unknown }> = [
    { key: SETTING_BOARD_META, value: extractBoardMeta(nextBoard) },
    { key: SETTING_APPEARANCE, value: nextAppearance },
    { key: SETTING_SAVED_VIEWS, value: nextSavedViews },
  ];
  if (mode === 'replace') {
    if (payload.settings[SETTING_STUDY_DAILY_COUNTS]) {
      settingsToCommit.push({
        key: SETTING_STUDY_DAILY_COUNTS,
        value: payload.settings[SETTING_STUDY_DAILY_COUNTS],
      });
    }
    if (
      payload.settings[SETTING_PIPELINE_TEMPLATES_SEEDED] !== undefined ||
      nextItems.some((i) => i.type === 'template')
    ) {
      settingsToCommit.push({
        key: SETTING_PIPELINE_TEMPLATES_SEEDED,
        value: Boolean(payload.settings[SETTING_PIPELINE_TEMPLATES_SEEDED] ?? true),
      });
    }
  }
  await commitSettingsBatched(uid, settingsToCommit);

  return {
    board: nextBoard,
    extraItems: nextExtraItems,
    appearance: nextAppearance,
    savedViews: nextSavedViews,
  };
}

// --- Prompts Library JSON Export & Non-Overwriting Import ---

export async function buildPromptsExport(
  uid: string,
  prompts: WorkspaceItem<PromptItemData>[],
  categories?: string[]
): Promise<PromptExportPayload> {
  const [versions, allFiles] = await Promise.all([
    fetchVersionsForItems(uid, prompts),
    serializeAllUserImages(uid),
  ]);

  const referencedFileIds = new Set<string>();
  for (const p of prompts) {
    for (const ex of p.data?.examples ?? []) {
      if (ex.kind === 'image' && ex.content.startsWith('file://')) {
        referencedFileIds.add(ex.content.slice('file://'.length));
      }
    }
  }

  const serializedFiles = allFiles.filter((f) => referencedFileIds.has(f.id));

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    prompts,
    versions,
    files: serializedFiles,
    categories,
  };
}

export interface ValidatedPromptJsonImport {
  valid: true;
  prompts: WorkspaceItem<PromptItemData>[];
  chains: WorkspaceItem<ChainItemData>[];
  versions: ItemVersion[];
  files: StoredFileRecord[];
}

export function validatePromptsJsonImport(
  raw: unknown,
  existingActiveTitles: string[],
  defaultCategory = 'Other'
): ValidatedPromptJsonImport | InvalidWorkspaceImport {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'JSON must be an object or array.' };
  }

  let candidatePrompts: unknown[] = [];
  let candidateChains: unknown[] = [];
  let rawVersions: ItemVersion[] = [];
  let rawFiles: SerializedFileRecord[] = [];

  if (Array.isArray(raw)) {
    candidatePrompts = raw;
  } else {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.prompts)) {
      candidatePrompts = obj.prompts;
      rawVersions = Array.isArray(obj.versions)
        ? (obj.versions as ItemVersion[])
        : [];
      rawFiles = Array.isArray(obj.files)
        ? (obj.files as SerializedFileRecord[])
        : [];
    } else if (Array.isArray(obj.items)) {
      candidatePrompts = (obj.items as Record<string, unknown>[]).filter(
        (i) => i && i.type === 'prompt'
      );
      candidateChains = (obj.items as Record<string, unknown>[]).filter(
        (i) => i && i.type === 'chain'
      );
      rawVersions = Array.isArray(obj.versions)
        ? (obj.versions as ItemVersion[])
        : [];
      rawFiles = Array.isArray(obj.files)
        ? (obj.files as SerializedFileRecord[])
        : [];
    } else if (typeof obj.title === 'string') {
      candidatePrompts = [obj];
    } else {
      return {
        valid: false,
        error: 'No prompts found in this JSON file.',
      };
    }
  }

  if (candidatePrompts.length === 0 && candidateChains.length === 0) {
    return { valid: false, error: 'No prompts found in this JSON file.' };
  }

  const takenTitles = [...existingActiveTitles];
  const idRemap = new Map<string, string>();
  const fileIdRemap = new Map<string, string>();
  const now = Date.now();

  const files: StoredFileRecord[] = [];
  for (let i = 0; i < rawFiles.length; i++) {
    const f = rawFiles[i];
    if (!f || typeof f.id !== 'string' || typeof f.dataUrl !== 'string') continue;
    const newFileId = `file-${now.toString(36)}-${i}-${Math.random()
      .toString(36)
      .slice(2, 5)}`;
    fileIdRemap.set(f.id, newFileId);
    files.push({
      id: newFileId,
      name: f.name || 'example-image',
      mimeType: f.mimeType || 'image/png',
      size: typeof f.size === 'number' ? f.size : 0,
      createdAt: typeof f.createdAt === 'number' ? f.createdAt : now,
      blob: dataUrlToBlob(f.dataUrl, f.mimeType || 'image/png'),
    });
  }

  const prompts: WorkspaceItem<PromptItemData>[] = [];
  for (let i = 0; i < candidatePrompts.length; i++) {
    const entry = candidatePrompts[i] as Record<string, unknown> | null;
    if (!entry || typeof entry !== 'object' || typeof entry.title !== 'string') {
      continue;
    }

    const oldId = typeof entry.id === 'string' ? entry.id : `src-${i}`;
    const newId = `prompt-${now.toString(36)}-${i}-${Math.random()
      .toString(36)
      .slice(2, 5)}`;
    idRemap.set(oldId, newId);

    const uniqueTitle = ensureUniquePromptTitle(entry.title, takenTitles);
    takenTitles.push(uniqueTitle);

    const rawData =
      entry.data && typeof entry.data === 'object'
        ? (entry.data as Partial<PromptItemData>)
        : {};

    const examples: PromptExample[] = Array.isArray(rawData.examples)
      ? rawData.examples.map((ex, exIdx) => {
          let content = String(ex.content ?? '');
          if (ex.kind === 'image' && content.startsWith('file://')) {
            const oldFid = content.slice('file://'.length);
            const mappedFid = fileIdRemap.get(oldFid);
            if (mappedFid) content = `file://${mappedFid}`;
          }
          return {
            id: `ex-${now.toString(36)}-${i}-${exIdx}`,
            kind: ex.kind === 'image' ? 'image' : 'text',
            content,
            note: typeof ex.note === 'string' ? ex.note : '',
            createdAt:
              typeof ex.createdAt === 'number' ? ex.createdAt : now,
          };
        })
      : [];

    prompts.push({
      id: newId,
      type: 'prompt',
      title: uniqueTitle,
      body: typeof entry.body === 'string' ? entry.body : '',
      tags: Array.isArray(entry.tags)
        ? Array.from(
            new Set(
              entry.tags.map((t) => normalizeTagName(String(t))).filter(Boolean)
            )
          ).slice(0, 8)
        : [],
      links: [],
      createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : now,
      updatedAt: now,
      archivedAt: null,
      data: {
        category:
          typeof rawData.category === 'string' && rawData.category.trim()
            ? rawData.category.trim()
            : defaultCategory,
        usageNote:
          typeof rawData.usageNote === 'string' ? rawData.usageNote : '',
        useCount: typeof rawData.useCount === 'number' ? rawData.useCount : 0,
        lastUsedAt:
          typeof rawData.lastUsedAt === 'number' ? rawData.lastUsedAt : null,
        pinned: Boolean(rawData.pinned),
        variablePrefs:
          rawData.variablePrefs && typeof rawData.variablePrefs === 'object'
            ? rawData.variablePrefs
            : {},
        examples,
      },
    });
  }

  const chains: WorkspaceItem<ChainItemData>[] = [];
  for (let i = 0; i < candidateChains.length; i++) {
    const entry = candidateChains[i] as Record<string, unknown> | null;
    if (!entry || typeof entry !== 'object' || typeof entry.title !== 'string') {
      continue;
    }
    const newId = `chain-${now.toString(36)}-${i}-${Math.random()
      .toString(36)
      .slice(2, 5)}`;
    const rawData =
      entry.data && typeof entry.data === 'object'
        ? (entry.data as Partial<ChainItemData>)
        : {};
    const mappedPromptIds = Array.isArray(rawData.promptIds)
      ? rawData.promptIds.map((pid) => idRemap.get(pid) ?? pid)
      : [];
    const uniqueTitle = ensureUniquePromptTitle(entry.title, takenTitles);
    takenTitles.push(uniqueTitle);

    chains.push({
      id: newId,
      type: 'chain',
      title: uniqueTitle,
      body: typeof entry.body === 'string' ? entry.body : '',
      tags: Array.isArray(entry.tags)
        ? Array.from(
            new Set(
              entry.tags.map((t) => normalizeTagName(String(t))).filter(Boolean)
            )
          ).slice(0, 8)
        : [],
      links: mappedPromptIds,
      createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : now,
      updatedAt: now,
      archivedAt: null,
      data: {
        description:
          typeof rawData.description === 'string' ? rawData.description : '',
        promptIds: mappedPromptIds,
      },
    });
  }

  const versions: ItemVersion[] = [];
  for (let i = 0; i < rawVersions.length; i++) {
    const v = rawVersions[i];
    if (!v || !v.itemId) continue;
    const mappedItemId = idRemap.get(v.itemId);
    if (!mappedItemId) continue;
    versions.push({
      ...v,
      id: `ver-${now.toString(36)}-${i}-${Math.random().toString(36).slice(2, 5)}`,
      itemId: mappedItemId,
      snapshot: {
        ...v.snapshot,
        id: mappedItemId,
      },
    });
  }

  if (prompts.length === 0 && chains.length === 0) {
    return { valid: false, error: 'No valid prompts found in JSON file.' };
  }

  return {
    valid: true,
    prompts,
    chains,
    versions,
    files,
  };
}

// --- Links, Backlinks & Global Search across all item types ---

export function getOutgoingLinks(
  item: Pick<WorkspaceItem | Task, 'links'>,
  allItems: WorkspaceItem[]
): WorkspaceItem[] {
  const ids = Array.isArray(item.links) ? item.links : [];
  const activeMap = new Map(
    allItems.filter((i) => i.archivedAt === null).map((i) => [i.id, i])
  );
  return ids
    .map((id) => activeMap.get(id))
    .filter((i): i is WorkspaceItem => Boolean(i));
}

export function getIncomingBacklinks(
  itemId: string,
  allItems: WorkspaceItem[]
): WorkspaceItem[] {
  return allItems.filter(
    (i) =>
      i.archivedAt === null &&
      i.id !== itemId &&
      Array.isArray(i.links) &&
      i.links.includes(itemId)
  );
}

export interface GroupedSearchResult {
  type: ItemType;
  label: string;
  items: WorkspaceItem[];
}

export function searchAllItems(
  allItems: WorkspaceItem[],
  query: string,
  limitPerType = 12
): GroupedSearchResult[] {
  const lower = query.trim().toLowerCase();
  const active = allItems.filter((i) => i.archivedAt === null);

  const matching = active.filter((item) => {
    if (!lower) return true;
    if (item.title.toLowerCase().includes(lower)) return true;
    if (item.body.toLowerCase().includes(lower)) return true;
    if (item.tags.some((t) => t.toLowerCase().includes(lower))) return true;
    if (item.type === 'moodboard') {
      const mData = item.data as Partial<MoodboardItemData> | undefined;
      if (Array.isArray(mData?.items)) {
        for (const el of mData.items) {
          if (el.caption?.toLowerCase().includes(lower)) return true;
          if (el.kind !== 'image' && el.content?.toLowerCase().includes(lower)) {
            return true;
          }
          if (el.sourceUrl?.toLowerCase().includes(lower)) return true;
          if (
            Array.isArray(el.palette) &&
            el.palette.some((hex) => hex.toLowerCase().includes(lower))
          ) {
            return true;
          }
        }
      }
    }
    if (item.type === 'skill') {
      const sData = item.data as Partial<SkillItemData> | undefined;
      if (sData?.summary?.toLowerCase().includes(lower)) return true;
      if (sData?.discipline?.toLowerCase().includes(lower)) return true;
      if (sData?.group?.toLowerCase().includes(lower)) return true;
      if (sData?.function?.toLowerCase().includes(lower)) return true;
      if (
        Array.isArray(sData?.tools) &&
        sData.tools.some((tool) => tool.toLowerCase().includes(lower))
      ) {
        return true;
      }
    }
    if (item.type === 'decision') {
      const dData = item.data as Partial<DecisionItemData> | undefined;
      if (dData?.date?.toLowerCase().includes(lower)) return true;
      if (dData?.context?.toLowerCase().includes(lower)) return true;
      if (dData?.choice?.toLowerCase().includes(lower)) return true;
      if (dData?.why?.toLowerCase().includes(lower)) return true;
      if (dData?.reviewDate?.toLowerCase().includes(lower)) return true;
      if (
        Array.isArray(dData?.options) &&
        dData.options.some((opt) => opt.toLowerCase().includes(lower))
      ) {
        return true;
      }
    }
    if (item.type === 'subject') {
      const subData = item.data as Partial<SubjectItemData> | undefined;
      if (subData?.goal?.toLowerCase().includes(lower)) return true;
      if (subData?.targetDate?.toLowerCase().includes(lower)) return true;
      if (
        Array.isArray(subData?.resources) &&
        subData.resources.some(
          (r) =>
            r.title.toLowerCase().includes(lower) ||
            r.kind.toLowerCase().includes(lower)
        )
      ) {
        return true;
      }
    }
    if (item.type === 'deck') {
      const deckData = item.data as Partial<DeckItemData> | undefined;
      if (
        Array.isArray(deckData?.cards) &&
        deckData.cards.some(
          (c) =>
            c.frontText.toLowerCase().includes(lower) ||
            c.backText.toLowerCase().includes(lower)
        )
      ) {
        return true;
      }
    }
    if (item.type === 'production') {
      const pData = item.data as Partial<ProductionItemData> | undefined;
      if (pData?.kind?.toLowerCase().includes(lower)) return true;
      if (pData?.targetRuntime?.toLowerCase().includes(lower)) return true;
      if (pData?.finalPublishedLink?.toLowerCase().includes(lower)) return true;
      if (pData?.finalFileLocation?.toLowerCase().includes(lower)) return true;
      if (
        Array.isArray(pData?.stages) &&
        pData.stages.some(
          (st) =>
            st.title.toLowerCase().includes(lower) ||
            st.notes.toLowerCase().includes(lower) ||
            st.approvedNote.toLowerCase().includes(lower) ||
            st.steps.some((s) => s.title.toLowerCase().includes(lower))
        )
      ) {
        return true;
      }
    }
    if (item.type === 'template') {
      const tData = item.data as Partial<PipelineTemplateItemData> | undefined;
      if (tData?.kind?.toLowerCase().includes(lower)) return true;
      if (
        Array.isArray(tData?.stages) &&
        tData.stages.some(
          (st) =>
            st.title.toLowerCase().includes(lower) ||
            st.steps.some((s) => s.toLowerCase().includes(lower))
        )
      ) {
        return true;
      }
    }
    if (item.type === 'scene') {
      const scData = item.data as Partial<SceneItemData> | undefined;
      if (scData?.summary?.toLowerCase().includes(lower)) return true;
      if (scData?.timeOfDay?.toLowerCase().includes(lower)) return true;
      if (`s${String(scData?.number ?? '').padStart(2, '0')}`.includes(lower)) {
        return true;
      }
      if (
        Array.isArray(scData?.continuity) &&
        scData.continuity.some(
          (c) =>
            c.label.toLowerCase().includes(lower) ||
            c.note.toLowerCase().includes(lower)
        )
      ) {
        return true;
      }
    }
    if (item.type === 'shot') {
      const shData = item.data as Partial<ShotItemData> | undefined;
      if (shData?.number?.toLowerCase().includes(lower)) return true;
      if (shData?.purpose?.toLowerCase().includes(lower)) return true;
      if (shData?.action?.toLowerCase().includes(lower)) return true;
      if (shData?.dialogueLine?.toLowerCase().includes(lower)) return true;
      if (shData?.shotSize?.toLowerCase().includes(lower)) return true;
      if (shData?.cameraAngle?.toLowerCase().includes(lower)) return true;
      if (shData?.cameraMovement?.toLowerCase().includes(lower)) return true;
      if (shData?.lensFeel?.toLowerCase().includes(lower)) return true;
      if (shData?.notes?.toLowerCase().includes(lower)) return true;
    }
    if (item.type === 'take') {
      const tkData = item.data as Partial<TakeItemData> | undefined;
      if (tkData?.tool?.toLowerCase().includes(lower)) return true;
      if (tkData?.promptUsed?.toLowerCase().includes(lower)) return true;
      if (tkData?.whatIChanged?.toLowerCase().includes(lower)) return true;
      if (tkData?.recipeNotes?.toLowerCase().includes(lower)) return true;
      if (tkData?.failureReason?.toLowerCase().includes(lower)) return true;
      if (
        Array.isArray(tkData?.reviewNotes) &&
        tkData.reviewNotes.some((n) => n.text.toLowerCase().includes(lower))
      ) {
        return true;
      }
    }
    if (item.type === 'character') {
      const chData = item.data as Partial<CharacterItemData> | undefined;
      if (chData?.role?.toLowerCase().includes(lower)) return true;
      if (chData?.description?.toLowerCase().includes(lower)) return true;
      if (chData?.identityBlock?.toLowerCase().includes(lower)) return true;
      if (chData?.goal?.toLowerCase().includes(lower)) return true;
      if (chData?.flaw?.toLowerCase().includes(lower)) return true;
      if (chData?.arc?.toLowerCase().includes(lower)) return true;
      if (chData?.voiceNotes) {
        const vn = chData.voiceNotes;
        if (
          vn.tone?.toLowerCase().includes(lower) ||
          vn.pace?.toLowerCase().includes(lower) ||
          vn.accent?.toLowerCase().includes(lower) ||
          vn.voiceModel?.toLowerCase().includes(lower)
        ) {
          return true;
        }
      }
      if (
        Array.isArray(chData?.wardrobeSets) &&
        chData.wardrobeSets.some(
          (w) =>
            w.name?.toLowerCase().includes(lower) ||
            w.description?.toLowerCase().includes(lower)
        )
      ) {
        return true;
      }
    }
    if (item.type === 'location') {
      const locData = item.data as Partial<LocationItemData> | undefined;
      if (locData?.description?.toLowerCase().includes(lower)) return true;
      if (locData?.identityBlock?.toLowerCase().includes(lower)) return true;
      if (locData?.lightingNotes?.toLowerCase().includes(lower)) return true;
      if (
        Array.isArray(locData?.variants) &&
        locData.variants.some(
          (v) =>
            v.timeOfDay?.toLowerCase().includes(lower) ||
            v.description?.toLowerCase().includes(lower)
        )
      ) {
        return true;
      }
    }
    if (item.type === 'look') {
      const lkData = item.data as Partial<LookItemData> | undefined;
      if (lkData?.styleBlock?.toLowerCase().includes(lower)) return true;
      if (lkData?.defaultAspectRatio?.toLowerCase().includes(lower)) return true;
      if (
        Array.isArray(lkData?.palette) &&
        lkData.palette.some((hex) => hex.toLowerCase().includes(lower))
      ) {
        return true;
      }
      if (
        Array.isArray(lkData?.avoid) &&
        lkData.avoid.some((a) => a.toLowerCase().includes(lower))
      ) {
        return true;
      }
    }
    if (item.type === 'journal_entry') {
      const jData = item.data as Partial<JournalEntryData> | undefined;
      if (jData?.date?.toLowerCase().includes(lower)) return true;
      if (jData?.time?.toLowerCase().includes(lower)) return true;
      if (jData?.kind?.toLowerCase().includes(lower)) return true;
      if (jData?.dreamType?.toLowerCase().includes(lower)) return true;
      if (jData?.wakingLifeNote?.toLowerCase().includes(lower)) return true;
      if (jData?.oneWord?.toLowerCase().includes(lower)) return true;
      if (
        Array.isArray(jData?.people) &&
        jData.people.some((p) => p.toLowerCase().includes(lower))
      ) {
        return true;
      }
      if (
        Array.isArray(jData?.places) &&
        jData.places.some((pl) => pl.toLowerCase().includes(lower))
      ) {
        return true;
      }
      if (
        Array.isArray(jData?.emotions) &&
        jData.emotions.some((em) => em.name?.toLowerCase().includes(lower))
      ) {
        return true;
      }
      if (
        Array.isArray(jData?.reflectionResponses) &&
        jData.reflectionResponses.some(
          (r) =>
            r.prompt?.toLowerCase().includes(lower) ||
            r.answer?.toLowerCase().includes(lower)
        )
      ) {
        return true;
      }
    }
    if (item.type === 'recipe') {
      const rData = item.data as Partial<RecipeItemData> | undefined;
      if (rData?.purpose?.toLowerCase().includes(lower)) return true;
      if (rData?.kind?.toLowerCase().includes(lower)) return true;
      if (rData?.tool?.toLowerCase().includes(lower)) return true;
      if (rData?.promptText?.toLowerCase().includes(lower)) return true;
      if (rData?.settingsNotes?.toLowerCase().includes(lower)) return true;
      if (rData?.whatMakesItWork?.toLowerCase().includes(lower)) return true;
      if (rData?.whatToAvoid?.toLowerCase().includes(lower)) return true;
      if (rData?.status?.toLowerCase().includes(lower)) return true;
    }
    if (item.type === 'failure') {
      const fData = item.data as Partial<FailureItemData> | undefined;
      if (fData?.name?.toLowerCase().includes(lower)) return true;
      if (fData?.whatItLooksLike?.toLowerCase().includes(lower)) return true;
      if (
        Array.isArray(fData?.possibleCauses) &&
        fData.possibleCauses.some((c) => c.toLowerCase().includes(lower))
      ) {
        return true;
      }
      if (
        Array.isArray(fData?.fixes) &&
        fData.fixes.some(
          (fx) =>
            fx.text?.toLowerCase().includes(lower) ||
            fx.tool?.toLowerCase().includes(lower)
        )
      ) {
        return true;
      }
    }
    if (item.type === 'screenplay') {
      const spData = item.data as Partial<ScreenplayItemData> | undefined;
      if (spData?.author?.toLowerCase().includes(lower)) return true;
      if (spData?.draftLabel?.toLowerCase().includes(lower)) return true;
      if (spData?.logline?.toLowerCase().includes(lower)) return true;
      if (spData?.hook?.toLowerCase().includes(lower)) return true;
      if (spData?.cliffhanger?.toLowerCase().includes(lower)) return true;
      if (spData?.targetRuntime?.toLowerCase().includes(lower)) return true;
    }
    if (item.type === 'prop') {
      const prData = item.data as {
        category?: string;
        description?: string;
        identityBlock?: string;
        status?: string;
        notes?: string;
      } | undefined;
      if (prData?.category?.toLowerCase().includes(lower)) return true;
      if (prData?.description?.toLowerCase().includes(lower)) return true;
      if (prData?.identityBlock?.toLowerCase().includes(lower)) return true;
      if (prData?.status?.toLowerCase().includes(lower)) return true;
      if (prData?.notes?.toLowerCase().includes(lower)) return true;
    }
    return false;
  });

  const groups: GroupedSearchResult[] = [];
  for (const def of ITEM_TYPES) {
    const groupItems = matching
      .filter((i) => i.type === def.type)
      .slice(0, limitPerType);
    if (groupItems.length > 0) {
      groups.push({
        type: def.type,
        label: def.pluralLabel,
        items: groupItems,
      });
    }
  }
  return groups;
}

export { isTaskArchived };
