import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import type { Column, Task } from '../types/kanban.ts';
import type {
  ProjectItemData,
  ProjectMilestone,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  PROJECT_STATUS_LABELS,
  type RoadmapZoom,
  createBlankProjectItem,
  getDatePositionPct,
  getProjectBarMetrics,
  getProjectProgress,
  getRoadmapTimelineRange,
  isProjectItem,
} from '../utils/projectHelpers.ts';
import { formatShortDate, shiftIsoDate } from '../utils/taskHelpers.ts';
import { isItemArchived } from '../utils/workspaceData.ts';
import { ProjectPage } from './ProjectPage.tsx';

interface RoadmapViewProps {
  allItems: WorkspaceItem[];
  columns: Column[];
  tasks: Task[];
  selectedProjectId: string | null;
  weekStartsOn: 'monday' | 'sunday';
  onSelectProjectId: (id: string | null) => void;
  onUpsertItem: (item: WorkspaceItem) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onDuplicateItem: (item: WorkspaceItem) => WorkspaceItem;
  onSelectTask: (task: Task) => void;
  onCreateProjectCard: (title: string, projectId: string) => void;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
}

interface ActiveBarDrag {
  project: WorkspaceItem<ProjectItemData>;
  mode: 'move' | 'resize-start' | 'resize-end';
  startX: number;
  trackWidth: number;
  origStartDate: string;
  origDueDate: string;
  previewStartDate: string;
  previewDueDate: string;
  moved: boolean;
}

export function RoadmapView({
  allItems,
  columns,
  tasks,
  selectedProjectId,
  weekStartsOn,
  onSelectProjectId,
  onUpsertItem,
  onArchiveItem,
  onDeleteForeverItem,
  onDuplicateItem,
  onSelectTask,
  onCreateProjectCard,
  onOpenLinkedItem,
}: RoadmapViewProps) {
  const [zoom, setZoom] = useState<RoadmapZoom>('month');
  const [periodOffset, setPeriodOffset] = useState(0);
  const [showDone, setShowDone] = useState(false);
  const [creatingInline, setCreatingInline] = useState(false);
  const [newProjectTitle, setNewProjectTitle] = useState('');

  const [activeMilestone, setActiveMilestone] = useState<{
    projectId: string;
    milestone: ProjectMilestone;
  } | null>(null);

  const [barDrag, setBarDrag] = useState<ActiveBarDrag | null>(null);
  const barDragRef = useRef<ActiveBarDrag | null>(null);
  barDragRef.current = barDrag;

  const projects = useMemo(
    () =>
      allItems.filter(
        (i): i is WorkspaceItem<ProjectItemData> =>
          isProjectItem(i) && !isItemArchived(i)
      ),
    [allItems]
  );

  const selectedProject = useMemo(
    () =>
      selectedProjectId
        ? projects.find((p) => p.id === selectedProjectId) ?? null
        : null,
    [projects, selectedProjectId]
  );

  const visibleProjects = useMemo(() => {
    const filtered = showDone
      ? projects
      : projects.filter((p) => p.data.status !== 'done');
    return [...filtered].sort((a, b) => {
      const da = a.data.dueDate || '9999-12-31';
      const db = b.data.dueDate || '9999-12-31';
      if (da !== db) return da.localeCompare(db);
      return (a.data.startDate || '').localeCompare(b.data.startDate || '');
    });
  }, [projects, showDone]);

  const timeline = useMemo(
    () => getRoadmapTimelineRange(zoom, periodOffset, weekStartsOn),
    [zoom, periodOffset, weekStartsOn]
  );

  useEffect(() => {
    if (!barDrag) return;

    const handlePointerMove = (e: PointerEvent) => {
      const current = barDragRef.current;
      if (!current) return;

      const dx = e.clientX - current.startX;
      if (!current.moved && Math.abs(dx) < 4) return;

      const dayDelta = Math.round(
        (dx / Math.max(120, current.trackWidth)) * timeline.totalDays
      );

      let nextStart = current.origStartDate;
      let nextDue = current.origDueDate;

      if (current.mode === 'move') {
        nextStart = shiftIsoDate(current.origStartDate, dayDelta);
        nextDue = shiftIsoDate(current.origDueDate, dayDelta);
      } else if (current.mode === 'resize-start') {
        const candidate = shiftIsoDate(current.origStartDate, dayDelta);
        nextStart =
          candidate > current.origDueDate ? current.origDueDate : candidate;
      } else if (current.mode === 'resize-end') {
        const candidate = shiftIsoDate(current.origDueDate, dayDelta);
        nextDue =
          candidate < current.origStartDate ? current.origStartDate : candidate;
      }

      setBarDrag((prev) =>
        prev
          ? {
              ...prev,
              previewStartDate: nextStart,
              previewDueDate: nextDue,
              moved: true,
            }
          : null
      );
    };

    const handlePointerUp = () => {
      const current = barDragRef.current;
      setBarDrag(null);
      if (!current) return;

      if (!current.moved) {
        if (current.mode === 'move') {
          onSelectProjectId(current.project.id);
        }
        return;
      }

      if (
        current.previewStartDate !== current.origStartDate ||
        current.previewDueDate !== current.origDueDate
      ) {
        onUpsertItem({
          ...current.project,
          data: {
            ...current.project.data,
            startDate: current.previewStartDate,
            dueDate: current.previewDueDate,
          },
          updatedAt: Date.now(),
        });
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [Boolean(barDrag), onSelectProjectId, onUpsertItem, timeline.totalDays]);

  if (selectedProject) {
    return (
      <ProjectPage
        project={selectedProject}
        columns={columns}
        tasks={tasks}
        allItems={allItems}
        onBack={() => onSelectProjectId(null)}
        onUpsertItem={onUpsertItem}
        onArchiveItem={onArchiveItem}
        onDeleteForeverItem={onDeleteForeverItem}
        onDuplicateItem={onDuplicateItem}
        onOpenProject={(id) => onSelectProjectId(id)}
        onSelectTask={onSelectTask}
        onCreateProjectCard={onCreateProjectCard}
        onOpenLinkedItem={onOpenLinkedItem}
      />
    );
  }

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newProjectTitle.trim();
    if (!title) return;
    const created = createBlankProjectItem(title);
    onUpsertItem(created);
    setNewProjectTitle('');
    setCreatingInline(false);
    onSelectProjectId(created.id);
  };

  return (
    <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-5 overflow-x-hidden">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
        <div className="min-w-0">
          <h1 className="text-[18px] font-medium text-[var(--text-primary)]">
            Timeline
          </h1>
          <p className="text-[12px] text-[var(--text-secondary)] tabular-nums">
            {visibleProjects.length}{' '}
            {visibleProjects.length === 1 ? 'project' : 'projects'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {/* Desktop Zoom Switch */}
          <div
            role="group"
            aria-label="Timeline zoom"
            className="hidden lg:inline-flex items-center p-0.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[12px]"
          >
            {(['month', 'quarter'] as RoadmapZoom[]).map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => {
                  setZoom(z);
                  setPeriodOffset(0);
                }}
                className={`px-2.5 py-1 rounded-[4px] capitalize cursor-pointer ${
                  zoom === z
                    ? 'bg-[var(--bg-card)] text-[var(--text-primary)] font-medium'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {z}
              </button>
            ))}
          </div>

          {/* Desktop Period Stepper */}
          <div className="hidden lg:inline-flex items-center gap-1 text-[12px]">
            <button
              type="button"
              onClick={() => setPeriodOffset((o) => o - 1)}
              aria-label="Earlier"
              className="p-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={() => setPeriodOffset(0)}
              className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setPeriodOffset((o) => o + 1)}
              aria-label="Later"
              className="p-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>

          <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showDone}
              onChange={(e) => setShowDone(e.target.checked)}
              className="accent-[var(--text-primary)] w-3.5 h-3.5 cursor-pointer"
            />
            <span>Show done</span>
          </label>

          <button
            type="button"
            onClick={() => setCreatingInline(true)}
            className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" strokeWidth={1.5} />
            <span>New project</span>
          </button>
        </div>
      </div>

      {creatingInline && (
        <form
          onSubmit={handleCreateSubmit}
          className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            autoFocus
            value={newProjectTitle}
            onChange={(e) => setNewProjectTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setCreatingInline(false);
                setNewProjectTitle('');
              }
            }}
            placeholder="Project title"
            aria-label="New project title"
            className="flex-1 min-w-[180px] rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newProjectTitle.trim()}
            className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] disabled:opacity-40 cursor-pointer"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => {
              setCreatingInline(false);
              setNewProjectTitle('');
            }}
            className="px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Cancel
          </button>
        </form>
      )}

      {visibleProjects.length === 0 ? (
        <div className="py-12 text-center space-y-3 border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)] px-4">
          <p className="text-[14px] text-[var(--text-primary)] font-medium">
            {projects.length === 0 ? 'No projects yet' : 'No active projects'}
          </p>
          <p className="text-[13px] text-[var(--text-secondary)]">
            {projects.length === 0
              ? 'Create a project to group cards, track milestones, and plan dates.'
              : 'Turn on "Show done" to view completed projects, or start a new one.'}
          </p>
          <div>
            <button
              type="button"
              onClick={() => setCreatingInline(true)}
              className="px-3.5 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
            >
              New project
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Wide Desktop (>= 1024px): Full-width No-Overflow Timeline */}
          <div className="hidden lg:block w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] overflow-hidden">
            {/* Week labels header */}
            <div className="flex border-b border-[var(--border-hairline)] bg-[var(--bg-page)]">
              <div className="w-[230px] shrink-0 px-4 py-2.5 text-[12px] text-[var(--text-secondary)] border-r border-[var(--border-hairline)]">
                Project
              </div>
              <div className="flex-1 min-w-0 relative h-9">
                {timeline.weeks.map((wk, idx) => (
                  <div
                    key={wk.startIso}
                    style={{
                      left: `${wk.leftPct}%`,
                      width: `${wk.widthPct}%`,
                    }}
                    className={`absolute top-0 bottom-0 px-2 flex items-center text-[11px] tabular-nums text-[var(--text-muted)] ${
                      idx > 0 ? 'border-l border-[var(--border-hairline)]' : ''
                    }`}
                  >
                    <span className="truncate">{wk.label}</span>
                  </div>
                ))}
                {timeline.todayPct !== null && (
                  <div
                    aria-hidden="true"
                    style={{
                      left: `${timeline.todayPct}%`,
                      backgroundColor: 'var(--accent)',
                    }}
                    className="absolute top-0 bottom-0 w-[1px] z-10 pointer-events-none"
                  />
                )}
              </div>
            </div>

            {/* Project rows */}
            <div className="divide-y divide-[var(--border-hairline)]">
              {visibleProjects.map((proj) => {
                const isDraggingThis = barDrag?.project.id === proj.id;
                const displayStart = isDraggingThis
                  ? barDrag.previewStartDate
                  : proj.data.startDate;
                const displayDue = isDraggingThis
                  ? barDrag.previewDueDate
                  : proj.data.dueDate;
                const isPaused = proj.data.status === 'paused';
                const isDone = proj.data.status === 'done';

                const prog = getProjectProgress(proj.id, tasks, columns);
                const bar = getProjectBarMetrics(
                  displayStart,
                  displayDue,
                  timeline.rangeStartIso,
                  timeline.totalDays
                );

                return (
                  <div key={proj.id} className="flex items-stretch min-h-[52px]">
                    {/* Left Project Label */}
                    <div className="w-[230px] shrink-0 px-4 py-2.5 border-r border-[var(--border-hairline)] flex flex-col justify-center min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelectProjectId(proj.id)}
                        className={`text-left text-[13px] font-medium truncate hover:underline cursor-pointer ${
                          isPaused || isDone
                            ? 'text-[var(--text-muted)]'
                            : 'text-[var(--text-primary)]'
                        }`}
                      >
                        {proj.title}
                      </button>
                      <div className="flex items-center gap-2 text-[11px] tabular-nums text-[var(--text-muted)] mt-0.5">
                        <span>
                          {prog.done} of {prog.total}
                        </span>
                        {proj.data.status !== 'active' && (
                          <span>· {PROJECT_STATUS_LABELS[proj.data.status]}</span>
                        )}
                      </div>
                    </div>

                    {/* Right Timeline Track */}
                    <div className="flex-1 min-w-0 relative flex items-center select-none">
                      {/* Vertical week lines */}
                      {timeline.weeks.map((wk, idx) =>
                        idx > 0 ? (
                          <div
                            key={wk.startIso}
                            aria-hidden="true"
                            style={{ left: `${wk.leftPct}%` }}
                            className="absolute top-0 bottom-0 border-l border-[var(--border-hairline)] pointer-events-none"
                          />
                        ) : null
                      )}

                      {/* Today 1px accent line */}
                      {timeline.todayPct !== null && (
                        <div
                          aria-hidden="true"
                          style={{
                            left: `${timeline.todayPct}%`,
                            backgroundColor: 'var(--accent)',
                          }}
                          className="absolute top-0 bottom-0 w-[1px] z-10 pointer-events-none"
                        />
                      )}

                      {/* Live updated dates as plain text while dragging */}
                      {isDraggingThis && barDrag.moved && (
                        <div
                          style={{
                            left: `${Math.min(72, Math.max(2, bar.leftPct))}%`,
                          }}
                          className="absolute top-1 z-30 text-[11px] tabular-nums text-[var(--text-primary)] bg-[var(--bg-card)] px-1 pointer-events-none"
                        >
                          {formatShortDate(displayStart)} –{' '}
                          {formatShortDate(displayDue)}
                        </div>
                      )}

                      {/* 6px Thin Horizontal Project Bar */}
                      {bar.visible && (
                        <div
                          style={{
                            left: `${bar.leftPct}%`,
                            width: `${bar.widthPct}%`,
                          }}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            const track = e.currentTarget.parentElement;
                            if (!track) return;
                            e.preventDefault();
                            setBarDrag({
                              project: proj,
                              mode: 'move',
                              startX: e.clientX,
                              trackWidth: track.getBoundingClientRect().width,
                              origStartDate: proj.data.startDate,
                              origDueDate: proj.data.dueDate,
                              previewStartDate: proj.data.startDate,
                              previewDueDate: proj.data.dueDate,
                              moved: false,
                            });
                          }}
                          title={`${proj.title}: ${formatShortDate(
                            displayStart
                          )} – ${formatShortDate(displayDue)}`}
                          className={`group/bar absolute h-[24px] flex items-center cursor-grab active:cursor-grabbing ${
                            isPaused ? 'opacity-50' : ''
                          }`}
                        >
                          <div className="relative w-full h-[6px] bg-[var(--border-hairline)] overflow-visible">
                            <div
                              className="h-full"
                              style={{
                                width: `${prog.percent}%`,
                                backgroundColor: 'var(--text-secondary)',
                              }}
                            />
                          </div>

                          {/* Left resize handle */}
                          {!bar.clippedLeft && (
                            <div
                              role="slider"
                              aria-label={`Resize start date for ${proj.title}`}
                              aria-valuetext={formatShortDate(displayStart)}
                              onPointerDown={(e) => {
                                if (e.button !== 0) return;
                                e.stopPropagation();
                                const track =
                                  e.currentTarget.parentElement?.parentElement;
                                if (!track) return;
                                e.preventDefault();
                                setBarDrag({
                                  project: proj,
                                  mode: 'resize-start',
                                  startX: e.clientX,
                                  trackWidth:
                                    track.getBoundingClientRect().width,
                                  origStartDate: proj.data.startDate,
                                  origDueDate: proj.data.dueDate,
                                  previewStartDate: proj.data.startDate,
                                  previewDueDate: proj.data.dueDate,
                                  moved: false,
                                });
                              }}
                              className="absolute left-0 top-0 bottom-0 w-2.5 -ml-1 cursor-ew-resize flex items-center justify-center"
                            >
                              <span className="w-[2px] h-2.5 bg-[var(--text-secondary)] opacity-0 group-hover/bar:opacity-100 transition-opacity" />
                            </div>
                          )}

                          {/* Right resize handle */}
                          {!bar.clippedRight && (
                            <div
                              role="slider"
                              aria-label={`Resize due date for ${proj.title}`}
                              aria-valuetext={formatShortDate(displayDue)}
                              onPointerDown={(e) => {
                                if (e.button !== 0) return;
                                e.stopPropagation();
                                const track =
                                  e.currentTarget.parentElement?.parentElement;
                                if (!track) return;
                                e.preventDefault();
                                setBarDrag({
                                  project: proj,
                                  mode: 'resize-end',
                                  startX: e.clientX,
                                  trackWidth:
                                    track.getBoundingClientRect().width,
                                  origStartDate: proj.data.startDate,
                                  origDueDate: proj.data.dueDate,
                                  previewStartDate: proj.data.startDate,
                                  previewDueDate: proj.data.dueDate,
                                  moved: false,
                                });
                              }}
                              className="absolute right-0 top-0 bottom-0 w-2.5 -mr-1 cursor-ew-resize flex items-center justify-center"
                            >
                              <span className="w-[2px] h-2.5 bg-[var(--text-secondary)] opacity-0 group-hover/bar:opacity-100 transition-opacity" />
                            </div>
                          )}
                        </div>
                      )}

                      {/* Milestone vertical ticks along the track */}
                      {(proj.data.milestones ?? []).map((ms) => {
                        const pct = getDatePositionPct(
                          ms.date,
                          timeline.rangeStartIso,
                          timeline.totalDays
                        );
                        if (pct === null) return null;
                        const isActive =
                          activeMilestone?.projectId === proj.id &&
                          activeMilestone.milestone.id === ms.id;
                        return (
                          <div
                            key={ms.id}
                            style={{ left: `${pct}%` }}
                            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-20"
                          >
                            <button
                              type="button"
                              onMouseEnter={() =>
                                setActiveMilestone({
                                  projectId: proj.id,
                                  milestone: ms,
                                })
                              }
                              onMouseLeave={() =>
                                setActiveMilestone((prev) =>
                                  prev?.milestone.id === ms.id ? null : prev
                                )
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveMilestone((prev) =>
                                  prev?.milestone.id === ms.id
                                    ? null
                                    : { projectId: proj.id, milestone: ms }
                                );
                              }}
                              aria-label={`${ms.label} (${formatShortDate(ms.date)})`}
                              className="p-1.5 cursor-pointer flex items-center justify-center"
                            >
                              <span
                                className={`block w-[2px] h-3.5 ${
                                  isPaused
                                    ? 'bg-[var(--text-muted)]'
                                    : 'bg-[var(--text-primary)]'
                                }`}
                              />
                            </button>

                            {isActive && (
                              <div className="absolute left-1/2 -translate-x-1/2 bottom-full mb-1 z-30 whitespace-nowrap rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] px-2 py-1 text-[11px] text-[var(--text-primary)] pointer-events-none">
                                <span className="font-medium">{ms.label}</span>{' '}
                                <span className="tabular-nums text-[var(--text-secondary)]">
                                  · {formatShortDate(ms.date)}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Phones & Medium Screens (< 1024px): Plain List Sorted by Due Date */}
          <div className="lg:hidden divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
            {visibleProjects.map((proj) => {
              const prog = getProjectProgress(proj.id, tasks, columns);
              const isPaused = proj.data.status === 'paused';
              const isDone = proj.data.status === 'done';

              return (
                <button
                  key={proj.id}
                  type="button"
                  data-tap-target
                  onClick={() => onSelectProjectId(proj.id)}
                  className="w-full py-3.5 text-left flex items-center justify-between gap-3 hover:bg-[var(--bg-subtle)]/40 cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-[14px] font-medium truncate ${
                        isPaused || isDone
                          ? 'text-[var(--text-muted)]'
                          : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {proj.title}
                    </div>
                    <div className="text-[12px] tabular-nums text-[var(--text-secondary)] mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span>
                        {formatShortDate(proj.data.startDate)} –{' '}
                        {formatShortDate(proj.data.dueDate)}
                      </span>
                      {proj.data.status !== 'active' && (
                        <span>· {PROJECT_STATUS_LABELS[proj.data.status]}</span>
                      )}
                    </div>
                  </div>
                  <span className="text-[12px] tabular-nums text-[var(--text-secondary)] shrink-0">
                    {prog.done} of {prog.total}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
