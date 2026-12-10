import { describe, test } from 'vitest';
import {
  countEntriesInMonth,
  createBlankDailyEntry,
  createBlankDreamEntry,
  filterJournalEntries,
  findDailyEntryForDate,
  getJournalEntryDisplayTitle,
  groupJournalEntriesByMonth,
  hashJournalPasscode,
  isHourInMorningWindow,
  isJournalEntryMeaningfulForSave,
  validateJournalPasscode,
  verifyJournalPasscode,
} from './journalHelpers.ts';
import { formatHashRoute, parseHashRoute } from './hashRoute.ts';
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

async function runTests(): Promise<void> {
  // 1. Passcode validation & PBKDF2 hash/verify
  assert(
    validateJournalPasscode('123') !== null,
    'Short passcode should be rejected'
  );
  assertEqual(
    validateJournalPasscode('1234'),
    null,
    '4-char passcode should be accepted'
  );
  const hash = await hashJournalPasscode('dream-secret-42', 10_000);
  assert(hash.saltBase64.length > 0, 'Salt should be non-empty');
  assert(hash.hashBase64.length > 0, 'Hash should be non-empty');
  assertEqual(
    await verifyJournalPasscode('dream-secret-42', hash),
    true,
    'Matching passcode verifies true'
  );
  assertEqual(
    await verifyJournalPasscode('wrong-passcode', hash),
    false,
    'Wrong passcode verifies false'
  );

  // 2. Blank drafts & meaningful-save guard
  const blankDream = createBlankDreamEntry({ date: '2026-12-07', time: '07:15' });
  assertEqual(
    isJournalEntryMeaningfulForSave(blankDream),
    false,
    'Blank dream draft should not be persisted'
  );
  assertEqual(
    getJournalEntryDisplayTitle(blankDream),
    'Untitled dream',
    'Blank dream fallback display title'
  );

  const filledDream = {
    ...blankDream,
    body: 'Walking across an empty station\nSecond line',
  };
  assertEqual(
    isJournalEntryMeaningfulForSave(filledDream),
    true,
    'Dream with body should be meaningful to save'
  );
  assertEqual(
    getJournalEntryDisplayTitle(filledDream),
    'Walking across an empty station',
    'Dream display title falls back to first line'
  );

  const blankDaily = createBlankDailyEntry(
    ['Prompt A', 'Prompt B', 'Prompt C'],
    { date: '2026-12-07', time: '21:00' }
  );
  assertEqual(
    isJournalEntryMeaningfulForSave(blankDaily),
    false,
    'Blank daily reflection should not be persisted'
  );
  assertEqual(blankDaily.data.reflectionResponses.length, 3, 'Daily has 3 prompts');

  const filledDaily = {
    ...blankDaily,
    data: {
      ...blankDaily.data,
      oneWord: 'Calm',
    },
  };
  assertEqual(
    isJournalEntryMeaningfulForSave(filledDaily),
    true,
    'Daily with oneWord is meaningful'
  );
  assertEqual(
    findDailyEntryForDate([filledDream, filledDaily], '2026-12-07')?.id,
    filledDaily.id,
    'Finds single daily entry for today'
  );
  assertEqual(
    findDailyEntryForDate([filledDream, filledDaily], '2026-12-06'),
    null,
    'Returns null when no daily entry exists for date'
  );

  // 3. Filtering, month grouping, and monthly counts
  const olderDream = createBlankDreamEntry({
    id: 'journal-old',
    date: '2026-11-18',
    time: '06:30',
    body: 'Ocean lighthouse',
    tags: ['water'],
  });
  const sketchDream = {
    ...filledDream,
    id: 'journal-sketch',
    tags: ['train'],
    data: {
      ...filledDream.data,
      sketches: ['file://img-1'],
    },
  };
  const allEntries = [olderDream, sketchDream, filledDaily];

  assertEqual(
    countEntriesInMonth(allEntries, '2026-12'),
    2,
    'Counts December 2026 entries'
  );
  const grouped = groupJournalEntriesByMonth(allEntries);
  assertEqual(grouped.length, 2, 'Two distinct months');
  assertEqual(grouped[0].monthKey, '2026-12', 'Newest month first');

  const onlySketch = filterJournalEntries(allEntries, {
    kind: 'all',
    query: '',
    tag: '',
    hasSketch: true,
  });
  assertEqual(onlySketch.length, 1, 'Has sketch filter narrows to 1');
  assertEqual(onlySketch[0].id, 'journal-sketch', 'Sketch entry matched');

  const queryMatched = filterJournalEntries(allEntries, {
    kind: 'dream',
    query: 'lighthouse',
    tag: 'water',
    hasSketch: false,
  });
  assertEqual(queryMatched.length, 1, 'Dream + tag + query filter matches');

  // 4. Morning window check (standard & overnight)
  assertEqual(isHourInMorningWindow(7, 5, 11), true, '7am inside 5..11');
  assertEqual(isHourInMorningWindow(11, 5, 11), false, '11am exclusive of 5..11');
  assertEqual(isHourInMorningWindow(1, 22, 6), true, '1am inside 22..6 wrap');

  // 5. Hash routes & searchAllItems
  const parsedJournal = parseHashRoute('#/journal/jrn-123');
  assertEqual(parsedJournal.view, 'journal', 'Parses #/journal route');
  assertEqual(parsedJournal.journalId, 'jrn-123', 'Parses journal entry ID');
  assertEqual(
    formatHashRoute('journal', 'jrn-123'),
    '#/journal/jrn-123',
    'Formats journal route cleanly'
  );

  const searchGroups = searchAllItems([sketchDream], 'station', 5);
  assertEqual(searchGroups.length, 1, 'searchAllItems finds journal_entry');
  assertEqual(searchGroups[0].type, 'journal_entry', 'Search group is journal_entry');

}

describe('journalHelpers', () => {
  test('passcode hashing, meaningful draft guard, filters, morning window, routes, and search', async () => {
    await runTests();
  });
});
