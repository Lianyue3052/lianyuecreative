import { describe, test } from 'vitest';
import { DEFAULT_APPEARANCE } from '../data/presets.ts';
import type { SceneItemData, ShotItemData, WorkspaceItem } from '../types/workspace.ts';
import {
  buildPromptSectionsForShot,
  createBlankCharacterItem,
} from './bibleHelpers.ts';
import {
  copyPreviousSceneCharacterState,
  createBlankPropItem,
  exportBreakdownShotsCsv,
  exportBreakdownShotsMarkdown,
  findActiveMentionTrigger,
  getCharacterAttributeValue,
  hasSceneValueChangedFromPrevious,
  insertMentionIntoTextAndLinks,
  mergeWithNextShot,
  parseScreenplayToShotDrafts,
  parseTsvClipboard,
  runBreakdownTableChecks,
  setCharacterAttributeData,
  splitShotAtTime,
} from './breakdownHelpers.ts';
import { formatHashRoute, parseHashRoute } from './hashRoute.ts';
import { createProductionFromTemplate } from './pipelineHelpers.ts';
import {
  computeRenumberedShots,
  createBlankSceneItem,
  createBlankShotItem,
  formatShotCode,
  normalizeSceneData,
  normalizeShotData,
  reorderShotAndRenumber,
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

function makeShot(
  options: {
    productionId: string;
    sceneId: string;
    purpose: string;
    order: number;
    number?: string;
    links?: string[];
  } & Partial<ShotItemData>
): WorkspaceItem<ShotItemData> {
  const base = createBlankShotItem({
    productionId: options.productionId,
    sceneId: options.sceneId,
    purpose: options.purpose,
    order: options.order,
    number: options.number,
  });
  return {
    ...base,
    links: options.links ?? base.links,
    data: normalizeShotData({
      ...base.data,
      ...options,
    }),
  };
}

describe('Breakdown helpers & table logic', () => {
  test('shot numbering styles (S01.1, 1A, plain) and reordering', () => {
    const prod = createProductionFromTemplate({ title: 'Short Film', template: null });
    const sc1 = createBlankSceneItem(prod.id, 'Alley', 1);
    const sc2 = createBlankSceneItem(prod.id, 'Cafe', 2);

    const sh1 = createBlankShotItem({
      productionId: prod.id,
      sceneId: sc1.id,
      purpose: 'Establishing alley',
      order: 0,
    });
    const sh2 = createBlankShotItem({
      productionId: prod.id,
      sceneId: sc1.id,
      purpose: 'Hero enters',
      order: 1,
    });
    const sh3 = createBlankShotItem({
      productionId: prod.id,
      sceneId: sc2.id,
      purpose: 'Sit down at booth',
      order: 0,
    });

    assertEqual(formatShotCode(1, 1, 1, 'S01.1'), 'S01.1', 'S01.1 style');
    assertEqual(formatShotCode(1, 2, 2, '1A'), '1B', '1A style second shot');
    assertEqual(formatShotCode(2, 1, 3, 'plain'), '3', 'plain global index');

    const dotRenumbered = computeRenumberedShots([sc1, sc2], [sh1, sh2, sh3], 'S01.1');
    const byIdDot = new Map(dotRenumbered.map((s) => [s.id, s.data.number]));
    assertEqual(byIdDot.get(sh1.id), 'S01.1', 'Shot 1 S01.1');
    assertEqual(byIdDot.get(sh2.id), 'S01.2', 'Shot 2 S01.2');
    assertEqual(byIdDot.get(sh3.id), 'S02.1', 'Shot 3 S02.1');

    const alphaRenumbered = reorderShotAndRenumber({
      scenes: [sc1, sc2],
      shots: dotRenumbered,
      shotId: sh2.id,
      targetSceneId: sc1.id,
      targetIndex: 0,
      numberingStyle: '1A',
    });
    const byIdAlpha = new Map(alphaRenumbered.map((s) => [s.id, s.data.number]));
    assertEqual(byIdAlpha.get(sh2.id), '1A', 'Reordered shot becomes 1A');
    assertEqual(byIdAlpha.get(sh1.id), '1B', 'Previous first becomes 1B');
    assertEqual(byIdAlpha.get(sh3.id), '2A', 'Scene 2 shot is 2A');
  });

  test('splitShotAtTime and mergeWithNextShot preserve links and sum duration', () => {
    const prod = createProductionFromTemplate({ title: 'Split Merge', template: null });
    const sc1 = createBlankSceneItem(prod.id, 'Dock', 1);
    const charMara = createBlankCharacterItem('Mara');
    const propLantern = createBlankPropItem('Brass lantern');
    const sh1 = makeShot({
      productionId: prod.id,
      sceneId: sc1.id,
      purpose: 'Walk down pier',
      action: 'Mara raises the lantern',
      dialogueLine: 'Who goes there?',
      durationSec: 8,
      order: 0,
      characterIds: [charMara.id],
      propIds: [propLantern.id],
      links: [charMara.id, propLantern.id],
    });

    const splitRes = splitShotAtTime({
      shot: sh1,
      splitSec: 3,
      scenes: [sc1],
      prodShots: [sh1],
      numberingStyle: 'S01.1',
    });

    assertEqual(splitRes.updatedShots.length, 2, 'Two shots exist after split');
    const first = splitRes.updatedShots.find((s) => s.id === sh1.id)!;
    const second = splitRes.newShot;
    assertEqual(first.data.durationSec, 3, 'First shot duration is 3s');
    assertEqual(second.data.durationSec, 5, 'Second shot duration is remainder 5s');
    assertEqual(second.data.number, 'S01.2', 'Split shot gets next shot number');
    assert(second.links.includes(charMara.id), 'Split shot inherits character link');

    const mergeRes = mergeWithNextShot({
      shot: first,
      nextShot: second,
      scenes: [sc1],
      prodShots: splitRes.updatedShots,
      numberingStyle: 'S01.1',
    });
    const mergedFirst = mergeRes.updatedShots.find((s) => s.id === sh1.id)!;
    assertEqual(mergedFirst.data.durationSec, 8, 'Merged duration returns to 8s');
    assert(mergeRes.archivedShot.archivedAt !== null, 'Second shot is archived');
  });

  test('@character and &prop mention detection and insertion', () => {
    const text = 'She opens the door holding &lant';
    const matchProp = findActiveMentionTrigger(text, text.length, '@', '&');
    assert(matchProp !== null, 'Finds active prop trigger');
    assertEqual(matchProp.kind, 'prop', 'Detects prop kind');
    assertEqual(matchProp.query, 'lant', 'Captures prop query');

    const insertedProp = insertMentionIntoTextAndLinks({
      text,
      match: matchProp,
      targetId: 'prop-1',
      targetTitle: 'Brass lantern',
      characterIds: [],
      propIds: [],
      links: [],
    });
    assertEqual(
      insertedProp.nextText,
      'She opens the door holding Brass lantern ',
      'Inserts prop name cleanly'
    );
    assert(insertedProp.nextPropIds.includes('prop-1'), 'Adds propId');
    assert(insertedProp.nextLinks.includes('prop-1'), 'Adds link');

    const charText = '@mar picks up the Brass lantern';
    const matchChar = findActiveMentionTrigger(charText, 4, '@', '&');
    assert(matchChar !== null, 'Finds @ mention at start');
    assertEqual(matchChar.kind, 'character', 'Detects character kind');
    const insertedChar = insertMentionIntoTextAndLinks({
      text: charText,
      match: matchChar,
      targetId: 'char-1',
      targetTitle: 'Mara',
      characterIds: [],
      propIds: ['prop-1'],
      links: ['prop-1'],
    });
    assertEqual(
      insertedChar.nextText,
      'Mara picks up the Brass lantern',
      'Does not double space before existing space'
    );
    assert(insertedChar.nextCharacterIds.includes('char-1'), 'Adds characterId');
  });

  test('parseScreenplayToShotDrafts turns Fountain headings, action, and dialogue into shot drafts', () => {
    const mara = createBlankCharacterItem('Mara');
    const script = [
      'INT. LIGHTHOUSE - NIGHT',
      '',
      'Rain slams against glass. Mara adjusts the brass lamp.',
      '',
      'MARA (V.O.)',
      '(quietly)',
      'Nobody comes back after midnight.',
    ].join('\n');

    const scenes = parseScreenplayToShotDrafts(script, [mara], 0);
    assertEqual(scenes.length, 1, 'Creates 1 scene');
    assertEqual(scenes[0].locationName, 'LIGHTHOUSE', 'Parses location name');
    assertEqual(scenes[0].timeOfDay, 'NIGHT', 'Parses time of day');
    assertEqual(scenes[0].shots.length, 2, 'Creates action shot + dialogue shot');
    assert(
      scenes[0].shots[0].characterIds.includes(mara.id),
      'Matches Bible character in action block'
    );
    assertEqual(scenes[0].shots[1].dialogueSpeakerId, mara.id, 'Links speaker ID');
    assertEqual(scenes[0].shots[1].dialogueSpeakerMark, 'V.O.', 'Captures V.O. mark');
  });

  test('Character attribute bidirectional sync, previous scene copy, and prompt builder integration', () => {
    const mara = createBlankCharacterItem('Mara');
    const updatedData = setCharacterAttributeData(
      mara,
      { key: 'goal', label: 'Goal', group: 'Motivation' },
      'Find her brother before dawn'
    );
    const updatedMara = { ...mara, data: updatedData };
    assertEqual(
      updatedMara.data.goal,
      'Find her brother before dawn',
      'Syncs goal attribute to CharacterItemData.goal'
    );
    assertEqual(
      getCharacterAttributeValue(updatedMara, { key: 'goal' }),
      'Find her brother before dawn',
      'Reads back goal attribute'
    );

    const sc1: WorkspaceItem<SceneItemData> = {
      ...createBlankSceneItem('prod-1', 'Harbor', 1),
      data: normalizeSceneData({
        productionId: 'prod-1',
        number: 1,
        characterStates: {
          [updatedMara.id]: {
            wearing: 'soaked yellow oilskin coat',
            mood: 'guarded',
          },
        },
      }),
    };
    const sc2 = createBlankSceneItem('prod-1', 'Pier', 2);
    const copiedSc2Data = copyPreviousSceneCharacterState(sc1, sc2, updatedMara.id, [
      'wearing',
      'mood',
    ]);
    const copiedSc2: WorkspaceItem<SceneItemData> = { ...sc2, data: copiedSc2Data };
    assertEqual(
      copiedSc2.data.characterStates?.[updatedMara.id]?.wearing,
      'soaked yellow oilskin coat',
      'Copies Wearing state from previous scene'
    );
    assertEqual(
      hasSceneValueChangedFromPrevious(sc1, copiedSc2, updatedMara.id, 'wearing'),
      false,
      'Same value reports not changed'
    );

    const modifiedSc2: WorkspaceItem<SceneItemData> = {
      ...copiedSc2,
      data: {
        ...copiedSc2.data,
        characterStates: {
          [updatedMara.id]: {
            wearing: 'torn coat with muddy hem',
            mood: 'guarded',
          },
        },
      },
    };
    assertEqual(
      hasSceneValueChangedFromPrevious(sc1, modifiedSc2, updatedMara.id, 'wearing'),
      true,
      'Edited value reports changed from previous scene'
    );

    const propCompass = createBlankPropItem('Cracked brass compass', {
      identityBlock: 'tarnished brass casing with hairline crack across glass',
    });
    const shot = makeShot({
      productionId: 'prod-1',
      sceneId: modifiedSc2.id,
      purpose: 'Check compass bearing',
      order: 0,
      characterIds: [updatedMara.id],
      propIds: [propCompass.id],
    });
    const prod = createProductionFromTemplate({ title: 'Lighthouse', template: null });

    const built = buildPromptSectionsForShot({
      shot,
      scene: modifiedSc2,
      production: prod,
      shotTakes: [],
      allItems: [prod, modifiedSc2, shot, updatedMara, propCompass],
      settings: DEFAULT_APPEARANCE,
      mode: 'still',
    });

    assert(
      built.assembledPrompt.includes('torn coat with muddy hem'),
      'Prompt builder injects Scene Character Wearing state when shot wardrobe is unset'
    );
    assert(
      built.assembledPrompt.includes(
        'tarnished brass casing with hairline crack across glass'
      ),
      'Prompt builder injects Prop identity block'
    );
  });

  test('runBreakdownTableChecks catches all 7 continuity and timing rules', () => {
    const prod = createProductionFromTemplate({
      title: 'Checks Demo',
      template: null,
      targetRuntime: '12s',
    });
    const sc1: WorkspaceItem<SceneItemData> = {
      ...createBlankSceneItem(prod.id, 'Study', 1),
      data: normalizeSceneData({
        productionId: prod.id,
        number: 1,
        targetDurationSec: 12,
      }),
    };
    const mara = createBlankCharacterItem('Mara');
    const john = createBlankCharacterItem('John');
    const keyProp = createBlankPropItem('Skeleton key'); // No images & no identityBlock

    const shot1 = makeShot({
      productionId: prod.id,
      sceneId: sc1.id,
      order: 0,
      number: 'S01.1',
      purpose: '', // rule 7: missing purpose
      action: 'John drops the Skeleton key on the oak desk.', // rule 3: unlinked char & prop
      dialogueSpeakerId: mara.id, // rule 1: speaker not in characterIds
      dialogueLine:
        'This line has too many spoken words inside this shot so pacing check warns clearly on screen.', // rule 4: > 2.5 wps vs short/fast threshold wait: 18 words / 2.5 = 7.2s! Let's make dialogue 45 words so 45 / 2.5 = 18s > 14s!
      durationSec: 14, // rule 5 (>10s clip limit) & rule 6 (>12s scene target)
      characterIds: [],
      propIds: [keyProp.id], // triggers rule 2 (no image & no identity)
    });
    shot1.data.dialogueLine =
      'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twenty-one twenty-two twenty-three twenty-four twenty-five twenty-six twenty-seven twenty-eight twenty-nine thirty thirty-one thirty-two thirty-three thirty-four thirty-five thirty-six thirty-seven thirty-eight thirty-nine forty.';

    const issues = runBreakdownTableChecks({
      production: prod,
      scenes: [sc1],
      shots: [shot1],
      characters: [mara, john],
      props: [keyProp],
      clipLimitSec: 10,
      wordsPerSec: 2.5,
    });

    const rules = new Set(issues.map((i) => i.rule));
    assert(rules.has('speaker_not_in_shot'), 'Rule 1 detected');
    assert(rules.has('prop_missing_visuals'), 'Rule 2 detected');
    assert(rules.has('unlinked_mention_in_action'), 'Rule 3 detected');
    assert(rules.has('dialogue_too_fast'), 'Rule 4 detected');
    assert(rules.has('clip_over_limit'), 'Rule 5 detected');
    assert(rules.has('scene_over_target'), 'Rule 6 detected');
    assert(rules.has('missing_purpose'), 'Rule 7 detected');
  });

  test('TSV paste parser and visible-column CSV/Markdown exports + Breakdown routes & search', () => {
    const tsv = 'S01.1\t"Look through\nwindow"\t4\nS01.2\tStep back\t3\n';
    const matrix = parseTsvClipboard(tsv);
    assertEqual(matrix.length, 2, 'Parses 2 TSV rows');
    assertEqual(matrix[0][1], 'Look through\nwindow', 'Preserves quoted newline inside TSV cell');
    assertEqual(matrix[1][2], '3', 'Parses numeric string');

    const prod = createProductionFromTemplate({ title: 'Harbor Noir', template: null });
    const sc1 = createBlankSceneItem(prod.id, 'Dock', 1);
    const mara = createBlankCharacterItem('Mara');
    const propLantern = createBlankPropItem('Brass lantern');
    const shot = makeShot({
      productionId: prod.id,
      sceneId: sc1.id,
      order: 0,
      number: 'S01.1',
      purpose: 'Check beacon',
      action: 'Mara swings Brass lantern',
      durationSec: 5,
      characterIds: [mara.id],
      propIds: [propLantern.id],
    });

    const csv = exportBreakdownShotsCsv({
      visibleColumnKeys: ['number', 'purpose'],
      scenes: [sc1],
      shots: [shot],
      takes: [],
      characters: [mara],
      props: [propLantern],
    });
    assert(csv.includes('Scene,Shot number,Purpose'), 'CSV header only includes visible columns');
    assert(!csv.includes('Mara swings Brass lantern'), 'CSV omits hidden action column');

    const md = exportBreakdownShotsMarkdown({
      productionTitle: prod.title,
      visibleColumnKeys: ['number', 'action', 'propIds'],
      scenes: [sc1],
      shots: [shot],
      takes: [],
      characters: [mara],
      props: [propLantern],
    });
    assert(md.includes('# Harbor Noir'), 'Markdown includes production title');
    assert(md.includes('Brass lantern'), 'Markdown includes prop column values');

    const parsedShotTab = parseHashRoute('#/breakdown/prod-abc/characters?row=shot-9');
    assertEqual(parsedShotTab.view, 'breakdown', 'Breakdown view parsed');
    assertEqual(parsedShotTab.productionId, 'prod-abc', 'Production ID parsed');
    assertEqual(parsedShotTab.breakdownTab, 'characters', 'Characters tab parsed');
    assertEqual(parsedShotTab.breakdownRowId, 'shot-9', 'Row query param parsed');

    const parsedPropRoute = parseHashRoute('#/breakdown/prod-abc/props/prop-42');
    assertEqual(parsedPropRoute.breakdownTab, 'props', 'Props tab parsed');
    assertEqual(parsedPropRoute.breakdownPropId, 'prop-42', 'Prop ID parsed');

    const formatted = formatHashRoute('breakdown', 'prod-abc/props/prop-42');
    assertEqual(formatted, '#/breakdown/prod-abc/props/prop-42', 'Formats breakdown prop route');

    const searchGroups = searchAllItems([propLantern, shot], 'lantern');
    assert(
      searchGroups.some(
        (g) => g.type === 'prop' && g.items.some((h) => h.id === propLantern.id)
      ),
      'Global search finds prop item'
    );
  });
});
