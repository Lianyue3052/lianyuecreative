import { describe, test } from 'vitest';
import type { ItemVersion } from '../types/workspace.ts';
import {
  exportFountainText,
  exportPlainText,
  formatLineAsFountainElement,
  paginateFountain,
  parseFountainDocument,
  parseImportedScreenplayText,
  reorderSceneInFountainText,
} from './fountainParser.ts';
import { formatHashRoute, parseHashRoute } from './hashRoute.ts';
import {
  computeCharChangeCount,
  createBlankScreenplayItem,
  getScreenplayByteSize,
  SCREENPLAY_AUTO_VERSION_MIN_INTERVAL_MS,
  SCREENPLAY_SIZE_WARNING_BYTES,
  shouldCreateAutoVersion,
} from './screenplayHelpers.ts';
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

function runTests(): void {
  // 1. Fountain parsing: title page + all screenplay element types
  const sampleScript = [
    'Title: The Glass Harbor',
    'Author: Mira Chen',
    'Draft date: Draft 2',
    '',
    '# Act One',
    '= Opening scene in fog',
    '',
    'INT. HARBOR OFFICE - NIGHT',
    '',
    'Rain taps the frosted window. [[Check prop: brass key]]',
    '',
    'MARA (V.O.)',
    '(quietly)',
    'Nobody comes down here after midnight.',
    '',
    'JONAS',
    'I did.',
    '',
    '> CENTER TITLE <',
    '',
    '===',
    '',
    'EXT. DOCK - DAWN',
    '',
    'The tugboat pulls away.',
    '',
    'CUT TO:',
  ].join('\n');

  const parsed = parseFountainDocument(sampleScript);
  assert(parsed.titlePage !== null, 'Title page should be parsed');
  assertEqual(parsed.titlePage?.title, 'The Glass Harbor', 'Title extracted');
  assertEqual(parsed.titlePage?.author, 'Mira Chen', 'Author extracted');
  assertEqual(parsed.titlePage?.draftDate, 'Draft 2', 'Draft date extracted');

  const lineTypes = parsed.lines.map((l) => l.type);
  assert(lineTypes.includes('section'), 'Includes section line');
  assert(lineTypes.includes('synopsis'), 'Includes synopsis line');
  assert(lineTypes.includes('scene_heading'), 'Includes scene heading');
  assert(lineTypes.includes('action'), 'Includes action');
  assert(lineTypes.includes('character'), 'Includes character cue');
  assert(lineTypes.includes('parenthetical'), 'Includes parenthetical');
  assert(lineTypes.includes('dialogue'), 'Includes dialogue');
  assert(lineTypes.includes('centered'), 'Includes centered');
  assert(lineTypes.includes('page_break'), 'Includes page break');
  assert(lineTypes.includes('transition'), 'Includes transition');

  assertEqual(parsed.scenes.length, 2, 'Two scenes detected');
  assertEqual(parsed.scenes[0].heading, 'INT. HARBOR OFFICE - NIGHT', 'First scene heading');
  assertEqual(parsed.scenes[1].heading, 'EXT. DOCK - DAWN', 'Second scene heading');
  assertEqual(parsed.characters.length, 2, 'Two speaking characters tracked');
  assertEqual(parsed.characters[0].name, 'JONAS', 'Sorted character cue/count');
  assertEqual(parsed.characters[1].name, 'MARA', 'Extension (V.O.) stripped cleanly');

  // 2. Scene reordering preserves both scenes cleanly
  const bodyOnly = sampleScript.split('\n\n# Act One')[1] ? `# Act One${sampleScript.split('# Act One')[1]}` : sampleScript;
  const reordered = reorderSceneInFountainText(bodyOnly, 1, 0);
  const reparsed = parseFountainDocument(reordered, { parseTitlePage: false });
  assertEqual(reparsed.scenes.length, 2, 'Both scenes remain after reorder');
  assertEqual(reparsed.scenes[0].heading, 'EXT. DOCK - DAWN', 'Dock scene moved to index 0');
  assertEqual(reparsed.scenes[1].heading, 'INT. HARBOR OFFICE - NIGHT', 'Harbor scene moved to index 1');

  // 3. Pagination rules: Letter 54 lines, A4 58 lines, scene heading orphan guard, (MORE)/(CONT'D), page nums
  const longDialogueLines = Array.from({ length: 70 }, (_, idx) =>
    `Line ${idx + 1} of a very long speech that forces a clean page split with MORE and CONT'D.`
  );
  const longDialogueScript = [
    'INT. ROOM - DAY',
    '',
    'ELENA',
    ...longDialogueLines,
  ].join('\n');

  const letterPages = paginateFountain(longDialogueScript, { paperSize: 'letter' });
  const a4Pages = paginateFountain(longDialogueScript, { paperSize: 'a4' });
  assertEqual(letterPages.linesPerPage, 54, 'US Letter defaults to 54 lines per page');
  assertEqual(a4Pages.linesPerPage, 58, 'A4 defaults to 58 lines per page');
  assert(letterPages.pageCount >= 2, 'Long dialogue splits across multiple pages');
  assertEqual(letterPages.pages[0].showPageNumber, false, 'Page 1 hides page number');
  assertEqual(letterPages.pages[1].showPageNumber, true, 'Page 2+ shows page number');

  const hasMore = letterPages.pages[0].lines.some((l) => l.type === 'more' && l.text === '(MORE)');
  const hasContd = letterPages.pages[1].lines.some(
    (l) => l.type === 'character' && l.text === "ELENA (CONT'D)"
  );
  assert(hasMore, 'First page ends dialogue split with (MORE)');
  assert(hasContd, "Second page resumes speaker with (CONT'D)");

  // Scene heading orphan prevention at bottom of page
  const fillerActions = Array.from({ length: 26 }, (_, i) => `Action line ${i + 1}.\n`).join('\n');
  const orphanScript = [
    'INT. HALLWAY - DAY',
    '',
    fillerActions,
    '',
    'EXT. ROOFTOP - NIGHT',
    '',
    'Rain falls across the city.',
  ].join('\n');
  const orphanPaged = paginateFountain(orphanScript, { paperSize: 'letter' });
  const roofHeadingPage = orphanPaged.scenes[1]?.pageNumber ?? 0;
  assert(roofHeadingPage >= 2, 'Scene heading pushed to page 2 so it is not orphaned at bottom of page 1');

  // Inline [[note]] stripped in paginated output and plain text export
  const noteScript = 'INT. LAB - DAY\n\n[[fix timing]]\nShe checks [[watch]] the gauge.';
  const notePaged = paginateFountain(noteScript, { paperSize: 'letter' });
  const pageText = notePaged.pages[0].lines.map((l) => l.text).join(' ');
  assert(!pageText.includes('[[fix timing]]') && !pageText.includes('[[watch]]'), 'Boneyard notes stripped on page view');

  // 4. Quick formatting helper
  assertEqual(formatLineAsFountainElement('warehouse', 'scene_heading'), '.WAREHOUSE', 'Forces scene heading with dot when missing INT/EXT');
  assertEqual(formatLineAsFountainElement('int. office - day', 'scene_heading'), 'INT. OFFICE - DAY', 'Uppercases standard scene heading');
  assertEqual(formatLineAsFountainElement('maya', 'character'), 'MAYA', 'Uppercases character');
  assertEqual(formatLineAsFountainElement('whispering', 'parenthetical'), '(whispering)', 'Wraps parenthetical');
  assertEqual(formatLineAsFountainElement('smash cut', 'transition'), '> SMASH CUT', 'Forces transition when not ending in TO:');

  // 5. Export / import round-trip (.fountain and .txt)
  const exportedFountain = exportFountainText({
    title: 'Night Ferry',
    author: 'Sam Park',
    draftLabel: 'Draft 3',
    body: 'INT. CABIN - NIGHT\n\nWaves slap the hull.',
  });
  const imported = parseImportedScreenplayText(exportedFountain);
  assertEqual(imported.title, 'Night Ferry', 'Imported .fountain preserves title');
  assertEqual(imported.author, 'Sam Park', 'Imported .fountain preserves author');
  assertEqual(imported.draftLabel, 'Draft 3', 'Imported .fountain preserves draft label');
  assert(imported.body.includes('INT. CABIN - NIGHT'), 'Imported .fountain preserves body');

  const plainExport = exportPlainText({
    title: 'Night Ferry',
    author: 'Sam Park',
    draftLabel: 'Draft 3',
    body: noteScript,
  });
  assert(!plainExport.includes('[[watch]]'), 'Plain text export omits inline notes');

  // 6. Auto-versioning thresholds (>200 chars & >=1 hour) and 800 KB warning size
  const now = 1_700_000_000_000;
  const baseScriptSnapshot = createBlankScreenplayItem({
    title: 'Test',
    body: 'A'.repeat(100),
  });
  const recentAuto: ItemVersion = {
    id: 'v-auto-1',
    itemId: baseScriptSnapshot.id,
    timestamp: now - 10 * 60 * 1000,
    summary: 'Auto snapshot',
    kind: 'auto',
    snapshot: baseScriptSnapshot,
  };
  assertEqual(
    shouldCreateAutoVersion({
      currentBody: 'A'.repeat(400),
      versions: [recentAuto],
      now,
    }),
    false,
    'Does not auto-snapshot within 1 hour of last auto version'
  );

  const oldAuto: ItemVersion = {
    ...recentAuto,
    timestamp: now - SCREENPLAY_AUTO_VERSION_MIN_INTERVAL_MS - 1000,
  };
  assertEqual(
    shouldCreateAutoVersion({
      currentBody: 'A'.repeat(150),
      versions: [oldAuto],
      now,
    }),
    false,
    'Does not auto-snapshot when char change <= 200'
  );
  assertEqual(
    shouldCreateAutoVersion({
      currentBody: 'A'.repeat(350),
      versions: [oldAuto],
      now,
    }),
    true,
    'Creates auto-snapshot when >= 1 hour elapsed and > 200 chars changed'
  );
  assertEqual(computeCharChangeCount('abc', 'abXYc'), 2, 'Computes inserted character count');

  const hugeScript = createBlankScreenplayItem({
    title: 'Massive Script',
    body: 'x'.repeat(810_000),
  });
  assert(
    getScreenplayByteSize(hugeScript) > SCREENPLAY_SIZE_WARNING_BYTES,
    '810k body triggers >= 800 KB split warning threshold'
  );

  // 7. Hash routes & searchAllItems
  const parsedRoute = parseHashRoute('#/screenplay/scr-42');
  assertEqual(parsedRoute.view, 'screenplay', 'Parses screenplay hash view');
  assertEqual(parsedRoute.screenplayId, 'scr-42', 'Parses screenplay ID');
  assertEqual(
    formatHashRoute('screenplay', 'scr-42'),
    '#/screenplay/scr-42',
    'Formats screenplay hash route'
  );

  const searchableScript = createBlankScreenplayItem({
    title: 'Harbor Pilot',
    author: 'Mira Chen',
    body: 'INT. LIGHTHOUSE - NIGHT\n\nFoghorn sounds.',
    tags: ['pilot'],
  });
  const searchResults = searchAllItems([searchableScript], 'lighthouse', 5);
  assertEqual(searchResults.length, 1, 'Global search matches screenplay body');
  assertEqual(searchResults[0].type, 'screenplay', 'Global search group type is screenplay');

}

describe('fountainParser & screenplay helpers', () => {
  test('parses Fountain syntax, paginates, formats, exports/imports, checks auto-version thresholds, and searches', () => {
    runTests();
  });
});
