import type { AppearanceSettings } from '../types/theme.ts';
import type {
  FailureFix,
  FailureItemData,
  ProductionItemData,
  RecipeItemData,
  RecipeKind,
  RecipeStatus,
  SceneItemData,
  ShotItemData,
  TakeItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  buildPromptSectionsForShot,
  isCharacterItem,
  isLocationItem,
  normalizeCharacterData,
  normalizeLocationData,
} from './bibleHelpers.ts';
import { extractPromptVariables, fillPromptText } from './promptHelpers.ts';
import { normalizeShotData, normalizeTakeData } from './shotsHelpers.ts';
import { toLocalIsoDate } from './taskHelpers.ts';

export const MAX_RECIPE_REFERENCE_STILLS = 6;

export type StatsRange = '30d' | '90d' | 'all';

function makeUid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export function isRecipeItem(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<RecipeItemData> {
  return Boolean(item && item.type === 'recipe');
}

export function isFailureItem(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<FailureItemData> {
  return Boolean(item && item.type === 'failure');
}

function normalizeRecipeKind(raw: unknown): RecipeKind {
  return raw === 'motion' ? 'motion' : 'still';
}

function normalizeRecipeStatus(raw: unknown): RecipeStatus {
  if (raw === 'needs_rework' || raw === 'retired') return raw;
  return 'working';
}

export function formatRecipeStatusLabel(status: RecipeStatus): string {
  if (status === 'needs_rework') return 'Needs rework';
  if (status === 'retired') return 'Retired';
  return 'Working';
}

export function formatRecipeKindLabel(kind: RecipeKind): string {
  return kind === 'motion' ? 'Motion' : 'Still';
}

export function normalizeRecipeData(
  raw: Partial<RecipeItemData> | undefined,
  fallbackPromptText = ''
): RecipeItemData {
  const refsRaw = Array.isArray(raw?.referenceStills)
    ? raw.referenceStills
    : [];
  const referenceStills = refsRaw
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .map((s) => (s.trim().startsWith('file://') ? s.trim() : `file://${s.trim()}`))
    .slice(0, MAX_RECIPE_REFERENCE_STILLS);

  const promptText =
    typeof raw?.promptText === 'string' ? raw.promptText : fallbackPromptText;

  return {
    purpose: typeof raw?.purpose === 'string' ? raw.purpose : '',
    kind: normalizeRecipeKind(raw?.kind),
    tool: typeof raw?.tool === 'string' ? raw.tool : '',
    promptText,
    referenceStills,
    settingsNotes:
      typeof raw?.settingsNotes === 'string' ? raw.settingsNotes : '',
    whatMakesItWork:
      typeof raw?.whatMakesItWork === 'string' ? raw.whatMakesItWork : '',
    whatToAvoid: typeof raw?.whatToAvoid === 'string' ? raw.whatToAvoid : '',
    status: normalizeRecipeStatus(raw?.status),
    useCount:
      typeof raw?.useCount === 'number' &&
      Number.isFinite(raw.useCount) &&
      raw.useCount >= 0
        ? Math.floor(raw.useCount)
        : 0,
    lastUsedAt:
      typeof raw?.lastUsedAt === 'number' && Number.isFinite(raw.lastUsedAt)
        ? raw.lastUsedAt
        : null,
  };
}

export function createBlankRecipeItem(
  title = 'Untitled recipe',
  overrides?: Partial<RecipeItemData> & {
    body?: string;
    tags?: string[];
    links?: string[];
  },
  now = Date.now()
): WorkspaceItem<RecipeItemData> {
  const promptText =
    typeof overrides?.promptText === 'string'
      ? overrides.promptText
      : typeof overrides?.body === 'string'
      ? overrides.body
      : '';
  const data = normalizeRecipeData(
    {
      ...overrides,
      promptText,
    },
    promptText
  );
  return {
    id: makeUid('recipe'),
    type: 'recipe',
    title: title.trim() || 'Untitled recipe',
    body: data.promptText,
    tags: Array.isArray(overrides?.tags) ? [...overrides.tags] : [],
    links: Array.isArray(overrides?.links) ? [...overrides.links] : [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data,
  };
}

export function createRecipeFromTake(
  take: WorkspaceItem<TakeItemData>,
  shot?: WorkspaceItem<ShotItemData> | null,
  now = Date.now()
): WorkspaceItem<RecipeItemData> {
  const td = normalizeTakeData(take.data);
  const sd = shot ? normalizeShotData(shot.data) : null;
  const baseTitle = sd?.number?.trim()
    ? `${sd.number.trim()} Take ${td.takeNumber} recipe`
    : take.title.trim()
    ? `${take.title.trim()} recipe`
    : `Take ${td.takeNumber} recipe`;

  const noteParts: string[] = [];
  if (td.recipeNotes.trim()) {
    noteParts.push(td.recipeNotes.trim());
  }
  const lowerNotes = td.recipeNotes.toLowerCase();
  if (
    td.aspectRatio.trim() &&
    !lowerNotes.includes(td.aspectRatio.trim().toLowerCase())
  ) {
    noteParts.push(`Aspect ratio: ${td.aspectRatio.trim()}`);
  }
  if (td.durationSec > 0 && !lowerNotes.includes(`${td.durationSec}s`)) {
    noteParts.push(`Duration: ${td.durationSec}s`);
  }

  const refList: string[] = [];
  if (td.thumbnailFileId.trim()) {
    refList.push(
      td.thumbnailFileId.trim().startsWith('file://')
        ? td.thumbnailFileId.trim()
        : `file://${td.thumbnailFileId.trim()}`
    );
  }

  const links = Array.from(
    new Set([take.id, ...(shot ? [shot.id] : [])].filter(Boolean))
  );

  return createBlankRecipeItem(
    baseTitle,
    {
      purpose: sd?.purpose?.trim() ?? '',
      kind: td.stage === 'motion' ? 'motion' : 'still',
      tool: td.tool.trim(),
      promptText: td.promptUsed,
      body: td.promptUsed,
      referenceStills: refList,
      settingsNotes: noteParts.join('\n'),
      whatMakesItWork: td.whatIChanged.trim(),
      status: 'working',
      tags: [...take.tags],
      links,
    },
    now
  );
}

export function extractRecipeFileIds(item: WorkspaceItem): string[] {
  if (item.type !== 'recipe') return [];
  const rd = normalizeRecipeData(item.data as Partial<RecipeItemData>, item.body);
  const out: string[] = [];
  for (const ref of rd.referenceStills) {
    if (ref.startsWith('file://')) {
      const fid = ref.slice('file://'.length).trim();
      if (fid) out.push(fid);
    }
  }
  return out;
}

export function collectKnownAiTools(allItems: WorkspaceItem[]): string[] {
  const byLower = new Map<string, string>();
  const add = (raw: string | undefined) => {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (!byLower.has(key)) {
      byLower.set(key, trimmed);
    }
  };
  for (const item of allItems) {
    if (item.archivedAt !== null) continue;
    if (item.type === 'recipe') {
      add((item.data as Partial<RecipeItemData>)?.tool);
    } else if (item.type === 'take') {
      add((item.data as Partial<TakeItemData>)?.tool);
    } else if (item.type === 'failure') {
      const fixes = (item.data as Partial<FailureItemData>)?.fixes ?? [];
      for (const fx of fixes) {
        add(fx?.tool);
      }
    }
  }
  return Array.from(byLower.values()).sort((a, b) => a.localeCompare(b));
}

export interface RecipeShotVariableResolution {
  variables: string[];
  prefilledValues: Record<string, string>;
  autoFilledVars: string[];
  unmatchedVars: string[];
  assembledPrompt: string;
}

export function resolveRecipeVariablesForShot(options: {
  recipe: WorkspaceItem<RecipeItemData>;
  shot: WorkspaceItem<ShotItemData>;
  scene: WorkspaceItem<SceneItemData> | null;
  production: WorkspaceItem<ProductionItemData> | null;
  shotTakes: WorkspaceItem<TakeItemData>[];
  allItems: WorkspaceItem[];
  settings: AppearanceSettings;
  overrides?: Record<string, string>;
}): RecipeShotVariableResolution {
  const {
    recipe,
    shot,
    scene,
    production,
    shotTakes,
    allItems,
    settings,
    overrides,
  } = options;

  const rData = normalizeRecipeData(recipe.data, recipe.body);
  const promptSource = rData.promptText || recipe.body || '';
  const variables = extractPromptVariables(promptSource);

  const built = buildPromptSectionsForShot({
    shot,
    scene,
    production,
    shotTakes,
    allItems,
    settings,
    mode: rData.kind,
  });

  const sData = normalizeShotData(shot.data);
  const wardrobeTexts: string[] = [];
  for (const ch of built.linkedCharacters) {
    const cd = normalizeCharacterData(ch.data);
    const chosenId = sData.wardrobeByCharacter?.[ch.id] || '';
    const chosen = chosenId
      ? cd.wardrobeSets.find((w) => w.id === chosenId)
      : null;
    if (chosen) {
      const line = chosen.description.trim()
        ? `${chosen.name} — ${chosen.description.trim()}`
        : chosen.name;
      if (line) wardrobeTexts.push(line);
    }
  }

  const charNames = built.linkedCharacters.map((c) => c.title.trim()).filter(Boolean);
  const locationFull = [
    built.linkedLocation?.title.trim(),
    built.variables.location_identity,
  ]
    .filter(Boolean)
    .join(': ');

  const lookup: Record<string, string> = {};
  for (const [k, v] of Object.entries(built.variables)) {
    if (v && v.trim()) {
      lookup[k.toLowerCase()] = v.trim();
    }
  }

  const aliases: Record<string, string> = {
    character: built.variables.subjects || charNames.join(', '),
    characters: built.variables.subjects || charNames.join(', '),
    subject: built.variables.subjects || charNames.join(', '),
    character_name: charNames.join(', '),
    character_names: charNames.join(', '),
    wardrobe: wardrobeTexts.join('; '),
    location:
      built.variables.location_identity ||
      locationFull ||
      built.variables.location_name,
    setting:
      built.variables.location_identity ||
      locationFull ||
      built.variables.location_name,
    place:
      built.variables.location_identity ||
      locationFull ||
      built.variables.location_name,
    scene_location:
      built.variables.location_identity ||
      locationFull ||
      built.variables.location_name,
    look: built.variables.style_and_palette || built.variables.style,
    visual_look: built.variables.style_and_palette || built.variables.style,
    time: built.variables.time_of_day,
    shot: sData.number.trim(),
    shot_number: sData.number.trim(),
    scene: scene?.title.trim() ?? '',
    mood: built.variables.style_and_palette || built.variables.lighting,
  };

  for (const [k, v] of Object.entries(aliases)) {
    if (v && v.trim() && !lookup[k]) {
      lookup[k] = v.trim();
    }
  }

  // Fallback direct lookup in case linked Location / Character lacks identityBlock
  if (!lookup.location && built.linkedLocation) {
    const ld = normalizeLocationData(built.linkedLocation.data);
    const val = ld.description.trim() || built.linkedLocation.title.trim();
    if (val) lookup.location = val;
  }
  if (!lookup.character && allItems.length > 0) {
    const firstChar = shot.links
      .map((id) => allItems.find((i) => i.id === id))
      .find((i) => i && isCharacterItem(i));
    if (firstChar) {
      lookup.character = firstChar.title.trim();
    }
  }
  if (!lookup.location && allItems.length > 0) {
    const firstLoc = shot.links
      .map((id) => allItems.find((i) => i.id === id))
      .find((i) => i && isLocationItem(i));
    if (firstLoc) {
      lookup.location = firstLoc.title.trim();
    }
  }

  const prefilledValues: Record<string, string> = {};
  const autoFilledVars: string[] = [];
  const unmatchedVars: string[] = [];

  for (const varName of variables) {
    const normKey = varName.trim().toLowerCase().replace(/\s+/g, '_');
    const matched = lookup[varName.toLowerCase()] || lookup[normKey] || '';
    if (matched) {
      autoFilledVars.push(varName);
    } else {
      unmatchedVars.push(varName);
    }
    const overrideVal = overrides?.[varName];
    prefilledValues[varName] =
      overrideVal !== undefined ? overrideVal : matched;
  }

  const assembledPrompt = fillPromptText(promptSource, prefilledValues);

  return {
    variables,
    prefilledValues,
    autoFilledVars,
    unmatchedVars,
    assembledPrompt,
  };
}

// --- Failures ---

export function normalizeFailureReasonKey(reason: string): string {
  return reason.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function cleanFailureDisplayName(reason: string): string {
  return reason.trim().replace(/\s+/g, ' ');
}

export function normalizeFailureData(
  raw: Partial<FailureItemData> | undefined,
  fallbackName = ''
): FailureItemData {
  const possibleCauses = Array.isArray(raw?.possibleCauses)
    ? raw.possibleCauses
        .map((c) => (typeof c === 'string' ? c : ''))
        .filter((c) => c.trim().length > 0)
    : [];

  const fixes: FailureFix[] = Array.isArray(raw?.fixes)
    ? raw.fixes
        .filter((f) => f && typeof f === 'object')
        .map((f, idx) => ({
          id:
            typeof f.id === 'string' && f.id.trim()
              ? f.id.trim()
              : `fix-${idx}-${makeUid('f')}`,
          text: typeof f.text === 'string' ? f.text : '',
          tool: typeof f.tool === 'string' ? f.tool : '',
          date:
            typeof f.date === 'string' && f.date.trim()
              ? f.date.trim()
              : toLocalIsoDate(new Date()),
          linkedItemId:
            typeof f.linkedItemId === 'string' ? f.linkedItemId.trim() : '',
        }))
        .filter((f) => f.text.trim().length > 0)
    : [];

  return {
    name:
      typeof raw?.name === 'string' && raw.name.trim()
        ? raw.name
        : fallbackName,
    whatItLooksLike:
      typeof raw?.whatItLooksLike === 'string' ? raw.whatItLooksLike : '',
    possibleCauses,
    fixes,
  };
}

export function createBlankFailureItem(
  name = 'Untitled failure',
  overrides?: Partial<FailureItemData> & {
    tags?: string[];
    links?: string[];
  },
  now = Date.now()
): WorkspaceItem<FailureItemData> {
  const cleanName = cleanFailureDisplayName(name) || 'Untitled failure';
  const data = normalizeFailureData(
    {
      ...overrides,
      name: cleanName,
    },
    cleanName
  );
  return {
    id: makeUid('failure'),
    type: 'failure',
    title: cleanName,
    body: data.whatItLooksLike,
    tags: Array.isArray(overrides?.tags) ? [...overrides.tags] : [],
    links: Array.isArray(overrides?.links) ? [...overrides.links] : [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data,
  };
}

export function findFailureByReason(
  allItems: WorkspaceItem[],
  reason: string
): WorkspaceItem<FailureItemData> | null {
  const key = normalizeFailureReasonKey(reason);
  if (!key) return null;
  for (const item of allItems) {
    if (item.archivedAt !== null || item.type !== 'failure') continue;
    const fd = normalizeFailureData(
      item.data as Partial<FailureItemData>,
      item.title
    );
    const titleKey = normalizeFailureReasonKey(item.title || fd.name);
    const dataKey = normalizeFailureReasonKey(fd.name || item.title);
    if (titleKey === key || dataKey === key) {
      return item as WorkspaceItem<FailureItemData>;
    }
  }
  return null;
}

export interface UpsertFailureSyncResult {
  itemsToUpsert: WorkspaceItem[];
  failureItem: WorkspaceItem<FailureItemData>;
  updatedTake: WorkspaceItem<TakeItemData>;
  created: boolean;
}

export function upsertFailureForRejectedTake(
  allItems: WorkspaceItem[],
  take: WorkspaceItem<TakeItemData>,
  now = Date.now()
): UpsertFailureSyncResult | null {
  const td = normalizeTakeData(take.data);
  if (td.verdict !== 'reject') return null;
  const cleanReason = cleanFailureDisplayName(td.failureReason);
  if (!cleanReason) return null;

  const existing = findFailureByReason(allItems, cleanReason);
  const existingFailuresById = new Map(
    allItems
      .filter((i): i is WorkspaceItem<FailureItemData> => i.type === 'failure')
      .map((f) => [f.id, f])
  );

  const itemsToUpsert: WorkspaceItem[] = [];
  let failureItem: WorkspaceItem<FailureItemData>;
  let created = false;

  if (existing) {
    const fd = normalizeFailureData(existing.data, existing.title);
    const nextLinks = existing.links.includes(take.id)
      ? existing.links
      : [...existing.links, take.id];
    const changed = nextLinks !== existing.links;
    failureItem = {
      ...existing,
      links: nextLinks,
      updatedAt: changed ? now : existing.updatedAt,
      data: fd,
    };
  } else {
    created = true;
    failureItem = createBlankFailureItem(
      cleanReason,
      { links: [take.id] },
      now
    );
  }

  // Remove stale links to other failure items from this take (in case failureReason changed)
  for (const lid of take.links) {
    if (lid === failureItem.id) continue;
    const oldFail = existingFailuresById.get(lid);
    if (oldFail && oldFail.links.includes(take.id)) {
      itemsToUpsert.push({
        ...oldFail,
        links: oldFail.links.filter((id) => id !== take.id),
        updatedAt: now,
      });
    }
  }

  const cleanedTakeLinks = take.links.filter(
    (lid) => lid === failureItem.id || !existingFailuresById.has(lid)
  );
  const nextTakeLinks = cleanedTakeLinks.includes(failureItem.id)
    ? cleanedTakeLinks
    : [...cleanedTakeLinks, failureItem.id];

  const takeLinksChanged =
    nextTakeLinks.length !== take.links.length ||
    nextTakeLinks.some((id, idx) => id !== take.links[idx]);

  const updatedTake: WorkspaceItem<TakeItemData> = {
    ...take,
    links: nextTakeLinks,
    updatedAt: takeLinksChanged ? now : take.updatedAt,
  };

  itemsToUpsert.push(failureItem);
  if (takeLinksChanged) {
    itemsToUpsert.push(updatedTake);
  }

  return {
    itemsToUpsert,
    failureItem,
    updatedTake,
    created,
  };
}

export function getRangeCutoffMs(range: StatsRange, now = Date.now()): number {
  if (range === '30d') return now - 30 * 24 * 60 * 60 * 1000;
  if (range === '90d') return now - 90 * 24 * 60 * 60 * 1000;
  return 0;
}

export function getTakeEventMs(take: WorkspaceItem<TakeItemData>): number {
  return take.updatedAt || take.createdAt || 0;
}

export interface FailureTakeStats {
  count: number;
  lastSeenMs: number | null;
  lastSeenDate: string;
  linkedTakes: WorkspaceItem<TakeItemData>[];
}

export function getLinkedRejectedTakesForFailure(
  failure: WorkspaceItem<FailureItemData>,
  allItems: WorkspaceItem[],
  range: StatsRange = 'all',
  now = Date.now()
): WorkspaceItem<TakeItemData>[] {
  const fd = normalizeFailureData(failure.data, failure.title);
  const targetKey = normalizeFailureReasonKey(failure.title || fd.name);
  const cutoff = getRangeCutoffMs(range, now);
  const matched: WorkspaceItem<TakeItemData>[] = [];
  const seenIds = new Set<string>();

  for (const item of allItems) {
    if (item.archivedAt !== null || item.type !== 'take') continue;
    if (seenIds.has(item.id)) continue;
    const td = normalizeTakeData(item.data as Partial<TakeItemData>);
    if (td.verdict !== 'reject') continue;

    const eventMs = getTakeEventMs(item as WorkspaceItem<TakeItemData>);
    if (cutoff > 0 && eventMs < cutoff) continue;

    const takeReasonKey = normalizeFailureReasonKey(td.failureReason);
    const matchesByReason = Boolean(
      targetKey && takeReasonKey && takeReasonKey === targetKey
    );
    const matchesByLink =
      !takeReasonKey &&
      (item.links.includes(failure.id) || failure.links.includes(item.id));

    if (matchesByReason || matchesByLink) {
      seenIds.add(item.id);
      matched.push(item as WorkspaceItem<TakeItemData>);
    }
  }

  return matched.sort((a, b) => {
    const diff = getTakeEventMs(b) - getTakeEventMs(a);
    if (diff !== 0) return diff;
    return b.createdAt - a.createdAt;
  });
}

export function computeFailureStats(
  failure: WorkspaceItem<FailureItemData>,
  allItems: WorkspaceItem[],
  range: StatsRange = 'all',
  now = Date.now()
): FailureTakeStats {
  const linkedTakes = getLinkedRejectedTakesForFailure(
    failure,
    allItems,
    range,
    now
  );
  const lastSeenMs =
    linkedTakes.length > 0 ? getTakeEventMs(linkedTakes[0]) : null;
  const lastSeenDate = lastSeenMs
    ? toLocalIsoDate(new Date(lastSeenMs))
    : '';
  return {
    count: linkedTakes.length,
    lastSeenMs,
    lastSeenDate,
    linkedTakes,
  };
}

export function formatFailureSharePercent(
  rejected: number,
  total: number
): string {
  if (total <= 0) return '0 percent';
  return `${Math.round((rejected / total) * 100)} percent`;
}

export interface FailureToolStatsRow {
  tool: string;
  takes: number;
  kept: number;
  rejected: number;
  rejectedPctLabel: string;
}

export function computeByToolRows(
  allItems: WorkspaceItem[],
  range: StatsRange = 'all',
  now = Date.now()
): FailureToolStatsRow[] {
  const cutoff = getRangeCutoffMs(range, now);
  const map = new Map<
    string,
    { tool: string; takes: number; kept: number; rejected: number }
  >();

  for (const item of allItems) {
    if (item.archivedAt !== null || item.type !== 'take') continue;
    const take = item as WorkspaceItem<TakeItemData>;
    const eventMs = getTakeEventMs(take);
    if (cutoff > 0 && eventMs < cutoff) continue;

    const td = normalizeTakeData(take.data);
    const displayTool = td.tool.trim() || 'Unspecified';
    const key = displayTool.toLowerCase();
    const row = map.get(key) ?? {
      tool: displayTool,
      takes: 0,
      kept: 0,
      rejected: 0,
    };
    row.takes += 1;
    if (td.verdict === 'keep') row.kept += 1;
    if (td.verdict === 'reject') row.rejected += 1;
    map.set(key, row);
  }

  return Array.from(map.values())
    .sort((a, b) => b.takes - a.takes || a.tool.localeCompare(b.tool))
    .map((r) => ({
      ...r,
      rejectedPctLabel: formatFailureSharePercent(r.rejected, r.takes),
    }));
}

export interface TopFailureSummary {
  failure: WorkspaceItem<FailureItemData>;
  name: string;
  count: number;
  lastSeenDate: string;
}

export function getTopFailuresLast30Days(
  allItems: WorkspaceItem[],
  limit = 3,
  now = Date.now()
): TopFailureSummary[] {
  const failures = allItems.filter(
    (i): i is WorkspaceItem<FailureItemData> =>
      i.archivedAt === null && i.type === 'failure'
  );
  const rows: (TopFailureSummary & { lastSeenMs: number })[] = [];
  for (const failure of failures) {
    const stats = computeFailureStats(failure, allItems, '30d', now);
    if (stats.count <= 0) continue;
    const fd = normalizeFailureData(failure.data, failure.title);
    rows.push({
      failure,
      name: failure.title.trim() || fd.name.trim() || 'Untitled failure',
      count: stats.count,
      lastSeenDate: stats.lastSeenDate,
      lastSeenMs: stats.lastSeenMs ?? 0,
    });
  }
  return rows
    .sort((a, b) => b.count - a.count || b.lastSeenMs - a.lastSeenMs)
    .slice(0, limit)
    .map(({ failure, name, count, lastSeenDate }) => ({
      failure,
      name,
      count,
      lastSeenDate,
    }));
}
