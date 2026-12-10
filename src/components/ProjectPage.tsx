import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  Link2,
  MoreHorizontal,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { Column, Task } from '../types/kanban.ts';
import type {
  ProjectItemData,
  ProjectMilestone,
  ProjectStatus,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  PROJECT_STATUS_LABELS,
  getProjectCardsByStage,
  getProjectProgress,
} from '../utils/projectHelpers.ts';
import {
  formatShortDate,
  getDueStatus,
  getTodayIso,
  isDoneColumn,
} from '../utils/taskHelpers.ts';
import {
  getIncomingBacklinks,
  getOutgoingLinks,
} from '../utils/workspaceData.ts';

interface ProjectPageProps {
  project: WorkspaceItem<ProjectItemData>;
  columns: Column[];
  tasks: Task[];
  allItems: WorkspaceItem[];
  onBack: () => void;
  onUpsertItem: (item: WorkspaceItem) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onDuplicateItem: (item: WorkspaceItem) => WorkspaceItem;
  onOpenProject: (projectId: string) => void;
  onSelectTask: (task: Task) => void;
  onCreateProjectCard: (title: string, projectId: string) => void;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
}

export function ProjectPage({
  project,
  columns,
  tasks,
  allItems,
  onBack,
  onUpsertItem,
  onArchiveItem,
  onDeleteForeverItem,
  onDuplicateItem,
  onOpenProject,
  onSelectTask,
  onCreateProjectCard,
  onOpenLinkedItem,
}: ProjectPageProps) {
  const [titleDraft, setTitleDraft] = useState(project.title);
  const [goalDraft, setGoalDraft] = useState(project.data.goal);
  const [newMilestoneLabel, setNewMilestoneLabel] = useState('');
  const [newMilestoneDate, setNewMilestoneDate] = useState(
    project.data.dueDate || getTodayIso()
  );
  const [newCardTitle, setNewCardTitle] = useState('');
  const [linkQuery, setLinkQuery] = useState('');
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDeleteForever, setConfirmDeleteForever] = useState(false);

  // Keep draft synced when navigating between projects
  const [lastSyncedId, setLastSyncedId] = useState(project.id);
  if (lastSyncedId !== project.id) {
    setLastSyncedId(project.id);
    setTitleDraft(project.title);
    setGoalDraft(project.data.goal);
    setNewMilestoneDate(project.data.dueDate || getTodayIso());
    setMenuOpen(false);
    setConfirmDeleteForever(false);
  }

  const updateProject = (
    patch: Partial<WorkspaceItem<ProjectItemData>>,
    dataPatch?: Partial<ProjectItemData>
  ) => {
    onUpsertItem({
      ...project,
      ...patch,
      data: {
        ...project.data,
        ...(dataPatch ?? {}),
      },
      updatedAt: Date.now(),
    });
  };

  const progress = useMemo(
    () => getProjectProgress(project.id, tasks, columns),
    [project.id, tasks, columns]
  );

  const stageGroups = useMemo(
    () => getProjectCardsByStage(project.id, tasks, columns),
    [project.id, tasks, columns]
  );

  const sortedMilestones = useMemo(
    () =>
      [...(project.data.milestones ?? [])].sort((a, b) =>
        (a.date || '').localeCompare(b.date || '')
      ),
    [project.data.milestones]
  );

  const outgoingLinks = useMemo(
    () => getOutgoingLinks(project, allItems),
    [project, allItems]
  );
  const incomingBacklinks = useMemo(
    () => getIncomingBacklinks(project.id, allItems),
    [project.id, allItems]
  );
  const linkCandidates = useMemo(() => {
    const q = linkQuery.trim().toLowerCase();
    return allItems
      .filter(
        (item) =>
          item.archivedAt === null &&
          item.id !== project.id &&
          !project.links.includes(item.id) &&
          (!q || item.title.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [allItems, linkQuery, project.id, project.links]);

  const handleAddMilestone = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newMilestoneLabel.trim();
    if (!label) return;
    const next: ProjectMilestone = {
      id: `ms-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 5)}`,
      label,
      date: newMilestoneDate || project.data.dueDate || getTodayIso(),
    };
    updateProject({}, { milestones: [...(project.data.milestones ?? []), next] });
    setNewMilestoneLabel('');
  };

  const handleUpdateMilestone = (
    milestoneId: string,
    patch: Partial<ProjectMilestone>
  ) => {
    const next = (project.data.milestones ?? []).map((m) =>
      m.id === milestoneId ? { ...m, ...patch } : m
    );
    updateProject({}, { milestones: next });
  };

  const handleRemoveMilestone = (milestoneId: string) => {
    const next = (project.data.milestones ?? []).filter(
      (m) => m.id !== milestoneId
    );
    updateProject({}, { milestones: next });
  };

  const handleAddCardSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCardTitle.trim();
    if (!trimmed) return;
    onCreateProjectCard(trimmed, project.id);
    setNewCardTitle('');
  };

  const handleLinkItem = (targetId: string) => {
    if (targetId === project.id || project.links.includes(targetId)) return;
    updateProject({ links: [...project.links, targetId] });
    setLinkQuery('');
    setLinkPickerOpen(false);
  };

  const handleUnlinkItem = (targetId: string) => {
    updateProject({ links: project.links.filter((id) => id !== targetId) });
  };

  return (
    <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Top Back + Actions */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
          <span>Timeline</span>
        </button>

        <div className="relative">
          <button
            type="button"
            data-tap-target
            onClick={() => {
              setMenuOpen((p) => !p);
              setConfirmDeleteForever(false);
            }}
            aria-label="Project options"
            aria-expanded={menuOpen}
            className="p-2 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer inline-flex items-center justify-center"
          >
            <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-10 z-30 w-48 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]">
              <button
                type="button"
                onClick={() => {
                  const copy = onDuplicateItem(project);
                  setMenuOpen(false);
                  onOpenProject(copy.id);
                }}
                className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center gap-2 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Duplicate project</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onArchiveItem(project.id);
                  onBack();
                }}
                className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center gap-2 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Archive project</span>
              </button>
              {!confirmDeleteForever ? (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteForever(true)}
                  className="w-full text-left px-3 py-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  Delete permanently
                </button>
              ) : (
                <div className="px-3 py-2 border-t border-[var(--border-hairline)] space-y-1.5">
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    Unlinks cards from this project.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onDeleteForeverItem(project.id);
                      onBack();
                    }}
                    className="w-full px-2.5 py-1 rounded-[4px] text-[12px] font-medium bg-[var(--accent)] text-[var(--accent-contrast)] cursor-pointer"
                  >
                    Confirm delete
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Title, Goal, Dates, Status */}
      <section className="space-y-4 pb-6 border-b border-[var(--border-hairline)]">
        <input
          type="text"
          value={titleDraft}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={() => {
            const trimmed = titleDraft.trim();
            if (trimmed && trimmed !== project.title) {
              updateProject({ title: trimmed });
            } else if (!trimmed) {
              setTitleDraft(project.title);
            }
          }}
          placeholder="Project title"
          aria-label="Project title"
          className="w-full text-[22px] font-medium bg-transparent border-b border-transparent focus:border-[var(--border-strong)] text-[var(--text-primary)] focus:outline-none pb-1"
        />

        <div>
          <label
            htmlFor="project-goal-input"
            className="block text-[12px] text-[var(--text-secondary)] mb-1"
          >
            Goal
          </label>
          <input
            id="project-goal-input"
            type="text"
            value={goalDraft}
            onChange={(e) => setGoalDraft(e.target.value)}
            onBlur={() => {
              if (goalDraft !== project.data.goal) {
                updateProject({}, { goal: goalDraft.trim() });
              }
            }}
            placeholder="One sentence goal for this project"
            className="w-full rounded-[6px] px-3 py-2 text-[14px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label
              htmlFor="project-start-date"
              className="block text-[12px] text-[var(--text-secondary)] mb-1"
            >
              Start date
            </label>
            <input
              id="project-start-date"
              type="date"
              value={project.data.startDate}
              onChange={(e) => {
                const nextStart = e.target.value;
                if (!nextStart) return;
                const nextDue =
                  project.data.dueDate && project.data.dueDate < nextStart
                    ? nextStart
                    : project.data.dueDate;
                updateProject({}, { startDate: nextStart, dueDate: nextDue });
              }}
              className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
            />
          </div>

          <div>
            <label
              htmlFor="project-due-date"
              className="block text-[12px] text-[var(--text-secondary)] mb-1"
            >
              Due date
            </label>
            <input
              id="project-due-date"
              type="date"
              value={project.data.dueDate}
              onChange={(e) => {
                const nextDue = e.target.value;
                if (!nextDue) return;
                const nextStart =
                  project.data.startDate && project.data.startDate > nextDue
                    ? nextDue
                    : project.data.startDate;
                updateProject({}, { startDate: nextStart, dueDate: nextDue });
              }}
              className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
            />
          </div>

          <div>
            <span className="block text-[12px] text-[var(--text-secondary)] mb-1">
              Status
            </span>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-[6px] bg-[var(--bg-subtle)] border border-[var(--border-hairline)]">
              {(['active', 'paused', 'done'] as ProjectStatus[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => updateProject({}, { status: st })}
                  className={`py-1 text-[12px] rounded-[4px] cursor-pointer ${
                    project.data.status === st
                      ? 'bg-[var(--bg-card)] text-[var(--text-primary)] font-medium border border-[var(--border-hairline)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {PROJECT_STATUS_LABELS[st]}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 2px Neutral Progress Line */}
        <div className="pt-2 space-y-1.5">
          <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
            <span className="tabular-nums text-[var(--text-primary)]">
              {progress.done} of {progress.total}{' '}
              {progress.total === 1 ? 'card' : 'cards'} done
            </span>
            <span className="tabular-nums">{progress.percent}%</span>
          </div>
          <div className="h-[2px] w-full bg-[var(--border-hairline)] overflow-hidden">
            <div
              className="h-full transition-all duration-200"
              style={{
                width: `${progress.percent}%`,
                backgroundColor: 'var(--text-secondary)',
              }}
            />
          </div>
        </div>
      </section>

      {/* Milestones */}
      <section className="space-y-3 pb-6 border-b border-[var(--border-hairline)]">
        <div className="flex items-center justify-between">
          <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
            Milestones
          </h2>
          <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
            {sortedMilestones.length}
          </span>
        </div>

        {sortedMilestones.length > 0 && (
          <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
            {sortedMilestones.map((ms) => (
              <div
                key={ms.id}
                className="py-2 flex flex-wrap sm:flex-nowrap items-center gap-2"
              >
                <input
                  type="text"
                  value={ms.label}
                  onChange={(e) =>
                    handleUpdateMilestone(ms.id, { label: e.target.value })
                  }
                  aria-label="Milestone label"
                  className="flex-1 min-w-[140px] bg-transparent text-[13px] text-[var(--text-primary)] focus:outline-none border-b border-transparent focus:border-[var(--border-strong)] py-0.5"
                />
                <input
                  type="date"
                  value={ms.date}
                  onChange={(e) =>
                    handleUpdateMilestone(ms.id, { date: e.target.value })
                  }
                  aria-label={`Date for ${ms.label}`}
                  className="rounded-[6px] px-2 py-1 text-[12px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-secondary)]"
                />
                <button
                  type="button"
                  onClick={() => handleRemoveMilestone(ms.id)}
                  aria-label={`Remove milestone ${ms.label}`}
                  className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                </button>
              </div>
            ))}
          </div>
        )}

        <form
          onSubmit={handleAddMilestone}
          className="flex flex-wrap sm:flex-nowrap items-center gap-2"
        >
          <input
            type="text"
            value={newMilestoneLabel}
            onChange={(e) => setNewMilestoneLabel(e.target.value)}
            placeholder="Add milestone"
            aria-label="New milestone label"
            className="flex-1 min-w-[160px] rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
          />
          <input
            type="date"
            value={newMilestoneDate}
            onChange={(e) => setNewMilestoneDate(e.target.value)}
            aria-label="New milestone date"
            className="rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
          />
          <button
            type="submit"
            disabled={!newMilestoneLabel.trim()}
            className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Add</span>
          </button>
        </form>
      </section>

      {/* Cards grouped by stage + Inline Add card */}
      <section className="space-y-4 pb-6 border-b border-[var(--border-hairline)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
            Cards
          </h2>
          <span className="text-[12px] text-[var(--text-secondary)]">
            Grouped by stage
          </span>
        </div>

        <form
          onSubmit={handleAddCardSubmit}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={newCardTitle}
            onChange={(e) => setNewCardTitle(e.target.value)}
            placeholder={`Add card to ${columns[0]?.title ?? 'first stage'}`}
            aria-label="Add card to project"
            className="flex-1 min-w-0 rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newCardTitle.trim()}
            className="px-3 py-1.5 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Add card</span>
          </button>
        </form>

        {progress.total === 0 ? (
          <p className="text-[13px] text-[var(--text-secondary)] py-2">
            No cards belong to this project yet. Add one above or pick this project inside any card.
          </p>
        ) : (
          <div className="space-y-4">
            {stageGroups
              .filter((g) => g.cards.length > 0)
              .map(({ column, cards }) => {
                const doneCol = isDoneColumn(column);
                return (
                  <div key={column.id} className="space-y-1">
                    <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)] pb-1">
                      <span className="font-medium text-[var(--text-primary)]">
                        {column.title}
                      </span>
                      <span className="tabular-nums">{cards.length}</span>
                    </div>
                    <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                      {cards.map((card) => {
                        const dueSt = getDueStatus(card.dueDate, doneCol);
                        return (
                          <button
                            key={card.id}
                            type="button"
                            onClick={() => onSelectTask(card)}
                            className={`w-full text-left py-2.5 flex items-center justify-between gap-3 hover:bg-[var(--bg-subtle)]/40 cursor-pointer ${
                              doneCol ? 'opacity-60' : ''
                            }`}
                          >
                            <span className="text-[13px] text-[var(--text-primary)] truncate flex items-center gap-2 min-w-0">
                              {doneCol && (
                                <Check
                                  className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0"
                                  strokeWidth={1.5}
                                />
                              )}
                              <span className="truncate">{card.title}</span>
                            </span>
                            {card.dueDate && (
                              <span
                                className={`text-[12px] tabular-nums shrink-0 ${
                                  dueSt === 'overdue'
                                    ? 'text-[var(--accent)] font-medium'
                                    : 'text-[var(--text-secondary)]'
                                }`}
                              >
                                {formatShortDate(card.dueDate)}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
          </div>
        )}
      </section>

      {/* Links & Linked from */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-medium text-[var(--text-primary)]">
              Links
            </h2>
            <button
              type="button"
              onClick={() => setLinkPickerOpen((p) => !p)}
              className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Link item</span>
            </button>
          </div>

          {linkPickerOpen && (
            <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-2 space-y-1.5">
              <input
                type="text"
                autoFocus
                value={linkQuery}
                onChange={(e) => setLinkQuery(e.target.value)}
                placeholder="Search cards, prompts, projects"
                className="w-full rounded-[4px] px-2.5 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:outline-none"
              />
              <div className="max-h-40 overflow-y-auto kanban-scroll divide-y divide-[var(--border-hairline)]">
                {linkCandidates.length === 0 ? (
                  <p className="text-[12px] text-[var(--text-secondary)] py-2 px-1">
                    No matching items.
                  </p>
                ) : (
                  linkCandidates.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={() => handleLinkItem(cand.id)}
                      className="w-full text-left px-2 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="truncate">{cand.title}</span>
                      <span className="text-[11px] text-[var(--text-secondary)] capitalize shrink-0">
                        {cand.type}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {outgoingLinks.length === 0 ? (
            <p className="text-[12px] text-[var(--text-secondary)]">
              No outgoing links.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
              {outgoingLinks.map((item) => (
                <div
                  key={item.id}
                  className="py-2 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => onOpenLinkedItem(item)}
                    className="min-w-0 flex-1 text-left text-[13px] text-[var(--text-primary)] hover:underline inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span className="truncate">{item.title}</span>
                    <ArrowUpRight
                      className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0"
                      strokeWidth={1.5}
                    />
                  </button>
                  <span className="text-[11px] text-[var(--text-secondary)] capitalize shrink-0">
                    {item.type}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleUnlinkItem(item.id)}
                    aria-label={`Unlink ${item.title}`}
                    className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2.5">
          <h2 className="text-[13px] font-medium text-[var(--text-primary)]">
            Linked from
          </h2>
          {incomingBacklinks.length === 0 ? (
            <p className="text-[12px] text-[var(--text-secondary)]">
              Nothing links to this project yet.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
              {incomingBacklinks.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onOpenLinkedItem(item)}
                  className="w-full py-2 text-left flex items-center justify-between gap-2 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]/40 cursor-pointer"
                >
                  <span className="truncate">{item.title}</span>
                  <span className="text-[11px] text-[var(--text-secondary)] capitalize shrink-0">
                    {item.type}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
