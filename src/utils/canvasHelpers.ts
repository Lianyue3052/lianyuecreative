import type {
  CanvasElement,
  CanvasElementKind,
  MoodboardElement,
} from '../types/workspace.ts';
import { normalizeHexColor, sanitizeHttpUrl } from './creativeRoomsHelpers.ts';

export const MIN_CANVAS_ZOOM = 0.05; // 5%
export const MAX_CANVAS_ZOOM = 8.0; // 800%
export const CANVAS_THUMBNAIL_ZOOM_THRESHOLD = 0.6; // < 60% uses thumbnail when available
export const CANVAS_LARGE_BOARD_WARNING_COUNT = 300;
export const MAX_CANVAS_EXPORT_LONG_SIDE = 4096;

export interface CanvasCamera {
  panX: number;
  panY: number;
  zoom: number;
}

export interface WorldRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function clampCanvasZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(MIN_CANVAS_ZOOM, Math.min(MAX_CANVAS_ZOOM, zoom));
}

export function createCanvasElementId(prefix = 'ce'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export interface CreateCanvasElementInput {
  id?: string;
  boardId: string;
  kind: CanvasElementKind;
  x: number;
  y: number;
  width?: number;
  height?: number;
  rotation?: number;
  zOrder?: number;
  parentFrameId?: string | null;
  content: string;
  thumbnailRef?: string | null;
  highDetail?: boolean;
  naturalWidth?: number;
  naturalHeight?: number;
  aspectLocked?: boolean;
  caption?: string;
  sourceUrl?: string;
  palette?: string[];
  createdAt?: number;
}

export function getDefaultDimensionsForKind(
  kind: CanvasElementKind,
  naturalWidth?: number,
  naturalHeight?: number
): { width: number; height: number } {
  if (kind === 'image') {
    const nw = naturalWidth && naturalWidth > 0 ? naturalWidth : 800;
    const nh = naturalHeight && naturalHeight > 0 ? naturalHeight : 600;
    const width = 260;
    const height = Math.max(60, Math.round((width * nh) / nw));
    return { width, height };
  }
  if (kind === 'frame') {
    return { width: 560, height: 400 };
  }
  if (kind === 'swatch') {
    return { width: 120, height: 132 };
  }
  if (kind === 'link') {
    return { width: 260, height: 108 };
  }
  return { width: 240, height: 150 };
}

export function createCanvasElement(input: CreateCanvasElementInput): CanvasElement {
  const now = input.createdAt ?? Date.now();
  const defaults = getDefaultDimensionsForKind(
    input.kind,
    input.naturalWidth,
    input.naturalHeight
  );
  const content =
    input.kind === 'swatch'
      ? normalizeHexColor(input.content) ?? '#B84A39'
      : input.kind === 'link'
      ? sanitizeHttpUrl(input.content) || input.content.trim()
      : input.content;

  return {
    id: input.id ?? createCanvasElementId('ce'),
    boardId: input.boardId,
    kind: input.kind,
    x: Math.round(input.x),
    y: Math.round(input.y),
    width: Math.max(24, Math.round(input.width ?? defaults.width)),
    height: Math.max(24, Math.round(input.height ?? defaults.height)),
    rotation: Number.isFinite(input.rotation) ? Number(input.rotation) : 0,
    zOrder: Number.isFinite(input.zOrder) ? Number(input.zOrder) : 0,
    parentFrameId: input.parentFrameId ?? null,
    content,
    ...(input.thumbnailRef !== undefined ? { thumbnailRef: input.thumbnailRef } : {}),
    ...(input.highDetail !== undefined ? { highDetail: Boolean(input.highDetail) } : {}),
    ...(input.naturalWidth !== undefined ? { naturalWidth: input.naturalWidth } : {}),
    ...(input.naturalHeight !== undefined ? { naturalHeight: input.naturalHeight } : {}),
    aspectLocked:
      input.aspectLocked !== undefined ? input.aspectLocked : input.kind === 'image',
    caption: (input.caption ?? '').trim(),
    sourceUrl: sanitizeHttpUrl(input.sourceUrl ?? ''),
    ...(Array.isArray(input.palette) && input.palette.length > 0
      ? { palette: input.palette }
      : {}),
    createdAt: now,
    updatedAt: now,
  };
}

export function getNextZOrder(
  elements: CanvasElement[],
  forFrame = false
): number {
  if (elements.length === 0) return forFrame ? -10 : 1;
  if (forFrame) {
    const minFrameZ = elements
      .filter((e) => e.kind === 'frame')
      .reduce((min, e) => Math.min(min, e.zOrder), 0);
    return Math.min(-1, minFrameZ - 1);
  }
  return elements.reduce((max, e) => Math.max(max, e.zOrder), 0) + 1;
}

/**
 * Converts legacy MoodboardElement[] (Grid view) into a tidy spatial masonry
 * arrangement for first-time opening in Canvas mode.
 */
export function layoutMoodboardItemsAsCanvasMasonry(
  boardId: string,
  legacyItems: MoodboardElement[],
  imageDimensions?: Record<string, { width: number; height: number }>,
  now = Date.now()
): CanvasElement[] {
  if (legacyItems.length === 0) return [];
  const colCount = legacyItems.length > 8 ? 4 : 3;
  const colWidth = 260;
  const gap = 24;
  const colHeights = new Array<number>(colCount).fill(0);

  return legacyItems.map((legacy, idx) => {
    let shortestCol = 0;
    for (let c = 1; c < colCount; c++) {
      if (colHeights[c] < colHeights[shortestCol]) {
        shortestCol = c;
      }
    }

    const x = shortestCol * (colWidth + gap);
    const y = colHeights[shortestCol];

    let width = colWidth;
    let height = 160;
    let naturalWidth: number | undefined;
    let naturalHeight: number | undefined;

    if (legacy.kind === 'image') {
      const dims = imageDimensions?.[legacy.content];
      naturalWidth = dims?.width;
      naturalHeight = dims?.height;
      const calc = getDefaultDimensionsForKind('image', naturalWidth, naturalHeight);
      width = calc.width;
      height = calc.height;
    } else if (legacy.kind === 'swatch') {
      width = colWidth;
      height = 132;
    } else {
      const approxLines = Math.max(
        2,
        Math.ceil((legacy.content.length + 1) / 30)
      );
      width = colWidth;
      height = Math.min(340, Math.max(110, approxLines * 24 + 54));
    }

    colHeights[shortestCol] = y + height + gap;

    return createCanvasElement({
      id: createCanvasElementId('ce'),
      boardId,
      kind: legacy.kind,
      x,
      y,
      width,
      height,
      rotation: 0,
      zOrder: idx + 1,
      content: legacy.content,
      naturalWidth,
      naturalHeight,
      aspectLocked: legacy.kind === 'image',
      caption: legacy.caption,
      sourceUrl: legacy.sourceUrl,
      palette: legacy.palette,
      createdAt: legacy.createdAt || now,
    });
  });
}

export function screenToWorld(
  screenX: number,
  screenY: number,
  camera: CanvasCamera
): { x: number; y: number } {
  const z = clampCanvasZoom(camera.zoom);
  return {
    x: (screenX - camera.panX) / z,
    y: (screenY - camera.panY) / z,
  };
}

export function zoomCameraAtScreenPoint(
  camera: CanvasCamera,
  nextZoomRaw: number,
  anchorScreenX: number,
  anchorScreenY: number
): CanvasCamera {
  const prevZoom = clampCanvasZoom(camera.zoom);
  const nextZoom = clampCanvasZoom(nextZoomRaw);
  const worldX = (anchorScreenX - camera.panX) / prevZoom;
  const worldY = (anchorScreenY - camera.panY) / prevZoom;
  return {
    panX: anchorScreenX - worldX * nextZoom,
    panY: anchorScreenY - worldY * nextZoom,
    zoom: nextZoom,
  };
}

export function getRotatedElementBounds(el: Pick<CanvasElement, 'x' | 'y' | 'width' | 'height' | 'rotation'>): WorldRect {
  const deg = el.rotation || 0;
  if (Math.abs(deg) < 0.01) {
    return {
      minX: el.x,
      minY: el.y,
      maxX: el.x + el.width,
      maxY: el.y + el.height,
    };
  }
  const rad = (deg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const cx = el.x + el.width / 2;
  const cy = el.y + el.height / 2;
  const bw = el.width * cos + el.height * sin;
  const bh = el.width * sin + el.height * cos;
  return {
    minX: cx - bw / 2,
    minY: cy - bh / 2,
    maxX: cx + bw / 2,
    maxY: cy + bh / 2,
  };
}

export function getVisibleWorldBounds(
  camera: CanvasCamera,
  viewportWidth: number,
  viewportHeight: number,
  marginScreenPx = 140
): WorldRect {
  const topLeft = screenToWorld(-marginScreenPx, -marginScreenPx, camera);
  const bottomRight = screenToWorld(
    viewportWidth + marginScreenPx,
    viewportHeight + marginScreenPx,
    camera
  );
  return {
    minX: topLeft.x,
    minY: topLeft.y,
    maxX: bottomRight.x,
    maxY: bottomRight.y,
  };
}

export function rectsIntersect(a: WorldRect, b: WorldRect): boolean {
  return !(
    a.maxX < b.minX ||
    a.minX > b.maxX ||
    a.maxY < b.minY ||
    a.minY > b.maxY
  );
}

export function isElementVisibleInViewport(
  el: CanvasElement,
  visibleWorld: WorldRect
): boolean {
  return rectsIntersect(getRotatedElementBounds(el), visibleWorld);
}

export function computeBoundsOfElements(elements: CanvasElement[]): WorldRect | null {
  if (elements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    const b = getRotatedElementBounds(el);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, minY, maxX, maxY };
}

export function computeFitCamera(
  elements: CanvasElement[],
  viewportWidth: number,
  viewportHeight: number,
  paddingPx = 48,
  maxAutoZoom = 1.6
): CanvasCamera {
  const safeW = Math.max(120, viewportWidth);
  const safeH = Math.max(120, viewportHeight);
  const bounds = computeBoundsOfElements(elements);
  if (!bounds) {
    return {
      panX: Math.round(safeW / 2),
      panY: Math.round(safeH / 2),
      zoom: 1,
    };
  }
  const contentW = Math.max(1, bounds.maxX - bounds.minX);
  const contentH = Math.max(1, bounds.maxY - bounds.minY);
  const availW = Math.max(40, safeW - paddingPx * 2);
  const availH = Math.max(40, safeH - paddingPx * 2);
  const zoom = clampCanvasZoom(
    Math.min(maxAutoZoom, Math.min(availW / contentW, availH / contentH))
  );
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  return {
    panX: safeW / 2 - cx * zoom,
    panY: safeH / 2 - cy * zoom,
    zoom,
  };
}

export function findContainingFrame(
  el: CanvasElement,
  allElements: CanvasElement[]
): CanvasElement | null {
  if (el.kind === 'frame') return null;
  const cx = el.x + el.width / 2;
  const cy = el.y + el.height / 2;
  const frames = allElements
    .filter((f) => f.kind === 'frame' && f.id !== el.id)
    .sort((a, b) => b.zOrder - a.zOrder);
  for (const frame of frames) {
    if (
      cx >= frame.x &&
      cx <= frame.x + frame.width &&
      cy >= frame.y &&
      cy <= frame.y + frame.height
    ) {
      return frame;
    }
  }
  return null;
}

/**
 * Expands a drag selection so that dragging a Frame also includes its direct children.
 */
export function expandMovedSelectionWithFrameChildren(
  selectedIds: Set<string>,
  elements: CanvasElement[]
): Set<string> {
  const moved = new Set<string>(selectedIds);
  for (const el of elements) {
    if (el.parentFrameId && selectedIds.has(el.parentFrameId)) {
      moved.add(el.id);
    }
  }
  return moved;
}

/**
 * Re-evaluates parentFrameId for non-frame elements after a drag/drop finishes.
 */
export function syncFrameMemberships(
  elements: CanvasElement[],
  targetIds: Set<string>,
  now = Date.now()
): { nextElements: CanvasElement[]; changedIds: string[] } {
  const changedIds: string[] = [];
  const nextElements = elements.map((el) => {
    if (el.kind === 'frame' || !targetIds.has(el.id)) return el;
    const frame = findContainingFrame(el, elements);
    const nextParent = frame ? frame.id : null;
    if ((el.parentFrameId ?? null) !== nextParent) {
      changedIds.push(el.id);
      return {
        ...el,
        parentFrameId: nextParent,
        updatedAt: now,
      };
    }
    return el;
  });
  return { nextElements, changedIds };
}

export function elementsIntersectingMarquee(
  elements: CanvasElement[],
  marqueeWorld: WorldRect
): CanvasElement[] {
  const norm: WorldRect = {
    minX: Math.min(marqueeWorld.minX, marqueeWorld.maxX),
    minY: Math.min(marqueeWorld.minY, marqueeWorld.maxY),
    maxX: Math.max(marqueeWorld.minX, marqueeWorld.maxX),
    maxY: Math.max(marqueeWorld.minY, marqueeWorld.maxY),
  };
  return elements.filter((el) => rectsIntersect(getRotatedElementBounds(el), norm));
}

export type CanvasArrangeMode = 'grid' | 'row' | 'column' | 'masonry';

export function arrangeSelectedElements(
  elements: CanvasElement[],
  selectedIds: Set<string>,
  mode: CanvasArrangeMode,
  gap = 20,
  now = Date.now()
): CanvasElement[] {
  const selected = elements.filter((el) => selectedIds.has(el.id));
  if (selected.length < 2) return elements;

  const sorted = [...selected].sort((a, b) =>
    Math.abs(a.y - b.y) > 40 ? a.y - b.y : a.x - b.x
  );
  const anchorX = Math.min(...sorted.map((s) => s.x));
  const anchorY = Math.min(...sorted.map((s) => s.y));

  const positions = new Map<string, { x: number; y: number }>();

  if (mode === 'row') {
    let cursorX = anchorX;
    for (const el of sorted) {
      positions.set(el.id, { x: cursorX, y: anchorY });
      cursorX += el.width + gap;
    }
  } else if (mode === 'column') {
    let cursorY = anchorY;
    for (const el of sorted) {
      positions.set(el.id, { x: anchorX, y: cursorY });
      cursorY += el.height + gap;
    }
  } else if (mode === 'grid') {
    const cols = Math.max(2, Math.ceil(Math.sqrt(sorted.length)));
    const cellW = Math.max(...sorted.map((s) => s.width));
    const cellH = Math.max(...sorted.map((s) => s.height));
    sorted.forEach((el, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      positions.set(el.id, {
        x: Math.round(anchorX + col * (cellW + gap)),
        y: Math.round(anchorY + row * (cellH + gap)),
      });
    });
  } else {
    // masonry
    const cols = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(sorted.length))));
    const colWidth = Math.max(
      180,
      Math.round(
        sorted.reduce((sum, s) => sum + s.width, 0) / sorted.length
      )
    );
    const colHeights = new Array<number>(cols).fill(anchorY);
    for (const el of sorted) {
      let bestCol = 0;
      for (let c = 1; c < cols; c++) {
        if (colHeights[c] < colHeights[bestCol]) bestCol = c;
      }
      const x = Math.round(anchorX + bestCol * (colWidth + gap));
      const y = Math.round(colHeights[bestCol]);
      positions.set(el.id, { x, y });
      colHeights[bestCol] = y + el.height + gap;
    }
  }

  return elements.map((el) => {
    const pos = positions.get(el.id);
    if (!pos) return el;
    return {
      ...el,
      x: pos.x,
      y: pos.y,
      updatedAt: now,
    };
  });
}

export type CanvasNormalizeScaleMode = 'same-height' | 'same-area';

export function normalizeSelectedImageScales(
  elements: CanvasElement[],
  selectedIds: Set<string>,
  mode: CanvasNormalizeScaleMode,
  now = Date.now()
): CanvasElement[] {
  const images = elements.filter(
    (el) => selectedIds.has(el.id) && el.kind === 'image'
  );
  if (images.length < 2) return elements;

  const updates = new Map<string, { width: number; height: number }>();

  if (mode === 'same-height') {
    const avgHeight = Math.max(
      60,
      Math.round(images.reduce((s, el) => s + el.height, 0) / images.length)
    );
    for (const el of images) {
      const ratio = el.width / Math.max(1, el.height);
      updates.set(el.id, {
        height: avgHeight,
        width: Math.max(40, Math.round(avgHeight * ratio)),
      });
    }
  } else {
    const avgArea =
      images.reduce((s, el) => s + el.width * el.height, 0) / images.length;
    for (const el of images) {
      const ratio = el.width / Math.max(1, el.height);
      const nextH = Math.max(40, Math.round(Math.sqrt(avgArea / ratio)));
      const nextW = Math.max(40, Math.round(nextH * ratio));
      updates.set(el.id, { width: nextW, height: nextH });
    }
  }

  return elements.map((el) => {
    const size = updates.get(el.id);
    if (!size) return el;
    return {
      ...el,
      width: size.width,
      height: size.height,
      updatedAt: now,
    };
  });
}

export function stepElementsZOrder(
  elements: CanvasElement[],
  selectedIds: Set<string>,
  direction: 'forward' | 'backward',
  now = Date.now()
): { nextElements: CanvasElement[]; changedElements: CanvasElement[] } {
  const sorted = [...elements].sort(
    (a, b) => a.zOrder - b.zOrder || a.createdAt - b.createdAt
  );
  const reordered = [...sorted];

  if (direction === 'forward') {
    for (let i = reordered.length - 2; i >= 0; i--) {
      if (
        selectedIds.has(reordered[i].id) &&
        !selectedIds.has(reordered[i + 1].id)
      ) {
        [reordered[i], reordered[i + 1]] = [reordered[i + 1], reordered[i]];
      }
    }
  } else {
    for (let i = 1; i < reordered.length; i++) {
      if (
        selectedIds.has(reordered[i].id) &&
        !selectedIds.has(reordered[i - 1].id)
      ) {
        [reordered[i], reordered[i - 1]] = [reordered[i - 1], reordered[i]];
      }
    }
  }

  const changedElements: CanvasElement[] = [];
  const nextZMap = new Map<string, number>();
  reordered.forEach((el, idx) => {
    const targetZ = idx + 1;
    nextZMap.set(el.id, targetZ);
  });

  const nextElements = elements.map((el) => {
    const targetZ = nextZMap.get(el.id) ?? el.zOrder;
    if (targetZ !== el.zOrder) {
      const updated = { ...el, zOrder: targetZ, updatedAt: now };
      changedElements.push(updated);
      return updated;
    }
    return el;
  });

  return { nextElements, changedElements };
}

export function createPaletteSwatchElementsBesideImage(
  imageEl: CanvasElement,
  hexes: string[],
  existingElements: CanvasElement[],
  now = Date.now()
): CanvasElement[] {
  const clean = hexes
    .map((h) => normalizeHexColor(h))
    .filter((h): h is string => Boolean(h))
    .slice(0, 5);
  if (clean.length === 0) return [];

  let nextZ = getNextZOrder(existingElements, false);
  const swatchW = 92;
  const swatchH = 96;
  const gap = 10;
  const startX = Math.round(imageEl.x + imageEl.width + 16);
  const startY = Math.round(imageEl.y);

  return clean.map((hex, idx) =>
    createCanvasElement({
      id: createCanvasElementId('sw'),
      boardId: imageEl.boardId,
      kind: 'swatch',
      x: startX,
      y: startY + idx * (swatchH + gap),
      width: swatchW,
      height: swatchH,
      zOrder: nextZ++,
      parentFrameId: imageEl.parentFrameId ?? null,
      content: hex,
      caption: imageEl.caption ? `${imageEl.caption} (${idx + 1})` : '',
      createdAt: now + idx,
    })
  );
}

export function duplicateCanvasElements(
  elements: CanvasElement[],
  selectedIds: Set<string>,
  offset = 28,
  now = Date.now()
): { nextElements: CanvasElement[]; createdElements: CanvasElement[] } {
  const source = elements.filter((el) => selectedIds.has(el.id));
  if (source.length === 0) {
    return { nextElements: elements, createdElements: [] };
  }
  const frameIdMap = new Map<string, string>();
  for (const el of source) {
    if (el.kind === 'frame') {
      frameIdMap.set(el.id, createCanvasElementId('fr'));
    }
  }
  let nextZ = getNextZOrder(elements, false);
  const createdElements: CanvasElement[] = source.map((el, idx) => {
    const newId =
      el.kind === 'frame'
        ? frameIdMap.get(el.id) ?? createCanvasElementId('fr')
        : createCanvasElementId('ce');
    const mappedParent =
      el.parentFrameId && frameIdMap.has(el.parentFrameId)
        ? frameIdMap.get(el.parentFrameId) ?? null
        : el.parentFrameId ?? null;
    return {
      ...el,
      id: newId,
      x: el.x + offset,
      y: el.y + offset,
      zOrder: el.kind === 'frame' ? el.zOrder : nextZ++,
      parentFrameId: mappedParent,
      createdAt: now + idx,
      updatedAt: now + idx,
    };
  });
  return {
    nextElements: [...elements, ...createdElements],
    createdElements,
  };
}

export function computeExportViewport(
  elements: CanvasElement[],
  maxLongSide = MAX_CANVAS_EXPORT_LONG_SIDE,
  padding = 48
): {
  bounds: WorldRect;
  width: number;
  height: number;
  scale: number;
} {
  const bounds = computeBoundsOfElements(elements) ?? {
    minX: 0,
    minY: 0,
    maxX: 1200,
    maxY: 800,
  };
  const padded: WorldRect = {
    minX: bounds.minX - padding,
    minY: bounds.minY - padding,
    maxX: bounds.maxX + padding,
    maxY: bounds.maxY + padding,
  };
  const worldW = Math.max(100, padded.maxX - padded.minX);
  const worldH = Math.max(100, padded.maxY - padded.minY);
  const longSide = Math.max(worldW, worldH);
  const preferredScale = longSide <= maxLongSide ? Math.min(2, maxLongSide / longSide) : maxLongSide / longSide;
  const scale = Math.max(0.1, preferredScale);
  const width = Math.max(1, Math.min(maxLongSide, Math.round(worldW * scale)));
  const height = Math.max(1, Math.min(maxLongSide, Math.round(worldH * scale)));
  return { bounds: padded, width, height, scale };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const out: string[] = [];
  const paragraphs = text.split('\n');
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${line} ${words[i]}`;
      if (ctx.measureText(test).width <= maxWidth) {
        line = test;
      } else {
        out.push(line);
        line = words[i];
      }
    }
    out.push(line);
  }
  return out;
}

function loadDomImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function renderCanvasBoardToPngBlob(
  elements: CanvasElement[],
  options: {
    backgroundColor: string;
    cardBg: string;
    borderColor: string;
    textColor: string;
    mutedColor: string;
    resolveImageDataUrl: (ref: string) => Promise<string | null>;
  }
): Promise<Blob> {
  if (typeof document === 'undefined') {
    throw new Error('PNG export requires a browser canvas.');
  }
  const { bounds, width, height, scale } = computeExportViewport(elements);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize 2D export canvas.');

  ctx.fillStyle = options.backgroundColor;
  ctx.fillRect(0, 0, width, height);
  ctx.scale(scale, scale);
  ctx.translate(-bounds.minX, -bounds.minY);

  const sorted = [...elements].sort(
    (a, b) => a.zOrder - b.zOrder || a.createdAt - b.createdAt
  );

  // Preload image elements in parallel
  const loadedBitmaps = new Map<string, HTMLImageElement>();
  await Promise.all(
    sorted
      .filter((e) => e.kind === 'image' && e.content)
      .map(async (el) => {
        const dataUrl = await options.resolveImageDataUrl(el.content);
        if (!dataUrl) return;
        const img = await loadDomImage(dataUrl);
        if (img) loadedBitmaps.set(el.id, img);
      })
  );

  for (const el of sorted) {
    ctx.save();
    const cx = el.x + el.width / 2;
    const cy = el.y + el.height / 2;
    ctx.translate(cx, cy);
    if (el.rotation) {
      ctx.rotate((el.rotation * Math.PI) / 180);
    }
    const rx = -el.width / 2;
    const ry = -el.height / 2;

    if (el.kind === 'frame') {
      ctx.strokeStyle = options.borderColor;
      ctx.lineWidth = 1.5;
      drawRoundedRectPath(ctx, rx, ry, el.width, el.height, 6);
      ctx.stroke();
      ctx.fillStyle = options.mutedColor;
      ctx.font = '500 13px sans-serif';
      ctx.fillText(el.content || 'Frame', rx + 10, ry - 8);
    } else if (el.kind === 'image') {
      drawRoundedRectPath(ctx, rx, ry, el.width, el.height, 4);
      ctx.fillStyle = options.cardBg;
      ctx.fill();
      const bmp = loadedBitmaps.get(el.id);
      if (bmp) {
        ctx.save();
        drawRoundedRectPath(ctx, rx, ry, el.width, el.height, 4);
        ctx.clip();
        ctx.drawImage(bmp, rx, ry, el.width, el.height);
        ctx.restore();
      }
      ctx.strokeStyle = options.borderColor;
      ctx.lineWidth = 1;
      drawRoundedRectPath(ctx, rx, ry, el.width, el.height, 4);
      ctx.stroke();
    } else if (el.kind === 'swatch') {
      drawRoundedRectPath(ctx, rx, ry, el.width, el.height, 6);
      ctx.fillStyle = options.cardBg;
      ctx.fill();
      ctx.strokeStyle = options.borderColor;
      ctx.lineWidth = 1;
      ctx.stroke();

      const colorH = Math.max(20, el.height - 34);
      ctx.fillStyle = normalizeHexColor(el.content) ?? '#B84A39';
      ctx.fillRect(rx + 1, ry + 1, el.width - 2, colorH);
      ctx.fillStyle = options.textColor;
      ctx.font = '500 12px monospace';
      ctx.fillText(el.content.toUpperCase(), rx + 10, ry + colorH + 21);
    } else if (el.kind === 'link') {
      drawRoundedRectPath(ctx, rx, ry, el.width, el.height, 6);
      ctx.fillStyle = options.cardBg;
      ctx.fill();
      ctx.strokeStyle = options.borderColor;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = options.textColor;
      ctx.font = '500 13px sans-serif';
      const title = el.caption || el.content || 'Link';
      ctx.fillText(title.slice(0, 42), rx + 12, ry + 26, el.width - 24);
      ctx.fillStyle = options.mutedColor;
      ctx.font = '400 11px sans-serif';
      ctx.fillText(el.content.slice(0, 56), rx + 12, ry + 48, el.width - 24);
    } else {
      // text note
      drawRoundedRectPath(ctx, rx, ry, el.width, el.height, 6);
      ctx.fillStyle = options.cardBg;
      ctx.fill();
      ctx.strokeStyle = options.borderColor;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = options.textColor;
      ctx.font = '400 13px sans-serif';
      const lines = wrapTextLines(ctx, el.content || '', el.width - 24);
      let lineY = ry + 24;
      for (const line of lines) {
        if (lineY > ry + el.height - 10) break;
        ctx.fillText(line, rx + 12, lineY);
        lineY += 19;
      }
    }

    ctx.restore();
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Could not encode PNG image.'));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });
}
