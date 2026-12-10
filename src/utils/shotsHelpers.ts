import {
  DEFAULT_FILM_CAMERA_ANGLES,
  DEFAULT_FILM_CAMERA_MOVEMENTS,
  DEFAULT_FILM_SHOT_SIZES,
} from '../data/presets.ts';
import type { Column, Task } from '../types/kanban.ts';
import type {
  AppearanceSettings,
  BreakdownShotNumberStyle,
  FilmGrammarEntry,
} from '../types/theme.ts';
import type {
  ContinuityCategory,
  DialogueSpeakerMark,
  ProductionItemData,
  SceneContinuityItem,
  SceneItemData,
  ShotItemData,
  ShotStatus,
  TakeItemData,
  TakeReviewNote,
  TakeStage,
  TakeVerdict,
  WorkspaceItem,
} from '../types/workspace.ts';
import { getTodayIso } from './taskHelpers.ts';

export const CONTINUITY_LABELS: ContinuityCategory[] = [
  'Wardrobe',
  'Props',
  'Time of day',
  'Lighting',
  'Positions in frame',
];

export const SHOT_STATUS_OPTIONS: { value: ShotStatus; label: string }[] = [
  { value: 'planned', label: 'Planned' },
  { value: 'still_approved', label: 'Still approved' },
  { value: 'generated', label: 'Generated' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
];

export const TAKE_FAILURE_SUGGESTIONS: string[] = [
  'face drift',
  'hands',
  'product label',
  'motion',
  'continuity',
  'lighting',
  'other',
];

export function getShotStatusLabel(status: ShotStatus): string {
  return (
    SHOT_STATUS_OPTIONS.find((opt) => opt.value === status)?.label ?? 'Planned'
  );
}

function makeUid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export function pad2(num: number): string {
  const safe = Math.max(0, Math.floor(num));
  return safe < 10 ? `0${safe}` : String(safe);
}

export function isSceneItem(
  item: WorkspaceItem
): item is WorkspaceItem<SceneItemData> {
  return item.type === 'scene';
}

export function isShotItem(
  item: WorkspaceItem
): item is WorkspaceItem<ShotItemData> {
  return item.type === 'shot';
}

export function isTakeItem(
  item: WorkspaceItem
): item is WorkspaceItem<TakeItemData> {
  return item.type === 'take';
}

export function resolveFilmGrammarEntries(
  custom: FilmGrammarEntry[] | undefined,
  fallback: FilmGrammarEntry[]
): FilmGrammarEntry[] {
  if (Array.isArray(custom) && custom.length > 0) {
    return custom;
  }
  return fallback;
}

export function getFilmGrammarOptions(settings: AppearanceSettings): {
  sizes: string[];
  angles: string[];
  movements: string[];
} {
  const dedupe = (entries: FilmGrammarEntry[]) =>
    Array.from(
      new Set(entries.map((e) => e.term.trim()).filter(Boolean))
    );

  return {
    sizes: dedupe(
      resolveFilmGrammarEntries(settings.filmShotSizes, DEFAULT_FILM_SHOT_SIZES)
    ),
    angles: dedupe(
      resolveFilmGrammarEntries(
        settings.filmCameraAngles,
        DEFAULT_FILM_CAMERA_ANGLES
      )
    ),
    movements: dedupe(
      resolveFilmGrammarEntries(
        settings.filmCameraMovements,
        DEFAULT_FILM_CAMERA_MOVEMENTS
      )
    ),
  };
}

export function normalizeSceneData(
  raw: Partial<SceneItemData> | undefined
): SceneItemData {
  const existingMap = new Map<string, SceneContinuityItem>();
  if (Array.isArray(raw?.continuity)) {
    for (const entry of raw.continuity) {
      if (entry && typeof entry.label === 'string') {
        existingMap.set(entry.label, {
          label: entry.label as ContinuityCategory,
          checked: Boolean(entry.checked),
          note: typeof entry.note === 'string' ? entry.note : '',
        });
      }
    }
  }
  const continuity: SceneContinuityItem[] = CONTINUITY_LABELS.map((label) => {
    const found = existingMap.get(label);
    return (
      found ?? {
        label,
        checked: false,
        note: '',
      }
    );
  });

  const characterStates: Record<string, Record<string, string>> = {};
  if (
    raw?.characterStates &&
    typeof raw.characterStates === 'object' &&
    !Array.isArray(raw.characterStates)
  ) {
    for (const [charId, attrMap] of Object.entries(raw.characterStates)) {
      const cleanCharId = charId.trim();
      if (!cleanCharId || !attrMap || typeof attrMap !== 'object' || Array.isArray(attrMap)) {
        continue;
      }
      const normalizedAttrs: Record<string, string> = {};
      for (const [attrKey, val] of Object.entries(attrMap)) {
        const cleanKey = attrKey.trim();
        if (cleanKey && typeof val === 'string') {
          normalizedAttrs[cleanKey] = val;
        }
      }
      if (Object.keys(normalizedAttrs).length > 0) {
        characterStates[cleanCharId] = normalizedAttrs;
      }
    }
  }

  return {
    productionId:
      typeof raw?.productionId === 'string' ? raw.productionId : '',
    number:
      typeof raw?.number === 'number' && Number.isFinite(raw.number)
        ? Math.max(1, Math.round(raw.number))
        : 1,
    locationId: typeof raw?.locationId === 'string' ? raw.locationId : '',
    timeOfDay: typeof raw?.timeOfDay === 'string' ? raw.timeOfDay : '',
    summary: typeof raw?.summary === 'string' ? raw.summary : '',
    continuity,
    ...(Object.keys(characterStates).length > 0 ? { characterStates } : {}),
    ...(typeof raw?.targetDurationSec === 'number' &&
    Number.isFinite(raw.targetDurationSec) &&
    raw.targetDurationSec > 0
      ? { targetDurationSec: raw.targetDurationSec }
      : {}),
  };
}

export function normalizeShotData(
  raw: Partial<ShotItemData> | undefined
): ShotItemData {
  const status: ShotStatus =
    raw?.status === 'still_approved' ||
    raw?.status === 'generated' ||
    raw?.status === 'approved' ||
    raw?.status === 'rejected'
      ? raw.status
      : 'planned';

  const dialogueSpeakerMark: DialogueSpeakerMark =
    raw?.dialogueSpeakerMark === 'V.O.' || raw?.dialogueSpeakerMark === 'O.S.'
      ? raw.dialogueSpeakerMark
      : '';

  const propIds = Array.isArray(raw?.propIds)
    ? Array.from(new Set(raw.propIds.map(String).filter(Boolean)))
    : [];

  return {
    productionId:
      typeof raw?.productionId === 'string' ? raw.productionId : '',
    sceneId: typeof raw?.sceneId === 'string' ? raw.sceneId : '',
    order:
      typeof raw?.order === 'number' && Number.isFinite(raw.order)
        ? raw.order
        : 0,
    number: typeof raw?.number === 'string' ? raw.number : 'S01 SH01',
    purpose: typeof raw?.purpose === 'string' ? raw.purpose : '',
    shotSize: typeof raw?.shotSize === 'string' ? raw.shotSize : '',
    cameraAngle: typeof raw?.cameraAngle === 'string' ? raw.cameraAngle : '',
    cameraMovement:
      typeof raw?.cameraMovement === 'string' ? raw.cameraMovement : '',
    lensFeel: typeof raw?.lensFeel === 'string' ? raw.lensFeel : '',
    action: typeof raw?.action === 'string' ? raw.action : '',
    dialogueLine: typeof raw?.dialogueLine === 'string' ? raw.dialogueLine : '',
    ...(typeof raw?.dialogueSpeakerId === 'string' && raw.dialogueSpeakerId.trim()
      ? { dialogueSpeakerId: raw.dialogueSpeakerId.trim() }
      : {}),
    ...(dialogueSpeakerMark ? { dialogueSpeakerMark } : {}),
    durationSec:
      typeof raw?.durationSec === 'number' &&
      Number.isFinite(raw.durationSec) &&
      raw.durationSec >= 0
        ? raw.durationSec
        : 0,
    characterIds: Array.isArray(raw?.characterIds)
      ? Array.from(new Set(raw.characterIds.map(String).filter(Boolean)))
      : [],
    ...(propIds.length > 0 ? { propIds } : {}),
    wardrobeByCharacter:
      raw?.wardrobeByCharacter &&
      typeof raw.wardrobeByCharacter === 'object' &&
      !Array.isArray(raw.wardrobeByCharacter)
        ? Object.fromEntries(
            Object.entries(raw.wardrobeByCharacter)
              .filter(
                ([k, v]) =>
                  typeof k === 'string' &&
                  k.trim().length > 0 &&
                  typeof v === 'string' &&
                  v.trim().length > 0
              )
              .map(([k, v]) => [k, String(v).trim()])
          )
        : {},
    locationId: typeof raw?.locationId === 'string' ? raw.locationId : '',
    locationVariantId:
      typeof raw?.locationVariantId === 'string'
        ? raw.locationVariantId.trim()
        : '',
    status,
    selectedTakeId:
      typeof raw?.selectedTakeId === 'string' ? raw.selectedTakeId : '',
    notes: typeof raw?.notes === 'string' ? raw.notes : '',
  };
}

export function normalizeTakeData(
  raw: Partial<TakeItemData> | undefined
): TakeItemData {
  const stage: TakeStage = raw?.stage === 'motion' ? 'motion' : 'still';
  const verdict: TakeVerdict =
    raw?.verdict === 'keep' || raw?.verdict === 'reject' ? raw.verdict : '';

  const reviewNotes: TakeReviewNote[] = Array.isArray(raw?.reviewNotes)
    ? raw.reviewNotes
        .filter((n) => n && typeof n === 'object')
        .map((n, idx) => ({
          id:
            typeof n.id === 'string' && n.id.trim()
              ? n.id
              : `trn-${idx}-${makeUid('rn')}`,
          timecode: typeof n.timecode === 'string' ? n.timecode : '',
          text: typeof n.text === 'string' ? n.text : '',
          ...(typeof n.cardId === 'string' && n.cardId.trim()
            ? { cardId: n.cardId }
            : {}),
        }))
    : [];

  return {
    productionId:
      typeof raw?.productionId === 'string' ? raw.productionId : '',
    shotId: typeof raw?.shotId === 'string' ? raw.shotId : '',
    takeNumber:
      typeof raw?.takeNumber === 'number' && Number.isFinite(raw.takeNumber)
        ? Math.max(1, Math.round(raw.takeNumber))
        : 1,
    stage,
    tool: typeof raw?.tool === 'string' ? raw.tool : '',
    promptUsed: typeof raw?.promptUsed === 'string' ? raw.promptUsed : '',
    whatIChanged: typeof raw?.whatIChanged === 'string' ? raw.whatIChanged : '',
    aspectRatio: typeof raw?.aspectRatio === 'string' ? raw.aspectRatio : '',
    durationSec:
      typeof raw?.durationSec === 'number' &&
      Number.isFinite(raw.durationSec) &&
      raw.durationSec >= 0
        ? raw.durationSec
        : 0,
    creditsSpent:
      typeof raw?.creditsSpent === 'number' &&
      Number.isFinite(raw.creditsSpent) &&
      raw.creditsSpent >= 0
        ? raw.creditsSpent
        : 0,
    thumbnailFileId:
      typeof raw?.thumbnailFileId === 'string' ? raw.thumbnailFileId : '',
    verdict,
    usedInFinalCut:
      typeof raw?.usedInFinalCut === 'boolean'
        ? raw.usedInFinalCut
        : verdict === 'keep',
    failureReason:
      typeof raw?.failureReason === 'string' ? raw.failureReason : '',
    recipeNotes:
      typeof raw?.recipeNotes === 'string' ? raw.recipeNotes : '',
    reviewNotes,
  };
}

export function createBlankSceneItem(
  productionId: string,
  title: string,
  number: number
): WorkspaceItem<SceneItemData> {
  const now = Date.now();
  return {
    id: makeUid('scene'),
    type: 'scene',
    title: title.trim() || `Scene ${number}`,
    body: '',
    tags: [],
    links: productionId ? [productionId] : [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: normalizeSceneData({
      productionId,
      number,
    }),
  };
}

export function createBlankShotItem(options: {
  productionId: string;
  sceneId: string;
  purpose: string;
  order: number;
  number?: string;
}): WorkspaceItem<ShotItemData> {
  const now = Date.now();
  const cleanPurpose = options.purpose.trim();
  return {
    id: makeUid('shot'),
    type: 'shot',
    title: cleanPurpose || 'Untitled shot',
    body: '',
    tags: [],
    links: options.productionId ? [options.productionId] : [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: normalizeShotData({
      productionId: options.productionId,
      sceneId: options.sceneId,
      order: options.order,
      number: options.number ?? 'S01 SH01',
      purpose: cleanPurpose,
    }),
  };
}

export function createTakeFromPrevious(
  shot: WorkspaceItem<ShotItemData>,
  existingTakesForShot: WorkspaceItem<TakeItemData>[]
): WorkspaceItem<TakeItemData> {
  const now = Date.now();
  const sortedNewest = [...existingTakesForShot].sort(
    (a, b) =>
      normalizeTakeData(b.data).takeNumber - normalizeTakeData(a.data).takeNumber ||
      b.createdAt - a.createdAt
  );
  const previous = sortedNewest[0];
  const prevData = previous ? normalizeTakeData(previous.data) : null;
  const maxTakeNum = sortedNewest.reduce(
    (max, t) => Math.max(max, normalizeTakeData(t.data).takeNumber),
    0
  );
  const nextNumber = maxTakeNum + 1;
  const shotData = normalizeShotData(shot.data);

  return {
    id: makeUid('take'),
    type: 'take',
    title: `${shotData.number || 'Shot'} · Take ${nextNumber}`,
    body: '',
    tags: [],
    links: [shot.id],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: normalizeTakeData({
      productionId: shotData.productionId,
      shotId: shot.id,
      takeNumber: nextNumber,
      stage: prevData?.stage ?? 'still',
      tool: prevData?.tool ?? '',
      promptUsed: prevData?.promptUsed ?? '',
      whatIChanged: '',
      aspectRatio: prevData?.aspectRatio ?? '16:9',
      durationSec: prevData?.durationSec ?? shotData.durationSec,
      creditsSpent: 0,
      thumbnailFileId: '',
      verdict: '',
      usedInFinalCut: false,
      failureReason: '',
      recipeNotes: '',
      reviewNotes: [],
    }),
  };
}

export function formatShotGrammarLine(data: ShotItemData): string {
  const parts = [
    data.shotSize.trim(),
    data.cameraAngle.trim(),
    data.cameraMovement.trim(),
  ].filter(Boolean);
  if (parts.length === 0) return '';
  const joined = parts.join(', ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

export function formatRuntimeSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs < 10 ? `0${secs}` : secs}`;
}

export function parseTargetRuntimeSeconds(raw: string): number | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  // HH:MM:SS or MM:SS
  const colonMatch = trimmed.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (colonMatch) {
    if (colonMatch[3] !== undefined) {
      return (
        Number(colonMatch[1]) * 3600 +
        Number(colonMatch[2]) * 60 +
        Number(colonMatch[3])
      );
    }
    return Number(colonMatch[1]) * 60 + Number(colonMatch[2]);
  }

  // "1m 30s" or "3 min" or "45s"
  let total = 0;
  let matchedUnit = false;
  const minMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/);
  if (minMatch) {
    total += Math.round(Number(minMatch[1]) * 60);
    matchedUnit = true;
  }
  const secMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b/);
  if (secMatch) {
    total += Math.round(Number(secMatch[1]));
    matchedUnit = true;
  }
  if (matchedUnit) return total;

  // Plain integer seconds
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }
  return null;
}

export function formatShotBoardRuntimeLabel(
  totalSec: number,
  targetRuntime: string
): string {
  const currentStr = formatRuntimeSeconds(totalSec);
  const parsedTarget = parseTargetRuntimeSeconds(targetRuntime);
  if (parsedTarget !== null && parsedTarget > 0) {
    return `${currentStr} of ${formatRuntimeSeconds(parsedTarget)}`;
  }
  if (targetRuntime.trim()) {
    return `${currentStr} of ${targetRuntime.trim()}`;
  }
  return currentStr;
}

function indexToShotLetters(oneBasedIndex: number): string {
  let n = Math.max(1, Math.floor(oneBasedIndex));
  let result = '';
  while (n > 0) {
    n -= 1;
    result = String.fromCharCode(65 + (n % 26)) + result;
    n = Math.floor(n / 26);
  }
  return result;
}

export function formatShotCode(
  sceneNumber: number,
  shotInSceneIndex: number,
  globalShotIndex: number,
  style: BreakdownShotNumberStyle = 'S01.1'
): string {
  const scNum = Math.max(0, Math.floor(sceneNumber));
  const inScene = Math.max(1, Math.floor(shotInSceneIndex));
  const globalIdx = Math.max(1, Math.floor(globalShotIndex));
  if (style === 'S01.1') {
    return `S${pad2(scNum)}.${inScene}`;
  }
  if (style === '1A') {
    return `${scNum}${indexToShotLetters(inScene)}`;
  }
  if (style === 'plain') {
    return String(globalIdx);
  }
  return `S${pad2(scNum)} SH${pad2(globalIdx)}`;
}

export function computeRenumberedShots(
  scenes: WorkspaceItem<SceneItemData>[],
  shots: WorkspaceItem<ShotItemData>[],
  numberingStyle: BreakdownShotNumberStyle = 'legacy'
): WorkspaceItem<ShotItemData>[] {
  const orderedScenes = [...scenes].sort(
    (a, b) =>
      normalizeSceneData(a.data).number - normalizeSceneData(b.data).number ||
      a.createdAt - b.createdAt
  );
  const validSceneIds = new Set(orderedScenes.map((s) => s.id));

  const bucketed = new Map<string, WorkspaceItem<ShotItemData>[]>();
  for (const sc of orderedScenes) {
    bucketed.set(sc.id, []);
  }
  const ungrouped: WorkspaceItem<ShotItemData>[] = [];

  for (const shot of shots) {
    const d = normalizeShotData(shot.data);
    if (d.sceneId && validSceneIds.has(d.sceneId)) {
      bucketed.get(d.sceneId)!.push(shot);
    } else {
      ungrouped.push(shot);
    }
  }

  const sortBucket = (list: WorkspaceItem<ShotItemData>[]) =>
    list.sort(
      (a, b) =>
        normalizeShotData(a.data).order - normalizeShotData(b.data).order ||
        a.createdAt - b.createdAt
    );

  const changed: WorkspaceItem<ShotItemData>[] = [];
  let globalShotIndex = 0;
  const now = Date.now();

  for (const sc of orderedScenes) {
    const scNum = normalizeSceneData(sc.data).number;
    const list = sortBucket(bucketed.get(sc.id)!);
    list.forEach((shot, orderIdx) => {
      globalShotIndex += 1;
      const d = normalizeShotData(shot.data);
      const nextNumber = formatShotCode(
        scNum,
        orderIdx + 1,
        globalShotIndex,
        numberingStyle
      );
      if (d.order !== orderIdx || d.number !== nextNumber) {
        changed.push({
          ...shot,
          updatedAt: now,
          data: {
            ...d,
            order: orderIdx,
            number: nextNumber,
          },
        });
      }
    });
  }

  sortBucket(ungrouped).forEach((shot, orderIdx) => {
    globalShotIndex += 1;
    const d = normalizeShotData(shot.data);
    const nextNumber = formatShotCode(
      0,
      orderIdx + 1,
      globalShotIndex,
      numberingStyle
    );
    if (d.sceneId !== '' || d.order !== orderIdx || d.number !== nextNumber) {
      changed.push({
        ...shot,
        updatedAt: now,
        data: {
          ...d,
          sceneId: '',
          order: orderIdx,
          number: nextNumber,
        },
      });
    }
  });

  return changed;
}

export function reorderShotAndRenumber(options: {
  scenes: WorkspaceItem<SceneItemData>[];
  shots: WorkspaceItem<ShotItemData>[];
  shotId: string;
  targetSceneId: string;
  targetIndex: number;
  numberingStyle?: BreakdownShotNumberStyle;
}): WorkspaceItem<ShotItemData>[] {
  const { scenes, shots, shotId, targetSceneId, targetIndex, numberingStyle = 'legacy' } = options;
  const moving = shots.find((s) => s.id === shotId);
  if (!moving) return [];

  const orderedScenes = [...scenes].sort(
    (a, b) =>
      normalizeSceneData(a.data).number - normalizeSceneData(b.data).number ||
      a.createdAt - b.createdAt
  );
  const validSceneIds = new Set(orderedScenes.map((s) => s.id));
  const resolvedTargetSceneId =
    targetSceneId && validSceneIds.has(targetSceneId) ? targetSceneId : '';

  const working = shots.map((s) => {
    const d = normalizeShotData(s.data);
    return { ...s, data: d };
  });

  const bucketShots = working
    .filter((s) => {
      const sid = s.data.sceneId && validSceneIds.has(s.data.sceneId)
        ? s.data.sceneId
        : '';
      return sid === resolvedTargetSceneId && s.id !== shotId;
    })
    .sort((a, b) => a.data.order - b.data.order || a.createdAt - b.createdAt);

  const clampedIdx = Math.max(0, Math.min(targetIndex, bucketShots.length));
  const movingCopy = {
    ...moving,
    data: {
      ...normalizeShotData(moving.data),
      sceneId: resolvedTargetSceneId,
    },
  };
  bucketShots.splice(clampedIdx, 0, movingCopy);

  const updatedOrders = new Map<string, { sceneId: string; order: number }>();
  bucketShots.forEach((s, idx) => {
    updatedOrders.set(s.id, { sceneId: resolvedTargetSceneId, order: idx });
  });

  const fullList = working.map((s) => {
    const override = updatedOrders.get(s.id);
    if (!override) return s;
    return {
      ...s,
      data: {
        ...s.data,
        sceneId: override.sceneId,
        order: override.order,
      },
    };
  });

  // Compute canonical renumberings relative to original `shots`
  const renumbered = computeRenumberedShots(orderedScenes, fullList, numberingStyle);
  const renumberedMap = new Map(renumbered.map((s) => [s.id, s]));

  const originalMap = new Map(shots.map((s) => [s.id, normalizeShotData(s.data)]));
  const finalChanges: WorkspaceItem<ShotItemData>[] = [];
  for (const item of fullList) {
    const candidate = renumberedMap.get(item.id) ?? item;
    const orig = originalMap.get(item.id);
    const nextData = normalizeShotData(candidate.data);
    if (
      !orig ||
      orig.sceneId !== nextData.sceneId ||
      orig.order !== nextData.order ||
      orig.number !== nextData.number
    ) {
      finalChanges.push({
        ...candidate,
        updatedAt: Date.now(),
        data: nextData,
      });
    }
  }
  return finalChanges;
}

export function applyTakeVerdictToShot(options: {
  shot: WorkspaceItem<ShotItemData>;
  take: WorkspaceItem<TakeItemData>;
  verdict: TakeVerdict;
}): {
  nextShot: WorkspaceItem<ShotItemData>;
  nextTake: WorkspaceItem<TakeItemData>;
  validationError: string | null;
} {
  const now = Date.now();
  const shotData = normalizeShotData(options.shot.data);
  const takeData = normalizeTakeData(options.take.data);
  const nextTake: WorkspaceItem<TakeItemData> = {
    ...options.take,
    updatedAt: now,
    data: {
      ...takeData,
      verdict: options.verdict,
      usedInFinalCut: options.verdict === 'keep',
    },
  };

  let nextStatus = shotData.status;
  let nextSelectedTakeId = shotData.selectedTakeId;
  let validationError: string | null = null;

  if (options.verdict === 'keep') {
    nextSelectedTakeId = options.take.id;
    if (takeData.stage === 'still') {
      nextStatus = 'still_approved';
    } else if (takeData.stage === 'motion') {
      if (!shotData.purpose.trim()) {
        validationError =
          'Add a one-sentence purpose before marking this shot Approved.';
      } else {
        nextStatus = 'approved';
      }
    }
  } else if (shotData.selectedTakeId === options.take.id) {
    nextSelectedTakeId = '';
  }

  const nextShot: WorkspaceItem<ShotItemData> = {
    ...options.shot,
    updatedAt: now,
    data: {
      ...shotData,
      status: nextStatus,
      selectedTakeId: nextSelectedTakeId,
    },
  };

  return { nextShot, nextTake, validationError };
}

export interface SceneCreditBreakdownRow {
  sceneId: string;
  sceneLabel: string;
  shotCount: number;
  takeCount: number;
  keptCredits: number;
  rejectedCredits: number;
  totalCredits: number;
}

export interface ProductionCreditsMetrics {
  totalSpent: number;
  keptSpent: number;
  rejectedSpent: number;
  unsetSpent: number;
  budget: number | null;
  remaining: number | null;
  approvedShotsCount: number;
  totalShotsCount: number;
  approvedSeconds: number;
  totalSeconds: number;
  costPerApprovedShot: number | null;
  costPerApprovedSecond: number | null;
  unitLabel: string;
  perSceneRows: SceneCreditBreakdownRow[];
}

export function computeProductionCreditsMetrics(options: {
  production: WorkspaceItem<ProductionItemData> | null;
  scenes: WorkspaceItem<SceneItemData>[];
  shots: WorkspaceItem<ShotItemData>[];
  takes: WorkspaceItem<TakeItemData>[];
}): ProductionCreditsMetrics {
  const { production, scenes, shots, takes } = options;
  const budget =
    production?.data?.creditsBudget && production.data.creditsBudget > 0
      ? production.data.creditsBudget
      : null;
  const unitLabel = production?.data?.creditsUnit?.trim() || 'credits';

  let totalSpent = 0;
  let keptSpent = 0;
  let rejectedSpent = 0;
  let unsetSpent = 0;

  for (const take of takes) {
    const td = normalizeTakeData(take.data);
    const credits = Math.max(0, Number(td.creditsSpent) || 0);
    totalSpent += credits;
    if (td.verdict === 'keep') {
      keptSpent += credits;
    } else if (td.verdict === 'reject') {
      rejectedSpent += credits;
    } else {
      unsetSpent += credits;
    }
  }

  const approvedShots = shots.filter(
    (s) => normalizeShotData(s.data).status === 'approved'
  );
  const approvedShotsCount = approvedShots.length;
  const totalShotsCount = shots.length;
  const approvedSeconds = approvedShots.reduce(
    (acc, s) => acc + Math.max(0, normalizeShotData(s.data).durationSec || 0),
    0
  );
  const totalSeconds = shots.reduce(
    (acc, s) => acc + Math.max(0, normalizeShotData(s.data).durationSec || 0),
    0
  );

  const remaining = budget !== null ? budget - totalSpent : null;
  const costPerApprovedShot =
    approvedShotsCount > 0 ? totalSpent / approvedShotsCount : null;
  const costPerApprovedSecond =
    approvedSeconds > 0 ? totalSpent / approvedSeconds : null;

  const orderedScenes = [...scenes].sort(
    (a, b) =>
      normalizeSceneData(a.data).number - normalizeSceneData(b.data).number ||
      a.createdAt - b.createdAt
  );

  const shotMap = new Map(shots.map((s) => [s.id, normalizeShotData(s.data)]));
  const sceneStats = new Map<
    string,
    {
      shotCount: number;
      takeCount: number;
      keptCredits: number;
      rejectedCredits: number;
      totalCredits: number;
    }
  >();
  for (const sc of orderedScenes) {
    sceneStats.set(sc.id, {
      shotCount: 0,
      takeCount: 0,
      keptCredits: 0,
      rejectedCredits: 0,
      totalCredits: 0,
    });
  }
  const ungroupedKey = '__ungrouped__';
  const ungroupedStats = {
    shotCount: 0,
    takeCount: 0,
    keptCredits: 0,
    rejectedCredits: 0,
    totalCredits: 0,
  };

  for (const sh of shots) {
    const sd = normalizeShotData(sh.data);
    const bucket =
      sd.sceneId && sceneStats.has(sd.sceneId)
        ? sceneStats.get(sd.sceneId)!
        : ungroupedStats;
    bucket.shotCount += 1;
  }

  for (const tk of takes) {
    const td = normalizeTakeData(tk.data);
    const sd = shotMap.get(td.shotId);
    const bucket =
      sd?.sceneId && sceneStats.has(sd.sceneId)
        ? sceneStats.get(sd.sceneId)!
        : ungroupedStats;
    const credits = Math.max(0, Number(td.creditsSpent) || 0);
    bucket.takeCount += 1;
    bucket.totalCredits += credits;
    if (td.verdict === 'keep') {
      bucket.keptCredits += credits;
    } else if (td.verdict === 'reject') {
      bucket.rejectedCredits += credits;
    }
  }

  const perSceneRows: SceneCreditBreakdownRow[] = orderedScenes.map((sc) => {
    const sd = normalizeSceneData(sc.data);
    const st = sceneStats.get(sc.id)!;
    return {
      sceneId: sc.id,
      sceneLabel: `S${pad2(sd.number)} · ${sc.title}`,
      ...st,
    };
  });

  if (ungroupedStats.shotCount > 0 || ungroupedStats.takeCount > 0) {
    perSceneRows.push({
      sceneId: ungroupedKey,
      sceneLabel: 'Unassigned',
      ...ungroupedStats,
    });
  }

  return {
    totalSpent,
    keptSpent,
    rejectedSpent,
    unsetSpent,
    budget,
    remaining,
    approvedShotsCount,
    totalShotsCount,
    approvedSeconds,
    totalSeconds,
    costPerApprovedShot,
    costPerApprovedSecond,
    unitLabel,
    perSceneRows,
  };
}

export function buildBoardCardFromTakeNote(options: {
  shot: WorkspaceItem<ShotItemData>;
  take: WorkspaceItem<TakeItemData>;
  note: TakeReviewNote;
  columns: Column[];
}): Task {
  const { shot, take, note, columns } = options;
  const now = Date.now();
  const sd = normalizeShotData(shot.data);
  const td = normalizeTakeData(take.data);
  const targetCol =
    columns.find((c) => c.id === 'col-todo')?.id ??
    columns[0]?.id ??
    'col-todo';
  const tcPrefix = note.timecode.trim() ? `${note.timecode.trim()} ` : '';
  const summaryText = note.text.trim() || 'Fix shot';

  return {
    id: makeUid('task'),
    columnId: targetCol,
    order: 999,
    title: `${sd.number || 'Shot'} · ${tcPrefix}${summaryText}`,
    notes: `Shot: ${sd.number} — ${sd.purpose || shot.title}\nTake ${td.takeNumber} (${td.stage})\nReview note: ${tcPrefix}${summaryText}`,
    priority: 'medium',
    progress: 0,
    dueDate: getTodayIso(),
    tagIds: [],
    subtasks: [],
    attachmentsCount: 0,
    commentsCount: 0,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    links: Array.from(
      new Set([shot.id, ...(sd.productionId ? [sd.productionId] : [])])
    ),
  };
}

export interface ShotExportRow {
  scene: string;
  shotNumber: string;
  purpose: string;
  size: string;
  angle: string;
  movement: string;
  duration: string;
  dialogue: string;
  status: string;
  selectedTakeTool: string;
  selectedTakeCredits: string;
}

export function buildShotExportRows(options: {
  scenes: WorkspaceItem<SceneItemData>[];
  shots: WorkspaceItem<ShotItemData>[];
  takes: WorkspaceItem<TakeItemData>[];
}): ShotExportRow[] {
  const { scenes, shots, takes } = options;
  const sceneMap = new Map(scenes.map((sc) => [sc.id, sc]));
  const orderedScenes = [...scenes].sort(
    (a, b) =>
      normalizeSceneData(a.data).number - normalizeSceneData(b.data).number ||
      a.createdAt - b.createdAt
  );
  const sceneOrderIndex = new Map(orderedScenes.map((sc, i) => [sc.id, i]));
  const takeMap = new Map(takes.map((t) => [t.id, t]));

  const sortedShots = [...shots].sort((a, b) => {
    const ad = normalizeShotData(a.data);
    const bd = normalizeShotData(b.data);
    const aIdx = sceneOrderIndex.get(ad.sceneId) ?? Number.MAX_SAFE_INTEGER;
    const bIdx = sceneOrderIndex.get(bd.sceneId) ?? Number.MAX_SAFE_INTEGER;
    if (aIdx !== bIdx) return aIdx - bIdx;
    return ad.order - bd.order || a.createdAt - b.createdAt;
  });

  return sortedShots.map((shot) => {
    const d = normalizeShotData(shot.data);
    const sc = d.sceneId ? sceneMap.get(d.sceneId) : undefined;
    const scData = sc ? normalizeSceneData(sc.data) : null;
    const sceneLabel = sc
      ? `S${pad2(scData!.number)} ${sc.title}`
      : 'Unassigned';
    const selectedTake = d.selectedTakeId
      ? takeMap.get(d.selectedTakeId)
      : undefined;
    const takeData = selectedTake ? normalizeTakeData(selectedTake.data) : null;

    return {
      scene: sceneLabel,
      shotNumber: d.number,
      purpose: d.purpose || shot.title,
      size: d.shotSize,
      angle: d.cameraAngle,
      movement: d.cameraMovement,
      duration: d.durationSec > 0 ? `${d.durationSec}s` : '',
      dialogue: d.dialogueLine,
      status: getShotStatusLabel(d.status),
      selectedTakeTool: takeData ? takeData.tool : '',
      selectedTakeCredits: takeData ? String(takeData.creditsSpent) : '',
    };
  });
}

function escapeCsvCell(raw: string): string {
  const value = String(raw ?? '');
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function exportShotListCsv(options: {
  scenes: WorkspaceItem<SceneItemData>[];
  shots: WorkspaceItem<ShotItemData>[];
  takes: WorkspaceItem<TakeItemData>[];
}): string {
  const rows = buildShotExportRows(options);
  const header = [
    'Scene',
    'Shot number',
    'Purpose',
    'Size',
    'Angle',
    'Movement',
    'Duration',
    'Dialogue',
    'Status',
    'Selected take tool',
    'Selected take credits',
  ];
  const lines = [header.map(escapeCsvCell).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.scene,
        r.shotNumber,
        r.purpose,
        r.size,
        r.angle,
        r.movement,
        r.duration,
        r.dialogue,
        r.status,
        r.selectedTakeTool,
        r.selectedTakeCredits,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}

function escapeMdCell(raw: string): string {
  return String(raw ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

export function exportShotListMarkdown(options: {
  productionTitle: string;
  scenes: WorkspaceItem<SceneItemData>[];
  shots: WorkspaceItem<ShotItemData>[];
  takes: WorkspaceItem<TakeItemData>[];
}): string {
  const rows = buildShotExportRows(options);
  const lines: string[] = [
    `# ${options.productionTitle || 'Production'} — Shot list`,
    '',
    '| Scene | Shot number | Purpose | Size | Angle | Movement | Duration | Dialogue | Status | Selected take tool | Selected take credits |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const r of rows) {
    lines.push(
      `| ${[
        r.scene,
        r.shotNumber,
        r.purpose,
        r.size,
        r.angle,
        r.movement,
        r.duration,
        r.dialogue,
        r.status,
        r.selectedTakeTool,
        r.selectedTakeCredits,
      ]
        .map(escapeMdCell)
        .join(' | ')} |`
    );
  }
  return lines.join('\n');
}
