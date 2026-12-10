import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  MoreHorizontal,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';
import type {
  BibleImageLabel,
  BibleReferenceImage,
  CharacterItemData,
  CharacterRelationship,
  CharacterWardrobeSet,
  LocationItemData,
  LocationTimeVariant,
  LookItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  BIBLE_IMAGE_LABELS,
  createBibleReferenceImage,
  createBlankCharacterItem,
  createBlankLocationItem,
  createBlankLookItem,
  getCharacterAppearsInShots,
  getCharacterImageCount,
  getLocationAppearsInScenesAndShots,
  getLocationImageCount,
  isBibleItem,
  isCharacterItem,
  isLocationItem,
  isLookItem,
  LOOK_ASPECT_RATIOS,
  normalizeCharacterData,
  normalizeLocationData,
  normalizeLookData,
} from '../utils/bibleHelpers.ts';
import { normalizeHexColor } from '../utils/creativeRoomsHelpers.ts';
import { saveImage } from '../utils/imageStore.ts';
import { isProductionItem, normalizeProductionData } from '../utils/pipelineHelpers.ts';
import { copyTextToClipboard } from '../utils/promptHelpers.ts';
import { normalizeSceneData, normalizeShotData, pad2 } from '../utils/shotsHelpers.ts';
import { formatRelativeTime, normalizeTagName } from '../utils/taskHelpers.ts';
import {
  getIncomingBacklinks,
  getOutgoingLinks,
  isItemArchived,
} from '../utils/workspaceData.ts';
import { BlobAwareImage } from './BlobAwareImage.tsx';

export type BibleKindFilter = 'all' | 'character' | 'location' | 'look';

interface BibleViewProps {
  allItems: WorkspaceItem[];
  allWorkspaceTags: string[];
  selectedKind: 'character' | 'location' | 'look' | null;
  selectedItemId: string | null;
  newBibleSignal?: { seq: number; kind: 'character' | 'location' | 'look' } | null;
  onSelectEntry: (
    kind: 'character' | 'location' | 'look' | null,
    id: string | null
  ) => void;
  onUpsertItem: (item: WorkspaceItem, options?: { skipUndo?: boolean }) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onDuplicateItem: (item: WorkspaceItem) => WorkspaceItem;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
  onNotify?: (title: string, summary: string) => void;
}

interface ImageGridProps {
  images: BibleReferenceImage[];
  uploadHint?: string;
  onUploadFiles: (files: File[]) => Promise<void>;
  onUpdateImage: (
    imageId: string,
    patch: Partial<Pick<BibleReferenceImage, 'label' | 'note'>>
  ) => void;
  onRemoveImage: (imageId: string) => void;
}

function BibleImageGrid({
  images,
  uploadHint = 'Drop, paste, or upload reference images (resized to 1600px)',
  onUploadFiles,
  onUpdateImage,
  onRemoveImage,
}: ImageGridProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [draggingOver, setDraggingOver] = useState(false);
  const [uploading, setUploading] = useState(false);

  const handleFiles = async (fileList: FileList | File[]) => {
    const imageFiles = Array.from(fileList).filter((f) =>
      f.type.startsWith('image/')
    );
    if (imageFiles.length === 0) return;
    setUploading(true);
    try {
      await onUploadFiles(imageFiles);
    } finally {
      setUploading(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDraggingOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const files: File[] = [];
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      void handleFiles(files);
    }
  };

  return (
    <div className="space-y-3" onPaste={handlePaste}>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDraggingOver(true);
        }}
        onDragLeave={() => setDraggingOver(false)}
        onDrop={handleDrop}
        className={`rounded-[6px] border border-dashed px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 transition-colors ${
          draggingOver
            ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
            : 'border-[var(--border-hairline)] bg-[var(--bg-page)]'
        }`}
      >
        <span className="text-[12px] text-[var(--text-secondary)]">
          {uploading ? 'Resizing and saving image...' : uploadHint}
        </span>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
          className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] bg-[var(--bg-card)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span>Add image</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void handleFiles(e.target.files);
            }
            e.target.value = '';
          }}
          className="hidden"
        />
      </div>

      {images.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {images.map((img) => (
            <div
              key={img.id}
              className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] overflow-hidden flex flex-col"
            >
              <div className="aspect-[4/3] w-full bg-[var(--bg-subtle)] overflow-hidden border-b border-[var(--border-hairline)]">
                <BlobAwareImage
                  value={img.fileId}
                  alt={img.label}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-2 flex items-center justify-between gap-2">
                <select
                  value={img.label}
                  onChange={(e) =>
                    onUpdateImage(img.id, {
                      label: e.target.value as BibleImageLabel,
                    })
                  }
                  aria-label="Reference image label"
                  className="flex-1 min-w-0 rounded-[4px] px-2 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                >
                  {BIBLE_IMAGE_LABELS.map((lbl) => (
                    <option key={lbl} value={lbl}>
                      {lbl}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onRemoveImage(img.id)}
                  aria-label="Remove image"
                  className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function BibleView({
  allItems,
  allWorkspaceTags,
  selectedKind,
  selectedItemId,
  newBibleSignal = null,
  onSelectEntry,
  onUpsertItem,
  onArchiveItem,
  onDeleteForeverItem,
  onDuplicateItem,
  onOpenLinkedItem,
  onNotify,
}: BibleViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<BibleKindFilter>('all');
  const [itemMenuOpen, setItemMenuOpen] = useState(false);
  const [confirmDeleteForever, setConfirmDeleteForever] = useState(false);
  const [copiedIdentity, setCopiedIdentity] = useState(false);

  const [tagInput, setTagInput] = useState('');
  const [linkQuery, setLinkQuery] = useState('');

  // Character relationship draft
  const [relCharId, setRelCharId] = useState('');
  const [relNote, setRelNote] = useState('');

  // Wardrobe draft
  const [newWardrobeName, setNewWardrobeName] = useState('');

  // Location time-of-day variant draft
  const [newVariantTime, setNewVariantTime] = useState('');

  // Look Bible drafts
  const [newHexColor, setNewHexColor] = useState('#3b4252');
  const [newAvoidText, setNewAvoidText] = useState('');

  const itemMenuRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const lastSignalRef = useRef<number>(newBibleSignal?.seq ?? 0);

  const activeItems = useMemo(
    () => allItems.filter((i) => !isItemArchived(i)),
    [allItems]
  );

  const bibleItems = useMemo(
    () =>
      activeItems
        .filter((i) => isBibleItem(i))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [activeItems]
  );

  const activeCharacters = useMemo(
    () =>
      bibleItems
        .filter(isCharacterItem)
        .sort((a, b) => a.title.localeCompare(b.title)),
    [bibleItems]
  );

  const activeMoodboards = useMemo(
    () =>
      activeItems
        .filter((i) => i.type === 'moodboard')
        .sort((a, b) => a.title.localeCompare(b.title)),
    [activeItems]
  );

  const activeProductions = useMemo(
    () =>
      activeItems
        .filter(isProductionItem)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [activeItems]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bibleItems.filter((item) => {
      if (kindFilter !== 'all' && item.type !== kindFilter) return false;
      if (!q) return true;
      if (item.title.toLowerCase().includes(q)) return true;
      if (item.tags.some((t) => t.toLowerCase().includes(q))) return true;
      if (isCharacterItem(item)) {
        const d = normalizeCharacterData(item.data);
        return (
          d.role.toLowerCase().includes(q) ||
          d.description.toLowerCase().includes(q) ||
          d.identityBlock.toLowerCase().includes(q)
        );
      }
      if (isLocationItem(item)) {
        const d = normalizeLocationData(item.data);
        return (
          d.description.toLowerCase().includes(q) ||
          d.identityBlock.toLowerCase().includes(q) ||
          d.variants.some((v) => v.timeOfDay.toLowerCase().includes(q))
        );
      }
      if (isLookItem(item)) {
        const d = normalizeLookData(item.data);
        return (
          d.styleBlock.toLowerCase().includes(q) ||
          d.defaultAspectRatio.toLowerCase().includes(q)
        );
      }
      return false;
    });
  }, [bibleItems, kindFilter, searchQuery]);

  const selectedItem = useMemo(() => {
    if (selectedItemId) {
      const found = bibleItems.find((i) => {
        if (i.id !== selectedItemId) return false;
        if (selectedKind && i.type !== selectedKind) return false;
        return true;
      });
      if (found) return found;
    }
    if (typeof window !== 'undefined' && window.innerWidth >= 700) {
      return filteredItems[0] ?? null;
    }
    return null;
  }, [bibleItems, filteredItems, selectedItemId, selectedKind]);

  const createEntry = useCallback(
    (kind: 'character' | 'location' | 'look') => {
      const created =
        kind === 'character'
          ? createBlankCharacterItem('Untitled character')
          : kind === 'location'
          ? createBlankLocationItem('Untitled location')
          : createBlankLookItem('Untitled look');
      onUpsertItem(created);
      onSelectEntry(kind, created.id);
      window.setTimeout(() => {
        titleInputRef.current?.focus();
        titleInputRef.current?.select();
      }, 40);
    },
    [onSelectEntry, onUpsertItem]
  );

  useEffect(() => {
    if (newBibleSignal && newBibleSignal.seq !== lastSignalRef.current) {
      lastSignalRef.current = newBibleSignal.seq;
      createEntry(newBibleSignal.kind);
    }
  }, [createEntry, newBibleSignal]);

  useEffect(() => {
    setItemMenuOpen(false);
    setConfirmDeleteForever(false);
    setCopiedIdentity(false);
    setRelCharId('');
    setRelNote('');
    setNewWardrobeName('');
    setNewVariantTime('');
    setNewAvoidText('');
    setTagInput('');
    setLinkQuery('');
  }, [selectedItem?.id]);

  useEffect(() => {
    if (!itemMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (
        itemMenuRef.current &&
        !itemMenuRef.current.contains(e.target as Node)
      ) {
        setItemMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [itemMenuOpen]);

  const resizeAndSaveBibleImages = async (
    files: File[]
  ): Promise<BibleReferenceImage[]> => {
    const added: BibleReferenceImage[] = [];
    for (const file of files) {
      try {
        const saved = await saveImage({
          file,
          ownerItemId: selectedItem?.id ?? 'bible',
          name: file.name,
        });
        added.push(createBibleReferenceImage(saved.ref, 'front'));
      } catch (err) {
        onNotify?.(
          'Image skipped',
          err instanceof Error ? err.message : 'Could not compress reference image.'
        );
      }
    }
    return added;
  };

  const handleCopyIdentity = async (text: string, label: string) => {
    if (!text.trim()) return;
    await copyTextToClipboard(text.trim());
    setCopiedIdentity(true);
    window.setTimeout(() => setCopiedIdentity(false), 1800);
    onNotify?.('Copied identity block', `Copied "${label}" identity block.`);
  };

  const handleAddTag = (raw: string) => {
    if (!selectedItem) return;
    const norm = normalizeTagName(raw);
    if (!norm) return;
    if (selectedItem.tags.includes(norm) || selectedItem.tags.length >= 8) {
      setTagInput('');
      return;
    }
    onUpsertItem({
      ...selectedItem,
      tags: [...selectedItem.tags, norm],
      updatedAt: Date.now(),
    });
    setTagInput('');
  };

  const handleRemoveTag = (tg: string) => {
    if (!selectedItem) return;
    onUpsertItem({
      ...selectedItem,
      tags: selectedItem.tags.filter((t) => t !== tg),
      updatedAt: Date.now(),
    });
  };

  const outgoingLinks = useMemo(
    () => (selectedItem ? getOutgoingLinks(selectedItem, allItems) : []),
    [allItems, selectedItem]
  );

  const incomingBacklinks = useMemo(
    () =>
      selectedItem ? getIncomingBacklinks(selectedItem.id, allItems) : [],
    [allItems, selectedItem]
  );

  const linkMatches = useMemo(() => {
    if (!selectedItem || !linkQuery.trim()) return [];
    const q = linkQuery.trim().toLowerCase();
    return activeItems
      .filter(
        (cand) =>
          cand.id !== selectedItem.id &&
          cand.type !== 'template' &&
          !selectedItem.links.includes(cand.id) &&
          (cand.title.toLowerCase().includes(q) ||
            cand.type.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [activeItems, linkQuery, selectedItem]);

  const tagSuggestions = useMemo(() => {
    if (!selectedItem) return [];
    const q = normalizeTagName(tagInput);
    if (!q) return [];
    return allWorkspaceTags
      .filter((t) => !selectedItem.tags.includes(t) && t.includes(q))
      .slice(0, 6);
  }, [allWorkspaceTags, selectedItem, tagInput]);

  const showMobileDetail = Boolean(selectedItemId && selectedItem);

  const getRowSummary = (item: WorkspaceItem): string => {
    if (isCharacterItem(item)) {
      const d = normalizeCharacterData(item.data);
      const count = getCharacterImageCount(d);
      const imgLabel = `${count} ${count === 1 ? 'image' : 'images'}`;
      return [
        'Character',
        d.role.trim() || null,
        count > 0 ? imgLabel : null,
      ]
        .filter(Boolean)
        .join(' · ');
    }
    if (isLocationItem(item)) {
      const d = normalizeLocationData(item.data);
      const count = getLocationImageCount(d);
      const parts = ['Location'];
      if (d.variants.length > 0) {
        parts.push(
          `${d.variants.length} ${
            d.variants.length === 1 ? 'variant' : 'variants'
          }`
        );
      }
      if (count > 0) {
        parts.push(`${count} ${count === 1 ? 'image' : 'images'}`);
      }
      return parts.join(' · ');
    }
    if (isLookItem(item)) {
      const d = normalizeLookData(item.data);
      return ['Look', d.defaultAspectRatio || '16:9'].join(' · ');
    }
    return '';
  };

  return (
    <div className="w-full min-h-[calc(100dvh-56px)] flex flex-col min-[700px]:flex-row min-w-0">
      {/* Left Pane: Bible Entry List */}
      <aside
        aria-label="Bible entries list"
        className={`${
          showMobileDetail ? 'hidden min-[700px]:flex' : 'flex'
        } flex-col w-full min-[700px]:w-[256px] lg:w-[320px] shrink-0 border-b min-[700px]:border-b-0 min-[700px]:border-r border-[var(--border-hairline)] bg-[var(--bg-page)] min-w-0`}
      >
        <div className="p-3 border-b border-[var(--border-hairline)] space-y-2.5">
          {/* Creation Buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-tap-target
              onClick={() => createEntry('character')}
              className="px-2.5 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Character</span>
            </button>
            <button
              type="button"
              onClick={() => createEntry('location')}
              className="px-2.5 py-1.5 rounded-[6px] text-[12px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-primary)] bg-[var(--bg-card)] inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Location</span>
            </button>
            <button
              type="button"
              onClick={() => createEntry('look')}
              className="px-2.5 py-1.5 rounded-[6px] text-[12px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-primary)] bg-[var(--bg-card)] inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Look</span>
            </button>
          </div>

          {/* Search */}
          <div className="relative flex items-center">
            <Search
              className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 pointer-events-none"
              strokeWidth={1.5}
            />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchQuery('');
                  searchInputRef.current?.blur();
                }
              }}
              placeholder="Search characters, locations, looks"
              aria-label="Search Bible"
              className="w-full rounded-[6px] pl-8 pr-7 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            )}
          </div>

          {/* Plain text kind filter */}
          <div
            role="tablist"
            aria-label="Filter Bible entries"
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'character', label: 'Characters' },
                { id: 'location', label: 'Locations' },
                { id: 'look', label: 'Looks' },
              ] as const
            ).map((opt) => {
              const active = kindFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setKindFilter(opt.id)}
                  className={`py-0.5 cursor-pointer transition-colors ${
                    active
                      ? 'text-[var(--text-primary)] font-medium underline underline-offset-4'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto kanban-scroll">
          {filteredItems.length === 0 ? (
            <div className="p-6 text-center space-y-2">
              <p className="text-[13px] text-[var(--text-secondary)]">
                {bibleItems.length === 0
                  ? 'Keep characters, locations, and visual looks consistent across shots.'
                  : 'No Bible entries match your filter.'}
              </p>
            </div>
          ) : (
            filteredItems.map((item) => {
              const isSelected = selectedItem?.id === item.id;
              const entryKind = item.type as 'character' | 'location' | 'look';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectEntry(entryKind, item.id)}
                  className={`w-full text-left px-3 py-2.5 border-b border-[var(--border-hairline)] transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--bg-subtle)]'
                      : 'hover:bg-[var(--bg-subtle)]/40'
                  }`}
                >
                  <div className="text-[14px] font-medium text-[var(--text-primary)] truncate">
                    {item.title}
                  </div>
                  <div className="text-[12px] text-[var(--text-secondary)] truncate mt-0.5 tabular-nums">
                    {getRowSummary(item)}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Pane: Selected Entry Editor */}
      <section
        aria-label="Bible entry editor"
        className={`${
          showMobileDetail ? 'flex' : 'hidden min-[700px]:flex'
        } flex-1 min-w-0 flex-col bg-[var(--bg-page)]`}
      >
        {!selectedItem ? (
          <div className="flex-1 flex items-center justify-center p-8 text-center">
            <div className="max-w-sm space-y-3">
              <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
                Bible
              </h2>
              <p className="text-[13px] text-[var(--text-secondary)]">
                Store character identity blocks, wardrobe sets, location variants, and production look rules so generated shots stay consistent.
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => createEntry('character')}
                  className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] cursor-pointer"
                >
                  New character
                </button>
                <button
                  type="button"
                  onClick={() => createEntry('location')}
                  className="px-3 py-1.5 rounded-[6px] text-[13px] border border-[var(--border-hairline)] text-[var(--text-primary)] bg-[var(--bg-card)] cursor-pointer"
                >
                  New location
                </button>
                <button
                  type="button"
                  onClick={() => createEntry('look')}
                  className="px-3 py-1.5 rounded-[6px] text-[13px] border border-[var(--border-hairline)] text-[var(--text-primary)] bg-[var(--bg-card)] cursor-pointer"
                >
                  New look
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="max-w-4xl w-full mx-auto px-4 sm:px-8 py-6 space-y-7 min-w-0">
            {/* Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectEntry(null, null)}
                  className="min-[700px]:hidden inline-flex items-center gap-1 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                  <span>Bible</span>
                </button>
                <span className="text-[12px] text-[var(--text-muted)] capitalize">
                  {selectedItem.type} · Updated{' '}
                  {formatRelativeTime(selectedItem.updatedAt)}
                </span>
              </div>

              <div className="relative" ref={itemMenuRef}>
                <button
                  type="button"
                  onClick={() => {
                    setItemMenuOpen((prev) => !prev);
                    setConfirmDeleteForever(false);
                  }}
                  aria-label="Entry options"
                  className="p-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
                </button>
                {itemMenuOpen && (
                  <div className="absolute right-0 top-9 z-40 w-48 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]">
                    <button
                      type="button"
                      onClick={() => {
                        const dup = onDuplicateItem(selectedItem);
                        setItemMenuOpen(false);
                        onSelectEntry(
                          dup.type as 'character' | 'location' | 'look',
                          dup.id
                        );
                      }}
                      className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setItemMenuOpen(false);
                        onArchiveItem(selectedItem.id);
                        onSelectEntry(null, null);
                      }}
                      className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Archive
                    </button>
                    <div className="my-1 border-t border-[var(--border-hairline)]" />
                    {confirmDeleteForever ? (
                      <button
                        type="button"
                        onClick={() => {
                          setItemMenuOpen(false);
                          onDeleteForeverItem(selectedItem.id);
                          onSelectEntry(null, null);
                        }}
                        className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] font-medium bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        Confirm delete forever
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteForever(true)}
                        className="w-full text-left px-3.5 py-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        Delete forever...
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* CHARACTER DETAIL */}
            {isCharacterItem(selectedItem) && (() => {
              const cData = normalizeCharacterData(selectedItem.data);
              const updateCharacter = (
                topPatch: Partial<
                  Pick<WorkspaceItem, 'title' | 'tags' | 'links'>
                >,
                dataPatch: Partial<CharacterItemData>,
                skipUndo = false
              ) => {
                const nextData: CharacterItemData = {
                  ...cData,
                  ...dataPatch,
                };
                onUpsertItem(
                  {
                    ...selectedItem,
                    ...topPatch,
                    data: nextData,
                    updatedAt: Date.now(),
                  },
                  { skipUndo }
                );
              };

              const appearsInShots = getCharacterAppearsInShots(
                selectedItem.id,
                allItems
              );
              const availableRelChars = activeCharacters.filter(
                (c) =>
                  c.id !== selectedItem.id &&
                  !cData.relationships.some((r) => r.characterId === c.id)
              );

              return (
                <div className="space-y-6">
                  {/* Name & Role */}
                  <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3">
                    <div className="min-w-0">
                      <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                        Name
                      </label>
                      <input
                        ref={titleInputRef}
                        type="text"
                        value={selectedItem.title}
                        onChange={(e) =>
                          updateCharacter({ title: e.target.value }, {}, true)
                        }
                        placeholder="Character name"
                        className="w-full rounded-[6px] px-3 py-2 text-[16px] font-medium bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                        Role
                      </label>
                      <input
                        type="text"
                        value={cData.role}
                        onChange={(e) =>
                          updateCharacter({}, { role: e.target.value }, true)
                        }
                        placeholder="Lead, antagonist, mentor"
                        className="w-full rounded-[6px] px-3 py-2 text-[14px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Short description */}
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                      Short description
                    </label>
                    <input
                      type="text"
                      value={cData.description}
                      onChange={(e) =>
                        updateCharacter(
                          {},
                          { description: e.target.value },
                          true
                        )
                      }
                      placeholder="One-line overview of who they are"
                      className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>

                  {/* Identity block */}
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="char-identity-block"
                        className="text-[12px] font-medium text-[var(--text-primary)]"
                      >
                        Identity block (fixed description pasted into every prompt)
                      </label>
                      <button
                        type="button"
                        disabled={!cData.identityBlock.trim()}
                        onClick={() =>
                          void handleCopyIdentity(
                            cData.identityBlock,
                            selectedItem.title
                          )
                        }
                        className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                      >
                        {copiedIdentity ? (
                          <Check className="w-3.5 h-3.5" strokeWidth={1.5} />
                        ) : (
                          <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                        )}
                        <span>
                          {copiedIdentity ? 'Copied' : 'Copy identity block'}
                        </span>
                      </button>
                    </div>
                    <textarea
                      id="char-identity-block"
                      rows={4}
                      value={cData.identityBlock}
                      onChange={(e) =>
                        updateCharacter(
                          {},
                          { identityBlock: e.target.value },
                          true
                        )
                      }
                      placeholder="Exact age, build, skin tone, hair length and color, facial features, scars, posture, distinguishing marks..."
                      className="w-full rounded-[6px] px-3 py-2 text-[13px] leading-[1.55] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>

                  {/* Goal / Flaw / Arc */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="min-w-0">
                      <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                        Goal
                      </label>
                      <textarea
                        rows={2}
                        value={cData.goal}
                        onChange={(e) =>
                          updateCharacter({}, { goal: e.target.value }, true)
                        }
                        placeholder="What they want"
                        className="w-full rounded-[6px] px-2.5 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                        Flaw
                      </label>
                      <textarea
                        rows={2}
                        value={cData.flaw}
                        onChange={(e) =>
                          updateCharacter({}, { flaw: e.target.value }, true)
                        }
                        placeholder="What holds them back"
                        className="w-full rounded-[6px] px-2.5 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                        Arc
                      </label>
                      <textarea
                        rows={2}
                        value={cData.arc}
                        onChange={(e) =>
                          updateCharacter({}, { arc: e.target.value }, true)
                        }
                        placeholder="How they change"
                        className="w-full rounded-[6px] px-2.5 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Voice notes */}
                  <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
                    <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                      Voice notes
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      <div>
                        <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                          Tone
                        </label>
                        <input
                          type="text"
                          value={cData.voiceNotes.tone}
                          onChange={(e) =>
                            updateCharacter(
                              {},
                              {
                                voiceNotes: {
                                  ...cData.voiceNotes,
                                  tone: e.target.value,
                                },
                              },
                              true
                            )
                          }
                          placeholder="Warm, gravelly, dry"
                          className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                          Pace
                        </label>
                        <input
                          type="text"
                          value={cData.voiceNotes.pace}
                          onChange={(e) =>
                            updateCharacter(
                              {},
                              {
                                voiceNotes: {
                                  ...cData.voiceNotes,
                                  pace: e.target.value,
                                },
                              },
                              true
                            )
                          }
                          placeholder="Measured, clipped"
                          className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                          Accent
                        </label>
                        <input
                          type="text"
                          value={cData.voiceNotes.accent}
                          onChange={(e) =>
                            updateCharacter(
                              {},
                              {
                                voiceNotes: {
                                  ...cData.voiceNotes,
                                  accent: e.target.value,
                                },
                              },
                              true
                            )
                          }
                          placeholder="Neutral, Scottish"
                          className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                          Voice model or ID
                        </label>
                        <input
                          type="text"
                          value={cData.voiceNotes.voiceModel}
                          onChange={(e) =>
                            updateCharacter(
                              {},
                              {
                                voiceNotes: {
                                  ...cData.voiceNotes,
                                  voiceModel: e.target.value,
                                },
                              },
                              true
                            )
                          }
                          placeholder="Voice name or ID"
                          className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Reference images */}
                  <div className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
                    <div className="flex items-center justify-between">
                      <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                        Reference images ({cData.images.length})
                      </h3>
                    </div>
                    <BibleImageGrid
                      images={cData.images}
                      onUploadFiles={async (files) => {
                        const added = await resizeAndSaveBibleImages(files);
                        updateCharacter({}, {
                          images: [...cData.images, ...added],
                        });
                      }}
                      onUpdateImage={(imageId, patch) => {
                        updateCharacter({}, {
                          images: cData.images.map((im) =>
                            im.id === imageId ? { ...im, ...patch } : im
                          ),
                        });
                      }}
                      onRemoveImage={(imageId) => {
                        updateCharacter({}, {
                          images: cData.images.filter((im) => im.id !== imageId),
                        });
                      }}
                    />
                  </div>

                  {/* Wardrobe sets */}
                  <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                        Wardrobe sets ({cData.wardrobeSets.length})
                      </h3>
                    </div>

                    {cData.wardrobeSets.length > 0 && (
                      <div className="space-y-4">
                        {cData.wardrobeSets.map((ws) => {
                          const updateWardrobe = (
                            patch: Partial<CharacterWardrobeSet>,
                            skipUndo = false
                          ) => {
                            updateCharacter(
                              {},
                              {
                                wardrobeSets: cData.wardrobeSets.map((item) =>
                                  item.id === ws.id
                                    ? { ...item, ...patch }
                                    : item
                                ),
                              },
                              skipUndo
                            );
                          };
                          return (
                            <div
                              key={ws.id}
                              className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 space-y-3"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <input
                                  type="text"
                                  value={ws.name}
                                  onChange={(e) =>
                                    updateWardrobe({ name: e.target.value }, true)
                                  }
                                  placeholder="Wardrobe name"
                                  aria-label="Wardrobe set name"
                                  className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1 text-[13px] font-medium bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateCharacter({}, {
                                      wardrobeSets: cData.wardrobeSets.filter(
                                        (item) => item.id !== ws.id
                                      ),
                                    })
                                  }
                                  className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                                >
                                  Remove
                                </button>
                              </div>
                              <textarea
                                rows={2}
                                value={ws.description}
                                onChange={(e) =>
                                  updateWardrobe(
                                    { description: e.target.value },
                                    true
                                  )
                                }
                                placeholder="Garment colors, fabrics, fit, accessories..."
                                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              />
                              <BibleImageGrid
                                images={ws.images}
                                uploadHint="Add wardrobe reference images (1600px)"
                                onUploadFiles={async (files) => {
                                  const added =
                                    await resizeAndSaveBibleImages(files);
                                  updateWardrobe({
                                    images: [...ws.images, ...added],
                                  });
                                }}
                                onUpdateImage={(imageId, patch) => {
                                  updateWardrobe({
                                    images: ws.images.map((im) =>
                                      im.id === imageId
                                        ? { ...im, ...patch }
                                        : im
                                    ),
                                  });
                                }}
                                onRemoveImage={(imageId) => {
                                  updateWardrobe({
                                    images: ws.images.filter(
                                      (im) => im.id !== imageId
                                    ),
                                  });
                                }}
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const name =
                          newWardrobeName.trim() ||
                          `Wardrobe ${cData.wardrobeSets.length + 1}`;
                        const nextSet: CharacterWardrobeSet = {
                          id: `ward-${Date.now().toString(36)}`,
                          name,
                          description: '',
                          images: [],
                        };
                        updateCharacter({}, {
                          wardrobeSets: [...cData.wardrobeSets, nextSet],
                        });
                        setNewWardrobeName('');
                      }}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input
                        type="text"
                        value={newWardrobeName}
                        onChange={(e) => setNewWardrobeName(e.target.value)}
                        placeholder="New wardrobe set name (e.g. Raincoat, Lab suit)"
                        className="flex-1 min-w-[180px] rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] bg-[var(--bg-card)] cursor-pointer shrink-0"
                      >
                        Add wardrobe set
                      </button>
                    </form>
                  </div>

                  {/* Relationships */}
                  <div className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
                    <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                      Relationships ({cData.relationships.length})
                    </h3>
                    {cData.relationships.length > 0 && (
                      <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                        {cData.relationships.map((rel) => {
                          const targetChar = activeCharacters.find(
                            (c) => c.id === rel.characterId
                          );
                          return (
                            <div
                              key={rel.id}
                              className="py-2 flex flex-wrap items-center justify-between gap-2 text-[13px]"
                            >
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                {targetChar ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onSelectEntry('character', targetChar.id)
                                    }
                                    className="font-medium text-[var(--text-primary)] hover:underline cursor-pointer"
                                  >
                                    {targetChar.title}
                                  </button>
                                ) : (
                                  <span className="text-[var(--text-muted)]">
                                    Removed character
                                  </span>
                                )}
                                {rel.note && (
                                  <span className="text-[12px] text-[var(--text-secondary)]">
                                    — {rel.note}
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  updateCharacter(
                                    {
                                      links: selectedItem.links.filter(
                                        (l) => l !== rel.characterId
                                      ),
                                    },
                                    {
                                      relationships: cData.relationships.filter(
                                        (r) => r.id !== rel.id
                                      ),
                                    }
                                  )
                                }
                                aria-label="Remove relationship"
                                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {availableRelChars.length > 0 && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!relCharId) return;
                          const nextRel: CharacterRelationship = {
                            id: `rel-${Date.now().toString(36)}`,
                            characterId: relCharId,
                            note: relNote.trim(),
                          };
                          const nextLinks = selectedItem.links.includes(
                            relCharId
                          )
                            ? selectedItem.links
                            : [...selectedItem.links, relCharId];
                          updateCharacter(
                            { links: nextLinks },
                            {
                              relationships: [...cData.relationships, nextRel],
                            }
                          );
                          setRelCharId('');
                          setRelNote('');
                        }}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <select
                          value={relCharId}
                          onChange={(e) => setRelCharId(e.target.value)}
                          aria-label="Select character for relationship"
                          className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        >
                          <option value="">Link character...</option>
                          {availableRelChars.map((ch) => (
                            <option key={ch.id} value={ch.id}>
                              {ch.title}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={relNote}
                          onChange={(e) => setRelNote(e.target.value)}
                          placeholder="Relationship note (e.g. Sister, Rival)"
                          className="flex-1 min-w-[160px] rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        />
                        <button
                          type="submit"
                          disabled={!relCharId}
                          className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                        >
                          Add
                        </button>
                      </form>
                    )}
                  </div>

                  {/* Appears in */}
                  <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
                    <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                      Appears in ({appearsInShots.length})
                    </h3>
                    {appearsInShots.length === 0 ? (
                      <p className="text-[12px] text-[var(--text-muted)]">
                        No shots reference this character yet.
                      </p>
                    ) : (
                      <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                        {appearsInShots.map((shot) => {
                          const sd = normalizeShotData(shot.data);
                          return (
                            <button
                              key={shot.id}
                              type="button"
                              onClick={() => onOpenLinkedItem(shot)}
                              className="w-full py-2 text-left flex items-center justify-between gap-2 hover:bg-[var(--bg-subtle)]/40 px-1 cursor-pointer"
                            >
                              <span className="text-[13px] text-[var(--text-primary)] truncate">
                                <span className="tabular-nums font-medium mr-2">
                                  {sd.number}
                                </span>
                                {sd.purpose || shot.title}
                              </span>
                              <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                                Shot
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* LOCATION DETAIL */}
            {isLocationItem(selectedItem) && (() => {
              const lData = normalizeLocationData(selectedItem.data);
              const updateLocation = (
                topPatch: Partial<
                  Pick<WorkspaceItem, 'title' | 'tags' | 'links'>
                >,
                dataPatch: Partial<LocationItemData>,
                skipUndo = false
              ) => {
                const nextData: LocationItemData = {
                  ...lData,
                  ...dataPatch,
                };
                onUpsertItem(
                  {
                    ...selectedItem,
                    ...topPatch,
                    data: nextData,
                    updatedAt: Date.now(),
                  },
                  { skipUndo }
                );
              };

              const appearsIn = getLocationAppearsInScenesAndShots(
                selectedItem.id,
                allItems
              );

              return (
                <div className="space-y-6">
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                      Location name
                    </label>
                    <input
                      ref={titleInputRef}
                      type="text"
                      value={selectedItem.title}
                      onChange={(e) =>
                        updateLocation({ title: e.target.value }, {}, true)
                      }
                      placeholder="Location name"
                      className="w-full rounded-[6px] px-3 py-2 text-[16px] font-medium bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                      Description
                    </label>
                    <textarea
                      rows={2}
                      value={lData.description}
                      onChange={(e) =>
                        updateLocation({}, { description: e.target.value }, true)
                      }
                      placeholder="Architectural style, atmosphere, layout, spatial notes"
                      className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>

                  {/* Identity block */}
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="loc-identity-block"
                        className="text-[12px] font-medium text-[var(--text-primary)]"
                      >
                        Identity block (fixed description pasted into prompts)
                      </label>
                      <button
                        type="button"
                        disabled={!lData.identityBlock.trim()}
                        onClick={() =>
                          void handleCopyIdentity(
                            lData.identityBlock,
                            selectedItem.title
                          )
                        }
                        className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                      >
                        {copiedIdentity ? (
                          <Check className="w-3.5 h-3.5" strokeWidth={1.5} />
                        ) : (
                          <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                        )}
                        <span>
                          {copiedIdentity ? 'Copied' : 'Copy identity block'}
                        </span>
                      </button>
                    </div>
                    <textarea
                      id="loc-identity-block"
                      rows={3}
                      value={lData.identityBlock}
                      onChange={(e) =>
                        updateLocation(
                          {},
                          { identityBlock: e.target.value },
                          true
                        )
                      }
                      placeholder="Exact materials, landmarks, wall textures, fixtures, props that must remain consistent..."
                      className="w-full rounded-[6px] px-3 py-2 text-[13px] leading-[1.55] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                      Lighting notes
                    </label>
                    <textarea
                      rows={2}
                      value={lData.lightingNotes}
                      onChange={(e) =>
                        updateLocation(
                          {},
                          { lightingNotes: e.target.value },
                          true
                        )
                      }
                      placeholder="Practical lamps, window orientation, bounce, color temperature..."
                      className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>

                  {/* Base reference images */}
                  <div className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
                    <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                      Reference images ({lData.images.length})
                    </h3>
                    <BibleImageGrid
                      images={lData.images}
                      onUploadFiles={async (files) => {
                        const added = await resizeAndSaveBibleImages(files);
                        updateLocation({}, {
                          images: [...lData.images, ...added],
                        });
                      }}
                      onUpdateImage={(imageId, patch) => {
                        updateLocation({}, {
                          images: lData.images.map((im) =>
                            im.id === imageId ? { ...im, ...patch } : im
                          ),
                        });
                      }}
                      onRemoveImage={(imageId) => {
                        updateLocation({}, {
                          images: lData.images.filter((im) => im.id !== imageId),
                        });
                      }}
                    />
                  </div>

                  {/* Time-of-day variants */}
                  <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
                    <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                      Time-of-day variants ({lData.variants.length})
                    </h3>

                    {lData.variants.length > 0 && (
                      <div className="space-y-4">
                        {lData.variants.map((variant) => {
                          const updateVariant = (
                            patch: Partial<LocationTimeVariant>,
                            skipUndo = false
                          ) => {
                            updateLocation(
                              {},
                              {
                                variants: lData.variants.map((v) =>
                                  v.id === variant.id ? { ...v, ...patch } : v
                                ),
                              },
                              skipUndo
                            );
                          };
                          return (
                            <div
                              key={variant.id}
                              className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 space-y-3"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <input
                                  type="text"
                                  value={variant.timeOfDay}
                                  onChange={(e) =>
                                    updateVariant(
                                      { timeOfDay: e.target.value },
                                      true
                                    )
                                  }
                                  placeholder="Day, Night, Dusk, Rain"
                                  aria-label="Variant time of day"
                                  className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1 text-[13px] font-medium bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateLocation({}, {
                                      variants: lData.variants.filter(
                                        (v) => v.id !== variant.id
                                      ),
                                    })
                                  }
                                  className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                                >
                                  Remove
                                </button>
                              </div>
                              <textarea
                                rows={2}
                                value={variant.description}
                                onChange={(e) =>
                                  updateVariant(
                                    { description: e.target.value },
                                    true
                                  )
                                }
                                placeholder="How light, atmosphere, and surfaces change in this time of day..."
                                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              />
                              <BibleImageGrid
                                images={variant.images}
                                uploadHint={`Add ${variant.timeOfDay || 'variant'} reference images (1600px)`}
                                onUploadFiles={async (files) => {
                                  const added =
                                    await resizeAndSaveBibleImages(files);
                                  updateVariant({
                                    images: [...variant.images, ...added],
                                  });
                                }}
                                onUpdateImage={(imageId, patch) => {
                                  updateVariant({
                                    images: variant.images.map((im) =>
                                      im.id === imageId
                                        ? { ...im, ...patch }
                                        : im
                                    ),
                                  });
                                }}
                                onRemoveImage={(imageId) => {
                                  updateVariant({
                                    images: variant.images.filter(
                                      (im) => im.id !== imageId
                                    ),
                                  });
                                }}
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const nextVariant: LocationTimeVariant = {
                          id: `locv-${Date.now().toString(36)}`,
                          timeOfDay: newVariantTime.trim() || 'Night',
                          description: '',
                          images: [],
                        };
                        updateLocation({}, {
                          variants: [...lData.variants, nextVariant],
                        });
                        setNewVariantTime('');
                      }}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input
                        type="text"
                        value={newVariantTime}
                        onChange={(e) => setNewVariantTime(e.target.value)}
                        placeholder="Time of day (e.g. Dusk, Night, Overcast)"
                        className="flex-1 min-w-[180px] rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] bg-[var(--bg-card)] cursor-pointer shrink-0"
                      >
                        Add variant
                      </button>
                    </form>
                  </div>

                  {/* Appears in Scenes and Shots */}
                  <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
                    <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                      Appears in ({appearsIn.scenes.length + appearsIn.shots.length})
                    </h3>
                    {appearsIn.scenes.length === 0 &&
                    appearsIn.shots.length === 0 ? (
                      <p className="text-[12px] text-[var(--text-muted)]">
                        No scenes or shots use this location yet.
                      </p>
                    ) : (
                      <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                        {appearsIn.scenes.map((sc) => {
                          const scd = normalizeSceneData(sc.data);
                          return (
                            <button
                              key={sc.id}
                              type="button"
                              onClick={() => onOpenLinkedItem(sc)}
                              className="w-full py-2 text-left flex items-center justify-between gap-2 hover:bg-[var(--bg-subtle)]/40 px-1 cursor-pointer"
                            >
                              <span className="text-[13px] text-[var(--text-primary)] truncate">
                                <span className="tabular-nums font-medium mr-2">
                                  S{pad2(scd.number)}
                                </span>
                                {sc.title}
                              </span>
                              <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                                Scene
                              </span>
                            </button>
                          );
                        })}
                        {appearsIn.shots.map((sh) => {
                          const sd = normalizeShotData(sh.data);
                          return (
                            <button
                              key={sh.id}
                              type="button"
                              onClick={() => onOpenLinkedItem(sh)}
                              className="w-full py-2 text-left flex items-center justify-between gap-2 hover:bg-[var(--bg-subtle)]/40 px-1 cursor-pointer"
                            >
                              <span className="text-[13px] text-[var(--text-primary)] truncate">
                                <span className="tabular-nums font-medium mr-2">
                                  {sd.number}
                                </span>
                                {sd.purpose || sh.title}
                              </span>
                              <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                                Shot
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* LOOK BIBLE DETAIL */}
            {isLookItem(selectedItem) && (() => {
              const lkData = normalizeLookData(selectedItem.data);
              const updateLook = (
                topPatch: Partial<
                  Pick<WorkspaceItem, 'title' | 'tags' | 'links'>
                >,
                dataPatch: Partial<LookItemData>,
                skipUndo = false
              ) => {
                const nextData: LookItemData = {
                  ...lkData,
                  ...dataPatch,
                };
                onUpsertItem(
                  {
                    ...selectedItem,
                    ...topPatch,
                    data: nextData,
                    updatedAt: Date.now(),
                  },
                  { skipUndo }
                );
              };

              const linkedMoodboard = lkData.moodboardId
                ? activeMoodboards.find((m) => m.id === lkData.moodboardId) ??
                  null
                : null;
              const usingProductions = activeProductions.filter(
                (p) => normalizeProductionData(p.data).lookId === selectedItem.id
              );

              return (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3">
                    <div className="min-w-0">
                      <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                        Look name
                      </label>
                      <input
                        ref={titleInputRef}
                        type="text"
                        value={selectedItem.title}
                        onChange={(e) =>
                          updateLook({ title: e.target.value }, {}, true)
                        }
                        placeholder="Look title"
                        className="w-full rounded-[6px] px-3 py-2 text-[16px] font-medium bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                    </div>
                    <div className="min-w-0">
                      <label
                        htmlFor="look-aspect-input"
                        className="block text-[11px] text-[var(--text-muted)] mb-1"
                      >
                        Default aspect ratio
                      </label>
                      <input
                        id="look-aspect-input"
                        type="text"
                        list="look-aspect-suggestions"
                        value={lkData.defaultAspectRatio}
                        onChange={(e) =>
                          updateLook(
                            {},
                            { defaultAspectRatio: e.target.value },
                            true
                          )
                        }
                        placeholder="16:9"
                        className="w-full rounded-[6px] px-3 py-2 text-[14px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                      <datalist id="look-aspect-suggestions">
                        {LOOK_ASPECT_RATIOS.map((ar) => (
                          <option key={ar} value={ar} />
                        ))}
                      </datalist>
                    </div>
                  </div>

                  {/* Style block */}
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                      Style block (grade, film grain, lens feel, mood)
                    </label>
                    <textarea
                      rows={4}
                      value={lkData.styleBlock}
                      onChange={(e) =>
                        updateLook({}, { styleBlock: e.target.value }, true)
                      }
                      placeholder="35mm Kodak Vision3 feel, soft halation, subtle grain, desaturated cool shadows with warm practical highlights..."
                      className="w-full rounded-[6px] px-3 py-2 text-[13px] leading-[1.55] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>

                  {/* Palette */}
                  <div className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
                    <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                      Palette ({lkData.palette.length})
                    </h3>
                    {lkData.palette.length > 0 && (
                      <div className="flex flex-wrap gap-2.5">
                        {lkData.palette.map((hex) => (
                          <div
                            key={hex}
                            className="inline-flex items-center gap-2 px-2 py-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[12px]"
                          >
                            <span
                              className="w-4 h-4 rounded-[3px] border border-[var(--border-hairline)] shrink-0"
                              style={{ backgroundColor: hex }}
                              aria-hidden="true"
                            />
                            <span className="font-mono text-[var(--text-primary)]">
                              {hex}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateLook({}, {
                                  palette: lkData.palette.filter(
                                    (c) => c !== hex
                                  ),
                                })
                              }
                              aria-label={`Remove color ${hex}`}
                              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <X className="w-3 h-3" strokeWidth={1.5} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const norm = normalizeHexColor(newHexColor);
                        if (!norm) return;
                        if (lkData.palette.includes(norm)) return;
                        updateLook({}, {
                          palette: [...lkData.palette, norm],
                        });
                      }}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input
                        type="color"
                        value={normalizeHexColor(newHexColor) ?? '#3b4252'}
                        onChange={(e) => setNewHexColor(e.target.value)}
                        aria-label="Pick palette color"
                        className="w-9 h-8 p-0.5 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] cursor-pointer"
                      />
                      <input
                        type="text"
                        value={newHexColor}
                        onChange={(e) => setNewHexColor(e.target.value)}
                        placeholder="#3B4252"
                        aria-label="Hex color value"
                        className="w-28 rounded-[6px] px-2.5 py-1.5 text-[12px] font-mono bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] bg-[var(--bg-card)] cursor-pointer"
                      >
                        Add swatch
                      </button>
                    </form>
                  </div>

                  {/* Avoid list */}
                  <div className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
                    <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                      Avoid list ({lkData.avoid.length})
                    </h3>
                    {lkData.avoid.length > 0 && (
                      <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                        {lkData.avoid.map((entry, idx) => (
                          <div
                            key={`${entry}-${idx}`}
                            className="py-1.5 flex items-center justify-between gap-2 text-[13px]"
                          >
                            <span className="text-[var(--text-primary)]">
                              {entry}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateLook({}, {
                                  avoid: lkData.avoid.filter(
                                    (_v, i) => i !== idx
                                  ),
                                })
                              }
                              aria-label={`Remove avoid rule ${entry}`}
                              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const txt = newAvoidText.trim();
                        if (!txt) return;
                        updateLook({}, { avoid: [...lkData.avoid, txt] });
                        setNewAvoidText('');
                      }}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input
                        type="text"
                        value={newAvoidText}
                        onChange={(e) => setNewAvoidText(e.target.value)}
                        placeholder="e.g. glossy skin, neon glow, Dutch tilt"
                        className="flex-1 min-w-[180px] rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      />
                      <button
                        type="submit"
                        disabled={!newAvoidText.trim()}
                        className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] bg-[var(--bg-card)] disabled:opacity-40 cursor-pointer shrink-0"
                      >
                        Add rule
                      </button>
                    </form>
                  </div>

                  {/* Link to Moodboard */}
                  <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
                    <label
                      htmlFor="look-moodboard-select"
                      className="block text-[13px] font-medium text-[var(--text-primary)]"
                    >
                      Linked moodboard
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        id="look-moodboard-select"
                        value={lkData.moodboardId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          const prevMbId = lkData.moodboardId;
                          const filteredLinks = selectedItem.links.filter(
                            (l) => l !== prevMbId
                          );
                          const nextLinks =
                            nextId && !filteredLinks.includes(nextId)
                              ? [...filteredLinks, nextId]
                              : filteredLinks;
                          updateLook(
                            { links: nextLinks },
                            { moodboardId: nextId }
                          );
                        }}
                        className="flex-1 min-w-[180px] rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      >
                        <option value="">None</option>
                        {activeMoodboards.map((mb) => (
                          <option key={mb.id} value={mb.id}>
                            {mb.title}
                          </option>
                        ))}
                      </select>
                      {linkedMoodboard && (
                        <button
                          type="button"
                          onClick={() => onOpenLinkedItem(linkedMoodboard)}
                          className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer shrink-0"
                        >
                          Open moodboard
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Productions using this look */}
                  <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
                    <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                      Used in productions ({usingProductions.length})
                    </h3>
                    {usingProductions.length === 0 ? (
                      <p className="text-[12px] text-[var(--text-muted)]">
                        Assign this look from any production page in Pipelines.
                      </p>
                    ) : (
                      <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                        {usingProductions.map((prod) => (
                          <button
                            key={prod.id}
                            type="button"
                            onClick={() => onOpenLinkedItem(prod)}
                            className="w-full py-2 text-left flex items-center justify-between gap-2 hover:bg-[var(--bg-subtle)]/40 px-1 cursor-pointer"
                          >
                            <span className="text-[13px] text-[var(--text-primary)] truncate">
                              {prod.title}
                            </span>
                            <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                              Production
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* SHARED TAGS, LINKS & BACKLINKS */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-4 border-t border-[var(--border-hairline)]">
              <div className="space-y-2 min-w-0">
                <div className="text-[12px] text-[var(--text-muted)]">Tags</div>
                {selectedItem.tags.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {selectedItem.tags.map((tg) => (
                      <span
                        key={tg}
                        className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)]"
                      >
                        <span>#{tg}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveTag(tg)}
                          aria-label={`Remove tag ${tg}`}
                          className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <X className="w-3 h-3" strokeWidth={1.5} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      handleAddTag(tagInput);
                    }
                  }}
                  placeholder="Add tag"
                  aria-label="Add tag"
                  className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                />
                {tagSuggestions.length > 0 && (
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] divide-y divide-[var(--border-hairline)]">
                    {tagSuggestions.map((sug) => (
                      <button
                        key={sug}
                        type="button"
                        onClick={() => handleAddTag(sug)}
                        className="w-full text-left px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        #{sug}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2 min-w-0">
                <div className="text-[12px] text-[var(--text-muted)]">
                  Links ({outgoingLinks.length})
                </div>
                <input
                  type="text"
                  value={linkQuery}
                  onChange={(e) => setLinkQuery(e.target.value)}
                  placeholder="Link workspace item..."
                  aria-label="Link workspace item"
                  className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                />
                {linkMatches.length > 0 && (
                  <div className="max-h-36 overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] divide-y divide-[var(--border-hairline)]">
                    {linkMatches.map((cand) => (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => {
                          onUpsertItem({
                            ...selectedItem,
                            links: [...selectedItem.links, cand.id],
                            updatedAt: Date.now(),
                          });
                          setLinkQuery('');
                        }}
                        className="w-full text-left px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="truncate">{cand.title}</span>
                        <span className="text-[11px] text-[var(--text-muted)] capitalize shrink-0">
                          {cand.type}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {outgoingLinks.length > 0 && (
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {outgoingLinks.map((it) => (
                      <div
                        key={it.id}
                        className="py-1.5 flex items-center justify-between gap-2 text-[12px]"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenLinkedItem(it)}
                          className="text-[var(--text-primary)] hover:underline truncate text-left cursor-pointer"
                        >
                          {it.title}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpsertItem({
                              ...selectedItem,
                              links: selectedItem.links.filter(
                                (id) => id !== it.id
                              ),
                              updatedAt: Date.now(),
                            })
                          }
                          aria-label={`Unlink ${it.title}`}
                          className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {incomingBacklinks.length > 0 && (
                  <div className="pt-2 space-y-1">
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Linked from ({incomingBacklinks.length})
                    </div>
                    {incomingBacklinks.map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => onOpenLinkedItem(it)}
                        className="w-full text-left py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline truncate cursor-pointer"
                      >
                        {it.title} ({it.type})
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
