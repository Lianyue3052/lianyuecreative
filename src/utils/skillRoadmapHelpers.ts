import type { Column, Subtask, Task } from '../types/kanban.ts';
import type {
  RoadmapEntry,
  RoadmapItemData,
  RoadmapPlacement,
  RoadmapStage,
  SkillFunction,
  SkillItemData,
  SkillPriority,
  SkillStatus,
  WorkspaceItem,
} from '../types/workspace.ts';
import { sanitizeFilename } from './promptHelpers.ts';

export const SKILL_FUNCTIONS: Exclude<SkillFunction, ''>[] = [
  'Understand',
  'Imagine',
  'Design',
  'Produce',
  'Engineer',
  'Deliver',
];

export const SKILL_STATUS_ORDER: SkillStatus[] = [
  'not_started',
  'learning',
  'done',
  'skipped',
];

export const SKILL_STATUS_LABELS: Record<SkillStatus, string> = {
  not_started: 'Not started',
  learning: 'Learning',
  done: 'Done',
  skipped: 'Skipped',
};

export const SKILL_PRIORITY_ORDER: SkillPriority[] = ['', 'now', 'next', 'later'];

export const SKILL_PRIORITY_LABELS: Record<SkillPriority, string> = {
  '': 'None',
  now: 'Now',
  next: 'Next',
  later: 'Later',
};

export const SKILL_LEVEL_NAMES = [
  'Unfamiliar',
  'Beginner',
  'Developing',
  'Independent',
  'Intermediate',
  'Advanced',
  'Proficient',
  'Mastery',
] as const;

export function getSkillLevelName(level: number): string {
  const clamped = Math.max(0, Math.min(7, Math.round(Number(level) || 0)));
  return SKILL_LEVEL_NAMES[clamped];
}

export function isSkillItem(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<SkillItemData> {
  return Boolean(item && item.type === 'skill');
}

export function isRoadmapItem(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<RoadmapItemData> {
  return Boolean(item && item.type === 'roadmap');
}

export function sanitizeExternalHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function makeUniqueSkillId(suffix = ''): string {
  return `skill-${Date.now().toString(36)}${suffix}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export function makeUniqueRoadmapId(suffix = ''): string {
  return `roadmap-${Date.now().toString(36)}${suffix}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export function createBlankSkillItem(
  title = 'Untitled skill',
  partial?: Partial<SkillItemData> & { id?: string; tags?: string[] }
): WorkspaceItem<SkillItemData> {
  const now = Date.now();
  const cleanTitle = title.trim() || 'Untitled skill';
  const notes = partial?.notes ?? '';
  return {
    id: partial?.id ?? makeUniqueSkillId(),
    type: 'skill',
    title: cleanTitle,
    body: notes,
    tags: Array.isArray(partial?.tags) ? partial.tags.slice(0, 8) : [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      summary: partial?.summary ?? '',
      function: partial?.function ?? '',
      discipline: partial?.discipline ?? '',
      group: partial?.group ?? '',
      tools: Array.isArray(partial?.tools) ? partial.tools : [],
      prerequisites: Array.isArray(partial?.prerequisites)
        ? partial.prerequisites
        : [],
      status: partial?.status ?? 'not_started',
      level:
        typeof partial?.level === 'number'
          ? Math.max(0, Math.min(7, Math.round(partial.level)))
          : 0,
      targetLevel:
        typeof partial?.targetLevel === 'number'
          ? Math.max(0, Math.min(7, Math.round(partial.targetLevel)))
          : 3,
      priority: partial?.priority ?? '',
      exercises: Array.isArray(partial?.exercises) ? partial.exercises : [],
      projectIdea: partial?.projectIdea ?? '',
      resources: Array.isArray(partial?.resources) ? partial.resources : [],
      notes,
    },
  };
}

export function createBlankRoadmapItem(
  title = 'Untitled roadmap',
  partial?: Partial<RoadmapItemData> & { id?: string }
): WorkspaceItem<RoadmapItemData> {
  const now = Date.now();
  const cleanTitle = title.trim() || 'Untitled roadmap';
  const summary = partial?.summary ?? '';
  return {
    id: partial?.id ?? makeUniqueRoadmapId(),
    type: 'roadmap',
    title: cleanTitle,
    body: summary,
    tags: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      summary,
      stages: Array.isArray(partial?.stages) ? partial.stages : [],
    },
  };
}

export function createRoadmapStage(title: string): RoadmapStage {
  return {
    id: `stage-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 6)}`,
    title: title.trim() || 'Untitled stage',
    entries: [],
  };
}

export function createRoadmapEntry(
  skillId: string,
  placement: RoadmapPlacement = 'main'
): RoadmapEntry {
  return {
    id: `entry-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 6)}`,
    skillId,
    placement,
  };
}

export interface RoadmapCoreProgress {
  done: number;
  total: number;
  percent: number;
}

export function getRoadmapCoreProgress(
  roadmap: WorkspaceItem<RoadmapItemData>,
  skillById: Map<string, WorkspaceItem<SkillItemData>>
): RoadmapCoreProgress {
  let total = 0;
  let done = 0;
  const stages = Array.isArray(roadmap.data?.stages) ? roadmap.data.stages : [];
  for (const stage of stages) {
    for (const entry of stage.entries ?? []) {
      if (entry.placement !== 'main') continue;
      const skill = skillById.get(entry.skillId);
      if (!skill) continue;
      total += 1;
      if (skill.data.status === 'done') {
        done += 1;
      }
    }
  }
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return { done, total, percent };
}

export function getSkillsInProgressCount(
  skills: WorkspaceItem<SkillItemData>[]
): number {
  return skills.filter(
    (s) => s.archivedAt === null && s.data?.status === 'learning'
  ).length;
}

export function collectAllSkillTools(
  skills: WorkspaceItem<SkillItemData>[]
): string[] {
  const seen = new Map<string, string>();
  for (const skill of skills) {
    if (skill.archivedAt !== null) continue;
    for (const tool of skill.data?.tools ?? []) {
      const trimmed = tool.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.set(key, trimmed);
      }
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

export interface SkillLibraryFilterOptions {
  query: string;
  status: SkillStatus | 'all';
  priority: SkillPriority | 'all' | 'none';
  tool: string;
  level: number | 'all';
}

export function filterSkillsForLibrary(
  skills: WorkspaceItem<SkillItemData>[],
  opts: SkillLibraryFilterOptions
): WorkspaceItem<SkillItemData>[] {
  const q = opts.query.trim().toLowerCase();
  const toolLower =
    opts.tool && opts.tool !== 'all' ? opts.tool.trim().toLowerCase() : '';

  return skills.filter((skill) => {
    if (skill.archivedAt !== null) return false;
    const d = skill.data;
    if (opts.status !== 'all' && d.status !== opts.status) return false;
    if (opts.priority === 'none') {
      if (d.priority !== '') return false;
    } else if (opts.priority !== 'all' && d.priority !== opts.priority) {
      return false;
    }
    if (opts.level !== 'all' && d.level !== opts.level) return false;
    if (
      toolLower &&
      !d.tools.some((t) => t.trim().toLowerCase() === toolLower)
    ) {
      return false;
    }
    if (!q) return true;
    if (skill.title.toLowerCase().includes(q)) return true;
    if (d.summary.toLowerCase().includes(q)) return true;
    if (d.notes.toLowerCase().includes(q) || skill.body.toLowerCase().includes(q)) {
      return true;
    }
    if (d.discipline.toLowerCase().includes(q)) return true;
    if (d.group.toLowerCase().includes(q)) return true;
    if (d.function.toLowerCase().includes(q)) return true;
    if (d.tools.some((t) => t.toLowerCase().includes(q))) return true;
    if (skill.tags.some((tag) => tag.toLowerCase().includes(q))) return true;
    return false;
  });
}

export interface SkillLibraryGroup {
  label: string;
  skills: WorkspaceItem<SkillItemData>[];
}

export function groupSkillsByLens(
  skills: WorkspaceItem<SkillItemData>[],
  lens: 'function' | 'discipline'
): SkillLibraryGroup[] {
  const sorted = [...skills].sort((a, b) => a.title.localeCompare(b.title));
  const buckets = new Map<string, WorkspaceItem<SkillItemData>[]>();

  if (lens === 'function') {
    for (const fn of SKILL_FUNCTIONS) {
      buckets.set(fn, []);
    }
    buckets.set('Unassigned', []);
    for (const skill of sorted) {
      const fn = skill.data.function;
      const key = fn && buckets.has(fn) ? fn : 'Unassigned';
      buckets.get(key)!.push(skill);
    }
    return Array.from(buckets.entries())
      .filter(([, list]) => list.length > 0)
      .map(([label, list]) => ({ label, skills: list }));
  }

  for (const skill of sorted) {
    const label = skill.data.discipline.trim() || 'General';
    const arr = buckets.get(label) ?? [];
    arr.push(skill);
    buckets.set(label, arr);
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => {
      if (a === 'General' && b !== 'General') return 1;
      if (b === 'General' && a !== 'General') return -1;
      return a.localeCompare(b);
    })
    .map(([label, list]) => ({ label, skills: list }));
}

export function getUnmetPrerequisites(
  skill: WorkspaceItem<SkillItemData>,
  skillById: Map<string, WorkspaceItem<SkillItemData>>
): WorkspaceItem<SkillItemData>[] {
  const unmet: WorkspaceItem<SkillItemData>[] = [];
  for (const prereqId of skill.data.prerequisites ?? []) {
    if (prereqId === skill.id) continue;
    const target = skillById.get(prereqId);
    if (target && target.archivedAt === null && target.data.status !== 'done') {
      unmet.push(target);
    }
  }
  return unmet;
}

export function buildBoardCardFromSkill(
  skill: WorkspaceItem<SkillItemData>,
  columns: Column[],
  now = Date.now()
): Task {
  const firstColId = columns[0]?.id ?? 'col-ideas';
  const subtasks: Subtask[] = (skill.data.exercises ?? [])
    .filter((ex) => ex.text.trim().length > 0)
    .map((ex, idx) => ({
      id: `sub-${now.toString(36)}-${idx}`,
      title: ex.text.trim(),
      completed: Boolean(ex.done),
    }));

  const doneCount = subtasks.filter((s) => s.completed).length;
  const progress =
    subtasks.length > 0 ? Math.round((doneCount / subtasks.length) * 100) : 0;

  const noteLines: string[] = [];
  if (skill.data.summary.trim()) {
    noteLines.push(skill.data.summary.trim());
  }
  if (skill.data.projectIdea.trim()) {
    noteLines.push(`Project idea: ${skill.data.projectIdea.trim()}`);
  }
  if (skill.data.notes.trim()) {
    noteLines.push(skill.data.notes.trim());
  }

  return {
    id: `task-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    columnId: firstColId,
    order: 999,
    title: skill.title,
    notes: noteLines.join('\n\n'),
    priority: skill.data.priority === 'now' ? 'high' : 'medium',
    progress,
    progressManual: false,
    dueDate: '',
    tagIds: [],
    subtasks,
    attachmentsCount: 0,
    commentsCount: 0,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    links: [skill.id],
  };
}

export function exportRoadmapToMarkdown(
  roadmap: WorkspaceItem<RoadmapItemData>,
  skillById: Map<string, WorkspaceItem<SkillItemData>>
): string {
  const lines: string[] = [`# ${roadmap.title}`, ''];
  if (roadmap.data.summary.trim()) {
    lines.push(roadmap.data.summary.trim(), '');
  }

  for (const stage of roadmap.data.stages ?? []) {
    lines.push(`## ${stage.title}`, '');
    if (!stage.entries || stage.entries.length === 0) {
      lines.push('_No skills in this stage._', '');
      continue;
    }
    for (const entry of stage.entries) {
      const skill = skillById.get(entry.skillId);
      if (!skill) continue;
      const checked = skill.data.status === 'done' ? 'x' : ' ';
      const optionalSuffix = entry.placement !== 'main' ? ' (optional)' : '';
      const stateNote =
        skill.data.status === 'learning'
          ? ' — Learning'
          : skill.data.status === 'skipped'
          ? ' — Skipped'
          : '';
      lines.push(
        `- [${checked}] ${skill.title}${optionalSuffix}${stateNote}`
      );
    }
    lines.push('');
  }

  return lines.join('\n').trimEnd() + '\n';
}

export function getRoadmapMarkdownFilename(title: string): string {
  return `${sanitizeFilename(title)}.md`;
}
