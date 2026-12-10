import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ImagePlus,
  MoreHorizontal,
  Plus,
  Search,
  X,
} from 'lucide-react';
import type {
  DeckItemData,
  ItemVersion,
  NoteItemData,
  NoteTemplateId,
  SubjectItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  countNoteWords,
  createNoteFromTemplate,
  detectWikiLinkTrigger,
  isRegularNoteItem,
  NOTE_TEMPLATES,
  renderSafeNoteMarkdown,
  type WikiLinkTrigger,
} from '../utils/creativeRoomsHelpers.ts';
import { loadImage, saveImage } from '../utils/imageStore.ts';
import {
  copyTextToClipboard,
  sanitizeFilename,
} from '../utils/promptHelpers.ts';
import {
  createBlankDeckItem,
  createFlashcard,
  isDeckItem,
  isSubjectItem,
} from '../utils/studyHelpers.ts';
import { formatRelativeTime, normalizeTagName } from '../utils/taskHelpers.ts';
import {
  getIncomingBacklinks,
  getOutgoingLinks,
  isItemArchived,
} from '../utils/workspaceData.ts';

type NoteSortMode = 'recent' | 'az';

interface NotesViewProps {
  allItems: WorkspaceItem[];
  allWorkspaceTags: string[];
  unsyncedItemIds?: Set<string>;
  selectedItemId: string | null;
  newNoteSignal?: number;
  distractionFree: boolean;
  onToggleDistractionFree: () => void;
  onSelectItemId: (id: string | null) => void;
  onUpsertItem: (item: WorkspaceItem, options?: { skipUndo?: boolean }) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onDuplicateItem: (item: WorkspaceItem) => WorkspaceItem;
  onLoadVersions: (itemId: string) => Promise<ItemVersion[]>;
  onSaveVersion: (item: WorkspaceItem, summary: string) => Promise<ItemVersion>;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
  onNotify: (title: string, summary: string) => void;
}

export function NotesView({
  allItems,
  allWorkspaceTags,
  unsyncedItemIds,
  selectedItemId,
  newNoteSignal = 0,
  distractionFree,
  onToggleDistractionFree,
  onSelectItemId,
  onUpsertItem,
  onArchiveItem,
  onDeleteForeverItem,
  onDuplicateItem,
  onLoadVersions,
  onSaveVersion,
  onOpenLinkedItem,
  onNotify,
}: NotesViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<NoteSortMode>('recent');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [mode, setMode] = useState<'write' | 'preview'>('write');

  const [itemMenuOpen, setItemMenuOpen] = useState(false);
  const [confirmDeleteForever, setConfirmDeleteForever] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [linkQuery, setLinkQuery] = useState('');
  const [versionNote, setVersionNote] = useState('');
  const [savingVersion, setSavingVersion] = useState(false);
  const [versions, setVersions] = useState<ItemVersion[]>([]);
  const [copiedVersionId, setCopiedVersionId] = useState<string | null>(null);

  const [wikiTrigger, setWikiTrigger] = useState<WikiLinkTrigger | null>(null);
  const [wikiCursorIdx, setWikiCursorIdx] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [selectedNoteText, setSelectedNoteText] = useState('');
  const [flashcardComposerOpen, setFlashcardComposerOpen] = useState(false);
  const [fcFront, setFcFront] = useState('');
  const [fcBack, setFcBack] = useState('');
  const [fcDeckId, setFcDeckId] = useState('');
  const [fcNewDeckTitle, setFcNewDeckTitle] = useState('');
  const [fcNewDeckSubjectId, setFcNewDeckSubjectId] = useState('');

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const templateMenuRef = useRef<HTMLDivElement | null>(null);
  const itemMenuRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const activeSubjects = useMemo(
    () =>
      allItems.filter(
        (i): i is WorkspaceItem<SubjectItemData> =>
          isSubjectItem(i) && !isItemArchived(i)
      ),
    [allItems]
  );

  const activeDecks = useMemo(
    () =>
      allItems.filter(
        (i): i is WorkspaceItem<DeckItemData> =>
          isDeckItem(i) && !isItemArchived(i)
      ),
    [allItems]
  );

  const activeNotes = useMemo(
    () =>
      allItems.filter(
        (i): i is WorkspaceItem<NoteItemData> =>
          isRegularNoteItem(i) && !isItemArchived(i)
      ),
    [allItems]
  );

  const selectedNote = useMemo(() => {
    if (!selectedItemId) return null;
    return activeNotes.find((n) => n.id === selectedItemId) ?? null;
  }, [activeNotes, selectedItemId]);

  const noteTags = useMemo(() => {
    const set = new Set<string>();
    for (const note of activeNotes) {
      for (const raw of note.tags) {
        const norm = normalizeTagName(raw);
        if (norm) set.add(norm);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeNotes]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = activeNotes.filter((n) => {
      if (tagFilter && !n.tags.some((t) => normalizeTagName(t) === tagFilter)) {
        return false;
      }
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.body.toLowerCase().includes(q) ||
        n.tags.some((t) => normalizeTagName(t).includes(q))
      );
    });

    if (sortMode === 'az') {
      return [...list].sort((a, b) => a.title.localeCompare(b.title));
    }
    return [...list].sort((a, b) => b.updatedAt - a.updatedAt);
  }, [activeNotes, searchQuery, sortMode, tagFilter]);

  const handleCreateNote = useCallback(
    (templateId: NoteTemplateId = 'blank') => {
      const created = createNoteFromTemplate(templateId);
      onUpsertItem(created);
      onSelectItemId(created.id);
      setTemplateMenuOpen(false);
      setMode('write');
    },
    [onSelectItemId, onUpsertItem]
  );

  useEffect(() => {
    if (newNoteSignal > 0) {
      handleCreateNote('blank');
    }
  }, [newNoteSignal, handleCreateNote]);

  // Close menus on outside click
  useEffect(() => {
    if (!templateMenuOpen && !itemMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        templateMenuRef.current &&
        !templateMenuRef.current.contains(target)
      ) {
        setTemplateMenuOpen(false);
      }
      if (itemMenuRef.current && !itemMenuRef.current.contains(target)) {
        setItemMenuOpen(false);
        setConfirmDeleteForever(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [templateMenuOpen, itemMenuOpen]);

  // Load versions when selectedNote changes
  useEffect(() => {
    if (!selectedNote) {
      setVersions([]);
      return;
    }
    let active = true;
    void onLoadVersions(selectedNote.id).then((list) => {
      if (active) setVersions(list);
    });
    return () => {
      active = false;
    };
  }, [onLoadVersions, selectedNote?.id]);

  // Reset local editor popups on note change
  useEffect(() => {
    setWikiTrigger(null);
    setConfirmDeleteForever(false);
    setItemMenuOpen(false);
    setSelectedNoteText('');
    setFlashcardComposerOpen(false);
  }, [selectedItemId]);

  const syncTextareaSelection = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    if (end > start) {
      setSelectedNoteText(el.value.slice(start, end).trim());
    } else {
      setSelectedNoteText('');
    }
  }, []);

  const syncPreviewSelection = useCallback(() => {
    const container = previewRef.current;
    if (!container || typeof window === 'undefined') return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      setSelectedNoteText('');
      return;
    }
    const anchor = sel.anchorNode;
    const focus = sel.focusNode;
    if (anchor && container.contains(anchor) && focus && container.contains(focus)) {
      setSelectedNoteText(sel.toString().trim());
    }
  }, []);

  const openMakeFlashcardFromSelection = () => {
    const seedFront = selectedNoteText.trim();
    if (!seedFront) return;
    setFcFront(seedFront);
    setFcBack('');
    const linkedSubjectId = selectedNote?.links.find((lid) =>
      activeSubjects.some((s) => s.id === lid)
    );
    const matchingDeck =
      (linkedSubjectId &&
        activeDecks.find((d) => d.data?.subjectId === linkedSubjectId)) ||
      activeDecks[0];
    setFcDeckId(matchingDeck ? matchingDeck.id : '__new__');
    setFcNewDeckTitle('');
    setFcNewDeckSubjectId(linkedSubjectId || activeSubjects[0]?.id || '');
    setFlashcardComposerOpen(true);
  };

  const handleSaveFlashcardFromSelection = (e: React.FormEvent) => {
    e.preventDefault();
    const front = fcFront.trim();
    const back = fcBack.trim();
    if (!front || !back) return;
    const card = createFlashcard({ frontText: front, backText: back });

    if (fcDeckId === '__new__' || !fcDeckId) {
      const deckTitle = fcNewDeckTitle.trim() || 'Notes deck';
      const newDeck = createBlankDeckItem(deckTitle, fcNewDeckSubjectId);
      const savedDeck: WorkspaceItem<DeckItemData> = {
        ...newDeck,
        data: {
          ...newDeck.data,
          cards: [card],
        },
      };
      onUpsertItem(savedDeck);
      onNotify('Flashcard added', `Created deck "${savedDeck.title}" with 1 card.`);
    } else {
      const targetDeck = activeDecks.find((d) => d.id === fcDeckId);
      if (!targetDeck) return;
      const updatedDeck: WorkspaceItem<DeckItemData> = {
        ...targetDeck,
        updatedAt: Date.now(),
        data: {
          ...targetDeck.data,
          cards: [...(targetDeck.data?.cards ?? []), card],
        },
      };
      onUpsertItem(updatedDeck);
      onNotify('Flashcard added', `Saved to "${targetDeck.title}".`);
    }
    setFlashcardComposerOpen(false);
    setSelectedNoteText('');
    setFcFront('');
    setFcBack('');
  };

  const updateSelectedNote = useCallback(
    (updater: (prev: WorkspaceItem<NoteItemData>) => WorkspaceItem<NoteItemData>) => {
      if (!selectedNote) return;
      const updated = updater(selectedNote);
      onUpsertItem({
        ...updated,
        updatedAt: Date.now(),
      });
    },
    [onUpsertItem, selectedNote]
  );

  const tagSuggestions = useMemo(() => {
    const q = normalizeTagName(tagInput);
    if (!q || !selectedNote) return [];
    const existing = new Set(selectedNote.tags.map(normalizeTagName));
    return allWorkspaceTags
      .filter((t) => t.includes(q) && !existing.has(t))
      .slice(0, 6);
  }, [allWorkspaceTags, selectedNote, tagInput]);

  const handleAddTag = (raw: string) => {
    if (!selectedNote) return;
    const norm = normalizeTagName(raw);
    if (!norm) {
      setTagInput('');
      return;
    }
    if (!selectedNote.tags.some((t) => normalizeTagName(t) === norm)) {
      updateSelectedNote((prev) => ({
        ...prev,
        tags: [...prev.tags, norm].slice(0, 8),
      }));
    }
    setTagInput('');
  };

  // Wiki-link autocomplete matches
  const wikiMatches = useMemo(() => {
    if (!wikiTrigger || !selectedNote) return [];
    const q = wikiTrigger.query.trim().toLowerCase();
    return allItems
      .filter(
        (item) =>
          !isItemArchived(item) &&
          item.id !== selectedNote.id &&
          (!q || item.title.toLowerCase().includes(q))
      )
      .sort((a, b) => a.title.localeCompare(b.title))
      .slice(0, 8);
  }, [allItems, selectedNote, wikiTrigger]);

  useEffect(() => {
    if (wikiCursorIdx >= wikiMatches.length) {
      setWikiCursorIdx(Math.max(0, wikiMatches.length - 1));
    }
  }, [wikiCursorIdx, wikiMatches.length]);

  const handlePickWikiItem = (targetItem: WorkspaceItem) => {
    if (!selectedNote || !wikiTrigger) return;
    const body = selectedNote.body;
    const inserted = `[[${targetItem.title}]]`;
    const nextBody =
      body.slice(0, wikiTrigger.start) +
      inserted +
      body.slice(wikiTrigger.end);

    const nextLinks = Array.from(new Set([...selectedNote.links, targetItem.id]));
    updateSelectedNote((prev) => ({
      ...prev,
      body: nextBody,
      links: nextLinks,
    }));
    setWikiTrigger(null);

    const nextCursor = wikiTrigger.start + inserted.length;
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  // Insert uploaded/pasted/dropped image into Markdown body
  const insertImagesIntoNote = async (files: FileList | File[]) => {
    if (!selectedNote) return;
    const imageFiles = Array.from(files).filter((f) =>
      f.type.startsWith('image/')
    );
    if (imageFiles.length === 0) return;

    setUploadingImage(true);
    try {
      const snippets: string[] = [];
      for (const file of imageFiles) {
        try {
          const saved = await saveImage({
            file,
            ownerItemId: selectedNote.id,
            name: file.name || 'note-image.jpg',
          });
          const altBase = (file.name || 'image').replace(/\.[^.]+$/, '');
          snippets.push(`![${altBase}](${saved.ref})`);
        } catch (err) {
          onNotify(
            'Image skipped',
            err instanceof Error ? err.message : 'Could not upload image.'
          );
        }
      }

      if (snippets.length > 0) {
        const insertion = `\n${snippets.join('\n\n')}\n`;
        const el = textareaRef.current;
        const pos = el?.selectionStart ?? selectedNote.body.length;
        const selEnd = el?.selectionEnd ?? pos;
        const nextBody =
          selectedNote.body.slice(0, pos) +
          insertion +
          selectedNote.body.slice(selEnd);

        updateSelectedNote((prev) => ({
          ...prev,
          body: nextBody,
        }));
        onNotify(
          snippets.length === 1 ? 'Image added' : 'Images added',
          `Embedded ${snippets.length} ${snippets.length === 1 ? 'image' : 'images'} into note.`
        );
      }
    } finally {
      setUploadingImage(false);
    }
  };

  // Sanitized Markdown Preview HTML + lazy cloud image loading
  const safePreviewHtml = useMemo(() => {
    if (!selectedNote || mode !== 'preview') return '';
    return renderSafeNoteMarkdown(selectedNote.body);
  }, [mode, selectedNote?.body]);

  useEffect(() => {
    const container = previewRef.current;
    if (!container || mode !== 'preview') return;

    container.innerHTML = safePreviewHtml;

    let cancelled = false;
    const imgEls = Array.from(
      container.querySelectorAll<HTMLImageElement>('img[data-atelier-file]')
    );

    const hydrateImg = (img: HTMLImageElement) => {
      const fileId = img.getAttribute('data-atelier-file');
      if (!fileId || img.dataset.loaded === '1') return;
      img.dataset.loaded = '1';
      void loadImage(fileId).then((rec) => {
        if (cancelled || !rec?.dataUrl) return;
        img.src = rec.dataUrl;
      });
    };

    if (typeof IntersectionObserver === 'undefined') {
      imgEls.forEach(hydrateImg);
      return () => {
        cancelled = true;
      };
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const target = entry.target as HTMLImageElement;
            hydrateImg(target);
            observer.unobserve(target);
          }
        }
      },
      { rootMargin: '160px' }
    );

    for (const img of imgEls) {
      observer.observe(img);
    }

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [mode, safePreviewHtml]);

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const wikiAnchor = target?.closest<HTMLAnchorElement>('a[data-wiki-title]');
    if (!wikiAnchor) return;
    e.preventDefault();
    const title = wikiAnchor.getAttribute('data-wiki-title')?.trim() ?? '';
    if (!title) return;
    const lower = title.toLowerCase();
    const match = allItems.find(
      (item) =>
        !isItemArchived(item) && item.title.trim().toLowerCase() === lower
    );
    if (match) {
      onOpenLinkedItem(match);
    } else {
      onNotify('Item not found', `No active item titled "${title}".`);
    }
  };

  // Auto-resize Markdown textarea
  const syncTextareaHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(320, el.scrollHeight)}px`;
  }, []);

  useEffect(() => {
    if (mode === 'write') {
      syncTextareaHeight();
    }
  }, [mode, selectedNote?.body, distractionFree, syncTextareaHeight]);

  // Links & Backlinks
  const outgoingLinks = useMemo(
    () => (selectedNote ? getOutgoingLinks(selectedNote, allItems) : []),
    [allItems, selectedNote]
  );

  const incomingBacklinks = useMemo(
    () => (selectedNote ? getIncomingBacklinks(selectedNote.id, allItems) : []),
    [allItems, selectedNote]
  );

  const linkPickerMatches = useMemo(() => {
    if (!selectedNote) return [];
    const q = linkQuery.trim().toLowerCase();
    if (!q) return [];
    const existing = new Set(selectedNote.links);
    return allItems
      .filter(
        (item) =>
          !isItemArchived(item) &&
          item.id !== selectedNote.id &&
          !existing.has(item.id) &&
          item.title.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [allItems, linkQuery, selectedNote]);

  const wordCount = useMemo(
    () => (selectedNote ? countNoteWords(selectedNote.body) : 0),
    [selectedNote?.body]
  );

  const handleSaveSnapshot = async () => {
    if (!selectedNote) return;
    setSavingVersion(true);
    try {
      const saved = await onSaveVersion(
        selectedNote,
        versionNote.trim() || 'Saved snapshot'
      );
      setVersions((prev) => [saved, ...prev]);
      setVersionNote('');
      onNotify('Version saved', `Saved snapshot for "${selectedNote.title}".`);
    } finally {
      setSavingVersion(false);
    }
  };

  const handleRestoreVersion = async (ver: ItemVersion) => {
    if (!selectedNote) return;
    try {
      const savedBefore = await onSaveVersion(selectedNote, 'Before restore');
      setVersions((prev) => [savedBefore, ...prev]);
    } catch {
      // Proceed with restore even if snapshot fails while offline
    }
    onUpsertItem({
      ...selectedNote,
      title: ver.snapshot.title ?? selectedNote.title,
      body: ver.snapshot.body ?? selectedNote.body,
      tags: ver.snapshot.tags ?? selectedNote.tags,
      updatedAt: Date.now(),
    });
    onNotify('Version restored', 'Reverted note content to selected snapshot.');
  };

  const handleExportSingleMarkdown = () => {
    if (!selectedNote) return;
    const blob = new Blob(
      [`# ${selectedNote.title}\n\n${selectedNote.body}\n`],
      { type: 'text/markdown;charset=utf-8' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeFilename(selectedNote.title || 'note')}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setItemMenuOpen(false);
  };

  return (
    <div className="flex-1 w-full flex min-h-[calc(100dvh-56px)] min-w-0">
      {/* Left Pane: Notes List (hidden on distraction-free, hidden on phone when a note is open) */}
      {!distractionFree && (
        <aside
          aria-label="Notes list"
          className={`w-full min-[700px]:w-[256px] lg:w-[320px] shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-page)] flex-col min-w-0 ${
            selectedNote ? 'hidden min-[700px]:flex' : 'flex'
          }`}
        >
          <div className="p-3 border-b border-[var(--border-hairline)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[var(--text-primary)]">
                Notes ({activeNotes.length})
              </span>

              {/* New Note button + Template Picker */}
              <div className="relative" ref={templateMenuRef}>
                <div className="inline-flex items-center rounded-[6px] bg-[var(--text-primary)] text-[var(--bg-card)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => handleCreateNote('blank')}
                    className="px-2.5 py-1 text-[12px] font-medium inline-flex items-center gap-1 hover:opacity-90 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>New note</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTemplateMenuOpen((v) => !v)}
                    aria-label="Choose note template"
                    aria-expanded={templateMenuOpen}
                    className="px-1.5 py-1 border-l border-[var(--bg-card)]/20 hover:opacity-90 cursor-pointer"
                  >
                    <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                </div>

                {templateMenuOpen && (
                  <div className="absolute right-0 top-9 z-40 w-48 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[12px]">
                    <div className="px-3 py-1 text-[11px] text-[var(--text-muted)]">
                      Templates
                    </div>
                    {NOTE_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleCreateNote(tpl.id)}
                        className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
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
                placeholder="Search notes"
                aria-label="Search notes"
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

            <div className="flex items-center justify-between gap-2 text-[12px]">
              <div className="flex items-center gap-3">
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

              {noteTags.length > 0 && (
                <select
                  value={tagFilter ?? ''}
                  onChange={(e) => setTagFilter(e.target.value || null)}
                  aria-label="Filter notes by tag"
                  className="bg-transparent text-[12px] text-[var(--text-secondary)] focus:outline-none cursor-pointer max-w-[110px]"
                >
                  <option value="">All tags</option>
                  {noteTags.map((t) => (
                    <option key={t} value={t}>
                      #{t}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto kanban-scroll divide-y divide-[var(--border-hairline)]">
            {filteredNotes.length === 0 ? (
              <div className="p-6 text-center text-[13px] text-[var(--text-secondary)]">
                {activeNotes.length === 0
                  ? 'No notes yet.'
                  : 'No matching notes.'}
              </div>
            ) : (
              filteredNotes.map((note) => {
                const isSelected = note.id === selectedNote?.id;
                const words = countNoteWords(note.body);
                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => onSelectItemId(note.id)}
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
                      {note.title || 'Untitled note'}
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)] mt-0.5 tabular-nums truncate">
                      {words} {words === 1 ? 'word' : 'words'} ·{' '}
                      {formatRelativeTime(note.updatedAt)}
                      {unsyncedItemIds?.has(note.id) && ' · Not synced yet'}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Right Pane: Clean Writing Page */}
      <section
        aria-label="Note editor"
        className={`flex-1 min-w-0 bg-[var(--bg-page)] ${
          !selectedNote ? 'hidden min-[700px]:flex flex-col' : 'flex flex-col'
        }`}
      >
        {!selectedNote ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
            <p className="text-[14px] text-[var(--text-secondary)]">
              Select a note or create a new one from a template.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {NOTE_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => handleCreateNote(tpl.id)}
                  className="px-3.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[13px] text-[var(--text-primary)] bg-[var(--bg-card)] cursor-pointer"
                >
                  New: {tpl.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div
            className={`w-full mx-auto min-w-0 ${
              distractionFree
                ? 'max-w-[720px] px-5 sm:px-8 py-10 space-y-6'
                : 'max-w-[780px] px-4 sm:px-8 py-6 space-y-5'
            }`}
          >
            {/* Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {!distractionFree && (
                  <button
                    type="button"
                    data-tap-target
                    onClick={() => onSelectItemId(null)}
                    aria-label="Back to notes list"
                    className="min-[700px]:hidden p-1.5 -ml-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                )}

                {/* Write / Preview plain-text switch */}
                <div
                  role="tablist"
                  aria-label="Note view mode"
                  className="inline-flex items-center gap-4 text-[13px]"
                >
                  {(
                    [
                      { id: 'write', label: 'Write' },
                      { id: 'preview', label: 'Preview' },
                    ] as const
                  ).map((tab) => {
                    const active = mode === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setMode(tab.id)}
                        className={`relative pb-1 cursor-pointer transition-colors ${
                          active
                            ? 'font-medium text-[var(--text-primary)]'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <span>{tab.label}</span>
                        {active && (
                          <span
                            aria-hidden="true"
                            className="absolute left-0 right-0 bottom-0 h-[2px]"
                            style={{ backgroundColor: 'var(--accent)' }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center gap-3 text-[12px]">
                <span className="text-[var(--text-muted)] tabular-nums">
                  {wordCount} {wordCount === 1 ? 'word' : 'words'}
                  {unsyncedItemIds?.has(selectedNote.id) && ' · Not synced yet'}
                </span>

                {mode === 'write' && (
                  <>
                    <input
                      ref={imageInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={(e) => {
                        if (e.target.files) {
                          void insertImagesIntoNote(e.target.files);
                        }
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingImage}
                      onClick={() => imageInputRef.current?.click()}
                      title="Insert image"
                      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ImagePlus className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span className="hidden sm:inline">
                        {uploadingImage ? 'Adding...' : 'Image'}
                      </span>
                    </button>
                  </>
                )}

                {selectedNoteText && !flashcardComposerOpen && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      openMakeFlashcardFromSelection();
                    }}
                    onClick={openMakeFlashcardFromSelection}
                    className="px-2 py-0.5 rounded-[4px] border border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    Make flashcard
                  </button>
                )}

                <button
                  type="button"
                  onClick={onToggleDistractionFree}
                  title="Toggle distraction-free mode (Ctrl+. or Cmd+.)"
                  className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {distractionFree ? 'Exit focus' : 'Focus'}
                </button>

                {!distractionFree && (
                  <div className="relative" ref={itemMenuRef}>
                    <button
                      type="button"
                      onClick={() => setItemMenuOpen((v) => !v)}
                      aria-label="Note actions"
                      className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
                    </button>

                    {itemMenuOpen && (
                      <div className="absolute right-0 top-9 z-40 w-48 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]">
                        <button
                          type="button"
                          onClick={() => {
                            const copy = onDuplicateItem(selectedNote);
                            onSelectItemId(copy.id);
                            setItemMenuOpen(false);
                          }}
                          className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          Duplicate
                        </button>
                        <button
                          type="button"
                          onClick={handleExportSingleMarkdown}
                          className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          Export as Markdown
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setItemMenuOpen(false);
                            onArchiveItem(selectedNote.id);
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
                              Permanently delete this note?
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setItemMenuOpen(false);
                                  setConfirmDeleteForever(false);
                                  onDeleteForeverItem(selectedNote.id);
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
                )}
              </div>
            </div>

            {/* Title */}
            <input
              type="text"
              value={selectedNote.title}
              onChange={(e) =>
                updateSelectedNote((prev) => ({
                  ...prev,
                  title: e.target.value,
                }))
              }
              placeholder="Note title"
              aria-label="Note title"
              className="w-full bg-transparent text-[22px] sm:text-[24px] font-medium tracking-tight text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />

            {/* Shared #tags (hidden in distraction-free mode) */}
            {!distractionFree && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
                {selectedNote.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 text-[var(--text-secondary)]"
                  >
                    <span>#{normalizeTagName(tag)}</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedNote((prev) => ({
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
            )}

            {/* Write or Sanitized Preview Body */}
            {mode === 'write' ? (
              <div
                className={`relative rounded-[6px] transition-colors ${
                  dragActive
                    ? 'ring-1 ring-[var(--accent)] bg-[var(--bg-subtle)]/30'
                    : ''
                }`}
                onDragOver={(e) => {
                  if (e.dataTransfer?.types?.includes('Files')) {
                    e.preventDefault();
                    setDragActive(true);
                  }
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  setDragActive(false);
                  if (e.dataTransfer?.files?.length) {
                    const hasImages = Array.from(e.dataTransfer.files).some(
                      (f) => f.type.startsWith('image/')
                    );
                    if (hasImages) {
                      e.preventDefault();
                      void insertImagesIntoNote(e.dataTransfer.files);
                    }
                  }
                }}
              >
                <textarea
                  ref={textareaRef}
                  value={selectedNote.body}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    const cursor = e.target.selectionStart ?? nextVal.length;
                    updateSelectedNote((prev) => ({
                      ...prev,
                      body: nextVal,
                    }));
                    setWikiTrigger(detectWikiLinkTrigger(nextVal, cursor));
                    setWikiCursorIdx(0);
                  }}
                  onClick={(e) => {
                    const el = e.currentTarget;
                    setWikiTrigger(
                      detectWikiLinkTrigger(
                        el.value,
                        el.selectionStart ?? el.value.length
                      )
                    );
                    syncTextareaSelection();
                  }}
                  onSelect={syncTextareaSelection}
                  onMouseUp={syncTextareaSelection}
                  onKeyUp={(e) => {
                    syncTextareaSelection();
                    if (
                      e.key === 'ArrowDown' ||
                      e.key === 'ArrowUp' ||
                      e.key === 'Enter' ||
                      e.key === 'Escape'
                    ) {
                      return;
                    }
                    const el = e.currentTarget;
                    setWikiTrigger(
                      detectWikiLinkTrigger(
                        el.value,
                        el.selectionStart ?? el.value.length
                      )
                    );
                  }}
                  onKeyDown={(e) => {
                    if (wikiTrigger && wikiMatches.length > 0) {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setWikiCursorIdx(
                          (idx) => (idx + 1) % wikiMatches.length
                        );
                        return;
                      }
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setWikiCursorIdx(
                          (idx) =>
                            (idx - 1 + wikiMatches.length) % wikiMatches.length
                        );
                        return;
                      }
                      if (e.key === 'Enter' || e.key === 'Tab') {
                        e.preventDefault();
                        handlePickWikiItem(wikiMatches[wikiCursorIdx]);
                        return;
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setWikiTrigger(null);
                        return;
                      }
                    }
                  }}
                  onPaste={(e) => {
                    const files = e.clipboardData?.files;
                    if (files && files.length > 0) {
                      const hasImages = Array.from(files).some((f) =>
                        f.type.startsWith('image/')
                      );
                      if (hasImages) {
                        e.preventDefault();
                        void insertImagesIntoNote(files);
                      }
                    }
                  }}
                  placeholder="Write in Markdown. Type [[ to link another item, or paste/drop an image."
                  aria-label="Note body"
                  className="w-full min-h-[320px] resize-none overflow-hidden rounded-[6px] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] bg-[var(--bg-card)] px-4 py-3.5 text-[15px] leading-[1.65] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />

                {/* [[ Wiki-link Picker */}
                {wikiTrigger && (
                  <div
                    role="listbox"
                    aria-label="Link workspace item"
                    className="mt-1.5 max-w-sm rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] divide-y divide-[var(--border-hairline)] overflow-hidden"
                  >
                    <div className="px-3 py-1.5 text-[11px] text-[var(--text-muted)]">
                      Link to item{wikiTrigger.query ? `: "${wikiTrigger.query}"` : ''}
                    </div>
                    {wikiMatches.length === 0 ? (
                      <div className="px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                        No matching items.
                      </div>
                    ) : (
                      wikiMatches.map((candidate, idx) => (
                        <button
                          key={candidate.id}
                          type="button"
                          role="option"
                          aria-selected={idx === wikiCursorIdx}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handlePickWikiItem(candidate);
                          }}
                          className={`w-full text-left px-3 py-2 text-[13px] flex items-center justify-between gap-2 cursor-pointer ${
                            idx === wikiCursorIdx
                              ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                              : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]/60'
                          }`}
                        >
                          <span className="truncate">{candidate.title}</span>
                          <span className="text-[11px] text-[var(--text-muted)] capitalize shrink-0">
                            {candidate.type}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div
                onMouseUp={syncPreviewSelection}
                onKeyUp={syncPreviewSelection}
                className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 sm:px-5 py-4 min-h-[320px]"
              >
                {selectedNote.body.trim() ? (
                  <div
                    ref={previewRef}
                    onClick={handlePreviewClick}
                    className="note-markdown-preview"
                  />
                ) : (
                  <p className="text-[14px] text-[var(--text-muted)]">
                    Nothing written yet. Switch to Write to begin.
                  </p>
                )}
              </div>
            )}

            {flashcardComposerOpen && (
              <form
                onSubmit={handleSaveFlashcardFromSelection}
                className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-[var(--text-primary)]">
                    Make flashcard from selection
                  </span>
                  <button
                    type="button"
                    onClick={() => setFlashcardComposerOpen(false)}
                    className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                      Front
                    </label>
                    <textarea
                      rows={2}
                      value={fcFront}
                      onChange={(e) => setFcFront(e.target.value)}
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                      Back
                    </label>
                    <textarea
                      rows={2}
                      autoFocus
                      value={fcBack}
                      onChange={(e) => setFcBack(e.target.value)}
                      placeholder="Answer or definition"
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={fcDeckId}
                    onChange={(e) => setFcDeckId(e.target.value)}
                    aria-label="Target flashcard deck"
                    className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  >
                    {activeDecks.map((deck) => {
                      const subj = activeSubjects.find(
                        (s) => s.id === deck.data?.subjectId
                      );
                      return (
                        <option key={deck.id} value={deck.id}>
                          {subj ? `${subj.title} · ${deck.title}` : deck.title}
                        </option>
                      );
                    })}
                    <option value="__new__">+ New deck</option>
                  </select>

                  {(fcDeckId === '__new__' || activeDecks.length === 0) && (
                    <>
                      <input
                        type="text"
                        value={fcNewDeckTitle}
                        onChange={(e) => setFcNewDeckTitle(e.target.value)}
                        placeholder="New deck name"
                        aria-label="New deck name"
                        className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      />
                      {activeSubjects.length > 0 && (
                        <select
                          value={fcNewDeckSubjectId}
                          onChange={(e) => setFcNewDeckSubjectId(e.target.value)}
                          aria-label="Deck subject"
                          className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        >
                          <option value="">No subject</option>
                          {activeSubjects.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.title}
                            </option>
                          ))}
                        </select>
                      )}
                    </>
                  )}

                  <button
                    type="submit"
                    disabled={!fcFront.trim() || !fcBack.trim()}
                    className="ml-auto px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-45 cursor-pointer"
                  >
                    Save flashcard
                  </button>
                </div>
              </form>
            )}

            {/* Version History + Outgoing/Incoming Links (hidden in distraction-free mode) */}
            {!distractionFree && (
              <>
                <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-[var(--text-primary)]">
                      Versions ({versions.length})
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={versionNote}
                        onChange={(e) => setVersionNote(e.target.value)}
                        placeholder="Short note (optional)"
                        aria-label="Version note"
                        className="w-44 rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={savingVersion}
                        onClick={() => void handleSaveSnapshot()}
                        className="px-3 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] cursor-pointer"
                      >
                        Save version
                      </button>
                    </div>
                  </div>

                  {versions.length > 0 && (
                    <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)]">
                      {versions.slice(0, 8).map((ver) => (
                        <div
                          key={ver.id}
                          className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-[var(--text-primary)]">
                              {ver.summary || 'Saved snapshot'}
                            </span>
                            <span className="text-[var(--text-muted)] ml-2 tabular-nums">
                              {formatRelativeTime(ver.timestamp)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleRestoreVersion(ver)}
                              className="px-2 py-0.5 rounded-[4px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-primary)] cursor-pointer"
                            >
                              Restore
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void copyTextToClipboard(ver.snapshot.body ?? '');
                                setCopiedVersionId(ver.id);
                                window.setTimeout(
                                  () => setCopiedVersionId(null),
                                  1800
                                );
                              }}
                              className="px-2 py-0.5 rounded-[4px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              {copiedVersionId === ver.id ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                        </div>
                      ))}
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
                      placeholder="Link to... search cards, prompts, notes, or moodboards"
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
                                updateSelectedNote((prev) => ({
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
                                  updateSelectedNote((prev) => ({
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
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
