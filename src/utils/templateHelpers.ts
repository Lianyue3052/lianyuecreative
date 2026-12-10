import type { CardTemplate, Tag, Task } from '../types/kanban.ts';
import { getTodayIso, normalizeTagName } from './taskHelpers.ts';

export function buildTemplateFromTask(
  task: Task,
  boardTags: Tag[]
): CardTemplate {
  const tagMap = new Map(boardTags.map((t) => [t.id, normalizeTagName(t.name)]));
  const tagNames = Array.from(
    new Set(
      (task.tagIds ?? [])
        .map((id) => tagMap.get(id) ?? normalizeTagName(id))
        .filter(Boolean)
    )
  ).slice(0, 8);

  const name = task.title.trim() || 'Untitled template';
  return {
    id: `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    name,
    titlePattern: task.title.trim() || name,
    ...(task.notes?.trim() ? { description: task.notes.trim() } : {}),
    priority: task.priority ?? 'medium',
    tagIds: [...(task.tagIds ?? [])],
    tags: tagNames,
    checklist: (task.subtasks ?? []).map((s) => s.title).filter(Boolean),
  };
}

export function resolveTemplateTagNames(
  template: CardTemplate,
  boardTags: Tag[]
): string[] {
  const tagMap = new Map(boardTags.map((t) => [t.id, normalizeTagName(t.name)]));
  const names = new Set<string>();
  for (const name of template.tags ?? []) {
    const norm = normalizeTagName(name);
    if (norm) names.add(norm);
  }
  for (const id of template.tagIds ?? []) {
    const resolved = tagMap.get(id) ?? normalizeTagName(id);
    if (resolved) names.add(resolved);
  }
  return Array.from(names).slice(0, 8);
}

export function createTaskFromTemplate(
  template: CardTemplate,
  options: {
    columnId: string;
    existingTags: Tag[];
    order?: number;
    projectId?: string | null;
    titleOverride?: string;
    dueDate?: string;
  }
): { task: Task; newTags: Tag[] } {
  const now = Date.now();
  const workingTags = [...options.existingTags];
  const newTags: Tag[] = [];
  const tagIds: string[] = [];

  const desiredNames = resolveTemplateTagNames(template, workingTags);
  for (const norm of desiredNames) {
    let found = workingTags.find((t) => normalizeTagName(t.name) === norm);
    if (!found) {
      found = {
        id: `tag-${norm}-${Math.random().toString(36).slice(2, 5)}`,
        name: norm,
      };
      workingTags.push(found);
      newTags.push(found);
    }
    if (!tagIds.includes(found.id) && tagIds.length < 8) {
      tagIds.push(found.id);
    }
  }

  for (const rawId of template.tagIds ?? []) {
    if (
      workingTags.some((t) => t.id === rawId) &&
      !tagIds.includes(rawId) &&
      tagIds.length < 8
    ) {
      tagIds.push(rawId);
    }
  }

  const resolvedTitle =
    options.titleOverride?.trim() ||
    template.titlePattern?.trim() ||
    template.name.trim() ||
    'Untitled card';

  const checklist = (template.checklist ?? [])
    .map((line) => line.trim())
    .filter(Boolean);

  const task: Task = {
    id: `task-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    columnId: options.columnId,
    order: options.order ?? 0,
    title: resolvedTitle,
    notes: template.description?.trim() ?? '',
    priority: template.priority ?? 'medium',
    progress: 0,
    dueDate: options.dueDate ?? getTodayIso(),
    ...(options.projectId ? { projectId: options.projectId } : {}),
    tagIds,
    subtasks: checklist.map((step, idx) => ({
      id: `st-${now.toString(36)}-${idx}-${Math.random().toString(36).slice(2, 4)}`,
      title: step,
      completed: false,
    })),
    attachmentsCount: 0,
    commentsCount: 0,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    links: [],
  };

  return { task, newTags };
}
