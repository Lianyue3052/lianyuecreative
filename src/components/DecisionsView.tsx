import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Link2,
  MoreHorizontal,
  Plus,
  Search,
  X,
} from 'lucide-react';
import type { DecisionItemData, WorkspaceItem } from '../types/workspace.ts';
import {
  createBlankDecisionItem,
  isDecisionItem,
  sortDecisionsByDateDesc,
} from '../utils/decisionHelpers.ts';
import {
  formatShortDate,
  getTodayIso,
  normalizeTagName,
} from '../utils/taskHelpers.ts';
import {
  getIncomingBacklinks,
  getOutgoingLinks,
  isItemArchived,
} from '../utils/workspaceData.ts';

interface DecisionsViewProps {
  allItems: WorkspaceItem[];
  allWorkspaceTags: string[];
  selectedItemId: string | null;
  newDecisionSignal?: number;
  onSelectItemId: (id: string | null) => void;
  onUpsertItem: (item: WorkspaceItem, options?: { skipUndo?: boolean }) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onDuplicateItem: (item: WorkspaceItem) => WorkspaceItem;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
}

export function DecisionsView({
  allItems,
  allWorkspaceTags,
  selectedItemId,
  newDecisionSignal = 0,
  onSelectItemId,
  onUpsertItem,
  onArchiveItem,
  onDeleteForeverItem,
  onDuplicateItem,
  onOpenLinkedItem,
}: DecisionsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [newOptionDraft, setNewOptionDraft] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [linkQuery, setLinkQuery] = useState('');
  const [itemMenuOpen, setItemMenuOpen] = useState(false);
  const [confirmDeleteForever, setConfirmDeleteForever] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const itemMenuRef = useRef<HTMLDivElement | null>(null);
  const lastSignalRef = useRef(newDecisionSignal);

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

  const activeDecisions = useMemo(
    () =>
      sortDecisionsByDateDesc(
        allItems.filter(
          (i): i is WorkspaceItem<DecisionItemData> =>
            isDecisionItem(i) && i.archivedAt === null
        )
      ),
    [allItems]
  );

  const decisionTags = useMemo(() => {
    const set = new Set<string>();
    for (const d of activeDecisions) {
      for (const raw of d.tags) {
        const norm = normalizeTagName(raw);
        if (norm) set.add(norm);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeDecisions]);

  const filteredDecisions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeDecisions.filter((d) => {
      if (tagFilter && !d.tags.some((t) => normalizeTagName(t) === tagFilter)) {
        return false;
      }
      if (!q) return true;
      if (d.title.toLowerCase().includes(q)) return true;
      if (d.data.context?.toLowerCase().includes(q)) return true;
      if (d.data.choice?.toLowerCase().includes(q)) return true;
      if (d.data.why?.toLowerCase().includes(q)) return true;
      if (d.data.options?.some((opt) => opt.toLowerCase().includes(q))) {
        return true;
      }
      if (d.tags.some((t) => t.toLowerCase().includes(q))) return true;
      return false;
    });
  }, [activeDecisions, searchQuery, tagFilter]);

  const selectedDecision = useMemo(() => {
    if (selectedItemId) {
      const found = activeDecisions.find((d) => d.id === selectedItemId);
      if (found) return found;
    }
    return isWideViewport ? filteredDecisions[0] ?? null : null;
  }, [activeDecisions, filteredDecisions, isWideViewport, selectedItemId]);

  const handleCreateDecision = useCallback(() => {
    const created = createBlankDecisionItem('Untitled decision', getTodayIso());
    onUpsertItem(created);
    onSelectItemId(created.id);
    window.setTimeout(() => titleInputRef.current?.focus(), 30);
  }, [onSelectItemId, onUpsertItem]);

  useEffect(() => {
    if (newDecisionSignal !== lastSignalRef.current) {
      lastSignalRef.current = newDecisionSignal;
      handleCreateDecision();
    }
  }, [handleCreateDecision, newDecisionSignal]);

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
    setNewOptionDraft('');
    setTagInput('');
    setLinkQuery('');
    setItemMenuOpen(false);
    setConfirmDeleteForever(false);
  }, [selectedDecision?.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (!isTyping && e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const updateDecision = (
    patch: Partial<WorkspaceItem<DecisionItemData>>,
    dataPatch?: Partial<DecisionItemData>,
    skipUndo = true
  ) => {
    if (!selectedDecision) return;
    const nextData: DecisionItemData = {
      ...selectedDecision.data,
      ...(dataPatch ?? {}),
    };
    const nextItem: WorkspaceItem<DecisionItemData> = {
      ...selectedDecision,
      ...patch,
      data: nextData,
      body: [nextData.context, nextData.choice, nextData.why]
        .filter(Boolean)
        .join('\n\n'),
      updatedAt: Date.now(),
    };
    onUpsertItem(nextItem, { skipUndo });
  };

  const handleAddOption = () => {
    if (!selectedDecision) return;
    const trimmed = newOptionDraft.trim();
    if (!trimmed) return;
    const nextOptions = [...(selectedDecision.data.options ?? []), trimmed];
    setNewOptionDraft('');
    updateDecision({}, { options: nextOptions }, false);
  };

  const handleUpdateOption = (index: number, value: string) => {
    if (!selectedDecision) return;
    const nextOptions = [...(selectedDecision.data.options ?? [])];
    nextOptions[index] = value;
    updateDecision({}, { options: nextOptions }, true);
  };

  const handleRemoveOption = (index: number) => {
    if (!selectedDecision) return;
    const nextOptions = (selectedDecision.data.options ?? []).filter(
      (_, i) => i !== index
    );
    updateDecision({}, { options: nextOptions }, false);
  };

  const handleAddTag = (raw: string) => {
    if (!selectedDecision) return;
    const norm = normalizeTagName(raw);
    if (!norm) return;
    if (selectedDecision.tags.includes(norm) || selectedDecision.tags.length >= 8) {
      setTagInput('');
      return;
    }
    updateDecision({ tags: [...selectedDecision.tags, norm] }, undefined, false);
    setTagInput('');
  };

  const handleRemoveTag = (tag: string) => {
    if (!selectedDecision) return;
    updateDecision(
      { tags: selectedDecision.tags.filter((t) => t !== tag) },
      undefined,
      false
    );
  };

  const tagSuggestions = useMemo(() => {
    if (!selectedDecision) return [];
    const q = normalizeTagName(tagInput);
    if (!q) return [];
    return allWorkspaceTags
      .filter((t) => !selectedDecision.tags.includes(t) && t.includes(q))
      .slice(0, 6);
  }, [allWorkspaceTags, selectedDecision, tagInput]);

  const outgoingLinks = useMemo(
    () => (selectedDecision ? getOutgoingLinks(selectedDecision, allItems) : []),
    [allItems, selectedDecision]
  );

  const incomingBacklinks = useMemo(
    () =>
      selectedDecision
        ? getIncomingBacklinks(selectedDecision.id, allItems)
        : [],
    [allItems, selectedDecision]
  );

  const linkMatches = useMemo(() => {
    if (!selectedDecision) return [];
    const q = linkQuery.trim().toLowerCase();
    if (!q) return [];
    const existing = new Set(selectedDecision.links);
    return allItems
      .filter(
        (item) =>
          !isItemArchived(item) &&
          item.id !== selectedDecision.id &&
          !existing.has(item.id) &&
          item.title.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [allItems, linkQuery, selectedDecision]);

  return (
    <div className="flex-1 w-full flex min-h-[calc(100dvh-56px)] min-w-0">
      {/* Left Pane: Decisions List */}
      <aside
        aria-label="Decisions list"
        className={`w-full min-[700px]:w-[256px] lg:w-[320px] shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-page)] flex-col min-w-0 ${
          selectedDecision ? 'hidden min-[700px]:flex' : 'flex'
        }`}
      >
        <div className="p-3 border-b border-[var(--border-hairline)] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[var(--text-primary)]">
              Decisions ({activeDecisions.length})
            </span>

            <button
              type="button"
              onClick={handleCreateDecision}
              className="px-2.5 py-1 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>New decision</span>
            </button>
          </div>

          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.5}
            />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search decisions"
              aria-label="Search decisions"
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

          {decisionTags.length > 0 && (
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-[var(--text-muted)]">Tag filter</span>
              <select
                value={tagFilter ?? ''}
                onChange={(e) => setTagFilter(e.target.value || null)}
                aria-label="Filter decisions by tag"
                className="bg-transparent text-[12px] text-[var(--text-secondary)] focus:outline-none cursor-pointer max-w-[140px]"
              >
                <option value="">All tags</option>
                {decisionTags.map((t) => (
                  <option key={t} value={t}>
                    #{t}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto kanban-scroll divide-y divide-[var(--border-hairline)]">
          {filteredDecisions.length === 0 ? (
            <div className="p-6 text-center text-[13px] text-[var(--text-secondary)] space-y-3">
              <p>
                {activeDecisions.length === 0
                  ? 'No decisions recorded yet.'
                  : 'No matching decisions.'}
              </p>
              {activeDecisions.length === 0 && (
                <button
                  type="button"
                  onClick={handleCreateDecision}
                  className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                >
                  Log first decision
                </button>
              )}
            </div>
          ) : (
            filteredDecisions.map((decision) => {
              const isSelected = decision.id === selectedDecision?.id;
              const dateLabel = decision.data?.date
                ? formatShortDate(decision.data.date)
                : '';
              const choicePreview = decision.data?.choice?.trim();
              return (
                <button
                  key={decision.id}
                  type="button"
                  onClick={() => onSelectItemId(decision.id)}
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
                    {decision.title || 'Untitled decision'}
                  </div>
                  <div className="text-[12px] text-[var(--text-muted)] mt-0.5 tabular-nums truncate">
                    {dateLabel}
                    {choicePreview
                      ? `${dateLabel ? ' · ' : ''}${choicePreview}`
                      : decision.data?.reviewDate
                      ? `${dateLabel ? ' · ' : ''}review ${formatShortDate(
                          decision.data.reviewDate
                        )}`
                      : ''}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Pane: Decision Record */}
      <section
        aria-label="Decision record"
        className={`flex-1 min-w-0 bg-[var(--bg-page)] ${
          !selectedDecision
            ? 'hidden min-[700px]:flex flex-col'
            : 'flex flex-col'
        }`}
      >
        {!selectedDecision ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <p className="text-[14px] text-[var(--text-secondary)]">
              Select a decision or log a new one to keep context and rationale searchable.
            </p>
            <button
              type="button"
              onClick={handleCreateDecision}
              className="px-3.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[13px] text-[var(--text-primary)] bg-[var(--bg-card)] cursor-pointer"
            >
              New decision
            </button>
          </div>
        ) : (
          <div className="w-full max-w-[780px] mx-auto px-4 sm:px-8 py-6 space-y-6 min-w-0">
            {/* Top Bar */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectItemId(null)}
                  className="min-[700px]:hidden inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                  <span>Decisions</span>
                </button>
                <span className="hidden min-[700px]:inline text-[12px] text-[var(--text-muted)]">
                  Decision log
                </span>
              </div>

              <div className="relative" ref={itemMenuRef}>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteForever(false);
                    setItemMenuOpen((prev) => !prev);
                  }}
                  aria-label="Decision actions"
                  className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
                </button>

                {itemMenuOpen && (
                  <div className="absolute right-0 top-8 z-30 w-44 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]">
                    <button
                      type="button"
                      onClick={() => {
                        setItemMenuOpen(false);
                        const copy = onDuplicateItem(selectedDecision);
                        onSelectItemId(copy.id);
                      }}
                      className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setItemMenuOpen(false);
                        const idToArchive = selectedDecision.id;
                        onSelectItemId(null);
                        onArchiveItem(idToArchive);
                      }}
                      className="w-full text-left px-3 py-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Archive
                    </button>
                    <div className="mt-1 border-t border-[var(--border-hairline)] pt-1">
                      {!confirmDeleteForever ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteForever(true)}
                          className="w-full text-left px-3 py-1.5 text-[12px] text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          Delete forever
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setItemMenuOpen(false);
                            const idToDelete = selectedDecision.id;
                            onSelectItemId(null);
                            onDeleteForeverItem(idToDelete);
                          }}
                          className="w-full text-left px-3 py-1.5 text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          Confirm delete forever
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Title */}
            <div>
              <input
                ref={titleInputRef}
                type="text"
                value={selectedDecision.title}
                onChange={(e) =>
                  updateDecision({ title: e.target.value }, undefined, true)
                }
                placeholder="Decision title"
                aria-label="Decision title"
                className="w-full bg-transparent text-[22px] font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none border-b border-transparent focus:border-[var(--border-hairline)] pb-1"
              />
            </div>

            {/* Date & Optional Review Date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[var(--border-hairline)]">
              <div>
                <label
                  htmlFor="decision-date"
                  className="block text-[12px] text-[var(--text-secondary)] mb-1"
                >
                  Date
                </label>
                <input
                  id="decision-date"
                  type="date"
                  value={selectedDecision.data.date ?? ''}
                  onChange={(e) =>
                    updateDecision({}, { date: e.target.value }, false)
                  }
                  className="w-full rounded-[6px] px-3 py-1.5 text-[13px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="decision-review-date"
                    className="text-[12px] text-[var(--text-secondary)]"
                  >
                    Review date (optional)
                  </label>
                  {selectedDecision.data.reviewDate && (
                    <button
                      type="button"
                      onClick={() =>
                        updateDecision({}, { reviewDate: '' }, false)
                      }
                      className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <input
                  id="decision-review-date"
                  type="date"
                  value={selectedDecision.data.reviewDate ?? ''}
                  onChange={(e) =>
                    updateDecision({}, { reviewDate: e.target.value }, false)
                  }
                  className="w-full rounded-[6px] px-3 py-1.5 text-[13px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                />
              </div>
            </div>

            {/* Context */}
            <div className="space-y-1.5">
              <label
                htmlFor="decision-context"
                className="block text-[12px] text-[var(--text-secondary)]"
              >
                Context
              </label>
              <textarea
                id="decision-context"
                rows={3}
                value={selectedDecision.data.context ?? ''}
                onChange={(e) =>
                  updateDecision({}, { context: e.target.value }, true)
                }
                placeholder="What situation, constraints, or question prompted this?"
                className="w-full rounded-[6px] px-3.5 py-2.5 text-[14px] leading-[1.6] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none resize-y"
              />
            </div>

            {/* Options considered */}
            <div className="space-y-2">
              <label className="block text-[12px] text-[var(--text-secondary)]">
                Options considered
              </label>
              {(selectedDecision.data.options ?? []).length > 0 && (
                <ul className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)]">
                  {(selectedDecision.data.options ?? []).map((opt, idx) => (
                    <li
                      key={idx}
                      className="flex items-center gap-2 px-3 py-2"
                    >
                      <span className="text-[12px] text-[var(--text-muted)] tabular-nums shrink-0 w-4">
                        {idx + 1}.
                      </span>
                      <input
                        type="text"
                        value={opt}
                        onChange={(e) =>
                          handleUpdateOption(idx, e.target.value)
                        }
                        aria-label={`Option ${idx + 1}`}
                        className="flex-1 min-w-0 bg-transparent text-[13px] text-[var(--text-primary)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveOption(idx)}
                        aria-label={`Remove option ${idx + 1}`}
                        className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newOptionDraft}
                  onChange={(e) => setNewOptionDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddOption();
                    }
                  }}
                  placeholder="Add an option considered"
                  aria-label="Add an option considered"
                  className="flex-1 min-w-0 rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!newOptionDraft.trim()}
                  onClick={handleAddOption}
                  className="px-3 py-1.5 rounded-[6px] text-[12px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer shrink-0"
                >
                  Add
                </button>
              </div>
            </div>

            {/* Choice */}
            <div className="space-y-1.5">
              <label
                htmlFor="decision-choice"
                className="block text-[12px] text-[var(--text-secondary)]"
              >
                Choice
              </label>
              <textarea
                id="decision-choice"
                rows={2}
                value={selectedDecision.data.choice ?? ''}
                onChange={(e) =>
                  updateDecision({}, { choice: e.target.value }, true)
                }
                placeholder="What did you decide?"
                className="w-full rounded-[6px] px-3.5 py-2.5 text-[14px] leading-[1.6] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none resize-y"
              />
            </div>

            {/* Why */}
            <div className="space-y-1.5">
              <label
                htmlFor="decision-why"
                className="block text-[12px] text-[var(--text-secondary)]"
              >
                Why
              </label>
              <textarea
                id="decision-why"
                rows={3}
                value={selectedDecision.data.why ?? ''}
                onChange={(e) =>
                  updateDecision({}, { why: e.target.value }, true)
                }
                placeholder="Why this path over the other options?"
                className="w-full rounded-[6px] px-3.5 py-2.5 text-[14px] leading-[1.6] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none resize-y"
              />
            </div>

            {/* Tags */}
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2">
              <span className="block text-[12px] text-[var(--text-secondary)]">
                Tags
              </span>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
                {selectedDecision.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 text-[var(--text-secondary)]"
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
                <div className="relative">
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
                    className="w-28 bg-transparent text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                  />
                  {tagSuggestions.length > 0 && (
                    <div className="absolute left-0 top-7 z-30 w-44 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[12px]">
                      {tagSuggestions.map((sug) => (
                        <button
                          key={sug}
                          type="button"
                          onClick={() => handleAddTag(sug)}
                          className="w-full text-left px-3 py-1 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          #{sug}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Links & Linked from */}
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-4">
              <div className="space-y-2">
                <div className="text-[12px] text-[var(--text-secondary)]">
                  Links
                </div>
                {outgoingLinks.length > 0 && (
                  <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)]">
                    {outgoingLinks.map((linked) => (
                      <div
                        key={linked.id}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-[13px]"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenLinkedItem(linked)}
                          className="min-w-0 flex-1 text-left inline-flex items-center gap-2 text-[var(--text-primary)] hover:underline cursor-pointer"
                        >
                          <Link2
                            className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0"
                            strokeWidth={1.5}
                          />
                          <span className="truncate">{linked.title}</span>
                          <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                            {linked.type}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateDecision(
                              {
                                links: selectedDecision.links.filter(
                                  (id) => id !== linked.id
                                ),
                              },
                              undefined,
                              false
                            )
                          }
                          aria-label={`Unlink ${linked.title}`}
                          className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="relative">
                  <input
                    type="text"
                    value={linkQuery}
                    onChange={(e) => setLinkQuery(e.target.value)}
                    placeholder="Link to card, project, note, or item..."
                    aria-label="Link to workspace item"
                    className="w-full rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                  />
                  {linkMatches.length > 0 && (
                    <div className="mt-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] divide-y divide-[var(--border-hairline)]">
                      {linkMatches.map((candidate) => (
                        <button
                          key={candidate.id}
                          type="button"
                          onClick={() => {
                            updateDecision(
                              {
                                links: [
                                  ...selectedDecision.links,
                                  candidate.id,
                                ],
                              },
                              undefined,
                              false
                            );
                            setLinkQuery('');
                          }}
                          className="w-full text-left px-3 py-2 text-[13px] flex items-center justify-between gap-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          <span className="truncate">{candidate.title}</span>
                          <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                            {candidate.type}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {incomingBacklinks.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[12px] text-[var(--text-secondary)]">
                    Linked from
                  </div>
                  <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)]">
                    {incomingBacklinks.map((source) => (
                      <button
                        key={source.id}
                        type="button"
                        onClick={() => onOpenLinkedItem(source)}
                        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        <span className="truncate">{source.title}</span>
                        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] shrink-0">
                          <span>{source.type}</span>
                          <ArrowUpRight className="w-3 h-3" strokeWidth={1.5} />
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
