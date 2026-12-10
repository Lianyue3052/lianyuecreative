export type FountainElementType =
  | 'scene_heading'
  | 'action'
  | 'character'
  | 'dialogue'
  | 'parenthetical'
  | 'transition'
  | 'centered'
  | 'note'
  | 'section'
  | 'synopsis'
  | 'page_break'
  | 'blank';

export interface FountainTitlePage {
  title?: string;
  credit?: string;
  author?: string;
  draftDate?: string;
  contact?: string;
  copyright?: string;
  extras: Record<string, string>;
}

export interface FountainLine {
  lineIndex: number;
  raw: string;
  text: string;
  type: FountainElementType;
  forced?: boolean;
  sceneIndex?: number;
  characterName?: string;
}

export interface FountainScene {
  index: number;
  sceneNumber: number;
  heading: string;
  lineIndex: number;
  endLineIndex: number;
  lineCount: number;
}

export interface FountainCharacterStat {
  name: string;
  dialogueLines: number;
  cues: number;
}

export interface ParsedFountainDocument {
  titlePage: FountainTitlePage | null;
  bodyStartLine: number;
  lines: FountainLine[];
  scenes: FountainScene[];
  characters: FountainCharacterStat[];
}

export type ScreenplayPaperSize = 'letter' | 'a4';

export interface PaginateFountainOptions {
  paperSize?: ScreenplayPaperSize;
  linesPerPage?: number;
  dialogueWidthIn?: number;
  minutesPerPage?: number;
}

export interface PaginatedScriptLine {
  id: string;
  type:
    | 'scene_heading'
    | 'action'
    | 'character'
    | 'dialogue'
    | 'parenthetical'
    | 'transition'
    | 'centered'
    | 'more'
    | 'blank';
  text: string;
  sourceLineIndex: number;
  sceneIndex?: number;
}

export interface PaginatedScriptPage {
  pageNumber: number;
  showPageNumber: boolean;
  lines: PaginatedScriptLine[];
}

export interface PaginatedSceneMeta {
  index: number;
  sceneNumber: number;
  heading: string;
  lineIndex: number;
  pageNumber: number;
  estimatedMinutes: number;
}

export interface PaginatedScreenplayResult {
  paperSize: ScreenplayPaperSize;
  linesPerPage: number;
  pageCount: number;
  estimatedMinutes: number;
  pages: PaginatedScriptPage[];
  scenes: PaginatedSceneMeta[];
}

const SCENE_HEADING_PREFIX_RE = /^(INT\.?\/EXT|INT|EXT|I\/E|EST)([.\s/\-]|$)/i;
const TITLE_KEY_RE = /^([A-Za-z][A-Za-z0-9 _-]{0,30}):\s*(.*)$/;
const CHAR_EXTENSION_RE = /\s*\([^)]*\)\s*$/g;

export function normalizeCharacterDisplayName(rawCue: string): string {
  let clean = rawCue.trim();
  if (clean.startsWith('@')) {
    clean = clean.slice(1).trim();
  }
  clean = clean.replace(/\^\s*$/, '').trim();
  clean = clean.replace(CHAR_EXTENSION_RE, '').trim();
  return clean.toUpperCase();
}

function hasLetters(text: string): boolean {
  return /[A-Za-z]/.test(text);
}

function isAllUppercase(text: string): boolean {
  const withoutParens = text.replace(/\([^)]*\)/g, '');
  if (!hasLetters(withoutParens)) return false;
  return !/[a-z]/.test(withoutParens);
}

export function extractTitlePage(rawLines: string[]): {
  titlePage: FountainTitlePage | null;
  bodyStartLine: number;
} {
  if (rawLines.length === 0) {
    return { titlePage: null, bodyStartLine: 0 };
  }
  const firstMatch = rawLines[0].match(TITLE_KEY_RE);
  if (!firstMatch) {
    return { titlePage: null, bodyStartLine: 0 };
  }
  const firstKey = firstMatch[1].trim().toLowerCase();
  const knownKeys = new Set([
    'title',
    'credit',
    'author',
    'authors',
    'source',
    'draft date',
    'date',
    'contact',
    'copyright',
    'notes',
  ]);
  if (!knownKeys.has(firstKey)) {
    return { titlePage: null, bodyStartLine: 0 };
  }

  const titlePage: FountainTitlePage = { extras: {} };
  let currentKey = firstKey;
  let i = 0;

  const appendValue = (key: string, val: string) => {
    const cleanVal = val.trim();
    if (!cleanVal) return;
    if (key === 'title') {
      titlePage.title = titlePage.title ? `${titlePage.title}\n${cleanVal}` : cleanVal;
    } else if (key === 'credit') {
      titlePage.credit = titlePage.credit ? `${titlePage.credit}\n${cleanVal}` : cleanVal;
    } else if (key === 'author' || key === 'authors') {
      titlePage.author = titlePage.author ? `${titlePage.author}\n${cleanVal}` : cleanVal;
    } else if (key === 'draft date' || key === 'date') {
      titlePage.draftDate = titlePage.draftDate
        ? `${titlePage.draftDate}\n${cleanVal}`
        : cleanVal;
    } else if (key === 'contact') {
      titlePage.contact = titlePage.contact ? `${titlePage.contact}\n${cleanVal}` : cleanVal;
    } else if (key === 'copyright') {
      titlePage.copyright = titlePage.copyright
        ? `${titlePage.copyright}\n${cleanVal}`
        : cleanVal;
    } else {
      titlePage.extras[key] = titlePage.extras[key]
        ? `${titlePage.extras[key]}\n${cleanVal}`
        : cleanVal;
    }
  };

  while (i < rawLines.length) {
    const line = rawLines[i];
    if (line.trim() === '') {
      i += 1;
      break;
    }
    const keyMatch = line.match(TITLE_KEY_RE);
    if (keyMatch) {
      currentKey = keyMatch[1].trim().toLowerCase();
      appendValue(currentKey, keyMatch[2]);
    } else if (/^(\t| {3,})/.test(line)) {
      appendValue(currentKey, line);
    } else {
      // Not actually a title page block if plain prose starts immediately
      return { titlePage: null, bodyStartLine: 0 };
    }
    i += 1;
  }

  // Skip additional blank lines between title page and first line
  while (i < rawLines.length && rawLines[i].trim() === '') {
    i += 1;
  }

  return { titlePage, bodyStartLine: i };
}

export function stripInlineBoneyardNotes(text: string): string {
  return text.replace(/\[\[[\s\S]*?\]\]/g, '').replace(/\s{2,}/g, ' ').trim();
}

export function parseFountainDocument(
  rawText: string,
  options?: { parseTitlePage?: boolean }
): ParsedFountainDocument {
  const normalized = (rawText ?? '').replace(/\r\n?/g, '\n');
  const rawLines = normalized.split('\n');

  let titlePage: FountainTitlePage | null = null;
  let bodyStartLine = 0;

  if (options?.parseTitlePage !== false) {
    const extracted = extractTitlePage(rawLines);
    titlePage = extracted.titlePage;
    bodyStartLine = extracted.bodyStartLine;
  }

  const bodyRawLines = rawLines.slice(bodyStartLine);
  const lines: FountainLine[] = [];
  let inBoneyard = false;
  let inDialogueBlock = false;
  let currentSpeaker = '';

  const isLineBlank = (idx: number): boolean => {
    if (idx < 0 || idx >= bodyRawLines.length) return true;
    return bodyRawLines[idx].trim() === '';
  };

  for (let idx = 0; idx < bodyRawLines.length; idx++) {
    const raw = bodyRawLines[idx];
    const trimmed = raw.trim();

    if (inBoneyard) {
      lines.push({
        lineIndex: idx,
        raw,
        text: trimmed,
        type: 'note',
      });
      if (trimmed.includes(']]')) {
        inBoneyard = false;
      }
      continue;
    }

    if (trimmed === '') {
      inDialogueBlock = false;
      currentSpeaker = '';
      lines.push({
        lineIndex: idx,
        raw,
        text: '',
        type: 'blank',
      });
      continue;
    }

    // Standalone or multi-line boneyard [[note]]
    if (trimmed.startsWith('[[')) {
      lines.push({
        lineIndex: idx,
        raw,
        text: trimmed,
        type: 'note',
      });
      if (!trimmed.endsWith(']]')) {
        inBoneyard = true;
      }
      continue;
    }

    // Explicit page break ===
    if (/^={3,}$/.test(trimmed)) {
      inDialogueBlock = false;
      currentSpeaker = '';
      lines.push({
        lineIndex: idx,
        raw,
        text: trimmed,
        type: 'page_break',
      });
      continue;
    }

    // Section # ...
    if (/^#{1,6}\s*/.test(trimmed)) {
      inDialogueBlock = false;
      currentSpeaker = '';
      lines.push({
        lineIndex: idx,
        raw,
        text: trimmed.replace(/^#{1,6}\s*/, ''),
        type: 'section',
      });
      continue;
    }

    // Synopsis = ...
    if (/^=\s*/.test(trimmed)) {
      inDialogueBlock = false;
      currentSpeaker = '';
      lines.push({
        lineIndex: idx,
        raw,
        text: trimmed.replace(/^=\s*/, ''),
        type: 'synopsis',
      });
      continue;
    }

    // Centered > ... <
    if (trimmed.startsWith('>') && trimmed.endsWith('<') && trimmed.length >= 2) {
      inDialogueBlock = false;
      currentSpeaker = '';
      lines.push({
        lineIndex: idx,
        raw,
        text: trimmed.slice(1, -1).trim(),
        type: 'centered',
        forced: true,
      });
      continue;
    }

    // Forced action !...
    if (trimmed.startsWith('!')) {
      inDialogueBlock = false;
      currentSpeaker = '';
      lines.push({
        lineIndex: idx,
        raw,
        text: trimmed.slice(1).trimStart(),
        type: 'action',
        forced: true,
      });
      continue;
    }

    // Forced transition >...
    if (trimmed.startsWith('>')) {
      inDialogueBlock = false;
      currentSpeaker = '';
      lines.push({
        lineIndex: idx,
        raw,
        text: trimmed.slice(1).trimStart(),
        type: 'transition',
        forced: true,
      });
      continue;
    }

    // Forced scene heading .SOMETHING
    if (/^\.[^.]/.test(trimmed)) {
      inDialogueBlock = false;
      currentSpeaker = '';
      lines.push({
        lineIndex: idx,
        raw,
        text: trimmed.slice(1).trim(),
        type: 'scene_heading',
        forced: true,
      });
      continue;
    }

    // Forced character @CHARACTER
    if (trimmed.startsWith('@')) {
      const charText = trimmed.slice(1).trim();
      inDialogueBlock = true;
      currentSpeaker = normalizeCharacterDisplayName(charText);
      lines.push({
        lineIndex: idx,
        raw,
        text: charText,
        type: 'character',
        forced: true,
        characterName: currentSpeaker,
      });
      continue;
    }

    // Dialogue block continuation
    if (inDialogueBlock) {
      if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
        lines.push({
          lineIndex: idx,
          raw,
          text: trimmed,
          type: 'parenthetical',
          characterName: currentSpeaker,
        });
      } else {
        lines.push({
          lineIndex: idx,
          raw,
          text: trimmed,
          type: 'dialogue',
          characterName: currentSpeaker,
        });
      }
      continue;
    }

    const prevBlank = isLineBlank(idx - 1);
    const nextBlank = isLineBlank(idx + 1);

    // Scene heading: preceded by blank line & matches INT./EXT./EST./I/E
    if (prevBlank && SCENE_HEADING_PREFIX_RE.test(trimmed)) {
      inDialogueBlock = false;
      currentSpeaker = '';
      lines.push({
        lineIndex: idx,
        raw,
        text: trimmed,
        type: 'scene_heading',
      });
      continue;
    }

    // Transition: uppercase line ending with TO: surrounded by blank lines
    if (
      prevBlank &&
      nextBlank &&
      isAllUppercase(trimmed) &&
      trimmed.endsWith('TO:')
    ) {
      inDialogueBlock = false;
      currentSpeaker = '';
      lines.push({
        lineIndex: idx,
        raw,
        text: trimmed,
        type: 'transition',
      });
      continue;
    }

    // Character cue: preceded by blank, followed by non-blank, uppercase
    if (prevBlank && !nextBlank && isAllUppercase(trimmed)) {
      const cleanCue = trimmed.replace(/\^\s*$/, '').trim();
      inDialogueBlock = true;
      currentSpeaker = normalizeCharacterDisplayName(cleanCue);
      lines.push({
        lineIndex: idx,
        raw,
        text: cleanCue,
        type: 'character',
        characterName: currentSpeaker,
      });
      continue;
    }

    // Default: Action
    inDialogueBlock = false;
    currentSpeaker = '';
    lines.push({
      lineIndex: idx,
      raw,
      text: raw.trimEnd(),
      type: 'action',
    });
  }

  // Extract scenes
  const scenes: FountainScene[] = [];
  const headingIndices = lines
    .filter((l) => l.type === 'scene_heading')
    .map((l) => l.lineIndex);

  for (let s = 0; s < headingIndices.length; s++) {
    const start = headingIndices[s];
    const nextStart = s + 1 < headingIndices.length ? headingIndices[s + 1] : lines.length;
    let end = nextStart - 1;
    while (end > start && lines[end].type === 'blank') {
      end -= 1;
    }
    const lineObj = lines[start];
    lineObj.sceneIndex = s;
    scenes.push({
      index: s,
      sceneNumber: s + 1,
      heading: lineObj.text,
      lineIndex: start,
      endLineIndex: end,
      lineCount: end - start + 1,
    });
  }

  // Extract character dialogue counts
  const charMap = new Map<string, FountainCharacterStat>();
  for (const line of lines) {
    if (line.type === 'character' && line.characterName) {
      const existing = charMap.get(line.characterName) ?? {
        name: line.characterName,
        dialogueLines: 0,
        cues: 0,
      };
      existing.cues += 1;
      charMap.set(line.characterName, existing);
    } else if (line.type === 'dialogue' && line.characterName) {
      const cleanDialogue = stripInlineBoneyardNotes(line.text);
      if (cleanDialogue) {
        const existing = charMap.get(line.characterName) ?? {
          name: line.characterName,
          dialogueLines: 0,
          cues: 0,
        };
        existing.dialogueLines += 1;
        charMap.set(line.characterName, existing);
      }
    }
  }

  const characters = Array.from(charMap.values()).sort((a, b) => {
    if (b.dialogueLines !== a.dialogueLines) {
      return b.dialogueLines - a.dialogueLines;
    }
    return a.name.localeCompare(b.name);
  });

  return {
    titlePage,
    bodyStartLine,
    lines,
    scenes,
    characters,
  };
}

export function reorderSceneInFountainText(
  bodyText: string,
  fromIndex: number,
  toIndex: number
): string {
  const normalized = (bodyText ?? '').replace(/\r\n?/g, '\n');
  const rawLines = normalized.split('\n');
  const parsed = parseFountainDocument(normalized, { parseTitlePage: false });
  const scenes = parsed.scenes;
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= scenes.length ||
    toIndex >= scenes.length
  ) {
    return normalized;
  }

  const firstSceneStart = scenes[0].lineIndex;
  const preambleLines = rawLines.slice(0, firstSceneStart);
  while (preambleLines.length > 0 && preambleLines[preambleLines.length - 1].trim() === '') {
    preambleLines.pop();
  }

  const sceneBlocks = scenes.map((sc) => rawLines.slice(sc.lineIndex, sc.endLineIndex + 1));
  const [moved] = sceneBlocks.splice(fromIndex, 1);
  sceneBlocks.splice(toIndex, 0, moved);

  const outputParts: string[] = [];
  if (preambleLines.length > 0) {
    outputParts.push(preambleLines.join('\n'));
  }
  for (const block of sceneBlocks) {
    outputParts.push(block.join('\n'));
  }
  return outputParts.join('\n\n');
}

function wrapTextToWidth(text: string, maxChars: number): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (word.length > maxChars) {
      if (current) {
        lines.push(current);
        current = '';
      }
      for (let i = 0; i < word.length; i += maxChars) {
        lines.push(word.slice(i, i + maxChars));
      }
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function paginateFountain(
  rawText: string,
  options?: PaginateFountainOptions
): PaginatedScreenplayResult {
  const paperSize: ScreenplayPaperSize = options?.paperSize === 'a4' ? 'a4' : 'letter';
  const linesPerPage =
    typeof options?.linesPerPage === 'number' && options.linesPerPage >= 30
      ? Math.round(options.linesPerPage)
      : paperSize === 'a4'
      ? 58
      : 54;
  const dialogueWidthIn =
    typeof options?.dialogueWidthIn === 'number' && options.dialogueWidthIn >= 2
      ? options.dialogueWidthIn
      : 3.5;
  const dialogueChars = Math.max(20, Math.round(dialogueWidthIn * 10));
  const minutesPerPage =
    typeof options?.minutesPerPage === 'number' && options.minutesPerPage > 0
      ? options.minutesPerPage
      : 1;

  const parsed = parseFountainDocument(rawText, { parseTitlePage: false });
  const pages: PaginatedScriptPage[] = [{ pageNumber: 1, showPageNumber: false, lines: [] }];

  const currentPage = () => pages[pages.length - 1];
  const remainingLines = () => linesPerPage - currentPage().lines.length;
  const startNewPage = () => {
    const pageNumber = pages.length + 1;
    pages.push({
      pageNumber,
      showPageNumber: pageNumber >= 2,
      lines: [],
    });
  };
  const pushBlankIfNeeded = () => {
    const pg = currentPage();
    if (pg.lines.length > 0 && pg.lines[pg.lines.length - 1].type !== 'blank') {
      if (pg.lines.length < linesPerPage) {
        pg.lines.push({
          id: `pg-${pg.pageNumber}-blank-${pg.lines.length}`,
          type: 'blank',
          text: '',
          sourceLineIndex: -1,
        });
      } else {
        startNewPage();
      }
    }
  };

  interface RenderBlock {
    kind:
      | 'scene_heading'
      | 'action'
      | 'dialogue_group'
      | 'transition'
      | 'centered'
      | 'page_break';
    sourceLineIndex: number;
    sceneIndex?: number;
    wrappedLines?: string[];
    characterHeader?: string;
    dialogueItems?: Array<{
      type: 'dialogue' | 'parenthetical';
      sourceLineIndex: number;
      wrapped: string[];
    }>;
  }

  const blocks: RenderBlock[] = [];
  const docLines = parsed.lines;

  for (let i = 0; i < docLines.length; i++) {
    const line = docLines[i];
    if (
      line.type === 'blank' ||
      line.type === 'note' ||
      line.type === 'section' ||
      line.type === 'synopsis'
    ) {
      continue;
    }
    if (line.type === 'page_break') {
      blocks.push({ kind: 'page_break', sourceLineIndex: line.lineIndex });
      continue;
    }

    const clean = stripInlineBoneyardNotes(line.text);
    if (!clean) continue;

    if (line.type === 'scene_heading') {
      blocks.push({
        kind: 'scene_heading',
        sourceLineIndex: line.lineIndex,
        sceneIndex: line.sceneIndex,
        wrappedLines: wrapTextToWidth(clean.toUpperCase(), 60),
      });
      continue;
    }

    if (line.type === 'transition') {
      blocks.push({
        kind: 'transition',
        sourceLineIndex: line.lineIndex,
        wrappedLines: wrapTextToWidth(clean.toUpperCase(), 60),
      });
      continue;
    }

    if (line.type === 'centered') {
      blocks.push({
        kind: 'centered',
        sourceLineIndex: line.lineIndex,
        wrappedLines: wrapTextToWidth(clean, 50),
      });
      continue;
    }

    if (line.type === 'character') {
      const dialogueItems: NonNullable<RenderBlock['dialogueItems']> = [];
      let j = i + 1;
      while (j < docLines.length) {
        const sub = docLines[j];
        if (sub.type === 'dialogue' || sub.type === 'parenthetical') {
          const subClean = stripInlineBoneyardNotes(sub.text);
          if (subClean) {
            dialogueItems.push({
              type: sub.type,
              sourceLineIndex: sub.lineIndex,
              wrapped: wrapTextToWidth(
                subClean,
                sub.type === 'parenthetical' ? 24 : dialogueChars
              ),
            });
          }
          j += 1;
        } else if (sub.type === 'note') {
          j += 1;
        } else {
          break;
        }
      }
      i = j - 1;
      blocks.push({
        kind: 'dialogue_group',
        sourceLineIndex: line.lineIndex,
        characterHeader: clean.toUpperCase(),
        dialogueItems,
      });
      continue;
    }

    // Action (coalesce consecutive action lines that have no blank line between them as single paragraph or individual lines)
    blocks.push({
      kind: 'action',
      sourceLineIndex: line.lineIndex,
      wrappedLines: wrapTextToWidth(clean, 60),
    });
  }

  const sceneStartPage = new Map<number, number>();
  const scenePageBounds = new Map<number, { startPage: number; startLineTotal: number }>();

  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const block = blocks[bIdx];
    if (block.kind === 'page_break') {
      if (currentPage().lines.length > 0) {
        startNewPage();
      }
      continue;
    }

    if (currentPage().lines.length > 0) {
      pushBlankIfNeeded();
    }

    if (block.kind === 'scene_heading') {
      const headingCount = block.wrappedLines?.length ?? 1;
      // Keep scene heading with at least 1 line of next block
      const nextBlock = blocks[bIdx + 1];
      const neededForNext =
        nextBlock && nextBlock.kind !== 'page_break' && nextBlock.kind !== 'scene_heading'
          ? nextBlock.kind === 'dialogue_group'
            ? 3
            : 2
          : 0;
      if (remainingLines() < headingCount + neededForNext && currentPage().lines.length > 0) {
        startNewPage();
      }
      if (block.sceneIndex !== undefined) {
        sceneStartPage.set(block.sceneIndex, currentPage().pageNumber);
        scenePageBounds.set(block.sceneIndex, {
          startPage: currentPage().pageNumber,
          startLineTotal: (currentPage().pageNumber - 1) * linesPerPage + currentPage().lines.length,
        });
      }
      for (const textLine of block.wrappedLines ?? []) {
        if (remainingLines() <= 0) startNewPage();
        currentPage().lines.push({
          id: `pg-${currentPage().pageNumber}-${currentPage().lines.length}`,
          type: 'scene_heading',
          text: textLine,
          sourceLineIndex: block.sourceLineIndex,
          sceneIndex: block.sceneIndex,
        });
      }
      continue;
    }

    if (block.kind === 'action' || block.kind === 'transition' || block.kind === 'centered') {
      const linesList = block.wrappedLines ?? [];
      if (linesList.length > 0 && remainingLines() < Math.min(2, linesList.length) && currentPage().lines.length > 0) {
        startNewPage();
      }
      for (const textLine of linesList) {
        if (remainingLines() <= 0) startNewPage();
        currentPage().lines.push({
          id: `pg-${currentPage().pageNumber}-${currentPage().lines.length}`,
          type: block.kind,
          text: textLine,
          sourceLineIndex: block.sourceLineIndex,
        });
      }
      continue;
    }

    if (block.kind === 'dialogue_group') {
      const charHeader = block.characterHeader ?? '';
      const flatDialogue: Array<{
        type: 'dialogue' | 'parenthetical';
        text: string;
        sourceLineIndex: number;
      }> = [];
      for (const item of block.dialogueItems ?? []) {
        for (const w of item.wrapped) {
          flatDialogue.push({
            type: item.type,
            text: w,
            sourceLineIndex: item.sourceLineIndex,
          });
        }
      }

      if (flatDialogue.length === 0) {
        if (remainingLines() < 1) startNewPage();
        currentPage().lines.push({
          id: `pg-${currentPage().pageNumber}-${currentPage().lines.length}`,
          type: 'character',
          text: charHeader,
          sourceLineIndex: block.sourceLineIndex,
        });
        continue;
      }

      // Never orphan a character name at bottom of page without at least 1 dialogue line
      // If splitting will be needed, we also need room for (MORE) on current page -> min 3 lines (CHAR + 1 line + (MORE)) or entire group
      const totalGroupLines = 1 + flatDialogue.length;
      if (remainingLines() < totalGroupLines && remainingLines() < 3 && currentPage().lines.length > 0) {
        startNewPage();
      }

      const baseCharName = normalizeCharacterDisplayName(charHeader);
      const contdHeader = charHeader.includes('(CONT')
        ? charHeader
        : `${baseCharName} (CONT'D)`;

      let cursor = 0;
      let isContinued = false;

      while (cursor < flatDialogue.length) {
        if (remainingLines() < 2 && currentPage().lines.length > 0) {
          startNewPage();
        }
        currentPage().lines.push({
          id: `pg-${currentPage().pageNumber}-${currentPage().lines.length}`,
          type: 'character',
          text: isContinued ? contdHeader : charHeader,
          sourceLineIndex: block.sourceLineIndex,
        });

        const avail = remainingLines();
        const remainingDialogue = flatDialogue.length - cursor;

        if (remainingDialogue <= avail) {
          while (cursor < flatDialogue.length) {
            const dl = flatDialogue[cursor];
            currentPage().lines.push({
              id: `pg-${currentPage().pageNumber}-${currentPage().lines.length}`,
              type: dl.type,
              text: dl.text,
              sourceLineIndex: dl.sourceLineIndex,
            });
            cursor += 1;
          }
        } else {
          // Leave 1 line at bottom for (MORE)
          const takeCount = Math.max(1, avail - 1);
          for (let k = 0; k < takeCount && cursor < flatDialogue.length; k++) {
            const dl = flatDialogue[cursor];
            currentPage().lines.push({
              id: `pg-${currentPage().pageNumber}-${currentPage().lines.length}`,
              type: dl.type,
              text: dl.text,
              sourceLineIndex: dl.sourceLineIndex,
            });
            cursor += 1;
          }
          currentPage().lines.push({
            id: `pg-${currentPage().pageNumber}-${currentPage().lines.length}`,
            type: 'more',
            text: '(MORE)',
            sourceLineIndex: block.sourceLineIndex,
          });
          startNewPage();
          isContinued = true;
        }
      }
    }
  }

  // Trim trailing blank line on last page
  const lastPg = currentPage();
  while (lastPg.lines.length > 0 && lastPg.lines[lastPg.lines.length - 1].type === 'blank') {
    lastPg.lines.pop();
  }

  const totalRenderedLines =
    (pages.length - 1) * linesPerPage + Math.max(0, pages[pages.length - 1].lines.length);

  const scenesMeta: PaginatedSceneMeta[] = parsed.scenes.map((sc, idx) => {
    const startPage = sceneStartPage.get(sc.index) ?? 1;
    const startTotal =
      scenePageBounds.get(sc.index)?.startLineTotal ?? (startPage - 1) * linesPerPage;
    const nextStartTotal =
      idx + 1 < parsed.scenes.length
        ? scenePageBounds.get(parsed.scenes[idx + 1].index)?.startLineTotal ?? totalRenderedLines
        : totalRenderedLines;
    const spanLines = Math.max(1, nextStartTotal - startTotal);
    const estMinutes = Math.max(0.1, (spanLines / linesPerPage) * minutesPerPage);
    return {
      index: sc.index,
      sceneNumber: sc.sceneNumber,
      heading: sc.heading,
      lineIndex: sc.lineIndex,
      pageNumber: startPage,
      estimatedMinutes: estMinutes,
    };
  });

  const nonEmptyPages =
    pages.length === 1 && pages[0].lines.length === 0 ? 0 : pages.length;

  return {
    paperSize,
    linesPerPage,
    pageCount: nonEmptyPages,
    estimatedMinutes: nonEmptyPages * minutesPerPage,
    pages,
    scenes: scenesMeta,
  };
}

export function formatLineAsFountainElement(
  rawLine: string,
  targetType: 'scene_heading' | 'action' | 'character' | 'dialogue' | 'parenthetical' | 'transition'
): string {
  const trimmed = rawLine.trim();
  const strippedForce = trimmed.replace(/^[.!@>]+/, '').trim();

  if (targetType === 'scene_heading') {
    if (!strippedForce) return '';
    const upper = strippedForce.toUpperCase();
    return SCENE_HEADING_PREFIX_RE.test(upper) ? upper : `.${upper}`;
  }
  if (targetType === 'action') {
    if (!strippedForce) return '';
    if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
      return strippedForce;
    }
    if (SCENE_HEADING_PREFIX_RE.test(strippedForce) || isAllUppercase(strippedForce)) {
      return `!${strippedForce}`;
    }
    return strippedForce;
  }
  if (targetType === 'character') {
    if (!strippedForce) return '';
    const upper = strippedForce.toUpperCase();
    return SCENE_HEADING_PREFIX_RE.test(upper) ? `@${upper}` : upper;
  }
  if (targetType === 'dialogue') {
    if (trimmed.startsWith('(') && trimmed.endsWith(')') && trimmed.length >= 2) {
      return trimmed.slice(1, -1).trim();
    }
    return strippedForce;
  }
  if (targetType === 'parenthetical') {
    const inner = strippedForce.replace(/^\(/, '').replace(/\)$/, '').trim();
    return inner ? `(${inner})` : '()';
  }
  // transition
  if (!strippedForce) return '';
  const upper = strippedForce.toUpperCase();
  return upper.endsWith('TO:') ? upper : `> ${upper}`;
}

export function exportFountainText(params: {
  title: string;
  author: string;
  draftLabel: string;
  body: string;
}): string {
  const cleanBody = (params.body ?? '').replace(/\r\n?/g, '\n');
  const parsed = extractTitlePage(cleanBody.split('\n'));
  if (parsed.titlePage) {
    return cleanBody;
  }
  const headerLines: string[] = [];
  if (params.title.trim()) {
    headerLines.push(`Title: ${params.title.trim()}`);
  }
  if (params.author.trim()) {
    headerLines.push(`Author: ${params.author.trim()}`);
  }
  if (params.draftLabel.trim()) {
    headerLines.push(`Draft date: ${params.draftLabel.trim()}`);
  }
  if (headerLines.length === 0) {
    return cleanBody;
  }
  return `${headerLines.join('\n')}\n\n${cleanBody}`;
}

export function exportPlainText(params: {
  title: string;
  author: string;
  draftLabel: string;
  body: string;
}): string {
  const parsed = parseFountainDocument(params.body, { parseTitlePage: true });
  const out: string[] = [];
  if (params.title.trim()) out.push(params.title.trim().toUpperCase());
  if (params.author.trim()) out.push(`by ${params.author.trim()}`);
  if (params.draftLabel.trim()) out.push(params.draftLabel.trim());
  if (out.length > 0) out.push('');

  for (const line of parsed.lines) {
    if (line.type === 'note' || line.type === 'section' || line.type === 'synopsis') {
      continue;
    }
    if (line.type === 'page_break') {
      out.push('---');
      continue;
    }
    if (line.type === 'blank') {
      out.push('');
      continue;
    }
    const clean = stripInlineBoneyardNotes(line.text);
    if (!clean) continue;
    if (line.type === 'scene_heading' || line.type === 'character' || line.type === 'transition') {
      out.push(clean.toUpperCase());
    } else if (line.type === 'dialogue') {
      out.push(`    ${clean}`);
    } else if (line.type === 'parenthetical') {
      out.push(`      ${clean}`);
    } else {
      out.push(clean);
    }
  }
  return out.join('\n');
}

export function parseImportedScreenplayText(rawText: string, fallbackTitle = 'Untitled screenplay'): {
  title: string;
  author: string;
  draftLabel: string;
  body: string;
} {
  const normalized = (rawText ?? '').replace(/\r\n?/g, '\n');
  const rawLines = normalized.split('\n');
  const { titlePage, bodyStartLine } = extractTitlePage(rawLines);
  const body = rawLines.slice(bodyStartLine).join('\n').trimStart();
  return {
    title: titlePage?.title?.split('\n')[0]?.trim() || fallbackTitle,
    author: titlePage?.author?.replace(/\n/g, ', ').trim() || '',
    draftLabel: titlePage?.draftDate?.split('\n')[0]?.trim() || 'Draft 1',
    body,
  };
}
