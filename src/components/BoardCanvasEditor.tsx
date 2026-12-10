import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import {
  ChevronDown,
  Download,
  ExternalLink,
  ImagePlus,
  Lock,
  Maximize2,
  Minimize2,
  Plus,
  Redo2,
  RotateCw,
  Undo2,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { CanvasElement, CanvasElementKind } from '../types/workspace.ts';
import {
  CANVAS_LARGE_BOARD_WARNING_COUNT,
  CANVAS_THUMBNAIL_ZOOM_THRESHOLD,
  arrangeSelectedElements,
  clampCanvasZoom,
  computeBoundsOfElements,
  computeFitCamera,
  createCanvasElement,
  createCanvasElementId,
  createPaletteSwatchElementsBesideImage,
  duplicateCanvasElements,
  elementsIntersectingMarquee,
  expandMovedSelectionWithFrameChildren,
  getNextZOrder,
  getVisibleWorldBounds,
  isElementVisibleInViewport,
  normalizeSelectedImageScales,
  renderCanvasBoardToPngBlob,
  screenToWorld,
  stepElementsZOrder,
  syncFrameMemberships,
  zoomCameraAtScreenPoint,
  type CanvasArrangeMode,
  type CanvasCamera,
  type CanvasNormalizeScaleMode,
} from '../utils/canvasHelpers.ts';
import {
  extractPaletteFromImageSource,
  normalizeHexColor,
  sanitizeHttpUrl,
} from '../utils/creativeRoomsHelpers.ts';
import {
  getCachedImage,
  loadImage,
  saveCanvasImageWithThumbnail,
} from '../utils/imageStore.ts';
import { copyTextToClipboard } from '../utils/promptHelpers.ts';

interface BoardCanvasEditorProps {
  uid: string;
  boardId: string;
  boardTitle: string;
  elements: CanvasElement[];
  loading: boolean;
  isPopout?: boolean;
  onChangeElements: (next: CanvasElement[]) => void;
  onCommitChanges: (upserts: CanvasElement[], deleteIds?: string[]) => Promise<void>;
  onOpenPopout: () => void;
  onExitPopout?: () => void;
  onNotify: (title: string, summary: string) => void;
}

interface CanvasTileImageProps {
  imageRef: string;
  thumbnailRef?: string | null;
  alt: string;
  preferThumbnail: boolean;
}

function CanvasTileImage({
  imageRef,
  thumbnailRef,
  alt,
  preferThumbnail,
}: CanvasTileImageProps) {
  const desiredRef =
    preferThumbnail && thumbnailRef ? thumbnailRef : imageRef;

  const [resolvedSrc, setResolvedSrc] = useState<string>(() => {
    const direct = getCachedImage(desiredRef)?.dataUrl;
    if (direct) return direct;
    if (thumbnailRef) {
      const thumb = getCachedImage(thumbnailRef)?.dataUrl;
      if (thumb) return thumb;
    }
    const full = getCachedImage(imageRef)?.dataUrl;
    if (full) return full;
    return desiredRef.startsWith('file://') ? '' : desiredRef;
  });

  useEffect(() => {
    const syncHit = getCachedImage(desiredRef)?.dataUrl;
    if (syncHit) {
      setResolvedSrc(syncHit);
      return;
    }
    if (!desiredRef.startsWith('file://')) {
      setResolvedSrc(desiredRef);
      return;
    }
    // Keep cached thumbnail while full image loads
    if (thumbnailRef) {
      const thumb = getCachedImage(thumbnailRef)?.dataUrl;
      if (thumb) setResolvedSrc(thumb);
    }
    let active = true;
    void loadImage(desiredRef).then((rec) => {
      if (!active) return;
      if (rec?.dataUrl) {
        setResolvedSrc(rec.dataUrl);
      } else if (desiredRef !== imageRef) {
        void loadImage(imageRef).then((fallbackRec) => {
          if (active && fallbackRec?.dataUrl) {
            setResolvedSrc(fallbackRec.dataUrl);
          }
        });
      }
    });
    return () => {
      active = false;
    };
  }, [desiredRef, imageRef, thumbnailRef]);

  if (!resolvedSrc) {
    return (
      <div
        aria-hidden="true"
        className="w-full h-full bg-[var(--bg-subtle)] border border-[var(--border-hairline)]"
      />
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      draggable={false}
      referrerPolicy="no-referrer"
      className="w-full h-full object-cover select-none pointer-events-none block"
    />
  );
}

type ActiveGesture =
  | {
      kind: 'pan';
      startScreenX: number;
      startScreenY: number;
      startPanX: number;
      startPanY: number;
    }
  | {
      kind: 'marquee';
      startWorldX: number;
      startWorldY: number;
      currentWorldX: number;
      currentWorldY: number;
      additive: boolean;
    }
  | {
      kind: 'move';
      startWorldX: number;
      startWorldY: number;
      movedIds: Set<string>;
      initialPositions: Map<string, { x: number; y: number }>;
      hasMoved: boolean;
    }
  | {
      kind: 'resize';
      elementId: string;
      corner: 'nw' | 'ne' | 'sw' | 'se';
      startWorldX: number;
      startWorldY: number;
      initial: { x: number; y: number; width: number; height: number };
      lockAspect: boolean;
      hasMoved: boolean;
    }
  | {
      kind: 'rotate';
      elementId: string;
      centerX: number;
      centerY: number;
      startAngleRad: number;
      initialRotation: number;
      hasMoved: boolean;
    };

export function BoardCanvasEditor({
  uid,
  boardId,
  boardTitle,
  elements,
  loading,
  isPopout = false,
  onChangeElements,
  onCommitChanges,
  onOpenPopout,
  onExitPopout,
  onNotify,
}: BoardCanvasEditorProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const arrangeMenuRef = useRef<HTMLDivElement | null>(null);

  const [viewportSize, setViewportSize] = useState({ width: 960, height: 600 });
  const [camera, setCamera] = useState<CanvasCamera>({
    panX: 80,
    panY: 80,
    zoom: 1,
  });
  const initialFitDoneBoardRef = useRef<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [grayscaleView, setGrayscaleView] = useState(false);
  const [mirrorView, setMirrorView] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [highDetailNextUpload, setHighDetailNextUpload] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const [extractingId, setExtractingId] = useState<string | null>(null);
  const [copiedHex, setCopiedHex] = useState<string | null>(null);

  // Add popovers
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [arrangeMenuOpen, setArrangeMenuOpen] = useState(false);
  const [inlinePromptKind, setInlinePromptKind] = useState<
    'none' | 'swatch' | 'link' | 'frame'
  >('none');
  const [swatchHexDraft, setSwatchHexDraft] = useState('#D9480F');
  const [linkUrlDraft, setLinkUrlDraft] = useState('');
  const [linkLabelDraft, setLinkLabelDraft] = useState('');
  const [frameTitleDraft, setFrameTitleDraft] = useState('Group');

  // Session Undo / Redo stacks
  const [undoStack, setUndoStack] = useState<CanvasElement[][]>([]);
  const [redoStack, setRedoStack] = useState<CanvasElement[][]>([]);

  // Debounced text edit timer
  const textFlushTimerRef = useRef<number | null>(null);
  const pendingTextDirtyIdsRef = useRef<Set<string>>(new Set());
  const latestElementsRef = useRef(elements);
  latestElementsRef.current = elements;

  const gestureRef = useRef<ActiveGesture | null>(null);
  const activeTouchPointersRef = useRef<Map<number, { x: number; y: number }>>(
    new Map()
  );
  const pinchStartRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    camera: CanvasCamera;
  } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<{
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  } | null>(null);
  const [dropActive, setDropActive] = useState(false);

  // Measure canvas viewport dynamically
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ width: rect.width, height: rect.height });
      }
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  // Reset board-scoped UI state when switching boards
  useEffect(() => {
    setSelectedIds(new Set());
    setEditingTextId(null);
    setUndoStack([]);
    setRedoStack([]);
    initialFitDoneBoardRef.current = null;
  }, [boardId]);

  // Fit all once on first load of elements for a board
  useEffect(() => {
    if (loading) return;
    if (initialFitDoneBoardRef.current === boardId) return;
    initialFitDoneBoardRef.current = boardId;
    if (elements.length > 0) {
      setCamera(
        computeFitCamera(elements, viewportSize.width, viewportSize.height)
      );
    } else {
      setCamera({
        panX: Math.round(viewportSize.width / 2),
        panY: Math.round(viewportSize.height / 2),
        zoom: 1,
      });
    }
  }, [boardId, elements, loading, viewportSize.height, viewportSize.width]);

  // Close menus on outside click
  useEffect(() => {
    if (!addMenuOpen && !arrangeMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (addMenuRef.current && !addMenuRef.current.contains(t)) {
        setAddMenuOpen(false);
      }
      if (arrangeMenuRef.current && !arrangeMenuRef.current.contains(t)) {
        setArrangeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [addMenuOpen, arrangeMenuOpen]);

  // Flush any debounced text edits on unmount or board change
  const flushPendingTextEdits = useCallback(() => {
    if (textFlushTimerRef.current !== null) {
      window.clearTimeout(textFlushTimerRef.current);
      textFlushTimerRef.current = null;
    }
    const dirtyIds = Array.from(pendingTextDirtyIdsRef.current);
    pendingTextDirtyIdsRef.current.clear();
    if (dirtyIds.length === 0) return;
    const byId = new Map(latestElementsRef.current.map((e) => [e.id, e]));
    const upserts = dirtyIds
      .map((id) => byId.get(id))
      .filter((e): e is CanvasElement => Boolean(e));
    if (upserts.length > 0) {
      void onCommitChanges(upserts);
    }
  }, [onCommitChanges]);

  useEffect(() => {
    return () => {
      flushPendingTextEdits();
    };
  }, [boardId, flushPendingTextEdits]);

  const scheduleDebouncedElementCommit = useCallback(
    (elementId: string) => {
      pendingTextDirtyIdsRef.current.add(elementId);
      if (textFlushTimerRef.current !== null) {
        window.clearTimeout(textFlushTimerRef.current);
      }
      textFlushTimerRef.current = window.setTimeout(() => {
        flushPendingTextEdits();
      }, 1500);
    },
    [flushPendingTextEdits]
  );

  const pushSessionUndo = useCallback((snapshot: CanvasElement[]) => {
    setUndoStack((prev) => [...prev.slice(-39), snapshot]);
    setRedoStack([]);
  }, []);

  const commitTransition = useCallback(
    (
      prevElements: CanvasElement[],
      nextElements: CanvasElement[],
      options?: { recordUndo?: boolean }
    ) => {
      if (options?.recordUndo !== false) {
        pushSessionUndo(prevElements);
      }
      onChangeElements(nextElements);

      const prevMap = new Map(prevElements.map((e) => [e.id, e]));
      const nextMap = new Map(nextElements.map((e) => [e.id, e]));

      const upserts: CanvasElement[] = [];
      for (const el of nextElements) {
        const old = prevMap.get(el.id);
        if (!old || old !== el) {
          upserts.push(el);
        }
      }
      const deleteIds: string[] = [];
      for (const old of prevElements) {
        if (!nextMap.has(old.id)) {
          deleteIds.push(old.id);
        }
      }
      if (upserts.length > 0 || deleteIds.length > 0) {
        void onCommitChanges(upserts, deleteIds);
      }
    },
    [onChangeElements, onCommitChanges, pushSessionUndo]
  );

  const handleSessionUndo = useCallback(() => {
    if (locked || undoStack.length === 0) return;
    flushPendingTextEdits();
    const target = undoStack[undoStack.length - 1];
    const remainingUndo = undoStack.slice(0, -1);
    setRedoStack((r) => [...r, elements]);
    setUndoStack(remainingUndo);
    commitTransition(elements, target, { recordUndo: false });
    setSelectedIds((prev) => {
      const nextSet = new Set<string>();
      const validIds = new Set(target.map((e) => e.id));
      for (const id of prev) {
        if (validIds.has(id)) nextSet.add(id);
      }
      return nextSet;
    });
  }, [commitTransition, elements, flushPendingTextEdits, locked, undoStack]);

  const handleSessionRedo = useCallback(() => {
    if (locked || redoStack.length === 0) return;
    flushPendingTextEdits();
    const target = redoStack[redoStack.length - 1];
    const remainingRedo = redoStack.slice(0, -1);
    setUndoStack((u) => [...u, elements]);
    setRedoStack(remainingRedo);
    commitTransition(elements, target, { recordUndo: false });
  }, [commitTransition, elements, flushPendingTextEdits, locked, redoStack]);

  const handleFitAll = useCallback(() => {
    setCamera(
      computeFitCamera(elements, viewportSize.width, viewportSize.height)
    );
  }, [elements, viewportSize.height, viewportSize.width]);

  const handleFocusSelection = useCallback(() => {
    const selected = elements.filter((e) => selectedIds.has(e.id));
    if (selected.length === 0) {
      handleFitAll();
      return;
    }
    setCamera(
      computeFitCamera(selected, viewportSize.width, viewportSize.height, 56, 3.0)
    );
  }, [elements, handleFitAll, selectedIds, viewportSize.height, viewportSize.width]);

  const getViewportCenterWorld = useCallback(() => {
    return screenToWorld(
      viewportSize.width / 2,
      viewportSize.height / 2,
      camera
    );
  }, [camera, viewportSize.height, viewportSize.width]);

  const addImageFilesToCanvas = useCallback(
    async (files: FileList | File[], dropWorldPos?: { x: number; y: number }) => {
      if (locked) {
        onNotify('Canvas locked', 'Unlock the canvas before adding items.');
        return;
      }
      const images = Array.from(files).filter((f) =>
        f.type.startsWith('image/')
      );
      if (images.length === 0) return;

      setUploading(true);
      try {
        const origin = dropWorldPos ?? getViewportCenterWorld();
        let nextZ = getNextZOrder(latestElementsRef.current, false);
        const created: CanvasElement[] = [];

        for (let i = 0; i < images.length; i++) {
          const file = images[i];
          try {
            const saved = await saveCanvasImageWithThumbnail({
              file,
              ownerItemId: boardId,
              name: file.name || 'canvas-image.jpg',
              highDetail: highDetailNextUpload,
              uid,
            });
            const nw = saved.full.record.width;
            const nh = saved.full.record.height;
            const el = createCanvasElement({
              boardId,
              kind: 'image',
              x: origin.x - 130 + i * 28,
              y: origin.y - 90 + i * 28,
              zOrder: nextZ++,
              content: saved.full.ref,
              thumbnailRef: saved.thumbnail.ref,
              highDetail: highDetailNextUpload,
              naturalWidth: nw,
              naturalHeight: nh,
              aspectLocked: true,
            });
            created.push(el);
          } catch (err) {
            onNotify(
              'Image skipped',
              err instanceof Error ? err.message : 'Could not store image.'
            );
          }
        }

        if (created.length > 0) {
          const prev = latestElementsRef.current;
          const next = [...prev, ...created];
          commitTransition(prev, next);
          setSelectedIds(new Set(created.map((c) => c.id)));
        }
      } finally {
        setUploading(false);
      }
    },
    [
      boardId,
      commitTransition,
      getViewportCenterWorld,
      highDetailNextUpload,
      locked,
      onNotify,
      uid,
    ]
  );

  const addNonImageElement = useCallback(
    (
      kind: Exclude<CanvasElementKind, 'image'>,
      content: string,
      caption = '',
      sourceUrl = ''
    ) => {
      if (locked) return;
      const center = getViewportCenterWorld();
      const prev = latestElementsRef.current;
      const isFrame = kind === 'frame';
      const el = createCanvasElement({
        boardId,
        kind,
        x: center.x - (isFrame ? 280 : 120),
        y: center.y - (isFrame ? 200 : 70),
        zOrder: getNextZOrder(prev, isFrame),
        content,
        caption,
        sourceUrl,
      });
      const next = [...prev, el];
      commitTransition(prev, next);
      setSelectedIds(new Set([el.id]));
      if (kind === 'text') {
        setEditingTextId(el.id);
      }
    },
    [boardId, commitTransition, getViewportCenterWorld, locked]
  );

  // Paste handler (image, URL -> link, plain text -> note)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      if (
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement | null)?.isContentEditable
      ) {
        return;
      }
      if (locked) return;
      const files = e.clipboardData?.files;
      if (files && files.length > 0) {
        const imgs = Array.from(files).filter((f) =>
          f.type.startsWith('image/')
        );
        if (imgs.length > 0) {
          e.preventDefault();
          void addImageFilesToCanvas(imgs);
          return;
        }
      }
      const text = e.clipboardData?.getData('text/plain')?.trim();
      if (!text) return;
      e.preventDefault();
      if (/^https?:\/\/\S+$/i.test(text)) {
        const cleanUrl = sanitizeHttpUrl(text);
        if (cleanUrl) {
          addNonImageElement('link', cleanUrl, '', cleanUrl);
          return;
        }
      }
      addNonImageElement('text', text);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [addImageFilesToCanvas, addNonImageElement, locked]);

  // Keyboard shortcuts for Canvas
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      const isTyping =
        active?.tagName === 'INPUT' ||
        active?.tagName === 'TEXTAREA' ||
        active?.tagName === 'SELECT' ||
        active?.isContentEditable;

      if (e.code === 'Space' && !isTyping) {
        setSpacePressed(true);
        return;
      }

      if (isTyping) {
        if (e.key === 'Escape' && editingTextId) {
          setEditingTextId(null);
          flushPendingTextEdits();
        }
        return;
      }

      const isMod = e.metaKey || e.ctrlKey;

      if (isMod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleSessionRedo();
        } else {
          handleSessionUndo();
        }
        return;
      }

      if (e.key.toLowerCase() === 'l' && !isMod && !e.altKey) {
        e.preventDefault();
        setLocked((v) => !v);
        return;
      }
      if (e.key.toLowerCase() === 'b' && !isMod && !e.altKey) {
        e.preventDefault();
        setGrayscaleView((v) => !v);
        return;
      }
      if (e.key.toLowerCase() === 'm' && !isMod && !e.altKey) {
        e.preventDefault();
        setMirrorView((v) => !v);
        return;
      }
      if (e.key.toLowerCase() === 'f' && !isMod && !e.altKey) {
        e.preventDefault();
        handleFocusSelection();
        return;
      }

      if (locked || selectedIds.size === 0) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        const prev = latestElementsRef.current;
        const next = prev.filter((el) => !selectedIds.has(el.id));
        commitTransition(prev, next);
        setSelectedIds(new Set());
        return;
      }

      if (isMod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        const prev = latestElementsRef.current;
        const { nextElements, createdElements } = duplicateCanvasElements(
          prev,
          selectedIds
        );
        if (createdElements.length > 0) {
          commitTransition(prev, nextElements);
          setSelectedIds(new Set(createdElements.map((c) => c.id)));
        }
        return;
      }

      if (e.key === '[' || e.key === ']') {
        e.preventDefault();
        const prev = latestElementsRef.current;
        const { nextElements } = stepElementsZOrder(
          prev,
          selectedIds,
          e.key === ']' ? 'forward' : 'backward'
        );
        commitTransition(prev, nextElements);
        return;
      }

      if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown'
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx =
          e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const prev = latestElementsRef.current;
        const movedIds = expandMovedSelectionWithFrameChildren(selectedIds, prev);
        const now = Date.now();
        const next = prev.map((el) =>
          movedIds.has(el.id)
            ? { ...el, x: el.x + dx, y: el.y + dy, updatedAt: now }
            : el
        );
        commitTransition(prev, next);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    commitTransition,
    editingTextId,
    flushPendingTextEdits,
    handleFocusSelection,
    handleSessionRedo,
    handleSessionUndo,
    locked,
    selectedIds,
  ]);

  // Visible elements via viewport culling (never mounts off-screen DOM nodes)
  const visibleElements = useMemo(() => {
    const visibleBounds = getVisibleWorldBounds(
      camera,
      viewportSize.width,
      viewportSize.height,
      160
    );
    return elements
      .filter(
        (el) => selectedIds.has(el.id) || isElementVisibleInViewport(el, visibleBounds)
      )
      .sort((a, b) => a.zOrder - b.zOrder || a.createdAt - b.createdAt);
  }, [camera, elements, selectedIds, viewportSize.height, viewportSize.width]);

  const selectedElements = useMemo(
    () => elements.filter((el) => selectedIds.has(el.id)),
    [elements, selectedIds]
  );
  const singleSelected =
    selectedElements.length === 1 ? selectedElements[0] : null;
  const selectedImageCount = useMemo(
    () => selectedElements.filter((el) => el.kind === 'image').length,
    [selectedElements]
  );

  // Helper converting client pointer coordinates into un-mirrored viewport coords
  const getViewportLocalPoint = useCallback(
    (clientX: number, clientY: number) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      const rawX = clientX - rect.left;
      const rawY = clientY - rect.top;
      return {
        x: mirrorView ? rect.width - rawX : rawX,
        y: rawY,
      };
    },
    [mirrorView]
  );

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const local = getViewportLocalPoint(e.clientX, e.clientY);
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    setCamera((prev) =>
      zoomCameraAtScreenPoint(prev, prev.zoom * factor, local.x, local.y)
    );
  };

  // Drag gesture lifecycle
  const gestureUndoSnapshotRef = useRef<CanvasElement[] | null>(null);

  const handleViewportPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }

    if (e.pointerType === 'touch') {
      activeTouchPointersRef.current.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
      });
      if (activeTouchPointersRef.current.size === 2) {
        const pts = Array.from(activeTouchPointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const midScreen = getViewportLocalPoint(
          (pts[0].x + pts[1].x) / 2,
          (pts[0].y + pts[1].y) / 2
        );
        gestureRef.current = null;
        setMarqueeRect(null);
        pinchStartRef.current = {
          dist: Math.max(10, dist),
          midX: midScreen.x,
          midY: midScreen.y,
          camera,
        };
        return;
      }
    }

    const local = getViewportLocalPoint(e.clientX, e.clientY);

    // Space + drag or middle mouse pans regardless of lock
    if (spacePressed || e.button === 1) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      gestureRef.current = {
        kind: 'pan',
        startScreenX: local.x,
        startScreenY: local.y,
        startPanX: camera.panX,
        startPanY: camera.panY,
      };
      return;
    }

    if (e.button !== 0) return;

    // Clicking empty background starts marquee (or pans on single-finger touch if desired? marquee works cleanly for drag-select; two fingers pan/pinch)
    if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.canvasBg === '1') {
      setEditingTextId(null);
      flushPendingTextEdits();
      const world = screenToWorld(local.x, local.y, camera);
      if (!e.shiftKey) {
        setSelectedIds(new Set());
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      gestureRef.current = {
        kind: 'marquee',
        startWorldX: world.x,
        startWorldY: world.y,
        currentWorldX: world.x,
        currentWorldY: world.y,
        additive: e.shiftKey,
      };
    }
  };

  const handleElementPointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    el: CanvasElement
  ) => {
    if (spacePressed || e.button === 1) return; // let viewport pan
    if (editingTextId === el.id) return;
    e.stopPropagation();

    if (e.pointerType === 'touch' && activeTouchPointersRef.current.size >= 1) {
      activeTouchPointersRef.current.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
      });
      if (activeTouchPointersRef.current.size === 2) {
        return;
      }
    }

    let nextSelected: Set<string>;
    if (e.shiftKey) {
      nextSelected = new Set(selectedIds);
      if (nextSelected.has(el.id)) {
        nextSelected.delete(el.id);
      } else {
        nextSelected.add(el.id);
      }
    } else if (selectedIds.has(el.id)) {
      nextSelected = new Set(selectedIds);
    } else {
      nextSelected = new Set([el.id]);
    }
    setSelectedIds(nextSelected);

    if (locked || !nextSelected.has(el.id)) return;

    // Touch long-press feedback helper
    if (e.pointerType === 'touch') {
      longPressTimerRef.current = window.setTimeout(() => {
        setSelectedIds(new Set([el.id]));
      }, 420);
    }

    const local = getViewportLocalPoint(e.clientX, e.clientY);
    const world = screenToWorld(local.x, local.y, camera);
    const movedIds = expandMovedSelectionWithFrameChildren(
      nextSelected,
      elements
    );
    const initialPositions = new Map<string, { x: number; y: number }>();
    for (const item of elements) {
      if (movedIds.has(item.id)) {
        initialPositions.set(item.id, { x: item.x, y: item.y });
      }
    }

    gestureUndoSnapshotRef.current = elements;
    viewportRef.current?.setPointerCapture(e.pointerId);
    gestureRef.current = {
      kind: 'move',
      startWorldX: world.x,
      startWorldY: world.y,
      movedIds,
      initialPositions,
      hasMoved: false,
    };
  };

  const handleResizeHandlePointerDown = (
    e: ReactPointerEvent<HTMLButtonElement>,
    el: CanvasElement,
    corner: 'nw' | 'ne' | 'sw' | 'se'
  ) => {
    if (locked) return;
    e.stopPropagation();
    e.preventDefault();
    const local = getViewportLocalPoint(e.clientX, e.clientY);
    const world = screenToWorld(local.x, local.y, camera);
    gestureUndoSnapshotRef.current = elements;
    viewportRef.current?.setPointerCapture(e.pointerId);
    gestureRef.current = {
      kind: 'resize',
      elementId: el.id,
      corner,
      startWorldX: world.x,
      startWorldY: world.y,
      initial: {
        x: el.x,
        y: el.y,
        width: el.width,
        height: el.height,
      },
      lockAspect: (el.aspectLocked ?? el.kind === 'image') && !e.shiftKey,
      hasMoved: false,
    };
  };

  const handleRotateHandlePointerDown = (
    e: ReactPointerEvent<HTMLButtonElement>,
    el: CanvasElement
  ) => {
    if (locked) return;
    e.stopPropagation();
    e.preventDefault();
    const local = getViewportLocalPoint(e.clientX, e.clientY);
    const world = screenToWorld(local.x, local.y, camera);
    const centerX = el.x + el.width / 2;
    const centerY = el.y + el.height / 2;
    const startAngleRad = Math.atan2(world.y - centerY, world.x - centerX);
    gestureUndoSnapshotRef.current = elements;
    viewportRef.current?.setPointerCapture(e.pointerId);
    gestureRef.current = {
      kind: 'rotate',
      elementId: el.id,
      centerX,
      centerY,
      startAngleRad,
      initialRotation: el.rotation || 0,
      hasMoved: false,
    };
  };

  const handleViewportPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }

    if (
      e.pointerType === 'touch' &&
      activeTouchPointersRef.current.has(e.pointerId)
    ) {
      activeTouchPointersRef.current.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
      });
      if (activeTouchPointersRef.current.size === 2 && pinchStartRef.current) {
        const pts = Array.from(activeTouchPointersRef.current.values());
        const dist = Math.max(
          10,
          Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
        );
        const mid = getViewportLocalPoint(
          (pts[0].x + pts[1].x) / 2,
          (pts[0].y + pts[1].y) / 2
        );
        const base = pinchStartRef.current;
        const scaleRatio = dist / base.dist;
        const zoomed = zoomCameraAtScreenPoint(
          base.camera,
          base.camera.zoom * scaleRatio,
          base.midX,
          base.midY
        );
        setCamera({
          ...zoomed,
          panX: zoomed.panX + (mid.x - base.midX),
          panY: zoomed.panY + (mid.y - base.midY),
        });
        return;
      }
    }

    const g = gestureRef.current;
    if (!g) return;
    const local = getViewportLocalPoint(e.clientX, e.clientY);

    if (g.kind === 'pan') {
      setCamera((prev) => ({
        ...prev,
        panX: g.startPanX + (local.x - g.startScreenX),
        panY: g.startPanY + (local.y - g.startScreenY),
      }));
      return;
    }

    const world = screenToWorld(local.x, local.y, camera);

    if (g.kind === 'marquee') {
      g.currentWorldX = world.x;
      g.currentWorldY = world.y;
      setMarqueeRect({
        minX: Math.min(g.startWorldX, world.x),
        minY: Math.min(g.startWorldY, world.y),
        maxX: Math.max(g.startWorldX, world.x),
        maxY: Math.max(g.startWorldY, world.y),
      });
      return;
    }

    if (g.kind === 'move') {
      const dx = world.x - g.startWorldX;
      const dy = world.y - g.startWorldY;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        g.hasMoved = true;
      }
      if (!g.hasMoved) return;
      const now = Date.now();
      onChangeElements(
        latestElementsRef.current.map((el) => {
          const init = g.initialPositions.get(el.id);
          if (!init) return el;
          return {
            ...el,
            x: Math.round(init.x + dx),
            y: Math.round(init.y + dy),
            updatedAt: now,
          };
        })
      );
      return;
    }

    if (g.kind === 'resize') {
      const dx = world.x - g.startWorldX;
      const dy = world.y - g.startWorldY;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) g.hasMoved = true;
      if (!g.hasMoved) return;

      const { x, y, width, height } = g.initial;
      const aspect = width / Math.max(1, height);
      let nextX = x;
      let nextY = y;
      let nextW = width;
      let nextH = height;

      if (g.corner.includes('e')) nextW = Math.max(40, width + dx);
      if (g.corner.includes('s')) nextH = Math.max(32, height + dy);
      if (g.corner.includes('w')) {
        nextW = Math.max(40, width - dx);
        nextX = x + (width - nextW);
      }
      if (g.corner.includes('n')) {
        nextH = Math.max(32, height - dy);
        nextY = y + (height - nextH);
      }

      if (g.lockAspect && !e.shiftKey) {
        const byW = Math.max(32, Math.round(nextW / aspect));
        const byH = Math.max(40, Math.round(nextH * aspect));
        if (Math.abs(nextW - width) >= Math.abs(nextH - height)) {
          if (g.corner.includes('n')) nextY = y + (height - byW);
          nextH = byW;
        } else {
          if (g.corner.includes('w')) nextX = x + (width - byH);
          nextW = byH;
        }
      }

      const now = Date.now();
      onChangeElements(
        latestElementsRef.current.map((el) =>
          el.id === g.elementId
            ? {
                ...el,
                x: Math.round(nextX),
                y: Math.round(nextY),
                width: Math.round(nextW),
                height: Math.round(nextH),
                updatedAt: now,
              }
            : el
        )
      );
      return;
    }

    if (g.kind === 'rotate') {
      const angle = Math.atan2(world.y - g.centerY, world.x - g.centerX);
      const deltaDeg = ((angle - g.startAngleRad) * 180) / Math.PI;
      if (Math.abs(deltaDeg) > 0.5) g.hasMoved = true;
      if (!g.hasMoved) return;
      let nextDeg = Math.round(g.initialRotation + deltaDeg);
      if (e.shiftKey) {
        nextDeg = Math.round(nextDeg / 15) * 15;
      }
      // Normalize to [-180, 180]
      while (nextDeg > 180) nextDeg -= 360;
      while (nextDeg < -180) nextDeg += 360;
      const now = Date.now();
      onChangeElements(
        latestElementsRef.current.map((el) =>
          el.id === g.elementId ? { ...el, rotation: nextDeg, updatedAt: now } : el
        )
      );
    }
  };

  const handleViewportPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    if (e.pointerType === 'touch') {
      activeTouchPointersRef.current.delete(e.pointerId);
      if (activeTouchPointersRef.current.size < 2) {
        pinchStartRef.current = null;
      }
    }

    const g = gestureRef.current;
    gestureRef.current = null;
    if (!g) return;

    if (g.kind === 'marquee') {
      const rect = {
        minX: Math.min(g.startWorldX, g.currentWorldX),
        minY: Math.min(g.startWorldY, g.currentWorldY),
        maxX: Math.max(g.startWorldX, g.currentWorldX),
        maxY: Math.max(g.startWorldY, g.currentWorldY),
      };
      setMarqueeRect(null);
      if (
        rect.maxX - rect.minX > 4 ||
        rect.maxY - rect.minY > 4
      ) {
        const hits = elementsIntersectingMarquee(elements, rect);
        setSelectedIds((prev) => {
          const next = g.additive ? new Set(prev) : new Set<string>();
          for (const hit of hits) next.add(hit.id);
          return next;
        });
      }
      return;
    }

    if (g.kind === 'move' && g.hasMoved) {
      const snapshot = gestureUndoSnapshotRef.current;
      gestureUndoSnapshotRef.current = null;
      const current = latestElementsRef.current;
      const { nextElements, changedIds } = syncFrameMemberships(
        current,
        g.movedIds
      );
      if (snapshot) pushSessionUndo(snapshot);
      if (changedIds.length > 0) {
        onChangeElements(nextElements);
      }
      const commitIds = new Set([...g.movedIds, ...changedIds]);
      const upserts = nextElements.filter((el) => commitIds.has(el.id));
      if (upserts.length > 0) {
        void onCommitChanges(upserts);
      }
      return;
    }

    if ((g.kind === 'resize' || g.kind === 'rotate') && g.hasMoved) {
      const snapshot = gestureUndoSnapshotRef.current;
      gestureUndoSnapshotRef.current = null;
      if (snapshot) pushSessionUndo(snapshot);
      const target = latestElementsRef.current.find(
        (el) => el.id === g.elementId
      );
      if (target) {
        void onCommitChanges([target]);
      }
    }
  };

  // Actions
  const handleArrange = (mode: CanvasArrangeMode) => {
    setArrangeMenuOpen(false);
    if (locked || selectedIds.size < 2) return;
    const prev = latestElementsRef.current;
    const next = arrangeSelectedElements(prev, selectedIds, mode);
    commitTransition(prev, next);
  };

  const handleNormalizeScale = (mode: CanvasNormalizeScaleMode) => {
    setArrangeMenuOpen(false);
    if (locked || selectedImageCount < 2) return;
    const prev = latestElementsRef.current;
    const next = normalizeSelectedImageScales(prev, selectedIds, mode);
    commitTransition(prev, next);
  };

  const handleExtractPalette = async (imageEl: CanvasElement) => {
    if (imageEl.kind !== 'image') return;
    setExtractingId(imageEl.id);
    try {
      const palette = await extractPaletteFromImageSource(imageEl.content, 5);
      if (palette.length === 0) {
        onNotify(
          'Palette unavailable',
          'Could not extract colours from this image.'
        );
        return;
      }
      const prev = latestElementsRef.current;
      const swatchEls = createPaletteSwatchElementsBesideImage(
        imageEl,
        palette,
        prev
      );
      const updatedImg: CanvasElement = {
        ...imageEl,
        palette,
        updatedAt: Date.now(),
      };
      const next = [
        ...prev.map((e) => (e.id === imageEl.id ? updatedImg : e)),
        ...swatchEls,
      ];
      commitTransition(prev, next);
    } finally {
      setExtractingId(null);
    }
  };

  const handleExportPng = async () => {
    if (elements.length === 0) return;
    setExportingPng(true);
    try {
      const rootStyle = getComputedStyle(document.documentElement);
      const bg = rootStyle.getPropertyValue('--bg-page').trim() || '#FAF9F6';
      const card = rootStyle.getPropertyValue('--bg-card').trim() || '#FFFFFF';
      const border =
        rootStyle.getPropertyValue('--border-hairline').trim() || '#E7E5E0';
      const text =
        rootStyle.getPropertyValue('--text-primary').trim() || '#1A1A1A';
      const muted =
        rootStyle.getPropertyValue('--text-muted').trim() || '#6B6B6B';

      const blob = await renderCanvasBoardToPngBlob(elements, {
        backgroundColor: bg,
        cardBg: card,
        borderColor: border,
        textColor: text,
        mutedColor: muted,
        resolveImageDataUrl: async (ref) => {
          if (!ref.startsWith('file://')) return ref;
          const rec = await loadImage(ref, uid);
          return rec?.dataUrl ?? null;
        },
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const slug =
        boardTitle
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'canvas';
      a.href = url;
      a.download = `${slug}-canvas.png`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('PNG exported', `Saved "${a.download}".`);
    } catch (err) {
      onNotify(
        'Export failed',
        err instanceof Error ? err.message : 'Could not render canvas PNG.'
      );
    } finally {
      setExportingPng(false);
    }
  };

  const handleUpdateSelectedMeta = (
    elId: string,
    patch: Partial<CanvasElement>,
    immediate = false
  ) => {
    if (locked) return;
    const now = Date.now();
    const next = latestElementsRef.current.map((el) =>
      el.id === elId ? { ...el, ...patch, updatedAt: now } : el
    );
    onChangeElements(next);
    if (immediate) {
      const target = next.find((e) => e.id === elId);
      if (target) void onCommitChanges([target]);
    } else {
      scheduleDebouncedElementCommit(elId);
    }
  };

  // Minimap metrics (wide screens only)
  const minimapInfo = useMemo(() => {
    const bounds = computeBoundsOfElements(elements) ?? {
      minX: -400,
      minY: -300,
      maxX: 800,
      maxY: 500,
    };
    const vis = getVisibleWorldBounds(
      camera,
      viewportSize.width,
      viewportSize.height,
      0
    );
    const unionMinX = Math.min(bounds.minX, vis.minX) - 100;
    const unionMinY = Math.min(bounds.minY, vis.minY) - 100;
    const unionMaxX = Math.max(bounds.maxX, vis.maxX) + 100;
    const unionMaxY = Math.max(bounds.maxY, vis.maxY) + 100;
    const w = Math.max(1, unionMaxX - unionMinX);
    const h = Math.max(1, unionMaxY - unionMinY);
    const mapW = 164;
    const mapH = 104;
    const scale = Math.min(mapW / w, mapH / h);
    return {
      unionMinX,
      unionMinY,
      mapW,
      mapH,
      scale,
      vis,
    };
  }, [camera, elements, viewportSize.height, viewportSize.width]);

  const handleMinimapPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const panToEvent = (clientX: number, clientY: number) => {
      const mx = clientX - rect.left;
      const my = clientY - rect.top;
      const worldX = minimapInfo.unionMinX + mx / minimapInfo.scale;
      const worldY = minimapInfo.unionMinY + my / minimapInfo.scale;
      setCamera((prev) => ({
        ...prev,
        panX: viewportSize.width / 2 - worldX * prev.zoom,
        panY: viewportSize.height / 2 - worldY * prev.zoom,
      }));
    };
    panToEvent(e.clientX, e.clientY);
    const onMove = (ev: PointerEvent) => panToEvent(ev.clientX, ev.clientY);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const validSwatchPreview = useMemo(
    () => normalizeHexColor(swatchHexDraft),
    [swatchHexDraft]
  );

  return (
    <div className="flex flex-col flex-1 min-h-0 min-w-0 w-full select-none">
      {/* Canvas Controls Toolbar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-card)] text-[12px]">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {isPopout && (
            <span className="text-[13px] font-medium text-[var(--text-primary)] mr-2 truncate max-w-[180px]">
              {boardTitle || 'Untitled canvas'}
            </span>
          )}

          {/* + Add Dropdown */}
          <div className="relative" ref={addMenuRef}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => {
                if (e.target.files) void addImageFilesToCanvas(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
            <button
              type="button"
              disabled={locked || uploading}
              onClick={() => setAddMenuOpen((v) => !v)}
              className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-page)] text-[var(--text-primary)] disabled:opacity-45 inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>{uploading ? 'Adding...' : 'Add'}</span>
              <ChevronDown className="w-3 h-3 text-[var(--text-muted)]" strokeWidth={1.5} />
            </button>

            {addMenuOpen && (
              <div className="absolute left-0 top-9 z-40 w-56 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[12px]">
                <label className="px-3 py-1.5 flex items-center justify-between gap-2 text-[var(--text-secondary)] border-b border-[var(--border-hairline)] cursor-pointer">
                  <span>High detail (1600px)</span>
                  <input
                    type="checkbox"
                    checked={highDetailNextUpload}
                    onChange={(e) => setHighDetailNextUpload(e.target.checked)}
                    className="cursor-pointer"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] inline-flex items-center gap-2 cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>Image</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    addNonImageElement('text', 'New note');
                  }}
                  className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  Note
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    setInlinePromptKind('link');
                    setLinkUrlDraft('');
                    setLinkLabelDraft('');
                  }}
                  className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  Link
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    setInlinePromptKind('swatch');
                  }}
                  className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  Colour swatch
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    setInlinePromptKind('frame');
                  }}
                  className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  Frame
                </button>
              </div>
            )}
          </div>

          {/* Arrange / Normalize when >= 2 selected */}
          {selectedIds.size >= 2 && !locked && (
            <div className="relative" ref={arrangeMenuRef}>
              <button
                type="button"
                onClick={() => setArrangeMenuOpen((v) => !v)}
                className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-page)] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Arrange</span>
                <ChevronDown className="w-3 h-3 text-[var(--text-muted)]" strokeWidth={1.5} />
              </button>
              {arrangeMenuOpen && (
                <div className="absolute left-0 top-9 z-40 w-44 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[12px]">
                  <div className="px-3 py-1 text-[11px] text-[var(--text-muted)]">
                    Arrange selected
                  </div>
                  {(
                    [
                      { id: 'grid', label: 'Grid' },
                      { id: 'row', label: 'Row' },
                      { id: 'column', label: 'Column' },
                      { id: 'masonry', label: 'Masonry' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleArrange(m.id)}
                      className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      {m.label}
                    </button>
                  ))}
                  {selectedImageCount >= 2 && (
                    <>
                      <div className="my-1 border-t border-[var(--border-hairline)]" />
                      <div className="px-3 py-1 text-[11px] text-[var(--text-muted)]">
                        Normalize scale
                      </div>
                      <button
                        type="button"
                        onClick={() => handleNormalizeScale('same-height')}
                        className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        Same height
                      </button>
                      <button
                        type="button"
                        onClick={() => handleNormalizeScale('same-area')}
                        className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        Same area
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Session Undo / Redo */}
          <div className="inline-flex items-center border border-[var(--border-hairline)] rounded-[6px] overflow-hidden bg-[var(--bg-page)]">
            <button
              type="button"
              disabled={locked || undoStack.length === 0}
              onClick={handleSessionUndo}
              title="Undo canvas edit (Ctrl/Cmd+Z)"
              aria-label="Undo canvas edit"
              className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              disabled={locked || redoStack.length === 0}
              onClick={handleSessionRedo}
              title="Redo canvas edit (Ctrl/Cmd+Shift+Z)"
              aria-label="Redo canvas edit"
              className="p-1.5 border-l border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>

          {/* Study view toggles & Lock */}
          <button
            type="button"
            onClick={() => setGrayscaleView((v) => !v)}
            title="Grayscale study view (B)"
            className={`px-2 py-1.5 rounded-[6px] border cursor-pointer ${
              grayscaleView
                ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)] font-medium'
                : 'border-[var(--border-hairline)] bg-[var(--bg-page)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Grayscale
          </button>

          <button
            type="button"
            onClick={() => setMirrorView((v) => !v)}
            title="Mirror study view (M)"
            className={`px-2 py-1.5 rounded-[6px] border cursor-pointer ${
              mirrorView
                ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)] font-medium'
                : 'border-[var(--border-hairline)] bg-[var(--bg-page)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Mirror
          </button>

          <button
            type="button"
            onClick={() => setLocked((v) => !v)}
            title="Lock canvas (L)"
            className={`px-2 py-1.5 rounded-[6px] border inline-flex items-center gap-1 cursor-pointer ${
              locked
                ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)] font-medium'
                : 'border-[var(--border-hairline)] bg-[var(--bg-page)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {locked ? (
              <Lock className="w-3 h-3" strokeWidth={1.5} />
            ) : (
              <Unlock className="w-3 h-3" strokeWidth={1.5} />
            )}
            <span>{locked ? 'Locked' : 'Lock'}</span>
          </button>
        </div>

        {/* Right Zoom / Fit / Export / Pop-out */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <div className="inline-flex items-center border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-page)]">
            <button
              type="button"
              onClick={() =>
                setCamera((prev) =>
                  zoomCameraAtScreenPoint(
                    prev,
                    prev.zoom / 1.25,
                    viewportSize.width / 2,
                    viewportSize.height / 2
                  )
                )
              }
              aria-label="Zoom out"
              className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
            <span className="px-2 tabular-nums text-[var(--text-secondary)] min-w-[44px] text-center">
              {Math.round(camera.zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() =>
                setCamera((prev) =>
                  zoomCameraAtScreenPoint(
                    prev,
                    prev.zoom * 1.25,
                    viewportSize.width / 2,
                    viewportSize.height / 2
                  )
                )
              }
              aria-label="Zoom in"
              className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>

          <button
            type="button"
            onClick={handleFitAll}
            className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-page)] text-[var(--text-primary)] cursor-pointer"
          >
            Fit all
          </button>

          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={handleFocusSelection}
              title="Focus selected (F)"
              className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-page)] text-[var(--text-primary)] cursor-pointer"
            >
              Focus
            </button>
          )}

          <button
            type="button"
            disabled={exportingPng || elements.length === 0}
            onClick={() => void handleExportPng()}
            className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-page)] text-[var(--text-primary)] disabled:opacity-45 inline-flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>{exportingPng ? 'Exporting...' : 'PNG'}</span>
          </button>

          {isPopout ? (
            <button
              type="button"
              onClick={onExitPopout}
              className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-page)] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Full workspace</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenPopout}
              title="Open this board alone at #/canvas/ID?popout. Browsers do not allow a web page to force itself above other desktop apps; resize and pin the window with your OS window manager if you want it always on top."
              className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-page)] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Pop out</span>
            </button>
          )}
        </div>
      </div>

      {/* Quiet notices: Popout window capability & >= 300 elements warning */}
      {(isPopout || elements.length >= CANVAS_LARGE_BOARD_WARNING_COUNT) && (
        <div className="shrink-0 px-3 py-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-2">
          {isPopout && (
            <span>
              Pop-out view — browsers do not allow a web page to force itself above other desktop apps. Resize and pin this window with your OS window manager to keep it always on top.
            </span>
          )}
          {elements.length >= CANVAS_LARGE_BOARD_WARNING_COUNT && (
            <span>
              {elements.length} items on this canvas. Consider splitting large boards for faster loading.
            </span>
          )}
        </div>
      )}

      {/* Inline Add Dialog Bar for Swatch / Link / Frame */}
      {inlinePromptKind !== 'none' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (inlinePromptKind === 'swatch' && validSwatchPreview) {
              addNonImageElement('swatch', validSwatchPreview);
              setInlinePromptKind('none');
            } else if (inlinePromptKind === 'link') {
              const safe = sanitizeHttpUrl(linkUrlDraft);
              if (!safe) return;
              addNonImageElement('link', safe, linkLabelDraft.trim(), safe);
              setInlinePromptKind('none');
            } else if (inlinePromptKind === 'frame') {
              addNonImageElement(
                'frame',
                frameTitleDraft.trim() || 'Frame'
              );
              setInlinePromptKind('none');
            }
          }}
          className="shrink-0 px-3 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-card)] flex flex-wrap items-center gap-2 text-[12px]"
        >
          {inlinePromptKind === 'swatch' && (
            <>
              <span
                className="w-6 h-6 rounded-[4px] border border-[var(--border-hairline)] shrink-0"
                style={{ backgroundColor: validSwatchPreview ?? 'transparent' }}
              />
              <input
                type="text"
                autoFocus
                value={swatchHexDraft}
                onChange={(e) => setSwatchHexDraft(e.target.value)}
                placeholder="#D9480F"
                className="w-28 rounded-[4px] px-2 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] tabular-nums"
              />
              <button
                type="submit"
                disabled={!validSwatchPreview}
                className="px-2.5 py-1 rounded-[4px] bg-[var(--text-primary)] text-[var(--bg-card)] font-medium disabled:opacity-40 cursor-pointer"
              >
                Add swatch
              </button>
            </>
          )}
          {inlinePromptKind === 'link' && (
            <>
              <input
                type="url"
                autoFocus
                value={linkUrlDraft}
                onChange={(e) => setLinkUrlDraft(e.target.value)}
                placeholder="https://..."
                className="w-56 rounded-[4px] px-2 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              />
              <input
                type="text"
                value={linkLabelDraft}
                onChange={(e) => setLinkLabelDraft(e.target.value)}
                placeholder="Label (optional)"
                className="w-40 rounded-[4px] px-2 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              />
              <button
                type="submit"
                disabled={!sanitizeHttpUrl(linkUrlDraft)}
                className="px-2.5 py-1 rounded-[4px] bg-[var(--text-primary)] text-[var(--bg-card)] font-medium disabled:opacity-40 cursor-pointer"
              >
                Add link
              </button>
            </>
          )}
          {inlinePromptKind === 'frame' && (
            <>
              <input
                type="text"
                autoFocus
                value={frameTitleDraft}
                onChange={(e) => setFrameTitleDraft(e.target.value)}
                placeholder="Frame title"
                className="w-48 rounded-[4px] px-2 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              />
              <button
                type="submit"
                className="px-2.5 py-1 rounded-[4px] bg-[var(--text-primary)] text-[var(--bg-card)] font-medium cursor-pointer"
              >
                Add frame
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setInlinePromptKind('none')}
            className="px-2 py-1 text-[var(--text-secondary)] cursor-pointer"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Main Split: Infinite Canvas Viewport + Optional Single-Selection Inspector */}
      <div className="flex-1 min-h-0 flex flex-col min-[900px]:flex-row min-w-0 relative overflow-hidden">
        {/* Infinite Viewport */}
        <div
          ref={viewportRef}
          tabIndex={0}
          data-canvas-bg="1"
          onWheel={handleWheel}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          onPointerCancel={handleViewportPointerUp}
          onDragOver={(e) => {
            if (!locked && e.dataTransfer?.types?.includes('Files')) {
              e.preventDefault();
              setDropActive(true);
            }
          }}
          onDragLeave={() => setDropActive(false)}
          onDrop={(e) => {
            setDropActive(false);
            if (locked || !e.dataTransfer?.files?.length) return;
            const imgs = Array.from(e.dataTransfer.files).filter((f) =>
              f.type.startsWith('image/')
            );
            if (imgs.length > 0) {
              e.preventDefault();
              const local = getViewportLocalPoint(e.clientX, e.clientY);
              const world = screenToWorld(local.x, local.y, camera);
              void addImageFilesToCanvas(imgs, world);
            }
          }}
          style={{
            touchAction: 'none',
            cursor: spacePressed ? 'grab' : 'default',
          }}
          className={`flex-1 min-w-0 min-h-[420px] relative overflow-hidden bg-[var(--bg-page)] focus:outline-none ${
            dropActive ? 'ring-1 ring-inset ring-[var(--accent)]' : ''
          }`}
        >
          {/* Loading / Empty Prompt */}
          {loading ? (
            <div className="absolute inset-0 flex items-center justify-center text-[13px] text-[var(--text-secondary)] pointer-events-none">
              Loading canvas...
            </div>
          ) : (
            elements.length === 0 && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center pointer-events-none">
                <p className="text-[13px] text-[var(--text-secondary)] max-w-sm">
                  Empty canvas. Paste or drop images, URLs, or notes, or use + Add above. Hold Space to pan and scroll to zoom.
                </p>
              </div>
            )
          )}

          {/* World Transform Container */}
          <div
            data-canvas-bg="1"
            style={{
              width: '100%',
              height: '100%',
              transform: mirrorView ? 'scaleX(-1)' : undefined,
              filter: grayscaleView ? 'grayscale(100%)' : undefined,
            }}
            className="absolute inset-0 pointer-events-none"
          >
            <div
              style={{
                transformOrigin: '0 0',
                transform: `translate3d(${camera.panX}px, ${camera.panY}px, 0) scale(${camera.zoom})`,
              }}
              className="absolute left-0 top-0 pointer-events-auto"
            >
              {visibleElements.map((el) => {
                const isSelected = selectedIds.has(el.id);
                const showHandles = isSelected && selectedIds.size === 1 && !locked;
                const isFrame = el.kind === 'frame';
                const preferThumbnail =
                  camera.zoom < CANVAS_THUMBNAIL_ZOOM_THRESHOLD && !isSelected;

                return (
                  <div
                    key={el.id}
                    onPointerDown={(e) => handleElementPointerDown(e, el)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (!locked && (el.kind === 'text' || el.kind === 'frame')) {
                        setEditingTextId(el.id);
                      }
                    }}
                    style={{
                      left: el.x,
                      top: el.y,
                      width: el.width,
                      height: el.height,
                      transform: el.rotation
                        ? `rotate(${el.rotation}deg)`
                        : undefined,
                      transformOrigin: 'center center',
                      zIndex: isFrame ? 0 : 1,
                    }}
                    className={`absolute group ${
                      isFrame
                        ? 'rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-subtle)]/35'
                        : 'rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)]'
                    } ${
                      isSelected
                        ? 'outline outline-2 outline-[var(--accent)]'
                        : ''
                    }`}
                  >
                    {/* Frame Header Label */}
                    {isFrame && (
                      <div className="absolute -top-6 left-0 flex items-center gap-1 max-w-full">
                        {editingTextId === el.id ? (
                          <input
                            type="text"
                            autoFocus
                            value={el.content}
                            onChange={(e) =>
                              handleUpdateSelectedMeta(el.id, {
                                content: e.target.value,
                              })
                            }
                            onBlur={() => {
                              setEditingTextId(null);
                              flushPendingTextEdits();
                            }}
                            onPointerDown={(e) => e.stopPropagation()}
                            className="px-1.5 py-0.5 text-[12px] font-medium bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-[4px] text-[var(--text-primary)]"
                          />
                        ) : (
                          <span className="text-[12px] font-medium text-[var(--text-secondary)] truncate">
                            {el.content || 'Frame'}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Image */}
                    {el.kind === 'image' && (
                      <div className="w-full h-full overflow-hidden rounded-[5px]">
                        <CanvasTileImage
                          imageRef={el.content}
                          thumbnailRef={el.thumbnailRef}
                          alt={el.caption || 'Canvas image'}
                          preferThumbnail={preferThumbnail}
                        />
                      </div>
                    )}

                    {/* Text Note */}
                    {el.kind === 'text' && (
                      <div className="w-full h-full p-3 overflow-hidden">
                        {editingTextId === el.id ? (
                          <textarea
                            autoFocus
                            value={el.content}
                            onChange={(e) =>
                              handleUpdateSelectedMeta(el.id, {
                                content: e.target.value,
                              })
                            }
                            onBlur={() => {
                              setEditingTextId(null);
                              flushPendingTextEdits();
                            }}
                            onPointerDown={(e) => e.stopPropagation()}
                            className="w-full h-full resize-none bg-transparent text-[13px] leading-[1.55] text-[var(--text-primary)] focus:outline-none"
                          />
                        ) : (
                          <div className="w-full h-full text-[13px] leading-[1.55] text-[var(--text-primary)] whitespace-pre-wrap break-words overflow-hidden">
                            {el.content || 'Empty note'}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Swatch */}
                    {el.kind === 'swatch' && (
                      <div className="w-full h-full flex flex-col overflow-hidden rounded-[5px]">
                        <div
                          className="flex-1 w-full border-b border-[var(--border-hairline)]"
                          style={{
                            backgroundColor:
                              normalizeHexColor(el.content) ?? '#B84A39',
                          }}
                        />
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            const hex = el.content.toUpperCase();
                            void copyTextToClipboard(hex);
                            setCopiedHex(el.id);
                            window.setTimeout(() => {
                              setCopiedHex((c) => (c === el.id ? null : c));
                            }, 1200);
                          }}
                          className="px-2.5 py-1.5 text-left text-[11px] font-medium tabular-nums text-[var(--text-primary)] hover:underline truncate cursor-pointer"
                        >
                          {copiedHex === el.id ? 'Copied' : el.content.toUpperCase()}
                        </button>
                      </div>
                    )}

                    {/* Link Card */}
                    {el.kind === 'link' && (
                      <div className="w-full h-full p-3 flex flex-col justify-between overflow-hidden">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                            {el.caption || el.content}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                            {el.content}
                          </div>
                        </div>
                        {sanitizeHttpUrl(el.content) && (
                          <a
                            href={sanitizeHttpUrl(el.content)}
                            target="_blank"
                            rel="noopener noreferrer"
                            onPointerDown={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 w-fit"
                          >
                            <span>Open</span>
                            <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
                          </a>
                        )}
                      </div>
                    )}

                    {/* Single-item Resize & Rotate Handles (touch-friendly padding) */}
                    {showHandles && (
                      <>
                        {(
                          [
                            { id: 'nw', pos: '-top-2 -left-2 cursor-nwse-resize' },
                            { id: 'ne', pos: '-top-2 -right-2 cursor-nesw-resize' },
                            { id: 'sw', pos: '-bottom-2 -left-2 cursor-nesw-resize' },
                            { id: 'se', pos: '-bottom-2 -right-2 cursor-nwse-resize' },
                          ] as const
                        ).map((h) => (
                          <button
                            key={h.id}
                            type="button"
                            aria-label={`Resize ${h.id}`}
                            onPointerDown={(e) =>
                              handleResizeHandlePointerDown(e, el, h.id)
                            }
                            className={`absolute ${h.pos} w-4 h-4 min-[700px]:w-3 min-[700px]:h-3 rounded-[2px] bg-[var(--bg-card)] border border-[var(--accent)]`}
                          />
                        ))}

                        {!isFrame && (
                          <button
                            type="button"
                            aria-label="Rotate element"
                            onPointerDown={(e) =>
                              handleRotateHandlePointerDown(e, el)
                            }
                            className="absolute -top-7 left-1/2 -translate-x-1/2 w-5 h-5 rounded-[4px] bg-[var(--bg-card)] border border-[var(--border-strong)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-grab"
                          >
                            <RotateCw className="w-3 h-3" strokeWidth={1.5} />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                );
              })}

              {/* Marquee Selection Rectangle */}
              {marqueeRect && (
                <div
                  style={{
                    left: marqueeRect.minX,
                    top: marqueeRect.minY,
                    width: marqueeRect.maxX - marqueeRect.minX,
                    height: marqueeRect.maxY - marqueeRect.minY,
                  }}
                  className="absolute border border-[var(--accent)] bg-[var(--accent-soft)] pointer-events-none"
                />
              )}
            </div>
          </div>

          {/* Minimap (Wide screens only) */}
          {elements.length > 0 && (
            <div
              onPointerDown={handleMinimapPointerDown}
              aria-label="Canvas minimap"
              style={{ width: minimapInfo.mapW, height: minimapInfo.mapH }}
              className="hidden lg:block absolute right-3 bottom-3 z-20 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] overflow-hidden cursor-crosshair"
            >
              {elements.map((el) => (
                <div
                  key={el.id}
                  style={{
                    left: (el.x - minimapInfo.unionMinX) * minimapInfo.scale,
                    top: (el.y - minimapInfo.unionMinY) * minimapInfo.scale,
                    width: Math.max(2, el.width * minimapInfo.scale),
                    height: Math.max(2, el.height * minimapInfo.scale),
                  }}
                  className={`absolute ${
                    el.kind === 'frame'
                      ? 'border border-[var(--border-strong)]'
                      : 'bg-[var(--text-muted)]/45'
                  }`}
                />
              ))}
              <div
                style={{
                  left:
                    (minimapInfo.vis.minX - minimapInfo.unionMinX) *
                    minimapInfo.scale,
                  top:
                    (minimapInfo.vis.minY - minimapInfo.unionMinY) *
                    minimapInfo.scale,
                  width: Math.max(
                    6,
                    (minimapInfo.vis.maxX - minimapInfo.vis.minX) *
                      minimapInfo.scale
                  ),
                  height: Math.max(
                    6,
                    (minimapInfo.vis.maxY - minimapInfo.vis.minY) *
                      minimapInfo.scale
                  ),
                }}
                className="absolute border border-[var(--accent)] pointer-events-none"
              />
            </div>
          )}
        </div>

        {/* Quiet Selection Inspector */}
        {singleSelected && (
          <aside
            aria-label="Selected item details"
            className="w-full min-[900px]:w-[264px] shrink-0 border-t min-[900px]:border-t-0 min-[900px]:border-l border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 space-y-3 overflow-y-auto max-h-[40vh] min-[900px]:max-h-none text-[12px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[var(--text-primary)] capitalize">
                {singleSelected.kind}
              </span>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                aria-label="Close inspector"
                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            </div>

            {singleSelected.kind === 'image' && (
              <div className="space-y-2 text-[11px] text-[var(--text-secondary)]">
                <div>
                  {singleSelected.highDetail ? 'High detail (up to 1600px)' : 'Standard (up to 1200px)'}
                  {singleSelected.naturalWidth && singleSelected.naturalHeight
                    ? ` · ${singleSelected.naturalWidth}×${singleSelected.naturalHeight}`
                    : ''}
                </div>
                <label className="flex items-center justify-between gap-2 text-[12px] text-[var(--text-primary)] cursor-pointer">
                  <span>Lock aspect ratio</span>
                  <input
                    type="checkbox"
                    disabled={locked}
                    checked={singleSelected.aspectLocked !== false}
                    onChange={(e) =>
                      handleUpdateSelectedMeta(
                        singleSelected.id,
                        { aspectLocked: e.target.checked },
                        true
                      )
                    }
                  />
                </label>
                <button
                  type="button"
                  disabled={locked || extractingId === singleSelected.id}
                  onClick={() => void handleExtractPalette(singleSelected)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-page)] text-[var(--text-primary)] disabled:opacity-45 cursor-pointer"
                >
                  {extractingId === singleSelected.id
                    ? 'Extracting...'
                    : 'Extract palette (add 5 swatches)'}
                </button>
                {singleSelected.palette && singleSelected.palette.length > 0 && (
                  <div className="grid grid-cols-5 gap-1 pt-1">
                    {singleSelected.palette.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => {
                          void copyTextToClipboard(hex);
                          setCopiedHex(`insp-${hex}`);
                          window.setTimeout(() => setCopiedHex(null), 1200);
                        }}
                        title={`Copy ${hex}`}
                        className="text-left cursor-pointer"
                      >
                        <span
                          className="block w-full h-5 rounded-[3px] border border-[var(--border-hairline)]"
                          style={{ backgroundColor: hex }}
                        />
                        <span className="block text-[9px] tabular-nums text-[var(--text-muted)] truncate mt-0.5">
                          {copiedHex === `insp-${hex}` ? 'Copied' : hex}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {singleSelected.kind === 'text' && (
              <div className="space-y-1">
                <label className="block text-[11px] text-[var(--text-secondary)]">
                  Note text
                </label>
                <textarea
                  rows={4}
                  disabled={locked}
                  value={singleSelected.content}
                  onChange={(e) =>
                    handleUpdateSelectedMeta(singleSelected.id, {
                      content: e.target.value,
                    })
                  }
                  className="w-full rounded-[4px] px-2 py-1.5 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                />
              </div>
            )}

            {singleSelected.kind === 'swatch' && (
              <div className="space-y-1">
                <label className="block text-[11px] text-[var(--text-secondary)]">
                  Hex colour
                </label>
                <input
                  type="text"
                  disabled={locked}
                  value={singleSelected.content}
                  onChange={(e) =>
                    handleUpdateSelectedMeta(singleSelected.id, {
                      content: e.target.value,
                    })
                  }
                  onBlur={() => {
                    const norm = normalizeHexColor(singleSelected.content);
                    if (norm) {
                      handleUpdateSelectedMeta(
                        singleSelected.id,
                        { content: norm },
                        true
                      );
                    }
                  }}
                  className="w-full rounded-[4px] px-2 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] tabular-nums"
                />
              </div>
            )}

            {singleSelected.kind === 'frame' && (
              <div className="space-y-1">
                <label className="block text-[11px] text-[var(--text-secondary)]">
                  Frame title
                </label>
                <input
                  type="text"
                  disabled={locked}
                  value={singleSelected.content}
                  onChange={(e) =>
                    handleUpdateSelectedMeta(singleSelected.id, {
                      content: e.target.value,
                    })
                  }
                  className="w-full rounded-[4px] px-2 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                />
                <div className="text-[11px] text-[var(--text-muted)] pt-0.5">
                  Contains{' '}
                  {
                    elements.filter((e) => e.parentFrameId === singleSelected.id)
                      .length
                  }{' '}
                  items
                </div>
              </div>
            )}

            {singleSelected.kind === 'link' && (
              <div className="space-y-1">
                <label className="block text-[11px] text-[var(--text-secondary)]">
                  URL
                </label>
                <input
                  type="url"
                  disabled={locked}
                  value={singleSelected.content}
                  onChange={(e) =>
                    handleUpdateSelectedMeta(singleSelected.id, {
                      content: e.target.value,
                    })
                  }
                  className="w-full rounded-[4px] px-2 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                />
              </div>
            )}

            {singleSelected.kind !== 'frame' && (
              <>
                <div className="space-y-1">
                  <label className="block text-[11px] text-[var(--text-secondary)]">
                    Caption
                  </label>
                  <input
                    type="text"
                    disabled={locked}
                    value={singleSelected.caption}
                    onChange={(e) =>
                      handleUpdateSelectedMeta(singleSelected.id, {
                        caption: e.target.value,
                      })
                    }
                    placeholder="Caption"
                    className="w-full rounded-[4px] px-2 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] text-[var(--text-secondary)]">
                    Source link
                  </label>
                  <input
                    type="url"
                    disabled={locked}
                    value={singleSelected.sourceUrl}
                    onChange={(e) =>
                      handleUpdateSelectedMeta(singleSelected.id, {
                        sourceUrl: e.target.value,
                      })
                    }
                    placeholder="https://..."
                    className="w-full rounded-[4px] px-2 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  />
                  {singleSelected.sourceUrl &&
                    sanitizeHttpUrl(singleSelected.sourceUrl) && (
                      <a
                        href={sanitizeHttpUrl(singleSelected.sourceUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2"
                      >
                        Open source
                      </a>
                    )}
                </div>
              </>
            )}

            {!locked && (
              <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const prev = latestElementsRef.current;
                      const { nextElements } = stepElementsZOrder(
                        prev,
                        new Set([singleSelected.id]),
                        'backward'
                      );
                      commitTransition(prev, nextElements);
                    }}
                    className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Back [
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const prev = latestElementsRef.current;
                      const { nextElements } = stepElementsZOrder(
                        prev,
                        new Set([singleSelected.id]),
                        'forward'
                      );
                      commitTransition(prev, nextElements);
                    }}
                    className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Front ]
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const prev = latestElementsRef.current;
                    commitTransition(
                      prev,
                      prev.filter((e) => e.id !== singleSelected.id)
                    );
                    setSelectedIds(new Set());
                  }}
                  className="text-[var(--accent)] hover:underline cursor-pointer"
                >
                  Delete
                </button>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
