import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  MoreHorizontal,
  Plus,
  Search,
  X,
} from 'lucide-react';
import type {
  BoardViewMode,
  CanvasElement,
  MoodboardElement,
  MoodboardItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import { layoutMoodboardItemsAsCanvasMasonry } from '../utils/canvasHelpers.ts';
import {
  createBlankMoodboardItem,
  createMoodboardElement,
  extractPaletteFromImageSource,
  isMoodboardItem,
  normalizeHexColor,
  sanitizeHttpUrl,
} from '../utils/creativeRoomsHelpers.ts';
import {
  commitCanvasElementsBatched,
  listCanvasElements,
} from '../utils/firestoreSync.ts';
import { loadImage, saveImage } from '../utils/imageStore.ts';
import { copyTextToClipboard } from '../utils/promptHelpers.ts';
import { formatRelativeTime, normalizeTagName } from '../utils/taskHelpers.ts';
import {
  getIncomingBacklinks,
  getOutgoingLinks,
  isItemArchived,
} from '../utils/workspaceData.ts';
import { BlobAwareImage } from './BlobAwareImage.tsx';
import { BoardCanvasEditor } from './BoardCanvasEditor.tsx';

type MoodboardSortMode = 'recent' | 'az';

const BOARD_VIEW_MODES: { id: BoardViewMode; label: string }[] = [
  { id: 'grid', label: 'Grid' },
  { id: 'canvas', label: 'Canvas' },
];

interface MoodboardsViewProps {
  uid: string;
  allItems: WorkspaceItem[];
  allWorkspaceTags: string[];
  selectedItemId: string | null;
  newMoodboardSignal?: number;
  isPopout?: boolean;
  onSelectItemId: (id: string | null) => void;
  onOpenPopout?: (boardId: string) => void;
  onExitPopout?: (boardId: string) => void;
  onUpsertItem: (item: WorkspaceItem, options?: { skipUndo?: boolean }) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onDuplicateItem: (item: WorkspaceItem) => WorkspaceItem;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
  onNotify: (title: string, summary: string) => void;
}

export function MoodboardsView({
  uid,
  allItems,
  allWorkspaceTags,
  selectedItemId,
  newMoodboardSignal = 0,
  isPopout = false,
  onSelectItemId,
  onOpenPopout,
  onExitPopout,
  onUpsertItem,
  onArchiveItem,
  onDeleteForeverItem,
  onDuplicateItem,
  onOpenLinkedItem,
  onNotify,
}: MoodboardsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<MoodboardSortMode>('recent');
  const [itemMenuOpen, setItemMenuOpen] = useState(false);
  const [confirmDeleteForever, setConfirmDeleteForever] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [linkQuery, setLinkQuery] = useState('');

  // Add item forms
  const [addMode, setAddMode] = useState<'none' | 'text' | 'swatch'>('none');
  const [textDraft, setTextDraft] = useState('');
  const [hexDraft, setHexDraft] = useState('#B84A39');
  const [captionDraft, setCaptionDraft] = useState('');
  const [sourceUrlDraft, setSourceUrlDraft] = useState('');
  const [uploadingImages, setUploadingImages] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  // Edit caption/source on an element
  const [editingElId, setEditingElId] = useState<string | null>(null);
  const [editCaption, setEditCaption] = useState('');
  const [editSourceUrl, setEditSourceUrl] = useState('');

  // Palette extraction & copy state
  const [extractingId, setExtractingId] = useState<string | null>(null);
  const [copiedHexKey, setCopiedHexKey] = useState<string | null>(null);

  // Lightbox image viewer
  const [lightboxElementId, setLightboxElementId] = useState<string | null>(
    null
  );
  const touchStartXRef = useRef<number | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const itemMenuRef = useRef<HTMLDivElement | null>(null);

  // Canvas mode elements cache per boardId (loaded lazily when Canvas mode opens)
  const [canvasByBoardId, setCanvasByBoardId] = useState<
    Record<string, CanvasElement[]>
  >({});
  const [canvasLoadingBoardId, setCanvasLoadingBoardId] = useState<
    string | null
  >(null);
  const loadedCanvasBoardsRef = useRef<Set<string>>(new Set());

  const activeMoodboards = useMemo(
    () =>
      allItems.filter(
        (i): i is WorkspaceItem<MoodboardItemData> =>
          isMoodboardItem(i) && !isItemArchived(i)
      ),
    [allItems]
  );

  const selectedBoard = useMemo(() => {
    if (!selectedItemId) return null;
    return activeMoodboards.find((m) => m.id === selectedItemId) ?? null;
  }, [activeMoodboards, selectedItemId]);

  const activeViewMode: BoardViewMode = useMemo(() => {
    if (!selectedBoard) return 'grid';
    if (isPopout) return 'canvas';
    return selectedBoard.data.viewMode === 'canvas' ? 'canvas' : 'grid';
  }, [isPopout, selectedBoard]);

  const filteredBoards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = activeMoodboards.filter((mb) => {
      if (!q) return true;
      return (
        mb.title.toLowerCase().includes(q) ||
        mb.tags.some((t) => normalizeTagName(t).includes(q)) ||
        mb.data.items.some(
          (el) =>
            el.caption?.toLowerCase().includes(q) ||
            (el.kind !== 'image' && el.content.toLowerCase().includes(q))
        )
      );
    });
    if (sortMode === 'az') {
      return [...list].sort((a, b) => a.title.localeCompare(b.title));
    }
    return [...list].sort((a, b) => b.updatedAt - a.updatedAt);
  }, [activeMoodboards, searchQuery, sortMode]);

  const handleCreateBoard = useCallback(() => {
    const created = createBlankMoodboardItem();
    onUpsertItem(created);
    onSelectItemId(created.id);
    setAddMode('none');
  }, [onSelectItemId, onUpsertItem]);

  useEffect(() => {
    if (newMoodboardSignal > 0) {
      handleCreateBoard();
    }
  }, [newMoodboardSignal, handleCreateBoard]);

  useEffect(() => {
    if (!itemMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        itemMenuRef.current &&
        !itemMenuRef.current.contains(e.target as Node)
      ) {
        setItemMenuOpen(false);
        setConfirmDeleteForever(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [itemMenuOpen]);

  useEffect(() => {
    setLightboxElementId(null);
    setEditingElId(null);
    setItemMenuOpen(false);
    setConfirmDeleteForever(false);
  }, [selectedItemId]);

  const updateSelectedBoard = useCallback(
    (
      updater: (
        prev: WorkspaceItem<MoodboardItemData>
      ) => WorkspaceItem<MoodboardItemData>,
      options?: { skipUndo?: boolean }
    ) => {
      if (!selectedBoard) return;
      const updated = updater(selectedBoard);
      onUpsertItem(
        {
          ...updated,
          updatedAt: Date.now(),
        },
        options
      );
    },
    [onUpsertItem, selectedBoard]
  );

  // Lazy-load Canvas subcollection & perform first-open masonry layout for existing boards
  useEffect(() => {
    if (!uid || !selectedBoard || activeViewMode !== 'canvas') return;
    const boardId = selectedBoard.id;
    if (loadedCanvasBoardsRef.current.has(boardId)) return;

    let active = true;
    setCanvasLoadingBoardId(boardId);
    void (async () => {
      try {
        const existing = await listCanvasElements(uid, boardId);
        if (!active) return;

        if (
          existing.length === 0 &&
          !selectedBoard.data.canvasInitialized &&
          selectedBoard.data.items.length > 0
        ) {
          const dims: Record<string, { width: number; height: number }> = {};
          await Promise.all(
            selectedBoard.data.items
              .filter((it) => it.kind === 'image' && it.content.startsWith('file://'))
              .map(async (it) => {
                const rec = await loadImage(it.content, uid);
                if (rec && rec.width && rec.height) {
                  dims[it.content] = { width: rec.width, height: rec.height };
                }
              })
          );
          if (!active) return;
          const migrated = layoutMoodboardItemsAsCanvasMasonry(
            boardId,
            selectedBoard.data.items,
            dims
          );
          await commitCanvasElementsBatched(uid, boardId, {
            upserts: migrated,
          });
          if (!active) return;
          loadedCanvasBoardsRef.current.add(boardId);
          setCanvasByBoardId((prev) => ({ ...prev, [boardId]: migrated }));
          onUpsertItem(
            {
              ...selectedBoard,
              data: {
                ...selectedBoard.data,
                canvasInitialized: true,
              },
            },
            { skipUndo: true }
          );
        } else {
          loadedCanvasBoardsRef.current.add(boardId);
          setCanvasByBoardId((prev) => ({ ...prev, [boardId]: existing }));
        }
      } catch (err) {
        if (active) {
          onNotify(
            'Could not load canvas',
            err instanceof Error ? err.message : 'Failed to load canvas elements.'
          );
        }
      } finally {
        if (active) {
          setCanvasLoadingBoardId((curr) => (curr === boardId ? null : curr));
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [activeViewMode, onNotify, onUpsertItem, selectedBoard, uid]);

  const handleUploadImages = useCallback(
    async (files: FileList | File[]) => {
      if (!selectedBoard) return;
      const images = Array.from(files).filter((f) =>
        f.type.startsWith('image/')
      );
      if (images.length === 0) return;

      setUploadingImages(true);
      try {
        const added: MoodboardElement[] = [];
        for (const file of images) {
          try {
            const saved = await saveImage({
              file,
              ownerItemId: selectedBoard.id,
              name: file.name || 'moodboard-image.jpg',
            });
            added.push(createMoodboardElement('image', saved.ref, '', ''));
          } catch (err) {
            onNotify(
              'Image skipped',
              err instanceof Error ? err.message : 'Could not compress image.'
            );
          }
        }
        if (added.length > 0) {
          updateSelectedBoard((prev) => ({
            ...prev,
            data: {
              ...prev.data,
              items: [...added, ...prev.data.items],
            },
          }));
          onNotify(
            added.length === 1 ? 'Image added' : 'Images added',
            `Added ${added.length} ${added.length === 1 ? 'image' : 'images'} to "${selectedBoard.title}".`
          );
        }
      } finally {
        setUploadingImages(false);
      }
    },
    [onNotify, selectedBoard, updateSelectedBoard]
  );

  // Paste image into active board in Grid mode only (Canvas handles its own paste)
  useEffect(() => {
    if (!selectedBoard || activeViewMode === 'canvas') return;
    const onPaste = (e: ClipboardEvent) => {
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
      const files = e.clipboardData?.files;
      if (!files || files.length === 0) return;
      const hasImages = Array.from(files).some((f) =>
        f.type.startsWith('image/')
      );
      if (hasImages) {
        e.preventDefault();
        void handleUploadImages(files);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [activeViewMode, handleUploadImages, selectedBoard]);

  const handleAddTextSnippet = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textDraft.trim()) return;
    const el = createMoodboardElement(
      'text',
      textDraft.trim(),
      captionDraft,
      sourceUrlDraft
    );
    updateSelectedBoard((prev) => ({
      ...prev,
      data: { ...prev.data, items: [el, ...prev.data.items] },
    }));
    setTextDraft('');
    setCaptionDraft('');
    setSourceUrlDraft('');
    setAddMode('none');
  };

  const validatedHexPreview = useMemo(
    () => normalizeHexColor(hexDraft),
    [hexDraft]
  );

  const handleAddSwatch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validatedHexPreview) return;
    const el = createMoodboardElement(
      'swatch',
      validatedHexPreview,
      captionDraft,
      sourceUrlDraft
    );
    updateSelectedBoard((prev) => ({
      ...prev,
      data: { ...prev.data, items: [el, ...prev.data.items] },
    }));
    setCaptionDraft('');
    setSourceUrlDraft('');
    setAddMode('none');
  };

  const handleExtractPalette = async (el: MoodboardElement) => {
    if (el.kind !== 'image') return;
    setExtractingId(el.id);
    try {
      const palette = await extractPaletteFromImageSource(el.content, 5);
      if (palette.length === 0) {
        onNotify('Palette unavailable', 'Could not read pixel colours from this image.');
        return;
      }
      updateSelectedBoard((prev) => ({
        ...prev,
        data: {
          ...prev.data,
          items: prev.data.items.map((item) =>
            item.id === el.id ? { ...item, palette } : item
          ),
        },
      }));
    } finally {
      setExtractingId(null);
    }
  };

  const handleCopyHex = async (hex: string, key: string) => {
    await copyTextToClipboard(hex);
    setCopiedHexKey(key);
    window.setTimeout(() => {
      setCopiedHexKey((curr) => (curr === key ? null : curr));
    }, 1500);
  };

  const imageElements = useMemo(
    () =>
      selectedBoard
        ? selectedBoard.data.items.filter((el) => el.kind === 'image')
        : [],
    [selectedBoard]
  );

  const lightboxIndex = useMemo(() => {
    if (!lightboxElementId) return -1;
    return imageElements.findIndex((el) => el.id === lightboxElementId);
  }, [imageElements, lightboxElementId]);

  const activeLightboxElement =
    lightboxIndex >= 0 ? imageElements[lightboxIndex] : null;

  useEffect(() => {
    if (!activeLightboxElement) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setLightboxElementId(null);
      } else if (e.key === 'ArrowRight' && imageElements.length > 1) {
        e.preventDefault();
        const next = imageElements[(lightboxIndex + 1) % imageElements.length];
        setLightboxElementId(next.id);
      } else if (e.key === 'ArrowLeft' && imageElements.length > 1) {
        e.preventDefault();
        const prev =
          imageElements[
            (lightboxIndex - 1 + imageElements.length) % imageElements.length
          ];
        setLightboxElementId(prev.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeLightboxElement, imageElements, lightboxIndex]);

  const tagSuggestions = useMemo(() => {
    const q = normalizeTagName(tagInput);
    if (!q || !selectedBoard) return [];
    const existing = new Set(selectedBoard.tags.map(normalizeTagName));
    return allWorkspaceTags
      .filter((t) => t.includes(q) && !existing.has(t))
      .slice(0, 6);
  }, [allWorkspaceTags, selectedBoard, tagInput]);

  const handleAddTag = (raw: string) => {
    if (!selectedBoard) return;
    const norm = normalizeTagName(raw);
    if (!norm) {
      setTagInput('');
      return;
    }
    if (!selectedBoard.tags.some((t) => normalizeTagName(t) === norm)) {
      updateSelectedBoard((prev) => ({
        ...prev,
        tags: [...prev.tags, norm].slice(0, 8),
      }));
    }
    setTagInput('');
  };

  const outgoingLinks = useMemo(
    () => (selectedBoard ? getOutgoingLinks(selectedBoard, allItems) : []),
    [allItems, selectedBoard]
  );

  const incomingBacklinks = useMemo(
    () =>
      selectedBoard ? getIncomingBacklinks(selectedBoard.id, allItems) : [],
    [allItems, selectedBoard]
  );

  const linkPickerMatches = useMemo(() => {
    if (!selectedBoard) return [];
    const q = linkQuery.trim().toLowerCase();
    if (!q) return [];
    const existing = new Set(selectedBoard.links);
    return allItems
      .filter(
        (item) =>
          !isItemArchived(item) &&
          item.id !== selectedBoard.id &&
          !existing.has(item.id) &&
          item.title.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [allItems, linkQuery, selectedBoard]);

  if (isPopout) {
    if (!selectedBoard) {
      return (
        <div className="h-[100dvh] w-full flex flex-col items-center justify-center p-6 text-center bg-[var(--bg-page)] space-y-3">
          <p className="text-[13px] text-[var(--text-secondary)]">
            {activeMoodboards.length === 0
              ? 'Loading canvas board...'
              : 'Canvas board not found.'}
          </p>
          <button
            type="button"
            onClick={() => onExitPopout?.('')}
            className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] cursor-pointer"
          >
            Open workspace
          </button>
        </div>
      );
    }
    return (
      <div className="h-[100dvh] w-full flex flex-col min-w-0 bg-[var(--bg-page)] overflow-hidden">
        <BoardCanvasEditor
          uid={uid}
          boardId={selectedBoard.id}
          boardTitle={selectedBoard.title}
          elements={canvasByBoardId[selectedBoard.id] ?? []}
          loading={canvasLoadingBoardId === selectedBoard.id}
          isPopout
          onChangeElements={(next) =>
            setCanvasByBoardId((prev) => ({ ...prev, [selectedBoard.id]: next }))
          }
          onCommitChanges={(upserts, deleteIds) =>
            commitCanvasElementsBatched(uid, selectedBoard.id, {
              upserts,
              deleteIds,
            })
          }
          onOpenPopout={() => onOpenPopout?.(selectedBoard.id)}
          onExitPopout={() => onExitPopout?.(selectedBoard.id)}
          onNotify={onNotify}
        />
      </div>
    );
  }

  return (
    <div className="flex-1 w-full flex min-h-[calc(100dvh-56px)] min-w-0">
      {/* Left Pane: Canvas Boards List */}
      <aside
        aria-label="Canvas boards list"
        className={`w-full min-[700px]:w-[256px] lg:w-[320px] shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-page)] flex-col min-w-0 ${
          selectedBoard ? 'hidden min-[700px]:flex' : 'flex'
        }`}
      >
        <div className="p-3 border-b border-[var(--border-hairline)] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[var(--text-primary)]">
              Canvas ({activeMoodboards.length})
            </span>
            <button
              type="button"
              onClick={handleCreateBoard}
              className="px-2.5 py-1 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>New board</span>
            </button>
          </div>

          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.5}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search canvas boards"
              aria-label="Search canvas boards"
              className="w-full rounded-[6px] pl-8 pr-7 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            )}
          </div>

          <div className="flex items-center gap-3 text-[12px]">
            {(
              [
                { id: 'recent', label: 'Recent' },
                { id: 'az', label: 'A to Z' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSortMode(s.id)}
                className={`cursor-pointer ${
                  sortMode === s.id
                    ? 'font-medium text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto kanban-scroll divide-y divide-[var(--border-hairline)]">
          {filteredBoards.length === 0 ? (
            <div className="p-6 text-center text-[13px] text-[var(--text-secondary)]">
              {activeMoodboards.length === 0
                ? 'No canvas boards yet.'
                : 'No matching canvas boards.'}
            </div>
          ) : (
            filteredBoards.map((mb) => {
              const isSelected = mb.id === selectedBoard?.id;
              const boardCanvasCount = canvasByBoardId[mb.id]?.length;
              const itemCount =
                mb.data.viewMode === 'canvas' && boardCanvasCount !== undefined
                  ? boardCanvasCount
                  : mb.data.items.length;
              return (
                <button
                  key={mb.id}
                  type="button"
                  onClick={() => onSelectItemId(mb.id)}
                  className={`relative w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--bg-card)]'
                      : 'hover:bg-[var(--bg-subtle)]/60'
                  }`}
                >
                  {isSelected && (
                    <span
                      aria-hidden="true"
                      className="hidden min-[700px]:block absolute left-0 top-2 bottom-2 w-[2px]"
                      style={{ backgroundColor: 'var(--accent)' }}
                    />
                  )}
                  <div className="text-[14px] font-medium text-[var(--text-primary)] truncate">
                    {mb.title || 'Untitled canvas'}
                  </div>
                  <div className="text-[12px] text-[var(--text-muted)] mt-0.5 tabular-nums truncate">
                    {itemCount} {itemCount === 1 ? 'item' : 'items'} ·{' '}
                    {formatRelativeTime(mb.updatedAt)}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Pane: Grid or Infinite Canvas */}
      <section
        aria-label="Canvas board detail"
        onDragOver={(e) => {
          if (
            selectedBoard &&
            activeViewMode === 'grid' &&
            e.dataTransfer?.types?.includes('Files')
          ) {
            e.preventDefault();
            setDragActive(true);
          }
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          setDragActive(false);
          if (
            selectedBoard &&
            activeViewMode === 'grid' &&
            e.dataTransfer?.files?.length
          ) {
            const hasImages = Array.from(e.dataTransfer.files).some((f) =>
              f.type.startsWith('image/')
            );
            if (hasImages) {
              e.preventDefault();
              void handleUploadImages(e.dataTransfer.files);
            }
          }
        }}
        className={`flex-1 min-w-0 bg-[var(--bg-page)] ${
          !selectedBoard ? 'hidden min-[700px]:flex flex-col' : 'flex flex-col'
        } ${dragActive ? 'ring-1 ring-inset ring-[var(--accent)]' : ''}`}
      >
        {!selectedBoard ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <p className="text-[14px] text-[var(--text-secondary)]">
              Collect visual references, colour swatches, and snippets in a grid or freeform canvas.
            </p>
            <button
              type="button"
              onClick={handleCreateBoard}
              className="px-4 py-2 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
            >
              New canvas
            </button>
          </div>
        ) : activeViewMode === 'canvas' ? (
          <div className="flex-1 flex flex-col min-h-[calc(100dvh-56px)] min-w-0">
            {/* Compact Header Row with Mode Switch */}
            <div className="shrink-0 px-4 sm:px-5 py-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-page)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <button
                  type="button"
                  data-tap-target
                  onClick={() => onSelectItemId(null)}
                  aria-label="Back to canvas list"
                  className="min-[700px]:hidden p-1.5 -ml-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                </button>
                <input
                  type="text"
                  value={selectedBoard.title}
                  onChange={(e) =>
                    updateSelectedBoard((prev) => ({
                      ...prev,
                      title: e.target.value,
                    }))
                  }
                  placeholder="Canvas title"
                  aria-label="Canvas title"
                  className="w-full min-w-0 bg-transparent text-[17px] sm:text-[19px] font-medium tracking-tight text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div
                  role="tablist"
                  aria-label="Board view mode"
                  className="inline-flex rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5 text-[12px]"
                >
                  {BOARD_VIEW_MODES.map((m) => {
                    const active = activeViewMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          if (!active) {
                            updateSelectedBoard((prev) => ({
                              ...prev,
                              data: { ...prev.data, viewMode: m.id },
                            }));
                          }
                        }}
                        className={`px-2.5 py-1 rounded-[4px] cursor-pointer ${
                          active
                            ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>

                <div className="relative shrink-0" ref={itemMenuRef}>
                  <button
                    type="button"
                    onClick={() => setItemMenuOpen((v) => !v)}
                    aria-label="Canvas actions"
                    className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
                  </button>

                  {itemMenuOpen && (
                    <div className="absolute right-0 top-9 z-40 w-48 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]">
                      <button
                        type="button"
                        onClick={() => {
                          const copy = onDuplicateItem(selectedBoard);
                          onSelectItemId(copy.id);
                          setItemMenuOpen(false);
                        }}
                        className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setItemMenuOpen(false);
                          onArchiveItem(selectedBoard.id);
                          onSelectItemId(null);
                        }}
                        className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        Archive
                      </button>
                      <div className="my-1 border-t border-[var(--border-hairline)]" />
                      {!confirmDeleteForever ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteForever(true)}
                          className="w-full text-left px-3.5 py-2 text-[var(--accent)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          Delete forever
                        </button>
                      ) : (
                        <div className="px-3.5 py-2 space-y-2">
                          <div className="text-[12px] text-[var(--text-secondary)]">
                            Permanently delete this canvas?
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setItemMenuOpen(false);
                                setConfirmDeleteForever(false);
                                onDeleteForeverItem(selectedBoard.id);
                                onSelectItemId(null);
                              }}
                              className="px-2.5 py-1 rounded-[4px] text-[12px] font-medium bg-[var(--accent)] text-[var(--accent-contrast)] cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteForever(false)}
                              className="px-2 py-1 text-[12px] text-[var(--text-secondary)] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <BoardCanvasEditor
              uid={uid}
              boardId={selectedBoard.id}
              boardTitle={selectedBoard.title}
              elements={canvasByBoardId[selectedBoard.id] ?? []}
              loading={canvasLoadingBoardId === selectedBoard.id}
              onChangeElements={(next) =>
                setCanvasByBoardId((prev) => ({
                  ...prev,
                  [selectedBoard.id]: next,
                }))
              }
              onCommitChanges={(upserts, deleteIds) =>
                commitCanvasElementsBatched(uid, selectedBoard.id, {
                  upserts,
                  deleteIds,
                })
              }
              onOpenPopout={() => onOpenPopout?.(selectedBoard.id)}
              onNotify={onNotify}
            />
          </div>
        ) : (
          <div className="w-full max-w-[1160px] mx-auto px-4 sm:px-6 py-6 space-y-6 min-w-0">
            {/* Header Row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <button
                  type="button"
                  data-tap-target
                  onClick={() => onSelectItemId(null)}
                  aria-label="Back to canvas list"
                  className="min-[700px]:hidden p-1.5 -ml-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                </button>
                <input
                  type="text"
                  value={selectedBoard.title}
                  onChange={(e) =>
                    updateSelectedBoard((prev) => ({
                      ...prev,
                      title: e.target.value,
                    }))
                  }
                  placeholder="Canvas title"
                  aria-label="Canvas title"
                  className="w-full min-w-0 bg-transparent text-[20px] sm:text-[22px] font-medium tracking-tight text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div
                  role="tablist"
                  aria-label="Board view mode"
                  className="inline-flex rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5 text-[12px]"
                >
                  {BOARD_VIEW_MODES.map((m) => {
                    const active = activeViewMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          if (!active) {
                            updateSelectedBoard((prev) => ({
                              ...prev,
                              data: { ...prev.data, viewMode: m.id },
                            }));
                          }
                        }}
                        className={`px-2.5 py-1 rounded-[4px] cursor-pointer ${
                          active
                            ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>

                <div className="relative shrink-0" ref={itemMenuRef}>
                  <button
                    type="button"
                    onClick={() => setItemMenuOpen((v) => !v)}
                    aria-label="Canvas actions"
                    className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
                  </button>

                  {itemMenuOpen && (
                    <div className="absolute right-0 top-9 z-40 w-48 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]">
                      <button
                        type="button"
                        onClick={() => {
                          const copy = onDuplicateItem(selectedBoard);
                          onSelectItemId(copy.id);
                          setItemMenuOpen(false);
                        }}
                        className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setItemMenuOpen(false);
                          onArchiveItem(selectedBoard.id);
                          onSelectItemId(null);
                        }}
                        className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        Archive
                      </button>

                      <div className="my-1 border-t border-[var(--border-hairline)]" />

                      {!confirmDeleteForever ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteForever(true)}
                          className="w-full text-left px-3.5 py-2 text-[var(--accent)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          Delete forever
                        </button>
                      ) : (
                        <div className="px-3.5 py-2 space-y-2">
                          <div className="text-[12px] text-[var(--text-secondary)]">
                            Permanently delete this canvas?
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setItemMenuOpen(false);
                                setConfirmDeleteForever(false);
                                onDeleteForeverItem(selectedBoard.id);
                                onSelectItemId(null);
                              }}
                              className="px-2.5 py-1 rounded-[4px] text-[12px] font-medium bg-[var(--accent)] text-[var(--accent-contrast)] cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteForever(false)}
                              className="px-2 py-1 text-[12px] text-[var(--text-secondary)] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Shared #tags */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
              {selectedBoard.tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 text-[var(--text-secondary)]"
                >
                  <span>#{normalizeTagName(tag)}</span>
                  <button
                    type="button"
                    onClick={() =>
                      updateSelectedBoard((prev) => ({
                        ...prev,
                        tags: prev.tags.filter((t) => t !== tag),
                      }))
                    }
                    aria-label={`Remove tag ${tag}`}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3 h-3" strokeWidth={1.5} />
                  </button>
                </span>
              ))}

              <div className="relative">
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddTag(tagInput);
                    }
                  }}
                  placeholder="+ Add tag"
                  aria-label="Add tag"
                  className="w-32 bg-transparent border-b border-transparent focus:border-[var(--border-strong)] py-0.5 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
                {tagInput.trim().length > 0 && tagSuggestions.length > 0 && (
                  <div className="absolute left-0 top-7 z-30 w-44 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[12px]">
                    {tagSuggestions.map((sug) => (
                      <button
                        key={sug}
                        type="button"
                        onClick={() => handleAddTag(sug)}
                        className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        #{sug}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Quiet Add Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-hairline)] text-[12px]">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => {
                    if (e.target.files) {
                      void handleUploadImages(e.target.files);
                    }
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingImages}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>{uploadingImages ? 'Saving...' : 'Add images'}</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setAddMode((m) => (m === 'text' ? 'none' : 'text'))
                  }
                  className={`px-3 py-1.5 rounded-[6px] border text-[12px] cursor-pointer ${
                    addMode === 'text'
                      ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  Add snippet
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setAddMode((m) => (m === 'swatch' ? 'none' : 'swatch'))
                  }
                  className={`px-3 py-1.5 rounded-[6px] border text-[12px] cursor-pointer ${
                    addMode === 'swatch'
                      ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  Add swatch
                </button>
              </div>

              <span className="text-[var(--text-muted)]">
                Drop or paste images anywhere on this board
              </span>
            </div>

            {/* Inline Add Text Snippet Form */}
            {addMode === 'text' && (
              <form
                onSubmit={handleAddTextSnippet}
                className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 space-y-3"
              >
                <textarea
                  rows={3}
                  autoFocus
                  value={textDraft}
                  onChange={(e) => setTextDraft(e.target.value)}
                  placeholder="Quote, visual note, material description..."
                  aria-label="Text snippet"
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={captionDraft}
                    onChange={(e) => setCaptionDraft(e.target.value)}
                    placeholder="Caption (optional)"
                    aria-label="Caption"
                    className="rounded-[6px] px-3 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  />
                  <input
                    type="url"
                    value={sourceUrlDraft}
                    onChange={(e) => setSourceUrlDraft(e.target.value)}
                    placeholder="Source URL https://... (optional)"
                    aria-label="Source URL"
                    className="rounded-[6px] px-3 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  />
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setAddMode('none')}
                    className="px-3 py-1.5 text-[12px] text-[var(--text-secondary)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!textDraft.trim()}
                    className="px-3.5 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-45 cursor-pointer"
                  >
                    Add snippet
                  </button>
                </div>
              </form>
            )}

            {/* Inline Add Swatch Form */}
            {addMode === 'swatch' && (
              <form
                onSubmit={handleAddSwatch}
                className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="w-8 h-8 rounded-[4px] border border-[var(--border-hairline)] shrink-0"
                    style={{
                      backgroundColor: validatedHexPreview ?? 'transparent',
                    }}
                  />
                  <input
                    type="text"
                    autoFocus
                    value={hexDraft}
                    onChange={(e) => setHexDraft(e.target.value)}
                    placeholder="#B84A39"
                    aria-label="Hex colour"
                    className="w-36 rounded-[6px] px-3 py-1.5 text-[13px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                  />
                  {!validatedHexPreview && (
                    <span className="text-[12px] text-[var(--accent)]">
                      Enter a valid 3 or 6 digit hex code.
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={captionDraft}
                    onChange={(e) => setCaptionDraft(e.target.value)}
                    placeholder="Caption (optional)"
                    aria-label="Caption"
                    className="rounded-[6px] px-3 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  />
                  <input
                    type="url"
                    value={sourceUrlDraft}
                    onChange={(e) => setSourceUrlDraft(e.target.value)}
                    placeholder="Source URL https://... (optional)"
                    aria-label="Source URL"
                    className="rounded-[6px] px-3 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  />
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setAddMode('none')}
                    className="px-3 py-1.5 text-[12px] text-[var(--text-secondary)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!validatedHexPreview}
                    className="px-3.5 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-45 cursor-pointer"
                  >
                    Add swatch
                  </button>
                </div>
              </form>
            )}

            {/* Masonry Grid */}
            {selectedBoard.data.items.length === 0 ? (
              <div className="py-14 text-center rounded-[6px] border border-dashed border-[var(--border-hairline)] text-[13px] text-[var(--text-secondary)]">
                No references yet. Drop or paste images, or add a text snippet or colour swatch.
              </div>
            ) : (
              <div className="columns-1 min-[520px]:columns-2 lg:columns-3 min-[1320px]:columns-4 gap-4">
                {selectedBoard.data.items.map((el) => {
                  const safeUrl = el.sourceUrl
                    ? sanitizeHttpUrl(el.sourceUrl)
                    : '';
                  const isEditingMeta = editingElId === el.id;

                  return (
                    <article
                      key={el.id}
                      className="break-inside-avoid mb-4 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] overflow-hidden"
                    >
                      {el.kind === 'image' && (
                        <button
                          type="button"
                          onClick={() => setLightboxElementId(el.id)}
                          aria-label={`View ${el.caption || 'image'} full screen`}
                          className="block w-full text-left cursor-zoom-in bg-[var(--bg-subtle)]"
                        >
                          <BlobAwareImage
                            value={el.content}
                            alt={el.caption || 'Moodboard reference'}
                            placeholderClassName="block w-full h-40 bg-[var(--bg-subtle)]"
                            className="w-full h-auto block"
                          />
                        </button>
                      )}

                      {el.kind === 'text' && (
                        <div className="p-4 text-[14px] leading-[1.6] text-[var(--text-primary)] whitespace-pre-wrap break-words">
                          {el.content}
                        </div>
                      )}

                      {el.kind === 'swatch' && (
                        <div>
                          <div
                            className="h-24 w-full border-b border-[var(--border-hairline)]"
                            style={{ backgroundColor: el.content }}
                          />
                          <div className="px-3.5 pt-2.5 flex items-center justify-between text-[12px]">
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyHex(
                                  el.content,
                                  `swatch-${el.id}`
                                )
                              }
                              className="font-medium tabular-nums text-[var(--text-primary)] hover:underline cursor-pointer"
                            >
                              {copiedHexKey === `swatch-${el.id}`
                                ? 'Copied'
                                : el.content}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Extracted palette swatches (for images) */}
                      {el.kind === 'image' &&
                        el.palette &&
                        el.palette.length > 0 && (
                          <div className="px-3 pt-2.5 grid grid-cols-5 gap-1.5">
                            {el.palette.map((hex, pIdx) => {
                              const copyKey = `${el.id}-${hex}-${pIdx}`;
                              const copied = copiedHexKey === copyKey;
                              return (
                                <button
                                  key={copyKey}
                                  type="button"
                                  onClick={() =>
                                    void handleCopyHex(hex, copyKey)
                                  }
                                  title={`Copy ${hex}`}
                                  className="text-left group cursor-pointer min-w-0"
                                >
                                  <span
                                    className="block w-full h-6 rounded-[3px] border border-[var(--border-hairline)]"
                                    style={{ backgroundColor: hex }}
                                  />
                                  <span className="block text-[10px] tabular-nums text-[var(--text-muted)] group-hover:text-[var(--text-primary)] truncate mt-0.5">
                                    {copied ? 'Copied' : hex}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                      {/* Metadata & Actions Footer */}
                      <div className="p-3 space-y-2 text-[12px]">
                        {isEditingMeta ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              updateSelectedBoard((prev) => ({
                                ...prev,
                                data: {
                                  ...prev.data,
                                  items: prev.data.items.map((item) =>
                                    item.id === el.id
                                      ? {
                                          ...item,
                                          caption: editCaption.trim(),
                                          sourceUrl:
                                            sanitizeHttpUrl(editSourceUrl),
                                        }
                                      : item
                                  ),
                                },
                              }));
                              setEditingElId(null);
                            }}
                            className="space-y-1.5"
                          >
                            <input
                              type="text"
                              autoFocus
                              value={editCaption}
                              onChange={(e) => setEditCaption(e.target.value)}
                              placeholder="Caption"
                              aria-label="Edit caption"
                              className="w-full rounded-[4px] px-2 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                            />
                            <input
                              type="url"
                              value={editSourceUrl}
                              onChange={(e) => setEditSourceUrl(e.target.value)}
                              placeholder="Source URL https://..."
                              aria-label="Edit source URL"
                              className="w-full rounded-[4px] px-2 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingElId(null)}
                                className="text-[var(--text-secondary)] cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                className="font-medium text-[var(--text-primary)] cursor-pointer"
                              >
                                Save
                              </button>
                            </div>
                          </form>
                        ) : (
                          <>
                            {el.caption && (
                              <p className="text-[var(--text-primary)] break-words">
                                {el.caption}
                              </p>
                            )}
                            {safeUrl && (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-block text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 truncate max-w-full"
                              >
                                Source
                              </a>
                            )}
                          </>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-[var(--text-muted)]">
                          <div className="flex items-center gap-2.5">
                            {el.kind === 'image' && (
                              <button
                                type="button"
                                disabled={extractingId === el.id}
                                onClick={() => void handleExtractPalette(el)}
                                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                {extractingId === el.id
                                  ? 'Extracting...'
                                  : 'Extract palette'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingElId(el.id);
                                setEditCaption(el.caption ?? '');
                                setEditSourceUrl(el.sourceUrl ?? '');
                              }}
                              className="hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              Edit note
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              updateSelectedBoard((prev) => ({
                                ...prev,
                                data: {
                                  ...prev.data,
                                  items: prev.data.items.filter(
                                    (item) => item.id !== el.id
                                  ),
                                },
                              }))
                            }
                            className="hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {/* Links & Linked from */}
            <div className="pt-5 border-t border-[var(--border-hairline)] space-y-4">
              <div className="space-y-2">
                <label className="block text-[12px] text-[var(--text-secondary)]">
                  Link to item
                </label>
                <input
                  type="text"
                  value={linkQuery}
                  onChange={(e) => setLinkQuery(e.target.value)}
                  placeholder="Link to... search cards, projects, notes, or prompts"
                  aria-label="Link to item"
                  className="w-full rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                {linkQuery.trim().length > 0 && (
                  <div className="max-h-40 overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] divide-y divide-[var(--border-hairline)]">
                    {linkPickerMatches.length === 0 ? (
                      <p className="px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                        No matching items.
                      </p>
                    ) : (
                      linkPickerMatches.map((candidate) => (
                        <button
                          key={candidate.id}
                          type="button"
                          onClick={() => {
                            updateSelectedBoard((prev) => ({
                              ...prev,
                              links: Array.from(
                                new Set([...prev.links, candidate.id])
                              ),
                            }));
                            setLinkQuery('');
                          }}
                          className="w-full text-left px-3 py-2 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="truncate">{candidate.title}</span>
                          <span className="text-[11px] text-[var(--text-secondary)] capitalize shrink-0">
                            {candidate.type}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[13px]">
                <div className="space-y-1.5">
                  <div className="text-[12px] text-[var(--text-secondary)]">
                    Links ({outgoingLinks.length})
                  </div>
                  {outgoingLinks.length === 0 ? (
                    <p className="text-[12px] text-[var(--text-muted)]">
                      No outgoing links.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--border-hairline)]">
                      {outgoingLinks.map((linked) => (
                        <div
                          key={linked.id}
                          className="py-1.5 flex items-center justify-between gap-2"
                        >
                          <button
                            type="button"
                            onClick={() => onOpenLinkedItem(linked)}
                            className="text-left text-[var(--text-primary)] hover:underline truncate cursor-pointer"
                          >
                            {linked.title}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateSelectedBoard((prev) => ({
                                ...prev,
                                links: prev.links.filter(
                                  (id) => id !== linked.id
                                ),
                              }))
                            }
                            className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
                          >
                            Unlink
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="text-[12px] text-[var(--text-secondary)]">
                    Linked from ({incomingBacklinks.length})
                  </div>
                  {incomingBacklinks.length === 0 ? (
                    <p className="text-[12px] text-[var(--text-muted)]">
                      Nothing links here yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--border-hairline)]">
                      {incomingBacklinks.map((source) => (
                        <div
                          key={source.id}
                          className="py-1.5 flex items-center justify-between gap-2"
                        >
                          <button
                            type="button"
                            onClick={() => onOpenLinkedItem(source)}
                            className="text-left text-[var(--text-primary)] hover:underline truncate cursor-pointer"
                          >
                            {source.title}
                          </button>
                          <span className="text-[11px] text-[var(--text-muted)] capitalize shrink-0">
                            {source.type}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      {/* Grid Mode Closing wrapper note: activeViewMode === 'grid' */}
      </section>

      {/* Full-screen Image Viewer (Lightbox) with Arrow keys + Touch Swipe */}
      {activeLightboxElement && (
        <div
          role="dialog"
          aria-label="Image viewer"
          onClick={() => setLightboxElementId(null)}
          onTouchStart={(e) => {
            touchStartXRef.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            if (touchStartXRef.current === null || imageElements.length <= 1) {
              touchStartXRef.current = null;
              return;
            }
            const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
            const deltaX = endX - touchStartXRef.current;
            touchStartXRef.current = null;
            if (Math.abs(deltaX) < 45) return;
            if (deltaX < 0) {
              const next =
                imageElements[(lightboxIndex + 1) % imageElements.length];
              setLightboxElementId(next.id);
            } else {
              const prev =
                imageElements[
                  (lightboxIndex - 1 + imageElements.length) %
                    imageElements.length
                ];
              setLightboxElementId(prev.id);
            }
          }}
          className="fixed inset-0 z-50 bg-[var(--bg-page)]/95 flex flex-col safe-area-shell"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="h-14 px-4 sm:px-6 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3 shrink-0"
          >
            <div className="text-[13px] text-[var(--text-secondary)] tabular-nums truncate">
              {lightboxIndex + 1} of {imageElements.length}
              {activeLightboxElement.caption
                ? ` · ${activeLightboxElement.caption}`
                : ''}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {activeLightboxElement.sourceUrl &&
                sanitizeHttpUrl(activeLightboxElement.sourceUrl) && (
                  <a
                    href={sanitizeHttpUrl(activeLightboxElement.sourceUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 mr-2"
                  >
                    Source
                  </a>
                )}
              <button
                type="button"
                data-tap-target
                onClick={() => setLightboxElementId(null)}
                aria-label="Close image viewer"
                className="p-2 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 flex items-center justify-between px-2 sm:px-6 py-4 gap-2">
            {imageElements.length > 1 ? (
              <button
                type="button"
                data-tap-target
                onClick={(e) => {
                  e.stopPropagation();
                  const prev =
                    imageElements[
                      (lightboxIndex - 1 + imageElements.length) %
                        imageElements.length
                    ];
                  setLightboxElementId(prev.id);
                }}
                aria-label="Previous image"
                className="p-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] cursor-pointer shrink-0"
              >
                <ChevronLeft className="w-4 h-4" strokeWidth={1.5} />
              </button>
            ) : (
              <span className="w-8 shrink-0" />
            )}

            <div
              onClick={(e) => e.stopPropagation()}
              className="flex-1 min-w-0 max-h-full flex flex-col items-center justify-center gap-3"
            >
              <BlobAwareImage
                value={activeLightboxElement.content}
                alt={activeLightboxElement.caption || 'Canvas image'}
                placeholderClassName="w-64 h-64 rounded-[6px] bg-[var(--bg-subtle)]"
                className="max-w-full max-h-[72dvh] w-auto h-auto object-contain rounded-[6px] border border-[var(--border-hairline)]"
              />

              {activeLightboxElement.palette &&
                activeLightboxElement.palette.length > 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    {activeLightboxElement.palette.map((hex, pIdx) => {
                      const key = `lb-${activeLightboxElement.id}-${hex}-${pIdx}`;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => void handleCopyHex(hex, key)}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[11px] tabular-nums text-[var(--text-primary)] cursor-pointer"
                        >
                          <span
                            className="w-3 h-3 rounded-[2px] border border-[var(--border-hairline)]"
                            style={{ backgroundColor: hex }}
                          />
                          <span>
                            {copiedHexKey === key ? 'Copied' : hex}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
            </div>

            {imageElements.length > 1 ? (
              <button
                type="button"
                data-tap-target
                onClick={(e) => {
                  e.stopPropagation();
                  const next =
                    imageElements[(lightboxIndex + 1) % imageElements.length];
                  setLightboxElementId(next.id);
                }}
                aria-label="Next image"
                className="p-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] cursor-pointer shrink-0"
              >
                <ChevronRight className="w-4 h-4" strokeWidth={1.5} />
              </button>
            ) : (
              <span className="w-8 shrink-0" />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
