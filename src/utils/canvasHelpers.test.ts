import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import type { CanvasElement, MoodboardElement } from '../types/workspace.ts';
import {
  arrangeSelectedElements,
  computeExportViewport,
  computeFitCamera,
  createCanvasElement,
  createPaletteSwatchElementsBesideImage,
  duplicateCanvasElements,
  elementsIntersectingMarquee,
  expandMovedSelectionWithFrameChildren,
  getVisibleWorldBounds,
  isElementVisibleInViewport,
  layoutMoodboardItemsAsCanvasMasonry,
  normalizeSelectedImageScales,
  stepElementsZOrder,
  syncFrameMemberships,
  zoomCameraAtScreenPoint,
} from './canvasHelpers.ts';
import { formatHashRoute, parseHashRoute } from './hashRoute.ts';

function runCanvasHelperTests() {
  // 1. Route redirects and popout parsing
  const legacyMb = parseHashRoute('#/moodboard/mb-123');
  assert.equal(legacyMb.view, 'moodboards');
  assert.equal(legacyMb.moodboardId, 'mb-123');
  assert.equal(legacyMb.redirectedFromMoodboard, true);

  const legacyMbs = parseHashRoute('#/moodboards');
  assert.equal(legacyMbs.view, 'moodboards');
  assert.equal(legacyMbs.redirectedFromMoodboard, true);

  const canonical = parseHashRoute('#/canvas/mb-123?popout=1');
  assert.equal(canonical.view, 'moodboards');
  assert.equal(canonical.moodboardId, 'mb-123');
  assert.equal(canonical.isCanvasPopout, true);
  assert.equal(canonical.redirectedFromMoodboard, undefined);
  assert.equal(formatHashRoute('moodboards', 'mb-123'), '#/canvas/mb-123');
  assert.equal(
    formatHashRoute('moodboards', 'mb-123', null, { popout: true }),
    '#/canvas/mb-123?popout=1'
  );

  // 2. Masonry initial migration from Grid items
  const legacyItems: MoodboardElement[] = [
    {
      id: 'm1',
      kind: 'image',
      content: 'file://img1',
      caption: 'Ref 1',
      sourceUrl: '',
      palette: ['#112233', '#AABBCC'],
      createdAt: 100,
    },
    {
      id: 'm2',
      kind: 'text',
      content: 'Key lighting note',
      caption: '',
      sourceUrl: '',
      createdAt: 200,
    },
    {
      id: 'm3',
      kind: 'swatch',
      content: '#D9480F',
      caption: 'Warm accent',
      sourceUrl: '',
      createdAt: 300,
    },
  ];
  const converted = layoutMoodboardItemsAsCanvasMasonry('board-1', legacyItems, {
    'file://img1': { width: 1200, height: 800 },
  });
  assert.equal(converted.length, 3);
  assert.equal(converted[0].width, 260);
  assert.equal(converted[0].height, 173);
  assert.deepEqual(converted[0].palette, ['#112233', '#AABBCC']);
  assert.ok(converted[1].x > converted[0].x);
  assert.ok(converted[2].x > converted[1].x);

  // 3. Viewport culling & camera zoom
  const cam = { panX: 100, panY: 50, zoom: 1 };
  const visible = getVisibleWorldBounds(cam, 1000, 700, 0);
  const inside = createCanvasElement({
    boardId: 'b',
    kind: 'text',
    x: 50,
    y: 50,
    width: 200,
    height: 100,
    content: 'Visible',
  });
  const outside = createCanvasElement({
    boardId: 'b',
    kind: 'text',
    x: 4000,
    y: 4000,
    width: 200,
    height: 100,
    content: 'Far',
  });
  assert.equal(isElementVisibleInViewport(inside, visible), true);
  assert.equal(isElementVisibleInViewport(outside, visible), false);

  const zoomed = zoomCameraAtScreenPoint(cam, 2, 300, 250);
  assert.equal(zoomed.zoom, 2);
  // Screen anchor (300, 250) maps to the exact same world coordinates before & after zoom
  assert.equal((300 - cam.panX) / cam.zoom, (300 - zoomed.panX) / zoomed.zoom);
  assert.equal((250 - cam.panY) / cam.zoom, (250 - zoomed.panY) / zoomed.zoom);

  // 4. Frame membership attach/detach and moving children with frame
  const frame = createCanvasElement({
    id: 'fr-1',
    boardId: 'b',
    kind: 'frame',
    x: 0,
    y: 0,
    width: 500,
    height: 400,
    zOrder: -1,
    content: 'Act 1',
  });
  const child = createCanvasElement({
    id: 'ce-1',
    boardId: 'b',
    kind: 'text',
    x: 40,
    y: 40,
    width: 120,
    height: 80,
    zOrder: 1,
    content: 'Inside',
  });
  const { nextElements: attached } = syncFrameMemberships(
    [frame, child],
    new Set(['ce-1'])
  );
  assert.equal(attached.find((e) => e.id === 'ce-1')?.parentFrameId, 'fr-1');
  const expanded = expandMovedSelectionWithFrameChildren(
    new Set(['fr-1']),
    attached
  );
  assert.equal(expanded.has('ce-1'), true);

  // 5. Arrange & Normalize scale
  const imgA = createCanvasElement({
    id: 'ia',
    boardId: 'b',
    kind: 'image',
    x: 0,
    y: 0,
    width: 400,
    height: 200,
    content: 'file://a',
  });
  const imgB = createCanvasElement({
    id: 'ib',
    boardId: 'b',
    kind: 'image',
    x: 500,
    y: 50,
    width: 200,
    height: 400,
    content: 'file://b',
  });
  const arrangedRow = arrangeSelectedElements(
    [imgA, imgB],
    new Set(['ia', 'ib']),
    'row',
    20
  );
  assert.equal(arrangedRow[1].x, 420);
  assert.equal(arrangedRow[1].y, 0);

  const normalizedHeight = normalizeSelectedImageScales(
    [imgA, imgB],
    new Set(['ia', 'ib']),
    'same-height'
  );
  assert.equal(normalizedHeight[0].height, 300);
  assert.equal(normalizedHeight[1].height, 300);
  assert.equal(normalizedHeight[0].width, 600);
  assert.equal(normalizedHeight[1].width, 150);

  // 6. Z-order stepping & palette swatch creation & duplicate & PNG bounds
  const { nextElements: stepped } = stepElementsZOrder(
    [
      { ...imgA, zOrder: 1 },
      { ...imgB, zOrder: 2 },
    ],
    new Set(['ia']),
    'forward'
  );
  assert.ok(
    (stepped.find((e) => e.id === 'ia')?.zOrder ?? 0) >
      (stepped.find((e) => e.id === 'ib')?.zOrder ?? 0)
  );

  const swatches = createPaletteSwatchElementsBesideImage(
    imgA,
    ['#111111', '#222222', '#333333', '#444444', '#555555'],
    [imgA]
  );
  assert.equal(swatches.length, 5);
  assert.ok(swatches.every((s) => s.kind === 'swatch' && s.x === imgA.x + imgA.width + 16));

  const { createdElements } = duplicateCanvasElements(
    [frame, { ...child, parentFrameId: 'fr-1' }],
    new Set(['fr-1', 'ce-1']),
    30
  );
  assert.equal(createdElements.length, 2);
  const dupFrame = createdElements.find((e) => e.kind === 'frame');
  const dupChild = createdElements.find((e) => e.kind === 'text');
  assert.equal(dupChild?.parentFrameId, dupFrame?.id);

  // Marquee & fit camera & PNG export dimensions capped <= 4096
  const marqueeHits = elementsIntersectingMarquee([imgA, imgB], {
    minX: -10,
    minY: -10,
    maxX: 100,
    maxY: 100,
  });
  assert.deepEqual(
    marqueeHits.map((m) => m.id),
    ['ia']
  );

  const fit = computeFitCamera([imgA, imgB], 1200, 800);
  assert.ok(fit.zoom >= 0.05 && fit.zoom <= 1.6);

  const exportVp = computeExportViewport([
    createCanvasElement({
      boardId: 'b',
      kind: 'frame',
      x: 0,
      y: 0,
      width: 9000,
      height: 4500,
      content: 'Huge',
    }),
  ]);
  assert.ok(exportVp.width <= 4096 && exportVp.height <= 4096);
}

describe('canvasHelpers', () => {
  test('canvas routes, masonry migration, viewport culling, frames, arrange, palette swatches, and export bounds', () => {
    runCanvasHelperTests();
  });
});
