import {
  DEFAULT_MOTION_PROMPT_SECTIONS,
  DEFAULT_STILL_PROMPT_SECTIONS,
} from '../data/presets.ts';
import type {
  AppearanceSettings,
  PromptBuilderSectionTemplate,
} from '../types/theme.ts';
import type {
  BibleImageLabel,
  BibleReferenceImage,
  CharacterAttributeRow,
  CharacterItemData,
  CharacterRelationship,
  CharacterWardrobeSet,
  LocationItemData,
  LocationTimeVariant,
  LookItemData,
  MoodboardItemData,
  ProductionItemData,
  PropItemData,
  SceneItemData,
  ShotItemData,
  TakeItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import { normalizeHexColor } from './creativeRoomsHelpers.ts';
import { normalizeProductionData } from './pipelineHelpers.ts';
import {
  normalizeSceneData,
  normalizeShotData,
  normalizeTakeData,
} from './shotsHelpers.ts';

export const BIBLE_IMAGE_LABELS: BibleImageLabel[] = [
  'front',
  'side',
  'three quarter',
  'expression',
  'full body',
  'other',
];

export const LOOK_ASPECT_RATIOS: string[] = [
  '16:9',
  '9:16',
  '2.39:1',
  '4:3',
  '4:5',
  '1:1',
];

function makeUid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export function isCharacterItem(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<CharacterItemData> {
  return Boolean(item && item.type === 'character');
}

export function isLocationItem(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<LocationItemData> {
  return Boolean(item && item.type === 'location');
}

export function isLookItem(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<LookItemData> {
  return Boolean(item && item.type === 'look');
}

export function isBibleItem(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<CharacterItemData | LocationItemData | LookItemData> {
  return Boolean(
    item &&
      (item.type === 'character' ||
        item.type === 'location' ||
        item.type === 'look')
  );
}

function normalizeImageLabel(raw: unknown): BibleImageLabel {
  if (
    raw === 'front' ||
    raw === 'side' ||
    raw === 'three quarter' ||
    raw === 'expression' ||
    raw === 'full body' ||
    raw === 'other'
  ) {
    return raw;
  }
  return 'other';
}

export function normalizeBibleImages(raw: unknown): BibleReferenceImage[] {
  if (!Array.isArray(raw)) return [];
  const out: BibleReferenceImage[] = [];
  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as Partial<BibleReferenceImage>;
    const fileId = typeof obj.fileId === 'string' ? obj.fileId.trim() : '';
    if (!fileId) return;
    out.push({
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim()
          : `bimg-${idx}-${makeUid('r')}`,
      fileId,
      label: normalizeImageLabel(obj.label),
      ...(typeof obj.note === 'string' && obj.note.trim()
        ? { note: obj.note.trim() }
        : {}),
      createdAt:
        typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
          ? obj.createdAt
          : Date.now(),
    });
  });
  return out;
}

export function normalizeCharacterData(
  raw: Partial<CharacterItemData> | undefined
): CharacterItemData {
  const relationships: CharacterRelationship[] = Array.isArray(
    raw?.relationships
  )
    ? raw.relationships
        .filter((r) => r && typeof r === 'object')
        .map((r, idx) => ({
          id:
            typeof r.id === 'string' && r.id.trim()
              ? r.id.trim()
              : `rel-${idx}-${makeUid('r')}`,
          characterId:
            typeof r.characterId === 'string' ? r.characterId.trim() : '',
          note: typeof r.note === 'string' ? r.note : '',
        }))
        .filter((r) => Boolean(r.characterId))
    : [];

  const wardrobeSets: CharacterWardrobeSet[] = Array.isArray(raw?.wardrobeSets)
    ? raw.wardrobeSets
        .filter((w) => w && typeof w === 'object')
        .map((w, idx) => ({
          id:
            typeof w.id === 'string' && w.id.trim()
              ? w.id.trim()
              : `ward-${idx}-${makeUid('w')}`,
          name: typeof w.name === 'string' ? w.name : `Wardrobe ${idx + 1}`,
          description: typeof w.description === 'string' ? w.description : '',
          images: normalizeBibleImages(w.images),
        }))
    : [];

  const vn = raw?.voiceNotes;

  const attributes: CharacterAttributeRow[] | undefined = Array.isArray(raw?.attributes)
    ? raw.attributes
        .filter((a) => a && typeof a === 'object' && typeof a.key === 'string' && a.key.trim().length > 0)
        .map((a) => ({
          key: String(a.key).trim(),
          label: typeof a.label === 'string' && a.label.trim() ? a.label.trim() : String(a.key).trim(),
          group: typeof a.group === 'string' && a.group.trim() ? a.group.trim() : 'Profile',
          value: typeof a.value === 'string' ? a.value : '',
        }))
    : undefined;

  return {
    role: typeof raw?.role === 'string' ? raw.role : '',
    description: typeof raw?.description === 'string' ? raw.description : '',
    identityBlock:
      typeof raw?.identityBlock === 'string' ? raw.identityBlock : '',
    goal: typeof raw?.goal === 'string' ? raw.goal : '',
    flaw: typeof raw?.flaw === 'string' ? raw.flaw : '',
    arc: typeof raw?.arc === 'string' ? raw.arc : '',
    relationships,
    voiceNotes: {
      tone: typeof vn?.tone === 'string' ? vn.tone : '',
      pace: typeof vn?.pace === 'string' ? vn.pace : '',
      accent: typeof vn?.accent === 'string' ? vn.accent : '',
      voiceModel: typeof vn?.voiceModel === 'string' ? vn.voiceModel : '',
    },
    wardrobeSets,
    images: normalizeBibleImages(raw?.images),
    ...(attributes && attributes.length > 0 ? { attributes } : {}),
  };
}

export function normalizeLocationData(
  raw: Partial<LocationItemData> | undefined
): LocationItemData {
  const variants: LocationTimeVariant[] = Array.isArray(raw?.variants)
    ? raw.variants
        .filter((v) => v && typeof v === 'object')
        .map((v, idx) => ({
          id:
            typeof v.id === 'string' && v.id.trim()
              ? v.id.trim()
              : `locv-${idx}-${makeUid('v')}`,
          timeOfDay:
            typeof v.timeOfDay === 'string' ? v.timeOfDay : 'Day',
          description: typeof v.description === 'string' ? v.description : '',
          images: normalizeBibleImages(v.images),
        }))
    : [];

  return {
    description: typeof raw?.description === 'string' ? raw.description : '',
    identityBlock:
      typeof raw?.identityBlock === 'string' ? raw.identityBlock : '',
    lightingNotes:
      typeof raw?.lightingNotes === 'string' ? raw.lightingNotes : '',
    variants,
    images: normalizeBibleImages(raw?.images),
  };
}

export function normalizeLookData(
  raw: Partial<LookItemData> | undefined
): LookItemData {
  const palette: string[] = Array.isArray(raw?.palette)
    ? Array.from(
        new Set(
          raw.palette
            .map((c) => normalizeHexColor(String(c)))
            .filter((c): c is string => Boolean(c))
        )
      )
    : [];

  const avoid: string[] = Array.isArray(raw?.avoid)
    ? raw.avoid.map((s) => String(s).trim()).filter(Boolean)
    : [];

  return {
    styleBlock: typeof raw?.styleBlock === 'string' ? raw.styleBlock : '',
    palette,
    avoid,
    defaultAspectRatio:
      typeof raw?.defaultAspectRatio === 'string' &&
      raw.defaultAspectRatio.trim()
        ? raw.defaultAspectRatio.trim()
        : '16:9',
    moodboardId:
      typeof raw?.moodboardId === 'string' ? raw.moodboardId.trim() : '',
  };
}

export function createBlankCharacterItem(
  title = 'Untitled character',
  now = Date.now()
): WorkspaceItem<CharacterItemData> {
  return {
    id: makeUid('char'),
    type: 'character',
    title: title.trim() || 'Untitled character',
    body: '',
    tags: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: normalizeCharacterData({}),
  };
}

export function createBlankLocationItem(
  title = 'Untitled location',
  now = Date.now()
): WorkspaceItem<LocationItemData> {
  return {
    id: makeUid('loc'),
    type: 'location',
    title: title.trim() || 'Untitled location',
    body: '',
    tags: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: normalizeLocationData({}),
  };
}

export function createBlankLookItem(
  title = 'Untitled look',
  now = Date.now()
): WorkspaceItem<LookItemData> {
  return {
    id: makeUid('look'),
    type: 'look',
    title: title.trim() || 'Untitled look',
    body: '',
    tags: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: normalizeLookData({ defaultAspectRatio: '16:9' }),
  };
}

export function createBibleReferenceImage(
  fileId: string,
  label: BibleImageLabel = 'front',
  note = ''
): BibleReferenceImage {
  return {
    id: makeUid('bimg'),
    fileId,
    label,
    ...(note.trim() ? { note: note.trim() } : {}),
    createdAt: Date.now(),
  };
}

export function getCharacterImageCount(data: CharacterItemData): number {
  const wardrobeImgs = data.wardrobeSets.reduce(
    (sum, w) => sum + w.images.length,
    0
  );
  return data.images.length + wardrobeImgs;
}

export function getLocationImageCount(data: LocationItemData): number {
  const variantImgs = data.variants.reduce(
    (sum, v) => sum + v.images.length,
    0
  );
  return data.images.length + variantImgs;
}

export function extractBibleItemFileIds(item: WorkspaceItem): string[] {
  const out: string[] = [];
  const collect = (imgs: BibleReferenceImage[] | undefined) => {
    if (!Array.isArray(imgs)) return;
    for (const img of imgs) {
      if (img.fileId?.startsWith('file://')) {
        out.push(img.fileId.slice('file://'.length));
      }
    }
  };
  if (item.type === 'character') {
    const c = normalizeCharacterData(item.data as Partial<CharacterItemData>);
    collect(c.images);
    for (const w of c.wardrobeSets) collect(w.images);
  } else if (item.type === 'location') {
    const l = normalizeLocationData(item.data as Partial<LocationItemData>);
    collect(l.images);
    for (const v of l.variants) collect(v.images);
  }
  return out;
}

export function getCharacterAppearsInShots(
  characterId: string,
  allItems: WorkspaceItem[]
): WorkspaceItem<ShotItemData>[] {
  return allItems
    .filter((item): item is WorkspaceItem<ShotItemData> => {
      if (item.archivedAt !== null || item.type !== 'shot') return false;
      const sd = normalizeShotData(item.data as Partial<ShotItemData>);
      return (
        sd.characterIds.includes(characterId) ||
        item.links.includes(characterId)
      );
    })
    .sort((a, b) => {
      const ad = normalizeShotData(a.data);
      const bd = normalizeShotData(b.data);
      return ad.number.localeCompare(bd.number) || a.createdAt - b.createdAt;
    });
}

export function getLocationAppearsInScenesAndShots(
  locationId: string,
  allItems: WorkspaceItem[]
): {
  scenes: WorkspaceItem<SceneItemData>[];
  shots: WorkspaceItem<ShotItemData>[];
} {
  const scenes = allItems
    .filter((item): item is WorkspaceItem<SceneItemData> => {
      if (item.archivedAt !== null || item.type !== 'scene') return false;
      const scd = normalizeSceneData(item.data as Partial<SceneItemData>);
      return scd.locationId === locationId || item.links.includes(locationId);
    })
    .sort(
      (a, b) =>
        normalizeSceneData(a.data).number - normalizeSceneData(b.data).number ||
        a.createdAt - b.createdAt
    );

  const shots = allItems
    .filter((item): item is WorkspaceItem<ShotItemData> => {
      if (item.archivedAt !== null || item.type !== 'shot') return false;
      const sd = normalizeShotData(item.data as Partial<ShotItemData>);
      return sd.locationId === locationId || item.links.includes(locationId);
    })
    .sort((a, b) => {
      const ad = normalizeShotData(a.data);
      const bd = normalizeShotData(b.data);
      return ad.number.localeCompare(bd.number) || a.createdAt - b.createdAt;
    });

  return { scenes, shots };
}

// --- Prompt Builder Engine ---

export type PromptBuilderMode = 'still' | 'motion';

export interface BuiltPromptSection {
  id: string;
  label: string;
  text: string;
}

export interface PromptBuilderBuildResult {
  sections: BuiltPromptSection[];
  assembledPrompt: string;
  warnings: string[];
  effectiveAspectRatio: string;
  stillThumbnailFileId: string;
  lookItem: WorkspaceItem<LookItemData> | null;
  linkedCharacters: WorkspaceItem<CharacterItemData>[];
  linkedLocation: WorkspaceItem<LocationItemData> | null;
  selectedVariant: LocationTimeVariant | null;
  variables: Record<string, string>;
}

export function getEffectivePromptSections(
  settings: AppearanceSettings,
  mode: PromptBuilderMode
): PromptBuilderSectionTemplate[] {
  const custom =
    mode === 'motion'
      ? settings.promptBuilderMotionSections
      : settings.promptBuilderStillSections;
  const defaults =
    mode === 'motion'
      ? DEFAULT_MOTION_PROMPT_SECTIONS
      : DEFAULT_STILL_PROMPT_SECTIONS;

  if (Array.isArray(custom) && custom.length > 0) {
    return custom.map((s, idx) => ({
      id: s.id?.trim() || `${mode}-sec-${idx + 1}`,
      label: s.label?.trim() || `Section ${idx + 1}`,
      template: typeof s.template === 'string' ? s.template : '',
    }));
  }
  return defaults.map((s) => ({ ...s }));
}

export function interpolatePromptTemplate(
  template: string,
  variables: Record<string, string>
): string {
  const replaced = template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key) => {
    const k = String(key).trim().toLowerCase();
    return variables[k] ?? '';
  });
  return replaced
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function assemblePromptFromSections(
  sections: BuiltPromptSection[]
): string {
  const blocks: string[] = [];
  for (const sec of sections) {
    const cleanText = sec.text.trim();
    if (!cleanText) continue;
    const cleanLabel = sec.label.trim();
    if (!cleanLabel) {
      blocks.push(cleanText);
    } else if (cleanText.includes('\n')) {
      blocks.push(`${cleanLabel}:\n${cleanText}`);
    } else {
      blocks.push(`${cleanLabel}: ${cleanText}`);
    }
  }
  return blocks.join('\n\n');
}

export function buildPromptSectionsForShot(options: {
  shot: WorkspaceItem<ShotItemData>;
  scene: WorkspaceItem<SceneItemData> | null;
  production: WorkspaceItem<ProductionItemData> | null;
  shotTakes: WorkspaceItem<TakeItemData>[];
  allItems: WorkspaceItem[];
  settings: AppearanceSettings;
  mode: PromptBuilderMode;
}): PromptBuilderBuildResult {
  const { shot, scene, production, shotTakes, allItems, settings, mode } =
    options;
  const sData = normalizeShotData(shot.data);
  const scData = scene ? normalizeSceneData(scene.data) : null;
  const pData = production ? normalizeProductionData(production.data) : null;

  const activeItems = allItems.filter((i) => i.archivedAt === null);
  const activeMap = new Map(activeItems.map((i) => [i.id, i]));

  // Linked characters (preserving order from shotData.characterIds + any extra linked via shot.links)
  const charIdSet = new Set<string>(sData.characterIds);
  for (const lid of shot.links) {
    const candidate = activeMap.get(lid);
    if (candidate && isCharacterItem(candidate)) {
      charIdSet.add(candidate.id);
    }
  }
  const linkedCharacters: WorkspaceItem<CharacterItemData>[] = [];
  for (const cid of charIdSet) {
    const found = activeMap.get(cid);
    if (found && isCharacterItem(found)) {
      linkedCharacters.push(found);
    }
  }

  // Linked location (shot.locationId -> scene.locationId -> location item in shot.links)
  let linkedLocation: WorkspaceItem<LocationItemData> | null = null;
  const candidateLocationId =
    sData.locationId ||
    scData?.locationId ||
    shot.links.find((lid) => {
      const it = activeMap.get(lid);
      return Boolean(it && isLocationItem(it));
    }) ||
    '';
  if (candidateLocationId) {
    const locCand = activeMap.get(candidateLocationId);
    if (locCand && isLocationItem(locCand)) {
      linkedLocation = locCand;
    }
  }

  const locData = linkedLocation
    ? normalizeLocationData(linkedLocation.data)
    : null;

  // Matching time-of-day variant
  let selectedVariant: LocationTimeVariant | null = null;
  if (locData && locData.variants.length > 0) {
    if (sData.locationVariantId) {
      selectedVariant =
        locData.variants.find((v) => v.id === sData.locationVariantId) ?? null;
    }
    if (!selectedVariant && scData?.timeOfDay.trim()) {
      const targetTime = scData.timeOfDay.trim().toLowerCase();
      selectedVariant =
        locData.variants.find(
          (v) => v.timeOfDay.trim().toLowerCase() === targetTime
        ) ?? null;
    }
  }

  // Linked Look from Production
  let lookItem: WorkspaceItem<LookItemData> | null = null;
  const candidateLookId =
    pData?.lookId ||
    production?.links.find((lid) => {
      const it = activeMap.get(lid);
      return Boolean(it && isLookItem(it));
    }) ||
    '';
  if (candidateLookId) {
    const lookCand = activeMap.get(candidateLookId);
    if (lookCand && isLookItem(lookCand)) {
      lookItem = lookCand;
    }
  }
  const lookData = lookItem ? normalizeLookData(lookItem.data) : null;

  // Selected still take thumbnail (for Motion mode reminder)
  const selectedTake = sData.selectedTakeId
    ? shotTakes.find((t) => t.id === sData.selectedTakeId) ?? null
    : null;
  const selectedStillTake =
    (selectedTake &&
    normalizeTakeData(selectedTake.data).stage === 'still' &&
    normalizeTakeData(selectedTake.data).thumbnailFileId
      ? selectedTake
      : null) ??
    shotTakes.find((t) => {
      const td = normalizeTakeData(t.data);
      return td.stage === 'still' && td.verdict === 'keep' && Boolean(td.thumbnailFileId);
    }) ??
    shotTakes.find((t) => Boolean(normalizeTakeData(t.data).thumbnailFileId)) ??
    null;

  const stillThumbnailFileId = selectedStillTake
    ? normalizeTakeData(selectedStillTake.data).thumbnailFileId
    : '';

  const latestTake = shotTakes[0] ? normalizeTakeData(shotTakes[0].data) : null;
  const effectiveAspectRatio =
    lookData?.defaultAspectRatio || latestTake?.aspectRatio || '16:9';

  // Quiet warnings
  const warnings: string[] = [];
  if (!sData.purpose.trim()) {
    warnings.push('Shot has no purpose');
  }
  for (const char of linkedCharacters) {
    const cd = normalizeCharacterData(char.data);
    if (getCharacterImageCount(cd) === 0) {
      warnings.push(`No reference images for ${char.title}`);
    }
    if (!cd.identityBlock.trim()) {
      warnings.push(`No identity block for ${char.title}`);
    }
  }
  if (linkedLocation && locData) {
    if (getLocationImageCount(locData) === 0) {
      warnings.push(`No reference images for ${linkedLocation.title}`);
    }
    if (!locData.identityBlock.trim()) {
      warnings.push(`No identity block for ${linkedLocation.title}`);
    }
  }

  // Build subject block (identity block + selected wardrobe per character, plus scene wearing fallback & linked props)
  const subjectLines: string[] = [];
  const wardrobePreserveLines: string[] = [];
  for (const char of linkedCharacters) {
    const cd = normalizeCharacterData(char.data);
    const chosenWardrobeId = sData.wardrobeByCharacter?.[char.id] || '';
    const chosenWardrobe = chosenWardrobeId
      ? cd.wardrobeSets.find((w) => w.id === chosenWardrobeId) ?? null
      : null;
    const sceneWearing = scData?.characterStates?.[char.id]?.wearing?.trim() ?? '';

    const parts: string[] = [];
    if (cd.identityBlock.trim()) {
      parts.push(cd.identityBlock.trim());
    } else if (cd.description.trim()) {
      parts.push(cd.description.trim());
    }
    if (chosenWardrobe) {
      const wText = chosenWardrobe.description.trim()
        ? `${chosenWardrobe.name} — ${chosenWardrobe.description.trim()}`
        : chosenWardrobe.name;
      parts.push(`Wardrobe: ${wText}`);
      wardrobePreserveLines.push(`${char.title} wardrobe (${wText})`);
    } else if (sceneWearing) {
      parts.push(`Wardrobe: ${sceneWearing}`);
      wardrobePreserveLines.push(`${char.title} wearing (${sceneWearing})`);
    }
    if (parts.length > 0) {
      subjectLines.push(`${char.title}: ${parts.join(' ')}`);
    } else {
      subjectLines.push(char.title);
    }
  }

  // Linked props from shot.propIds and shot.links
  const propPreserveLines: string[] = [];
  const propIdSet = new Set<string>(sData.propIds ?? []);
  for (const lid of shot.links) {
    const cand = activeMap.get(lid);
    if (cand && cand.type === 'prop') {
      propIdSet.add(cand.id);
    }
  }
  for (const pid of propIdSet) {
    const propItem = activeMap.get(pid);
    if (!propItem || propItem.type !== 'prop') continue;
    const pd = (propItem.data ?? {}) as Partial<PropItemData>;
    const identity = typeof pd.identityBlock === 'string' ? pd.identityBlock.trim() : '';
    const desc = typeof pd.description === 'string' ? pd.description.trim() : '';
    const propText = identity || desc;
    if (propText) {
      subjectLines.push(`Prop — ${propItem.title}: ${propText}`);
    } else {
      subjectLines.push(`Prop — ${propItem.title}`);
    }
    if (identity) {
      propPreserveLines.push(`Prop ${propItem.title}: ${identity}`);
    }
  }

  // Fallback non-character/non-prop items linked in characterIds
  for (const cid of sData.characterIds) {
    const item = activeMap.get(cid);
    if (item && !isCharacterItem(item) && item.type !== 'prop') {
      subjectLines.push(item.title);
    }
  }

  const timeOfDayText =
    selectedVariant?.timeOfDay.trim() || scData?.timeOfDay.trim() || '';

  const locationSummaryParts: string[] = [];
  if (linkedLocation) {
    if (locData?.identityBlock.trim()) {
      locationSummaryParts.push(
        `${linkedLocation.title}: ${locData.identityBlock.trim()}`
      );
    } else if (locData?.description.trim()) {
      locationSummaryParts.push(
        `${linkedLocation.title}: ${locData.description.trim()}`
      );
    } else {
      locationSummaryParts.push(linkedLocation.title);
    }
  } else if (candidateLocationId && activeMap.get(candidateLocationId)) {
    locationSummaryParts.push(activeMap.get(candidateLocationId)!.title);
  }
  if (selectedVariant) {
    const vTxt = selectedVariant.description.trim()
      ? `${selectedVariant.timeOfDay} — ${selectedVariant.description.trim()}`
      : selectedVariant.timeOfDay;
    if (vTxt.trim()) locationSummaryParts.push(`Variant: ${vTxt}`);
  }

  const lightingParts: string[] = [];
  if (locData?.lightingNotes.trim()) {
    lightingParts.push(locData.lightingNotes.trim());
  }
  if (selectedVariant) {
    const vText = [selectedVariant.timeOfDay.trim(), selectedVariant.description.trim()]
      .filter(Boolean)
      .join(': ');
    if (vText) lightingParts.push(vText);
  } else if (timeOfDayText) {
    lightingParts.push(`Time of day: ${timeOfDayText}`);
  }
  if (lookData && lookData.palette.length > 0) {
    lightingParts.push(`Palette: ${lookData.palette.join(', ')}`);
  }

  const moodboardItem =
    lookData?.moodboardId && activeMap.get(lookData.moodboardId)
      ? (activeMap.get(lookData.moodboardId) as WorkspaceItem<MoodboardItemData>)
      : null;

  const styleParts: string[] = [];
  if (lookData?.styleBlock.trim()) {
    styleParts.push(lookData.styleBlock.trim());
  }
  if (lookData && lookData.palette.length > 0 && !lightingParts.some((p) => p.startsWith('Palette:'))) {
    styleParts.push(`Palette: ${lookData.palette.join(', ')}`);
  }
  if (moodboardItem) {
    styleParts.push(`Moodboard reference: ${moodboardItem.title}`);
  }

  const continuityItems: string[] = [];
  if (mode === 'still') {
    for (const locText of locationSummaryParts) {
      continuityItems.push(locText);
    }
  } else {
    continuityItems.push(
      'Keep subject facial features, build, hair, and wardrobe identical to the starting still.'
    );
    if (locData?.identityBlock.trim()) {
      continuityItems.push(`Environment anchor: ${locData.identityBlock.trim()}`);
    }
  }
  for (const wp of wardrobePreserveLines) {
    continuityItems.push(wp);
  }
  for (const pp of propPreserveLines) {
    continuityItems.push(pp);
  }
  if (scData) {
    for (const c of scData.continuity) {
      if (c.note.trim()) {
        continuityItems.push(`${c.label}: ${c.note.trim()}`);
      }
    }
  }

  const continuityText =
    continuityItems.length > 0 ? `Preserve ${continuityItems.join('; ')}` : '';

  const avoidList = lookData ? lookData.avoid : [];
  const baselineExclusions = 'no extra subjects, no text, no logos';
  const constraintsList = [...avoidList];
  if (
    !constraintsList.some((x) =>
      x.toLowerCase().includes('no extra subjects')
    )
  ) {
    constraintsList.push(baselineExclusions);
  }

  const compositionText = [sData.shotSize.trim(), sData.cameraAngle.trim()]
    .filter(Boolean)
    .join(', ');
  const cameraText = [sData.cameraMovement.trim(), sData.lensFeel.trim()]
    .filter(Boolean)
    .join(', ');
  const durationText = sData.durationSec > 0 ? `${sData.durationSec}s` : '';
  const outputText = [
    effectiveAspectRatio ? `Aspect ratio ${effectiveAspectRatio}` : '',
    durationText ? `Duration ${durationText}` : '',
  ]
    .filter(Boolean)
    .join(', ');

  const lightingContNote =
    scData?.continuity.find((c) => c.label === 'Lighting')?.note.trim() ?? '';
  const environmentMotionText = [
    lightingContNote,
    selectedVariant?.description.trim() ?? '',
    timeOfDayText ? `${timeOfDayText} atmosphere` : '',
  ]
    .filter(Boolean)
    .join('; ');

  const timingBeats: string[] = [];
  if (durationText) timingBeats.push(`Total ${durationText}`);
  if (sData.action.trim()) timingBeats.push(`Action: ${sData.action.trim()}`);
  if (sData.dialogueLine.trim()) {
    timingBeats.push(`Dialogue: "${sData.dialogueLine.trim()}"`);
  }

  const variables: Record<string, string> = {
    purpose: sData.purpose.trim(),
    subjects: subjectLines.join('\n'),
    action: sData.action.trim(),
    shot_size: sData.shotSize.trim(),
    camera_angle: sData.cameraAngle.trim(),
    composition: compositionText,
    camera_movement: sData.cameraMovement.trim(),
    lens_feel: sData.lensFeel.trim(),
    camera: cameraText,
    lighting: lightingParts.join('. '),
    style: lookData?.styleBlock.trim() ?? '',
    palette: lookData?.palette.join(', ') ?? '',
    style_and_palette: styleParts.join('. '),
    continuity: continuityText,
    avoid: avoidList.join(', '),
    constraints: constraintsList.join(', '),
    aspect_ratio: effectiveAspectRatio,
    duration: durationText,
    output: outputText,
    environment_motion: environmentMotionText,
    timing_order: timingBeats.join('. '),
    dialogue: sData.dialogueLine.trim(),
    location_name: linkedLocation?.title.trim() ?? '',
    location_identity: locData?.identityBlock.trim() ?? '',
    time_of_day: timeOfDayText,
  };

  const templates = getEffectivePromptSections(settings, mode);
  const sections: BuiltPromptSection[] = templates.map((tpl) => ({
    id: tpl.id,
    label: tpl.label,
    text: interpolatePromptTemplate(tpl.template, variables),
  }));

  return {
    sections,
    assembledPrompt: assemblePromptFromSections(sections),
    warnings,
    effectiveAspectRatio,
    stillThumbnailFileId,
    lookItem,
    linkedCharacters,
    linkedLocation,
    selectedVariant,
    variables,
  };
}
