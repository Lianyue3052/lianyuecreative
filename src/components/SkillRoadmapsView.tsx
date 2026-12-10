import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  Filter,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  RoadmapEntry,
  RoadmapItemData,
  RoadmapPlacement,
  RoadmapStage,
  SkillItemData,
  SkillPriority,
  SkillStatus,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  SKILL_LEVEL_NAMES,
  SKILL_PRIORITY_LABELS,
  SKILL_STATUS_LABELS,
  SKILL_STATUS_ORDER,
  collectAllSkillTools,
  createBlankRoadmapItem,
  createBlankSkillItem,
  createRoadmapEntry,
  createRoadmapStage,
  exportRoadmapToMarkdown,
  filterSkillsForLibrary,
  getRoadmapCoreProgress,
  getRoadmapMarkdownFilename,
  getSkillLevelName,
  getSkillsInProgressCount,
  groupSkillsByLens,
  isRoadmapItem,
  isSkillItem,
} from '../utils/skillRoadmapHelpers.ts';
import { isItemArchived } from '../utils/workspaceData.ts';

interface SkillRoadmapsViewProps {
  allItems: WorkspaceItem[];
  selectedRoadmapId: string | null;
  subroute: 'library' | null;
  learningSkillLimit: number;
  onSelectRoadmapId: (id: string | null) => void;
  onOpenLibrary: () => void;
  onOpenSkill: (skillId: string) => void;
  onUpsertItem: (item: WorkspaceItem) => void;
  onDuplicateItem: (item: WorkspaceItem) => WorkspaceItem;
  onArchiveItem: (itemId: string) => void;
  onOpenSettingsData: () => void;
}

type MapFilterMode = 'all' | 'core' | 'learning' | 'now';

interface SpineRow {
  rowKey: string;
  core: RoadmapEntry | null;
  left: RoadmapEntry[];
  right: RoadmapEntry[];
}

function buildStageSpineRows(entries: RoadmapEntry[]): SpineRow[] {
  const rows: SpineRow[] = [];
  let pendingLeft: RoadmapEntry[] = [];
  let pendingRight: RoadmapEntry[] = [];

  for (const entry of entries) {
    if (entry.placement === 'main') {
      if (pendingLeft.length > 0 || pendingRight.length > 0) {
        if (rows.length > 0) {
          rows[rows.length - 1].left.push(...pendingLeft);
          rows[rows.length - 1].right.push(...pendingRight);
        } else {
          rows.push({
            rowKey: `orphan-${entry.id}`,
            core: null,
            left: [...pendingLeft],
            right: [...pendingRight],
          });
        }
        pendingLeft = [];
        pendingRight = [];
      }
      rows.push({
        rowKey: entry.id,
        core: entry,
        left: [],
        right: [],
      });
    } else if (entry.placement === 'left') {
      if (rows.length > 0 && rows[rows.length - 1].core) {
        rows[rows.length - 1].left.push(entry);
      } else {
        pendingLeft.push(entry);
      }
    } else {
      if (rows.length > 0 && rows[rows.length - 1].core) {
        rows[rows.length - 1].right.push(entry);
      } else {
        pendingRight.push(entry);
      }
    }
  }

  if (pendingLeft.length > 0 || pendingRight.length > 0) {
    if (rows.length > 0) {
      rows[rows.length - 1].left.push(...pendingLeft);
      rows[rows.length - 1].right.push(...pendingRight);
    } else {
      rows.push({
        rowKey: `tail-${pendingLeft[0]?.id ?? pendingRight[0]?.id ?? 'row'}`,
        core: null,
        left: pendingLeft,
        right: pendingRight,
      });
    }
  }

  return rows;
}

export function SkillRoadmapsView({
  allItems,
  selectedRoadmapId,
  subroute,
  learningSkillLimit,
  onSelectRoadmapId,
  onOpenLibrary,
  onOpenSkill,
  onUpsertItem,
  onDuplicateItem,
  onArchiveItem,
  onOpenSettingsData,
}: SkillRoadmapsViewProps) {
  const [creatingRoadmap, setCreatingRoadmap] = useState(false);
  const [newRoadmapTitle, setNewRoadmapTitle] = useState('');
  const [listMenuOpenId, setListMenuOpenId] = useState<string | null>(null);

  // Library state
  const [libraryQuery, setLibraryQuery] = useState('');
  const [libraryLens, setLibraryLens] = useState<'function' | 'discipline'>(
    'function'
  );
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);
  const [filterStatus, setFilterStatus] = useState<SkillStatus | 'all'>('all');
  const [filterPriority, setFilterPriority] = useState<
    SkillPriority | 'all' | 'none'
  >('all');
  const [filterTool, setFilterTool] = useState<string>('all');
  const [filterLevel, setFilterLevel] = useState<number | 'all'>('all');
  const [creatingSkill, setCreatingSkill] = useState(false);
  const [newSkillTitle, setNewSkillTitle] = useState('');

  // Roadmap detail state
  const [mapFilter, setMapFilter] = useState<MapFilterMode>('all');
  const [editMode, setEditMode] = useState(false);
  const [mapMenuOpen, setMapMenuOpen] = useState(false);
  const [confirmDeleteMap, setConfirmDeleteMap] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [summaryDraft, setSummaryDraft] = useState('');
  const [editingTitle, setEditingTitle] = useState(false);
  const [newStageTitle, setNewStageTitle] = useState('');
  const [addingStageInline, setAddingStageInline] = useState(false);
  const [stageSearchQueries, setStageSearchQueries] = useState<
    Record<string, string>
  >({});
  const [stageAddPlacement, setStageAddPlacement] = useState<
    Record<string, RoadmapPlacement>
  >({});
  const [openMoveEntryId, setOpenMoveEntryId] = useState<string | null>(null);
  const [dragEntry, setDragEntry] = useState<{
    stageId: string;
    entryId: string;
  } | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);

  const activeSkills = useMemo(
    () =>
      allItems.filter(
        (i): i is WorkspaceItem<SkillItemData> =>
          isSkillItem(i) && !isItemArchived(i)
      ),
    [allItems]
  );

  const skillById = useMemo(
    () => new Map(activeSkills.map((s) => [s.id, s])),
    [activeSkills]
  );

  const activeRoadmaps = useMemo(
    () =>
      allItems.filter(
        (i): i is WorkspaceItem<RoadmapItemData> =>
          isRoadmapItem(i) && !isItemArchived(i)
      ),
    [allItems]
  );

  const selectedRoadmap = useMemo(
    () =>
      selectedRoadmapId
        ? activeRoadmaps.find((r) => r.id === selectedRoadmapId) ?? null
        : null,
    [activeRoadmaps, selectedRoadmapId]
  );

  const lastSyncedMapIdRef = useRef<string | null>(null);
  if (selectedRoadmap && lastSyncedMapIdRef.current !== selectedRoadmap.id) {
    lastSyncedMapIdRef.current = selectedRoadmap.id;
    setTitleDraft(selectedRoadmap.title);
    setSummaryDraft(selectedRoadmap.data.summary);
    setEditMode(false);
    setEditingTitle(false);
    setMapMenuOpen(false);
    setConfirmDeleteMap(false);
    setOpenMoveEntryId(null);
  } else if (!selectedRoadmap) {
    lastSyncedMapIdRef.current = null;
  }

  const learningCount = useMemo(
    () => getSkillsInProgressCount(activeSkills),
    [activeSkills]
  );
  const learningOverLimit = learningCount > Math.max(1, learningSkillLimit);

  const allTools = useMemo(
    () => collectAllSkillTools(activeSkills),
    [activeSkills]
  );

  const filteredLibrarySkills = useMemo(
    () =>
      filterSkillsForLibrary(activeSkills, {
        query: libraryQuery,
        status: filterStatus,
        priority: filterPriority,
        tool: filterTool,
        level: filterLevel,
      }),
    [
      activeSkills,
      libraryQuery,
      filterStatus,
      filterPriority,
      filterTool,
      filterLevel,
    ]
  );

  const libraryGroups = useMemo(
    () => groupSkillsByLens(filteredLibrarySkills, libraryLens),
    [filteredLibrarySkills, libraryLens]
  );

  const hasActiveLibraryFilters =
    filterStatus !== 'all' ||
    filterPriority !== 'all' ||
    filterTool !== 'all' ||
    filterLevel !== 'all';

  const handleCreateRoadmap = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newRoadmapTitle.trim();
    if (!title) return;
    const created = createBlankRoadmapItem(title);
    onUpsertItem(created);
    setNewRoadmapTitle('');
    setCreatingRoadmap(false);
    onSelectRoadmapId(created.id);
  };

  const handleCreateSkillFromLibrary = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newSkillTitle.trim();
    if (!title) return;
    const created = createBlankSkillItem(title);
    onUpsertItem(created);
    setNewSkillTitle('');
    setCreatingSkill(false);
    onOpenSkill(created.id);
  };

  // --- SUBVIEW 2: SKILL LIBRARY (#/roadmaps/library) ---
  if (subroute === 'library') {
    return (
      <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 py-6 space-y-5 overflow-x-hidden">
        {/* Breadcrumb + Heading */}
        <div className="space-y-2 pb-4 border-b border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={() => onSelectRoadmapId(null)}
            className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Roadmaps</span>
          </button>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-[18px] font-medium text-[var(--text-primary)]">
                Skill library
              </h1>
              <p className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                {filteredLibrarySkills.length} of {activeSkills.length}{' '}
                {activeSkills.length === 1 ? 'skill' : 'skills'}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setCreatingSkill(true)}
              className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" strokeWidth={1.5} />
              <span>New skill</span>
            </button>
          </div>
        </div>

        {learningOverLimit && (
          <p className="text-[12px] text-[var(--text-muted)]">
            You have {learningCount} skills in progress. Consider pausing some.
          </p>
        )}

        {creatingSkill && (
          <form
            onSubmit={handleCreateSkillFromLibrary}
            className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 flex flex-wrap items-center gap-2"
          >
            <input
              type="text"
              autoFocus
              value={newSkillTitle}
              onChange={(e) => setNewSkillTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setCreatingSkill(false);
                  setNewSkillTitle('');
                }
              }}
              placeholder="Skill title"
              aria-label="New skill title"
              className="flex-1 min-w-[180px] rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newSkillTitle.trim()}
              className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] disabled:opacity-40 cursor-pointer"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => {
                setCreatingSkill(false);
                setNewSkillTitle('');
              }}
              className="px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Cancel
            </button>
          </form>
        )}

        {/* Controls: Search, Lens switch, Filter popover */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search
              className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.5}
            />
            <input
              type="text"
              value={libraryQuery}
              onChange={(e) => setLibraryQuery(e.target.value)}
              placeholder="Search skills, tools, disciplines..."
              aria-label="Search skill library"
              className="w-full rounded-[6px] pl-8 pr-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Plain text lens switch */}
            <div
              role="group"
              aria-label="Group skills by"
              className="inline-flex items-center gap-3 text-[13px]"
            >
              <button
                type="button"
                onClick={() => setLibraryLens('function')}
                className={`cursor-pointer ${
                  libraryLens === 'function'
                    ? 'font-medium text-[var(--text-primary)] underline underline-offset-4'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                By function
              </button>
              <button
                type="button"
                onClick={() => setLibraryLens('discipline')}
                className={`cursor-pointer ${
                  libraryLens === 'discipline'
                    ? 'font-medium text-[var(--text-primary)] underline underline-offset-4'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                By discipline
              </button>
            </div>

            {/* Filter Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setFilterPopoverOpen((p) => !p)}
                aria-expanded={filterPopoverOpen}
                className={`px-2.5 py-1.5 rounded-[6px] border text-[12px] inline-flex items-center gap-1.5 cursor-pointer ${
                  hasActiveLibraryFilters
                    ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Filter className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Filter</span>
              </button>

              {filterPopoverOpen && (
                <div className="absolute right-0 mt-1.5 z-40 w-64 max-w-[calc(100vw-32px)] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] p-3 space-y-3 text-[12px]">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[var(--text-primary)]">
                      Filter skills
                    </span>
                    {hasActiveLibraryFilters && (
                      <button
                        type="button"
                        onClick={() => {
                          setFilterStatus('all');
                          setFilterPriority('all');
                          setFilterTool('all');
                          setFilterLevel('all');
                        }}
                        className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>

                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1">
                      Status
                    </label>
                    <select
                      value={filterStatus}
                      onChange={(e) =>
                        setFilterStatus(e.target.value as SkillStatus | 'all')
                      }
                      className="w-full rounded-[4px] px-2 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    >
                      <option value="all">All</option>
                      {SKILL_STATUS_ORDER.map((st) => (
                        <option key={st} value={st}>
                          {SKILL_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1">
                      Priority
                    </label>
                    <select
                      value={filterPriority}
                      onChange={(e) =>
                        setFilterPriority(
                          e.target.value as SkillPriority | 'all' | 'none'
                        )
                      }
                      className="w-full rounded-[4px] px-2 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    >
                      <option value="all">All</option>
                      <option value="now">Now</option>
                      <option value="next">Next</option>
                      <option value="later">Later</option>
                      <option value="none">None</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1">
                      Tool
                    </label>
                    <select
                      value={filterTool}
                      onChange={(e) => setFilterTool(e.target.value)}
                      className="w-full rounded-[4px] px-2 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    >
                      <option value="all">All tools</option>
                      {allTools.map((tool) => (
                        <option key={tool} value={tool}>
                          {tool}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1">
                      Level
                    </label>
                    <select
                      value={filterLevel === 'all' ? 'all' : String(filterLevel)}
                      onChange={(e) =>
                        setFilterLevel(
                          e.target.value === 'all'
                            ? 'all'
                            : Number(e.target.value)
                        )
                      }
                      className="w-full rounded-[4px] px-2 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    >
                      <option value="all">Any level</option>
                      {SKILL_LEVEL_NAMES.map((name, idx) => (
                        <option key={name} value={idx}>
                          {idx} · {name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Grouped Skill List */}
        {libraryGroups.length === 0 ? (
          <div className="py-12 text-center border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)] px-4 space-y-2">
            <p className="text-[14px] font-medium text-[var(--text-primary)]">
              {activeSkills.length === 0
                ? 'No skills in library yet'
                : 'No skills match your search'}
            </p>
            <p className="text-[13px] text-[var(--text-secondary)]">
              {activeSkills.length === 0
                ? 'Add skills here or import a Markdown skill taxonomy in Settings → Data.'
                : 'Try clearing filters or searching another term.'}
            </p>
            {activeSkills.length === 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onOpenSettingsData}
                  className="text-[13px] text-[var(--text-primary)] underline underline-offset-4 cursor-pointer"
                >
                  Open Settings
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {libraryGroups.map((grp) => (
              <section key={grp.label} className="space-y-2">
                <div className="flex items-baseline justify-between gap-2 pb-1.5 border-b border-[var(--border-hairline)]">
                  <h2 className="text-[13px] font-medium text-[var(--text-primary)]">
                    {grp.label}
                  </h2>
                  <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
                    {grp.skills.length}
                  </span>
                </div>

                <div className="divide-y divide-[var(--border-hairline)]">
                  {grp.skills.map((skill) => {
                    const st = skill.data.status;
                    const pr = skill.data.priority;
                    const secondaryMeta =
                      libraryLens === 'function'
                        ? [skill.data.discipline, skill.data.group]
                            .filter(Boolean)
                            .join(' · ')
                        : [skill.data.function, skill.data.group]
                            .filter(Boolean)
                            .join(' · ');

                    return (
                      <button
                        key={skill.id}
                        type="button"
                        onClick={() => onOpenSkill(skill.id)}
                        className="w-full py-2.5 text-left flex flex-wrap sm:flex-nowrap items-baseline justify-between gap-x-4 gap-y-1 hover:bg-[var(--bg-subtle)]/40 px-1.5 -mx-1.5 rounded-[4px] cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div
                            className={`text-[14px] font-medium truncate ${
                              st === 'skipped'
                                ? 'line-through text-[var(--text-muted)]'
                                : st === 'done'
                                ? 'text-[var(--text-muted)]'
                                : 'text-[var(--text-primary)]'
                            }`}
                          >
                            {skill.title}
                          </div>
                          {(secondaryMeta || skill.data.tools.length > 0) && (
                            <div className="text-[12px] text-[var(--text-secondary)] truncate mt-0.5">
                              {secondaryMeta}
                              {secondaryMeta && skill.data.tools.length > 0
                                ? ' · '
                                : ''}
                              {skill.data.tools.length > 0 && (
                                <span className="text-[var(--text-muted)]">
                                  {skill.data.tools.join(', ')}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-3 text-[12px] tabular-nums shrink-0">
                          {pr === 'now' && (
                            <span style={{ color: 'var(--accent)' }}>Now</span>
                          )}
                          <span
                            style={
                              st === 'learning'
                                ? { color: 'var(--accent)' }
                                : undefined
                            }
                            className={
                              st === 'learning'
                                ? 'font-medium'
                                : 'text-[var(--text-muted)]'
                            }
                          >
                            {SKILL_STATUS_LABELS[st]}
                          </span>
                          <span className="text-[var(--text-muted)]">
                            {skill.data.level} ·{' '}
                            {getSkillLevelName(skill.data.level)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    );
  }

  // --- SUBVIEW 3: SINGLE ROADMAP MAP (#/roadmaps/ID) ---
  if (selectedRoadmap) {
    const updateRoadmapStages = (nextStages: RoadmapStage[]) => {
      onUpsertItem({
        ...selectedRoadmap,
        data: {
          ...selectedRoadmap.data,
          stages: nextStages,
        },
        updatedAt: Date.now(),
      });
    };

    const progress = getRoadmapCoreProgress(selectedRoadmap, skillById);

    const handleSkillNodeKeyDown = (
      e: React.KeyboardEvent<HTMLDivElement>,
      entry: RoadmapEntry,
      skill: WorkspaceItem<SkillItemData>
    ) => {
      if (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4') {
        e.preventDefault();
        e.stopPropagation();
        const statusMap: Record<string, SkillStatus> = {
          '1': 'not_started',
          '2': 'learning',
          '3': 'done',
          '4': 'skipped',
        };
        const nextStatus = statusMap[e.key];
        if (nextStatus && skill.data.status !== nextStatus) {
          onUpsertItem({
            ...skill,
            data: { ...skill.data, status: nextStatus },
            updatedAt: Date.now(),
          });
        }
        return;
      }

      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        onOpenSkill(skill.id);
        return;
      }

      if (
        e.key === 'ArrowDown' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        e.preventDefault();
        e.stopPropagation();
        const container = mapContainerRef.current;
        if (!container) return;
        const nodes = Array.from(
          container.querySelectorAll<HTMLElement>(
            '[data-roadmap-skill-node]'
          )
        ).filter((el) => el.offsetParent !== null);
        const curIdx = nodes.indexOf(e.currentTarget);
        if (curIdx === -1) return;
        const delta =
          e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
        const nextIdx = (curIdx + delta + nodes.length) % nodes.length;
        nodes[nextIdx]?.focus();
      }
      void entry;
    };

    const handleExportMarkdown = () => {
      const md = exportRoadmapToMarkdown(selectedRoadmap, skillById);
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = getRoadmapMarkdownFilename(selectedRoadmap.title);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    };

    const handleAddStage = (e: React.FormEvent) => {
      e.preventDefault();
      const title = newStageTitle.trim();
      if (!title) return;
      updateRoadmapStages([
        ...selectedRoadmap.data.stages,
        createRoadmapStage(title),
      ]);
      setNewStageTitle('');
      setAddingStageInline(false);
    };

    const handleMoveEntry = (
      fromStageId: string,
      entryId: string,
      toStageId: string,
      toPlacement?: RoadmapPlacement,
      targetIndex?: number
    ) => {
      const stages = selectedRoadmap.data.stages;
      const fromStage = stages.find((s) => s.id === fromStageId);
      const movingEntry = fromStage?.entries.find((e) => e.id === entryId);
      if (!movingEntry) return;

      const updatedEntry: RoadmapEntry = {
        ...movingEntry,
        placement: toPlacement ?? movingEntry.placement,
      };

      const withoutEntry = stages.map((st) =>
        st.id === fromStageId
          ? { ...st, entries: st.entries.filter((e) => e.id !== entryId) }
          : st
      );

      const nextStages = withoutEntry.map((st) => {
        if (st.id !== toStageId) return st;
        const nextEntries = [...st.entries];
        if (
          typeof targetIndex === 'number' &&
          targetIndex >= 0 &&
          targetIndex <= nextEntries.length
        ) {
          nextEntries.splice(targetIndex, 0, updatedEntry);
        } else {
          nextEntries.push(updatedEntry);
        }
        return { ...st, entries: nextEntries };
      });

      updateRoadmapStages(nextStages);
    };

    const handleStepEntry = (
      stageId: string,
      entryId: string,
      dir: -1 | 1
    ) => {
      const nextStages = selectedRoadmap.data.stages.map((st) => {
        if (st.id !== stageId) return st;
        const idx = st.entries.findIndex((e) => e.id === entryId);
        if (idx === -1) return st;
        const target = idx + dir;
        if (target < 0 || target >= st.entries.length) return st;
        const copy = [...st.entries];
        const [item] = copy.splice(idx, 1);
        copy.splice(target, 0, item);
        return { ...st, entries: copy };
      });
      updateRoadmapStages(nextStages);
    };

    const renderSkillBox = (
      stage: RoadmapStage,
      entry: RoadmapEntry,
      isBranchLayout: boolean
    ) => {
      const skill = skillById.get(entry.skillId);
      if (!skill) return null;

      const st = skill.data.status;
      const pr = skill.data.priority;
      const isOptional = entry.placement !== 'main';
      const isLearning = st === 'learning';
      const isDone = st === 'done';
      const isSkipped = st === 'skipped';
      const moveMenuOpen = editMode && openMoveEntryId === entry.id;

      return (
        <div
          key={entry.id}
          draggable={editMode}
          onDragStart={(e) => {
            if (!editMode) return;
            e.dataTransfer.effectAllowed = 'move';
            setDragEntry({ stageId: stage.id, entryId: entry.id });
          }}
          onDragOver={(e) => {
            if (editMode && dragEntry) {
              e.preventDefault();
            }
          }}
          onDrop={(e) => {
            if (!editMode || !dragEntry) return;
            e.preventDefault();
            e.stopPropagation();
            if (dragEntry.entryId !== entry.id) {
              const targetIdx = stage.entries.findIndex(
                (item) => item.id === entry.id
              );
              handleMoveEntry(
                dragEntry.stageId,
                dragEntry.entryId,
                stage.id,
                entry.placement,
                targetIdx
              );
            }
            setDragEntry(null);
          }}
          className={`min-w-0 w-full ${
            isBranchLayout ? '' : 'mx-auto max-w-[260px]'
          }`}
        >
          <div
            data-roadmap-skill-node={entry.id}
            role="button"
            tabIndex={0}
            onClick={() => onOpenSkill(skill.id)}
            onKeyDown={(e) => handleSkillNodeKeyDown(e, entry, skill)}
            style={isLearning ? { borderColor: 'var(--accent)' } : undefined}
            className={`group/node w-full rounded-[6px] border px-3 py-2 text-left transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--text-primary)] cursor-pointer ${
              isOptional
                ? 'border-dashed border-[var(--border-hairline)] bg-transparent hover:border-[var(--border-strong)]'
                : 'border-solid border-[var(--border-hairline)] bg-[var(--bg-card)] hover:border-[var(--border-strong)]'
            }`}
          >
            <div className="flex items-baseline justify-between gap-2">
              <span
                className={`text-[13px] font-medium leading-snug break-words min-w-0 ${
                  isSkipped
                    ? 'line-through text-[var(--text-muted)]'
                    : isDone
                    ? 'text-[var(--text-muted)]'
                    : 'text-[var(--text-primary)]'
                }`}
              >
                {skill.title}
              </span>
              {pr === 'now' && (
                <span
                  className="text-[11px] shrink-0"
                  style={{ color: 'var(--accent)' }}
                >
                  Now
                </span>
              )}
            </div>

            {(isLearning || isDone || isSkipped || isOptional) && (
              <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                <span
                  style={isLearning ? { color: 'var(--accent)' } : undefined}
                  className={
                    isLearning ? 'font-medium' : 'text-[var(--text-muted)]'
                  }
                >
                  {SKILL_STATUS_LABELS[st]}
                </span>
                {isOptional && (
                  <span className="text-[var(--text-muted)]">Optional</span>
                )}
              </div>
            )}
          </div>

          {editMode && (
            <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)] px-0.5">
              <button
                type="button"
                onClick={() =>
                  setOpenMoveEntryId((prev) =>
                    prev === entry.id ? null : entry.id
                  )
                }
                className="hover:text-[var(--text-primary)] cursor-pointer"
              >
                Move
              </button>
              <button
                type="button"
                onClick={() =>
                  updateRoadmapStages(
                    selectedRoadmap.data.stages.map((stObj) =>
                      stObj.id === stage.id
                        ? {
                            ...stObj,
                            entries: stObj.entries.filter(
                              (item) => item.id !== entry.id
                            ),
                          }
                        : stObj
                    )
                  )
                }
                aria-label={`Remove ${skill.title} from roadmap`}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Remove
              </button>
            </div>
          )}

          {moveMenuOpen && (
            <div className="mt-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-2 space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() => handleStepEntry(stage.id, entry.id, -1)}
                  className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] cursor-pointer"
                >
                  Up
                </button>
                <button
                  type="button"
                  onClick={() => handleStepEntry(stage.id, entry.id, 1)}
                  className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] cursor-pointer"
                >
                  Down
                </button>
                <select
                  value={entry.placement}
                  onChange={(e) =>
                    handleMoveEntry(
                      stage.id,
                      entry.id,
                      stage.id,
                      e.target.value as RoadmapPlacement
                    )
                  }
                  aria-label="Placement"
                  className="rounded-[4px] px-1.5 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                >
                  <option value="main">Core</option>
                  <option value="left">Left branch</option>
                  <option value="right">Right branch</option>
                </select>
              </div>
              {selectedRoadmap.data.stages.length > 1 && (
                <select
                  value={stage.id}
                  onChange={(e) =>
                    handleMoveEntry(
                      stage.id,
                      entry.id,
                      e.target.value,
                      entry.placement
                    )
                  }
                  aria-label="Stage"
                  className="w-full rounded-[4px] px-2 py-1 bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                >
                  {selectedRoadmap.data.stages.map((stOpt) => (
                    <option key={stOpt.id} value={stOpt.id}>
                      Stage: {stOpt.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>
      );
    };

    const matchesMapFilter = (entry: RoadmapEntry): boolean => {
      const skill = skillById.get(entry.skillId);
      if (!skill) return false;
      if (mapFilter === 'core') return entry.placement === 'main';
      if (mapFilter === 'learning') return skill.data.status === 'learning';
      if (mapFilter === 'now') return skill.data.priority === 'now';
      return true;
    };

    return (
      <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 overflow-x-hidden">
        {/* Header */}
        <div className="space-y-3 pb-4 border-b border-[var(--border-hairline)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onSelectRoadmapId(null)}
              className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Roadmaps</span>
            </button>

            <div className="flex flex-wrap items-center gap-3 text-[12px]">
              <button
                type="button"
                onClick={() => setEditMode((v) => !v)}
                className={`cursor-pointer ${
                  editMode
                    ? 'font-medium text-[var(--text-primary)] underline underline-offset-4'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {editMode ? 'Done editing' : 'Edit'}
              </button>

              <button
                type="button"
                onClick={handleExportMarkdown}
                className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Export Markdown</span>
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMapMenuOpen((v) => !v)}
                  aria-label="Roadmap actions"
                  aria-expanded={mapMenuOpen}
                  className="p-1 rounded-[4px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
                </button>
                {mapMenuOpen && (
                  <div className="absolute right-0 mt-1 z-40 w-44 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[12px]">
                    <button
                      type="button"
                      onClick={() => {
                        setMapMenuOpen(false);
                        const dup = onDuplicateItem(selectedRoadmap);
                        onSelectRoadmapId(dup.id);
                      }}
                      className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMapMenuOpen(false);
                        setEditingTitle(true);
                      }}
                      className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Rename
                    </button>
                    {!confirmDeleteMap ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteMap(true)}
                        className="w-full text-left px-3 py-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        Delete
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setMapMenuOpen(false);
                          onArchiveItem(selectedRoadmap.id);
                          onSelectRoadmapId(null);
                        }}
                        className="w-full text-left px-3 py-1.5 font-medium text-[var(--text-primary)] bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        Confirm delete
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Title & Summary */}
          <div className="space-y-1.5">
            {editingTitle || editMode ? (
              <input
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => {
                  const next = titleDraft.trim() || 'Untitled roadmap';
                  if (next !== selectedRoadmap.title) {
                    onUpsertItem({
                      ...selectedRoadmap,
                      title: next,
                      updatedAt: Date.now(),
                    });
                  }
                  setTitleDraft(next);
                  setEditingTitle(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
                aria-label="Roadmap title"
                className="w-full text-[20px] font-medium bg-transparent border-b border-[var(--border-hairline)] focus:border-[var(--border-strong)] text-[var(--text-primary)] pb-0.5 focus:outline-none"
              />
            ) : (
              <h1 className="text-[20px] font-medium text-[var(--text-primary)]">
                {selectedRoadmap.title}
              </h1>
            )}

            {editMode ? (
              <input
                type="text"
                value={summaryDraft}
                onChange={(e) => setSummaryDraft(e.target.value)}
                onBlur={() => {
                  if (summaryDraft !== selectedRoadmap.data.summary) {
                    onUpsertItem({
                      ...selectedRoadmap,
                      body: summaryDraft,
                      data: {
                        ...selectedRoadmap.data,
                        summary: summaryDraft,
                      },
                      updatedAt: Date.now(),
                    });
                  }
                }}
                placeholder="One-line summary..."
                aria-label="Roadmap summary"
                className="w-full text-[13px] bg-transparent border-b border-[var(--border-hairline)] focus:border-[var(--border-strong)] text-[var(--text-secondary)] pb-0.5 focus:outline-none"
              />
            ) : (
              selectedRoadmap.data.summary && (
                <p className="text-[13px] text-[var(--text-secondary)]">
                  {selectedRoadmap.data.summary}
                </p>
              )
            )}
          </div>

          {/* Core progress line & plain-text filter tabs */}
          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="min-w-[180px] flex-1 max-w-xs space-y-1.5">
              <div className="text-[12px] tabular-nums text-[var(--text-secondary)]">
                Core {progress.done} of {progress.total} done
              </div>
              <div className="w-full h-[2px] bg-[var(--border-hairline)] overflow-hidden">
                <div
                  className="h-full transition-[width] duration-200"
                  style={{
                    width: `${progress.percent}%`,
                    backgroundColor: 'var(--text-secondary)',
                  }}
                />
              </div>
            </div>

            <div
              role="group"
              aria-label="Filter roadmap skills"
              className="flex flex-wrap items-center gap-3 text-[13px]"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'core', label: 'Core only' },
                  { id: 'learning', label: 'Learning' },
                  { id: 'now', label: 'Now' },
                ] as { id: MapFilterMode; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMapFilter(tab.id)}
                  className={`cursor-pointer ${
                    mapFilter === tab.id
                      ? 'font-medium text-[var(--text-primary)] underline underline-offset-4'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {learningOverLimit && (
            <p className="text-[12px] text-[var(--text-muted)] pt-1">
              You have {learningCount} skills in progress. Consider pausing
              some.
            </p>
          )}
        </div>

        {/* Map Body */}
        <div ref={mapContainerRef} className="space-y-8 pb-8">
          {selectedRoadmap.data.stages.length === 0 ? (
            <div className="py-10 text-center border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)] px-4 space-y-2.5">
              <p className="text-[14px] font-medium text-[var(--text-primary)]">
                No stages yet
              </p>
              <p className="text-[13px] text-[var(--text-secondary)]">
                Switch on Edit to add stages and place skills along this
                roadmap.
              </p>
              {!editMode && (
                <button
                  type="button"
                  onClick={() => {
                    setEditMode(true);
                    setAddingStageInline(true);
                  }}
                  className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                >
                  Add first stage
                </button>
              )}
            </div>
          ) : (
            selectedRoadmap.data.stages.map((stage, stageIdx) => {
              const allStageRows = buildStageSpineRows(stage.entries);
              const visibleRows = allStageRows
                .map((row) => {
                  const coreVisible =
                    row.core && matchesMapFilter(row.core) ? row.core : null;
                  const leftVisible = row.left.filter(matchesMapFilter);
                  const rightVisible = row.right.filter(matchesMapFilter);
                  return {
                    ...row,
                    core: coreVisible,
                    left: leftVisible,
                    right: rightVisible,
                  };
                })
                .filter(
                  (r) =>
                    Boolean(r.core) || r.left.length > 0 || r.right.length > 0
                );

              if (visibleRows.length === 0 && !editMode) {
                return null;
              }

              const stageQuery = stageSearchQueries[stage.id] ?? '';
              const trimmedQuery = stageQuery.trim();
              const existingIdsInStage = new Set(
                stage.entries.map((e) => e.skillId)
              );
              const searchMatches = trimmedQuery
                ? activeSkills
                    .filter(
                      (s) =>
                        !existingIdsInStage.has(s.id) &&
                        s.title
                          .toLowerCase()
                          .includes(trimmedQuery.toLowerCase())
                    )
                    .slice(0, 6)
                : [];
              const targetPlacement = stageAddPlacement[stage.id] ?? 'main';

              return (
                <section key={stage.id} className="space-y-3">
                  {/* Stage Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-[var(--border-hairline)]">
                    {editMode ? (
                      <input
                        type="text"
                        value={stage.title}
                        onChange={(e) =>
                          updateRoadmapStages(
                            selectedRoadmap.data.stages.map((s) =>
                              s.id === stage.id
                                ? { ...s, title: e.target.value }
                                : s
                            )
                          )
                        }
                        aria-label={`Stage title ${stage.title}`}
                        className="text-[12px] font-medium tracking-wide bg-transparent border-b border-transparent focus:border-[var(--border-strong)] text-[var(--text-secondary)] focus:outline-none"
                      />
                    ) : (
                      <div className="text-[12px] font-medium tracking-wide text-[var(--text-muted)]">
                        {stage.title}
                      </div>
                    )}

                    {editMode && (
                      <div className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                        <button
                          type="button"
                          disabled={stageIdx === 0}
                          onClick={() => {
                            const copy = [...selectedRoadmap.data.stages];
                            const [moved] = copy.splice(stageIdx, 1);
                            copy.splice(stageIdx - 1, 0, moved);
                            updateRoadmapStages(copy);
                          }}
                          aria-label="Move stage up"
                          className="p-1 hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                        >
                          <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                        <button
                          type="button"
                          disabled={
                            stageIdx === selectedRoadmap.data.stages.length - 1
                          }
                          onClick={() => {
                            const copy = [...selectedRoadmap.data.stages];
                            const [moved] = copy.splice(stageIdx, 1);
                            copy.splice(stageIdx + 1, 0, moved);
                            updateRoadmapStages(copy);
                          }}
                          aria-label="Move stage down"
                          className="p-1 hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                        >
                          <ChevronDown
                            className="w-3.5 h-3.5"
                            strokeWidth={1.5}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateRoadmapStages(
                              selectedRoadmap.data.stages.filter(
                                (s) => s.id !== stage.id
                              )
                            )
                          }
                          aria-label={`Delete stage ${stage.title}`}
                          className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Desktop Two-Sided Spine Map (>= 700px) */}
                  <div className="hidden min-[700px]:block space-y-0">
                    {visibleRows.map((row, rowIdx) => {
                      const hasPrevCore =
                        rowIdx > 0 && visibleRows[rowIdx - 1].core !== null;
                      const hasNextCore =
                        rowIdx < visibleRows.length - 1 &&
                        visibleRows[rowIdx + 1].core !== null;

                      return (
                        <div
                          key={row.rowKey}
                          className="grid grid-cols-[minmax(0,1fr)_20px_minmax(190px,240px)_20px_minmax(0,1fr)] items-center"
                        >
                          {/* Left branches */}
                          <div
                            onDragOver={(e) => {
                              if (editMode && dragEntry) e.preventDefault();
                            }}
                            onDrop={(e) => {
                              if (!editMode || !dragEntry) return;
                              e.preventDefault();
                              handleMoveEntry(
                                dragEntry.stageId,
                                dragEntry.entryId,
                                stage.id,
                                'left'
                              );
                              setDragEntry(null);
                            }}
                            className="min-w-0 py-2 flex flex-col items-end gap-2"
                          >
                            {row.left.map((entry) =>
                              renderSkillBox(stage, entry, true)
                            )}
                          </div>

                          {/* Left dashed connector */}
                          <div className="h-full flex items-center justify-center">
                            {row.left.length > 0 && (
                              <div className="w-full border-t border-dashed border-[var(--border-strong)]" />
                            )}
                          </div>

                          {/* Center core node with vertical 1px spine line */}
                          <div
                            onDragOver={(e) => {
                              if (editMode && dragEntry) e.preventDefault();
                            }}
                            onDrop={(e) => {
                              if (!editMode || !dragEntry) return;
                              e.preventDefault();
                              handleMoveEntry(
                                dragEntry.stageId,
                                dragEntry.entryId,
                                stage.id,
                                'main'
                              );
                              setDragEntry(null);
                            }}
                            className="min-w-0 flex flex-col items-center"
                          >
                            <div
                              aria-hidden="true"
                              className={`w-[1px] h-3 ${
                                hasPrevCore
                                  ? 'bg-[var(--border-hairline)]'
                                  : 'bg-transparent'
                              }`}
                            />
                            {row.core ? (
                              renderSkillBox(stage, row.core, false)
                            ) : (
                              <div className="h-4 w-[1px] bg-[var(--border-hairline)]" />
                            )}
                            <div
                              aria-hidden="true"
                              className={`w-[1px] h-3 ${
                                hasNextCore
                                  ? 'bg-[var(--border-hairline)]'
                                  : 'bg-transparent'
                              }`}
                            />
                          </div>

                          {/* Right dashed connector */}
                          <div className="h-full flex items-center justify-center">
                            {row.right.length > 0 && (
                              <div className="w-full border-t border-dashed border-[var(--border-strong)]" />
                            )}
                          </div>

                          {/* Right branches */}
                          <div
                            onDragOver={(e) => {
                              if (editMode && dragEntry) e.preventDefault();
                            }}
                            onDrop={(e) => {
                              if (!editMode || !dragEntry) return;
                              e.preventDefault();
                              handleMoveEntry(
                                dragEntry.stageId,
                                dragEntry.entryId,
                                stage.id,
                                'right'
                              );
                              setDragEntry(null);
                            }}
                            className="min-w-0 py-2 flex flex-col items-start gap-2"
                          >
                            {row.right.map((entry) =>
                              renderSkillBox(stage, entry, true)
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Mobile / Narrow Screen Stacked Spine (< 700px) */}
                  <div className="min-[700px]:hidden space-y-2">
                    {visibleRows.map((row, rowIdx) => {
                      const branches = [...row.left, ...row.right];
                      const hasNext = rowIdx < visibleRows.length - 1;
                      return (
                        <div key={row.rowKey} className="space-y-2">
                          {row.core && renderSkillBox(stage, row.core, true)}
                          {branches.length > 0 && (
                            <div className="ml-3 pl-3 border-l border-[var(--border-hairline)] space-y-2">
                              {branches.map((entry) =>
                                renderSkillBox(stage, entry, true)
                              )}
                            </div>
                          )}
                          {hasNext && (
                            <div
                              aria-hidden="true"
                              className="ml-4 h-3 w-[1px] bg-[var(--border-hairline)]"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Edit Mode: Add skill to this stage */}
                  {editMode && (
                    <div className="rounded-[6px] border border-dashed border-[var(--border-hairline)] p-3 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={stageQuery}
                          onChange={(e) =>
                            setStageSearchQueries((prev) => ({
                              ...prev,
                              [stage.id]: e.target.value,
                            }))
                          }
                          placeholder={`Add skill to ${stage.title}...`}
                          aria-label={`Add skill to ${stage.title}`}
                          className="flex-1 min-w-[160px] rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                        />
                        <select
                          value={targetPlacement}
                          onChange={(e) =>
                            setStageAddPlacement((prev) => ({
                              ...prev,
                              [stage.id]: e.target.value as RoadmapPlacement,
                            }))
                          }
                          aria-label="New entry placement"
                          className="rounded-[6px] px-2 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        >
                          <option value="main">Core</option>
                          <option value="left">Left branch</option>
                          <option value="right">Right branch</option>
                        </select>
                      </div>

                      {trimmedQuery.length > 0 && (
                        <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] divide-y divide-[var(--border-hairline)]">
                          {searchMatches.map((cand) => (
                            <button
                              key={cand.id}
                              type="button"
                              onClick={() => {
                                updateRoadmapStages(
                                  selectedRoadmap.data.stages.map((s) =>
                                    s.id === stage.id
                                      ? {
                                          ...s,
                                          entries: [
                                            ...s.entries,
                                            createRoadmapEntry(
                                              cand.id,
                                              targetPlacement
                                            ),
                                          ],
                                        }
                                      : s
                                  )
                                );
                                setStageSearchQueries((prev) => ({
                                  ...prev,
                                  [stage.id]: '',
                                }));
                              }}
                              className="w-full text-left px-3 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <span className="truncate">{cand.title}</span>
                              <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                                Add as{' '}
                                {targetPlacement === 'main'
                                  ? 'core'
                                  : `${targetPlacement} branch`}
                              </span>
                            </button>
                          ))}

                          {!activeSkills.some(
                            (s) =>
                              s.title.trim().toLowerCase() ===
                              trimmedQuery.toLowerCase()
                          ) && (
                            <button
                              type="button"
                              onClick={() => {
                                const created = createBlankSkillItem(
                                  trimmedQuery
                                );
                                onUpsertItem(created);
                                updateRoadmapStages(
                                  selectedRoadmap.data.stages.map((s) =>
                                    s.id === stage.id
                                      ? {
                                          ...s,
                                          entries: [
                                            ...s.entries,
                                            createRoadmapEntry(
                                              created.id,
                                              targetPlacement
                                            ),
                                          ],
                                        }
                                      : s
                                  )
                                );
                                setStageSearchQueries((prev) => ({
                                  ...prev,
                                  [stage.id]: '',
                                }));
                              }}
                              className="w-full text-left px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center gap-1.5 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                              <span>Create new skill "{trimmedQuery}"</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              );
            })
          )}

          {/* Edit Mode: Add Stage */}
          {editMode && (
            <div className="pt-2">
              {addingStageInline ? (
                <form
                  onSubmit={handleAddStage}
                  className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    autoFocus
                    value={newStageTitle}
                    onChange={(e) => setNewStageTitle(e.target.value)}
                    placeholder="Stage name (e.g. Foundations)"
                    aria-label="New stage name"
                    className="flex-1 min-w-[180px] rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  />
                  <button
                    type="submit"
                    disabled={!newStageTitle.trim()}
                    className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] disabled:opacity-40 cursor-pointer"
                  >
                    Add stage
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingStageInline(false);
                      setNewStageTitle('');
                    }}
                    className="px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] cursor-pointer"
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingStageInline(true)}
                  className="px-3 py-1.5 rounded-[6px] border border-dashed border-[var(--border-hairline)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>Add stage</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // --- SUBVIEW 1: ROADMAPS LIST (#/roadmaps) ---
  return (
    <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 py-6 space-y-5 overflow-x-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
        <div className="min-w-0">
          <h1 className="text-[18px] font-medium text-[var(--text-primary)]">
            Roadmaps
          </h1>
          <p className="text-[12px] text-[var(--text-secondary)] tabular-nums">
            {activeRoadmaps.length}{' '}
            {activeRoadmaps.length === 1 ? 'roadmap' : 'roadmaps'} ·{' '}
            {activeSkills.length}{' '}
            {activeSkills.length === 1 ? 'skill' : 'skills'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onOpenLibrary}
            className="text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Library
          </button>

          <button
            type="button"
            onClick={() => setCreatingRoadmap(true)}
            className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" strokeWidth={1.5} />
            <span>New roadmap</span>
          </button>
        </div>
      </div>

      {learningOverLimit && (
        <p className="text-[12px] text-[var(--text-muted)]">
          You have {learningCount} skills in progress. Consider pausing some.
        </p>
      )}

      {creatingRoadmap && (
        <form
          onSubmit={handleCreateRoadmap}
          className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            autoFocus
            value={newRoadmapTitle}
            onChange={(e) => setNewRoadmapTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setCreatingRoadmap(false);
                setNewRoadmapTitle('');
              }
            }}
            placeholder="Roadmap title"
            aria-label="New roadmap title"
            className="flex-1 min-w-[180px] rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newRoadmapTitle.trim()}
            className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] disabled:opacity-40 cursor-pointer"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => {
              setCreatingRoadmap(false);
              setNewRoadmapTitle('');
            }}
            className="px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Cancel
          </button>
        </form>
      )}

      {activeRoadmaps.length === 0 && (
        <div className="py-10 text-center space-y-3 border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)] px-4">
          <p className="text-[14px] font-medium text-[var(--text-primary)]">
            No roadmaps yet
          </p>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Create a roadmap above, or import your skill taxonomies from
            Markdown in Settings.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => setCreatingRoadmap(true)}
              className="px-3.5 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
            >
              New roadmap
            </button>
            <button
              type="button"
              onClick={onOpenSettingsData}
              className="px-3.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[13px] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
            >
              Import Markdown in Settings
            </button>
          </div>
        </div>
      )}

      <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
        {activeRoadmaps.map((rm) => {
          const prog = getRoadmapCoreProgress(rm, skillById);
          const menuOpen = listMenuOpenId === rm.id;
          return (
            <div
              key={rm.id}
              className="py-4 flex items-start justify-between gap-4"
            >
              <button
                type="button"
                onClick={() => onSelectRoadmapId(rm.id)}
                className="text-left min-w-0 flex-1 space-y-2 cursor-pointer group"
              >
                <div className="text-[15px] font-medium text-[var(--text-primary)] group-hover:underline">
                  {rm.title}
                </div>
                {rm.data.summary && (
                  <p className="text-[13px] text-[var(--text-secondary)] line-clamp-2">
                    {rm.data.summary}
                  </p>
                )}
                <div className="max-w-xs space-y-1">
                  <div className="text-[12px] tabular-nums text-[var(--text-secondary)]">
                    Core {prog.done} of {prog.total} done
                  </div>
                  <div className="w-full h-[2px] bg-[var(--border-hairline)] overflow-hidden">
                    <div
                      className="h-full"
                      style={{
                        width: `${prog.percent}%`,
                        backgroundColor: 'var(--text-secondary)',
                      }}
                    />
                  </div>
                </div>
              </button>

              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setListMenuOpenId((prev) => (prev === rm.id ? null : rm.id))
                  }
                  aria-label={`Actions for ${rm.title}`}
                  className="p-1.5 rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
                </button>
                {menuOpen && (
                  <div className="absolute right-0 mt-1 z-40 w-36 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[12px]">
                    <button
                      type="button"
                      onClick={() => {
                        setListMenuOpenId(null);
                        onDuplicateItem(rm);
                      }}
                      className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setListMenuOpenId(null);
                        onArchiveItem(rm.id);
                      }}
                      className="w-full text-left px-3 py-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {/* Library row */}
        <button
          type="button"
          onClick={onOpenLibrary}
          className="w-full py-4 text-left flex items-center justify-between gap-3 hover:bg-[var(--bg-subtle)]/40 cursor-pointer"
        >
          <div>
            <div className="text-[14px] font-medium text-[var(--text-primary)]">
              Library
            </div>
            <div className="text-[12px] text-[var(--text-secondary)]">
              Browse and filter all skills across every roadmap
            </div>
          </div>
          <span className="text-[12px] tabular-nums text-[var(--text-muted)] shrink-0">
            {activeSkills.length}{' '}
            {activeSkills.length === 1 ? 'skill' : 'skills'}
          </span>
        </button>
      </div>
    </div>
  );
}
