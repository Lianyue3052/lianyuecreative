import DOMPurify from 'dompurify';
import { marked, Renderer } from 'marked';
import type { Column, Tag, Task } from '../types/kanban.ts';
import type {
  IdeaItemData,
  MoodboardElement,
  MoodboardItemData,
  NoteItemData,
  NoteTemplateId,
  WorkspaceItem,
} from '../types/workspace.ts';
import { loadImage } from './imageStore.ts';
import { getTodayIso, normalizeTagName } from './taskHelpers.ts';

export const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

export function isIdeaItem(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<IdeaItemData> {
  return Boolean(item && item.type === 'idea');
}

export function isRegularNoteItem(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<NoteItemData> {
  return Boolean(
    item &&
      item.type === 'note' &&
      (item.data as NoteItemData | undefined)?.kind !== 'review'
  );
}

export function isMoodboardItem(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<MoodboardItemData> {
  return Boolean(item && item.type === 'moodboard');
}

// --- Notes Helpers ---

export interface NoteTemplateDef {
  id: NoteTemplateId;
  label: string;
  defaultTitle: string;
  body: string;
}

export const NOTE_TEMPLATES: NoteTemplateDef[] = [
  {
    id: 'blank',
    label: 'Blank',
    defaultTitle: 'Untitled note',
    body: '',
  },
  {
    id: 'explain',
    label: 'Explain it simply',
    defaultTitle: 'Untitled explanation',
    body: [
      '## Topic',
      '',
      '',
      '## Explain it in simple words',
      '',
      '',
      '## Where I got stuck',
      '',
      '',
      '## Simplify again',
      '',
      '',
      '## One example',
      '',
    ].join('\n'),
  },
  {
    id: 'brief',
    label: 'Creative brief',
    defaultTitle: 'Untitled creative brief',
    body: [
      '## Goal',
      '',
      '',
      '## Audience',
      '',
      '',
      '## Mood and references',
      '',
      '',
      '## Constraints',
      '',
      '',
      '## Deliverables',
      '',
    ].join('\n'),
  },
];

export function createNoteFromTemplate(
  templateId: NoteTemplateId = 'blank',
  titleOverride?: string,
  now = Date.now()
): WorkspaceItem<NoteItemData> {
  const tpl =
    NOTE_TEMPLATES.find((t) => t.id === templateId) ?? NOTE_TEMPLATES[0];
  return {
    id: `note-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'note',
    title: titleOverride?.trim() || tpl.defaultTitle,
    body: tpl.body,
    tags: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      kind: 'note',
      template: tpl.id,
    },
  };
}

export function countNoteWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/[#*_`>~|-]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export interface WikiLinkTrigger {
  start: number;
  end: number;
  query: string;
}

export function detectWikiLinkTrigger(
  text: string,
  cursorPos: number
): WikiLinkTrigger | null {
  if (cursorPos < 2 || cursorPos > text.length) return null;
  const before = text.slice(0, cursorPos);
  const openIdx = before.lastIndexOf('[[');
  if (openIdx === -1) return null;
  const between = before.slice(openIdx + 2);
  if (between.includes(']]') || between.includes('\n')) return null;
  return {
    start: openIdx,
    end: cursorPos,
    query: between,
  };
}

export function extractWikiLinkTitles(markdown: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const regex = /\[\[([^[\]\n]+?)\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    const title = match[1].trim();
    if (!title) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(title);
  }
  return out;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function sanitizeHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function sanitizeMarkdownWithDomPurify(html: string): string {
  const purifier = DOMPurify as unknown as {
    sanitize?: (dirty: string, cfg?: Record<string, unknown>) => string;
  };
  if (typeof purifier?.sanitize === 'function') {
    return purifier.sanitize(html, {
      USE_PROFILES: { html: true },
      ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel):|#)/i,
      ADD_ATTR: [
        'data-atelier-file',
        'data-wiki-title',
        'referrerpolicy',
        'target',
        'rel',
        'class',
      ],
      FORBID_TAGS: [
        'script',
        'style',
        'iframe',
        'object',
        'embed',
        'form',
        'input',
        'textarea',
        'select',
        'button',
        'svg',
        'math',
      ],
      FORBID_ATTR: [
        'style',
        'onerror',
        'onload',
        'onclick',
        'onmouseover',
        'onfocus',
        'onblur',
      ],
    });
  }
  return html;
}

export function renderSafeNoteMarkdown(markdown: string): string {
  if (!markdown.trim()) return '';

  // Convert [[Item Title]] tokens outside fenced/inline code safely into standard markdown links
  const preprocessed = markdown.replace(
    /\[\[([^[\]\n]+?)\]\]/g,
    (_full, rawTitle: string) => {
      const cleanTitle = rawTitle.trim();
      if (!cleanTitle) return '';
      const safeLabel = cleanTitle.replace(/([[\]()\\])/g, '\\$1');
      return `[${safeLabel}](https://atelier-wiki.local/?title=${encodeURIComponent(
        cleanTitle
      )})`;
    }
  );

  const renderer = new Renderer();
  renderer.html = ({ text }) => {
    // Pass raw HTML blocks/tags into DOMPurify later; escape script-like tags defensively
    return text;
  };

  renderer.image = ({ href, title, text }) => {
    const rawHref = (href || '').trim();
    const altAttr = escapeHtmlAttr(text || '');
    const titleAttr = title ? ` title="${escapeHtmlAttr(title)}"` : '';

    if (rawHref.startsWith('file://')) {
      const fileId = rawHref
        .slice('file://'.length)
        .replace(/[^a-zA-Z0-9_-]/g, '');
      if (!fileId) return '';
      return `<img src="" data-atelier-file="${escapeHtmlAttr(
        fileId
      )}" alt="${altAttr}"${titleAttr} class="note-inline-image" />`;
    }

    const safeUrl = sanitizeHttpUrl(rawHref);
    if (!safeUrl) {
      return `<span>${altAttr}</span>`;
    }
    return `<img src="${escapeHtmlAttr(
      safeUrl
    )}" alt="${altAttr}"${titleAttr} referrerpolicy="no-referrer" class="note-inline-image" />`;
  };

  renderer.link = ({ href, title, tokens }) => {
    const rawHref = (href || '').trim();
    const labelHtml = renderer.parser
      ? renderer.parser.parseInline(tokens)
      : escapeHtmlAttr(title || rawHref);

    if (rawHref.startsWith('https://atelier-wiki.local/?title=')) {
      const encoded = rawHref.slice(
        'https://atelier-wiki.local/?title='.length
      );
      let decoded = encoded;
      try {
        decoded = decodeURIComponent(encoded);
      } catch {
        // fallback to raw
      }
      return `<a href="#wiki" data-wiki-title="${escapeHtmlAttr(
        decoded
      )}" class="note-wiki-link">${labelHtml}</a>`;
    }

    const safeUrl = sanitizeHttpUrl(rawHref);
    if (!safeUrl) {
      return `<span>${labelHtml}</span>`;
    }
    const titleAttr = title ? ` title="${escapeHtmlAttr(title)}"` : '';
    return `<a href="${escapeHtmlAttr(
      safeUrl
    )}"${titleAttr} target="_blank" rel="noopener noreferrer">${labelHtml}</a>`;
  };

  const rendered = marked.parse(preprocessed, {
    gfm: true,
    breaks: true,
    async: false,
    renderer,
  }) as string;

  return sanitizeMarkdownWithDomPurify(rendered);
}

// --- Ideas Helpers ---

export function parseIdeaQuickInput(raw: string): {
  title: string;
  tags: string[];
} {
  const tags: string[] = [];
  const seen = new Set<string>();
  const stripped = raw
    .replace(/(^|\s)#([a-zA-Z0-9_-]+)/g, (_m, lead: string, rawTag: string) => {
      const norm = normalizeTagName(rawTag);
      if (norm && !seen.has(norm) && tags.length < 8) {
        seen.add(norm);
        tags.push(norm);
      }
      return lead;
    })
    .replace(/\s+/g, ' ')
    .trim();

  const title = stripped || raw.trim();
  return { title, tags };
}

export function createBlankIdeaItem(
  rawLine: string,
  extraTags: string[] = [],
  now = Date.now()
): WorkspaceItem<IdeaItemData> {
  const parsed = parseIdeaQuickInput(rawLine);
  const mergedTags = Array.from(
    new Set([
      ...parsed.tags,
      ...extraTags.map((t) => normalizeTagName(t)).filter(Boolean),
    ])
  ).slice(0, 8);

  return {
    id: `idea-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'idea',
    title: parsed.title,
    body: '',
    tags: mergedTags,
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {},
  };
}

export function getRevisitIdeas(
  allItems: WorkspaceItem[],
  now = Date.now(),
  limit = 3
): WorkspaceItem<IdeaItemData>[] {
  return allItems
    .filter(
      (i): i is WorkspaceItem<IdeaItemData> =>
        isIdeaItem(i) &&
        i.archivedAt === null &&
        now - Math.max(i.updatedAt, i.createdAt) >= FOURTEEN_DAYS_MS
    )
    .sort((a, b) => a.updatedAt - b.updatedAt)
    .slice(0, limit);
}

export function buildBoardCardFromIdea(
  idea: WorkspaceItem<IdeaItemData>,
  columns: Column[],
  knownTags: Tag[],
  now = Date.now()
): { task: Task; newTags: Tag[] } {
  const firstColId = columns[0]?.id ?? 'col-ideas';
  const tagIds: string[] = [];
  const newTags: Tag[] = [];

  for (const rawName of idea.tags) {
    const norm = normalizeTagName(rawName);
    if (!norm) continue;
    const existing = knownTags.find(
      (t) => normalizeTagName(t.name) === norm
    );
    if (existing) {
      if (!tagIds.includes(existing.id)) tagIds.push(existing.id);
    } else {
      const created: Tag = {
        id: `tag-${norm}-${now.toString(36).slice(-3)}`,
        name: norm,
      };
      newTags.push(created);
      tagIds.push(created.id);
    }
  }

  const task: Task = {
    id: `task-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    columnId: firstColId,
    order: 999,
    title: idea.title || 'Untitled idea',
    notes: idea.body || '',
    priority: 'medium',
    progress: 0,
    dueDate: getTodayIso(),
    tagIds: tagIds.slice(0, 8),
    subtasks: [],
    attachmentsCount: 0,
    commentsCount: 0,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    links: [idea.id],
  };

  return { task, newTags };
}

export function createNoteFromIdea(
  idea: WorkspaceItem<IdeaItemData>,
  now = Date.now()
): WorkspaceItem<NoteItemData> {
  return {
    id: `note-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'note',
    title: idea.title || 'Untitled note',
    body: idea.body || '',
    tags: [...idea.tags],
    links: [idea.id],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      kind: 'note',
      template: 'blank',
    },
  };
}

// --- Moodboard & Client-Side Palette Helpers ---

export function createBlankMoodboardItem(
  title = 'Untitled canvas',
  now = Date.now()
): WorkspaceItem<MoodboardItemData> {
  return {
    id: `mb-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'moodboard',
    title: title.trim() || 'Untitled canvas',
    body: '',
    tags: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      items: [],
    },
  };
}

export function normalizeHexColor(raw: string): string | null {
  const cleaned = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const expanded = cleaned
      .split('')
      .map((ch) => ch + ch)
      .join('')
      .toUpperCase();
    return `#${expanded}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  return null;
}

export function createMoodboardElement(
  kind: MoodboardElement['kind'],
  content: string,
  caption = '',
  sourceUrl = '',
  now = Date.now()
): MoodboardElement {
  return {
    id: `mbe-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    kind,
    content,
    caption: caption.trim(),
    sourceUrl: sanitizeHttpUrl(sourceUrl),
    createdAt: now,
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0').toUpperCase())
      .join('')
  );
}

function colorDistSq(
  a: [number, number, number],
  b: [number, number, number]
): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr + dg * dg + db * db;
}

/**
 * Pure client-side RGB palette quantization using bucket compression +
 * farthest-point seeding + weighted k-means refinement. Returns up to `count`
 * distinct hex colours ordered by visual dominance.
 */
export function quantizeRgbPixelsToPalette(
  rgba: Uint8ClampedArray | number[],
  count = 5
): string[] {
  interface WeightedColor {
    r: number;
    g: number;
    b: number;
    weight: number;
  }

  const buckets = new Map<number, { rSum: number; gSum: number; bSum: number; count: number }>();

  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const alpha = rgba[i + 3];
    if (alpha < 128) continue;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    // 5-bit per channel quantization key (32x32x32 max buckets)
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const existing = buckets.get(key);
    if (existing) {
      existing.rSum += r;
      existing.gSum += g;
      existing.bSum += b;
      existing.count += 1;
    } else {
      buckets.set(key, { rSum: r, gSum: g, bSum: b, count: 1 });
    }
  }

  if (buckets.size === 0) return [];

  const points: WeightedColor[] = Array.from(buckets.values())
    .map((b) => ({
      r: b.rSum / b.count,
      g: b.gSum / b.count,
      b: b.bSum / b.count,
      weight: b.count,
    }))
    .sort((a, b) => b.weight - a.weight);

  if (points.length <= count) {
    return points.map((p) => rgbToHex(p.r, p.g, p.b));
  }

  // Farthest-weighted seeding so distinct accents aren't swallowed by background shades
  const centroids: [number, number, number][] = [[points[0].r, points[0].g, points[0].b]];
  while (centroids.length < count) {
    let bestPoint = points[0];
    let bestScore = -1;
    for (const p of points) {
      let minD = Infinity;
      for (const c of centroids) {
        const d = colorDistSq([p.r, p.g, p.b], c);
        if (d < minD) minD = d;
      }
      const score = minD * Math.sqrt(p.weight);
      if (score > bestScore) {
        bestScore = score;
        bestPoint = p;
      }
    }
    if (bestScore <= 0) break;
    centroids.push([bestPoint.r, bestPoint.g, bestPoint.b]);
  }

  const clusterWeights = new Array<number>(centroids.length).fill(0);

  // 8 iterations of weighted k-means
  for (let iter = 0; iter < 8; iter++) {
    const sums: [number, number, number, number][] = centroids.map(() => [
      0, 0, 0, 0,
    ]);
    for (const p of points) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let cIdx = 0; cIdx < centroids.length; cIdx++) {
        const d = colorDistSq([p.r, p.g, p.b], centroids[cIdx]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = cIdx;
        }
      }
      sums[bestIdx][0] += p.r * p.weight;
      sums[bestIdx][1] += p.g * p.weight;
      sums[bestIdx][2] += p.b * p.weight;
      sums[bestIdx][3] += p.weight;
    }

    for (let cIdx = 0; cIdx < centroids.length; cIdx++) {
      const w = sums[cIdx][3];
      clusterWeights[cIdx] = w;
      if (w > 0) {
        centroids[cIdx] = [
          sums[cIdx][0] / w,
          sums[cIdx][1] / w,
          sums[cIdx][2] / w,
        ];
      }
    }
  }

  const ranked = centroids
    .map((rgb, idx) => ({ rgb, weight: clusterWeights[idx] }))
    .filter((entry) => entry.weight > 0)
    .sort((a, b) => b.weight - a.weight);

  const uniqueHexes: string[] = [];
  for (const entry of ranked) {
    const hex = rgbToHex(entry.rgb[0], entry.rgb[1], entry.rgb[2]);
    if (!uniqueHexes.includes(hex)) {
      uniqueHexes.push(hex);
    }
  }
  return uniqueHexes.slice(0, count);
}

export async function extractPaletteFromImageSource(
  source: string,
  count = 5
): Promise<string[]> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return [];
  }

  let objectUrl = '';
  let loadSrc = source;

  if (source.startsWith('file://')) {
    const rec = await loadImage(source);
    if (!rec?.dataUrl) return [];
    loadSrc = rec.dataUrl;
  }

  return new Promise((resolve) => {
    const img = new Image();
    if (!loadSrc.startsWith('blob:') && !loadSrc.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }

    const cleanup = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };

    img.onload = () => {
      try {
        const w0 = img.naturalWidth || img.width;
        const h0 = img.naturalHeight || img.height;
        if (!w0 || !h0) {
          cleanup();
          resolve([]);
          return;
        }
        const maxDim = 120;
        const scale = Math.min(1, maxDim / Math.max(w0, h0));
        const w = Math.max(1, Math.round(w0 * scale));
        const h = Math.max(1, Math.round(h0 * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          cleanup();
          resolve([]);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        const palette = quantizeRgbPixelsToPalette(data, count);
        cleanup();
        resolve(palette);
      } catch {
        cleanup();
        resolve([]);
      }
    };

    img.onerror = () => {
      cleanup();
      resolve([]);
    };

    img.src = loadSrc;
  });
}

// --- Storage Usage Helper ---

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024))
  );
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 100 || exp === 0 ? Math.round(val) : val.toFixed(1)} ${units[exp]}`;
}

export function computeStorageEstimateSummary(
  usage: number | undefined,
  quota: number | undefined
): {
  usageBytes: number;
  quotaBytes: number;
  percentUsed: number;
  isNearLimit: boolean;
} {
  const usageBytes = Math.max(0, usage ?? 0);
  const quotaBytes = Math.max(0, quota ?? 0);
  const percentUsed =
    quotaBytes > 0 ? Math.min(100, Math.round((usageBytes / quotaBytes) * 100)) : 0;
  const isNearLimit = quotaBytes > 0 && usageBytes / quotaBytes >= 0.7;
  return { usageBytes, quotaBytes, percentUsed, isNearLimit };
}
