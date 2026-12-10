import type {
  ChainItemData,
  PromptExample,
  PromptItemData,
  PromptVariablePref,
  WorkspaceItem,
} from '../types/workspace.ts';
import { normalizeTagName } from './taskHelpers.ts';

const VARIABLE_REGEX = /\{\{([^{}]+?)\}\}/g;

export interface PromptSegment {
  type: 'text' | 'variable';
  raw: string;
  name?: string;
}

export interface DiffSegment {
  text: string;
  changed: boolean;
}

export function isPromptItem(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<PromptItemData> {
  return Boolean(item && item.type === 'prompt');
}

export function isChainItem(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<ChainItemData> {
  return Boolean(item && item.type === 'chain');
}

export function extractPromptVariables(text: string): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  if (!text) return ordered;

  let match: RegExpExecArray | null;
  const regex = new RegExp(VARIABLE_REGEX.source, 'g');
  while ((match = regex.exec(text)) !== null) {
    const name = match[1].trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    ordered.push(name);
  }
  return ordered;
}

export function splitPromptSegments(text: string): PromptSegment[] {
  if (!text) return [];
  const segments: PromptSegment[] = [];
  const regex = new RegExp(VARIABLE_REGEX.source, 'g');
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        type: 'text',
        raw: text.slice(lastIndex, match.index),
      });
    }
    const name = match[1].trim();
    if (name) {
      segments.push({
        type: 'variable',
        raw: match[0],
        name,
      });
    } else {
      segments.push({
        type: 'text',
        raw: match[0],
      });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({
      type: 'text',
      raw: text.slice(lastIndex),
    });
  }

  return segments;
}

export function fillPromptText(
  text: string,
  values: Record<string, string>,
  fallbackPrefs?: Record<string, PromptVariablePref>
): string {
  if (!text) return '';
  return text.replace(new RegExp(VARIABLE_REGEX.source, 'g'), (raw, inner) => {
    const name = String(inner).trim();
    if (!name) return raw;
    const explicit = values[name];
    if (explicit !== undefined && explicit !== '') {
      return explicit;
    }
    const pref = fallbackPrefs?.[name];
    if (pref?.remember && pref.value) {
      return pref.value;
    }
    return raw;
  });
}

export function getInitialVariableValues(
  text: string,
  prefs?: Record<string, PromptVariablePref>
): Record<string, string> {
  const vars = extractPromptVariables(text);
  const out: Record<string, string> = {};
  for (const v of vars) {
    if (prefs?.[v]?.remember && prefs[v].value) {
      out[v] = prefs[v].value;
    } else {
      out[v] = '';
    }
  }
  return out;
}

function tokenizePreservingSpaces(text: string): string[] {
  if (!text) return [];
  return text.split(/(\s+)/).filter((t) => t.length > 0);
}

function coalesceSegments(raw: DiffSegment[]): DiffSegment[] {
  const merged: DiffSegment[] = [];
  for (const seg of raw) {
    if (!seg.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.changed === seg.changed) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

export function diffPromptTexts(
  versionText: string,
  currentText: string
): { left: DiffSegment[]; right: DiffSegment[] } {
  if (versionText === currentText) {
    return {
      left: versionText ? [{ text: versionText, changed: false }] : [],
      right: currentText ? [{ text: currentText, changed: false }] : [],
    };
  }

  const a = tokenizePreservingSpaces(versionText);
  const b = tokenizePreservingSpaces(currentText);

  // Guard against extreme token matrices on huge texts
  if (a.length * b.length > 180000) {
    let prefix = 0;
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
      prefix++;
    }
    let suffix = 0;
    while (
      suffix < a.length - prefix &&
      suffix < b.length - prefix &&
      a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
    ) {
      suffix++;
    }
    const left: DiffSegment[] = [
      { text: a.slice(0, prefix).join(''), changed: false },
      { text: a.slice(prefix, a.length - suffix).join(''), changed: true },
      { text: a.slice(a.length - suffix).join(''), changed: false },
    ];
    const right: DiffSegment[] = [
      { text: b.slice(0, prefix).join(''), changed: false },
      { text: b.slice(prefix, b.length - suffix).join(''), changed: true },
      { text: b.slice(b.length - suffix).join(''), changed: false },
    ];
    return {
      left: coalesceSegments(left),
      right: coalesceSegments(right),
    };
  }

  const rows = a.length + 1;
  const cols = b.length + 1;
  const dp = new Uint16Array(rows * cols);

  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const idx = i * cols + j;
      if (a[i] === b[j]) {
        dp[idx] = dp[(i + 1) * cols + (j + 1)] + 1;
      } else {
        const down = dp[(i + 1) * cols + j];
        const rightVal = dp[i * cols + (j + 1)];
        dp[idx] = down >= rightVal ? down : rightVal;
      }
    }
  }

  const leftRaw: DiffSegment[] = [];
  const rightRaw: DiffSegment[] = [];
  let i = 0;
  let j = 0;

  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      leftRaw.push({ text: a[i], changed: false });
      rightRaw.push({ text: b[j], changed: false });
      i++;
      j++;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      const isSpace = /^\s+$/.test(a[i]);
      leftRaw.push({ text: a[i], changed: !isSpace });
      i++;
    } else {
      const isSpace = /^\s+$/.test(b[j]);
      rightRaw.push({ text: b[j], changed: !isSpace });
      j++;
    }
  }

  while (i < a.length) {
    const isSpace = /^\s+$/.test(a[i]);
    leftRaw.push({ text: a[i], changed: !isSpace });
    i++;
  }
  while (j < b.length) {
    const isSpace = /^\s+$/.test(b[j]);
    rightRaw.push({ text: b[j], changed: !isSpace });
    j++;
  }

  return {
    left: coalesceSegments(leftRaw),
    right: coalesceSegments(rightRaw),
  };
}

export async function resizeImageToMaxDimension(
  file: File,
  maxDim = 1600
): Promise<Blob> {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    !file.type.startsWith('image/')
  ) {
    return file;
  }

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
    };

    img.onload = () => {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;

      if (!width || !height || (width <= maxDim && height <= maxDim)) {
        cleanup();
        resolve(file);
        return;
      }

      const scale = maxDim / Math.max(width, height);
      const targetWidth = Math.max(1, Math.round(width * scale));
      const targetHeight = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        cleanup();
        resolve(file);
        return;
      }

      ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
      const mime =
        file.type === 'image/png' || file.type === 'image/webp'
          ? file.type
          : 'image/jpeg';
      canvas.toBlob(
        (blob) => {
          cleanup();
          resolve(blob ?? file);
        },
        mime,
        0.9
      );
    };

    img.onerror = () => {
      cleanup();
      resolve(file);
    };

    img.src = objectUrl;
  });
}

export function promptToMarkdown(item: WorkspaceItem<PromptItemData>): string {
  const lines: string[] = [];
  lines.push(`# ${item.title || 'Untitled prompt'}`);
  lines.push('');
  lines.push(`Category: ${item.data.category || 'Other'}`);
  if (item.tags.length > 0) {
    lines.push(
      `Tags: ${item.tags.map((t) => `#${normalizeTagName(t)}`).join(' ')}`
    );
  }
  lines.push(
    `Usage: ${
      item.data.useCount > 0 ? `used ${item.data.useCount} times` : 'never used'
    }`
  );
  if (item.data.usageNote?.trim()) {
    lines.push(`When to use: ${item.data.usageNote.trim()}`);
  }

  lines.push('');
  lines.push('## Prompt');
  lines.push('');
  lines.push(item.body || '');

  const vars = extractPromptVariables(item.body || '');
  if (vars.length > 0) {
    lines.push('');
    lines.push('## Variables');
    lines.push('');
    for (const v of vars) {
      const pref = item.data.variablePrefs?.[v];
      if (pref?.remember && pref.value) {
        lines.push(`- ${v} (remembered: ${pref.value})`);
      } else {
        lines.push(`- ${v}`);
      }
    }
  }

  if (item.data.examples && item.data.examples.length > 0) {
    lines.push('');
    lines.push('## Example outputs');
    lines.push('');
    item.data.examples.forEach((ex, idx) => {
      const noteSuffix = ex.note ? ` — ${ex.note}` : '';
      if (ex.kind === 'image') {
        lines.push(`${idx + 1}. [Image: ${ex.content}]${noteSuffix}`);
      } else {
        lines.push(`${idx + 1}. ${ex.content}${noteSuffix}`);
      }
    });
  }

  return lines.join('\n');
}

export function promptsToMarkdown(
  items: WorkspaceItem<PromptItemData>[]
): string {
  if (items.length === 0) return '# Prompts\n\nNo prompts exported.\n';
  return items.map((item) => promptToMarkdown(item)).join('\n\n---\n\n') + '\n';
}

export function ensureUniquePromptTitle(
  candidate: string,
  existingActiveTitles: string[]
): string {
  const base = candidate.trim() || 'Untitled prompt';
  const taken = new Set(
    existingActiveTitles.map((t) => t.trim().toLowerCase()).filter(Boolean)
  );
  if (!taken.has(base.toLowerCase())) {
    return base;
  }
  const firstCopy = `${base} (copy)`;
  if (!taken.has(firstCopy.toLowerCase())) {
    return firstCopy;
  }
  let n = 2;
  while (taken.has(`${base} (copy ${n})`.toLowerCase())) {
    n++;
  }
  return `${base} (copy ${n})`;
}

export function parsePastedPlainTextToPrompt(
  rawText: string,
  defaultCategory = 'Other',
  existingActiveTitles: string[] = [],
  now = Date.now()
): WorkspaceItem<PromptItemData> {
  const normalizedLines = rawText.replace(/\r\n/g, '\n').split('\n');
  const firstIdx = normalizedLines.findIndex((line) => line.trim().length > 0);
  const rawFirst =
    firstIdx >= 0 ? normalizedLines[firstIdx].trim() : 'Untitled prompt';
  const title = ensureUniquePromptTitle(rawFirst, existingActiveTitles);
  const remaining =
    firstIdx >= 0
      ? normalizedLines
          .slice(firstIdx + 1)
          .join('\n')
          .trim()
      : '';
  const body = remaining || rawFirst;

  return {
    id: `prompt-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'prompt',
    title,
    body,
    tags: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      category: defaultCategory,
      usageNote: '',
      useCount: 0,
      lastUsedAt: null,
      pinned: false,
      variablePrefs: {},
      examples: [],
    },
  };
}

export function createBlankPromptItem(
  category = 'Other',
  now = Date.now()
): WorkspaceItem<PromptItemData> {
  return {
    id: `prompt-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'prompt',
    title: 'Untitled prompt',
    body: '',
    tags: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      category,
      usageNote: '',
      useCount: 0,
      lastUsedAt: null,
      pinned: false,
      variablePrefs: {},
      examples: [],
    },
  };
}

export function createBlankChainItem(
  title = 'Untitled chain',
  now = Date.now()
): WorkspaceItem<ChainItemData> {
  return {
    id: `chain-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'chain',
    title,
    body: '',
    tags: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      description: '',
      promptIds: [],
    },
  };
}

export function createSamplePrompts(
  now = Date.now()
): WorkspaceItem<PromptItemData>[] {
  return [
    {
      id: 'prompt-sample-moodboard',
      type: 'prompt',
      title: 'Describe a moodboard',
      body: [
        'Create a tactile editorial moodboard direction for {{subject}}.',
        '',
        'Colour palette: {{palette}}.',
        'Lighting & atmosphere: {{lighting}}.',
        '',
        'List 4 concrete visual references (paper stock, typography texture, photography framing, and one unexpected material detail) in plain concise language.',
      ].join('\n'),
      tags: ['sample'],
      links: [],
      createdAt: now - 3000,
      updatedAt: now - 3000,
      archivedAt: null,
      data: {
        category: 'Image',
        usageNote: 'Use at the start of an art direction or lookbook exploration.',
        useCount: 0,
        lastUsedAt: null,
        pinned: true,
        variablePrefs: {
          lighting: { remember: true, value: 'soft north-facing window light' },
        },
        examples: [] as PromptExample[],
      },
    },
    {
      id: 'prompt-sample-voice',
      type: 'prompt',
      title: 'Rewrite in my voice',
      body: [
        'Rewrite the draft below for {{audience}} in a {{tone}} voice.',
        '',
        'Keep sentences crisp, active, and concrete. Remove filler adjectives, buzzwords, and clichés while preserving every key fact.',
        '',
        'Draft:',
        '{{draft}}',
      ].join('\n'),
      tags: ['sample'],
      links: [],
      createdAt: now - 2000,
      updatedAt: now - 2000,
      archivedAt: null,
      data: {
        category: 'Writing',
        usageNote: 'Tighten rough notes, emails, or release announcements.',
        useCount: 0,
        lastUsedAt: null,
        pinned: false,
        variablePrefs: {
          tone: { remember: true, value: 'calm, direct, human' },
        },
        examples: [],
      },
    },
    {
      id: 'prompt-sample-critique',
      type: 'prompt',
      title: 'Critique this layout',
      body: [
        'Review this {{context}} layout from a senior editorial designer perspective.',
        '',
        'Primary goal: {{goal}}.',
        'Constraints: {{constraints}}.',
        '',
        'Give 3 specific improvements ordered by visual hierarchy impact: typography scale, spacing rhythm, and anything competing for attention.',
      ].join('\n'),
      tags: ['sample'],
      links: [],
      createdAt: now - 1000,
      updatedAt: now - 1000,
      archivedAt: null,
      data: {
        category: 'Design',
        usageNote: 'Run before finalizing a page wireframe or UI pass.',
        useCount: 0,
        lastUsedAt: null,
        pinned: false,
        variablePrefs: {},
        examples: [],
      },
    },
  ];
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    if (typeof document === 'undefined') return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'prompt';
}
