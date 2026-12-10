import type { DecisionItemData, WorkspaceItem } from '../types/workspace.ts';
import { getTodayIso } from './taskHelpers.ts';

export function isDecisionItem(
  item: WorkspaceItem
): item is WorkspaceItem<DecisionItemData> {
  return item.type === 'decision';
}

export function createBlankDecisionItem(
  title = 'Untitled decision',
  date = getTodayIso()
): WorkspaceItem<DecisionItemData> {
  const now = Date.now();
  return {
    id: `decision-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'decision',
    title: title.trim() || 'Untitled decision',
    body: '',
    tags: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      date,
      context: '',
      options: [],
      choice: '',
      why: '',
      reviewDate: '',
    },
  };
}

export function sortDecisionsByDateDesc(
  items: WorkspaceItem<DecisionItemData>[]
): WorkspaceItem<DecisionItemData>[] {
  return [...items].sort((a, b) => {
    const da = a.data?.date ?? '';
    const db = b.data?.date ?? '';
    if (da !== db) return db.localeCompare(da);
    return b.updatedAt - a.updatedAt;
  });
}

export function getDueDecisionReviews(
  allItems: WorkspaceItem[],
  todayIso = getTodayIso()
): WorkspaceItem<DecisionItemData>[] {
  return allItems
    .filter((item): item is WorkspaceItem<DecisionItemData> => {
      if (!isDecisionItem(item) || item.archivedAt !== null) return false;
      const reviewDate = item.data?.reviewDate?.trim() ?? '';
      return Boolean(reviewDate && reviewDate <= todayIso);
    })
    .sort((a, b) =>
      (a.data?.reviewDate ?? '').localeCompare(b.data?.reviewDate ?? '')
    );
}
