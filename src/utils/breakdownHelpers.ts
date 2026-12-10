import {
  DEFAULT_CHARACTER_PROFILE_ROWS,
  DEFAULT_CHARACTER_SCENE_ROWS,
} from '../data/presets.ts';
import type { BreakdownShotNumberStyle } from '../types/theme.ts';
import type {
  BreakdownAttributeDef,
  CharacterAttributeRow,
  CharacterItemData,
  DialogueSpeakerMark,
  ProductionBreakdownSchema,
  ProductionItemData,
  PropCategory,
  PropItemData,
  PropStatus,
  SceneItemData,
  ShotItemData,
  TakeItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  normalizeBibleImages,
  normalizeCharacterData,
} from './bibleHelpers.ts';
import {
  normalizeCharacterDisplayName,
  parseFountainDocument,
  stripInlineBoneyardNotes,
} from './fountainParser.ts';
import {
  computeRenumberedShots,
  getShotStatusLabel,
  normalizeSceneData,
  normalizeShotData,
  normalizeTakeData,
  pad2,
  parseTargetRuntimeSeconds,
} from './shotsHelpers.ts';
import { sanitizeDocId } from './firestoreSync.ts';

export const PROP_CATEGORIES: PropCategory[] = [
  'hero prop',
  'set dressing',
  'wardrobe',
  'vehicle',
  'other',
];

export const PROP_STATUSES: PropStatus[] = ['Needed', 'Designed', 'Approved'];

function makeUid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export function isPropItem(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<PropItemData> {
  return Boolean(item && item.type === 'prop');
}

export function normalizePropData(
  raw: Partial<PropItemData> | undefined
): PropItemData {
  const category: PropCategory = PROP_CATEGORIES.includes(
    raw?.category as PropCategory
  )
    ? (raw!.category as PropCategory)
    : 'hero prop';

  const status: PropStatus = PROP_STATUSES.includes(raw?.status as PropStatus)
    ? (raw!.status as PropStatus)
    : 'Needed';

  return {
    category,
    description: typeof raw?.description === 'string' ? raw.description : '',
    identityBlock: typeof raw?.identityBlock === 'string' ? raw.identityBlock : '',
    images: normalizeBibleImages(raw?.images),
    ownerCharacterId:
      typeof raw?.ownerCharacterId === 'string' ? raw.ownerCharacterId.trim() : '',
    status,
    notes: typeof raw?.notes === 'string' ? raw.notes : '',
  };
}

export function createBlankPropItem(
  title = 'Untitled prop',
  partial?: Partial<PropItemData>,
  now = Date.now()
): WorkspaceItem<PropItemData> {
  const data = normalizePropData(partial);
  return {
    id: makeUid('prop'),
    type: 'prop',
    title: title.trim() || 'Untitled prop',
    body: '',
    tags: [],
    links: data.ownerCharacterId ? [data.ownerCharacterId] : [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data,
  };
}

export function extractPropFileIds(item: WorkspaceItem): string[] {
  if (item.type !== 'prop') return [];
  const data = normalizePropData(item.data as Partial<PropItemData>);
  const out: string[] = [];
  for (const img of data.images) {
    if (img.fileId?.startsWith('file://')) {
      out.push(img.fileId.slice('file://'.length));
    }
  }
  return out;
}

export function getPropAppearsInShots(
  propId: string,
  allItems: WorkspaceItem[]
): WorkspaceItem<ShotItemData>[] {
  return allItems
    .filter((item): item is WorkspaceItem<ShotItemData> => {
      if (item.archivedAt !== null || item.type !== 'shot') return false;
      const sd = normalizeShotData(item.data as Partial<ShotItemData>);
      return (sd.propIds ?? []).includes(propId) || item.links.includes(propId);
    })
    .sort((a, b) => {
      const ad = normalizeShotData(a.data);
      const bd = normalizeShotData(b.data);
      return ad.number.localeCompare(bd.number) || a.createdAt - b.createdAt;
    });
}

export function getPropAppearsInScenes(
  propId: string,
  prodScenes: WorkspaceItem<SceneItemData>[],
  prodShots: WorkspaceItem<ShotItemData>[]
): WorkspaceItem<SceneItemData>[] {
  const sceneIds = new Set<string>();
  for (const shot of prodShots) {
    if (shot.archivedAt !== null) continue;
    const sd = normalizeShotData(shot.data);
    if (
      sd.sceneId &&
      ((sd.propIds ?? []).includes(propId) || shot.links.includes(propId))
    ) {
      sceneIds.add(sd.sceneId);
    }
  }
  return [...prodScenes]
    .filter((sc) => sc.archivedAt === null && sceneIds.has(sc.id))
    .sort(
      (a, b) =>
        normalizeSceneData(a.data).number - normalizeSceneData(b.data).number ||
        a.createdAt - b.createdAt
    );
}

// --- Shot Formatting & Row Operations ---

const SHOT_SIZE_ABBREV: Record<string, string> = {
  'extreme wide': 'EWS',
  wide: 'WS',
  full: 'FS',
  medium: 'MS',
  'medium close-up': 'MCU',
  'close-up': 'CU',
  'extreme close-up': 'ECU',
};

export function abbreviateShotSize(rawSize: string): string {
  const trimmed = rawSize.trim();
  if (!trimmed) return '';
  return SHOT_SIZE_ABBREV[trimmed.toLowerCase()] ?? trimmed;
}

export function formatShotTypeSummary(data: ShotItemData): string {
  const size = abbreviateShotSize(data.shotSize);
  const angle = data.cameraAngle.trim();
  const movement = data.cameraMovement.trim();
  return [size, angle, movement].filter(Boolean).join(', ');
}

export function getEffectiveShotCharacterIds(
  shot: WorkspaceItem<ShotItemData>,
  validCharacterIds?: Set<string>
): string[] {
  const sd = normalizeShotData(shot.data);
  const out = new Set<string>();
  for (const cid of sd.characterIds) {
    if (!validCharacterIds || validCharacterIds.has(cid)) out.add(cid);
  }
  for (const lid of shot.links) {
    if (validCharacterIds ? validCharacterIds.has(lid) : false) {
      out.add(lid);
    }
  }
  if (
    sd.dialogueSpeakerId &&
    (!validCharacterIds || validCharacterIds.has(sd.dialogueSpeakerId))
  ) {
    out.add(sd.dialogueSpeakerId);
  }
  return Array.from(out);
}

export function getEffectiveShotPropIds(
  shot: WorkspaceItem<ShotItemData>,
  validPropIds?: Set<string>
): string[] {
  const sd = normalizeShotData(shot.data);
  const out = new Set<string>();
  for (const pid of sd.propIds ?? []) {
    if (!validPropIds || validPropIds.has(pid)) out.add(pid);
  }
  for (const lid of shot.links) {
    if (validPropIds ? validPropIds.has(lid) : false) {
      out.add(lid);
    }
  }
  return Array.from(out);
}

export function formatShotDialogueDisplay(
  shotData: ShotItemData,
  characterMap: Map<string, WorkspaceItem<CharacterItemData>>
): string {
  const line = shotData.dialogueLine.trim();
  const speaker = shotData.dialogueSpeakerId
    ? characterMap.get(shotData.dialogueSpeakerId)
    : undefined;
  if (!speaker) return line;
  const mark = shotData.dialogueSpeakerMark ? ` (${shotData.dialogueSpeakerMark})` : '';
  const speakerUpper = speaker.title.trim().toUpperCase();
  if (!line) return `${speakerUpper}${mark}:`;
  return `${speakerUpper}${mark}: ${line}`;
}

export function parseInlineDialoguePrefix(
  rawText: string,
  characters: WorkspaceItem<CharacterItemData>[]
): {
  dialogueSpeakerId?: string;
  dialogueSpeakerMark?: DialogueSpeakerMark;
  dialogueLine: string;
} {
  const trimmed = rawText.trim();
  const match = trimmed.match(/^([A-Za-z0-9 _'-]+?)(?:\s*\((V\.O\.|O\.S\.)\))?\s*:\s*([\s\S]*)$/i);
  if (!match) {
    return { dialogueLine: trimmed };
  }
  const speakerCandidate = match[1].trim().toLowerCase();
  const markRaw = (match[2] ?? '').toUpperCase();
  const mark: DialogueSpeakerMark =
    markRaw === 'V.O.' ? 'V.O.' : markRaw === 'O.S.' ? 'O.S.' : '';
  const matchedChar = characters.find(
    (c) => c.title.trim().toLowerCase() === speakerCandidate
  );
  if (!matchedChar) {
    return { dialogueLine: trimmed };
  }
  return {
    dialogueSpeakerId: matchedChar.id,
    dialogueSpeakerMark: mark,
    dialogueLine: match[3].trim(),
  };
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function splitShotAtTime(options: {
  shot: WorkspaceItem<ShotItemData>;
  splitSec: number;
  scenes: WorkspaceItem<SceneItemData>[];
  prodShots: WorkspaceItem<ShotItemData>[];
  numberingStyle?: BreakdownShotNumberStyle;
}): {
  updatedShots: WorkspaceItem<ShotItemData>[];
  newShot: WorkspaceItem<ShotItemData>;
} {
  const {
    shot,
    splitSec,
    scenes,
    prodShots,
    numberingStyle = 'S01.1',
  } = options;
  const now = Date.now();
  const orig = normalizeShotData(shot.data);
  const safeSplit = Math.max(0.5, Number(splitSec) || 1);
  let firstDur: number;
  let secondDur: number;
  if (orig.durationSec > safeSplit) {
    firstDur = Number(safeSplit.toFixed(1));
    secondDur = Number(Math.max(0.5, orig.durationSec - firstDur).toFixed(1));
  } else if (orig.durationSec > 1) {
    firstDur = Number((orig.durationSec / 2).toFixed(1));
    secondDur = Number((orig.durationSec - firstDur).toFixed(1));
  } else {
    firstDur = Number(safeSplit.toFixed(1));
    secondDur = Number(safeSplit.toFixed(1));
  }

  const updatedFirst: WorkspaceItem<ShotItemData> = {
    ...shot,
    updatedAt: now,
    data: {
      ...orig,
      durationSec: firstDur,
    },
  };

  const newShotId = makeUid('shot');
  const newShot: WorkspaceItem<ShotItemData> = {
    id: newShotId,
    type: 'shot',
    title: orig.purpose ? `${orig.purpose} (part 2)` : 'Untitled shot',
    body: '',
    tags: [...shot.tags],
    links: [...shot.links],
    createdAt: now + 1,
    updatedAt: now,
    archivedAt: null,
    data: normalizeShotData({
      ...orig,
      order: orig.order + 0.5,
      purpose: orig.purpose ? `${orig.purpose} (part 2)` : '',
      durationSec: secondDur,
      status: 'planned',
      selectedTakeId: '',
    }),
  };

  const mergedPool = prodShots
    .map((s) => (s.id === shot.id ? updatedFirst : s))
    .concat(newShot);
  const renumbered = computeRenumberedShots(scenes, mergedPool, numberingStyle);
  const renumberedMap = new Map(renumbered.map((s) => [s.id, s]));

  const resolvedFirst = renumberedMap.get(updatedFirst.id) ?? updatedFirst;
  const resolvedSecond = renumberedMap.get(newShot.id) ?? newShot;

  const updatedMap = new Map<string, WorkspaceItem<ShotItemData>>();
  for (const r of renumbered) updatedMap.set(r.id, r);
  updatedMap.set(resolvedFirst.id, resolvedFirst);
  updatedMap.set(resolvedSecond.id, resolvedSecond);

  return {
    updatedShots: Array.from(updatedMap.values()),
    newShot: resolvedSecond,
  };
}

export function mergeWithNextShot(options: {
  shot: WorkspaceItem<ShotItemData>;
  nextShot: WorkspaceItem<ShotItemData>;
  scenes: WorkspaceItem<SceneItemData>[];
  prodShots: WorkspaceItem<ShotItemData>[];
  numberingStyle?: BreakdownShotNumberStyle;
}): {
  updatedShots: WorkspaceItem<ShotItemData>[];
  archivedShot: WorkspaceItem<ShotItemData>;
} {
  const {
    shot,
    nextShot,
    scenes,
    prodShots,
    numberingStyle = 'S01.1',
  } = options;
  const now = Date.now();
  const a = normalizeShotData(shot.data);
  const b = normalizeShotData(nextShot.data);

  const joinParts = (p1: string, p2: string, sep = ' ') =>
    [p1.trim(), p2.trim()].filter(Boolean).join(sep);

  const mergedCharacters = Array.from(new Set([...a.characterIds, ...b.characterIds]));
  const mergedProps = Array.from(
    new Set([...(a.propIds ?? []), ...(b.propIds ?? [])])
  );
  const mergedLinks = Array.from(new Set([...shot.links, ...nextShot.links])).filter(
    (id) => id !== shot.id && id !== nextShot.id
  );

  const mergedPurpose = a.purpose.trim() || b.purpose.trim();
  const mergedFirst: WorkspaceItem<ShotItemData> = {
    ...shot,
    title: mergedPurpose || shot.title,
    tags: Array.from(new Set([...shot.tags, ...nextShot.tags])).slice(0, 8),
    links: mergedLinks,
    updatedAt: now,
    data: normalizeShotData({
      ...a,
      purpose: mergedPurpose,
      action: joinParts(a.action, b.action, ' '),
      dialogueLine: joinParts(a.dialogueLine, b.dialogueLine, ' '),
      dialogueSpeakerId: a.dialogueSpeakerId || b.dialogueSpeakerId || '',
      dialogueSpeakerMark: a.dialogueSpeakerMark || b.dialogueSpeakerMark || '',
      notes: joinParts(a.notes, b.notes, '\n'),
      durationSec: Number(
        Math.max(0, (a.durationSec || 0) + (b.durationSec || 0)).toFixed(1)
      ),
      characterIds: mergedCharacters,
      propIds: mergedProps,
      wardrobeByCharacter: {
        ...(b.wardrobeByCharacter ?? {}),
        ...(a.wardrobeByCharacter ?? {}),
      },
    }),
  };

  const archivedShot: WorkspaceItem<ShotItemData> = {
    ...nextShot,
    updatedAt: now,
    archivedAt: now,
  };

  const remainingPool = prodShots
    .filter((s) => s.id !== nextShot.id)
    .map((s) => (s.id === shot.id ? mergedFirst : s));
  const renumbered = computeRenumberedShots(scenes, remainingPool, numberingStyle);
  const renumberedMap = new Map(renumbered.map((s) => [s.id, s]));
  const updatedMap = new Map<string, WorkspaceItem<ShotItemData>>();
  for (const r of renumbered) updatedMap.set(r.id, r);
  updatedMap.set(mergedFirst.id, renumberedMap.get(mergedFirst.id) ?? mergedFirst);

  return {
    updatedShots: Array.from(updatedMap.values()),
    archivedShot,
  };
}

// --- Mention Parser (@ character, & prop) ---

export interface ActiveMentionMatch {
  kind: 'character' | 'prop';
  trigger: string;
  startIndex: number;
  endIndex: number;
  query: string;
}

export function findActiveMentionTrigger(
  text: string,
  cursorPos: number,
  charTrigger = '@',
  propTrigger = '&'
): ActiveMentionMatch | null {
  const safeCursor = Math.max(0, Math.min(cursorPos, text.length));
  const cTrig = charTrigger.trim() || '@';
  const pTrig = propTrigger.trim() || '&';

  // Scan backward from cursor up to 48 chars stopping at whitespace/newline
  const lookbackStart = Math.max(0, safeCursor - 48);
  const slice = text.slice(lookbackStart, safeCursor);

  const checkTrigger = (
    trigger: string,
    kind: 'character' | 'prop'
  ): ActiveMentionMatch | null => {
    const idx = slice.lastIndexOf(trigger);
    if (idx === -1) return null;
    const absIdx = lookbackStart + idx;
    const prevChar = absIdx > 0 ? text[absIdx - 1] : '';
    if (absIdx > 0 && !/[\s("'`[]/.test(prevChar)) {
      return null;
    }
    const afterTrigger = text.slice(absIdx + trigger.length, safeCursor);
    if (/[\r\n]/.test(afterTrigger)) return null;
    // Allow at most 2 words while typing name query
    const words = afterTrigger.split(/\s+/).filter(Boolean);
    if (words.length > 3) return null;
    return {
      kind,
      trigger,
      startIndex: absIdx,
      endIndex: safeCursor,
      query: afterTrigger.trimStart(),
    };
  };

  const cMatch = checkTrigger(cTrig, 'character');
  const pMatch = checkTrigger(pTrig, 'prop');
  if (cMatch && pMatch) {
    return cMatch.startIndex >= pMatch.startIndex ? cMatch : pMatch;
  }
  return cMatch ?? pMatch;
}

export function insertMentionIntoTextAndLinks(options: {
  text: string;
  match: ActiveMentionMatch;
  targetId: string;
  targetTitle: string;
  characterIds: string[];
  propIds: string[];
  links: string[];
}): {
  nextText: string;
  nextCursor: number;
  nextCharacterIds: string[];
  nextPropIds: string[];
  nextLinks: string[];
} {
  const { text, match, targetId, targetTitle, characterIds, propIds, links } = options;
  const before = text.slice(0, match.startIndex);
  const after = text.slice(match.endIndex);
  const insertStr = `${targetTitle}${after.startsWith(' ') ? '' : ' '}`;
  const nextText = `${before}${insertStr}${after}`;
  const nextCursor = before.length + insertStr.length;

  const nextCharacterIds =
    match.kind === 'character'
      ? Array.from(new Set([...characterIds, targetId]))
      : [...characterIds];
  const nextPropIds =
    match.kind === 'prop'
      ? Array.from(new Set([...propIds, targetId]))
      : [...propIds];
  const nextLinks = Array.from(new Set([...links, targetId]));

  return {
    nextText,
    nextCursor,
    nextCharacterIds,
    nextPropIds,
    nextLinks,
  };
}

// --- Screenplay-to-Shots Generator ---

export interface GeneratedShotDraft {
  purpose: string;
  action: string;
  dialogueLine: string;
  dialogueSpeakerId: string;
  dialogueSpeakerMark: DialogueSpeakerMark;
  durationSec: number;
  characterIds: string[];
}

export interface GeneratedSceneDraft {
  sceneNumber: number;
  heading: string;
  title: string;
  timeOfDay: string;
  locationName: string;
  shots: GeneratedShotDraft[];
}

function parseSceneHeadingParts(rawHeading: string): {
  title: string;
  locationName: string;
  timeOfDay: string;
} {
  const cleaned = rawHeading.trim().replace(/^\./, '');
  const withoutPrefix = cleaned.replace(
    /^(INT\.?\/EXT\.?|INT\.?|EXT\.?|I\/E\.?|EST\.?)\s*/i,
    ''
  );
  const dashIdx = withoutPrefix.lastIndexOf(' - ');
  if (dashIdx !== -1) {
    const loc = withoutPrefix.slice(0, dashIdx).trim();
    const tod = withoutPrefix.slice(dashIdx + 3).trim();
    return {
      title: loc || cleaned,
      locationName: loc,
      timeOfDay: tod,
    };
  }
  return {
    title: withoutPrefix.trim() || cleaned,
    locationName: withoutPrefix.trim(),
    timeOfDay: '',
  };
}

function matchBibleCharacterIdsInText(
  text: string,
  characters: WorkspaceItem<CharacterItemData>[]
): string[] {
  const matched: string[] = [];
  for (const c of characters) {
    const cleanName = c.title.trim();
    if (!cleanName) continue;
    const escaped = cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`, 'i');
    if (re.test(text)) {
      matched.push(c.id);
    }
  }
  return matched;
}

export function parseScreenplayToShotDrafts(
  scriptBody: string,
  characters: WorkspaceItem<CharacterItemData>[],
  existingMaxSceneNumber = 0
): GeneratedSceneDraft[] {
  const parsed = parseFountainDocument(scriptBody, { parseTitlePage: false });
  const scenesOut: GeneratedSceneDraft[] = [];

  const createFallbackScene = (idx: number): GeneratedSceneDraft => ({
    sceneNumber: existingMaxSceneNumber + idx + 1,
    heading: `SCENE ${existingMaxSceneNumber + idx + 1}`,
    title: `Scene ${existingMaxSceneNumber + idx + 1}`,
    timeOfDay: '',
    locationName: '',
    shots: [],
  });

  let currentScene: GeneratedSceneDraft | null = null;
  let actionBuffer: string[] = [];

  const flushActionBuffer = () => {
    if (actionBuffer.length === 0) return;
    if (!currentScene) {
      currentScene = createFallbackScene(scenesOut.length);
      scenesOut.push(currentScene);
    }
    const text = actionBuffer.join(' ').trim();
    actionBuffer = [];
    if (!text) return;
    const words = countWords(text);
    const estSec = Math.max(2, Math.min(12, Math.round((words / 12) * 3) || 3));
    const firstSentence = text.split(/(?<=[.!?])\s+/)[0]?.trim() || text;
    const purpose =
      firstSentence.length > 84
        ? `${firstSentence.slice(0, 81).trim()}...`
        : firstSentence;

    currentScene.shots.push({
      purpose,
      action: text,
      dialogueLine: '',
      dialogueSpeakerId: '',
      dialogueSpeakerMark: '',
      durationSec: estSec,
      characterIds: matchBibleCharacterIdsInText(text, characters),
    });
  };

  const lines = parsed.lines;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.type === 'note' || line.type === 'section' || line.type === 'synopsis' || line.type === 'page_break') {
      continue;
    }
    if (line.type === 'blank') {
      flushActionBuffer();
      continue;
    }
    if (line.type === 'scene_heading') {
      flushActionBuffer();
      const parts = parseSceneHeadingParts(stripInlineBoneyardNotes(line.text));
      currentScene = {
        sceneNumber: existingMaxSceneNumber + scenesOut.length + 1,
        heading: stripInlineBoneyardNotes(line.text),
        title: parts.title,
        timeOfDay: parts.timeOfDay,
        locationName: parts.locationName,
        shots: [],
      };
      scenesOut.push(currentScene);
      continue;
    }
    if (line.type === 'action') {
      const clean = stripInlineBoneyardNotes(line.text);
      if (clean) actionBuffer.push(clean);
      continue;
    }
    if (line.type === 'character') {
      flushActionBuffer();
      if (!currentScene) {
        currentScene = createFallbackScene(scenesOut.length);
        scenesOut.push(currentScene);
      }
      const rawCue = stripInlineBoneyardNotes(line.text);
      const baseSpeaker = normalizeCharacterDisplayName(rawCue);
      let mark: DialogueSpeakerMark = '';
      if (/\(V\.O\.\)/i.test(rawCue)) mark = 'V.O.';
      else if (/\(O\.S\.\)/i.test(rawCue)) mark = 'O.S.';

      const parentheticals: string[] = [];
      const dialogueParts: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const sub = lines[j];
        if (sub.type === 'parenthetical') {
          const p = stripInlineBoneyardNotes(sub.text);
          if (p) parentheticals.push(p);
          j += 1;
        } else if (sub.type === 'dialogue') {
          const d = stripInlineBoneyardNotes(sub.text);
          if (d) dialogueParts.push(d);
          j += 1;
        } else if (sub.type === 'note') {
          j += 1;
        } else {
          break;
        }
      }
      i = j - 1;

      const dialogueLine = dialogueParts.join(' ').trim();
      const matchedChar = characters.find(
        (c) => c.title.trim().toUpperCase() === baseSpeaker
      );
      const words = countWords(dialogueLine);
      const estSec = Math.max(2, Number((words / 2.5 + 0.5).toFixed(1)));
      const actionNote = parentheticals.length > 0 ? parentheticals.join(' ') : '';
      const speakerLabel = matchedChar ? matchedChar.title : baseSpeaker;
      const purpose = dialogueLine
        ? `${speakerLabel}: ${dialogueLine.slice(0, 64)}${dialogueLine.length > 64 ? '...' : ''}`
        : `${speakerLabel} reaction`;

      currentScene.shots.push({
        purpose,
        action: actionNote,
        dialogueLine,
        dialogueSpeakerId: matchedChar?.id ?? '',
        dialogueSpeakerMark: mark,
        durationSec: estSec,
        characterIds: matchedChar ? [matchedChar.id] : [],
      });
    }
  }
  flushActionBuffer();

  return scenesOut.filter((sc) => sc.shots.length > 0 || sc.title.trim().length > 0);
}

// --- Character Matrix & Bidirectional Profile Sync ---

export function getBreakdownSchemaSettingKey(productionId: string): string {
  return `breakdown_prod_${sanitizeDocId(productionId)}`;
}

export function getProductionBreakdownSchema(
  customSettings: Record<string, unknown>,
  productionId: string
): ProductionBreakdownSchema {
  const key = getBreakdownSchemaSettingKey(productionId);
  const raw = customSettings[key] as Partial<ProductionBreakdownSchema> | undefined;

  const sanitizeRows = (
    input: unknown,
    scope: 'scene' | 'profile',
    defaults: { key: string; label: string; group: string }[]
  ): BreakdownAttributeDef[] => {
    if (!Array.isArray(input) || input.length === 0) {
      return defaults.map((d) => ({ ...d, scope }));
    }
    const clean: BreakdownAttributeDef[] = [];
    const seen = new Set<string>();
    for (const row of input) {
      if (!row || typeof row !== 'object') continue;
      const r = row as Partial<BreakdownAttributeDef>;
      const k = typeof r.key === 'string' ? r.key.trim() : '';
      const label = typeof r.label === 'string' ? r.label.trim() : '';
      if (!k || !label || seen.has(k)) continue;
      seen.add(k);
      clean.push({
        key: k,
        label,
        group:
          typeof r.group === 'string' && r.group.trim()
            ? r.group.trim()
            : scope === 'scene'
            ? 'In this scene'
            : 'Profile',
        scope,
      });
    }
    return clean.length > 0
      ? clean
      : defaults.map((d) => ({ ...d, scope }));
  };

  return {
    productionId,
    sceneRows: sanitizeRows(raw?.sceneRows, 'scene', DEFAULT_CHARACTER_SCENE_ROWS),
    profileRows: sanitizeRows(
      raw?.profileRows,
      'profile',
      DEFAULT_CHARACTER_PROFILE_ROWS
    ),
    updatedAt: typeof raw?.updatedAt === 'number' ? raw.updatedAt : 0,
  };
}

export function getCharacterAttributeValue(
  char: WorkspaceItem<CharacterItemData>,
  def: Pick<BreakdownAttributeDef, 'key'>
): string {
  const cd = normalizeCharacterData(char.data);
  if (def.key === 'goal') {
    return cd.goal || cd.attributes?.find((a) => a.key === 'goal')?.value || '';
  }
  if (def.key === 'flaw') {
    return cd.flaw || cd.attributes?.find((a) => a.key === 'flaw')?.value || '';
  }
  if (def.key === 'voice') {
    const attr = cd.attributes?.find((a) => a.key === 'voice')?.value;
    if (attr !== undefined && attr !== '') return attr;
    return [
      cd.voiceNotes.tone,
      cd.voiceNotes.pace,
      cd.voiceNotes.accent,
      cd.voiceNotes.voiceModel,
    ]
      .filter(Boolean)
      .join(', ');
  }
  if (def.key === 'look') {
    const attr = cd.attributes?.find((a) => a.key === 'look')?.value;
    if (attr !== undefined && attr !== '') return attr;
    return cd.identityBlock || cd.description || '';
  }
  return cd.attributes?.find((a) => a.key === def.key)?.value ?? '';
}

export function setCharacterAttributeData(
  char: WorkspaceItem<CharacterItemData>,
  def: Pick<BreakdownAttributeDef, 'key' | 'label' | 'group'>,
  value: string
): CharacterItemData {
  const cd = normalizeCharacterData(char.data);
  const existingAttrs: CharacterAttributeRow[] = [...(cd.attributes ?? [])];
  const idx = existingAttrs.findIndex((a) => a.key === def.key);
  const nextRow: CharacterAttributeRow = {
    key: def.key,
    label: def.label,
    group: def.group,
    value,
  };
  if (idx >= 0) {
    existingAttrs[idx] = nextRow;
  } else {
    existingAttrs.push(nextRow);
  }

  const nextData: CharacterItemData = {
    ...cd,
    attributes: existingAttrs,
  };

  if (def.key === 'goal') {
    nextData.goal = value;
  } else if (def.key === 'flaw') {
    nextData.flaw = value;
  } else if (def.key === 'voice') {
    nextData.voiceNotes = {
      ...cd.voiceNotes,
      tone: value,
    };
  } else if (def.key === 'look' && !cd.identityBlock.trim()) {
    nextData.identityBlock = value;
  }

  return normalizeCharacterData(nextData);
}

export function getSceneCharacterIds(
  sceneId: string,
  prodShots: WorkspaceItem<ShotItemData>[],
  validCharacterIds?: Set<string>
): Set<string> {
  const out = new Set<string>();
  for (const shot of prodShots) {
    if (shot.archivedAt !== null) continue;
    const sd = normalizeShotData(shot.data);
    if (sd.sceneId !== sceneId) continue;
    for (const cid of getEffectiveShotCharacterIds(shot, validCharacterIds)) {
      out.add(cid);
    }
  }
  return out;
}

export function getOrderedProductionScenes(
  scenes: WorkspaceItem<SceneItemData>[],
  productionId: string
): WorkspaceItem<SceneItemData>[] {
  return scenes
    .filter(
      (sc) =>
        sc.archivedAt === null &&
        normalizeSceneData(sc.data).productionId === productionId
    )
    .sort(
      (a, b) =>
        normalizeSceneData(a.data).number - normalizeSceneData(b.data).number ||
        a.createdAt - b.createdAt
    );
}

export function getPreviousSceneForProduction(
  orderedScenes: WorkspaceItem<SceneItemData>[],
  sceneId: string
): WorkspaceItem<SceneItemData> | null {
  const idx = orderedScenes.findIndex((s) => s.id === sceneId);
  if (idx <= 0) return null;
  return orderedScenes[idx - 1] ?? null;
}

export function hasSceneValueChangedFromPrevious(
  prevScene: WorkspaceItem<SceneItemData> | null,
  currentScene: WorkspaceItem<SceneItemData> | null,
  charId: string,
  attrKey: string
): boolean {
  if (!prevScene || !currentScene) return false;
  const prevVal = (
    normalizeSceneData(prevScene.data).characterStates?.[charId]?.[attrKey] ?? ''
  ).trim();
  const currVal = (
    normalizeSceneData(currentScene.data).characterStates?.[charId]?.[attrKey] ?? ''
  ).trim();
  if (!currVal && !prevVal) return false;
  return prevVal !== currVal && Boolean(prevVal || currVal);
}

export function copyPreviousSceneCharacterState(
  prevScene: WorkspaceItem<SceneItemData>,
  targetScene: WorkspaceItem<SceneItemData>,
  charId: string,
  sceneRowKeys: string[]
): SceneItemData {
  const prevData = normalizeSceneData(prevScene.data);
  const targetData = normalizeSceneData(targetScene.data);
  const prevMap = prevData.characterStates?.[charId] ?? {};
  const nextCharMap: Record<string, string> = {
    ...(targetData.characterStates?.[charId] ?? {}),
  };
  for (const key of sceneRowKeys) {
    if (typeof prevMap[key] === 'string') {
      nextCharMap[key] = prevMap[key];
    }
  }
  return normalizeSceneData({
    ...targetData,
    characterStates: {
      ...(targetData.characterStates ?? {}),
      [charId]: nextCharMap,
    },
  });
}

// --- Table Checks (All 7 Rules) ---

export type BreakdownCheckRule =
  | 'speaker_not_in_shot'
  | 'prop_missing_visuals'
  | 'unlinked_mention_in_action'
  | 'dialogue_too_fast'
  | 'clip_over_limit'
  | 'scene_over_target'
  | 'missing_purpose';

export interface BreakdownCheckIssue {
  id: string;
  rule: BreakdownCheckRule;
  message: string;
  tab: 'shots' | 'props' | 'scenes';
  targetId: string;
  sceneId?: string;
}

export function runBreakdownTableChecks(options: {
  production: WorkspaceItem<ProductionItemData> | null;
  scenes: WorkspaceItem<SceneItemData>[];
  shots: WorkspaceItem<ShotItemData>[];
  characters: WorkspaceItem<CharacterItemData>[];
  props: WorkspaceItem<PropItemData>[];
  clipLimitSec?: number;
  wordsPerSec?: number;
}): BreakdownCheckIssue[] {
  const {
    production,
    scenes,
    shots,
    characters,
    props,
    clipLimitSec = 10,
    wordsPerSec = 2.5,
  } = options;
  const issues: BreakdownCheckIssue[] = [];
  const charMap = new Map(characters.map((c) => [c.id, c]));
  const propMap = new Map(props.map((p) => [p.id, p]));
  const sceneMap = new Map(scenes.map((s) => [s.id, s]));
  const validCharIds = new Set(characters.map((c) => c.id));
  const validPropIds = new Set(props.map((p) => p.id));

  const safeWordsPerSec = wordsPerSec > 0 ? wordsPerSec : 2.5;
  const safeClipLimit = clipLimitSec > 0 ? clipLimitSec : 10;

  // Track checked prop IDs used in shots so we report once per prop used
  const propsUsedInShots = new Map<string, string[]>();
  const sceneRuntimeTotals = new Map<string, number>();

  for (const shot of shots) {
    if (shot.archivedAt !== null) continue;
    const sd = normalizeShotData(shot.data);
    const shotLabel = sd.number || shot.title || 'Shot';
    const linkedCharIds = new Set(sd.characterIds);
    for (const lid of shot.links) {
      if (validCharIds.has(lid)) linkedCharIds.add(lid);
    }
    const linkedPropIds = new Set(getEffectiveShotPropIds(shot, validPropIds));

    if (sd.sceneId) {
      sceneRuntimeTotals.set(
        sd.sceneId,
        (sceneRuntimeTotals.get(sd.sceneId) ?? 0) + Math.max(0, sd.durationSec || 0)
      );
    }

    // 1. Shot has a speaker in dialogue who is not in the shot's characters
    if (sd.dialogueLine.trim() || sd.dialogueSpeakerId) {
      if (sd.dialogueSpeakerId && !linkedCharIds.has(sd.dialogueSpeakerId)) {
        const spName = charMap.get(sd.dialogueSpeakerId)?.title || 'speaker';
        issues.push({
          id: `chk-spk-${shot.id}`,
          rule: 'speaker_not_in_shot',
          message: `${shotLabel}: Dialogue speaker "${spName}" is not listed in Characters.`,
          tab: 'shots',
          targetId: shot.id,
          sceneId: sd.sceneId,
        });
      } else if (!sd.dialogueSpeakerId && sd.dialogueLine.trim()) {
        const parsed = parseInlineDialoguePrefix(sd.dialogueLine, characters);
        if (
          parsed.dialogueSpeakerId &&
          !linkedCharIds.has(parsed.dialogueSpeakerId)
        ) {
          const spName = charMap.get(parsed.dialogueSpeakerId)?.title || 'speaker';
          issues.push({
            id: `chk-spk-${shot.id}`,
            rule: 'speaker_not_in_shot',
            message: `${shotLabel}: Dialogue speaker "${spName}" is not listed in Characters.`,
            tab: 'shots',
            targetId: shot.id,
            sceneId: sd.sceneId,
          });
        }
      }
    }

    // Collect props used in shots for rule 2
    for (const pid of linkedPropIds) {
      const list = propsUsedInShots.get(pid) ?? [];
      list.push(shotLabel);
      propsUsedInShots.set(pid, list);
    }

    // 3. Action mentions a character or prop name not linked to that shot
    if (sd.action.trim()) {
      for (const ch of characters) {
        const name = ch.title.trim();
        if (!name || linkedCharIds.has(ch.id)) continue;
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${escaped}\\b`, 'i').test(sd.action)) {
          issues.push({
            id: `chk-act-char-${shot.id}-${ch.id}`,
            rule: 'unlinked_mention_in_action',
            message: `${shotLabel}: Action mentions "${name}", which is not linked on this shot.`,
            tab: 'shots',
            targetId: shot.id,
            sceneId: sd.sceneId,
          });
        }
      }
      for (const pr of props) {
        const name = pr.title.trim();
        if (!name || linkedPropIds.has(pr.id)) continue;
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${escaped}\\b`, 'i').test(sd.action)) {
          issues.push({
            id: `chk-act-prop-${shot.id}-${pr.id}`,
            rule: 'unlinked_mention_in_action',
            message: `${shotLabel}: Action mentions prop "${name}", which is not linked on this shot.`,
            tab: 'shots',
            targetId: shot.id,
            sceneId: sd.sceneId,
          });
        }
      }
    }

    // 4. Dialogue word count exceeds time / words-per-second
    if (sd.dialogueLine.trim() && sd.durationSec > 0) {
      const words = countWords(sd.dialogueLine);
      const minNeededSec = words / safeWordsPerSec;
      if (sd.durationSec < minNeededSec) {
        issues.push({
          id: `chk-dlg-${shot.id}`,
          rule: 'dialogue_too_fast',
          message: `${shotLabel}: ${words} dialogue words need about ${minNeededSec.toFixed(1)}s at ${safeWordsPerSec} words/s (shot is ${sd.durationSec}s).`,
          tab: 'shots',
          targetId: shot.id,
          sceneId: sd.sceneId,
        });
      }
    }

    // 5. Shot longer than clip limit
    if (sd.durationSec > safeClipLimit) {
      issues.push({
        id: `chk-limit-${shot.id}`,
        rule: 'clip_over_limit',
        message: `${shotLabel}: Duration ${sd.durationSec}s is longer than the ${safeClipLimit}s clip limit.`,
        tab: 'shots',
        targetId: shot.id,
        sceneId: sd.sceneId,
      });
    }

    // 7. Shot has no purpose
    if (!sd.purpose.trim()) {
      issues.push({
        id: `chk-purpose-${shot.id}`,
        rule: 'missing_purpose',
        message: `${shotLabel}: Purpose is empty.`,
        tab: 'shots',
        targetId: shot.id,
        sceneId: sd.sceneId,
      });
    }
  }

  // 2. Prop used in a shot has no reference images and no identity note
  for (const [pid, shotLabels] of propsUsedInShots.entries()) {
    const propItem = propMap.get(pid);
    if (!propItem) continue;
    const pd = normalizePropData(propItem.data);
    if (pd.images.length === 0 && !pd.identityBlock.trim()) {
      issues.push({
        id: `chk-prop-${pid}`,
        rule: 'prop_missing_visuals',
        message: `Prop "${propItem.title}" (used in ${shotLabels.join(', ')}) has no reference images and no identity note.`,
        tab: 'props',
        targetId: pid,
      });
    }
  }

  // 6. Scene total time longer than its target
  const prodTargetSec = production
    ? parseTargetRuntimeSeconds(production.data.targetRuntime)
    : null;
  for (const sc of scenes) {
    if (sc.archivedAt !== null) continue;
    const scData = normalizeSceneData(sc.data);
    const totalSec = sceneRuntimeTotals.get(sc.id) ?? 0;
    const scTarget =
      scData.targetDurationSec && scData.targetDurationSec > 0
        ? scData.targetDurationSec
        : prodTargetSec && prodTargetSec > 0 && scenes.length === 1
        ? prodTargetSec
        : null;
    if (scTarget !== null && totalSec > scTarget) {
      issues.push({
        id: `chk-scene-target-${sc.id}`,
        rule: 'scene_over_target',
        message: `S${pad2(scData.number)} ${sc.title}: ${totalSec}s exceeds target (${scTarget}s).`,
        tab: 'scenes',
        targetId: sc.id,
        sceneId: sc.id,
      });
    } else if (prodTargetSec && prodTargetSec > 0 && scenes.length > 1 && totalSec > prodTargetSec) {
      issues.push({
        id: `chk-scene-prod-${sc.id}`,
        rule: 'scene_over_target',
        message: `S${pad2(scData.number)} ${sc.title}: ${totalSec}s exceeds production target (${prodTargetSec}s).`,
        tab: 'scenes',
        targetId: sc.id,
        sceneId: sc.id,
      });
    }
  }

  void sceneMap;
  return issues;
}

// --- TSV Clipboard Parser ---

export function parseTsvClipboard(rawText: string): string[][] {
  if (!rawText) return [];
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"' && normalized[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
      continue;
    }
    if (ch === '\t') {
      row.push(cell);
      cell = '';
      continue;
    }
    if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      continue;
    }
    cell += ch;
  }
  row.push(cell);
  rows.push(row);

  // Drop trailing single empty line if clipboard ended with newline
  if (
    rows.length > 1 &&
    rows[rows.length - 1].length === 1 &&
    rows[rows.length - 1][0] === ''
  ) {
    rows.pop();
  }
  return rows;
}

// --- Visible-Column CSV & Markdown Export ---

export interface ShotTableExportColumn {
  key: string;
  label: string;
}

export const ALL_SHOT_TABLE_COLUMNS: ShotTableExportColumn[] = [
  { key: 'number', label: 'Shot number' },
  { key: 'durationSec', label: 'Time' },
  { key: 'purpose', label: 'Purpose' },
  { key: 'action', label: 'Action' },
  { key: 'dialogue', label: 'Dialogue' },
  { key: 'shotType', label: 'Shot type' },
  { key: 'cameraMovement', label: 'Camera movement' },
  { key: 'lensFeel', label: 'Lens feel' },
  { key: 'characterIds', label: 'Characters' },
  { key: 'propIds', label: 'Props' },
  { key: 'status', label: 'Status' },
  { key: 'takesCount', label: 'Takes' },
  { key: 'creditsSpent', label: 'Credits spent' },
  { key: 'thumbnail', label: 'Thumbnail' },
  { key: 'notes', label: 'Notes' },
];

export function resolveShotExportValue(options: {
  columnKey: string;
  shot: WorkspaceItem<ShotItemData>;
  takesForShot: WorkspaceItem<TakeItemData>[];
  characterMap: Map<string, WorkspaceItem<CharacterItemData>>;
  propMap: Map<string, WorkspaceItem<PropItemData>>;
}): string {
  const { columnKey, shot, takesForShot, characterMap, propMap } = options;
  const sd = normalizeShotData(shot.data);
  if (columnKey === 'number') return sd.number;
  if (columnKey === 'durationSec') {
    return sd.durationSec > 0 ? `${sd.durationSec}s` : '';
  }
  if (columnKey === 'purpose') return sd.purpose || shot.title;
  if (columnKey === 'action') return sd.action;
  if (columnKey === 'dialogue') return formatShotDialogueDisplay(sd, characterMap);
  if (columnKey === 'shotType') return formatShotTypeSummary(sd);
  if (columnKey === 'cameraMovement') return sd.cameraMovement;
  if (columnKey === 'lensFeel') return sd.lensFeel;
  if (columnKey === 'characterIds') {
    const validCharIds = new Set(characterMap.keys());
    return getEffectiveShotCharacterIds(shot, validCharIds)
      .map((cid) => characterMap.get(cid)?.title ?? '')
      .filter(Boolean)
      .join(', ');
  }
  if (columnKey === 'propIds') {
    const validPropIds = new Set(propMap.keys());
    return getEffectiveShotPropIds(shot, validPropIds)
      .map((pid) => propMap.get(pid)?.title ?? '')
      .filter(Boolean)
      .join(', ');
  }
  if (columnKey === 'status') return getShotStatusLabel(sd.status);
  if (columnKey === 'takesCount') return String(takesForShot.length);
  if (columnKey === 'creditsSpent') {
    const total = takesForShot.reduce(
      (sum, t) => sum + (normalizeTakeData(t.data).creditsSpent || 0),
      0
    );
    return String(total);
  }
  if (columnKey === 'thumbnail') {
    const selected = sd.selectedTakeId
      ? takesForShot.find((t) => t.id === sd.selectedTakeId)
      : takesForShot.find((t) => Boolean(normalizeTakeData(t.data).thumbnailFileId));
    return selected && normalizeTakeData(selected.data).thumbnailFileId
      ? 'Attached'
      : '';
  }
  if (columnKey === 'notes') return sd.notes;
  return '';
}

function escapeCsvCell(raw: string): string {
  const value = String(raw ?? '');
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function escapeMdCell(raw: string): string {
  return String(raw ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

export function exportBreakdownShotsCsv(options: {
  visibleColumnKeys: string[];
  scenes: WorkspaceItem<SceneItemData>[];
  shots: WorkspaceItem<ShotItemData>[];
  takes: WorkspaceItem<TakeItemData>[];
  characters: WorkspaceItem<CharacterItemData>[];
  props: WorkspaceItem<PropItemData>[];
}): string {
  const { visibleColumnKeys, scenes, shots, takes, characters, props } = options;
  const colDefs = visibleColumnKeys
    .map((k) => ALL_SHOT_TABLE_COLUMNS.find((c) => c.key === k))
    .filter((c): c is ShotTableExportColumn => Boolean(c));
  const effectiveCols =
    colDefs.length > 0 ? colDefs : [ALL_SHOT_TABLE_COLUMNS[0], ALL_SHOT_TABLE_COLUMNS[3]];

  const orderedScenes = [...scenes].sort(
    (a, b) =>
      normalizeSceneData(a.data).number - normalizeSceneData(b.data).number ||
      a.createdAt - b.createdAt
  );
  const sceneIdxMap = new Map(orderedScenes.map((sc, i) => [sc.id, i]));
  const sceneMap = new Map(scenes.map((sc) => [sc.id, sc]));
  const charMap = new Map(characters.map((c) => [c.id, c]));
  const propMap = new Map(props.map((p) => [p.id, p]));
  const takesByShot = new Map<string, WorkspaceItem<TakeItemData>[]>();
  for (const t of takes) {
    const td = normalizeTakeData(t.data);
    const list = takesByShot.get(td.shotId) ?? [];
    list.push(t);
    takesByShot.set(td.shotId, list);
  }

  const sortedShots = [...shots]
    .filter((s) => s.archivedAt === null)
    .sort((a, b) => {
      const ad = normalizeShotData(a.data);
      const bd = normalizeShotData(b.data);
      const ai = sceneIdxMap.get(ad.sceneId) ?? Number.MAX_SAFE_INTEGER;
      const bi = sceneIdxMap.get(bd.sceneId) ?? Number.MAX_SAFE_INTEGER;
      if (ai !== bi) return ai - bi;
      return ad.order - bd.order || a.createdAt - b.createdAt;
    });

  const headers = ['Scene', ...effectiveCols.map((c) => c.label)];
  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const shot of sortedShots) {
    const sd = normalizeShotData(shot.data);
    const sc = sd.sceneId ? sceneMap.get(sd.sceneId) : undefined;
    const scLabel = sc
      ? `S${pad2(normalizeSceneData(sc.data).number)} ${sc.title}`
      : 'Unassigned';
    const cells = [
      scLabel,
      ...effectiveCols.map((col) =>
        resolveShotExportValue({
          columnKey: col.key,
          shot,
          takesForShot: takesByShot.get(shot.id) ?? [],
          characterMap: charMap,
          propMap,
        })
      ),
    ];
    lines.push(cells.map(escapeCsvCell).join(','));
  }

  return lines.join('\r\n');
}

export function exportBreakdownShotsMarkdown(options: {
  productionTitle: string;
  visibleColumnKeys: string[];
  scenes: WorkspaceItem<SceneItemData>[];
  shots: WorkspaceItem<ShotItemData>[];
  takes: WorkspaceItem<TakeItemData>[];
  characters: WorkspaceItem<CharacterItemData>[];
  props: WorkspaceItem<PropItemData>[];
}): string {
  const {
    productionTitle,
    visibleColumnKeys,
    scenes,
    shots,
    takes,
    characters,
    props,
  } = options;
  const colDefs = visibleColumnKeys
    .map((k) => ALL_SHOT_TABLE_COLUMNS.find((c) => c.key === k))
    .filter((c): c is ShotTableExportColumn => Boolean(c));
  const effectiveCols =
    colDefs.length > 0 ? colDefs : [ALL_SHOT_TABLE_COLUMNS[0], ALL_SHOT_TABLE_COLUMNS[3]];

  const orderedScenes = [...scenes].sort(
    (a, b) =>
      normalizeSceneData(a.data).number - normalizeSceneData(b.data).number ||
      a.createdAt - b.createdAt
  );
  const sceneIdxMap = new Map(orderedScenes.map((sc, i) => [sc.id, i]));
  const sceneMap = new Map(scenes.map((sc) => [sc.id, sc]));
  const charMap = new Map(characters.map((c) => [c.id, c]));
  const propMap = new Map(props.map((p) => [p.id, p]));
  const takesByShot = new Map<string, WorkspaceItem<TakeItemData>[]>();
  for (const t of takes) {
    const td = normalizeTakeData(t.data);
    const list = takesByShot.get(td.shotId) ?? [];
    list.push(t);
    takesByShot.set(td.shotId, list);
  }

  const sortedShots = [...shots]
    .filter((s) => s.archivedAt === null)
    .sort((a, b) => {
      const ad = normalizeShotData(a.data);
      const bd = normalizeShotData(b.data);
      const ai = sceneIdxMap.get(ad.sceneId) ?? Number.MAX_SAFE_INTEGER;
      const bi = sceneIdxMap.get(bd.sceneId) ?? Number.MAX_SAFE_INTEGER;
      if (ai !== bi) return ai - bi;
      return ad.order - bd.order || a.createdAt - b.createdAt;
    });

  const headers = ['Scene', ...effectiveCols.map((c) => c.label)];
  const lines = [
    `# ${productionTitle || 'Production'} — Shot breakdown`,
    '',
    `| ${headers.map(escapeMdCell).join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
  ];

  for (const shot of sortedShots) {
    const sd = normalizeShotData(shot.data);
    const sc = sd.sceneId ? sceneMap.get(sd.sceneId) : undefined;
    const scLabel = sc
      ? `S${pad2(normalizeSceneData(sc.data).number)} ${sc.title}`
      : 'Unassigned';
    const cells = [
      scLabel,
      ...effectiveCols.map((col) =>
        resolveShotExportValue({
          columnKey: col.key,
          shot,
          takesForShot: takesByShot.get(shot.id) ?? [],
          characterMap: charMap,
          propMap,
        })
      ),
    ];
    lines.push(`| ${cells.map(escapeMdCell).join(' | ')} |`);
  }

  return lines.join('\n');
}
