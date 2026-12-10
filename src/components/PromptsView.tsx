import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Copy,
  Download,
  ListFilter,
  MoreHorizontal,
  Play,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';
import type {
  ChainItemData,
  ItemVersion,
  PromptExample,
  PromptItemData,
  StoredFileRecord,
  WorkspaceItem,
} from '../types/workspace.ts';
import { saveImage } from '../utils/imageStore.ts';
import {
  copyTextToClipboard,
  createBlankChainItem,
  createBlankPromptItem,
  diffPromptTexts,
  extractPromptVariables,
  fillPromptText,
  getInitialVariableValues,
  isChainItem,
  isPromptItem,
  parsePastedPlainTextToPrompt,
  promptsToMarkdown,
  promptToMarkdown,
  sanitizeFilename,
  splitPromptSegments,
} from '../utils/promptHelpers.ts';
import { formatRelativeTime, normalizeTagName } from '../utils/taskHelpers.ts';
import {
  buildPromptsExport,
  getIncomingBacklinks,
  getOutgoingLinks,
  validatePromptsJsonImport,
} from '../utils/workspaceData.ts';
import { BlobAwareImage } from './BlobAwareImage.tsx';

type PromptSortMode = 'recent' | 'most-used' | 'az';
type LibraryKindFilter = 'all' | 'prompt' | 'chain';

interface PromptsViewProps {
  uid: string;
  allItems: WorkspaceItem[];
  categories: string[];
  allWorkspaceTags: string[];
  unsyncedItemIds?: Set<string>;
  selectedItemId: string | null;
  newPromptSignal?: number;
  onSelectItemId: (id: string | null) => void;
  onUpsertItem: (item: WorkspaceItem, options?: { skipUndo?: boolean }) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onDuplicateItem: (item: WorkspaceItem) => WorkspaceItem;
  onRecordPromptUse: (promptId: string) => void;
  onLoadVersions: (itemId: string) => Promise<ItemVersion[]>;
  onSaveVersion: (item: WorkspaceItem, summary: string) => Promise<ItemVersion>;
  onImportPrompts: (
    items: WorkspaceItem[],
    versions?: ItemVersion[],
    files?: StoredFileRecord[]
  ) => Promise<void>;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
  onNotify: (title: string, summary: string) => void;
}

function PromptVariableTextarea({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const segments = useMemo(() => splitPromptSegments(value), [value]);

  const syncHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(200, el.scrollHeight)}px`;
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
      {/* Mirrored underlay rendering {{variables}} in --accent */}
      <div
        aria-hidden="true"
        className="pointer-events-none px-3.5 py-3 text-[14px] leading-[1.6] font-sans whitespace-pre-wrap break-words min-h-[200px] text-[var(--text-primary)]"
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

      {/* Transparent interactive textarea aligned 1:1 over underlay */}
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label="Prompt text"
        spellCheck
        className="absolute inset-0 w-full h-full resize-none overflow-hidden px-3.5 py-3 text-[14px] leading-[1.6] font-sans whitespace-pre-wrap break-words bg-transparent text-transparent caret-[var(--text-primary)] selection:bg-[var(--accent-soft)] placeholder:text-transparent focus:outline-none"
      />
    </div>
  );
}

export function PromptsView({
  uid,
  allItems,
  categories,
  allWorkspaceTags,
  unsyncedItemIds,
  selectedItemId,
  newPromptSignal = 0,
  onSelectItemId,
  onUpsertItem,
  onArchiveItem,
  onDeleteForeverItem,
  onDuplicateItem,
  onRecordPromptUse,
  onLoadVersions,
  onSaveVersion,
  onImportPrompts,
  onOpenLinkedItem,
  onNotify,
}: PromptsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<PromptSortMode>('recent');
  const [kindFilter, setKindFilter] = useState<LibraryKindFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [pinnedOnly, setPinnedOnly] = useState(false);

  const [filterOpen, setFilterOpen] = useState(false);
  const [importExportOpen, setImportExportOpen] = useState(false);
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteCategory, setPasteCategory] = useState(categories[0] ?? 'Other');

  const [keyboardCursorIndex, setKeyboardCursorIndex] = useState<number>(0);

  // Prompt editor local state
  const [varValues, setVarValues] = useState<Record<string, string>>({});
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedVersionId, setCopiedVersionId] = useState<string | null>(null);
  const [tagInput, setTagInput] = useState('');
  const [linkQuery, setLinkQuery] = useState('');
  const [itemMenuOpen, setItemMenuOpen] = useState(false);
  const [confirmDeleteForever, setConfirmDeleteForever] = useState(false);

  // Versions
  const [versions, setVersions] = useState<ItemVersion[]>([]);
  const [versionNote, setVersionNote] = useState('');
  const [savingVersion, setSavingVersion] = useState(false);
  const [activeDiffVersionId, setActiveDiffVersionId] = useState<string | null>(
    null
  );

  // Examples
  const [newExampleKind, setNewExampleKind] = useState<'text' | 'image'>('text');
  const [newExampleText, setNewExampleText] = useState('');
  const [newExampleNote, setNewExampleNote] = useState('');
  const [uploadingExample, setUploadingExample] = useState(false);

  // Chain edit & run state
  const [chainPromptSearch, setChainPromptSearch] = useState('');
  const [chainRunActive, setChainRunActive] = useState(false);
  const [chainRunStepIdx, setChainRunStepIdx] = useState(0);
  const [chainRunVarValues, setChainRunVarValues] = useState<
    Record<string, string>
  >({});
  const [chainRunCopied, setChainRunCopied] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const jsonImportRef = useRef<HTMLInputElement | null>(null);
  const exampleImgRef = useRef<HTMLInputElement | null>(null);
  const filterRef = useRef<HTMLDivElement | null>(null);
  const ioRef = useRef<HTMLDivElement | null>(null);
  const itemMenuRef = useRef<HTMLDivElement | null>(null);

  const lastNewSignalRef = useRef(newPromptSignal);

  const activeLibraryItems = useMemo(
    () =>
      allItems.filter(
        (i) =>
          i.archivedAt === null && (i.type === 'prompt' || i.type === 'chain')
      ),
    [allItems]
  );

  const activePrompts = useMemo(
    () => activeLibraryItems.filter(isPromptItem),
    [activeLibraryItems]
  );

  const activeChains = useMemo(
    () => activeLibraryItems.filter(isChainItem),
    [activeLibraryItems]
  );

  // Tag counts across prompt/chain library for Filter popover
  const libraryTagsWithCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of activeLibraryItems) {
      for (const raw of item.tags) {
        const norm = normalizeTagName(raw);
        if (!norm) continue;
        counts.set(norm, (counts.get(norm) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => a.tag.localeCompare(b.tag));
  }, [activeLibraryItems]);

  // Filtered + sorted list
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeLibraryItems.filter((item) => {
      if (kindFilter !== 'all' && item.type !== kindFilter) return false;

      if (pinnedOnly) {
        if (!isPromptItem(item) || !item.data.pinned) return false;
      }

      if (categoryFilter !== 'all') {
        if (!isPromptItem(item) || item.data.category !== categoryFilter) {
          return false;
        }
      }

      if (tagFilter) {
        const hasTag = item.tags.some((t) => normalizeTagName(t) === tagFilter);
        if (!hasTag) return false;
      }

      if (!q) return true;
      const inTitle = item.title.toLowerCase().includes(q);
      const inBody = item.body.toLowerCase().includes(q);
      const inTags = item.tags.some((t) => t.toLowerCase().includes(q));
      const inUsageNote =
        isPromptItem(item) &&
        item.data.usageNote?.toLowerCase().includes(q);
      return inTitle || inBody || inTags || inUsageNote;
    });
  }, [
    activeLibraryItems,
    kindFilter,
    pinnedOnly,
    categoryFilter,
    tagFilter,
    searchQuery,
  ]);

  const sortItems = useCallback(
    (list: WorkspaceItem[]) => {
      return [...list].sort((a, b) => {
        if (sortMode === 'az') {
          return a.title.localeCompare(b.title);
        }
        if (sortMode === 'most-used') {
          const aCount = isPromptItem(a) ? a.data.useCount ?? 0 : -1;
          const bCount = isPromptItem(b) ? b.data.useCount ?? 0 : -1;
          if (bCount !== aCount) return bCount - aCount;
          return b.updatedAt - a.updatedAt;
        }
        // recent
        return b.updatedAt - a.updatedAt;
      });
    },
    [sortMode]
  );

  const pinnedItems = useMemo(
    () =>
      sortItems(
        filteredItems.filter((item) => isPromptItem(item) && item.data.pinned)
      ),
    [filteredItems, sortItems]
  );

  const unpinnedItems = useMemo(
    () =>
      sortItems(
        filteredItems.filter(
          (item) => !(isPromptItem(item) && item.data.pinned)
        )
      ),
    [filteredItems, sortItems]
  );

  const orderedVisibleItems = useMemo(
    () => [...pinnedItems, ...unpinnedItems],
    [pinnedItems, unpinnedItems]
  );

  const [isWideViewport, setIsWideViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 700 : true
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 700px)');
    setIsWideViewport(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setIsWideViewport(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const selectedItem = useMemo(() => {
    if (selectedItemId) {
      const found = activeLibraryItems.find((i) => i.id === selectedItemId);
      if (found) return found;
    }
    return isWideViewport ? orderedVisibleItems[0] ?? null : null;
  }, [activeLibraryItems, isWideViewport, orderedVisibleItems, selectedItemId]);

  const createNewPrompt = useCallback(() => {
    const defaultCat =
      categoryFilter !== 'all'
        ? categoryFilter
        : categories[0] ?? 'Other';
    const created = createBlankPromptItem(defaultCat);
    onUpsertItem(created);
    onSelectItemId(created.id);
    setChainRunActive(false);
    window.setTimeout(() => titleInputRef.current?.focus(), 30);
  }, [categories, categoryFilter, onSelectItemId, onUpsertItem]);

  const createNewChain = useCallback(() => {
    const created = createBlankChainItem('Untitled chain');
    onUpsertItem(created);
    onSelectItemId(created.id);
    setChainRunActive(false);
    window.setTimeout(() => titleInputRef.current?.focus(), 30);
  }, [onSelectItemId, onUpsertItem]);

  // Triggered when user presses N in App.tsx while in Prompts room
  useEffect(() => {
    if (newPromptSignal !== lastNewSignalRef.current) {
      lastNewSignalRef.current = newPromptSignal;
      createNewPrompt();
    }
  }, [createNewPrompt, newPromptSignal]);

  // Outside click handlers for popovers
  useEffect(() => {
    if (!filterOpen && !importExportOpen && !itemMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (filterRef.current && !filterRef.current.contains(target)) {
        setFilterOpen(false);
      }
      if (ioRef.current && !ioRef.current.contains(target)) {
        setImportExportOpen(false);
      }
      if (itemMenuRef.current && !itemMenuRef.current.contains(target)) {
        setItemMenuOpen(false);
        setConfirmDeleteForever(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [filterOpen, importExportOpen, itemMenuOpen]);

  // Keyboard navigation inside Prompts room: / focuses search, ArrowUp/Down moves, Enter opens
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (pasteModalOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setPasteModalOpen(false);
        }
        return;
      }

      if (isTyping) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'ArrowDown') {
        if (orderedVisibleItems.length === 0) return;
        e.preventDefault();
        setKeyboardCursorIndex((idx) =>
          Math.min(orderedVisibleItems.length - 1, idx + 1)
        );
      } else if (e.key === 'ArrowUp') {
        if (orderedVisibleItems.length === 0) return;
        e.preventDefault();
        setKeyboardCursorIndex((idx) => Math.max(0, idx - 1));
      } else if (e.key === 'Enter') {
        const candidate = orderedVisibleItems[keyboardCursorIndex];
        if (candidate) {
          e.preventDefault();
          onSelectItemId(candidate.id);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    keyboardCursorIndex,
    onSelectItemId,
    orderedVisibleItems,
    pasteModalOpen,
  ]);

  // Keep cursor index clamped
  useEffect(() => {
    if (keyboardCursorIndex >= orderedVisibleItems.length) {
      setKeyboardCursorIndex(Math.max(0, orderedVisibleItems.length - 1));
    }
  }, [keyboardCursorIndex, orderedVisibleItems.length]);

  // Sync variable inputs & version list when switching selected item
  useEffect(() => {
    setItemMenuOpen(false);
    setConfirmDeleteForever(false);
    setActiveDiffVersionId(null);
    setVersionNote('');
    setTagInput('');
    setLinkQuery('');
    setCopiedPrompt(false);
    setChainRunActive(false);
    setChainRunStepIdx(0);

    if (!selectedItem) {
      setVersions([]);
      setVarValues({});
      return;
    }

    if (isPromptItem(selectedItem)) {
      setVarValues(
        getInitialVariableValues(
          selectedItem.body,
          selectedItem.data.variablePrefs
        )
      );
      let active = true;
      void onLoadVersions(selectedItem.id).then((list) => {
        if (active) setVersions(list);
      });
      return () => {
        active = false;
      };
    } else {
      setVersions([]);
      setVarValues({});
    }
  }, [onLoadVersions, selectedItem?.id]);

  // Ensure newly typed {{variables}} retain remembered prefs or initialize blank
  const detectedVars = useMemo(
    () =>
      selectedItem && isPromptItem(selectedItem)
        ? extractPromptVariables(selectedItem.body)
        : [],
    [selectedItem]
  );

  useEffect(() => {
    if (!selectedItem || !isPromptItem(selectedItem)) return;
    setVarValues((prev) => {
      const next: Record<string, string> = { ...prev };
      let changed = false;
      for (const v of detectedVars) {
        if (next[v] === undefined) {
          const pref = selectedItem.data.variablePrefs?.[v];
          next[v] = pref?.remember && pref.value ? pref.value : '';
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [detectedVars, selectedItem]);

  const filledPromptPreview = useMemo(() => {
    if (!selectedItem || !isPromptItem(selectedItem)) return '';
    return fillPromptText(
      selectedItem.body,
      varValues,
      selectedItem.data.variablePrefs
    );
  }, [selectedItem, varValues]);

  // Tag suggestions from shared workspace tags
  const tagSuggestions = useMemo(() => {
    if (!selectedItem) return [];
    const existing = new Set(selectedItem.tags.map((t) => normalizeTagName(t)));
    const q = normalizeTagName(tagInput);
    return allWorkspaceTags
      .filter((t) => !existing.has(t) && (!q || t.includes(q)))
      .slice(0, 8);
  }, [allWorkspaceTags, selectedItem, tagInput]);

  // Link picker matches
  const linkPickerMatches = useMemo(() => {
    if (!selectedItem) return [];
    const q = linkQuery.trim().toLowerCase();
    if (!q) return [];
    const already = new Set(selectedItem.links);
    return allItems
      .filter(
        (i) =>
          i.archivedAt === null &&
          i.id !== selectedItem.id &&
          !already.has(i.id) &&
          (i.title.toLowerCase().includes(q) ||
            i.tags.some((t) => t.toLowerCase().includes(q)))
      )
      .slice(0, 10);
  }, [allItems, linkQuery, selectedItem]);

  const outgoingLinks = useMemo(
    () => (selectedItem ? getOutgoingLinks(selectedItem, allItems) : []),
    [allItems, selectedItem]
  );

  const incomingBacklinks = useMemo(
    () => (selectedItem ? getIncomingBacklinks(selectedItem.id, allItems) : []),
    [allItems, selectedItem]
  );

  // Handlers for updating selected prompt
  const updateSelectedPrompt = useCallback(
    (
      updater: (
        prev: WorkspaceItem<PromptItemData>
      ) => WorkspaceItem<PromptItemData>
    ) => {
      if (!selectedItem || !isPromptItem(selectedItem)) return;
      const updated = updater(selectedItem);
      onUpsertItem({
        ...updated,
        updatedAt: Date.now(),
      });
    },
    [onUpsertItem, selectedItem]
  );

  const updateSelectedChain = useCallback(
    (
      updater: (
        prev: WorkspaceItem<ChainItemData>
      ) => WorkspaceItem<ChainItemData>
    ) => {
      if (!selectedItem || !isChainItem(selectedItem)) return;
      const updated = updater(selectedItem);
      onUpsertItem({
        ...updated,
        links: Array.from(new Set(updated.data.promptIds)),
        updatedAt: Date.now(),
      });
    },
    [onUpsertItem, selectedItem]
  );

  const handleCopyPrompt = async () => {
    if (!selectedItem || !isPromptItem(selectedItem)) return;
    const textToCopy = filledPromptPreview;
    await copyTextToClipboard(textToCopy);
    onRecordPromptUse(selectedItem.id);
    setCopiedPrompt(true);
    window.setTimeout(() => setCopiedPrompt(false), 2000);
  };

  const handleSaveSnapshot = async () => {
    if (!selectedItem || !isPromptItem(selectedItem)) return;
    setSavingVersion(true);
    try {
      const created = await onSaveVersion(selectedItem, versionNote);
      setVersions((prev) => [created, ...prev]);
      setVersionNote('');
      onNotify('Version saved', `Saved snapshot for "${selectedItem.title}".`);
    } finally {
      setSavingVersion(false);
    }
  };

  const handleRestoreVersion = async (version: ItemVersion) => {
    if (!selectedItem || !isPromptItem(selectedItem)) return;
    try {
      const savedBefore = await onSaveVersion(selectedItem, 'Before restore');
      setVersions((prev) => [savedBefore, ...prev]);
    } catch {
      // Proceed even if pre-restore snapshot cannot be written
    }
    const snap = version.snapshot as WorkspaceItem<PromptItemData>;
    updateSelectedPrompt((prev) => ({
      ...prev,
      title: snap.title ?? prev.title,
      body: snap.body ?? prev.body,
      data: {
        ...prev.data,
        usageNote: snap.data?.usageNote ?? prev.data.usageNote,
      },
    }));
    setActiveDiffVersionId(null);
    onNotify('Version restored', 'Replaced current prompt text from snapshot.');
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

  const handleRemoveTag = (tagToRemove: string) => {
    if (!selectedItem) return;
    onUpsertItem({
      ...selectedItem,
      tags: selectedItem.tags.filter((t) => t !== tagToRemove),
      updatedAt: Date.now(),
    });
  };

  const handleAddTextExample = () => {
    if (!selectedItem || !isPromptItem(selectedItem) || !newExampleText.trim()) {
      return;
    }
    const ex: PromptExample = {
      id: `ex-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 5)}`,
      kind: 'text',
      content: newExampleText.trim(),
      note: newExampleNote.trim(),
      createdAt: Date.now(),
    };
    updateSelectedPrompt((prev) => ({
      ...prev,
      data: {
        ...prev.data,
        examples: [...(prev.data.examples ?? []), ex],
      },
    }));
    setNewExampleText('');
    setNewExampleNote('');
  };

  const handleUploadImageExample = async (file: File) => {
    if (!selectedItem || !isPromptItem(selectedItem)) return;
    setUploadingExample(true);
    try {
      const saved = await saveImage({
        file,
        ownerItemId: selectedItem.id,
        name: file.name,
        uid,
      });
      const ex: PromptExample = {
        id: `ex-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 5)}`,
        kind: 'image',
        content: saved.ref,
        note: newExampleNote.trim(),
        createdAt: Date.now(),
      };
      updateSelectedPrompt((prev) => ({
        ...prev,
        data: {
          ...prev.data,
          examples: [...(prev.data.examples ?? []), ex],
        },
      }));
      setNewExampleNote('');
    } catch (err) {
      onNotify(
        'Image upload failed',
        err instanceof Error ? err.message : 'Could not upload example image.'
      );
    } finally {
      setUploadingExample(false);
    }
  };

  const handleExportAllMarkdown = () => {
    const md = promptsToMarkdown(activePrompts);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `atelier-prompts-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setImportExportOpen(false);
    onNotify(
      'Exported Markdown',
      `Downloaded ${activePrompts.length} ${
        activePrompts.length === 1 ? 'prompt' : 'prompts'
      }.`
    );
  };

  const handleExportSingleMarkdown = (prompt: WorkspaceItem<PromptItemData>) => {
    const md = promptToMarkdown(prompt);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeFilename(prompt.title)}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setItemMenuOpen(false);
    onNotify('Exported prompt', `Downloaded "${prompt.title}" as Markdown.`);
  };

  const handleExportAllJson = async () => {
    const payload = await buildPromptsExport(uid, activePrompts, categories);
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `atelier-prompts-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setImportExportOpen(false);
    onNotify(
      'Exported JSON',
      `Saved ${activePrompts.length} prompts with versions and files.`
    );
  };

  const handleImportJsonFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const existingTitles = activeLibraryItems.map((i) => i.title);
      const res = validatePromptsJsonImport(
        parsed,
        existingTitles,
        categories[0] ?? 'Other'
      );
      if (!res.valid) {
        onNotify('Import failed', res.error);
        return;
      }
      const incomingAll = [...res.prompts, ...res.chains];
      await onImportPrompts(incomingAll, res.versions, res.files);
      if (incomingAll[0]) {
        onSelectItemId(incomingAll[0].id);
      }
      setImportExportOpen(false);
      onNotify(
        'Prompts imported',
        `Added ${incomingAll.length} ${
          incomingAll.length === 1 ? 'item' : 'items'
        } without overwriting existing titles.`
      );
    } catch {
      onNotify('Import failed', 'Could not parse the selected JSON file.');
    }
  };

  const handlePasteImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteText.trim()) return;
    const existingTitles = activeLibraryItems.map((i) => i.title);
    const created = parsePastedPlainTextToPrompt(
      pasteText,
      pasteCategory || categories[0] || 'Other',
      existingTitles
    );
    await onImportPrompts([created]);
    onSelectItemId(created.id);
    setPasteText('');
    setPasteModalOpen(false);
    onNotify('Prompt imported', `Added "${created.title}".`);
  };

  // Chain resolved steps
  const chainSteps = useMemo(() => {
    if (!selectedItem || !isChainItem(selectedItem)) return [];
    const promptMap = new Map(activePrompts.map((p) => [p.id, p]));
    return selectedItem.data.promptIds
      .map((pid) => promptMap.get(pid))
      .filter((p): p is WorkspaceItem<PromptItemData> => Boolean(p));
  }, [activePrompts, selectedItem]);

  const currentRunPrompt = chainSteps[chainRunStepIdx] ?? null;
  const currentRunFilled = useMemo(() => {
    if (!currentRunPrompt) return '';
    return fillPromptText(
      currentRunPrompt.body,
      chainRunVarValues,
      currentRunPrompt.data.variablePrefs
    );
  }, [chainRunVarValues, currentRunPrompt]);

  useEffect(() => {
    if (!chainRunActive || !currentRunPrompt) return;
    setChainRunVarValues(
      getInitialVariableValues(
        currentRunPrompt.body,
        currentRunPrompt.data.variablePrefs
      )
    );
    setChainRunCopied(false);
  }, [chainRunActive, chainRunStepIdx, currentRunPrompt?.id]);

  const hasListFilters =
    kindFilter !== 'all' ||
    categoryFilter !== 'all' ||
    Boolean(tagFilter) ||
    pinnedOnly ||
    Boolean(searchQuery.trim());

  const showMobileDetail = Boolean(selectedItemId && selectedItem);

  const renderRow = (item: WorkspaceItem, idx: number) => {
    const isSelected = selectedItem?.id === item.id;
    const isCursor = keyboardCursorIndex === idx;
    const promptItem = isPromptItem(item);

    return (
      <div
        key={item.id}
        className={`group flex items-start justify-between gap-2 px-3 py-2.5 border-b border-[var(--border-hairline)] transition-colors ${
          isSelected
            ? 'bg-[var(--bg-subtle)]'
            : isCursor
            ? 'bg-[var(--bg-subtle)]/50'
            : 'hover:bg-[var(--bg-subtle)]/40'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            setKeyboardCursorIndex(idx);
            onSelectItemId(item.id);
          }}
          className="flex-1 min-w-0 text-left cursor-pointer"
        >
          <div className="text-[14px] font-medium text-[var(--text-primary)] truncate">
            {item.title || (promptItem ? 'Untitled prompt' : 'Untitled chain')}
          </div>
          <div className="text-[12px] text-[var(--text-secondary)] truncate mt-0.5 tabular-nums">
            {promptItem ? (
              <>
                {item.data.category || 'Other'} ·{' '}
                {item.data.useCount > 0
                  ? `used ${item.data.useCount} ${
                      item.data.useCount === 1 ? 'time' : 'times'
                    }`
                  : 'never used'}
              </>
            ) : (
              <>
                Chain · {(item.data as ChainItemData).promptIds.length}{' '}
                {(item.data as ChainItemData).promptIds.length === 1
                  ? 'step'
                  : 'steps'}
              </>
            )}
            {unsyncedItemIds?.has(item.id) && ' · Not synced yet'}
          </div>
        </button>

        {promptItem && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onUpsertItem({
                ...item,
                updatedAt: Date.now(),
                data: {
                  ...item.data,
                  pinned: !item.data.pinned,
                },
              });
            }}
            aria-pressed={item.data.pinned}
            className={`shrink-0 text-[11px] px-1.5 py-0.5 rounded-[4px] cursor-pointer transition-colors ${
              item.data.pinned
                ? 'text-[var(--text-primary)] font-medium'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100'
            }`}
          >
            {item.data.pinned ? 'Pinned' : 'Pin'}
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="w-full min-h-[calc(100dvh-56px)] flex flex-col min-[700px]:flex-row min-w-0">
      {/* Left Pane: Prompt & Chain List */}
      <aside
        aria-label="Prompts list"
        className={`${
          showMobileDetail ? 'hidden min-[700px]:flex' : 'flex'
        } flex-col w-full min-[700px]:w-[256px] lg:w-[320px] shrink-0 border-b min-[700px]:border-b-0 min-[700px]:border-r border-[var(--border-hairline)] bg-[var(--bg-page)] min-w-0`}
      >
        {/* Top Action Header */}
        <div className="p-3 border-b border-[var(--border-hairline)] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-tap-target
              onClick={createNewPrompt}
              className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>New prompt</span>
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={createNewChain}
                className="px-2 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                + Chain
              </button>

              <div className="relative" ref={ioRef}>
                <button
                  type="button"
                  onClick={() => setImportExportOpen((prev) => !prev)}
                  aria-label="Import or export prompts"
                  aria-expanded={importExportOpen}
                  title="Import / Export"
                  className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
                </button>

                {importExportOpen && (
                  <div className="absolute right-0 top-9 z-40 w-56 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]">
                    <button
                      type="button"
                      onClick={() => {
                        setImportExportOpen(false);
                        setPasteCategory(categories[0] ?? 'Other');
                        setPasteModalOpen(true);
                      }}
                      className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Paste plain text...
                    </button>
                    <button
                      type="button"
                      onClick={() => jsonImportRef.current?.click()}
                      className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center gap-2 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>Import JSON file</span>
                    </button>
                    <div className="my-1 border-t border-[var(--border-hairline)]" />
                    <button
                      type="button"
                      onClick={handleExportAllMarkdown}
                      className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center gap-2 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>Export all as Markdown</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportAllJson()}
                      className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center gap-2 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>Export all as JSON</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          <input
            ref={jsonImportRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportJsonFile(f);
              e.target.value = '';
            }}
            className="hidden"
          />

          {/* Search input inside titles, prompt text, tags */}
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
              placeholder="Search prompts or #tags"
              aria-label="Search prompts"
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

          {/* Sort + Filter bar */}
          <div className="flex items-center justify-between gap-2">
            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as PromptSortMode)}
              aria-label="Sort prompts"
              className="rounded-[6px] px-2 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
            >
              <option value="recent">Recent</option>
              <option value="most-used">Most used</option>
              <option value="az">A to Z</option>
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
                {(kindFilter !== 'all' ||
                  categoryFilter !== 'all' ||
                  tagFilter ||
                  pinnedOnly) && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-primary)]" />
                )}
              </button>

              {filterOpen && (
                <div className="absolute right-0 top-9 z-40 w-64 max-w-[calc(100vw-32px)] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] p-3 space-y-3 text-[12px]">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[var(--text-primary)]">
                      Filters
                    </span>
                    {(kindFilter !== 'all' ||
                      categoryFilter !== 'all' ||
                      tagFilter ||
                      pinnedOnly) && (
                      <button
                        type="button"
                        onClick={() => {
                          setKindFilter('all');
                          setCategoryFilter('all');
                          setTagFilter(null);
                          setPinnedOnly(false);
                        }}
                        className="text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                      >
                        Clear all
                      </button>
                    )}
                  </div>

                  {activeChains.length > 0 && (
                    <div>
                      <span className="block text-[var(--text-secondary)] mb-1">
                        Type
                      </span>
                      <div className="flex gap-2">
                        {(
                          [
                            { id: 'all', label: 'All' },
                            { id: 'prompt', label: 'Prompts' },
                            { id: 'chain', label: 'Chains' },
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
                  )}

                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1">
                      Category
                    </label>
                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value)}
                      className="w-full rounded-[6px] px-2 py-1.5 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    >
                      <option value="all">All categories</option>
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <span className="block text-[var(--text-secondary)] mb-1">
                      Tag
                    </span>
                    <div className="max-h-36 overflow-y-auto kanban-scroll border border-[var(--border-hairline)] rounded-[6px] divide-y divide-[var(--border-hairline)]">
                      <button
                        type="button"
                        onClick={() => setTagFilter(null)}
                        className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between hover:bg-[var(--bg-subtle)] cursor-pointer ${
                          tagFilter === null
                            ? 'font-medium text-[var(--text-primary)]'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        <span>All tags</span>
                        <span className="tabular-nums">
                          {activeLibraryItems.length}
                        </span>
                      </button>
                      {libraryTagsWithCounts.map(({ tag, count }) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() =>
                            setTagFilter(tagFilter === tag ? null : tag)
                          }
                          className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between hover:bg-[var(--bg-subtle)] cursor-pointer ${
                            tagFilter === tag
                              ? 'font-medium text-[var(--text-primary)]'
                              : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          <span className="truncate">#{tag}</span>
                          <span className="tabular-nums shrink-0">{count}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="flex items-center justify-between text-[var(--text-primary)] pt-0.5 cursor-pointer">
                    <span>Pinned only</span>
                    <input
                      type="checkbox"
                      checked={pinnedOnly}
                      onChange={(e) => setPinnedOnly(e.target.checked)}
                      className="accent-[var(--text-primary)] w-4 h-4 cursor-pointer"
                    />
                  </label>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* List Rows */}
        <div className="flex-1 overflow-y-auto kanban-scroll">
          {activeLibraryItems.length === 0 ? (
            <div className="p-6 text-center space-y-3">
              <p className="text-[13px] text-[var(--text-secondary)]">
                No prompts yet. Add the first one.
              </p>
              <button
                type="button"
                onClick={createNewPrompt}
                className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-primary)] cursor-pointer"
              >
                New prompt
              </button>
            </div>
          ) : orderedVisibleItems.length === 0 ? (
            <div className="p-6 text-center space-y-2">
              <p className="text-[13px] text-[var(--text-secondary)]">
                No matching prompts.
              </p>
              {hasListFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setKindFilter('all');
                    setCategoryFilter('all');
                    setTagFilter(null);
                    setPinnedOnly(false);
                  }}
                  className="text-[12px] text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <div>
              {pinnedItems.length > 0 && (
                <div>
                  <div className="px-3 py-1.5 text-[11px] font-medium text-[var(--text-muted)] border-b border-[var(--border-hairline)]">
                    Pinned
                  </div>
                  {pinnedItems.map((item, idx) => renderRow(item, idx))}
                </div>
              )}
              {unpinnedItems.length > 0 && (
                <div>
                  {pinnedItems.length > 0 && (
                    <div className="px-3 py-1.5 text-[11px] font-medium text-[var(--text-muted)] border-b border-[var(--border-hairline)]">
                      All
                    </div>
                  )}
                  {unpinnedItems.map((item, idx) =>
                    renderRow(item, pinnedItems.length + idx)
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Right Pane: Prompt or Chain Detail */}
      <section
        aria-label="Prompt editor"
        className={`${
          !showMobileDetail ? 'hidden min-[700px]:block' : 'block'
        } flex-1 min-w-0 bg-[var(--bg-page)]`}
      >
        {!selectedItem ? (
          <div className="p-8 min-[700px]:p-12 max-w-xl mx-auto text-center space-y-3">
            <p className="text-[14px] text-[var(--text-secondary)]">
              No prompts yet. Add the first one.
            </p>
            <button
              type="button"
              onClick={createNewPrompt}
              className="px-3.5 py-2 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
            >
              New prompt
            </button>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto px-4 sm:px-8 py-5 sm:py-7 space-y-6 min-w-0">
            {/* Phone back arrow */}
            <div className="min-[700px]:hidden">
              <button
                type="button"
                data-tap-target
                onClick={() => onSelectItemId(null)}
                className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                <span>Prompts</span>
              </button>
            </div>

            {/* Header: Title + Pin + ... Menu */}
            <div className="flex items-start justify-between gap-3">
              <input
                ref={titleInputRef}
                type="text"
                value={selectedItem.title}
                onChange={(e) =>
                  onUpsertItem({
                    ...selectedItem,
                    title: e.target.value,
                    updatedAt: Date.now(),
                  })
                }
                placeholder={
                  isPromptItem(selectedItem) ? 'Prompt title' : 'Chain title'
                }
                aria-label="Title"
                className="flex-1 min-w-0 bg-transparent text-[20px] sm:text-[22px] font-medium tracking-tight text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none border-b border-transparent focus:border-[var(--border-hairline)] pb-1"
              />

              <div className="flex items-center gap-2 shrink-0">
                {isPromptItem(selectedItem) && (
                  <button
                    type="button"
                    onClick={() =>
                      updateSelectedPrompt((prev) => ({
                        ...prev,
                        data: { ...prev.data, pinned: !prev.data.pinned },
                      }))
                    }
                    aria-pressed={selectedItem.data.pinned}
                    className={`px-2.5 py-1.5 rounded-[6px] border text-[12px] cursor-pointer transition-colors ${
                      selectedItem.data.pinned
                        ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                        : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {selectedItem.data.pinned ? 'Pinned' : 'Pin'}
                  </button>
                )}

                <div className="relative" ref={itemMenuRef}>
                  <button
                    type="button"
                    data-tap-target
                    onClick={() => {
                      setItemMenuOpen((prev) => !prev);
                      setConfirmDeleteForever(false);
                    }}
                    aria-label="Item actions"
                    aria-expanded={itemMenuOpen}
                    className="p-2 rounded-[6px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                  >
                    <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
                  </button>

                  {itemMenuOpen && (
                    <div className="absolute right-0 top-10 z-40 w-60 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]">
                      <button
                        type="button"
                        onClick={() => {
                          const copy = onDuplicateItem(selectedItem);
                          onSelectItemId(copy.id);
                          setItemMenuOpen(false);
                        }}
                        className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        Duplicate
                      </button>

                      {isPromptItem(selectedItem) && (
                        <button
                          type="button"
                          onClick={() =>
                            handleExportSingleMarkdown(selectedItem)
                          }
                          className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          Export this prompt as Markdown
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setItemMenuOpen(false);
                          onArchiveItem(selectedItem.id);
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
                            Permanently delete this item?
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setItemMenuOpen(false);
                                setConfirmDeleteForever(false);
                                onDeleteForeverItem(selectedItem.id);
                                onSelectItemId(null);
                              }}
                              className="px-2.5 py-1 rounded-[4px] text-[12px] font-medium bg-[var(--accent)] text-[var(--accent-contrast)] cursor-pointer"
                            >
                              Confirm delete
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

            {isPromptItem(selectedItem) ? (
              <>
                {/* Category + Usage + When to use */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
                  <div>
                    <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                      Category
                    </label>
                    <select
                      value={selectedItem.data.category || 'Other'}
                      onChange={(e) =>
                        updateSelectedPrompt((prev) => ({
                          ...prev,
                          data: { ...prev.data, category: e.target.value },
                        }))
                      }
                      aria-label="Category"
                      className="w-full rounded-[6px] px-3 py-1.5 bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
                    >
                      {Array.from(
                        new Set([
                          ...categories,
                          selectedItem.data.category || 'Other',
                        ])
                      ).map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                      When to use
                    </label>
                    <input
                      type="text"
                      value={selectedItem.data.usageNote ?? ''}
                      onChange={(e) =>
                        updateSelectedPrompt((prev) => ({
                          ...prev,
                          data: { ...prev.data, usageNote: e.target.value },
                        }))
                      }
                      placeholder="Short note on when this prompt works best"
                      className="w-full rounded-[6px] px-3 py-1.5 bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Plain-text Tags (shared tags, no pills/colours) */}
                <div className="space-y-1.5">
                  <label className="block text-[12px] text-[var(--text-secondary)]">
                    Tags
                  </label>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
                    {selectedItem.tags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 text-[var(--text-secondary)]"
                      >
                        <span>#{normalizeTagName(tag)}</span>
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
                        className="w-36 bg-transparent border-b border-transparent focus:border-[var(--border-strong)] py-0.5 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                      />
                      {tagInput.trim().length > 0 &&
                        tagSuggestions.length > 0 && (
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
                </div>

                {/* Prompt Text Editor with {{variable}} accent highlighting */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="text-[var(--text-secondary)]">
                      Prompt text
                    </span>
                    <span className="text-[var(--text-muted)] tabular-nums">
                      {selectedItem.data.useCount > 0
                        ? `used ${selectedItem.data.useCount} ${
                            selectedItem.data.useCount === 1 ? 'time' : 'times'
                          }`
                        : 'never used'}
                      {selectedItem.data.lastUsedAt
                        ? ` · last ${formatRelativeTime(
                            selectedItem.data.lastUsedAt
                          )}`
                        : ''}
                    </span>
                  </div>

                  <PromptVariableTextarea
                    value={selectedItem.body}
                    onChange={(nextBody) =>
                      updateSelectedPrompt((prev) => ({
                        ...prev,
                        body: nextBody,
                      }))
                    }
                    placeholder="Write your prompt. Wrap placeholders in {{variable}}."
                  />
                </div>

                {/* Variables + Live Filled Preview */}
                {detectedVars.length > 0 && (
                  <div className="space-y-4 pt-3 border-t border-[var(--border-hairline)]">
                    <div className="text-[13px] font-medium text-[var(--text-primary)]">
                      Variables
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {detectedVars.map((varName) => {
                        const pref = selectedItem.data.variablePrefs?.[varName];
                        const remember = Boolean(pref?.remember);
                        const currentVal = varValues[varName] ?? '';
                        return (
                          <div key={varName} className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <label className="text-[12px] text-[var(--text-secondary)] truncate">
                                {varName}
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  const nextRemember = !remember;
                                  updateSelectedPrompt((prev) => ({
                                    ...prev,
                                    data: {
                                      ...prev.data,
                                      variablePrefs: {
                                        ...(prev.data.variablePrefs ?? {}),
                                        [varName]: {
                                          remember: nextRemember,
                                          value: nextRemember ? currentVal : '',
                                        },
                                      },
                                    },
                                  }));
                                }}
                                aria-pressed={remember}
                                className={`text-[11px] cursor-pointer ${
                                  remember
                                    ? 'text-[var(--text-primary)] font-medium underline underline-offset-2'
                                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                {remember
                                  ? 'Remembering value'
                                  : 'Remember these values'}
                              </button>
                            </div>
                            <input
                              type="text"
                              value={currentVal}
                              onChange={(e) => {
                                const val = e.target.value;
                                setVarValues((prev) => ({
                                  ...prev,
                                  [varName]: val,
                                }));
                                if (remember) {
                                  updateSelectedPrompt((prev) => ({
                                    ...prev,
                                    data: {
                                      ...prev.data,
                                      variablePrefs: {
                                        ...(prev.data.variablePrefs ?? {}),
                                        [varName]: {
                                          remember: true,
                                          value: val,
                                        },
                                      },
                                    },
                                  }));
                                }
                              }}
                              placeholder={`Enter ${varName}`}
                              className="w-full rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                            />
                          </div>
                        );
                      })}
                    </div>

                    <div className="space-y-1.5">
                      <span className="block text-[12px] text-[var(--text-secondary)]">
                        Live preview
                      </span>
                      <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 px-3.5 py-3 text-[13px] leading-[1.6] text-[var(--text-primary)] whitespace-pre-wrap break-words">
                        {filledPromptPreview || (
                          <span className="text-[var(--text-muted)]">
                            Empty prompt
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Copy prompt + Save version bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <button
                    type="button"
                    data-tap-target
                    onClick={() => void handleCopyPrompt()}
                    className="px-4 py-2 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-2 cursor-pointer"
                  >
                    {copiedPrompt ? (
                      <>
                        <Check className="w-4 h-4" strokeWidth={1.5} />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" strokeWidth={1.5} />
                        <span>Copy prompt</span>
                      </>
                    )}
                  </button>

                  <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px] justify-end">
                    <input
                      type="text"
                      value={versionNote}
                      onChange={(e) => setVersionNote(e.target.value)}
                      placeholder="Short note (optional)"
                      aria-label="Version note"
                      className="w-full sm:w-52 rounded-[6px] px-3 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={savingVersion}
                      onClick={() => void handleSaveSnapshot()}
                      className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] cursor-pointer shrink-0"
                    >
                      Save version
                    </button>
                  </div>
                </div>

                {/* Versions List + Side-by-Side Diff */}
                <div className="pt-5 border-t border-[var(--border-hairline)] space-y-3">
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">
                    Versions ({versions.length})
                  </div>

                  {versions.length === 0 ? (
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      No saved versions yet. Use "Save version" before making major edits.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)]">
                      {versions.map((ver) => {
                        const isDiffOpen = activeDiffVersionId === ver.id;
                        const diff = isDiffOpen
                          ? diffPromptTexts(
                              ver.snapshot.body ?? '',
                              selectedItem.body ?? ''
                            )
                          : null;

                        return (
                          <div key={ver.id} className="p-3 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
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
                                  onClick={() => handleRestoreVersion(ver)}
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

                {/* Example outputs (text or image up to 1600px stored in IDB, NO ratings/scores) */}
                <div className="pt-5 border-t border-[var(--border-hairline)] space-y-3">
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">
                    Example outputs ({(selectedItem.data.examples ?? []).length})
                  </div>

                  {(selectedItem.data.examples ?? []).length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {(selectedItem.data.examples ?? []).map((ex) => (
                        <div
                          key={ex.id}
                          className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 space-y-2 flex flex-col justify-between min-w-0"
                        >
                          <div className="space-y-2 min-w-0">
                            {ex.kind === 'image' ? (
                              <BlobAwareImage
                                value={ex.content}
                                alt={ex.note || 'Prompt output example'}
                                className="w-full max-h-56 object-cover rounded-[4px] border border-[var(--border-hairline)]"
                              />
                            ) : (
                              <div className="text-[12px] leading-[1.55] text-[var(--text-primary)] whitespace-pre-wrap break-words">
                                {ex.content}
                              </div>
                            )}
                            {ex.note && (
                              <div className="text-[12px] text-[var(--text-secondary)] break-words">
                                {ex.note}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center justify-between pt-1 text-[11px] text-[var(--text-muted)]">
                            <span>{formatRelativeTime(ex.createdAt)}</span>
                            <button
                              type="button"
                              onClick={() =>
                                updateSelectedPrompt((prev) => ({
                                  ...prev,
                                  data: {
                                    ...prev.data,
                                    examples: (prev.data.examples ?? []).filter(
                                      (item) => item.id !== ex.id
                                    ),
                                  },
                                }))
                              }
                              aria-label="Remove example"
                              className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Add example form */}
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 space-y-2.5">
                    <div className="flex items-center gap-3 text-[12px]">
                      <button
                        type="button"
                        onClick={() => setNewExampleKind('text')}
                        className={`cursor-pointer ${
                          newExampleKind === 'text'
                            ? 'font-medium text-[var(--text-primary)] underline underline-offset-4'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        Add text example
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewExampleKind('image')}
                        className={`cursor-pointer ${
                          newExampleKind === 'image'
                            ? 'font-medium text-[var(--text-primary)] underline underline-offset-4'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        Add image example
                      </button>
                    </div>

                    {newExampleKind === 'text' ? (
                      <textarea
                        rows={3}
                        value={newExampleText}
                        onChange={(e) => setNewExampleText(e.target.value)}
                        placeholder="Paste an example output..."
                        className="w-full rounded-[6px] px-3 py-2 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                    ) : (
                      <div>
                        <input
                          ref={exampleImgRef}
                          type="file"
                          accept="image/*"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleUploadImageExample(f);
                            e.target.value = '';
                          }}
                          className="hidden"
                        />
                        <button
                          type="button"
                          disabled={uploadingExample}
                          onClick={() => exampleImgRef.current?.click()}
                          className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                        >
                          {uploadingExample ? 'Saving...' : 'Choose image'}
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={newExampleNote}
                        onChange={(e) => setNewExampleNote(e.target.value)}
                        placeholder="Short note (optional)"
                        className="flex-1 min-w-[160px] rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                      {newExampleKind === 'text' && (
                        <button
                          type="button"
                          disabled={!newExampleText.trim()}
                          onClick={handleAddTextExample}
                          className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                        >
                          Add example
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              /* Chain Editor & Runner */
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] text-[var(--text-secondary)]">
                    Chain · {chainSteps.length}{' '}
                    {chainSteps.length === 1 ? 'step' : 'steps'}
                  </span>
                  {chainSteps.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setChainRunStepIdx(0);
                        setChainRunActive((prev) => !prev);
                      }}
                      className="px-3.5 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>{chainRunActive ? 'Exit run' : 'Run'}</span>
                    </button>
                  )}
                </div>

                {chainRunActive && currentRunPrompt ? (
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 sm:p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)] tabular-nums">
                      <span>
                        Step {chainRunStepIdx + 1} of {chainSteps.length}
                      </span>
                      <span>{currentRunPrompt.data.category || 'Other'}</span>
                    </div>

                    <h2 className="text-[17px] font-medium text-[var(--text-primary)]">
                      {currentRunPrompt.title}
                    </h2>

                    {extractPromptVariables(currentRunPrompt.body).length >
                      0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        {extractPromptVariables(currentRunPrompt.body).map(
                          (varName) => (
                            <div key={varName}>
                              <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                                {varName}
                              </label>
                              <input
                                type="text"
                                value={chainRunVarValues[varName] ?? ''}
                                onChange={(e) =>
                                  setChainRunVarValues((prev) => ({
                                    ...prev,
                                    [varName]: e.target.value,
                                  }))
                                }
                                placeholder={`Enter ${varName}`}
                                className="w-full rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                              />
                            </div>
                          )
                        )}
                      </div>
                    )}

                    <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3.5 py-3 text-[13px] leading-[1.6] text-[var(--text-primary)] whitespace-pre-wrap break-words">
                      {currentRunFilled}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          void copyTextToClipboard(currentRunFilled);
                          onRecordPromptUse(currentRunPrompt.id);
                          setChainRunCopied(true);
                          window.setTimeout(
                            () => setChainRunCopied(false),
                            2000
                          );
                        }}
                        className="px-4 py-2 rounded-[6px] border border-[var(--border-strong)] text-[13px] font-medium text-[var(--text-primary)] inline-flex items-center gap-2 cursor-pointer"
                      >
                        {chainRunCopied ? (
                          <>
                            <Check className="w-4 h-4" strokeWidth={1.5} />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-4 h-4" strokeWidth={1.5} />
                            <span>Copy</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (chainRunStepIdx + 1 < chainSteps.length) {
                            setChainRunStepIdx((i) => i + 1);
                          } else {
                            setChainRunActive(false);
                            onNotify(
                              'Chain completed',
                              `Finished all ${chainSteps.length} steps.`
                            );
                          }
                        }}
                        className="px-4 py-2 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
                      >
                        {chainRunStepIdx + 1 < chainSteps.length
                          ? 'Done, next step'
                          : 'Done'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                        Notes
                      </label>
                      <textarea
                        rows={2}
                        value={(selectedItem.data as ChainItemData).description ?? ''}
                        onChange={(e) =>
                          updateSelectedChain((prev) => ({
                            ...prev,
                            data: { ...prev.data, description: e.target.value },
                          }))
                        }
                        placeholder="Describe this prompt workflow..."
                        className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                    </div>

                    <div className="space-y-2">
                      <div className="text-[13px] font-medium text-[var(--text-primary)]">
                        Steps
                      </div>
                      {chainSteps.length === 0 ? (
                        <p className="text-[12px] text-[var(--text-secondary)]">
                          No prompts in this chain yet. Add one below.
                        </p>
                      ) : (
                        <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)]">
                          {chainSteps.map((stepPrompt, idx) => (
                            <div
                              key={`${stepPrompt.id}-${idx}`}
                              className="px-3 py-2.5 flex items-center justify-between gap-2 text-[13px]"
                            >
                              <button
                                type="button"
                                onClick={() => onSelectItemId(stepPrompt.id)}
                                className="flex-1 min-w-0 text-left cursor-pointer"
                              >
                                <span className="text-[var(--text-muted)] tabular-nums mr-2">
                                  {idx + 1}.
                                </span>
                                <span className="font-medium text-[var(--text-primary)] hover:underline">
                                  {stepPrompt.title}
                                </span>
                              </button>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() =>
                                    updateSelectedChain((prev) => {
                                      const ids = [...prev.data.promptIds];
                                      [ids[idx - 1], ids[idx]] = [
                                        ids[idx],
                                        ids[idx - 1],
                                      ];
                                      return {
                                        ...prev,
                                        data: { ...prev.data, promptIds: ids },
                                      };
                                    })
                                  }
                                  aria-label="Move step up"
                                  className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" strokeWidth={1.5} />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === chainSteps.length - 1}
                                  onClick={() =>
                                    updateSelectedChain((prev) => {
                                      const ids = [...prev.data.promptIds];
                                      [ids[idx + 1], ids[idx]] = [
                                        ids[idx],
                                        ids[idx + 1],
                                      ];
                                      return {
                                        ...prev,
                                        data: { ...prev.data, promptIds: ids },
                                      };
                                    })
                                  }
                                  aria-label="Move step down"
                                  className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateSelectedChain((prev) => {
                                      const ids = prev.data.promptIds.filter(
                                        (_, i) => i !== idx
                                      );
                                      return {
                                        ...prev,
                                        data: { ...prev.data, promptIds: ids },
                                      };
                                    })
                                  }
                                  aria-label="Remove step"
                                  className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Add step picker */}
                      <div className="space-y-1.5 pt-1">
                        <input
                          type="text"
                          value={chainPromptSearch}
                          onChange={(e) => setChainPromptSearch(e.target.value)}
                          placeholder="Add prompt step by title..."
                          aria-label="Add prompt step"
                          className="w-full rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                        />
                        {chainPromptSearch.trim().length > 0 && (
                          <div className="max-h-40 overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] divide-y divide-[var(--border-hairline)]">
                            {activePrompts
                              .filter((p) =>
                                p.title
                                  .toLowerCase()
                                  .includes(chainPromptSearch.trim().toLowerCase())
                              )
                              .slice(0, 8)
                              .map((p) => (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => {
                                    updateSelectedChain((prev) => ({
                                      ...prev,
                                      data: {
                                        ...prev.data,
                                        promptIds: [
                                          ...prev.data.promptIds,
                                          p.id,
                                        ],
                                      },
                                    }));
                                    setChainPromptSearch('');
                                  }}
                                  className="w-full text-left px-3 py-2 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                                >
                                  <span className="truncate">{p.title}</span>
                                  <span className="text-[11px] text-[var(--text-secondary)] shrink-0">
                                    {p.data.category || 'Other'}
                                  </span>
                                </button>
                              ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Shared Item Links & Linked from (Cards, Prompts, Chains) */}
            <div className="pt-5 border-t border-[var(--border-hairline)] space-y-4">
              <div className="space-y-2">
                <label className="block text-[12px] text-[var(--text-secondary)]">
                  Link to item
                </label>
                <input
                  type="text"
                  value={linkQuery}
                  onChange={(e) => setLinkQuery(e.target.value)}
                  placeholder="Link to... search cards, prompts, or chains"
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
                            onUpsertItem({
                              ...selectedItem,
                              links: Array.from(
                                new Set([...selectedItem.links, candidate.id])
                              ),
                              updatedAt: Date.now(),
                            });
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
                              onUpsertItem({
                                ...selectedItem,
                                links: selectedItem.links.filter(
                                  (id) => id !== linked.id
                                ),
                                updatedAt: Date.now(),
                              })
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

      {/* Paste Plain Text Import Dialog */}
      {pasteModalOpen && (
        <div
          onClick={() => setPasteModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/25"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handlePasteImportSubmit(e)}
            role="dialog"
            aria-label="Import plain text prompt"
            className="w-full max-w-lg rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-medium text-[var(--text-primary)]">
                Paste plain text as prompt
              </span>
              <button
                type="button"
                onClick={() => setPasteModalOpen(false)}
                aria-label="Close"
                className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
            <p className="text-[12px] text-[var(--text-secondary)]">
              The first non-empty line becomes the prompt title. Existing titles are never overwritten.
            </p>
            <div>
              <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                Category
              </label>
              <select
                value={pasteCategory}
                onChange={(e) => setPasteCategory(e.target.value)}
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              rows={7}
              autoFocus
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={'Prompt title on the first line\n\nPrompt body with {{variables}} below...'}
              className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPasteModalOpen(false)}
                className="px-3 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!pasteText.trim()}
                className="px-3.5 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-45 cursor-pointer"
              >
                Import prompt
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
