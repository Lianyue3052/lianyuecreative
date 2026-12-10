import type { FilmGrammarEntry } from '../types/theme.ts';
import type {
  NoteItemData,
  RoadmapItemData,
  RoadmapPlacement,
  RoadmapStage,
  SkillFunction,
  SkillItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  SKILL_FUNCTIONS,
  createBlankRoadmapItem,
  createBlankSkillItem,
  createRoadmapEntry,
  createRoadmapStage,
  isRoadmapItem,
  isSkillItem,
} from './skillRoadmapHelpers.ts';

const PRESERVED_UPPERCASE_TOKENS = new Set([
  'AI',
  'UI',
  'UX',
  '2D',
  '3D',
  'AR',
  'VR',
  'XR',
  'CGI',
  'VFX',
  'SFX',
  'FPS',
  'HDR',
  'LUT',
  'RGB',
  'CMYK',
  'API',
  'CSS',
  'HTML',
  'SQL',
  'JSON',
  'LLM',
  'TTS',
  'DAW',
]);

const IGNORED_TABLE_HEADING_KEYWORDS = [
  'proficiency scale',
  'learning cycle',
  'scorecard',
  'reviews',
  'review cadence',
  'tool index',
  'current focus',
];

const IGNORED_TABLE_FIRST_HEADERS = new Set([
  'level',
  'stage',
  'phase',
  'week',
  'month',
  'quarter',
  'metric',
  'criterion',
  'criteria',
  'tool',
  'category',
  'status',
  'focus',
  'date',
  'review',
]);

export function cleanCellText(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\\\|/g, '|')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeHeadingToSentenceCase(raw: string): string {
  let text = cleanCellText(raw).replace(/^#+\s*/, '').trim();
  // Strip leading numbering and dashes/dots/em-dashes/colons, e.g. "01 — " or "1.1 "
  text = text.replace(/^(?:\d+(?:\.\d+)*)\s*(?:[-–—.:)]\s*)*/g, '').trim();
  // Strip stray leading punctuation/dashes
  text = text.replace(/^[-–—.:)]+\s*/, '').trim();
  if (!text) return '';

  // Replace standalone '&' with 'and' for natural prose headings
  text = text.replace(/\s*&\s*/g, ' and ').replace(/\s+/g, ' ').trim();

  const words = text.split(' ');
  const normalizedWords = words.map((word, idx) => {
    const cleanAlpha = word.replace(/[^A-Za-z0-9]/g, '');
    if (
      PRESERVED_UPPERCASE_TOKENS.has(cleanAlpha.toUpperCase()) &&
      (word === word.toUpperCase() || cleanAlpha.toUpperCase() === 'AI')
    ) {
      // Preserve e.g. AI, UI, UX, 3D, VFX cleanly
      return word.replace(cleanAlpha, cleanAlpha.toUpperCase());
    }
    const lower = word.toLowerCase();
    if (idx === 0) {
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    }
    return lower;
  });

  const joined = normalizedWords.join(' ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

export function extractSkillFunctionFromH1(rawH1: string): SkillFunction {
  const normalized = normalizeHeadingToSentenceCase(rawH1);
  if (!normalized) return '';
  for (const fn of SKILL_FUNCTIONS) {
    const lowerNorm = normalized.toLowerCase();
    const lowerFn = fn.toLowerCase();
    if (
      lowerNorm === lowerFn ||
      lowerNorm.startsWith(`${lowerFn} `) ||
      lowerNorm.startsWith(`${lowerFn}:`)
    ) {
      return fn;
    }
  }
  return '';
}

export function splitToolsList(raw: string): string[] {
  const cleaned = cleanCellText(raw);
  if (!cleaned) return [];
  if (/^(?:-|—|–|none|n\/a|na)$/i.test(cleaned)) return [];

  const parts = cleaned.split(',');
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    const item = p.trim();
    if (!item || /^(?:-|—|–|none|n\/a)$/i.test(item)) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function mergeToolsWithoutDuplicates(
  existing: string[],
  incoming: string[]
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of [...existing, ...incoming]) {
    const trimmed = t.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function parseYamlFrontMatter(markdown: string): {
  frontMatter: Record<string, string>;
  body: string;
} {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!match) {
    return { frontMatter: {}, body: normalized };
  }
  const frontMatter: Record<string, string> = {};
  for (const line of match[1].split('\n')) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    let value = line.slice(colonIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) {
      frontMatter[key] = value;
    }
  }
  return { frontMatter, body: normalized.slice(match[0].length) };
}

function splitMarkdownTableRow(line: string): string[] {
  let working = line.trim();
  if (working.startsWith('|')) working = working.slice(1);
  if (working.endsWith('|')) working = working.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < working.length; i++) {
    const ch = working[i];
    if (ch === '\\' && working[i + 1] === '|') {
      current += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function isMarkdownTableSeparatorRow(cells: string[]): boolean {
  if (cells.length === 0) return false;
  return cells.every((c) => /^:?-{2,}:?$/.test(c.trim()));
}

interface ParsedMarkdownTable {
  h1: string;
  h2: string;
  h3: string;
  headers: string[];
  rows: string[][];
  rawMarkdown: string;
}

function extractTablesFromMarkdownBody(body: string): ParsedMarkdownTable[] {
  const lines = body.split('\n');
  const tables: ParsedMarkdownTable[] = [];

  let currentH1 = '';
  let currentH2 = '';
  let currentH3 = '';
  let inCodeFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^(```|~~~)/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    if (/^#\s+/.test(trimmed)) {
      currentH1 = trimmed.replace(/^#\s+/, '').trim();
      currentH2 = '';
      currentH3 = '';
      continue;
    }
    if (/^##\s+/.test(trimmed)) {
      currentH2 = trimmed.replace(/^##\s+/, '').trim();
      currentH3 = '';
      continue;
    }
    if (/^#{3,4}\s+/.test(trimmed)) {
      currentH3 = trimmed.replace(/^#{3,4}\s+/, '').trim();
      continue;
    }

    if (trimmed.includes('|') && i + 1 < lines.length) {
      const nextTrimmed = lines[i + 1].trim();
      if (!nextTrimmed.includes('|')) continue;
      const headerCells = splitMarkdownTableRow(trimmed);
      const sepCells = splitMarkdownTableRow(nextTrimmed);
      if (
        headerCells.length >= 2 &&
        sepCells.length === headerCells.length &&
        isMarkdownTableSeparatorRow(sepCells)
      ) {
        const rawLines: string[] = [trimmed, nextTrimmed];
        const rows: string[][] = [];
        let j = i + 2;
        while (j < lines.length) {
          const rowTrimmed = lines[j].trim();
          if (!rowTrimmed || !rowTrimmed.includes('|')) break;
          const rowCells = splitMarkdownTableRow(rowTrimmed);
          if (rowCells.length === 0) break;
          // Pad or trim to header length
          const normalizedRow = headerCells.map((_, idx) => rowCells[idx] ?? '');
          rows.push(normalizedRow);
          rawLines.push(rowTrimmed);
          j += 1;
        }

        tables.push({
          h1: currentH1,
          h2: currentH2,
          h3: currentH3,
          headers: headerCells.map((h) => cleanCellText(h)),
          rows,
          rawMarkdown: rawLines.join('\n'),
        });

        i = j - 1;
      }
    }
  }

  return tables;
}

function classifyFilmGrammarTable(
  table: ParsedMarkdownTable
): 'shot_sizes' | 'camera_angles' | 'camera_movements' | 'other_film_grammar' | null {
  const hLower = table.headers.map((h) => h.toLowerCase().trim());
  const ctx = `${table.h1} ${table.h2} ${table.h3}`.toLowerCase();

  // Shot sizes: (Abbreviation, Term, Typical use) or (Term, Meaning) under shot size(s)
  if (
    hLower.length === 3 &&
    hLower[0] === 'abbreviation' &&
    hLower[1] === 'term' &&
    (hLower[2] === 'typical use' || hLower[2] === 'meaning')
  ) {
    return 'shot_sizes';
  }
  if (
    ctx.includes('shot size') &&
    hLower.length >= 2 &&
    ((hLower[0] === 'term' && (hLower[1] === 'meaning' || hLower[1] === 'typical use')) ||
      (hLower[0] === 'abbreviation' && hLower[1] === 'term'))
  ) {
    return 'shot_sizes';
  }

  // Camera angles: Technique and Meaning under Camera Angles
  if (
    ctx.includes('camera angle') &&
    hLower.length >= 2 &&
    hLower[0] === 'technique' &&
    hLower[1] === 'meaning'
  ) {
    return 'camera_angles';
  }

  // Camera movements: under Camera Movement OR header Camera technique
  if (
    hLower[0] === 'camera technique' ||
    (ctx.includes('camera movement') &&
      hLower.length >= 2 &&
      (hLower[0] === 'technique' || hLower[0] === 'movement') &&
      hLower[1] === 'meaning')
  ) {
    return 'camera_movements';
  }

  // Any other film grammar section table that isn't a 3-column Skill/Subject/Knowledge area table
  if (ctx.includes('film grammar')) {
    return 'other_film_grammar';
  }

  return null;
}

function shouldIgnoreNonSkillTable(table: ParsedMarkdownTable): boolean {
  const hLower = table.headers.map((h) => h.toLowerCase().trim());
  const ctx = `${table.h1} ${table.h2} ${table.h3}`.toLowerCase();
  if (IGNORED_TABLE_HEADING_KEYWORDS.some((kw) => ctx.includes(kw))) {
    return true;
  }
  if (table.headers.length !== 3) return true;
  const first = hLower[0];
  if (IGNORED_TABLE_FIRST_HEADERS.has(first)) return true;
  return (
    first !== 'skill' && first !== 'subject' && first !== 'knowledge area'
  );
}

export interface ParsedSkillCandidate {
  title: string;
  summary: string;
  tools: string[];
  function: SkillFunction;
  discipline: string;
  group: string;
}

export interface SkillImportPreview {
  fileNames: string[];
  /** Total unique skills in this import batch (mergedCount + newCount) */
  totalFoundSkills: number;
  /** Number of imported skills that matched and enriched already-existing skills */
  mergedCount: number;
  /** Number of brand-new unique skills to create */
  newCount: number;
  /** Duplicate skill rows consolidated across rows/files within this import */
  withinBatchCombinedCount: number;
  resolvedSkills: WorkspaceItem<SkillItemData>[];
  filmGrammarMarkdown: string;
  filmShotSizes: FilmGrammarEntry[];
  filmCameraAngles: FilmGrammarEntry[];
  filmCameraMovements: FilmGrammarEntry[];
  seedRoadmapPreviewTitles: string[];
  previewLabel: string;
}

export interface SeedRoadmapSpec {
  title: string;
  summary: string;
  stages: {
    title: string;
    items: { title: string; placement: RoadmapPlacement }[];
  }[];
}

const AI_CINEMATIC_DRAMA_SEED: SeedRoadmapSpec = {
  title: 'AI cinematic drama',
  summary:
    'End-to-end learning path from visual grammar and story structure to AI cinematic production and finishing.',
  stages: [
    {
      title: 'Understand',
      items: [
        { title: 'Film language and grammar', placement: 'main' },
        { title: 'Story structure', placement: 'main' },
      ],
    },
    {
      title: 'Imagine',
      items: [
        { title: 'Screenwriting', placement: 'main' },
        { title: 'Character development', placement: 'main' },
        { title: 'Dialogue writing', placement: 'main' },
        { title: 'Worldbuilding', placement: 'right' },
      ],
    },
    {
      title: 'Design',
      items: [
        { title: 'Storyboarding', placement: 'main' },
        { title: 'Shot composition', placement: 'main' },
        { title: 'Camera movement', placement: 'main' },
        { title: 'Character consistency', placement: 'main' },
      ],
    },
    {
      title: 'Produce',
      items: [
        { title: 'AI image generation', placement: 'main' },
        { title: 'AI storyboarding', placement: 'main' },
        { title: 'AI shot design', placement: 'main' },
        { title: 'AI video generation', placement: 'main' },
        { title: 'Scene continuity', placement: 'main' },
        { title: 'AI voice and dialogue', placement: 'main' },
      ],
    },
    {
      title: 'Deliver',
      items: [
        { title: 'Sound mixing', placement: 'main' },
        { title: 'Narrative editing', placement: 'main' },
        { title: 'Color grading', placement: 'right' },
        { title: 'AI post-production', placement: 'main' },
        { title: 'AI production pipelines', placement: 'main' },
      ],
    },
  ],
};

function normalizeSkillLookupKey(rawTitle: string): string {
  return rawTitle
    .trim()
    .toLowerCase()
    .replace(/\s*&\s*/g, ' and ')
    .replace(/\s+/g, ' ');
}

export function previewSkillMarkdownImport(
  files: { name: string; content: string }[],
  existingItems: WorkspaceItem[]
): SkillImportPreview {
  const existingSkills = existingItems.filter(
    (i): i is WorkspaceItem<SkillItemData> =>
      isSkillItem(i) && i.archivedAt === null
  );

  // Build map keyed by exact lowercase trimmed title
  const workingSkillMap = new Map<string, WorkspaceItem<SkillItemData>>();
  const preExistingKeys = new Set<string>();
  for (const s of existingSkills) {
    const key = s.title.trim().toLowerCase();
    if (!workingSkillMap.has(key)) {
      workingSkillMap.set(key, {
        ...s,
        data: { ...s.data, tools: [...(s.data.tools ?? [])] },
      });
      preExistingKeys.add(key);
    }
  }

  const batchMergedExistingKeys = new Set<string>();
  const batchNewKeys = new Set<string>();
  let withinBatchCombinedCount = 0;

  const shotSizes: FilmGrammarEntry[] = [];
  const cameraAngles: FilmGrammarEntry[] = [];
  const cameraMovements: FilmGrammarEntry[] = [];
  const filmGrammarSections: string[] = [];

  // Process master-taxonomy files first, alternative-taxonomy second (stable, deterministic)
  const parsedFiles = files.map((f) => {
    const { frontMatter, body } = parseYamlFrontMatter(f.content);
    const tables = extractTablesFromMarkdownBody(body);
    let docType = (frontMatter.type ?? '').toLowerCase().trim();
    if (docType !== 'master-taxonomy' && docType !== 'alternative-taxonomy') {
      // Infer from H1 headings if front matter wasn't specified
      const hasFnH1 = tables.some((t) => Boolean(extractSkillFunctionFromH1(t.h1)));
      docType = hasFnH1 ? 'alternative-taxonomy' : 'master-taxonomy';
    }
    return { name: f.name, docType, tables };
  });

  parsedFiles.sort((a, b) => {
    if (a.docType === b.docType) return 0;
    return a.docType === 'master-taxonomy' ? -1 : 1;
  });

  const now = Date.now();
  let seq = 0;

  for (const file of parsedFiles) {
    for (const table of file.tables) {
      // 1. Film grammar classification first
      const fgKind = classifyFilmGrammarTable(table);
      if (fgKind) {
        const headingParts = [table.h2, table.h3]
          .filter(Boolean)
          .map((h) => normalizeHeadingToSentenceCase(h));
        const sectionHeading =
          headingParts[headingParts.length - 1] ||
          normalizeHeadingToSentenceCase(table.h1) ||
          'Film grammar';
        filmGrammarSections.push(`## ${sectionHeading}\n\n${table.rawMarkdown}`);

        for (const row of table.rows) {
          if (fgKind === 'shot_sizes') {
            if (table.headers[0]?.toLowerCase() === 'abbreviation') {
              const code = cleanCellText(row[0] ?? '');
              const term = cleanCellText(row[1] ?? '');
              const meaning = cleanCellText(row[2] ?? '');
              if (term || code) shotSizes.push({ code, term, meaning });
            } else {
              const term = cleanCellText(row[0] ?? '');
              const meaning = cleanCellText(row[1] ?? '');
              if (term) shotSizes.push({ term, meaning });
            }
          } else if (fgKind === 'camera_angles') {
            const term = cleanCellText(row[0] ?? '');
            const meaning = cleanCellText(row[1] ?? '');
            if (term) cameraAngles.push({ term, meaning });
          } else if (fgKind === 'camera_movements') {
            const term = cleanCellText(row[0] ?? '');
            const meaning = cleanCellText(row[1] ?? '');
            if (term) cameraMovements.push({ term, meaning });
          }
        }
        continue;
      }

      // 2. Skip ignored or non-matching tables
      if (shouldIgnoreNonSkillTable(table)) {
        continue;
      }

      // 3. Extract skills
      const fnValue: SkillFunction =
        file.docType === 'alternative-taxonomy'
          ? extractSkillFunctionFromH1(table.h1)
          : '';
      const disciplineValue =
        file.docType === 'master-taxonomy'
          ? normalizeHeadingToSentenceCase(table.h1)
          : '';
      const groupValue = table.h2
        ? normalizeHeadingToSentenceCase(table.h2)
        : '';

      for (const row of table.rows) {
        const title = cleanCellText(row[0] ?? '');
        if (!title) continue;
        const summary = cleanCellText(row[1] ?? '');
        const tools = splitToolsList(row[2] ?? '');

        const key = title.toLowerCase();
        const existing = workingSkillMap.get(key);

        if (existing) {
          if (preExistingKeys.has(key)) {
            if (!batchMergedExistingKeys.has(key)) {
              batchMergedExistingKeys.add(key);
            } else {
              withinBatchCombinedCount += 1;
            }
          } else {
            withinBatchCombinedCount += 1;
          }

          workingSkillMap.set(key, {
            ...existing,
            updatedAt: now,
            data: {
              ...existing.data,
              function: existing.data.function || fnValue,
              discipline: existing.data.discipline || disciplineValue,
              group: existing.data.group || groupValue,
              summary: existing.data.summary || summary,
              tools: mergeToolsWithoutDuplicates(existing.data.tools ?? [], tools),
            },
          });
        } else {
          seq += 1;
          batchNewKeys.add(key);
          const created = createBlankSkillItem(title, {
            id: `skill-${now.toString(36)}-${seq.toString(36)}`,
            summary,
            function: fnValue,
            discipline: disciplineValue,
            group: groupValue,
            tools,
          });
          workingSkillMap.set(key, created);
        }
      }
    }
  }

  const mergedCount = batchMergedExistingKeys.size;
  const newCount = batchNewKeys.size;
  const totalFoundSkills = mergedCount + newCount;

  const filmGrammarMarkdown =
    filmGrammarSections.length > 0
      ? `# Film grammar\n\n${filmGrammarSections.join('\n\n')}`
      : '';

  const seedRoadmapPreviewTitles: string[] = [];
  const existingRoadmaps = existingItems.filter(
    (i): i is WorkspaceItem<RoadmapItemData> =>
      isRoadmapItem(i) && i.archivedAt === null
  );
  const existingRoadmapTitleKeys = new Set(
    existingRoadmaps.map((r) => r.title.trim().toLowerCase())
  );
  if (!existingRoadmapTitleKeys.has('ai cinematic drama')) {
    seedRoadmapPreviewTitles.push('AI cinematic drama');
  }
  if (!existingRoadmapTitleKeys.has('motion design')) {
    seedRoadmapPreviewTitles.push('Motion design');
  }
  if (!existingRoadmapTitleKeys.has('creative strategist')) {
    seedRoadmapPreviewTitles.push('Creative strategist');
  }

  let previewLabel = `Found ${totalFoundSkills} ${
    totalFoundSkills === 1 ? 'skill' : 'skills'
  }: ${mergedCount} merged, ${newCount} new`;
  if (withinBatchCombinedCount > 0) {
    previewLabel += ` (${withinBatchCombinedCount} duplicate ${
      withinBatchCombinedCount === 1 ? 'row' : 'rows'
    } combined)`;
  }

  return {
    fileNames: files.map((f) => f.name),
    totalFoundSkills,
    mergedCount,
    newCount,
    withinBatchCombinedCount,
    resolvedSkills: Array.from(workingSkillMap.values()),
    filmGrammarMarkdown,
    filmShotSizes: shotSizes,
    filmCameraAngles: cameraAngles,
    filmCameraMovements: cameraMovements,
    seedRoadmapPreviewTitles,
    previewLabel,
  };
}

export interface AppliedSkillMarkdownImport {
  nextExtraItems: WorkspaceItem[];
  filmShotSizes?: FilmGrammarEntry[];
  filmCameraAngles?: FilmGrammarEntry[];
  filmCameraMovements?: FilmGrammarEntry[];
  createdRoadmaps: string[];
  filmGrammarNoteUpdated: boolean;
}

export function applySkillMarkdownImport(
  preview: SkillImportPreview,
  currentExtraItems: WorkspaceItem[]
): AppliedSkillMarkdownImport {
  const now = Date.now();
  const resolvedById = new Map(preview.resolvedSkills.map((s) => [s.id, s]));

  // Keep all non-skill items untouched, replace updated/merged skills in-place and prepend newly created skills
  const nonSkillItems = currentExtraItems.filter(
    (item) => !(isSkillItem(item) && item.archivedAt === null)
  );
  const existingActiveSkillIds = new Set(
    currentExtraItems
      .filter((item) => isSkillItem(item) && item.archivedAt === null)
      .map((item) => item.id)
  );
  const orderedSkills: WorkspaceItem<SkillItemData>[] = [
    ...preview.resolvedSkills.filter((s) => !existingActiveSkillIds.has(s.id)),
    ...preview.resolvedSkills.filter((s) => existingActiveSkillIds.has(s.id)),
  ];

  // Lookup map by exact lowercase AND '&' -> 'and' normalized title
  const skillLookup = new Map<string, WorkspaceItem<SkillItemData>>();
  for (const s of orderedSkills) {
    const exactKey = s.title.trim().toLowerCase();
    const looseKey = normalizeSkillLookupKey(s.title);
    if (!skillLookup.has(exactKey)) skillLookup.set(exactKey, s);
    if (!skillLookup.has(looseKey)) skillLookup.set(looseKey, s);
  }

  let nextExtra: WorkspaceItem[] = [...nonSkillItems, ...orderedSkills];

  // Save/update "Film grammar" note if any film grammar tables were extracted
  let filmGrammarNoteUpdated = false;
  if (preview.filmGrammarMarkdown) {
    const existingNoteIdx = nextExtra.findIndex(
      (i) =>
        i.type === 'note' &&
        i.archivedAt === null &&
        i.title.trim().toLowerCase() === 'film grammar'
    );
    if (existingNoteIdx >= 0) {
      const existingNote = nextExtra[existingNoteIdx] as WorkspaceItem<NoteItemData>;
      nextExtra[existingNoteIdx] = {
        ...existingNote,
        body: preview.filmGrammarMarkdown,
        updatedAt: now,
      };
    } else {
      const noteItem: WorkspaceItem<NoteItemData> = {
        id: `note-${now.toString(36)}-fg`,
        type: 'note',
        title: 'Film grammar',
        body: preview.filmGrammarMarkdown,
        tags: ['film-grammar'],
        links: [],
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        data: { kind: 'note' },
      };
      nextExtra = [noteItem, ...nextExtra];
    }
    filmGrammarNoteUpdated = true;
  }

  // Seed roadmaps ("AI cinematic drama", "Motion design", "Creative strategist") if not already present
  const existingRoadmapTitleKeys = new Set(
    nextExtra
      .filter((i) => isRoadmapItem(i) && i.archivedAt === null)
      .map((i) => i.title.trim().toLowerCase())
  );

  const createdRoadmaps: string[] = [];

  if (!existingRoadmapTitleKeys.has('ai cinematic drama')) {
    const stages: RoadmapStage[] = [];
    for (const stageSpec of AI_CINEMATIC_DRAMA_SEED.stages) {
      const stage = createRoadmapStage(stageSpec.title);
      for (const specItem of stageSpec.items) {
        const matched =
          skillLookup.get(specItem.title.trim().toLowerCase()) ??
          skillLookup.get(normalizeSkillLookupKey(specItem.title));
        if (matched && resolvedById.has(matched.id)) {
          stage.entries.push(createRoadmapEntry(matched.id, specItem.placement));
        }
      }
      if (stage.entries.length > 0) {
        stages.push(stage);
      }
    }
    const seedRoadmap = createBlankRoadmapItem(AI_CINEMATIC_DRAMA_SEED.title, {
      id: `roadmap-${now.toString(36)}-acd`,
      summary: AI_CINEMATIC_DRAMA_SEED.summary,
      stages,
    });
    nextExtra = [seedRoadmap, ...nextExtra];
    createdRoadmaps.push(seedRoadmap.title);
  }

  if (!existingRoadmapTitleKeys.has('motion design')) {
    const motionRoadmap = createBlankRoadmapItem('Motion design', {
      id: `roadmap-${now.toString(36)}-md`,
      summary: '',
      stages: [],
    });
    nextExtra = [motionRoadmap, ...nextExtra];
    createdRoadmaps.push('Motion design');
  }

  if (!existingRoadmapTitleKeys.has('creative strategist')) {
    const strategistRoadmap = createBlankRoadmapItem('Creative strategist', {
      id: `roadmap-${now.toString(36)}-cs`,
      summary: '',
      stages: [],
    });
    nextExtra = [strategistRoadmap, ...nextExtra];
    createdRoadmaps.push('Creative strategist');
  }

  return {
    nextExtraItems: nextExtra,
    ...(preview.filmShotSizes.length > 0
      ? { filmShotSizes: preview.filmShotSizes }
      : {}),
    ...(preview.filmCameraAngles.length > 0
      ? { filmCameraAngles: preview.filmCameraAngles }
      : {}),
    ...(preview.filmCameraMovements.length > 0
      ? { filmCameraMovements: preview.filmCameraMovements }
      : {}),
    createdRoadmaps,
    filmGrammarNoteUpdated,
  };
}
