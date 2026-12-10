import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, MoreHorizontal, Plus, Search, X } from 'lucide-react';
import type {
  FailureFix,
  FailureItemData,
  RecipeItemData,
  ShotItemData,
  TakeItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  collectKnownAiTools,
  computeByToolRows,
  computeFailureStats,
  createBlankFailureItem,
  isFailureItem,
  isRecipeItem,
  normalizeFailureData,
  type StatsRange,
} from '../utils/recipeFailureHelpers.ts';
import { normalizeShotData, normalizeTakeData } from '../utils/shotsHelpers.ts';
import { getTodayIso, normalizeTagName, toLocalIsoDate } from '../utils/taskHelpers.ts';
import { getIncomingBacklinks, getOutgoingLinks } from '../utils/workspaceData.ts';

interface FailuresViewProps {
  allItems: WorkspaceItem[];
  allWorkspaceTags: string[];
  selectedFailureId: string | null;
  newFailureSignal?: number;
  onSelectFailureId: (id: string | null) => void;
  onUpsertItem: (item: WorkspaceItem, options?: { skipUndo?: boolean }) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onDuplicateItem: (item: WorkspaceItem) => WorkspaceItem;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
}

const RANGE_OPTIONS: { id: StatsRange; label: string }[] = [
  { id: '30d', label: 'Last 30 days' },
  { id: '90d', label: 'Last 90 days' },
  { id: 'all', label: 'All time' },
];

export function FailuresView({
  allItems,
  allWorkspaceTags,
  selectedFailureId,
  newFailureSignal = 0,
  onSelectFailureId,
  onUpsertItem,
  onArchiveItem,
  onDeleteForeverItem,
  onDuplicateItem,
  onOpenLinkedItem,
}: FailuresViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [range, setRange] = useState<StatsRange>('30d');
  const [newCauseInput, setNewCauseInput] = useState('');
  const [newFixText, setNewFixText] = useState('');
  const [newFixTool, setNewFixTool] = useState('');
  const [newFixDate, setNewFixDate] = useState(() => getTodayIso());
  const [newFixLinkedId, setNewFixLinkedId] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [linkQuery, setLinkQuery] = useState('');
  const [itemMenuOpen, setItemMenuOpen] = useState(false);
  const [confirmDeleteForever, setConfirmDeleteForever] = useState(false);

  // Debounced local draft for smooth typing + minimal Firestore writes
  const [draftItem, setDraftItem] =
    useState<WorkspaceItem<FailureItemData> | null>(null);
  const dirtyRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const draftRef = useRef<WorkspaceItem<FailureItemData> | null>(null);
  draftRef.current = draftItem;

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const itemMenuRef = useRef<HTMLDivElement | null>(null);
  const lastNewSignalRef = useRef(newFailureSignal);

  const activeItemsMap = useMemo(() => {
    const map = new Map<string, WorkspaceItem>();
    for (const item of allItems) {
      if (item.archivedAt === null) map.set(item.id, item);
    }
    return map;
  }, [allItems]);

  const activeFailures = useMemo(
    () =>
      allItems
        .filter(
          (i): i is WorkspaceItem<FailureItemData> =>
            i.archivedAt === null && isFailureItem(i)
        )
        .map((i) => ({
          ...i,
          data: normalizeFailureData(i.data, i.title),
        })),
    [allItems]
  );

  const knownTools = useMemo(() => collectKnownAiTools(allItems), [allItems]);

  const linkableFixTargets = useMemo(() => {
    const recipes = allItems
      .filter(
        (i): i is WorkspaceItem<RecipeItemData> =>
          i.archivedAt === null && isRecipeItem(i)
      )
      .map((r) => ({
        id: r.id,
        label: `Recipe: ${r.title || 'Untitled recipe'}`,
      }));

    const keptTakes = allItems
      .filter((i): i is WorkspaceItem<TakeItemData> => {
        if (i.archivedAt !== null || i.type !== 'take') return false;
        return normalizeTakeData(i.data as Partial<TakeItemData>).verdict === 'keep';
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 40)
      .map((t) => {
        const td = normalizeTakeData(t.data);
        const shot = activeItemsMap.get(td.shotId) as
          | WorkspaceItem<ShotItemData>
          | undefined;
        const shotLabel = shot
          ? normalizeShotData(shot.data).number || shot.title
          : 'Shot';
        return {
          id: t.id,
          label: `Take: ${shotLabel} #${td.takeNumber}${
            td.tool ? ` (${td.tool})` : ''
          }`,
        };
      });

    return { recipes, keptTakes };
  }, [activeItemsMap, allItems]);

  const failureStatsById = useMemo(() => {
    const map = new Map<
      string,
      ReturnType<typeof computeFailureStats>
    >();
    const now = Date.now();
    for (const f of activeFailures) {
      map.set(f.id, computeFailureStats(f, allItems, range, now));
    }
    return map;
  }, [activeFailures, allItems, range]);

  const sortedFilteredFailures = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = activeFailures.filter((f) => {
      if (!q) return true;
      return (
        f.title.toLowerCase().includes(q) ||
        f.data.name.toLowerCase().includes(q) ||
        f.data.whatItLooksLike.toLowerCase().includes(q) ||
        f.data.possibleCauses.some((c) => c.toLowerCase().includes(q)) ||
        f.data.fixes.some(
          (fx) =>
            fx.text.toLowerCase().includes(q) ||
            fx.tool.toLowerCase().includes(q)
        ) ||
        f.tags.some((t) => t.toLowerCase().includes(q))
      );
    });

    return [...list].sort((a, b) => {
      const sa = failureStatsById.get(a.id);
      const sb = failureStatsById.get(b.id);
      const countDiff = (sb?.count ?? 0) - (sa?.count ?? 0);
      if (countDiff !== 0) return countDiff;
      const lastDiff = (sb?.lastSeenMs ?? 0) - (sa?.lastSeenMs ?? 0);
      if (lastDiff !== 0) return lastDiff;
      return (a.title || a.data.name).localeCompare(b.title || b.data.name);
    });
  }, [activeFailures, failureStatsById, searchQuery]);

  const byToolRows = useMemo(
    () => computeByToolRows(allItems, range),
    [allItems, range]
  );

  const selectedSourceItem = useMemo(() => {
    if (!selectedFailureId) return null;
    return activeFailures.find((f) => f.id === selectedFailureId) ?? null;
  }, [activeFailures, selectedFailureId]);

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

  const handleSelectFailure = useCallback(
    (id: string | null) => {
      if (id !== selectedFailureId) {
        flushPendingDraft();
      }
      onSelectFailureId(id);
    },
    [flushPendingDraft, onSelectFailureId, selectedFailureId]
  );

  // Auto-select first failure on desktop when none selected
  useEffect(() => {
    if (selectedFailureId) return;
    if (typeof window !== 'undefined' && window.innerWidth >= 700) {
      if (sortedFilteredFailures.length > 0) {
        onSelectFailureId(sortedFilteredFailures[0].id);
      }
    }
  }, [onSelectFailureId, selectedFailureId, sortedFilteredFailures]);

  const createNewFailure = useCallback(() => {
    flushPendingDraft();
    const created = createBlankFailureItem('Untitled failure');
    onUpsertItem(created);
    onSelectFailureId(created.id);
    window.setTimeout(() => {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    }, 40);
  }, [flushPendingDraft, onSelectFailureId, onUpsertItem]);

  useEffect(() => {
    if (newFailureSignal > lastNewSignalRef.current) {
      lastNewSignalRef.current = newFailureSignal;
      createNewFailure();
    }
  }, [createNewFailure, newFailureSignal]);

  useEffect(() => {
    setItemMenuOpen(false);
    setConfirmDeleteForever(false);
    setNewCauseInput('');
    setNewFixText('');
    setNewFixTool('');
    setNewFixDate(getTodayIso());
    setNewFixLinkedId('');
    setLinkQuery('');
    setTagInput('');
  }, [selectedSourceItem?.id]);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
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
  }, [itemMenuOpen]);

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
        prev: WorkspaceItem<FailureItemData>
      ) => WorkspaceItem<FailureItemData>,
      immediate = false
    ) => {
      const base = draftRef.current;
      if (!base) return;
      const next = updater(base);
      const synced: WorkspaceItem<FailureItemData> = {
        ...next,
        body: next.data.whatItLooksLike,
        data: {
          ...next.data,
          name: next.title,
        },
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

  const selectedStats = useMemo(() => {
    if (!currentItem) return null;
    return computeFailureStats(currentItem, allItems, range);
  }, [allItems, currentItem, range]);

  const handleAddCause = () => {
    if (!currentItem || !newCauseInput.trim()) return;
    const text = newCauseInput.trim();
    scheduleDraftSave(
      (prev) => ({
        ...prev,
        data: {
          ...prev.data,
          possibleCauses: [...prev.data.possibleCauses, text],
        },
      }),
      true
    );
    setNewCauseInput('');
  };

  const handleAddFix = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentItem || !newFixText.trim()) return;
    const fx: FailureFix = {
      id: `fix-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 5)}`,
      text: newFixText.trim(),
      tool: newFixTool.trim(),
      date: newFixDate.trim() || getTodayIso(),
      linkedItemId: newFixLinkedId.trim(),
    };
    scheduleDraftSave(
      (prev) => ({
        ...prev,
        data: {
          ...prev.data,
          fixes: [fx, ...prev.data.fixes],
        },
      }),
      true
    );
    setNewFixText('');
    setNewFixTool('');
    setNewFixLinkedId('');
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

  const showMobileDetail = Boolean(selectedFailureId && currentItem);

  return (
    <div className="w-full min-h-[calc(100dvh-56px)] flex flex-col min-[700px]:flex-row min-w-0">
      {/* Left Pane: Failures List & By Tool Table */}
      <aside
        aria-label="Failures list"
        className={`${
          showMobileDetail ? 'hidden min-[700px]:flex' : 'flex'
        } flex-col w-full min-[700px]:w-[280px] lg:w-[340px] shrink-0 border-b min-[700px]:border-b-0 min-[700px]:border-r border-[var(--border-hairline)] bg-[var(--bg-page)] min-w-0`}
      >
        <div className="p-3 border-b border-[var(--border-hairline)] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-tap-target
              onClick={createNewFailure}
              className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>New failure</span>
            </button>
            <span className="text-[12px] text-[var(--text-secondary)] tabular-nums">
              {sortedFilteredFailures.length}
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
              placeholder="Search failures, fixes, #tags"
              aria-label="Search failures"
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

          {/* Range switch */}
          <div
            role="group"
            aria-label="Failure statistics range"
            className="flex items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5 text-[11px]"
          >
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`flex-1 py-1 px-1.5 rounded-[4px] truncate cursor-pointer transition-colors ${
                  range === opt.id
                    ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto kanban-scroll">
          {sortedFilteredFailures.length === 0 ? (
            <div className="p-5 text-[13px] text-[var(--text-secondary)] space-y-2">
              <p>
                {activeFailures.length === 0
                  ? 'No failure modes recorded yet. Rejecting a take with a reason adds one here automatically.'
                  : 'No failures match this search.'}
              </p>
              {activeFailures.length === 0 && (
                <button
                  type="button"
                  onClick={createNewFailure}
                  className="text-[var(--text-primary)] underline underline-offset-4 cursor-pointer"
                >
                  Add a failure mode
                </button>
              )}
            </div>
          ) : (
            sortedFilteredFailures.map((failure) => {
              const stats = failureStatsById.get(failure.id);
              const isSelected = currentItem?.id === failure.id;
              const count = stats?.count ?? 0;
              const fixCount = failure.data.fixes.length;
              return (
                <button
                  key={failure.id}
                  type="button"
                  onClick={() => handleSelectFailure(failure.id)}
                  className={`w-full text-left px-3 py-2.5 border-b border-[var(--border-hairline)] transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--bg-subtle)]'
                      : 'hover:bg-[var(--bg-subtle)]/40'
                  }`}
                >
                  <div className="text-[14px] font-medium text-[var(--text-primary)] truncate">
                    {failure.title || failure.data.name || 'Untitled failure'}
                  </div>
                  <div className="text-[12px] text-[var(--text-secondary)] truncate mt-0.5 tabular-nums">
                    {count} {count === 1 ? 'time' : 'times'} ·{' '}
                    {stats?.lastSeenDate
                      ? `last ${stats.lastSeenDate}`
                      : 'none in range'}{' '}
                    · {fixCount} {fixCount === 1 ? 'fix' : 'fixes'}
                  </div>
                </button>
              );
            })
          )}

          {/* By tool table */}
          <div className="p-3 border-t border-[var(--border-hairline)] space-y-2">
            <div className="text-[12px] font-medium text-[var(--text-primary)]">
              By tool
            </div>
            {byToolRows.length === 0 ? (
              <p className="text-[12px] text-[var(--text-muted)]">
                No takes logged in this range.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12px] border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] text-[var(--text-secondary)] font-normal">
                      <th className="py-1.5 pr-2 font-normal">Tool</th>
                      <th className="py-1.5 px-1.5 font-normal text-right">
                        Takes
                      </th>
                      <th className="py-1.5 px-1.5 font-normal text-right">
                        Kept
                      </th>
                      <th className="py-1.5 pl-1.5 font-normal text-right">
                        Rejected
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)] tabular-nums">
                    {byToolRows.map((row) => (
                      <tr key={row.tool} className="text-[var(--text-primary)]">
                        <td className="py-1.5 pr-2 max-w-[110px] truncate">
                          {row.tool}
                        </td>
                        <td className="py-1.5 px-1.5 text-right text-[var(--text-secondary)]">
                          {row.takes}
                        </td>
                        <td className="py-1.5 px-1.5 text-right text-[var(--text-secondary)]">
                          {row.kept}
                        </td>
                        <td className="py-1.5 pl-1.5 text-right text-[var(--text-secondary)] whitespace-nowrap">
                          {row.rejected} ({row.rejectedPctLabel})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Right Pane: Failure Detail */}
      <section
        aria-label="Failure detail"
        className={`${
          showMobileDetail ? 'flex' : 'hidden min-[700px]:flex'
        } flex-1 flex-col min-w-0 bg-[var(--bg-page)]`}
      >
        {!currentItem ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <p className="text-[14px] text-[var(--text-secondary)] max-w-sm">
              Select a failure mode from the list to inspect takes, causes, and fixes.
            </p>
            <button
              type="button"
              onClick={createNewFailure}
              className="px-3.5 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
            >
              New failure
            </button>
          </div>
        ) : (
          <div className="w-full max-w-3xl mx-auto px-4 sm:px-8 py-6 space-y-6 min-w-0">
            {/* Mobile back bar */}
            <div className="min-[700px]:hidden flex items-center justify-between pb-2 border-b border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={() => handleSelectFailure(null)}
                className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                <span>All failures</span>
              </button>
              <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                {selectedStats?.count ?? 0} seen
              </span>
            </div>

            {/* Name & Actions */}
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-3">
                <input
                  ref={nameInputRef}
                  type="text"
                  value={currentItem.title}
                  onChange={(e) =>
                    scheduleDraftSave((prev) => ({
                      ...prev,
                      title: e.target.value,
                    }))
                  }
                  onBlur={flushPendingDraft}
                  placeholder="Failure name"
                  aria-label="Failure name"
                  className="flex-1 min-w-0 text-[20px] font-medium text-[var(--text-primary)] bg-transparent border-b border-transparent focus:border-[var(--border-strong)] focus:outline-none pb-1"
                />

                <div className="relative shrink-0" ref={itemMenuRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setItemMenuOpen((prev) => !prev);
                      setConfirmDeleteForever(false);
                    }}
                    aria-label="Failure actions"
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
                          onSelectFailureId(copy.id);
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
                          onSelectFailureId(null);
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
                            onSelectFailureId(null);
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
                  Seen {selectedStats?.count ?? 0}{' '}
                  {(selectedStats?.count ?? 0) === 1 ? 'time' : 'times'}
                </span>
                <span>
                  {selectedStats?.lastSeenDate
                    ? `Last seen ${selectedStats.lastSeenDate}`
                    : 'No takes in selected range'}
                </span>
                <span>
                  {RANGE_OPTIONS.find((r) => r.id === range)?.label}
                </span>
              </div>
            </div>

            {/* What it looks like */}
            <div>
              <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                What it looks like
              </label>
              <textarea
                rows={3}
                value={currentItem.data.whatItLooksLike}
                onChange={(e) =>
                  scheduleDraftSave((prev) => ({
                    ...prev,
                    data: { ...prev.data, whatItLooksLike: e.target.value },
                  }))
                }
                onBlur={flushPendingDraft}
                placeholder="Describe the artifact, drift, or motion glitch..."
                className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </div>

            {/* Possible causes */}
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2.5">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                Possible causes ({currentItem.data.possibleCauses.length})
              </div>

              {currentItem.data.possibleCauses.length > 0 && (
                <div className="space-y-1.5">
                  {currentItem.data.possibleCauses.map((cause, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-1.5"
                    >
                      <input
                        type="text"
                        value={cause}
                        onChange={(e) =>
                          scheduleDraftSave((prev) => ({
                            ...prev,
                            data: {
                              ...prev.data,
                              possibleCauses: prev.data.possibleCauses.map(
                                (c, i) => (i === idx ? e.target.value : c)
                              ),
                            },
                          }))
                        }
                        onBlur={flushPendingDraft}
                        className="flex-1 min-w-0 text-[13px] text-[var(--text-primary)] bg-transparent focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          scheduleDraftSave(
                            (prev) => ({
                              ...prev,
                              data: {
                                ...prev.data,
                                possibleCauses:
                                  prev.data.possibleCauses.filter(
                                    (_, i) => i !== idx
                                  ),
                              },
                            }),
                            true
                          )
                        }
                        aria-label="Remove cause"
                        className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newCauseInput}
                  onChange={(e) => setNewCauseInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCause();
                    }
                  }}
                  placeholder="Add a possible cause..."
                  className="flex-1 min-w-[180px] rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!newCauseInput.trim()}
                  onClick={handleAddCause}
                  className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] disabled:opacity-45 cursor-pointer"
                >
                  Add cause
                </button>
              </div>
            </div>

            {/* Fixes */}
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                Fixes ({currentItem.data.fixes.length})
              </div>

              {currentItem.data.fixes.length > 0 && (
                <div className="divide-y divide-[var(--border-hairline)] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)]">
                  {currentItem.data.fixes.map((fx) => {
                    const linkedTarget = fx.linkedItemId
                      ? activeItemsMap.get(fx.linkedItemId) ?? null
                      : null;
                    return (
                      <div key={fx.id} className="p-3 space-y-1.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="text-[13px] text-[var(--text-primary)] whitespace-pre-wrap break-words flex-1 min-w-0">
                            {fx.text}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              scheduleDraftSave(
                                (prev) => ({
                                  ...prev,
                                  data: {
                                    ...prev.data,
                                    fixes: prev.data.fixes.filter(
                                      (item) => item.id !== fx.id
                                    ),
                                  },
                                }),
                                true
                              )
                            }
                            aria-label="Remove fix"
                            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--text-secondary)] tabular-nums">
                          {fx.tool && <span>{fx.tool}</span>}
                          {fx.date && <span>{fx.date}</span>}
                          {linkedTarget && (
                            <button
                              type="button"
                              onClick={() => onOpenLinkedItem(linkedTarget)}
                              className="text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                            >
                              {linkedTarget.title || 'Open linked item'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <form
                onSubmit={handleAddFix}
                className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 space-y-2.5"
              >
                <textarea
                  rows={2}
                  value={newFixText}
                  onChange={(e) => setNewFixText(e.target.value)}
                  placeholder="Describe what fixed it..."
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    list="failure-tool-suggestions"
                    value={newFixTool}
                    onChange={(e) => setNewFixTool(e.target.value)}
                    placeholder="Tool (optional)"
                    className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                  />
                  <datalist id="failure-tool-suggestions">
                    {knownTools.map((t) => (
                      <option key={t} value={t} />
                    ))}
                  </datalist>

                  <input
                    type="date"
                    value={newFixDate}
                    onChange={(e) => setNewFixDate(e.target.value)}
                    aria-label="Fix date"
                    className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                  />

                  <select
                    value={newFixLinkedId}
                    onChange={(e) => setNewFixLinkedId(e.target.value)}
                    aria-label="Link recipe or take where fix worked"
                    className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                  >
                    <option value="">Link recipe or take (optional)</option>
                    {linkableFixTargets.recipes.length > 0 && (
                      <optgroup label="Recipes">
                        {linkableFixTargets.recipes.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {linkableFixTargets.keptTakes.length > 0 && (
                      <optgroup label="Kept takes">
                        {linkableFixTargets.keptTakes.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={!newFixText.trim()}
                    className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-45 cursor-pointer"
                  >
                    Add fix
                  </button>
                </div>
              </form>
            </div>

            {/* Linked takes (newest first) */}
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2.5">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                Linked takes ({selectedStats?.linkedTakes.length ?? 0})
              </div>

              {!selectedStats || selectedStats.linkedTakes.length === 0 ? (
                <p className="text-[12px] text-[var(--text-muted)]">
                  No rejected takes linked in this range.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)]">
                  {selectedStats.linkedTakes.map((take) => {
                    const td = normalizeTakeData(take.data);
                    const shot = activeItemsMap.get(td.shotId) as
                      | WorkspaceItem<ShotItemData>
                      | undefined;
                    const shotLabel = shot
                      ? `${normalizeShotData(shot.data).number || shot.title}`
                      : take.title;
                    const takeTitle = `${shotLabel} · Take ${td.takeNumber}`;
                    const dateStr = toLocalIsoDate(
                      new Date(take.updatedAt || take.createdAt)
                    );
                    return (
                      <div
                        key={take.id}
                        className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[13px]"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenLinkedItem(take)}
                          className="text-left text-[var(--text-primary)] hover:underline truncate cursor-pointer"
                        >
                          {takeTitle}
                        </button>
                        <div className="text-[12px] text-[var(--text-secondary)] tabular-nums shrink-0">
                          {td.tool.trim() || 'No tool'} · {dateStr}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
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
                  list="failure-workspace-tags"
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
                <datalist id="failure-workspace-tags">
                  {allWorkspaceTags.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>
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
                  placeholder="Link to... search recipes, shots, or notes"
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
