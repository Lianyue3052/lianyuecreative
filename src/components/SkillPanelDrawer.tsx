import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Archive,
  ArrowLeft,
  Check,
  ExternalLink,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  SkillExercise,
  SkillFunction,
  SkillItemData,
  SkillPriority,
  SkillResource,
  SkillStatus,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  SKILL_FUNCTIONS,
  SKILL_PRIORITY_LABELS,
  SKILL_PRIORITY_ORDER,
  SKILL_STATUS_LABELS,
  SKILL_STATUS_ORDER,
  getSkillLevelName,
  getUnmetPrerequisites,
  isSkillItem,
  sanitizeExternalHttpUrl,
} from '../utils/skillRoadmapHelpers.ts';
import { normalizeTagName } from '../utils/taskHelpers.ts';
import {
  getIncomingBacklinks,
  getOutgoingLinks,
  isItemArchived,
} from '../utils/workspaceData.ts';

interface SkillPanelDrawerProps {
  skill: WorkspaceItem<SkillItemData>;
  allItems: WorkspaceItem[];
  onClose: () => void;
  onUpsertItem: (item: WorkspaceItem) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onOpenSkill: (skillId: string) => void;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
  onMakeProjectCard: (skill: WorkspaceItem<SkillItemData>) => void;
  onStudySkill?: (skill: WorkspaceItem<SkillItemData>) => void;
}

export function SkillPanelDrawer({
  skill,
  allItems,
  onClose,
  onUpsertItem,
  onArchiveItem,
  onDeleteForeverItem,
  onOpenSkill,
  onOpenLinkedItem,
  onMakeProjectCard,
  onStudySkill,
}: SkillPanelDrawerProps) {
  const [titleDraft, setTitleDraft] = useState(skill.title);
  const [summaryDraft, setSummaryDraft] = useState(skill.data.summary);
  const [disciplineDraft, setDisciplineDraft] = useState(skill.data.discipline);
  const [groupDraft, setGroupDraft] = useState(skill.data.group);
  const [projectIdeaDraft, setProjectIdeaDraft] = useState(
    skill.data.projectIdea
  );
  const [notesDraft, setNotesDraft] = useState(skill.data.notes);

  const [newToolInput, setNewToolInput] = useState('');
  const [prereqQuery, setPrereqQuery] = useState('');
  const [newExerciseText, setNewExerciseText] = useState('');
  const [newResourceTitle, setNewResourceTitle] = useState('');
  const [newResourceUrl, setNewResourceUrl] = useState('');
  const [resourceError, setResourceError] = useState<string | null>(null);
  const [linkQuery, setLinkQuery] = useState('');
  const [newTagInput, setNewTagInput] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [cardCreatedNotice, setCardCreatedNotice] = useState(false);

  const syncedIdRef = useRef(skill.id);
  if (syncedIdRef.current !== skill.id) {
    syncedIdRef.current = skill.id;
    setTitleDraft(skill.title);
    setSummaryDraft(skill.data.summary);
    setDisciplineDraft(skill.data.discipline);
    setGroupDraft(skill.data.group);
    setProjectIdeaDraft(skill.data.projectIdea);
    setNotesDraft(skill.data.notes);
    setNewToolInput('');
    setPrereqQuery('');
    setNewExerciseText('');
    setNewResourceTitle('');
    setNewResourceUrl('');
    setResourceError(null);
    setLinkQuery('');
    setNewTagInput('');
    setConfirmDelete(false);
    setCardCreatedNotice(false);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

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

  const unmetPrereqs = useMemo(
    () => getUnmetPrerequisites(skill, skillById),
    [skill, skillById]
  );

  const linkedPrerequisites = useMemo(
    () =>
      (skill.data.prerequisites ?? [])
        .map((id) => skillById.get(id))
        .filter((s): s is WorkspaceItem<SkillItemData> => Boolean(s)),
    [skill.data.prerequisites, skillById]
  );

  const prereqCandidates = useMemo(() => {
    const q = prereqQuery.trim().toLowerCase();
    if (!q) return [];
    const existing = new Set(skill.data.prerequisites ?? []);
    return activeSkills
      .filter(
        (cand) =>
          cand.id !== skill.id &&
          !existing.has(cand.id) &&
          cand.title.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [activeSkills, prereqQuery, skill.data.prerequisites, skill.id]);

  const outgoingLinks = useMemo(
    () => getOutgoingLinks(skill, allItems),
    [skill, allItems]
  );

  const incomingBacklinks = useMemo(
    () => getIncomingBacklinks(skill.id, allItems),
    [skill.id, allItems]
  );

  const linkCandidates = useMemo(() => {
    const q = linkQuery.trim().toLowerCase();
    if (!q) return [];
    return allItems
      .filter(
        (item) =>
          !isItemArchived(item) &&
          item.id !== skill.id &&
          !skill.links.includes(item.id) &&
          item.title.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [allItems, linkQuery, skill.id, skill.links]);

  const updateSkill = (
    topPatch: Partial<WorkspaceItem<SkillItemData>>,
    dataPatch?: Partial<SkillItemData>
  ) => {
    const nextNotes =
      dataPatch?.notes !== undefined ? dataPatch.notes : skill.data.notes;
    onUpsertItem({
      ...skill,
      ...topPatch,
      ...(dataPatch?.notes !== undefined ? { body: nextNotes } : {}),
      data: {
        ...skill.data,
        ...(dataPatch ?? {}),
      },
      updatedAt: Date.now(),
    });
  };

  const handleAddTool = (e: React.FormEvent) => {
    e.preventDefault();
    const parts = newToolInput
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const seen = new Set(skill.data.tools.map((t) => t.toLowerCase()));
    const nextTools = [...skill.data.tools];
    for (const part of parts) {
      if (!seen.has(part.toLowerCase())) {
        seen.add(part.toLowerCase());
        nextTools.push(part);
      }
    }
    updateSkill({}, { tools: nextTools });
    setNewToolInput('');
  };

  const handleAddExercise = (e: React.FormEvent) => {
    e.preventDefault();
    const text = newExerciseText.trim();
    if (!text) return;
    const entry: SkillExercise = {
      id: `ex-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 6)}`,
      text,
      done: false,
    };
    updateSkill({}, { exercises: [...skill.data.exercises, entry] });
    setNewExerciseText('');
  };

  const handleAddResource = (e: React.FormEvent) => {
    e.preventDefault();
    const safeUrl = sanitizeExternalHttpUrl(newResourceUrl);
    if (!safeUrl) {
      setResourceError('Enter a valid http:// or https:// URL.');
      return;
    }
    setResourceError(null);
    let fallbackTitle = safeUrl;
    try {
      fallbackTitle = new URL(safeUrl).hostname.replace(/^www\./, '');
    } catch {
      fallbackTitle = safeUrl;
    }
    const entry: SkillResource = {
      id: `res-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 6)}`,
      title: newResourceTitle.trim() || fallbackTitle,
      url: safeUrl,
    };
    updateSkill({}, { resources: [...skill.data.resources, entry] });
    setNewResourceTitle('');
    setNewResourceUrl('');
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    const norm = normalizeTagName(newTagInput);
    if (!norm) return;
    if (skill.tags.includes(norm) || skill.tags.length >= 8) {
      setNewTagInput('');
      return;
    }
    updateSkill({ tags: [...skill.tags, norm] });
    setNewTagInput('');
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.14 }}
      onClick={onClose}
      className="fixed inset-0 z-50 flex justify-end bg-black/25"
    >
      <motion.aside
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`Skill details: ${skill.title}`}
        className="w-full min-[700px]:w-[480px] max-w-full h-full bg-[var(--bg-card)] border-l border-[var(--border-hairline)] flex flex-col shadow-[var(--shadow-overlay)] overflow-x-hidden"
      >
        {/* Top bar */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="min-[700px]:hidden p-1.5 -ml-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
            </button>
            <span className="text-[12px] text-[var(--text-muted)]">Skill</span>
          </div>

          <div className="flex items-center gap-3">
            {onStudySkill && (
              <button
                type="button"
                onClick={() => onStudySkill(skill)}
                className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Study this
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onMakeProjectCard(skill);
                setCardCreatedNotice(true);
                window.setTimeout(() => setCardCreatedNotice(false), 2400);
              }}
              className="text-[12px] font-medium text-[var(--text-primary)] hover:underline cursor-pointer"
            >
              {cardCreatedNotice ? 'Card created' : 'Make a project card'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close skill panel"
              className="hidden min-[700px]:inline-flex p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto kanban-scroll px-4 sm:px-5 py-5 space-y-6">
          {/* Unmet prerequisite gentle hint */}
          {unmetPrereqs.length > 0 && (
            <div className="space-y-1 text-[12px] text-[var(--text-secondary)] border-l-2 border-[var(--border-strong)] pl-3 py-0.5">
              {unmetPrereqs.map((pre) => (
                <div key={pre.id}>
                  Builds on:{' '}
                  <button
                    type="button"
                    onClick={() => onOpenSkill(pre.id)}
                    className="text-[var(--text-primary)] hover:underline cursor-pointer"
                  >
                    {pre.title}
                  </button>{' '}
                  <span className="text-[var(--text-muted)]">(not done yet)</span>
                </div>
              ))}
            </div>
          )}

          {/* Title & Summary */}
          <div className="space-y-2.5">
            <input
              type="text"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => {
                const next = titleDraft.trim() || 'Untitled skill';
                if (next !== skill.title) {
                  updateSkill({ title: next });
                }
                setTitleDraft(next);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                }
              }}
              aria-label="Skill title"
              className="w-full text-[18px] font-medium bg-transparent border-b border-transparent focus:border-[var(--border-strong)] text-[var(--text-primary)] pb-1 focus:outline-none"
            />
            <textarea
              value={summaryDraft}
              onChange={(e) => setSummaryDraft(e.target.value)}
              onBlur={() => {
                if (summaryDraft !== skill.data.summary) {
                  updateSkill({}, { summary: summaryDraft });
                }
              }}
              rows={2}
              placeholder="What this skill develops..."
              aria-label="Skill summary"
              className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none resize-y"
            />
          </div>

          {/* Status (plain text 4-option control) */}
          <div className="space-y-1.5">
            <span className="block text-[12px] text-[var(--text-secondary)]">
              Status
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {SKILL_STATUS_ORDER.map((st: SkillStatus) => {
                const active = skill.data.status === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => updateSkill({}, { status: st })}
                    style={
                      active && st === 'learning'
                        ? {
                            borderColor: 'var(--accent)',
                            color: 'var(--accent)',
                          }
                        : undefined
                    }
                    className={`px-2.5 py-1.5 rounded-[6px] border text-[12px] text-center cursor-pointer transition-colors ${
                      active
                        ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-page)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {SKILL_STATUS_LABELS[st]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Level & Target level steppers (0 to 7) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-3 space-y-1.5">
              <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                <span>Current level</span>
                <span className="tabular-nums text-[var(--text-muted)]">
                  {skill.data.level} / 7
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={skill.data.level <= 0}
                  onClick={() =>
                    updateSkill({}, { level: Math.max(0, skill.data.level - 1) })
                  }
                  aria-label="Decrease current level"
                  className="w-7 h-7 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] disabled:opacity-35 cursor-pointer"
                >
                  –
                </button>
                <span className="text-[13px] font-medium text-[var(--text-primary)] tabular-nums truncate">
                  {skill.data.level} · {getSkillLevelName(skill.data.level)}
                </span>
                <button
                  type="button"
                  disabled={skill.data.level >= 7}
                  onClick={() =>
                    updateSkill({}, { level: Math.min(7, skill.data.level + 1) })
                  }
                  aria-label="Increase current level"
                  className="w-7 h-7 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] disabled:opacity-35 cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-3 space-y-1.5">
              <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                <span>Target level</span>
                <span className="tabular-nums text-[var(--text-muted)]">
                  {skill.data.targetLevel} / 7
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={skill.data.targetLevel <= 0}
                  onClick={() =>
                    updateSkill(
                      {},
                      { targetLevel: Math.max(0, skill.data.targetLevel - 1) }
                    )
                  }
                  aria-label="Decrease target level"
                  className="w-7 h-7 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] disabled:opacity-35 cursor-pointer"
                >
                  –
                </button>
                <span className="text-[13px] font-medium text-[var(--text-primary)] tabular-nums truncate">
                  {skill.data.targetLevel} ·{' '}
                  {getSkillLevelName(skill.data.targetLevel)}
                </span>
                <button
                  type="button"
                  disabled={skill.data.targetLevel >= 7}
                  onClick={() =>
                    updateSkill(
                      {},
                      { targetLevel: Math.min(7, skill.data.targetLevel + 1) }
                    )
                  }
                  aria-label="Increase target level"
                  className="w-7 h-7 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] disabled:opacity-35 cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          {/* Priority */}
          <div className="space-y-1.5">
            <span className="block text-[12px] text-[var(--text-secondary)]">
              Priority
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {SKILL_PRIORITY_ORDER.map((pr: SkillPriority) => {
                const active = skill.data.priority === pr;
                return (
                  <button
                    key={pr || 'none'}
                    type="button"
                    onClick={() => updateSkill({}, { priority: pr })}
                    style={
                      active && pr === 'now'
                        ? { color: 'var(--accent)', borderColor: 'var(--accent)' }
                        : undefined
                    }
                    className={`px-2.5 py-1.5 rounded-[6px] border text-[12px] cursor-pointer ${
                      active
                        ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-page)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {SKILL_PRIORITY_LABELS[pr]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Taxonomy: Function, Discipline, Group */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[var(--border-hairline)]">
            <div>
              <label
                htmlFor="skill-function-select"
                className="block text-[12px] text-[var(--text-secondary)] mb-1"
              >
                Function
              </label>
              <select
                id="skill-function-select"
                value={skill.data.function}
                onChange={(e) =>
                  updateSkill({}, { function: e.target.value as SkillFunction })
                }
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              >
                <option value="">None</option>
                {SKILL_FUNCTIONS.map((fn) => (
                  <option key={fn} value={fn}>
                    {fn}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="skill-discipline-input"
                className="block text-[12px] text-[var(--text-secondary)] mb-1"
              >
                Discipline
              </label>
              <input
                id="skill-discipline-input"
                type="text"
                value={disciplineDraft}
                onChange={(e) => setDisciplineDraft(e.target.value)}
                onBlur={() => {
                  const trimmed = disciplineDraft.trim();
                  if (trimmed !== skill.data.discipline) {
                    updateSkill({}, { discipline: trimmed });
                  }
                }}
                placeholder="e.g. Cinema"
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>

            <div>
              <label
                htmlFor="skill-group-input"
                className="block text-[12px] text-[var(--text-secondary)] mb-1"
              >
                Group
              </label>
              <input
                id="skill-group-input"
                type="text"
                value={groupDraft}
                onChange={(e) => setGroupDraft(e.target.value)}
                onBlur={() => {
                  const trimmed = groupDraft.trim();
                  if (trimmed !== skill.data.group) {
                    updateSkill({}, { group: trimmed });
                  }
                }}
                placeholder="e.g. Visual design"
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
          </div>

          {/* Tools (plain editable text) */}
          <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
            <span className="block text-[12px] text-[var(--text-secondary)]">
              Tools
            </span>
            {skill.data.tools.length === 0 ? (
              <p className="text-[12px] text-[var(--text-muted)]">
                No tools listed.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px] px-3">
                {skill.data.tools.map((tool, idx) => (
                  <div
                    key={`${tool}-${idx}`}
                    className="py-1.5 flex items-center justify-between gap-2 text-[13px]"
                  >
                    <input
                      type="text"
                      value={tool}
                      onChange={(e) => {
                        const next = [...skill.data.tools];
                        next[idx] = e.target.value;
                        updateSkill({}, { tools: next });
                      }}
                      onBlur={() => {
                        const cleaned = skill.data.tools
                          .map((t) => t.trim())
                          .filter(Boolean);
                        updateSkill({}, { tools: cleaned });
                      }}
                      aria-label={`Tool ${tool}`}
                      className="flex-1 min-w-0 bg-transparent text-[var(--text-primary)] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateSkill(
                          {},
                          {
                            tools: skill.data.tools.filter(
                              (_, itemIdx) => itemIdx !== idx
                            ),
                          }
                        )
                      }
                      aria-label={`Remove tool ${tool}`}
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <form onSubmit={handleAddTool} className="flex gap-2">
              <input
                type="text"
                value={newToolInput}
                onChange={(e) => setNewToolInput(e.target.value)}
                placeholder="Add tool or comma-separated list"
                aria-label="Add tool"
                className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <button
                type="submit"
                disabled={!newToolInput.trim()}
                className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40 cursor-pointer"
              >
                Add
              </button>
            </form>
          </div>

          {/* Prerequisites */}
          <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
            <span className="block text-[12px] text-[var(--text-secondary)]">
              Prerequisites
            </span>
            {linkedPrerequisites.length > 0 && (
              <div className="divide-y divide-[var(--border-hairline)]">
                {linkedPrerequisites.map((pre) => (
                  <div
                    key={pre.id}
                    className="py-1.5 flex items-center justify-between gap-2 text-[13px]"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenSkill(pre.id)}
                      className="text-left text-[var(--text-primary)] hover:underline truncate cursor-pointer min-w-0 flex-1"
                    >
                      {pre.title}
                      <span className="ml-2 text-[11px] text-[var(--text-muted)]">
                        {SKILL_STATUS_LABELS[pre.data.status]}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateSkill(
                          {},
                          {
                            prerequisites: skill.data.prerequisites.filter(
                              (id) => id !== pre.id
                            ),
                          }
                        )
                      }
                      aria-label={`Remove prerequisite ${pre.title}`}
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <input
              type="text"
              value={prereqQuery}
              onChange={(e) => setPrereqQuery(e.target.value)}
              placeholder="Search skills to add as prerequisite..."
              aria-label="Search prerequisite skills"
              className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            {prereqQuery.trim().length > 0 && (
              <div className="max-h-36 overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] divide-y divide-[var(--border-hairline)]">
                {prereqCandidates.length === 0 ? (
                  <p className="px-3 py-2 text-[12px] text-[var(--text-muted)]">
                    No matching skills.
                  </p>
                ) : (
                  prereqCandidates.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={() => {
                        updateSkill(
                          {},
                          {
                            prerequisites: [
                              ...(skill.data.prerequisites ?? []),
                              cand.id,
                            ],
                          }
                        );
                        setPrereqQuery('');
                      }}
                      className="w-full text-left px-3 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="truncate">{cand.title}</span>
                      <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                        {SKILL_STATUS_LABELS[cand.data.status]}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Exercises checklist */}
          <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
            <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
              <span>Exercises</span>
              <span className="tabular-nums text-[var(--text-muted)]">
                {skill.data.exercises.filter((e) => e.done).length} of{' '}
                {skill.data.exercises.length}
              </span>
            </div>
            {skill.data.exercises.length > 0 && (
              <div className="divide-y divide-[var(--border-hairline)]">
                {skill.data.exercises.map((ex, idx) => (
                  <div
                    key={ex.id}
                    className="py-1.5 flex items-center gap-2 text-[13px]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const next = skill.data.exercises.map((item) =>
                          item.id === ex.id
                            ? { ...item, done: !item.done }
                            : item
                        );
                        updateSkill({}, { exercises: next });
                      }}
                      aria-label={`Toggle exercise ${ex.text}`}
                      className={`w-4 h-4 rounded-[3px] border inline-flex items-center justify-center shrink-0 cursor-pointer ${
                        ex.done
                          ? 'bg-[var(--text-primary)] border-[var(--text-primary)] text-[var(--bg-card)]'
                          : 'border-[var(--border-strong)] bg-transparent'
                      }`}
                    >
                      {ex.done && <Check className="w-3 h-3" strokeWidth={2} />}
                    </button>
                    <input
                      type="text"
                      value={ex.text}
                      onChange={(e) => {
                        const next = [...skill.data.exercises];
                        next[idx] = { ...ex, text: e.target.value };
                        updateSkill({}, { exercises: next });
                      }}
                      className={`flex-1 min-w-0 bg-transparent focus:outline-none ${
                        ex.done
                          ? 'line-through text-[var(--text-muted)]'
                          : 'text-[var(--text-primary)]'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateSkill(
                          {},
                          {
                            exercises: skill.data.exercises.filter(
                              (item) => item.id !== ex.id
                            ),
                          }
                        )
                      }
                      aria-label="Remove exercise"
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <form onSubmit={handleAddExercise} className="flex gap-2">
              <input
                type="text"
                value={newExerciseText}
                onChange={(e) => setNewExerciseText(e.target.value)}
                placeholder="Add practice exercise step"
                aria-label="Add exercise"
                className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <button
                type="submit"
                disabled={!newExerciseText.trim()}
                className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Add</span>
              </button>
            </form>
          </div>

          {/* Project idea */}
          <div className="pt-3 border-t border-[var(--border-hairline)] space-y-1.5">
            <label
              htmlFor="skill-project-idea"
              className="block text-[12px] text-[var(--text-secondary)]"
            >
              Project idea
            </label>
            <textarea
              id="skill-project-idea"
              value={projectIdeaDraft}
              onChange={(e) => setProjectIdeaDraft(e.target.value)}
              onBlur={() => {
                if (projectIdeaDraft !== skill.data.projectIdea) {
                  updateSkill({}, { projectIdea: projectIdeaDraft });
                }
              }}
              rows={2}
              placeholder="A small project to test this skill in practice..."
              className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none resize-y"
            />
          </div>

          {/* Resources (strict http/https validated) */}
          <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
            <span className="block text-[12px] text-[var(--text-secondary)]">
              Resources ({skill.data.resources.length})
            </span>
            {skill.data.resources.length > 0 && (
              <div className="divide-y divide-[var(--border-hairline)]">
                {skill.data.resources.map((res) => {
                  const safeHref = sanitizeExternalHttpUrl(res.url);
                  return (
                    <div
                      key={res.id}
                      className="py-2 flex items-center justify-between gap-2 text-[13px]"
                    >
                      {safeHref ? (
                        <a
                          href={safeHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-[var(--text-primary)] hover:underline truncate min-w-0"
                        >
                          <span className="truncate">{res.title}</span>
                          <ExternalLink
                            className="w-3 h-3 shrink-0 text-[var(--text-muted)]"
                            strokeWidth={1.5}
                          />
                        </a>
                      ) : (
                        <span className="text-[var(--text-muted)] truncate">
                          {res.title} (invalid URL)
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          updateSkill(
                            {},
                            {
                              resources: skill.data.resources.filter(
                                (r) => r.id !== res.id
                              ),
                            }
                          )
                        }
                        aria-label={`Remove resource ${res.title}`}
                        className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <form onSubmit={handleAddResource} className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={newResourceTitle}
                  onChange={(e) => setNewResourceTitle(e.target.value)}
                  placeholder="Title (optional)"
                  aria-label="Resource title"
                  className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
                <input
                  type="url"
                  value={newResourceUrl}
                  onChange={(e) => {
                    setNewResourceUrl(e.target.value);
                    if (resourceError) setResourceError(null);
                  }}
                  placeholder="https://..."
                  aria-label="Resource URL"
                  className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>
              {resourceError && (
                <p
                  className="text-[11px]"
                  style={{ color: 'var(--accent)' }}
                >
                  {resourceError}
                </p>
              )}
              <button
                type="submit"
                disabled={!newResourceUrl.trim()}
                className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40 cursor-pointer"
              >
                Add resource
              </button>
            </form>
          </div>

          {/* Evidence: shared Links and Linked from */}
          <div className="pt-3 border-t border-[var(--border-hairline)] space-y-3">
            <span className="block text-[12px] text-[var(--text-secondary)]">
              Evidence and links
            </span>
            <input
              type="text"
              value={linkQuery}
              onChange={(e) => setLinkQuery(e.target.value)}
              placeholder="Link a card, project, prompt, or note..."
              aria-label="Link evidence item"
              className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            {linkQuery.trim().length > 0 && (
              <div className="max-h-36 overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] divide-y divide-[var(--border-hairline)]">
                {linkCandidates.length === 0 ? (
                  <p className="px-3 py-2 text-[12px] text-[var(--text-muted)]">
                    No matching items.
                  </p>
                ) : (
                  linkCandidates.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={() => {
                        updateSkill({ links: [...skill.links, cand.id] });
                        setLinkQuery('');
                      }}
                      className="w-full text-left px-3 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="truncate">{cand.title}</span>
                      <span className="text-[11px] text-[var(--text-muted)] capitalize shrink-0">
                        {cand.type}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <span className="block text-[11px] text-[var(--text-muted)]">
                Links ({outgoingLinks.length})
              </span>
              {outgoingLinks.length === 0 ? (
                <p className="text-[12px] text-[var(--text-muted)]">
                  No outgoing links.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {outgoingLinks.map((linked) => (
                    <div
                      key={linked.id}
                      className="py-1.5 flex items-center justify-between gap-2 text-[13px]"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenLinkedItem(linked)}
                        className="text-left text-[var(--text-primary)] hover:underline truncate cursor-pointer min-w-0 flex-1"
                      >
                        {linked.title}
                      </button>
                      <span className="text-[11px] text-[var(--text-muted)] capitalize shrink-0">
                        {linked.type}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          updateSkill({
                            links: skill.links.filter((id) => id !== linked.id),
                          })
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
            </div>

            <div className="space-y-1.5">
              <span className="block text-[11px] text-[var(--text-muted)]">
                Linked from ({incomingBacklinks.length})
              </span>
              {incomingBacklinks.length === 0 ? (
                <p className="text-[12px] text-[var(--text-muted)]">
                  Nothing links here yet.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {incomingBacklinks.map((source) => (
                    <div
                      key={source.id}
                      className="py-1.5 flex items-center justify-between gap-2 text-[13px]"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenLinkedItem(source)}
                        className="text-left text-[var(--text-primary)] hover:underline truncate cursor-pointer min-w-0 flex-1"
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

          {/* Notes */}
          <div className="pt-3 border-t border-[var(--border-hairline)] space-y-1.5">
            <label
              htmlFor="skill-notes"
              className="block text-[12px] text-[var(--text-secondary)]"
            >
              Notes
            </label>
            <textarea
              id="skill-notes"
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              onBlur={() => {
                if (notesDraft !== skill.data.notes) {
                  updateSkill({ body: notesDraft }, { notes: notesDraft });
                }
              }}
              rows={4}
              placeholder="Observations, study notes, and reflections..."
              className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none resize-y"
            />
          </div>

          {/* Tags (plain text, no chips) */}
          <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
            <span className="block text-[12px] text-[var(--text-secondary)]">
              Tags
            </span>
            {skill.tags.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--text-secondary)]">
                {skill.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1"
                  >
                    <span>#{tag}</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateSkill({
                          tags: skill.tags.filter((t) => t !== tag),
                        })
                      }
                      aria-label={`Remove tag ${tag}`}
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <form onSubmit={handleAddTag} className="flex gap-2">
              <input
                type="text"
                value={newTagInput}
                onChange={(e) => setNewTagInput(e.target.value)}
                placeholder="Add tag..."
                aria-label="Add skill tag"
                className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <button
                type="submit"
                disabled={!newTagInput.trim() || skill.tags.length >= 8}
                className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40 cursor-pointer"
              >
                Add
              </button>
            </form>
          </div>
        </div>

        {/* Footer actions */}
        <div className="px-4 sm:px-5 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-card)] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              onArchiveItem(skill.id);
              onClose();
            }}
            className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Archive</span>
          </button>

          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Delete forever</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onDeleteForeverItem(skill.id);
                  onClose();
                }}
                className="px-2.5 py-1 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] cursor-pointer"
              >
                Confirm delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="text-[12px] text-[var(--text-secondary)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </motion.aside>
    </motion.div>
  );
}
