import type {
  ItemVersion,
  ScreenplayItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import { normalizeTagName } from './taskHelpers.ts';

export const SCREENPLAY_SIZE_WARNING_BYTES = 800_000;
export const SCREENPLAY_AUTO_VERSION_MIN_CHAR_DELTA = 200;
export const SCREENPLAY_AUTO_VERSION_MIN_INTERVAL_MS = 60 * 60 * 1000; // 1 hour
export const SCREENPLAY_MAX_AUTO_VERSIONS = 30;

export function isScreenplayItem(
  item: WorkspaceItem
): item is WorkspaceItem<ScreenplayItemData> {
  return item.type === 'screenplay';
}

export function normalizeScreenplayData(
  raw?: Partial<ScreenplayItemData>
): ScreenplayItemData {
  return {
    author: typeof raw?.author === 'string' ? raw.author : '',
    draftLabel:
      typeof raw?.draftLabel === 'string' && raw.draftLabel.trim()
        ? raw.draftLabel
        : 'Draft 1',
    productionId: typeof raw?.productionId === 'string' ? raw.productionId : '',
    logline: typeof raw?.logline === 'string' ? raw.logline : '',
    hook: typeof raw?.hook === 'string' ? raw.hook : '',
    cliffhanger: typeof raw?.cliffhanger === 'string' ? raw.cliffhanger : '',
    targetRuntime: typeof raw?.targetRuntime === 'string' ? raw.targetRuntime : '',
  };
}

export function createBlankScreenplayItem(params?: {
  title?: string;
  body?: string;
  author?: string;
  draftLabel?: string;
  productionId?: string;
  tags?: string[];
  links?: string[];
}): WorkspaceItem<ScreenplayItemData> {
  const now = Date.now();
  const productionId = params?.productionId?.trim() || '';
  const links = Array.from(
    new Set([
      ...(params?.links ?? []),
      ...(productionId ? [productionId] : []),
    ])
  );
  return {
    id: `scr-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'screenplay',
    title: params?.title?.trim() || 'Untitled screenplay',
    body: params?.body ?? 'INT. STUDIO - DAY\n\n',
    tags: (params?.tags ?? [])
      .map((t) => normalizeTagName(t))
      .filter(Boolean)
      .slice(0, 8),
    links,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      author: params?.author ?? '',
      draftLabel: params?.draftLabel?.trim() || 'Draft 1',
      productionId,
      logline: '',
      hook: '',
      cliffhanger: '',
      targetRuntime: '',
    },
  };
}

export function getScreenplayByteSize(item: WorkspaceItem): number {
  const payload = JSON.stringify({
    id: item.id,
    type: item.type,
    title: item.title,
    body: item.body,
    tags: item.tags,
    links: item.links,
    data: item.data,
  });
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(payload).length;
  }
  return payload.length * 2;
}

export function computeCharChangeCount(prevText: string, nextText: string): number {
  const a = prevText ?? '';
  const b = nextText ?? '';
  if (a === b) return 0;

  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a.charCodeAt(prefix) === b.charCodeAt(prefix)) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a.charCodeAt(a.length - 1 - suffix) === b.charCodeAt(b.length - 1 - suffix)
  ) {
    suffix += 1;
  }

  const prevChanged = a.length - prefix - suffix;
  const nextChanged = b.length - prefix - suffix;
  return Math.max(prevChanged, nextChanged);
}

export function shouldCreateAutoVersion(params: {
  currentBody: string;
  versions: ItemVersion[];
  now?: number;
}): boolean {
  const now = params.now ?? Date.now();
  const sorted = [...params.versions].sort((a, b) => b.timestamp - a.timestamp);
  const latestVersion = sorted[0];
  const latestAuto = sorted.find((v) => v.kind === 'auto');

  if (
    latestAuto &&
    now - latestAuto.timestamp < SCREENPLAY_AUTO_VERSION_MIN_INTERVAL_MS
  ) {
    return false;
  }

  const baselineBody = latestVersion ? latestVersion.snapshot?.body ?? '' : '';
  const charDelta = computeCharChangeCount(baselineBody, params.currentBody);
  return charDelta > SCREENPLAY_AUTO_VERSION_MIN_CHAR_DELTA;
}

export function formatRuntimeDurationLabel(minutes: number): string {
  const rounded = Math.max(0, Math.round(minutes));
  if (rounded === 1) return '1 minute';
  return `${rounded} minutes`;
}

export function formatSceneRuntimeLabel(minutes: number): string {
  if (minutes < 1) {
    const secs = Math.max(5, Math.round(minutes * 60));
    return `~${secs}s`;
  }
  const rounded = Math.round(minutes * 10) / 10;
  return `~${rounded}m`;
}

export function formatScreenplayRuntimeSummary(params: {
  pageCount: number;
  estimatedMinutes: number;
  targetRuntime?: string;
}): string {
  const pageWord = params.pageCount === 1 ? 'page' : 'pages';
  const minText = formatRuntimeDurationLabel(params.estimatedMinutes);
  const base = `${params.pageCount} ${pageWord}, about ${minText}`;
  const target = params.targetRuntime?.trim();
  return target ? `${base}, target ${target}` : base;
}
