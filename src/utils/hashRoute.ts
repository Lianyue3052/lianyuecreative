import type { RoomView } from '../types/theme.ts';

export interface ParsedHashRoute {
  view: RoomView;
  cardId: string | null;
  promptId: string | null;
  noteId: string | null;
  moodboardId: string | null;
  projectId: string | null;
  roadmapId: string | null;
  subjectId: string | null;
  decisionId: string | null;
  productionId: string | null;
  shotId: string | null;
  bibleKind: 'character' | 'location' | 'look' | null;
  bibleItemId: string | null;
  recipeId: string | null;
  failureId: string | null;
  journalId: string | null;
  screenplayId: string | null;
  breakdownTab: 'shots' | 'characters' | 'props' | 'scenes';
  breakdownPropId: string | null;
  breakdownRowId: string | null;
  roadmapsSubroute: 'library' | null;
  studySubroute: 'review' | null;
  studyReviewDeckId: string | null;
  studyReviewSubjectId: string | null;
  overviewSubroute: 'review' | null;
  redirectedFromRoadmap?: boolean;
  redirectedFromMoodboard?: boolean;
  isCanvasPopout?: boolean;
}

function decodeSegment(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return decodeURIComponent(raw).trim() || null;
  } catch {
    return raw.trim() || null;
  }
}

export function parseHashRoute(rawHash: string): ParsedHashRoute {
  const cleaned = rawHash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = cleaned.split('?');
  const segments = (pathPart || '').split('/').filter(Boolean);
  const root = (segments[0] || '').toLowerCase();

  let view: RoomView = 'board';
  let promptId: string | null = null;
  let noteId: string | null = null;
  let moodboardId: string | null = null;
  let projectId: string | null = null;
  let roadmapId: string | null = null;
  let subjectId: string | null = null;
  let decisionId: string | null = null;
  let productionId: string | null = null;
  let shotId: string | null = null;
  let bibleKind: 'character' | 'location' | 'look' | null = null;
  let bibleItemId: string | null = null;
  let recipeId: string | null = null;
  let failureId: string | null = null;
  let journalId: string | null = null;
  let screenplayId: string | null = null;
  let breakdownTab: 'shots' | 'characters' | 'props' | 'scenes' = 'shots';
  let breakdownPropId: string | null = null;
  let breakdownRowId: string | null = null;
  let roadmapsSubroute: 'library' | null = null;
  let studySubroute: 'review' | null = null;
  let studyReviewDeckId: string | null = null;
  let studyReviewSubjectId: string | null = null;
  let overviewSubroute: 'review' | null = null;
  let redirectedFromRoadmap = false;
  let redirectedFromMoodboard = false;
  let isCanvasPopout = false;

  if (root === 'list') view = 'list';
  else if (root === 'automations') view = 'automations';
  else if (root === 'today') view = 'today';
  else if (root === 'week') view = 'week';
  else if (root === 'ideas') view = 'ideas';
  else if (root === 'habits') view = 'habits';
  else if (root === 'pipelines') {
    view = 'pipelines';
    productionId = decodeSegment(segments[1]);
  } else if (root === 'shots') {
    view = 'shots';
    if ((segments[1] || '').toLowerCase() === 'shot') {
      shotId = decodeSegment(segments[2]);
    } else {
      productionId = decodeSegment(segments[1]);
    }
  } else if (root === 'breakdown') {
    view = 'breakdown';
    const seg1 = decodeSegment(segments[1]);
    const seg1Lower = (seg1 || '').toLowerCase();
    if (
      seg1Lower === 'shots' ||
      seg1Lower === 'characters' ||
      seg1Lower === 'props' ||
      seg1Lower === 'scenes'
    ) {
      breakdownTab = seg1Lower;
      if (seg1Lower === 'props') {
        breakdownPropId = decodeSegment(segments[2]);
      }
    } else if (seg1) {
      productionId = seg1;
      const seg2Lower = (decodeSegment(segments[2]) || '').toLowerCase();
      if (
        seg2Lower === 'shots' ||
        seg2Lower === 'characters' ||
        seg2Lower === 'props' ||
        seg2Lower === 'scenes'
      ) {
        breakdownTab = seg2Lower;
        if (seg2Lower === 'props') {
          breakdownPropId = decodeSegment(segments[3]);
        }
      }
    }
  } else if (root === 'bible') {
    view = 'bible';
    const seg1 = (segments[1] || '').toLowerCase();
    if (seg1 === 'character' || seg1 === 'location' || seg1 === 'look') {
      bibleKind = seg1;
      bibleItemId = decodeSegment(segments[2]);
    } else if (segments[1]) {
      bibleItemId = decodeSegment(segments[1]);
    }
  } else if (root === 'decisions') {
    view = 'decisions';
    decisionId = decodeSegment(segments[1]);
  } else if (root === 'notes') {
    view = 'notes';
    noteId = decodeSegment(segments[1]);
  } else if (root === 'canvas' || root === 'moodboards' || root === 'moodboard') {
    view = 'moodboards';
    if (root === 'moodboards' || root === 'moodboard') {
      redirectedFromMoodboard = true;
    }
    moodboardId = decodeSegment(segments[1]);
  } else if (root === 'overview') {
    view = 'overview';
    if ((segments[1] || '').toLowerCase() === 'review') {
      overviewSubroute = 'review';
    }
  } else if (root === 'timeline' || root === 'roadmap') {
    view = 'timeline';
    if (root === 'roadmap') {
      redirectedFromRoadmap = true;
    }
    projectId = decodeSegment(segments[1]);
  } else if (root === 'roadmaps') {
    view = 'roadmaps';
    if (segments[1]) {
      if (segments[1].toLowerCase() === 'library') {
        roadmapsSubroute = 'library';
      } else {
        roadmapId = decodeSegment(segments[1]);
      }
    }
  } else if (root === 'study') {
    view = 'study';
    if (segments[1]) {
      if (segments[1].toLowerCase() === 'review') {
        studySubroute = 'review';
      } else {
        subjectId = decodeSegment(segments[1]);
      }
    }
  } else if (root === 'prompts') {
    view = 'prompts';
    promptId = decodeSegment(segments[1]);
  } else if (root === 'recipes') {
    view = 'recipes';
    recipeId = decodeSegment(segments[1]);
  } else if (root === 'failures') {
    view = 'failures';
    failureId = decodeSegment(segments[1]);
  } else if (root === 'journal') {
    view = 'journal';
    journalId = decodeSegment(segments[1]);
  } else if (root === 'screenplay') {
    view = 'screenplay';
    screenplayId = decodeSegment(segments[1]);
  } else {
    view = 'board';
  }

  let cardId: string | null = null;
  if (queryPart) {
    const params = new URLSearchParams(queryPart);
    const card = params.get('card');
    if (card && card.trim()) {
      cardId = card.trim();
    }
    if (view === 'breakdown') {
      const propParam = params.get('prop');
      if (propParam && propParam.trim() && !breakdownPropId) {
        breakdownPropId = propParam.trim();
      }
      const rowParam = params.get('row');
      if (rowParam && rowParam.trim()) {
        breakdownRowId = rowParam.trim();
      }
    }
    if (view === 'prompts' && !promptId) {
      const item = params.get('item');
      if (item && item.trim()) {
        promptId = item.trim();
      }
    }
    if (view === 'notes' && !noteId) {
      const item = params.get('item');
      if (item && item.trim()) {
        noteId = item.trim();
      }
    }
    if (view === 'moodboards') {
      if (!moodboardId) {
        const item = params.get('item');
        if (item && item.trim()) {
          moodboardId = item.trim();
        }
      }
      if (params.has('popout') && params.get('popout') !== '0' && params.get('popout') !== 'false') {
        isCanvasPopout = true;
      }
    }
    if (view === 'decisions' && !decisionId) {
      const item = params.get('item');
      if (item && item.trim()) {
        decisionId = item.trim();
      }
    }
    if (view === 'pipelines' && !productionId) {
      const item = params.get('item');
      if (item && item.trim()) {
        productionId = item.trim();
      }
    }
    if (view === 'timeline' && !projectId) {
      const proj = params.get('project');
      if (proj && proj.trim()) {
        projectId = proj.trim();
      }
    }
    if (view === 'recipes' && !recipeId) {
      const item = params.get('item');
      if (item && item.trim()) {
        recipeId = item.trim();
      }
    }
    if (view === 'failures' && !failureId) {
      const item = params.get('item');
      if (item && item.trim()) {
        failureId = item.trim();
      }
    }
    if (view === 'journal' && !journalId) {
      const item = params.get('item');
      if (item && item.trim()) {
        journalId = item.trim();
      }
    }
    if (view === 'screenplay' && !screenplayId) {
      const item = params.get('item');
      if (item && item.trim()) {
        screenplayId = item.trim();
      }
    }
    if (view === 'study' && studySubroute === 'review') {
      const deckParam = params.get('deck');
      if (deckParam && deckParam.trim()) {
        studyReviewDeckId = deckParam.trim();
      }
      const subjParam = params.get('subject');
      if (subjParam && subjParam.trim()) {
        studyReviewSubjectId = subjParam.trim();
      }
    }
  }

  return {
    view,
    cardId,
    promptId,
    noteId,
    moodboardId,
    projectId,
    roadmapId,
    subjectId,
    decisionId,
    productionId,
    shotId,
    bibleKind,
    bibleItemId,
    recipeId,
    failureId,
    journalId,
    screenplayId,
    breakdownTab,
    breakdownPropId,
    breakdownRowId,
    roadmapsSubroute,
    studySubroute,
    studyReviewDeckId,
    studyReviewSubjectId,
    overviewSubroute,
    ...(redirectedFromRoadmap ? { redirectedFromRoadmap: true } : {}),
    ...(redirectedFromMoodboard ? { redirectedFromMoodboard: true } : {}),
    ...(isCanvasPopout ? { isCanvasPopout: true } : {}),
  };
}

export function formatHashRoute(
  view: RoomView,
  activeItemId?: string | null,
  activeCardId?: string | null,
  options?: { popout?: boolean }
): string {
  if (view === 'prompts') {
    const base = activeItemId
      ? `#/prompts/${encodeURIComponent(activeItemId)}`
      : '#/prompts';
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  if (view === 'notes') {
    const base = activeItemId
      ? `#/notes/${encodeURIComponent(activeItemId)}`
      : '#/notes';
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  if (view === 'moodboards') {
    const base = activeItemId
      ? `#/canvas/${encodeURIComponent(activeItemId)}`
      : '#/canvas';
    const params = new URLSearchParams();
    if (options?.popout) params.set('popout', '1');
    if (activeCardId) params.set('card', activeCardId);
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  }

  if (view === 'decisions') {
    const base = activeItemId
      ? `#/decisions/${encodeURIComponent(activeItemId)}`
      : '#/decisions';
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  if (view === 'pipelines') {
    const base = activeItemId
      ? `#/pipelines/${encodeURIComponent(activeItemId)}`
      : '#/pipelines';
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  if (view === 'shots') {
    const base = activeItemId
      ? activeItemId.startsWith('shot/')
        ? `#/shots/shot/${encodeURIComponent(activeItemId.slice('shot/'.length))}`
        : `#/shots/${encodeURIComponent(activeItemId)}`
      : '#/shots';
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  if (view === 'breakdown') {
    let base = '#/breakdown';
    if (activeItemId) {
      const slashIdx = activeItemId.indexOf('/');
      if (slashIdx >= 0) {
        const prodId = activeItemId.slice(0, slashIdx);
        const rest = activeItemId.slice(slashIdx + 1);
        const parts = rest.split('/').filter(Boolean);
        const tab = parts[0] || 'shots';
        const subId = parts[1];
        if (prodId && prodId !== '__none__') {
          base = subId
            ? `#/breakdown/${encodeURIComponent(prodId)}/${tab}/${encodeURIComponent(subId)}`
            : `#/breakdown/${encodeURIComponent(prodId)}/${tab}`;
        } else {
          base = subId
            ? `#/breakdown/${tab}/${encodeURIComponent(subId)}`
            : `#/breakdown/${tab}`;
        }
      } else {
        base = `#/breakdown/${encodeURIComponent(activeItemId)}/shots`;
      }
    }
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  if (view === 'bible') {
    let base = '#/bible';
    if (activeItemId) {
      const slashIdx = activeItemId.indexOf('/');
      if (slashIdx > 0) {
        const kind = activeItemId.slice(0, slashIdx);
        const itemId = activeItemId.slice(slashIdx + 1);
        if (
          (kind === 'character' || kind === 'location' || kind === 'look') &&
          itemId
        ) {
          base = `#/bible/${kind}/${encodeURIComponent(itemId)}`;
        }
      }
    }
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  if (view === 'timeline') {
    const base = activeItemId
      ? `#/timeline/${encodeURIComponent(activeItemId)}`
      : '#/timeline';
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  if (view === 'roadmaps') {
    const base =
      activeItemId === 'library'
        ? '#/roadmaps/library'
        : activeItemId
        ? `#/roadmaps/${encodeURIComponent(activeItemId)}`
        : '#/roadmaps';
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  if (view === 'study') {
    const base =
      activeItemId === 'review'
        ? '#/study/review'
        : activeItemId
        ? `#/study/${encodeURIComponent(activeItemId)}`
        : '#/study';
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  if (view === 'recipes') {
    const base = activeItemId
      ? `#/recipes/${encodeURIComponent(activeItemId)}`
      : '#/recipes';
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  if (view === 'failures') {
    const base = activeItemId
      ? `#/failures/${encodeURIComponent(activeItemId)}`
      : '#/failures';
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  if (view === 'journal') {
    const base = activeItemId
      ? `#/journal/${encodeURIComponent(activeItemId)}`
      : '#/journal';
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  if (view === 'screenplay') {
    const base = activeItemId
      ? `#/screenplay/${encodeURIComponent(activeItemId)}`
      : '#/screenplay';
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  if (view === 'overview') {
    const base = activeItemId === 'review' ? '#/overview/review' : '#/overview';
    if (activeCardId) {
      return `${base}?card=${encodeURIComponent(activeCardId)}`;
    }
    return base;
  }

  const base =
    view === 'list'
      ? '#/list'
      : view === 'automations'
      ? '#/automations'
      : view === 'today'
      ? '#/today'
      : view === 'week'
      ? '#/week'
      : view === 'ideas'
      ? '#/ideas'
      : view === 'habits'
      ? '#/habits'
      : '#/board';

  const cardParam = activeCardId ?? activeItemId;
  if (cardParam) {
    return `${base}?card=${encodeURIComponent(cardParam)}`;
  }
  return base;
}
