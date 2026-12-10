import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { IdeaItemData, WorkspaceItem } from '../types/workspace.ts';
import {
  createBlankIdeaItem,
  getRevisitIdeas,
  isIdeaItem,
} from '../utils/creativeRoomsHelpers.ts';
import { formatRelativeTime, normalizeTagName } from '../utils/taskHelpers.ts';
import { isItemArchived } from '../utils/workspaceData.ts';

interface IdeasViewProps {
  allItems: WorkspaceItem[];
  allWorkspaceTags: string[];
  unsyncedItemIds?: Set<string>;
  focusSignal?: number;
  onUpsertItem: (item: WorkspaceItem, options?: { skipUndo?: boolean }) => void;
  onArchiveItem: (itemId: string) => void;
  onMakeCardFromIdea: (idea: WorkspaceItem<IdeaItemData>) => void;
  onMakeNoteFromIdea: (idea: WorkspaceItem<IdeaItemData>) => void;
}

export function IdeasView({
  allItems,
  allWorkspaceTags,
  unsyncedItemIds,
  focusSignal = 0,
  onUpsertItem,
  onArchiveItem,
  onMakeCardFromIdea,
  onMakeNoteFromIdea,
}: IdeasViewProps) {
  const [draftLine, setDraftLine] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [editingIdeaId, setEditingIdeaId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [addingTagForId, setAddingTagForId] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState('');

  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (focusSignal > 0) {
      inputRef.current?.focus();
      inputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusSignal]);

  const activeIdeas = useMemo(
    () =>
      allItems
        .filter(
          (i): i is WorkspaceItem<IdeaItemData> =>
            isIdeaItem(i) && !isItemArchived(i)
        )
        .sort((a, b) => b.createdAt - a.createdAt),
    [allItems]
  );

  const revisitIdeas = useMemo(
    () => getRevisitIdeas(allItems, Date.now(), 3),
    [allItems]
  );

  const ideaTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const idea of activeIdeas) {
      for (const raw of idea.tags) {
        const norm = normalizeTagName(raw);
        if (!norm) continue;
        counts.set(norm, (counts.get(norm) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [activeIdeas]);

  const visibleIdeas = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeIdeas.filter((idea) => {
      if (tagFilter && !idea.tags.some((t) => normalizeTagName(t) === tagFilter)) {
        return false;
      }
      if (!q) return true;
      return (
        idea.title.toLowerCase().includes(q) ||
        idea.tags.some((t) => normalizeTagName(t).includes(q))
      );
    });
  }, [activeIdeas, searchQuery, tagFilter]);

  const tagSuggestions = useMemo(() => {
    const q = normalizeTagName(tagDraft);
    if (!q) return [];
    const targetIdea = activeIdeas.find((i) => i.id === addingTagForId);
    const existing = new Set((targetIdea?.tags ?? []).map(normalizeTagName));
    return allWorkspaceTags
      .filter((t) => t.includes(q) && !existing.has(t))
      .slice(0, 6);
  }, [activeIdeas, addingTagForId, allWorkspaceTags, tagDraft]);

  const handleSubmitIdea = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = draftLine.trim();
    if (!raw) return;
    const item = createBlankIdeaItem(raw);
    onUpsertItem(item);
    setDraftLine('');
  };

  const handleAddTagToIdea = (idea: WorkspaceItem<IdeaItemData>, rawTag: string) => {
    const norm = normalizeTagName(rawTag);
    if (!norm) {
      setAddingTagForId(null);
      setTagDraft('');
      return;
    }
    const nextTags = Array.from(
      new Set([...idea.tags.map(normalizeTagName), norm])
    ).slice(0, 8);
    onUpsertItem({
      ...idea,
      tags: nextTags,
      updatedAt: Date.now(),
    });
    setAddingTagForId(null);
    setTagDraft('');
  };

  const handleRemoveTagFromIdea = (
    idea: WorkspaceItem<IdeaItemData>,
    tagToRemove: string
  ) => {
    const normRemove = normalizeTagName(tagToRemove);
    onUpsertItem({
      ...idea,
      tags: idea.tags.filter((t) => normalizeTagName(t) !== normRemove),
      updatedAt: Date.now(),
    });
  };

  return (
    <div className="w-full max-w-[820px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8 min-w-0">
      {/* Header */}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-[20px] font-medium tracking-tight text-[var(--text-primary)]">
            Ideas
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
            Capture a thought in one line. Turn it into a card or note whenever it is ready.
          </p>
        </div>
        <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
          {activeIdeas.length} {activeIdeas.length === 1 ? 'idea' : 'ideas'}
        </span>
      </div>

      {/* Single-line capture input */}
      <form onSubmit={handleSubmitIdea} className="space-y-1.5">
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            value={draftLine}
            onChange={(e) => setDraftLine(e.target.value)}
            placeholder="Write an idea and press Enter (optional #tag)"
            aria-label="Capture a new idea"
            className="flex-1 min-w-0 rounded-[6px] px-3.5 py-2.5 text-[15px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
          />
          {draftLine.trim().length > 0 && (
            <button
              type="submit"
              className="px-4 py-2.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 shrink-0 cursor-pointer"
            >
              Save
            </button>
          )}
        </div>
      </form>

      {/* Revisit section (untouched >= 14 days, max 3) */}
      {revisitIdeas.length > 0 && (
        <section
          aria-label="Revisit older ideas"
          className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[13px] font-medium text-[var(--text-primary)]">
              Revisit
            </h2>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Still interested? Keep, make a card, or archive.
            </p>
          </div>

          <div className="divide-y divide-[var(--border-hairline)]">
            {revisitIdeas.map((idea) => (
              <div
                key={`revisit-${idea.id}`}
                className="py-2.5 first:pt-1 last:pb-0 flex flex-wrap items-baseline justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] text-[var(--text-primary)] break-words">
                    {idea.title}
                  </div>
                  <div className="text-[12px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                    Untouched since {formatRelativeTime(Math.max(idea.updatedAt, idea.createdAt))}
                    {unsyncedItemIds?.has(idea.id) && ' · Not synced yet'}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-[12px] shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onUpsertItem({
                        ...idea,
                        updatedAt: Date.now(),
                      })
                    }
                    className="text-[var(--text-primary)] hover:underline underline-offset-4 cursor-pointer"
                  >
                    Keep
                  </button>
                  <button
                    type="button"
                    onClick={() => onMakeCardFromIdea(idea)}
                    className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Make card
                  </button>
                  <button
                    type="button"
                    onClick={() => onArchiveItem(idea.id)}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Archive
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Search + Tag filter strip */}
      {(activeIdeas.length > 0 || searchQuery || tagFilter) && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search
                className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={1.5}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter ideas"
                aria-label="Filter ideas"
                className="w-full rounded-[6px] pl-8 pr-7 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear filter"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                </button>
              )}
            </div>
          </div>

          {ideaTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
              <button
                type="button"
                onClick={() => setTagFilter(null)}
                className={`cursor-pointer ${
                  tagFilter === null
                    ? 'font-medium text-[var(--text-primary)] underline underline-offset-4'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                All
              </button>
              {ideaTags.map(([tag, count]) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
                  className={`cursor-pointer tabular-nums ${
                    tagFilter === tag
                      ? 'font-medium text-[var(--text-primary)] underline underline-offset-4'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  #{tag} ({count})
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Ideas list */}
      {visibleIdeas.length === 0 ? (
        <div className="py-12 text-center text-[13px] text-[var(--text-secondary)] border-t border-[var(--border-hairline)]">
          {activeIdeas.length === 0
            ? 'Your ideas inbox is quiet. Capture a line above whenever something sparks.'
            : 'No ideas match the current filter.'}
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-hairline)] border-t border-b border-[var(--border-hairline)]">
          {visibleIdeas.map((idea) => {
            const isEditing = editingIdeaId === idea.id;
            const dateStr = new Date(idea.createdAt).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
            });

            return (
              <div
                key={idea.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-2 min-w-0"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  {isEditing ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const nextTitle = editingTitle.trim();
                        if (nextTitle && nextTitle !== idea.title) {
                          onUpsertItem({
                            ...idea,
                            title: nextTitle,
                            updatedAt: Date.now(),
                          });
                        }
                        setEditingIdeaId(null);
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onBlur={() => {
                          const nextTitle = editingTitle.trim();
                          if (nextTitle && nextTitle !== idea.title) {
                            onUpsertItem({
                              ...idea,
                              title: nextTitle,
                              updatedAt: Date.now(),
                            });
                          }
                          setEditingIdeaId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setEditingIdeaId(null);
                          }
                        }}
                        aria-label="Edit idea"
                        className="w-full rounded-[4px] px-2 py-1 text-[14px] bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--text-primary)] focus:outline-none"
                      />
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingIdeaId(idea.id);
                        setEditingTitle(idea.title);
                      }}
                      className="text-left text-[15px] text-[var(--text-primary)] hover:underline underline-offset-4 break-words cursor-pointer"
                    >
                      {idea.title}
                    </button>
                  )}

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--text-muted)]">
                    <span className="tabular-nums">{dateStr}</span>
                    {unsyncedItemIds?.has(idea.id) && (
                      <span>Not synced yet</span>
                    )}
                    {idea.tags.map((tag) => {
                      const norm = normalizeTagName(tag);
                      return (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 text-[var(--text-secondary)]"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setTagFilter(tagFilter === norm ? null : norm)
                            }
                            className="hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            #{norm}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveTagFromIdea(idea, tag)}
                            aria-label={`Remove tag ${norm}`}
                            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <X className="w-2.5 h-2.5" strokeWidth={1.5} />
                          </button>
                        </span>
                      );
                    })}

                    {addingTagForId === idea.id ? (
                      <div className="relative inline-block">
                        <input
                          type="text"
                          autoFocus
                          value={tagDraft}
                          onChange={(e) => setTagDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddTagToIdea(idea, tagDraft);
                            } else if (e.key === 'Escape') {
                              setAddingTagForId(null);
                              setTagDraft('');
                            }
                          }}
                          onBlur={() => {
                            if (tagDraft.trim()) {
                              handleAddTagToIdea(idea, tagDraft);
                            } else {
                              setAddingTagForId(null);
                            }
                          }}
                          placeholder="tag"
                          aria-label="New tag"
                          className="w-24 bg-transparent border-b border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] focus:outline-none"
                        />
                        {tagSuggestions.length > 0 && (
                          <div className="absolute left-0 top-6 z-20 w-40 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[12px]">
                            {tagSuggestions.map((sug) => (
                              <button
                                key={sug}
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  handleAddTagToIdea(idea, sug);
                                }}
                                className="w-full text-left px-2.5 py-1 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                              >
                                #{sug}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setAddingTagForId(idea.id);
                          setTagDraft('');
                        }}
                        className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        + tag
                      </button>
                    )}
                  </div>
                </div>

                {/* Plain-text actions */}
                <div className="flex flex-wrap items-center gap-3 text-[12px] shrink-0">
                  <button
                    type="button"
                    onClick={() => onMakeCardFromIdea(idea)}
                    className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Make card
                  </button>
                  <button
                    type="button"
                    onClick={() => onMakeNoteFromIdea(idea)}
                    className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Make note
                  </button>
                  <button
                    type="button"
                    onClick={() => onArchiveItem(idea.id)}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Archive
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
