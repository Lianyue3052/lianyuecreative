import { describe, test } from 'vitest';
import { DEFAULT_APPEARANCE } from '../data/presets.ts';
import type { TakeItemData, WorkspaceItem } from '../types/workspace.ts';
import {
  createBlankCharacterItem,
  createBlankLocationItem,
  createBlankLookItem,
} from './bibleHelpers.ts';
import { formatHashRoute, parseHashRoute } from './hashRoute.ts';
import { createProductionFromTemplate } from './pipelineHelpers.ts';
import {
  collectKnownAiTools,
  computeByToolRows,
  computeFailureStats,
  createBlankFailureItem,
  createBlankRecipeItem,
  createRecipeFromTake,
  extractRecipeFileIds,
  formatFailureSharePercent,
  getLinkedRejectedTakesForFailure,
  getTopFailuresLast30Days,
  MAX_RECIPE_REFERENCE_STILLS,
  normalizeFailureData,
  normalizeRecipeData,
  resolveRecipeVariablesForShot,
  upsertFailureForRejectedTake,
} from './recipeFailureHelpers.ts';
import {
  createBlankSceneItem,
  createBlankShotItem,
  normalizeTakeData,
} from './shotsHelpers.ts';
import { searchAllItems } from './workspaceData.ts';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) {
    throw new Error(
      `${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
  }
}

function makeTake(
  id: string,
  overrides: Partial<TakeItemData> & {
    createdAt?: number;
    updatedAt?: number;
    links?: string[];
    tags?: string[];
  }
): WorkspaceItem<TakeItemData> {
  const now = overrides.updatedAt ?? overrides.createdAt ?? Date.now();
  return {
    id,
    type: 'take',
    title: `Take ${overrides.takeNumber ?? 1}`,
    body: '',
    tags: overrides.tags ?? [],
    links: overrides.links ?? [],
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
    archivedAt: null,
    data: normalizeTakeData(overrides),
  };
}

function runTests(): void {
  const now = 1_770_000_000_000;
  const dayMs = 24 * 60 * 60 * 1000;

  // 1. Recipe creation from a kept take + reference stills cap
  const shotForRecipe = createBlankShotItem({
    productionId: 'prod-1',
    sceneId: 'scene-1',
    purpose: 'Establish rainy rooftop confrontation',
    order: 1,
    number: 'S01 SH03',
  });
  const keptTake = makeTake('take-keep-1', {
    productionId: 'prod-1',
    shotId: shotForRecipe.id,
    takeNumber: 4,
    stage: 'motion',
    tool: 'Runway Gen-4',
    promptUsed: 'Rainy rooftop, {{character}} in {{wardrobe}}, 35mm',
    whatIChanged: 'Lowered camera speed to avoid smear',
    aspectRatio: '16:9',
    durationSec: 5,
    thumbnailFileId: 'img-still-4',
    verdict: 'keep',
    recipeNotes: 'Seed 98412, motion 4',
    tags: ['rain', 'rooftop'],
  });

  const recipeFromTake = createRecipeFromTake(keptTake, shotForRecipe, now);
  assertEqual(recipeFromTake.type, 'recipe', 'Recipe type');
  assertEqual(recipeFromTake.data.kind, 'motion', 'Stage maps to motion kind');
  assertEqual(recipeFromTake.data.tool, 'Runway Gen-4', 'Tool copied from take');
  assertEqual(
    recipeFromTake.data.promptText,
    'Rainy rooftop, {{character}} in {{wardrobe}}, 35mm',
    'Prompt copied from take'
  );
  assertEqual(
    recipeFromTake.data.purpose,
    'Establish rainy rooftop confrontation',
    'Purpose copied from shot'
  );
  assertEqual(
    recipeFromTake.data.whatMakesItWork,
    'Lowered camera speed to avoid smear',
    'What I changed maps to whatMakesItWork'
  );
  assert(
    recipeFromTake.data.settingsNotes.includes('Seed 98412') &&
      recipeFromTake.data.settingsNotes.includes('Aspect ratio: 16:9') &&
      recipeFromTake.data.settingsNotes.includes('Duration: 5s'),
    'Settings notes combine recipeNotes, aspect ratio, and duration'
  );
  assertEqual(
    recipeFromTake.data.referenceStills[0],
    'file://img-still-4',
    'Thumbnail prefixed with file://'
  );
  assert(
    recipeFromTake.links.includes(keptTake.id) &&
      recipeFromTake.links.includes(shotForRecipe.id),
    'Recipe links back to take and shot'
  );

  const cappedRecipe = createBlankRecipeItem('Capped stills', {
    referenceStills: [
      'a',
      'file://b',
      'c',
      'd',
      'e',
      'f',
      'g',
      'h',
    ],
  });
  assertEqual(
    cappedRecipe.data.referenceStills.length,
    MAX_RECIPE_REFERENCE_STILLS,
    'Reference stills capped at 6'
  );
  assertEqual(
    extractRecipeFileIds(cappedRecipe).length,
    6,
    'extractRecipeFileIds returns 6 bare IDs'
  );
  assertEqual(
    normalizeRecipeData({ useCount: -5 }).useCount,
    0,
    'Negative useCount clamped to 0'
  );

  // 2. Variable auto-fill from Bible when starting from recipe in Shots
  const charItem = createBlankCharacterItem('Mira Vance', now);
  charItem.data.identityBlock = 'East Asian woman in her late 20s, silver bob';
  charItem.data.wardrobeSets = [
    {
      id: 'ward-coat',
      name: 'Rain trench',
      description: 'charcoal waxed trench coat',
      images: [],
    },
  ];
  const locItem = createBlankLocationItem('Pier 14', now);
  locItem.data.identityBlock = 'wet concrete pier with sodium streetlamps';
  const lookItem = createBlankLookItem('Neo-noir dusk', now);
  lookItem.data.styleBlock = 'cool cyan shadows with warm tungsten edges';

  const prodItem = createProductionFromTemplate({ title: 'Pilot' });
  prodItem.data.lookId = lookItem.id;

  const sceneItem = createBlankSceneItem(prodItem.id, 'Arrival', 1);
  sceneItem.data.locationId = locItem.id;
  sceneItem.data.timeOfDay = 'Night';

  const shotWithBible = createBlankShotItem({
    productionId: prodItem.id,
    sceneId: sceneItem.id,
    purpose: 'Mira walks along the pier',
    order: 2,
    number: 'S01 SH02',
  });
  shotWithBible.data.characterIds = [charItem.id];
  shotWithBible.data.wardrobeByCharacter = { [charItem.id]: 'ward-coat' };
  shotWithBible.data.locationId = locItem.id;

  const templateRecipe = createBlankRecipeItem('Noir walk', {
    kind: 'still',
    promptText:
      '{{character}} wearing {{wardrobe}} at {{location}}, {{look}}, {{lens_choice}}',
  });

  const resolved = resolveRecipeVariablesForShot({
    recipe: templateRecipe,
    shot: shotWithBible,
    scene: sceneItem,
    production: prodItem,
    shotTakes: [],
    allItems: [
      charItem,
      locItem,
      lookItem,
      prodItem,
      sceneItem,
      shotWithBible,
      templateRecipe,
    ],
    settings: DEFAULT_APPEARANCE,
    overrides: { lens_choice: '50mm anamorphic' },
  });

  assertEqual(resolved.variables.length, 5, 'Detects all 5 recipe variables');
  assert(
    resolved.autoFilledVars.includes('character') &&
      resolved.autoFilledVars.includes('wardrobe') &&
      resolved.autoFilledVars.includes('location') &&
      resolved.autoFilledVars.includes('look'),
    'Auto-fills Bible character, wardrobe, location, look'
  );
  assert(
    resolved.unmatchedVars.includes('lens_choice'),
    'Marks lens_choice as unmatched by Bible'
  );
  assert(
    resolved.assembledPrompt.includes('silver bob') &&
      resolved.assembledPrompt.includes('charcoal waxed trench coat') &&
      resolved.assembledPrompt.includes('sodium streetlamps') &&
      resolved.assembledPrompt.includes('50mm anamorphic'),
    'Assembled prompt combines Bible substitutions and user override'
  );

  // 3. Failure auto-creation, case/whitespace deduplication, and stale link cleanup
  const rejectedA = makeTake('take-rej-1', {
    verdict: 'reject',
    tool: 'Midjourney',
    failureReason: '  Face   drift ',
    updatedAt: now - 2 * dayMs,
  });
  const sync1 = upsertFailureForRejectedTake([], rejectedA, now);
  assert(sync1 !== null && sync1.created, 'Creates failure for first rejected take');
  const firstFailure = sync1.failureItem;
  assertEqual(firstFailure.title, 'Face drift', 'Normalizes extra whitespace in name');

  const rejectedB = makeTake('take-rej-2', {
    verdict: 'reject',
    tool: 'Midjourney',
    failureReason: 'face drift',
    updatedAt: now - 1 * dayMs,
  });
  const sync2 = upsertFailureForRejectedTake([firstFailure, rejectedA], rejectedB, now);
  assert(sync2 !== null && !sync2.created, 'Deduplicates matching failure case-insensitively');
  assertEqual(
    sync2.failureItem.id,
    firstFailure.id,
    'Reuses existing failure item ID'
  );
  assertEqual(
    sync2.failureItem.links.length,
    2,
    'Existing failure now links both rejected takes'
  );

  // Editing rejectedB to a new reason strips stale link from firstFailure
  const rejectedBEdited: WorkspaceItem<TakeItemData> = {
    ...sync2.updatedTake,
    data: {
      ...sync2.updatedTake.data,
      failureReason: 'Extra fingers',
    },
  };
  const sync3 = upsertFailureForRejectedTake(
    [sync2.failureItem, rejectedA, rejectedBEdited],
    rejectedBEdited,
    now
  );
  assert(sync3 !== null && sync3.created, 'Creates new failure when reason changes');
  const updatedOldFailure = sync3.itemsToUpsert.find((i) => i.id === firstFailure.id);
  assert(
    updatedOldFailure !== undefined && !updatedOldFailure.links.includes(rejectedB.id),
    'Stale link to old failure removed when failureReason changes'
  );

  // 4. Stats ranges, sorted linked takes, By tool table, and Overview top 3
  const fFace = createBlankFailureItem('Face drift', {}, now - 60 * dayMs);
  fFace.data.fixes = [
    {
      id: 'fix-1',
      text: 'Lower CFG scale to 4.5',
      tool: 'Flux',
      date: '2026-12-01',
      linkedItemId: recipeFromTake.id,
    },
  ];
  const fHands = createBlankFailureItem('Hands', {}, now - 60 * dayMs);
  const fLighting = createBlankFailureItem('Lighting mismatch', {}, now - 60 * dayMs);
  const fMotion = createBlankFailureItem('Motion smear', {}, now - 60 * dayMs);

  const statsItems: WorkspaceItem[] = [
    fFace,
    fHands,
    fLighting,
    fMotion,
    recipeFromTake,
    // 3 recent Face drift (within 30d), 1 old (50d ago)
    makeTake('t1', {
      verdict: 'reject',
      tool: 'Kling',
      failureReason: 'face drift',
      updatedAt: now - 3 * dayMs,
    }),
    makeTake('t2', {
      verdict: 'reject',
      tool: 'Kling',
      failureReason: 'FACE DRIFT',
      updatedAt: now - 1 * dayMs,
    }),
    makeTake('t3', {
      verdict: 'reject',
      tool: 'Flux',
      failureReason: 'Face drift',
      updatedAt: now - 10 * dayMs,
    }),
    makeTake('t4', {
      verdict: 'reject',
      tool: 'Flux',
      failureReason: 'Face drift',
      updatedAt: now - 50 * dayMs,
    }),
    // 2 recent Hands
    makeTake('t5', {
      verdict: 'reject',
      tool: 'Flux',
      failureReason: 'Hands',
      updatedAt: now - 4 * dayMs,
    }),
    makeTake('t6', {
      verdict: 'reject',
      tool: 'Flux',
      failureReason: 'Hands',
      updatedAt: now - 6 * dayMs,
    }),
    // 1 recent Motion smear
    makeTake('t7', {
      verdict: 'reject',
      tool: 'Kling',
      failureReason: 'Motion smear',
      updatedAt: now - 5 * dayMs,
    }),
    // 1 old Lighting mismatch (45d ago -> excluded from 30d, included in 90d)
    makeTake('t8', {
      verdict: 'reject',
      tool: 'Kling',
      failureReason: 'Lighting mismatch',
      updatedAt: now - 45 * dayMs,
    }),
    // Kept takes
    makeTake('t9', {
      verdict: 'keep',
      tool: 'Kling',
      updatedAt: now - 2 * dayMs,
    }),
    makeTake('t10', {
      verdict: 'keep',
      tool: 'Flux',
      updatedAt: now - 2 * dayMs,
    }),
  ];

  const linkedFaceAll = getLinkedRejectedTakesForFailure(fFace, statsItems, 'all', now);
  assertEqual(linkedFaceAll.length, 4, 'All-time Face drift count');
  assertEqual(linkedFaceAll[0].id, 't2', 'Linked takes sorted newest first');
  assertEqual(
    computeFailureStats(fFace, statsItems, '30d', now).count,
    3,
    '30-day window excludes 50d-old take'
  );
  assertEqual(
    computeFailureStats(fFace, statsItems, '90d', now).count,
    4,
    '90-day window includes 50d-old take'
  );

  const byTool30 = computeByToolRows(statsItems, '30d', now);
  const kling30 = byTool30.find((r) => r.tool === 'Kling');
  assert(kling30 !== undefined, 'Kling present in 30d By tool table');
  assertEqual(kling30.takes, 4, 'Kling 30d total takes');
  assertEqual(kling30.kept, 1, 'Kling 30d kept takes');
  assertEqual(kling30.rejected, 3, 'Kling 30d rejected takes');
  assertEqual(kling30.rejectedPctLabel, '75 percent', 'Plain percent formatting');
  assertEqual(
    formatFailureSharePercent(1, 3),
    '33 percent',
    'Rounds percentage in plain words'
  );

  const top3 = getTopFailuresLast30Days(statsItems, 3, now);
  assertEqual(top3.length, 3, 'Top 3 failures last 30d returned');
  assertEqual(top3[0].name, 'Face drift', 'Top 1 failure is Face drift');
  assertEqual(top3[0].count, 3, 'Top 1 failure count is 3');
  assertEqual(top3[1].name, 'Hands', 'Top 2 failure is Hands');
  assertEqual(top3[2].name, 'Motion smear', 'Top 3 failure is Motion smear');

  // 5. Known tools deduplication, hash routing, search, normalizeFailureData
  const knownTools = collectKnownAiTools([recipeFromTake, fFace, statsItems[5]]);
  assert(
    knownTools.includes('Runway Gen-4') &&
      knownTools.includes('Flux') &&
      knownTools.includes('Kling'),
    'Collects AI tools from recipes, takes, and failure fixes'
  );

  const parsedRecipe = parseHashRoute('#/recipes/rec-42');
  assertEqual(parsedRecipe.view, 'recipes', 'Parses #/recipes route');
  assertEqual(parsedRecipe.recipeId, 'rec-42', 'Parses recipe ID');
  assertEqual(
    formatHashRoute('recipes', 'rec-42'),
    '#/recipes/rec-42',
    'Formats recipe route'
  );

  const parsedFailure = parseHashRoute('#/failures/fail-99');
  assertEqual(parsedFailure.view, 'failures', 'Parses #/failures route');
  assertEqual(parsedFailure.failureId, 'fail-99', 'Parses failure ID');
  assertEqual(
    formatHashRoute('failures', 'fail-99'),
    '#/failures/fail-99',
    'Formats failure route'
  );

  const recipeSearch = searchAllItems([recipeFromTake, fFace], 'rooftop', 5);
  assertEqual(recipeSearch.length, 1, 'searchAllItems finds recipe');
  assertEqual(recipeSearch[0].type, 'recipe', 'Search group type is recipe');

  const failureSearch = searchAllItems([recipeFromTake, fFace], 'CFG scale', 5);
  assertEqual(failureSearch.length, 1, 'searchAllItems finds failure by fix text');
  assertEqual(failureSearch[0].type, 'failure', 'Search group type is failure');

  const normFailure = normalizeFailureData({ possibleCauses: ['Low res', '  '] }, 'Test');
  assertEqual(normFailure.possibleCauses.length, 1, 'Filters blank possible causes');

}

describe('recipeFailureHelpers', () => {
  test('recipe creation, Bible substitution, failure deduplication, ranges, tool stats, routes, and search', () => {
    runTests();
  });
});
