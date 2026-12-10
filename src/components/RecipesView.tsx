import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  ListFilter,
  MoreHorizontal,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';
import type {
  ItemVersion,
  RecipeItemData,
  RecipeKind,
  RecipeStatus,
  WorkspaceItem,
} from '../types/workspace.ts';
import { saveImage } from '../utils/imageStore.ts';
import {
  copyTextToClipboard,
  diffPromptTexts,
  extractPromptVariables,
  fillPromptText,
  splitPromptSegments,
} from '../utils/promptHelpers.ts';
import {
  collectKnownAiTools,
  createBlankRecipeItem,
  formatRecipeKindLabel,
  formatRecipeStatusLabel,
  isRecipeItem,
  MAX_RECIPE_REFERENCE_STILLS,
  normalizeRecipeData,
} from '../utils/recipeFailureHelpers.ts';
import { formatRelativeTime, normalizeTagName } from '../utils/taskHelpers.ts';
import { getIncomingBacklinks, getOutgoingLinks } from '../utils/workspaceData.ts';
import { BlobAwareImage } from './BlobAwareImage.tsx';

type RecipeSortMode = 'recent' | 'most_used' | 'a_to_z';

interface RecipesViewProps {
  uid: string;
  allItems: WorkspaceItem[];
  allWorkspaceTags: string[];
  selectedRecipeId: string | null;
  newRecipeSignal?: number;
  onSelectRecipeId: (id: string | null) => void;
  onUpsertItem: (item: WorkspaceItem, options?: { skipUndo?: boolean }) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onDuplicateItem: (item: WorkspaceItem) => WorkspaceItem;
  onRecordRecipeUse: (recipeId: string) => void;
  onLoadVersions: (itemId: string) => Promise<ItemVersion[]>;
  onSaveVersion: (item: WorkspaceItem, summary: string) => Promise<ItemVersion>;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
  onNotify: (title: string, summary: string) => void;
}

function RecipePromptTextarea({
  value,
  onChange,
  onBlur,
  placeholder,
}: {
  value: string;
  onChange: (next: string) => void;
  onBlur?: () => void;
  placeholder?: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const segments = useMemo(() => splitPromptSegments(value), [value]);

  const syncHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(180, el.scrollHeight)}px`;
  }, []);

  useEffect(() => {
    syncHeight();
  }, [value, syncHeight]);

  useEffect(() => {
    const onResize = () => syncHeight();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [syncHeight]);

  return (
    <div className="relative rounded-[6px] border border-[var(--border-hairline)] focus-within:border-[var(--border-strong)] bg-[var(--bg-card)] overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none px-3.5 py-3 text-[14px] leading-[1.6] font-sans whitespace-pre-wrap break-words min-h-[180px] text-[var(--text-primary)]"
      >
        {value ? (
          <>
            {segments.map((seg, idx) =>
              seg.type === 'variable' ? (
                <span key={idx} style={{ color: 'var(--accent)' }}>
                  {seg.raw}
                </span>
              ) : (
                <span key={idx}>{seg.raw}</span>
              )
            )}
            {value.endsWith('\n') ? '\n' : null}
          </>
        ) : (
          <span className="text-[var(--text-muted)]">{placeholder}</span>
        )}
      </div>

      <textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        aria-label="Recipe prompt"
        spellCheck
        className="absolute inset-0 w-full h-full resize-none overflow-hidden px-3.5 py-3 text-[14px] leading-[1.6] font-sans whitespace-pre-wrap break-words bg-transparent text-transparent caret-[var(--text-primary)] selection:bg-[var(--accent-soft)] placeholder:text-transparent focus:outline-none"
      />
    </div>
  );
}

export function RecipesView({
  uid,
  allItems,
  allWorkspaceTags,
  selectedRecipeId,
  newRecipeSignal = 0,
  onSelectRecipeId,
  onUpsertItem,
  onArchiveItem,
  onDeleteForeverItem,
  onDuplicateItem,
  onRecordRecipeUse,
  onLoadVersions,
  onSaveVersion,
  onOpenLinkedItem,
  onNotify,
}: RecipesViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<RecipeSortMode>('recent');
  const [kindFilter, setKindFilter] = useState<'all' | RecipeKind>('all');
  const [toolFilter, setToolFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | RecipeStatus>('all');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);

  const [varValues, setVarValues] = useState<Record<string, string>>({});
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedVersionId, setCopiedVersionId] = useState<string | null>(null);
  const [tagInput, setTagInput] = useState('');
  const [linkQuery, setLinkQuery] = useState('');
  const [itemMenuOpen, setItemMenuOpen] = useState(false);
  const [confirmDeleteForever, setConfirmDeleteForever] = useState(false);
  const [uploadingStill, setUploadingStill] = useState(false);

  // Versions
  const [versions, setVersions] = useState<ItemVersion[]>([]);
  const [versionNote, setVersionNote] = useState('');
  const [savingVersion, setSavingVersion] = useState(false);
  const [activeDiffVersionId, setActiveDiffVersionId] = useState<string | null>(
    null
  );

  // Draft state for debounced autosave (never write on page load)
  const [draftItem, setDraftItem] =
    useState<WorkspaceItem<RecipeItemData> | null>(null);
  const dirtyRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const draftRef = useRef<WorkspaceItem<RecipeItemData> | null>(null);
  draftRef.current = draftItem;

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const stillFileInputRef = useRef<HTMLInputElement | null>(null);
  const filterRef = useRef<HTMLDivElement | null>(null);
  const itemMenuRef = useRef<HTMLDivElement | null>(null);
  const lastNewSignalRef = useRef(newRecipeSignal);

  const activeRecipes = useMemo(
    () =>
      allItems
        .filter((i): i is WorkspaceItem<RecipeItemData> => i.archivedAt === null && isRecipeItem(i))
        .map((i) => ({
          ...i,
          data: normalizeRecipeData(i.data, i.body),
        })),
    [allItems]
  );

  const knownTools = useMemo(() => collectKnownAiTools(allItems), [allItems]);

  const recipeToolsWithCounts = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of activeRecipes) {
      const t = r.data.tool.trim();
      if (!t) continue;
      if (!map.has(t.toLowerCase())) map.set(t.toLowerCase(), t);
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [activeRecipes]);

  const recipeTagsWithCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of activeRecipes) {
      for (const raw of r.tags) {
        const norm = normalizeTagName(raw);
        if (!norm) continue;
        counts.set(norm, (counts.get(norm) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => a.tag.localeCompare(b.tag));
  }, [activeRecipes]);

  const filteredRecipes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = activeRecipes.filter((r) => {
      if (kindFilter !== 'all' && r.data.kind !== kindFilter) return false;
      if (statusFilter !== 'all' && r.data.status !== statusFilter) return false;
      if (
        toolFilter !== 'all' &&
        r.data.tool.trim().toLowerCase() !== toolFilter.toLowerCase()
      ) {
        return false;
      }
      if (tagFilter) {
        if (!r.tags.some((t) => normalizeTagName(t) === tagFilter)) {
          return false;
        }
      }
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.data.purpose.toLowerCase().includes(q) ||
        r.data.tool.toLowerCase().includes(q) ||
        r.data.promptText.toLowerCase().includes(q) ||
        r.data.settingsNotes.toLowerCase().includes(q) ||
        r.data.whatMakesItWork.toLowerCase().includes(q) ||
        r.data.whatToAvoid.toLowerCase().includes(q) ||
        r.tags.some((t) => t.toLowerCase().includes(q))
      );
    });

    return [...list].sort((a, b) => {
      if (sortMode === 'most_used') {
        const diff = b.data.useCount - a.data.useCount;
        if (diff !== 0) return diff;
        return b.updatedAt - a.updatedAt;
      }
      if (sortMode === 'a_to_z') {
        return a.title.localeCompare(b.title);
      }
      return b.updatedAt - a.updatedAt;
    });
  }, [
    activeRecipes,
    kindFilter,
    searchQuery,
    sortMode,
    statusFilter,
    tagFilter,
    toolFilter,
  ]);

  const selectedSourceItem = useMemo(() => {
    if (!selectedRecipeId) return null;
    return activeRecipes.find((r) => r.id === selectedRecipeId) ?? null;
  }, [activeRecipes, selectedRecipeId]);

  const flushPendingDraft = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (dirtyRef.current && draftRef.current) {
      dirtyRef.current = false;
      onUpsertItem({
        ...draftRef.current,
        updatedAt: Date.now(),
      });
    }
  }, [onUpsertItem]);

  // Sync draft when selected item ID changes or external update occurs while not dirty
  useEffect(() => {
    if (!selectedSourceItem) {
      setDraftItem(null);
      dirtyRef.current = false;
      return;
    }
    setDraftItem((prev) => {
      if (!prev || prev.id !== selectedSourceItem.id) {
        dirtyRef.current = false;
        return selectedSourceItem;
      }
      if (!dirtyRef.current && prev.updatedAt !== selectedSourceItem.updatedAt) {
        return selectedSourceItem;
      }
      return prev;
    });
  }, [selectedSourceItem]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingDraft();
      }
    };
    const handlePageHide = () => {
      flushPendingDraft();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [flushPendingDraft]);

  useEffect(() => {
    return () => {
      flushPendingDraft();
    };
  }, [flushPendingDraft]);

  const handleSelectRecipe = useCallback(
    (id: string | null) => {
      if (id !== selectedRecipeId) {
        flushPendingDraft();
      }
      onSelectRecipeId(id);
    },
    [flushPendingDraft, onSelectRecipeId, selectedRecipeId]
  );

  // Auto-select first on desktop (>= 700px) when none selected
  useEffect(() => {
    if (selectedRecipeId) return;
    if (typeof window !== 'undefined' && window.innerWidth >= 700) {
      if (filteredRecipes.length > 0) {
        onSelectRecipeId(filteredRecipes[0].id);
      }
    }
  }, [filteredRecipes, onSelectRecipeId, selectedRecipeId]);

  const createNewRecipe = useCallback(() => {
    flushPendingDraft();
    const created = createBlankRecipeItem('Untitled recipe');
    onUpsertItem(created);
    onSelectRecipeId(created.id);
    window.setTimeout(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }, 40);
  }, [flushPendingDraft, onSelectRecipeId, onUpsertItem]);

  useEffect(() => {
    if (newRecipeSignal > lastNewSignalRef.current) {
      lastNewSignalRef.current = newRecipeSignal;
      createNewRecipe();
    }
  }, [createNewRecipe, newRecipeSignal]);

  // Load versions when selected recipe changes
  useEffect(() => {
    setCopiedPrompt(false);
    setActiveDiffVersionId(null);
    setItemMenuOpen(false);
    setConfirmDeleteForever(false);
    setLinkQuery('');
    setTagInput('');
    if (!selectedSourceItem) {
      setVersions([]);
      setVarValues({});
      return;
    }
    const vars = extractPromptVariables(selectedSourceItem.data.promptText);
    const nextVals: Record<string, string> = {};
    for (const v of vars) nextVals[v] = '';
    setVarValues(nextVals);

    let cancelled = false;
    void onLoadVersions(selectedSourceItem.id).then((loaded) => {
      if (!cancelled) setVersions(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [onLoadVersions, selectedSourceItem?.id]);

  // Close popovers on outside click
  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (filterOpen && filterRef.current && !filterRef.current.contains(target)) {
        setFilterOpen(false);
      }
      if (
        itemMenuOpen &&
        itemMenuRef.current &&
        !itemMenuRef.current.contains(target)
      ) {
        setItemMenuOpen(false);
        setConfirmDeleteForever(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [filterOpen, itemMenuOpen]);

  // "/" focuses search inside Recipes
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (inEditable) return;
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const currentItem = draftItem ?? selectedSourceItem;

  const scheduleDraftSave = useCallback(
    (
      updater: (
        prev: WorkspaceItem<RecipeItemData>
      ) => WorkspaceItem<RecipeItemData>,
      immediate = false
    ) => {
      const base = draftRef.current;
      if (!base) return;
      const next = updater(base);
      const synced: WorkspaceItem<RecipeItemData> = {
        ...next,
        body: next.data.promptText,
        updatedAt: Date.now(),
      };
      setDraftItem(synced);
      draftRef.current = synced;

      if (immediate) {
        if (debounceTimerRef.current !== null) {
          window.clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        dirtyRef.current = false;
        onUpsertItem(synced);
        return;
      }

      dirtyRef.current = true;
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        if (dirtyRef.current && draftRef.current) {
          dirtyRef.current = false;
          onUpsertItem({
            ...draftRef.current,
            updatedAt: Date.now(),
          });
        }
      }, 800);
    },
    [onUpsertItem]
  );

  const extractedVars = useMemo(() => {
    if (!currentItem) return [];
    return extractPromptVariables(currentItem.data.promptText);
  }, [currentItem?.data.promptText]);

  const filledPromptPreview = useMemo(() => {
    if (!currentItem) return '';
    return fillPromptText(currentItem.data.promptText, varValues);
  }, [currentItem?.data.promptText, varValues]);

  const handleCopyPrompt = async () => {
    if (!currentItem) return;
    flushPendingDraft();
    const toCopy = filledPromptPreview || currentItem.data.promptText;
    await copyTextToClipboard(toCopy);
    onRecordRecipeUse(currentItem.id);
    setCopiedPrompt(true);
    window.setTimeout(() => setCopiedPrompt(false), 2000);
  };

  const handleSaveSnapshot = async () => {
    if (!currentItem) return;
    flushPendingDraft();
    setSavingVersion(true);
    try {
      const created = await onSaveVersion(currentItem, versionNote);
      setVersions((prev) => [created, ...prev]);
      setVersionNote('');
      onNotify('Version saved', `Saved snapshot for "${currentItem.title}".`);
    } finally {
      setSavingVersion(false);
    }
  };

  const handleRestoreVersion = async (version: ItemVersion) => {
    if (!currentItem) return;
    try {
      const savedBefore = await onSaveVersion(currentItem, 'Before restore');
      setVersions((prev) => [savedBefore, ...prev]);
    } catch {
      // ignore snapshot failure
    }
    const snap = version.snapshot as WorkspaceItem<RecipeItemData>;
    const snapData = normalizeRecipeData(
      snap.data as Partial<RecipeItemData> | undefined,
      snap.body ?? ''
    );
    scheduleDraftSave(
      (prev) => ({
        ...prev,
        title: snap.title ?? prev.title,
        body: snapData.promptText,
        data: {
          ...prev.data,
          purpose: snapData.purpose || prev.data.purpose,
          kind: snapData.kind,
          tool: snapData.tool || prev.data.tool,
          promptText: snapData.promptText,
          settingsNotes: snapData.settingsNotes,
          whatMakesItWork: snapData.whatMakesItWork,
          whatToAvoid: snapData.whatToAvoid,
        },
      }),
      true
    );
    setActiveDiffVersionId(null);
    onNotify('Version restored', 'Restored recipe prompt from snapshot.');
  };

  const handleAddStillFiles = async (files: FileList | File[]) => {
    if (!currentItem) return;
    const currentRefs = currentItem.data.referenceStills;
    const remaining = MAX_RECIPE_REFERENCE_STILLS - currentRefs.length;
    if (remaining <= 0) {
      onNotify(
        'Maximum reached',
        `A recipe holds up to ${MAX_RECIPE_REFERENCE_STILLS} reference stills.`
      );
      return;
    }
    const imageFiles = Array.from(files)
      .filter((f) => f.type.startsWith('image/'))
      .slice(0, remaining);
    if (imageFiles.length === 0) return;

    setUploadingStill(true);
    try {
      const addedRefs: string[] = [];
      for (const file of imageFiles) {
        const saved = await saveImage({
          file,
          ownerItemId: currentItem.id,
          name: file.name || 'recipe-still.jpg',
          uid,
        });
        addedRefs.push(saved.ref);
      }
      if (addedRefs.length > 0) {
        scheduleDraftSave(
          (prev) => ({
            ...prev,
            data: {
              ...prev.data,
              referenceStills: [
                ...prev.data.referenceStills,
                ...addedRefs,
              ].slice(0, MAX_RECIPE_REFERENCE_STILLS),
            },
          }),
          true
        );
      }
    } catch (err) {
      onNotify(
        'Image upload failed',
        err instanceof Error ? err.message : 'Could not save reference still.'
      );
    } finally {
      setUploadingStill(false);
    }
  };

  const handlePasteStill = (e: React.ClipboardEvent) => {
    const files: File[] = [];
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      void handleAddStillFiles(files);
    }
  };

  const handleAddTag = (raw: string) => {
    if (!currentItem) return;
    const norm = normalizeTagName(raw);
    if (!norm) return;
    if (currentItem.tags.includes(norm) || currentItem.tags.length >= 8) {
      setTagInput('');
      return;
    }
    scheduleDraftSave(
      (prev) => ({
        ...prev,
        tags: [...prev.tags, norm],
      }),
      true
    );
    setTagInput('');
  };

  const handleRemoveTag = (tagToRemove: string) => {
    if (!currentItem) return;
    scheduleDraftSave(
      (prev) => ({
        ...prev,
        tags: prev.tags.filter((t) => t !== tagToRemove),
      }),
      true
    );
  };

  const outgoingLinks = useMemo(() => {
    if (!currentItem) return [];
    return getOutgoingLinks(currentItem, allItems);
  }, [allItems, currentItem]);

  const incomingBacklinks = useMemo(() => {
    if (!currentItem) return [];
    return getIncomingBacklinks(currentItem.id, allItems);
  }, [allItems, currentItem]);

  const linkPickerMatches = useMemo(() => {
    if (!currentItem) return [];
    const q = linkQuery.trim().toLowerCase();
    if (!q) return [];
    return allItems
      .filter(
        (i) =>
          i.archivedAt === null &&
          i.id !== currentItem.id &&
          !currentItem.links.includes(i.id) &&
          i.title.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [allItems, currentItem, linkQuery]);

  const hasFilters =
    kindFilter !== 'all' ||
    toolFilter !== 'all' ||
    statusFilter !== 'all' ||
    Boolean(tagFilter);

  const showMobileDetail = Boolean(selectedRecipeId && currentItem);

  return (
    <div className="w-full min-h-[calc(100dvh-56px)] flex flex-col min-[700px]:flex-row min-w-0">
      {/* Left Pane: Recipes List */}
      <aside
        aria-label="Recipes list"
        className={`${
          showMobileDetail ? 'hidden min-[700px]:flex' : 'flex'
        } flex-col w-full min-[700px]:w-[256px] lg:w-[320px] shrink-0 border-b min-[700px]:border-b-0 min-[700px]:border-r border-[var(--border-hairline)] bg-[var(--bg-page)] min-w-0`}
      >
        <div className="p-3 border-b border-[var(--border-hairline)] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-tap-target
              onClick={createNewRecipe}
              className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>New recipe</span>
            </button>
            <span className="text-[12px] text-[var(--text-secondary)] tabular-nums">
              {filteredRecipes.length}
            </span>
          </div>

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
              placeholder="Search recipes, tools, #tags"
              aria-label="Search recipes"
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

          <div className="flex items-center justify-between gap-2">
            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as RecipeSortMode)}
              aria-label="Sort recipes"
              className="rounded-[6px] px-2 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
            >
              <option value="recent">Recent</option>
              <option value="most_used">Most used</option>
              <option value="a_to_z">A to Z</option>
            </select>

            <div className="relative" ref={filterRef}>
              <button
                type="button"
                onClick={() => setFilterOpen((prev) => !prev)}
                aria-expanded={filterOpen}
                className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ListFilter className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Filter</span>
                {hasFilters && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-primary)]" />
                )}
              </button>

              {filterOpen && (
                <div className="absolute right-0 top-9 z-40 w-64 max-w-[calc(100vw-32px)] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] p-3 space-y-3 text-[12px]">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[var(--text-primary)]">
                      Filters
                    </span>
                    {hasFilters && (
                      <button
                        type="button"
                        onClick={() => {
                          setKindFilter('all');
                          setToolFilter('all');
                          setStatusFilter('all');
                          setTagFilter(null);
                        }}
                        className="text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                      >
                        Clear all
                      </button>
                    )}
                  </div>

                  <div>
                    <span className="block text-[var(--text-secondary)] mb-1">
                      Kind
                    </span>
                    <div className="flex gap-2">
                      {(
                        [
                          { id: 'all', label: 'All' },
                          { id: 'still', label: 'Still' },
                          { id: 'motion', label: 'Motion' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setKindFilter(opt.id)}
                          className={`px-2 py-1 rounded-[4px] border cursor-pointer ${
                            kindFilter === opt.id
                              ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                              : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1">
                      Tool
                    </label>
                    <select
                      value={toolFilter}
                      onChange={(e) => setToolFilter(e.target.value)}
                      className="w-full rounded-[6px] px-2 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    >
                      <option value="all">All tools</option>
                      {recipeToolsWithCounts.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1">
                      Status
                    </label>
                    <select
                      value={statusFilter}
                      onChange={(e) =>
                        setStatusFilter(e.target.value as 'all' | RecipeStatus)
                      }
                      className="w-full rounded-[6px] px-2 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    >
                      <option value="all">All statuses</option>
                      <option value="working">Working</option>
                      <option value="needs_rework">Needs rework</option>
                      <option value="retired">Retired</option>
                    </select>
                  </div>

                  {recipeTagsWithCounts.length > 0 && (
                    <div>
                      <span className="block text-[var(--text-secondary)] mb-1">
                        Tag
                      </span>
                      <div className="max-h-32 overflow-y-auto space-y-1">
                        {recipeTagsWithCounts.map((entry) => (
                          <button
                            key={entry.tag}
                            type="button"
                            onClick={() =>
                              setTagFilter((prev) =>
                                prev === entry.tag ? null : entry.tag
                              )
                            }
                            className={`w-full text-left px-2 py-1 rounded-[4px] flex items-center justify-between cursor-pointer ${
                              tagFilter === entry.tag
                                ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]/60'
                            }`}
                          >
                            <span className="truncate">#{entry.tag}</span>
                            <span className="tabular-nums text-[var(--text-muted)]">
                              {entry.count}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto kanban-scroll">
          {filteredRecipes.length === 0 ? (
            <div className="p-5 text-[13px] text-[var(--text-secondary)] space-y-2">
              <p>
                {activeRecipes.length === 0
                  ? 'No recipes saved yet.'
                  : 'No recipes match the current filters.'}
              </p>
              {activeRecipes.length === 0 ? (
                <button
                  type="button"
                  onClick={createNewRecipe}
                  className="text-[var(--text-primary)] underline underline-offset-4 cursor-pointer"
                >
                  Create your first recipe
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setKindFilter('all');
                    setToolFilter('all');
                    setStatusFilter('all');
                    setTagFilter(null);
                  }}
                  className="text-[var(--text-primary)] underline underline-offset-4 cursor-pointer"
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            filteredRecipes.map((recipe) => {
              const isSelected = currentItem?.id === recipe.id;
              return (
                <button
                  key={recipe.id}
                  type="button"
                  onClick={() => handleSelectRecipe(recipe.id)}
                  className={`w-full text-left px-3 py-2.5 border-b border-[var(--border-hairline)] transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--bg-subtle)]'
                      : 'hover:bg-[var(--bg-subtle)]/40'
                  }`}
                >
                  <div className="text-[14px] font-medium text-[var(--text-primary)] truncate">
                    {recipe.title || 'Untitled recipe'}
                  </div>
                  <div className="text-[12px] text-[var(--text-secondary)] truncate mt-0.5 tabular-nums">
                    {recipe.data.tool.trim() || 'No tool'} ·{' '}
                    {formatRecipeKindLabel(recipe.data.kind)} · used{' '}
                    {recipe.data.useCount}{' '}
                    {recipe.data.useCount === 1 ? 'time' : 'times'}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Pane: Recipe Detail & Editor */}
      <section
        aria-label="Recipe detail"
        className={`${
          showMobileDetail ? 'flex' : 'hidden min-[700px]:flex'
        } flex-1 flex-col min-w-0 bg-[var(--bg-page)]`}
      >
        {!currentItem ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <p className="text-[14px] text-[var(--text-secondary)] max-w-sm">
              Select a recipe from the list or create one to save a working prompt setup.
            </p>
            <button
              type="button"
              onClick={createNewRecipe}
              className="px-3.5 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
            >
              New recipe
            </button>
          </div>
        ) : (
          <div className="w-full max-w-3xl mx-auto px-4 sm:px-8 py-6 space-y-6 min-w-0">
            {/* Mobile back bar */}
            <div className="min-[700px]:hidden flex items-center justify-between pb-2 border-b border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={() => handleSelectRecipe(null)}
                className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                <span>All recipes</span>
              </button>
              <span className="text-[12px] text-[var(--text-muted)]">
                {formatRecipeStatusLabel(currentItem.data.status)}
              </span>
            </div>

            {/* Title & actions */}
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-3">
                <input
                  ref={titleInputRef}
                  type="text"
                  value={currentItem.title}
                  onChange={(e) =>
                    scheduleDraftSave((prev) => ({
                      ...prev,
                      title: e.target.value,
                    }))
                  }
                  onBlur={flushPendingDraft}
                  placeholder="Recipe title"
                  aria-label="Recipe title"
                  className="flex-1 min-w-0 text-[20px] font-medium text-[var(--text-primary)] bg-transparent border-b border-transparent focus:border-[var(--border-strong)] focus:outline-none pb-1"
                />

                <div className="relative shrink-0" ref={itemMenuRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setItemMenuOpen((prev) => !prev);
                      setConfirmDeleteForever(false);
                    }}
                    aria-label="Recipe actions"
                    aria-expanded={itemMenuOpen}
                    className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
                  </button>

                  {itemMenuOpen && (
                    <div className="absolute right-0 top-9 z-40 w-48 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]">
                      <button
                        type="button"
                        onClick={() => {
                          flushPendingDraft();
                          const copy = onDuplicateItem(currentItem);
                          onSelectRecipeId(copy.id);
                          setItemMenuOpen(false);
                        }}
                        className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          flushPendingDraft();
                          onArchiveItem(currentItem.id);
                          onSelectRecipeId(null);
                          setItemMenuOpen(false);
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
                            if (debounceTimerRef.current !== null) {
                              window.clearTimeout(debounceTimerRef.current);
                              debounceTimerRef.current = null;
                            }
                            dirtyRef.current = false;
                            onDeleteForeverItem(currentItem.id);
                            onSelectRecipeId(null);
                            setItemMenuOpen(false);
                          }}
                          className="w-full text-left px-3.5 py-2 text-[var(--accent)] hover:bg-[var(--bg-subtle)] font-medium cursor-pointer"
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

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--text-secondary)] tabular-nums">
                <span>
                  Used {currentItem.data.useCount}{' '}
                  {currentItem.data.useCount === 1 ? 'time' : 'times'}
                </span>
                <span>
                  {currentItem.data.lastUsedAt
                    ? `Last used ${formatRelativeTime(currentItem.data.lastUsedAt)}`
                    : 'Never copied'}
                </span>
              </div>
            </div>

            {/* Core metadata: Purpose, Kind, Tool, Status */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                  Purpose
                </label>
                <input
                  type="text"
                  value={currentItem.data.purpose}
                  onChange={(e) =>
                    scheduleDraftSave((prev) => ({
                      ...prev,
                      data: { ...prev.data, purpose: e.target.value },
                    }))
                  }
                  onBlur={flushPendingDraft}
                  placeholder="One sentence, e.g. Rain at night, close-up"
                  className="w-full rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
              </div>

              <div>
                <span className="block text-[12px] text-[var(--text-secondary)] mb-1">
                  Kind
                </span>
                <div className="inline-flex rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5 text-[12px]">
                  {(['still', 'motion'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() =>
                        scheduleDraftSave(
                          (prev) => ({
                            ...prev,
                            data: { ...prev.data, kind: k },
                          }),
                          true
                        )
                      }
                      className={`px-3 py-1 rounded-[4px] cursor-pointer transition-colors ${
                        currentItem.data.kind === k
                          ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {formatRecipeKindLabel(k)}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                  Status
                </label>
                <select
                  value={currentItem.data.status}
                  onChange={(e) =>
                    scheduleDraftSave(
                      (prev) => ({
                        ...prev,
                        data: {
                          ...prev.data,
                          status: e.target.value as RecipeStatus,
                        },
                      }),
                      true
                    )
                  }
                  className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                >
                  <option value="working">Working</option>
                  <option value="needs_rework">Needs rework</option>
                  <option value="retired">Retired</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                  Tool
                </label>
                <input
                  type="text"
                  list="recipe-tool-suggestions"
                  value={currentItem.data.tool}
                  onChange={(e) =>
                    scheduleDraftSave((prev) => ({
                      ...prev,
                      data: { ...prev.data, tool: e.target.value },
                    }))
                  }
                  onBlur={flushPendingDraft}
                  placeholder="e.g. Midjourney v6, Kling 1.6, Flux"
                  className="w-full rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                <datalist id="recipe-tool-suggestions">
                  {knownTools.map((tool) => (
                    <option key={tool} value={tool} />
                  ))}
                </datalist>
              </div>
            </div>

            {/* Prompt text with {{variable}} highlight + Copy button */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[13px] font-medium text-[var(--text-primary)]">
                  Prompt text
                </label>
                <button
                  type="button"
                  onClick={() => void handleCopyPrompt()}
                  className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedPrompt ? (
                    <>
                      <Check className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>Copy prompt</span>
                    </>
                  )}
                </button>
              </div>

              <RecipePromptTextarea
                value={currentItem.data.promptText}
                onChange={(next) =>
                  scheduleDraftSave((prev) => ({
                    ...prev,
                    data: { ...prev.data, promptText: next },
                  }))
                }
                onBlur={flushPendingDraft}
                placeholder="Write the working prompt with optional {{variables}} such as {{character}} or {{location}}..."
              />

              {extractedVars.length > 0 && (
                <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 space-y-3">
                  <div className="text-[12px] font-medium text-[var(--text-primary)]">
                    Variables ({extractedVars.length})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {extractedVars.map((v) => (
                      <div key={v}>
                        <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                          {v}
                        </label>
                        <input
                          type="text"
                          value={varValues[v] ?? ''}
                          onChange={(e) =>
                            setVarValues((prev) => ({
                              ...prev,
                              [v]: e.target.value,
                            }))
                          }
                          placeholder={`Fill ${v}`}
                          className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Preview
                    </div>
                    <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-2 text-[13px] leading-[1.55] text-[var(--text-primary)] whitespace-pre-wrap break-words">
                      {filledPromptPreview}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Reference stills (up to 6) */}
            <div
              onPaste={handlePasteStill}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files?.length) {
                  void handleAddStillFiles(e.dataTransfer.files);
                }
              }}
              className="pt-4 border-t border-[var(--border-hairline)] space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">
                    Reference stills ({currentItem.data.referenceStills.length}/
                    {MAX_RECIPE_REFERENCE_STILLS})
                  </div>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Drop, paste, or choose up to six example frames.
                  </p>
                </div>

                <div>
                  <input
                    ref={stillFileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void handleAddStillFiles(e.target.files);
                      }
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={
                      uploadingStill ||
                      currentItem.data.referenceStills.length >=
                        MAX_RECIPE_REFERENCE_STILLS
                    }
                    onClick={() => stillFileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>{uploadingStill ? 'Saving...' : 'Add still'}</span>
                  </button>
                </div>
              </div>

              {currentItem.data.referenceStills.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {currentItem.data.referenceStills.map((ref, idx) => (
                    <div
                      key={`${ref}-${idx}`}
                      className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-2 space-y-1.5 min-w-0"
                    >
                      <BlobAwareImage
                        value={ref}
                        alt={`Reference still ${idx + 1}`}
                        className="w-full aspect-video object-cover rounded-[4px] border border-[var(--border-hairline)]"
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() =>
                            scheduleDraftSave(
                              (prev) => ({
                                ...prev,
                                data: {
                                  ...prev.data,
                                  referenceStills:
                                    prev.data.referenceStills.filter(
                                      (_, i) => i !== idx
                                    ),
                                },
                              }),
                              true
                            )
                          }
                          className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Settings notes, What makes it work, What to avoid */}
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-4">
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                  Settings notes
                </label>
                <textarea
                  rows={3}
                  value={currentItem.data.settingsNotes}
                  onChange={(e) =>
                    scheduleDraftSave((prev) => ({
                      ...prev,
                      data: { ...prev.data, settingsNotes: e.target.value },
                    }))
                  }
                  onBlur={flushPendingDraft}
                  placeholder="Aspect ratio, duration, camera control, seed, weights..."
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                  What makes it work
                </label>
                <textarea
                  rows={3}
                  value={currentItem.data.whatMakesItWork}
                  onChange={(e) =>
                    scheduleDraftSave((prev) => ({
                      ...prev,
                      data: { ...prev.data, whatMakesItWork: e.target.value },
                    }))
                  }
                  onBlur={flushPendingDraft}
                  placeholder="Key phrasing, lighting cues, or ordering that keeps output consistent..."
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                  What to avoid
                </label>
                <textarea
                  rows={2}
                  value={currentItem.data.whatToAvoid}
                  onChange={(e) =>
                    scheduleDraftSave((prev) => ({
                      ...prev,
                      data: { ...prev.data, whatToAvoid: e.target.value },
                    }))
                  }
                  onBlur={flushPendingDraft}
                  placeholder="Words, camera moves, or framing choices that break this setup..."
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
              </div>
            </div>

            {/* Tags */}
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2">
              <label className="block text-[12px] text-[var(--text-secondary)]">
                Tags
              </label>
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                {currentItem.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                  >
                    <span>#{tag}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(tag)}
                      aria-label={`Remove tag ${tag}`}
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X className="w-3 h-3" strokeWidth={1.5} />
                    </button>
                  </span>
                ))}
                <input
                  type="text"
                  list="recipe-workspace-tags"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      handleAddTag(tagInput);
                    }
                  }}
                  placeholder="+ Add tag"
                  aria-label="Add tag"
                  className="min-w-[110px] rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                <datalist id="recipe-workspace-tags">
                  {allWorkspaceTags.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>
            </div>

            {/* Versions */}
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                Versions ({versions.length})
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={versionNote}
                  onChange={(e) => setVersionNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleSaveSnapshot();
                    }
                  }}
                  placeholder="Short note about this version (optional)"
                  className="flex-1 min-w-[180px] rounded-[6px] px-3 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={savingVersion}
                  onClick={() => void handleSaveSnapshot()}
                  className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
                >
                  {savingVersion ? 'Saving...' : 'Save version'}
                </button>
              </div>

              {versions.length > 0 && (
                <div className="divide-y divide-[var(--border-hairline)] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)]">
                  {versions.map((ver) => {
                    const isDiffOpen = activeDiffVersionId === ver.id;
                    const diff = isDiffOpen
                      ? diffPromptTexts(
                          ver.snapshot.body ?? '',
                          currentItem.data.promptText
                        )
                      : null;
                    return (
                      <div key={ver.id} className="p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setActiveDiffVersionId(
                                isDiffOpen ? null : ver.id
                              )
                            }
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                              {ver.summary || 'Saved snapshot'}
                            </div>
                            <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                              {new Date(ver.timestamp).toLocaleString()} ·{' '}
                              {formatRelativeTime(ver.timestamp)}
                            </div>
                          </button>

                          <div className="flex items-center gap-2 shrink-0 text-[12px]">
                            <button
                              type="button"
                              onClick={() => void handleRestoreVersion(ver)}
                              className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-primary)] cursor-pointer"
                            >
                              Restore
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void copyTextToClipboard(
                                  ver.snapshot.body ?? ''
                                );
                                setCopiedVersionId(ver.id);
                                window.setTimeout(
                                  () => setCopiedVersionId(null),
                                  2000
                                );
                              }}
                              className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              {copiedVersionId === ver.id ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                        </div>

                        {isDiffOpen && diff && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--border-hairline)] text-[12px]">
                            <div className="space-y-1 min-w-0">
                              <div className="text-[11px] text-[var(--text-muted)]">
                                This version
                              </div>
                              <div className="p-2.5 rounded-[6px] bg-[var(--bg-page)] border border-[var(--border-hairline)] whitespace-pre-wrap break-words leading-[1.55] text-[var(--text-secondary)]">
                                {diff.left.map((seg, i) =>
                                  seg.changed ? (
                                    <span
                                      key={i}
                                      className="underline decoration-[var(--text-primary)] underline-offset-2 text-[var(--text-primary)]"
                                    >
                                      {seg.text}
                                    </span>
                                  ) : (
                                    <span key={i}>{seg.text}</span>
                                  )
                                )}
                              </div>
                            </div>

                            <div className="space-y-1 min-w-0">
                              <div className="text-[11px] text-[var(--text-muted)]">
                                Current
                              </div>
                              <div className="p-2.5 rounded-[6px] bg-[var(--bg-page)] border border-[var(--border-hairline)] whitespace-pre-wrap break-words leading-[1.55] text-[var(--text-secondary)]">
                                {diff.right.map((seg, i) =>
                                  seg.changed ? (
                                    <span
                                      key={i}
                                      className="underline decoration-[var(--text-primary)] underline-offset-2 text-[var(--text-primary)]"
                                    >
                                      {seg.text}
                                    </span>
                                  ) : (
                                    <span key={i}>{seg.text}</span>
                                  )
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Links & Linked from */}
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-4">
              <div className="space-y-2">
                <label className="block text-[12px] text-[var(--text-secondary)]">
                  Link to item
                </label>
                <input
                  type="text"
                  value={linkQuery}
                  onChange={(e) => setLinkQuery(e.target.value)}
                  placeholder="Link to... search takes, shots, characters, or prompts"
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
                            scheduleDraftSave(
                              (prev) => ({
                                ...prev,
                                links: Array.from(
                                  new Set([...prev.links, candidate.id])
                                ),
                              }),
                              true
                            );
                            setLinkQuery('');
                          }}
                          className="w-full text-left px-3 py-2 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="truncate">{candidate.title}</span>
                          <span className="text-[11px] text-[var(--text-secondary)] capitalize shrink-0">
                            {candidate.type.replace('_', ' ')}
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
                              scheduleDraftSave(
                                (prev) => ({
                                  ...prev,
                                  links: prev.links.filter(
                                    (id) => id !== linked.id
                                  ),
                                }),
                                true
                              )
                            }
                            aria-label={`Unlink ${linked.title}`}
                            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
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
                      No items link here yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--border-hairline)]">
                      {incomingBacklinks.map((source) => (
                        <div key={source.id} className="py-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenLinkedItem(source)}
                            className="text-left text-[var(--text-primary)] hover:underline truncate cursor-pointer block max-w-full"
                          >
                            {source.title}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
