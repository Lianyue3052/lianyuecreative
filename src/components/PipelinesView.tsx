import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Link2,
  MoreHorizontal,
  Plus,
  X,
} from 'lucide-react';
import type { Column, Task } from '../types/kanban.ts';
import type {
  PipelineTemplateItemData,
  PipelineTemplateStage,
  ProductionItemData,
  ProductionStage,
  ProductionStageLink,
  ProductionStageStatus,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  computeProductionStats,
  createBlankPipelineTemplateItem,
  createProductionFromTemplate,
  createTemplateFromProduction,
  getProductionProgress,
  getStageStepProgress,
  getUnapprovedPriorGates,
  isPipelineTemplateItem,
  isProductionItem,
  normalizeProductionData,
  normalizeTemplateData,
  PRODUCTION_KIND_SUGGESTIONS,
  sanitizeStageUrl,
} from '../utils/pipelineHelpers.ts';
import {
  formatShortDate,
  getTodayIso,
  isTaskArchived,
  normalizeTagName,
} from '../utils/taskHelpers.ts';
import {
  getIncomingBacklinks,
  getOutgoingLinks,
  isItemArchived,
} from '../utils/workspaceData.ts';

interface PipelinesViewProps {
  allItems: WorkspaceItem[];
  columns: Column[];
  tasks: Task[];
  allWorkspaceTags: string[];
  selectedProductionId: string | null;
  newProductionSignal?: number;
  onSelectProductionId: (id: string | null) => void;
  onUpsertItem: (item: WorkspaceItem, options?: { skipUndo?: boolean }) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onCreateBoardCard: (
    production: WorkspaceItem<ProductionItemData>,
    stageId: string,
    stepId: string,
    stepTitle: string
  ) => void;
  onSelectTask: (task: Task) => void;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
  onOpenShots?: (productionId: string) => void;
  onNotify?: (title: string, summary: string) => void;
}

const STAGE_STATUS_OPTIONS: { value: ProductionStageStatus; label: string }[] = [
  { value: 'not_started', label: 'Not started' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'done', label: 'Done' },
];

export function PipelinesView({
  allItems,
  columns,
  tasks,
  allWorkspaceTags,
  selectedProductionId,
  newProductionSignal = 0,
  onSelectProductionId,
  onUpsertItem,
  onArchiveItem,
  onDeleteForeverItem,
  onCreateBoardCard,
  onSelectTask,
  onOpenLinkedItem,
  onOpenShots,
  onNotify,
}: PipelinesViewProps) {
  const [statusFilter, setStatusFilter] = useState<'active' | 'done' | 'all'>(
    'active'
  );
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [showTemplates, setShowTemplates] = useState(false);

  // New production form
  const [newProdOpen, setNewProdOpen] = useState(false);
  const [newProdTitle, setNewProdTitle] = useState('');
  const [newProdTemplateId, setNewProdTemplateId] = useState<string>('');
  const [newProdKind, setNewProdKind] = useState('');
  const [kindTouched, setKindTouched] = useState(false);
  const newProdInputRef = useRef<HTMLInputElement | null>(null);
  const lastSignalRef = useRef(newProductionSignal);

  // Template management state
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(
    null
  );
  const [confirmDeleteTplId, setConfirmDeleteTplId] = useState<string | null>(
    null
  );
  const [newTplTitle, setNewTplTitle] = useState('');
  const [newTplStageTitle, setNewTplStageTitle] = useState('');
  const [newTplStageGate, setNewTplStageGate] = useState(false);
  const [newTplStepDrafts, setNewTplStepDrafts] = useState<
    Record<string, string>
  >({});

  // Production detail state
  const [expandedStageId, setExpandedStageId] = useState<string | null>(null);
  const [newStepDrafts, setNewStepDrafts] = useState<Record<string, string>>(
    {}
  );
  const [gateNoteDrafts, setGateNoteDrafts] = useState<Record<string, string>>(
    {}
  );
  const [softGateNoticeStageIds, setSoftGateNoticeStageIds] = useState<
    Record<string, boolean>
  >({});
  const [stageLinkQueries, setStageLinkQueries] = useState<
    Record<string, string>
  >({});
  const [stageUrlDrafts, setStageUrlDrafts] = useState<
    Record<string, { title: string; url: string }>
  >({});
  const [addStageOpen, setAddStageOpen] = useState(false);
  const [addStageTitle, setAddStageTitle] = useState('');
  const [addStageGate, setAddStageGate] = useState(false);

  // Shared Tags & Links on Production page
  const [tagInput, setTagInput] = useState('');
  const [linkQuery, setLinkQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDeleteProd, setConfirmDeleteProd] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const activeTemplates = useMemo(
    () =>
      allItems
        .filter(
          (i): i is WorkspaceItem<PipelineTemplateItemData> =>
            isPipelineTemplateItem(i) && !isItemArchived(i)
        )
        .sort((a, b) => a.title.localeCompare(b.title)),
    [allItems]
  );

  const activeProductions = useMemo(
    () =>
      allItems
        .filter(
          (i): i is WorkspaceItem<ProductionItemData> =>
            isProductionItem(i) && !isItemArchived(i)
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [allItems]
  );

  const activeLooks = useMemo(
    () =>
      allItems
        .filter((i) => !isItemArchived(i) && i.type === 'look')
        .sort((a, b) => a.title.localeCompare(b.title)),
    [allItems]
  );

  const distinctKinds = useMemo(() => {
    const set = new Set<string>();
    for (const p of activeProductions) {
      const k = normalizeProductionData(p.data).kind.trim();
      if (k) set.add(k);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeProductions]);

  const filteredProductions = useMemo(() => {
    return activeProductions.filter((prod) => {
      const data = normalizeProductionData(prod.data);
      const prog = getProductionProgress(data.stages);
      if (statusFilter === 'active' && prog.isComplete) return false;
      if (statusFilter === 'done' && !prog.isComplete) return false;
      if (
        kindFilter !== 'all' &&
        data.kind.trim().toLowerCase() !== kindFilter.toLowerCase()
      ) {
        return false;
      }
      return true;
    });
  }, [activeProductions, kindFilter, statusFilter]);

  const selectedProduction = useMemo(() => {
    if (!selectedProductionId) return null;
    return (
      activeProductions.find((p) => p.id === selectedProductionId) ?? null
    );
  }, [activeProductions, selectedProductionId]);

  const selectedTemplate = useMemo(() => {
    if (!selectedTemplateId) return activeTemplates[0] ?? null;
    return (
      activeTemplates.find((t) => t.id === selectedTemplateId) ??
      activeTemplates[0] ??
      null
    );
  }, [activeTemplates, selectedTemplateId]);

  const openNewProductionForm = useCallback(() => {
    setShowTemplates(false);
    setNewProdOpen(true);
    setNewProdTitle('');
    const firstTpl = activeTemplates[0];
    setNewProdTemplateId(firstTpl?.id ?? '');
    setNewProdKind(
      firstTpl ? normalizeTemplateData(firstTpl.data).kind || '' : ''
    );
    setKindTouched(false);
    onSelectProductionId(null);
    window.setTimeout(() => newProdInputRef.current?.focus(), 30);
  }, [activeTemplates, onSelectProductionId]);

  useEffect(() => {
    if (newProductionSignal !== lastSignalRef.current) {
      lastSignalRef.current = newProductionSignal;
      openNewProductionForm();
    }
  }, [newProductionSignal, openNewProductionForm]);

  useEffect(() => {
    if (!newProdTemplateId && activeTemplates.length > 0 && newProdOpen) {
      const first = activeTemplates[0];
      setNewProdTemplateId(first.id);
      if (!kindTouched) {
        setNewProdKind(normalizeTemplateData(first.data).kind || '');
      }
    }
  }, [activeTemplates, kindTouched, newProdOpen, newProdTemplateId]);

  useEffect(() => {
    if (!selectedProduction) {
      setExpandedStageId(null);
      setMenuOpen(false);
      setConfirmDeleteProd(false);
      return;
    }
    const data = normalizeProductionData(selectedProduction.data);
    const prog = getProductionProgress(data.stages);
    setExpandedStageId((prev) => {
      if (prev && data.stages.some((s) => s.id === prev)) return prev;
      return prog.currentStage?.id ?? data.stages[0]?.id ?? null;
    });
    setSoftGateNoticeStageIds({});
    setTagInput('');
    setLinkQuery('');
    setMenuOpen(false);
    setConfirmDeleteProd(false);
  }, [selectedProduction?.id]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setConfirmDeleteProd(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  const handleCreateProduction = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProdTitle.trim();
    if (!trimmed) return;
    const tpl =
      activeTemplates.find((t) => t.id === newProdTemplateId) ?? null;
    const created = createProductionFromTemplate({
      title: trimmed,
      template: tpl,
      kind: newProdKind.trim() || undefined,
    });
    onUpsertItem(created);
    setNewProdOpen(false);
    setNewProdTitle('');
    onSelectProductionId(created.id);
    onNotify?.('Production created', `Started "${created.title}".`);
  };

  // --- Production mutation helpers ---
  const updateProduction = (
    patch: Partial<WorkspaceItem<ProductionItemData>>,
    dataPatch?: Partial<ProductionItemData>,
    skipUndo = true
  ) => {
    if (!selectedProduction) return;
    const baseData = normalizeProductionData(selectedProduction.data);
    const nextData: ProductionItemData = {
      ...baseData,
      ...(dataPatch ?? {}),
    };
    const nextItem: WorkspaceItem<ProductionItemData> = {
      ...selectedProduction,
      ...patch,
      data: nextData,
      updatedAt: Date.now(),
    };
    onUpsertItem(nextItem, { skipUndo });
  };

  const updateStage = (
    stageId: string,
    updater: (stage: ProductionStage, idx: number) => ProductionStage,
    skipUndo = true
  ) => {
    if (!selectedProduction) return;
    const data = normalizeProductionData(selectedProduction.data);
    const nextStages = data.stages.map((st, idx) =>
      st.id === stageId ? updater(st, idx) : st
    );
    updateProduction({}, { stages: nextStages }, skipUndo);
  };

  const handleChangeStageStatus = (
    stage: ProductionStage,
    stageIdx: number,
    nextStatus: ProductionStageStatus
  ) => {
    if (!selectedProduction) return;
    const data = normalizeProductionData(selectedProduction.data);
    if (nextStatus !== 'not_started') {
      const priorUnapproved = getUnapprovedPriorGates(data.stages, stageIdx);
      if (priorUnapproved.length > 0) {
        setSoftGateNoticeStageIds((prev) => ({ ...prev, [stage.id]: true }));
      } else {
        setSoftGateNoticeStageIds((prev) => ({ ...prev, [stage.id]: false }));
      }
    }
    updateStage(
      stage.id,
      (st) => ({ ...st, status: nextStatus }),
      false
    );
  };

  const handleToggleStep = (
    stage: ProductionStage,
    stageIdx: number,
    stepId: string
  ) => {
    if (!selectedProduction) return;
    const data = normalizeProductionData(selectedProduction.data);
    const targetStep = stage.steps.find((s) => s.id === stepId);
    const becomingCompleted = targetStep ? !targetStep.completed : false;

    if (becomingCompleted) {
      const priorUnapproved = getUnapprovedPriorGates(data.stages, stageIdx);
      if (priorUnapproved.length > 0) {
        setSoftGateNoticeStageIds((prev) => ({ ...prev, [stage.id]: true }));
      }
    }

    updateStage(
      stage.id,
      (st) => {
        const nextSteps = st.steps.map((s) =>
          s.id === stepId ? { ...s, completed: !s.completed } : s
        );
        const nextStatus =
          becomingCompleted && st.status === 'not_started'
            ? 'in_progress'
            : st.status;
        return {
          ...st,
          status: nextStatus,
          steps: nextSteps,
        };
      },
      false
    );
  };

  const handleAddStepToStage = (stageId: string) => {
    const draft = (newStepDrafts[stageId] ?? '').trim();
    if (!draft) return;
    updateStage(
      stageId,
      (st) => ({
        ...st,
        steps: [
          ...st.steps,
          {
            id: `step-${Date.now().toString(36)}-${Math.random()
              .toString(36)
              .slice(2, 5)}`,
            title: draft,
            completed: false,
          },
        ],
      }),
      false
    );
    setNewStepDrafts((prev) => ({ ...prev, [stageId]: '' }));
  };

  const handleApproveGate = (stage: ProductionStage) => {
    const draftNote = (
      gateNoteDrafts[stage.id] ?? stage.approvedNote ?? ''
    ).trim();
    updateStage(
      stage.id,
      (st) => ({
        ...st,
        approvedDate: getTodayIso(),
        approvedNote: draftNote,
      }),
      false
    );
    onNotify?.('Gate approved', `Approved "${stage.title}".`);
  };

  const handleClearGateApproval = (stageId: string) => {
    updateStage(
      stageId,
      (st) => ({
        ...st,
        approvedDate: '',
        approvedNote: '',
      }),
      false
    );
  };

  const handleSaveAsTemplate = (prod: WorkspaceItem<ProductionItemData>) => {
    const tpl = createTemplateFromProduction(prod);
    onUpsertItem(tpl);
    onNotify?.(
      'Template saved',
      `Created template "${tpl.title}" from current stages.`
    );
  };

  // --- Shared Tags & Links on Production Detail ---
  const tagSuggestions = useMemo(() => {
    if (!selectedProduction) return [];
    const q = normalizeTagName(tagInput);
    if (!q) return [];
    return allWorkspaceTags
      .filter((t) => !selectedProduction.tags.includes(t) && t.includes(q))
      .slice(0, 6);
  }, [allWorkspaceTags, selectedProduction, tagInput]);

  const handleAddTag = (raw: string) => {
    if (!selectedProduction) return;
    const norm = normalizeTagName(raw);
    if (!norm || selectedProduction.tags.includes(norm)) {
      setTagInput('');
      return;
    }
    if (selectedProduction.tags.length >= 8) {
      setTagInput('');
      return;
    }
    updateProduction(
      { tags: [...selectedProduction.tags, norm] },
      undefined,
      false
    );
    setTagInput('');
  };

  const handleRemoveTag = (tag: string) => {
    if (!selectedProduction) return;
    updateProduction(
      { tags: selectedProduction.tags.filter((t) => t !== tag) },
      undefined,
      false
    );
  };

  const outgoingLinks = useMemo(
    () =>
      selectedProduction
        ? getOutgoingLinks(selectedProduction, allItems)
        : [],
    [allItems, selectedProduction]
  );

  const incomingBacklinks = useMemo(
    () =>
      selectedProduction
        ? getIncomingBacklinks(selectedProduction.id, allItems)
        : [],
    [allItems, selectedProduction]
  );

  const linkPickerMatches = useMemo(() => {
    if (!selectedProduction) return [];
    const q = linkQuery.trim().toLowerCase();
    if (!q) return [];
    const existing = new Set(selectedProduction.links);
    return allItems
      .filter(
        (i) =>
          i.archivedAt === null &&
          i.id !== selectedProduction.id &&
          !existing.has(i.id) &&
          i.type !== 'template' &&
          (i.title.toLowerCase().includes(q) ||
            i.type.toLowerCase().includes(q))
      )
      .slice(0, 10);
  }, [allItems, linkQuery, selectedProduction]);

  const activeTaskMap = useMemo(() => {
    const map = new Map<string, Task>();
    for (const t of tasks) {
      if (!isTaskArchived(t)) map.set(t.id, t);
    }
    return map;
  }, [tasks]);

  const colMap = useMemo(
    () => new Map(columns.map((c) => [c.id, c])),
    [columns]
  );

  const activeItemMap = useMemo(() => {
    const map = new Map<string, WorkspaceItem>();
    for (const item of allItems) {
      if (item.archivedAt === null) map.set(item.id, item);
    }
    return map;
  }, [allItems]);

  // Linked cards grouped by stage for the active production
  const linkedCardsByStage = useMemo(() => {
    if (!selectedProduction) return [];
    const data = normalizeProductionData(selectedProduction.data);
    const seenCardIds = new Set<string>();
    const groups: {
      stageId: string;
      stageTitle: string;
      cards: { task: Task; stepTitle: string }[];
    }[] = [];

    for (const st of data.stages) {
      const stageCards: { task: Task; stepTitle: string }[] = [];
      for (const step of st.steps) {
        if (step.cardId && activeTaskMap.has(step.cardId)) {
          const t = activeTaskMap.get(step.cardId)!;
          stageCards.push({ task: t, stepTitle: step.title });
          seenCardIds.add(t.id);
        }
      }
      if (stageCards.length > 0) {
        groups.push({
          stageId: st.id,
          stageTitle: st.title,
          cards: stageCards,
        });
      }
    }

    // Any other cards directly linked to the production outside stage steps
    const extraCards = tasks.filter(
      (t) =>
        !isTaskArchived(t) &&
        !seenCardIds.has(t.id) &&
        (selectedProduction.links.includes(t.id) ||
          (t.links ?? []).includes(selectedProduction.id))
    );
    if (extraCards.length > 0) {
      groups.push({
        stageId: '__general__',
        stageTitle: 'General',
        cards: extraCards.map((task) => ({ task, stepTitle: '' })),
      });
    }

    return groups;
  }, [activeTaskMap, selectedProduction, tasks]);

  // --- Production Detail View (#/pipelines/ID) ---
  if (selectedProduction) {
    const data = normalizeProductionData(selectedProduction.data);
    const progress = getProductionProgress(data.stages);
    const stats = computeProductionStats(selectedProduction, allItems);
    const hasStatsStrip = Boolean(stats.credits || stats.shots || stats.runtime);

    return (
      <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 min-w-0">
        {/* Top Navigation Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={() => onSelectProductionId(null)}
            className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
            <span>Back to pipelines</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenShots && (
              <a
                href={`#/shots/${encodeURIComponent(selectedProduction.id)}`}
                onClick={(e) => {
                  e.preventDefault();
                  onOpenShots(selectedProduction.id);
                }}
                className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer"
              >
                Shots
              </a>
            )}
            <button
              type="button"
              onClick={() => handleSaveAsTemplate(selectedProduction)}
              className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer"
            >
              Save as template
            </button>

            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen((p) => !p);
                  setConfirmDeleteProd(false);
                }}
                aria-label="Production options"
                className="p-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
              </button>

              {menuOpen && (
                <div className="absolute right-0 top-10 z-30 w-52 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onArchiveItem(selectedProduction.id);
                      onSelectProductionId(null);
                    }}
                    className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    Archive production
                  </button>
                  {!confirmDeleteProd ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteProd(true)}
                      className="w-full text-left px-3.5 py-2 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Delete permanently
                    </button>
                  ) : (
                    <div className="px-3.5 py-2 space-y-2 border-t border-[var(--border-hairline)]">
                      <p className="text-[12px] text-[var(--text-secondary)]">
                        Delete forever?
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            onDeleteForeverItem(selectedProduction.id);
                            onSelectProductionId(null);
                          }}
                          className="px-2.5 py-1 rounded-[4px] bg-[var(--text-primary)] text-[var(--bg-card)] text-[12px] font-medium cursor-pointer"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteProd(false)}
                          className="text-[12px] text-[var(--text-secondary)] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Title & Metadata */}
        <section className="space-y-4">
          <div className="space-y-1">
            <input
              type="text"
              value={selectedProduction.title}
              onChange={(e) =>
                updateProduction({ title: e.target.value }, undefined, true)
              }
              aria-label="Production title"
              placeholder="Production title"
              className="w-full bg-transparent text-[22px] font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--text-secondary)] tabular-nums">
              <span>{progress.currentStageTitle}</span>
              <span>·</span>
              <span>{progress.stageCountLabel}</span>
            </div>
          </div>

          <div className="h-[2px] w-full bg-[var(--bg-subtle)] overflow-hidden">
            <div
              className="h-full bg-[var(--text-secondary)] transition-[width] duration-150"
              style={{ width: `${Math.round(progress.progressRatio * 100)}%` }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 pt-1">
            <div className="min-w-0">
              <label
                htmlFor="prod-kind-input"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Kind
              </label>
              <input
                id="prod-kind-input"
                type="text"
                list="pipeline-kind-suggestions"
                value={data.kind}
                onChange={(e) =>
                  updateProduction({}, { kind: e.target.value }, true)
                }
                placeholder="Drama episode"
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />
              <datalist id="pipeline-kind-suggestions">
                {PRODUCTION_KIND_SUGGESTIONS.map((k) => (
                  <option key={k} value={k} />
                ))}
              </datalist>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="prod-runtime-input"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Target runtime
              </label>
              <input
                id="prod-runtime-input"
                type="text"
                value={data.targetRuntime}
                onChange={(e) =>
                  updateProduction({}, { targetRuntime: e.target.value }, true)
                }
                placeholder="e.g. 3 min"
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="prod-due-input"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Due date
              </label>
              <input
                id="prod-due-input"
                type="date"
                value={data.dueDate}
                onChange={(e) =>
                  updateProduction({}, { dueDate: e.target.value }, false)
                }
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="prod-credits-used"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Used ({data.creditsUnit || 'credits'})
              </label>
              <input
                id="prod-credits-used"
                type="number"
                min={0}
                value={data.creditsUsed}
                onChange={(e) =>
                  updateProduction(
                    {},
                    {
                      creditsUsed: Math.max(0, Number(e.target.value) || 0),
                    },
                    true
                  )
                }
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="prod-credits-budget"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Budget
              </label>
              <input
                id="prod-credits-budget"
                type="number"
                min={0}
                value={data.creditsBudget ?? ''}
                placeholder="Optional"
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  if (!raw) {
                    updateProduction({}, { creditsBudget: null }, true);
                    return;
                  }
                  const num = Number(raw);
                  updateProduction(
                    {},
                    {
                      creditsBudget:
                        Number.isFinite(num) && num > 0 ? num : null,
                    },
                    true
                  );
                }}
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="prod-credits-unit"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Unit label
              </label>
              <input
                id="prod-credits-unit"
                type="text"
                value={data.creditsUnit}
                onChange={(e) =>
                  updateProduction({}, { creditsUnit: e.target.value }, true)
                }
                placeholder="credits"
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </div>
          </div>

          {/* Look Bible link for Production */}
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <label
              htmlFor="prod-look-select"
              className="text-[11px] text-[var(--text-muted)] shrink-0"
            >
              Look
            </label>
            <select
              id="prod-look-select"
              value={data.lookId ?? ''}
              onChange={(e) => {
                const nextLookId = e.target.value;
                const prevLookId = data.lookId ?? '';
                const baseLinks = selectedProduction.links.filter(
                  (l) => l !== prevLookId
                );
                const nextLinks =
                  nextLookId && !baseLinks.includes(nextLookId)
                    ? [...baseLinks, nextLookId]
                    : baseLinks;
                updateProduction(
                  { links: nextLinks },
                  { lookId: nextLookId },
                  false
                );
              }}
              className="min-w-[180px] max-w-xs rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
            >
              <option value="">No Look assigned</option>
              {activeLooks.map((lk) => (
                <option key={lk.id} value={lk.id}>
                  {lk.title}
                </option>
              ))}
            </select>
            {data.lookId &&
              activeLooks.find((lk) => lk.id === data.lookId) && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenLinkedItem(
                      activeLooks.find((lk) => lk.id === data.lookId)!
                    )
                  }
                  className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                >
                  Open look
                </button>
              )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="min-w-0">
              <label
                htmlFor="prod-final-link-input"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Final published link
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="prod-final-link-input"
                  type="text"
                  value={data.finalPublishedLink ?? ''}
                  onChange={(e) =>
                    updateProduction(
                      {},
                      { finalPublishedLink: e.target.value },
                      true
                    )
                  }
                  placeholder="Optional (https://...)"
                  className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                {sanitizeStageUrl(data.finalPublishedLink ?? '') && (
                  <a
                    href={sanitizeStageUrl(data.finalPublishedLink ?? '')}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open final published link"
                    className="p-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] shrink-0"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </a>
                )}
              </div>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="prod-final-file-input"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Final file location
              </label>
              <input
                id="prod-final-file-input"
                type="text"
                value={data.finalFileLocation ?? ''}
                onChange={(e) =>
                  updateProduction(
                    {},
                    { finalFileLocation: e.target.value },
                    true
                  )
                }
                placeholder="Folder path, drive, or archive name"
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </div>
          </div>
        </section>

        {/* Main Grid: Vertical Numbered Stage List + Side Strip */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_270px] gap-8 items-start">
          {/* Left: Vertical Numbered Stage List */}
          <div className="min-w-0 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[13px] font-medium text-[var(--text-secondary)]">
                Stages ({data.stages.length})
              </h2>
            </div>

            {data.stages.length === 0 ? (
              <p className="py-6 border-y border-[var(--border-hairline)] text-[13px] text-[var(--text-secondary)]">
                No stages yet. Add the first stage below.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                {data.stages.map((stage, idx) => {
                  const isExpanded = expandedStageId === stage.id;
                  const isCurrent = idx === progress.currentStageIndex;
                  const isDone = stage.status === 'done';
                  const stepProg = getStageStepProgress(stage);
                  const priorUnapproved = getUnapprovedPriorGates(
                    data.stages,
                    idx
                  );
                  const showSoftGateWarning =
                    priorUnapproved.length > 0 &&
                    (Boolean(softGateNoticeStageIds[stage.id]) ||
                      stage.status !== 'not_started' ||
                      Boolean(stage.gateBypassNote));

                  const stageLinkQuery = stageLinkQueries[stage.id] ?? '';
                  const stageLinkMatches =
                    stageLinkQuery.trim().length > 0
                      ? allItems
                          .filter(
                            (cand) =>
                              cand.archivedAt === null &&
                              cand.id !== selectedProduction.id &&
                              cand.type !== 'template' &&
                              !stage.links.some(
                                (l) =>
                                  l.kind === 'item' && l.targetId === cand.id
                              ) &&
                              (cand.title
                                .toLowerCase()
                                .includes(stageLinkQuery.toLowerCase()) ||
                                cand.type
                                  .toLowerCase()
                                  .includes(stageLinkQuery.toLowerCase()))
                          )
                          .slice(0, 6)
                      : [];
                  const urlDraft = stageUrlDrafts[stage.id] ?? {
                    title: '',
                    url: '',
                  };

                  return (
                    <div
                      key={stage.id}
                      className="relative"
                      style={
                        isCurrent
                          ? { boxShadow: 'inset 2px 0 0 var(--accent)' }
                          : undefined
                      }
                    >
                      {/* Stage Row Header */}
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedStageId((prev) =>
                            prev === stage.id ? null : stage.id
                          )
                        }
                        aria-expanded={isExpanded}
                        className="w-full py-3.5 px-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-subtle)]/50 transition-colors cursor-pointer"
                      >
                        <div className="flex items-baseline gap-2.5 min-w-0 flex-1">
                          <span
                            className={`text-[12px] tabular-nums w-5 shrink-0 ${
                              isDone
                                ? 'text-[var(--text-muted)]'
                                : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            {idx + 1}.
                          </span>
                          <span
                            className={`text-[14px] truncate ${
                              isDone
                                ? 'text-[var(--text-muted)]'
                                : isCurrent
                                ? 'font-medium text-[var(--text-primary)]'
                                : 'text-[var(--text-primary)]'
                            }`}
                          >
                            {stage.title}
                          </span>
                          {stage.isGate && (
                            <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                              Gate
                            </span>
                          )}
                          {stage.isGate && stage.approvedDate && (
                            <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0 hidden sm:inline">
                              Approved {formatShortDate(stage.approvedDate)}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
                            {stepProg.label}
                          </span>
                          {isExpanded ? (
                            <ChevronDown
                              className="w-3.5 h-3.5 text-[var(--text-muted)]"
                              strokeWidth={1.5}
                            />
                          ) : (
                            <ChevronRight
                              className="w-3.5 h-3.5 text-[var(--text-muted)]"
                              strokeWidth={1.5}
                            />
                          )}
                        </div>
                      </button>

                      {/* Expanded Stage Body */}
                      {isExpanded && (
                        <div className="px-4 pb-5 pt-2 bg-[var(--bg-page)]/40 border-t border-[var(--border-hairline)] space-y-4">
                          {/* Soft gate warning if starting/continuing after unapproved gate */}
                          {showSoftGateWarning && (
                            <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 space-y-2">
                              <p className="text-[12px] text-[var(--text-secondary)]">
                                Gate not approved yet:{' '}
                                {priorUnapproved
                                  .map((g) => g.title)
                                  .join(', ')}
                                . You can continue anytime.
                              </p>
                              <input
                                type="text"
                                value={stage.gateBypassNote ?? ''}
                                onChange={(e) =>
                                  updateStage(
                                    stage.id,
                                    (st) => ({
                                      ...st,
                                      gateBypassNote: e.target.value,
                                    }),
                                    true
                                  )
                                }
                                placeholder="Optional note for continuing before approval"
                                aria-label="Note for continuing before gate approval"
                                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                              />
                            </div>
                          )}

                          {/* Stage Title & Status */}
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <input
                              type="text"
                              value={stage.title}
                              onChange={(e) =>
                                updateStage(
                                  stage.id,
                                  (st) => ({ ...st, title: e.target.value }),
                                  true
                                )
                              }
                              aria-label="Stage title"
                              className="flex-1 min-w-[160px] rounded-[6px] px-2.5 py-1 text-[13px] font-medium bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                            />

                            <div
                              role="group"
                              aria-label="Stage status"
                              className="inline-flex rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5 text-[12px]"
                            >
                              {STAGE_STATUS_OPTIONS.map((opt) => {
                                const active = stage.status === opt.value;
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    onClick={() =>
                                      handleChangeStageStatus(
                                        stage,
                                        idx,
                                        opt.value
                                      )
                                    }
                                    className={`px-2.5 py-1 rounded-[4px] cursor-pointer transition-colors ${
                                      active
                                        ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Gate Toggle & Approval Section */}
                          <div className="space-y-2 pt-1">
                            <label className="inline-flex items-center gap-2 text-[12px] text-[var(--text-secondary)] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={stage.isGate}
                                onChange={(e) =>
                                  updateStage(
                                    stage.id,
                                    (st) => ({
                                      ...st,
                                      isGate: e.target.checked,
                                    }),
                                    false
                                  )
                                }
                                className="accent-[var(--text-primary)] w-3.5 h-3.5 cursor-pointer"
                              />
                              <span>Gate (requires approval)</span>
                            </label>

                            {stage.isGate && (
                              <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 space-y-2">
                                {stage.approvedDate ? (
                                  <div className="space-y-1.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-[12px] font-medium text-[var(--text-primary)] tabular-nums">
                                        Approved{' '}
                                        {formatShortDate(stage.approvedDate)}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleClearGateApproval(stage.id)
                                        }
                                        className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                                      >
                                        Clear approval
                                      </button>
                                    </div>
                                    <input
                                      type="text"
                                      value={stage.approvedNote}
                                      onChange={(e) =>
                                        updateStage(
                                          stage.id,
                                          (st) => ({
                                            ...st,
                                            approvedNote: e.target.value,
                                          }),
                                          true
                                        )
                                      }
                                      placeholder="Short approval note (optional)"
                                      aria-label="Approval note"
                                      className="w-full rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                                    />
                                  </div>
                                ) : (
                                  <div className="flex flex-wrap items-center gap-2">
                                    <input
                                      type="text"
                                      value={
                                        gateNoteDrafts[stage.id] ??
                                        stage.approvedNote ??
                                        ''
                                      }
                                      onChange={(e) =>
                                        setGateNoteDrafts((prev) => ({
                                          ...prev,
                                          [stage.id]: e.target.value,
                                        }))
                                      }
                                      placeholder="Short approval note (optional)"
                                      aria-label="Approval note"
                                      className="flex-1 min-w-[160px] rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleApproveGate(stage)}
                                      className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer shrink-0"
                                    >
                                      Approve
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Checklist Steps */}
                          <div className="space-y-2">
                            <div className="text-[12px] text-[var(--text-secondary)]">
                              Checklist ({stepProg.label})
                            </div>

                            {stage.steps.length > 0 && (
                              <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)]">
                                {stage.steps.map((step) => {
                                  const linkedCard = step.cardId
                                    ? activeTaskMap.get(step.cardId)
                                    : undefined;
                                  return (
                                    <div
                                      key={step.id}
                                      className="px-3 py-2 flex items-center justify-between gap-2 text-[13px]"
                                    >
                                      <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={step.completed}
                                          onChange={() =>
                                            handleToggleStep(
                                              stage,
                                              idx,
                                              step.id
                                            )
                                          }
                                          className="mt-0.5 accent-[var(--text-primary)] w-3.5 h-3.5 cursor-pointer shrink-0"
                                        />
                                        <span
                                          className={`min-w-0 break-words ${
                                            step.completed
                                              ? 'line-through text-[var(--text-muted)]'
                                              : 'text-[var(--text-primary)]'
                                          }`}
                                        >
                                          {step.title}
                                        </span>
                                      </label>

                                      <div className="flex items-center gap-2 shrink-0">
                                        {linkedCard ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onSelectTask(linkedCard)
                                            }
                                            className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                                          >
                                            Card
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onCreateBoardCard(
                                                selectedProduction,
                                                stage.id,
                                                step.id,
                                                step.title
                                              )
                                            }
                                            className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                                          >
                                            Make card
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() =>
                                            updateStage(
                                              stage.id,
                                              (st) => ({
                                                ...st,
                                                steps: st.steps.filter(
                                                  (s) => s.id !== step.id
                                                ),
                                              }),
                                              false
                                            )
                                          }
                                          aria-label={`Remove step ${step.title}`}
                                          className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                        >
                                          <X
                                            className="w-3.5 h-3.5"
                                            strokeWidth={1.5}
                                          />
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={newStepDrafts[stage.id] ?? ''}
                                onChange={(e) =>
                                  setNewStepDrafts((prev) => ({
                                    ...prev,
                                    [stage.id]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleAddStepToStage(stage.id);
                                  }
                                }}
                                placeholder="Add checklist step"
                                aria-label="Add checklist step"
                                className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleAddStepToStage(stage.id)}
                                disabled={!(newStepDrafts[stage.id] ?? '').trim()}
                                className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer shrink-0"
                              >
                                Add
                              </button>
                            </div>
                          </div>

                          {/* Stage Notes */}
                          <div className="space-y-1.5">
                            <label
                              htmlFor={`stage-notes-${stage.id}`}
                              className="block text-[12px] text-[var(--text-secondary)]"
                            >
                              Stage notes
                            </label>
                            <textarea
                              id={`stage-notes-${stage.id}`}
                              rows={3}
                              value={stage.notes}
                              onChange={(e) =>
                                updateStage(
                                  stage.id,
                                  (st) => ({ ...st, notes: e.target.value }),
                                  true
                                )
                              }
                              placeholder="Notes, shot cues, prompt notes, or feedback"
                              className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                            />
                          </div>

                          {/* Stage Links */}
                          <div className="space-y-2 pt-1">
                            <div className="text-[12px] text-[var(--text-secondary)]">
                              Stage links ({stage.links.length})
                            </div>

                            {stage.links.length > 0 && (
                              <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)]">
                                {stage.links.map((lk) => {
                                  const linkedItem =
                                    lk.kind === 'item' && lk.targetId
                                      ? activeItemMap.get(lk.targetId)
                                      : undefined;
                                  return (
                                    <div
                                      key={lk.id}
                                      className="px-3 py-2 flex items-center justify-between gap-2 text-[12px]"
                                    >
                                      {lk.kind === 'url' && lk.url ? (
                                        <a
                                          href={lk.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1.5 text-[var(--text-primary)] hover:underline truncate min-w-0 flex-1"
                                        >
                                          <Link2
                                            className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0"
                                            strokeWidth={1.5}
                                          />
                                          <span className="truncate">
                                            {lk.title}
                                          </span>
                                          <ArrowUpRight
                                            className="w-3 h-3 text-[var(--text-muted)] shrink-0"
                                            strokeWidth={1.5}
                                          />
                                        </a>
                                      ) : linkedItem ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onOpenLinkedItem(linkedItem)
                                          }
                                          className="text-left text-[var(--text-primary)] hover:underline truncate cursor-pointer min-w-0 flex-1"
                                        >
                                          {linkedItem.title}{' '}
                                          <span className="text-[11px] text-[var(--text-muted)] capitalize">
                                            ({linkedItem.type})
                                          </span>
                                        </button>
                                      ) : (
                                        <span className="text-[var(--text-muted)] truncate flex-1">
                                          {lk.title}
                                        </span>
                                      )}

                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateStage(
                                            stage.id,
                                            (st) => ({
                                              ...st,
                                              links: st.links.filter(
                                                (x) => x.id !== lk.id
                                              ),
                                            }),
                                            false
                                          )
                                        }
                                        aria-label={`Remove link ${lk.title}`}
                                        className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                                      >
                                        <X
                                          className="w-3.5 h-3.5"
                                          strokeWidth={1.5}
                                        />
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {/* Link workspace item */}
                            <div className="space-y-1.5">
                              <input
                                type="text"
                                value={stageLinkQuery}
                                onChange={(e) =>
                                  setStageLinkQueries((prev) => ({
                                    ...prev,
                                    [stage.id]: e.target.value,
                                  }))
                                }
                                placeholder="Link workspace item by title (prompt, note, moodboard, card)"
                                aria-label="Link workspace item to stage"
                                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                              />
                              {stageLinkQuery.trim().length > 0 && (
                                <div className="max-h-36 overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] divide-y divide-[var(--border-hairline)]">
                                  {stageLinkMatches.length === 0 ? (
                                    <p className="px-2.5 py-1.5 text-[12px] text-[var(--text-muted)]">
                                      No matching items.
                                    </p>
                                  ) : (
                                    stageLinkMatches.map((cand) => (
                                      <button
                                        key={cand.id}
                                        type="button"
                                        onClick={() => {
                                          const nextLink: ProductionStageLink = {
                                            id: `stlink-${Date.now().toString(
                                              36
                                            )}`,
                                            kind: 'item',
                                            targetId: cand.id,
                                            title: cand.title,
                                          };
                                          updateStage(
                                            stage.id,
                                            (st) => ({
                                              ...st,
                                              links: [...st.links, nextLink],
                                            }),
                                            false
                                          );
                                          setStageLinkQueries((prev) => ({
                                            ...prev,
                                            [stage.id]: '',
                                          }));
                                        }}
                                        className="w-full text-left px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                                      >
                                        <span className="truncate">
                                          {cand.title}
                                        </span>
                                        <span className="text-[11px] text-[var(--text-muted)] capitalize shrink-0">
                                          {cand.type}
                                        </span>
                                      </button>
                                    ))
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Attach external URL */}
                            <div className="flex flex-wrap gap-1.5">
                              <input
                                type="text"
                                value={urlDraft.title}
                                onChange={(e) =>
                                  setStageUrlDrafts((prev) => ({
                                    ...prev,
                                    [stage.id]: {
                                      ...urlDraft,
                                      title: e.target.value,
                                    },
                                  }))
                                }
                                placeholder="Link label"
                                aria-label="Stage external link label"
                                className="w-28 rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              />
                              <input
                                type="url"
                                value={urlDraft.url}
                                onChange={(e) =>
                                  setStageUrlDrafts((prev) => ({
                                    ...prev,
                                    [stage.id]: {
                                      ...urlDraft,
                                      url: e.target.value,
                                    },
                                  }))
                                }
                                placeholder="https://..."
                                aria-label="Stage external link URL"
                                className="flex-1 min-w-[140px] rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              />
                              <button
                                type="button"
                                disabled={!sanitizeStageUrl(urlDraft.url)}
                                onClick={() => {
                                  const cleanUrl = sanitizeStageUrl(
                                    urlDraft.url
                                  );
                                  if (!cleanUrl) return;
                                  const nextLink: ProductionStageLink = {
                                    id: `stlink-${Date.now().toString(36)}`,
                                    kind: 'url',
                                    title: urlDraft.title.trim() || cleanUrl,
                                    url: cleanUrl,
                                  };
                                  updateStage(
                                    stage.id,
                                    (st) => ({
                                      ...st,
                                      links: [...st.links, nextLink],
                                    }),
                                    false
                                  );
                                  setStageUrlDrafts((prev) => ({
                                    ...prev,
                                    [stage.id]: { title: '', url: '' },
                                  }));
                                }}
                                className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer shrink-0"
                              >
                                Add URL
                              </button>
                            </div>
                          </div>

                          {/* Stage Order & Remove */}
                          <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                            <div className="flex items-center gap-3">
                              {idx > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = [...data.stages];
                                    [next[idx - 1], next[idx]] = [
                                      next[idx],
                                      next[idx - 1],
                                    ];
                                    updateProduction({}, { stages: next }, false);
                                  }}
                                  className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  Move up
                                </button>
                              )}
                              {idx < data.stages.length - 1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = [...data.stages];
                                    [next[idx + 1], next[idx]] = [
                                      next[idx],
                                      next[idx + 1],
                                    ];
                                    updateProduction({}, { stages: next }, false);
                                  }}
                                  className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  Move down
                                </button>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                updateProduction(
                                  {},
                                  {
                                    stages: data.stages.filter(
                                      (s) => s.id !== stage.id
                                    ),
                                  },
                                  false
                                );
                                setExpandedStageId(null);
                              }}
                              className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              Remove stage
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Add Stage inline */}
            {addStageOpen ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const title = addStageTitle.trim();
                  if (!title) return;
                  const newStage: ProductionStage = {
                    id: `stage-${Date.now().toString(36)}`,
                    title,
                    status: 'not_started',
                    steps: [],
                    notes: '',
                    links: [],
                    isGate: addStageGate,
                    approvedDate: '',
                    approvedNote: '',
                  };
                  updateProduction(
                    {},
                    { stages: [...data.stages, newStage] },
                    false
                  );
                  setAddStageTitle('');
                  setAddStageGate(false);
                  setAddStageOpen(false);
                  setExpandedStageId(newStage.id);
                }}
                className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 space-y-2.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    autoFocus
                    value={addStageTitle}
                    onChange={(e) => setAddStageTitle(e.target.value)}
                    placeholder="Stage title"
                    className="flex-1 min-w-[160px] rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                  />
                  <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={addStageGate}
                      onChange={(e) => setAddStageGate(e.target.checked)}
                      className="accent-[var(--text-primary)] w-3.5 h-3.5 cursor-pointer"
                    />
                    <span>Gate</span>
                  </label>
                </div>
                <div className="flex justify-end gap-2 text-[12px]">
                  <button
                    type="button"
                    onClick={() => {
                      setAddStageOpen(false);
                      setAddStageTitle('');
                    }}
                    className="px-2.5 py-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!addStageTitle.trim()}
                    className="px-3 py-1 rounded-[6px] bg-[var(--text-primary)] text-[var(--bg-card)] font-medium disabled:opacity-40 cursor-pointer"
                  >
                    Add stage
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setAddStageOpen(true)}
                className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Add stage</span>
              </button>
            )}
          </div>

          {/* Right / Side Strip: Conditional Stats + Tags + Stage Cards + Links */}
          <aside className="min-w-0 space-y-6">
            {hasStatsStrip && (
              <section
                aria-label="Production stats"
                className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 space-y-3"
              >
                <div className="text-[12px] text-[var(--text-muted)]">
                  Stats
                </div>
                <div className="space-y-2.5">
                  {stats.credits && (
                    <div className="space-y-1">
                      <div className="text-[15px] font-medium tabular-nums text-[var(--text-primary)]">
                        {stats.credits.used} of {stats.credits.budget}
                      </div>
                      <div className="text-[12px] text-[var(--text-secondary)]">
                        {stats.credits.unit} used
                      </div>
                    </div>
                  )}
                  {stats.shots && (
                    <div className="space-y-1">
                      <div className="text-[15px] font-medium tabular-nums text-[var(--text-primary)]">
                        {stats.shots.approved} of {stats.shots.total}
                      </div>
                      <div className="text-[12px] text-[var(--text-secondary)]">
                        Shots approved
                      </div>
                    </div>
                  )}
                  {stats.runtime && (
                    <div className="space-y-1">
                      <div className="text-[15px] font-medium tabular-nums text-[var(--text-primary)]">
                        {stats.runtime.current} of {stats.runtime.target}
                      </div>
                      <div className="text-[12px] text-[var(--text-secondary)]">
                        Runtime
                      </div>
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Linked Board Cards Grouped by Stage */}
            {linkedCardsByStage.length > 0 && (
              <section className="space-y-2.5">
                <div className="text-[12px] text-[var(--text-muted)]">
                  Linked cards by stage
                </div>
                <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                  {linkedCardsByStage.map((group) => (
                    <div key={group.stageId} className="py-2.5 space-y-1.5">
                      <div className="text-[12px] font-medium text-[var(--text-secondary)]">
                        {group.stageTitle}
                      </div>
                      <div className="space-y-1">
                        {group.cards.map(({ task }) => {
                          const colTitle =
                            colMap.get(task.columnId)?.title ?? '';
                          return (
                            <button
                              key={task.id}
                              type="button"
                              onClick={() => onSelectTask(task)}
                              className="w-full text-left flex items-center justify-between gap-2 text-[13px] text-[var(--text-primary)] hover:underline cursor-pointer"
                            >
                              <span className="truncate">{task.title}</span>
                              {colTitle && (
                                <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                                  {colTitle}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Shared Tags */}
            <section className="space-y-2">
              <div className="text-[12px] text-[var(--text-muted)]">Tags</div>
              {selectedProduction.tags.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {selectedProduction.tags.map((tg) => (
                    <span
                      key={tg}
                      className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)]"
                    >
                      <span>#{tg}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveTag(tg)}
                        aria-label={`Remove tag ${tg}`}
                        className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <X className="w-3 h-3" strokeWidth={1.5} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="relative">
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      handleAddTag(tagInput);
                    }
                  }}
                  placeholder="Add tag"
                  aria-label="Add tag"
                  className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                {tagSuggestions.length > 0 && (
                  <div className="mt-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] divide-y divide-[var(--border-hairline)]">
                    {tagSuggestions.map((sug) => (
                      <button
                        key={sug}
                        type="button"
                        onClick={() => handleAddTag(sug)}
                        className="w-full text-left px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                      >
                        #{sug}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Shared Item Links & Backlinks */}
            <section className="space-y-2.5">
              <div className="text-[12px] text-[var(--text-muted)]">
                Links ({outgoingLinks.length})
              </div>
              <input
                type="text"
                value={linkQuery}
                onChange={(e) => setLinkQuery(e.target.value)}
                placeholder="Link to item..."
                aria-label="Link production to workspace item"
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
              />
              {linkQuery.trim().length > 0 && (
                <div className="max-h-40 overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] divide-y divide-[var(--border-hairline)]">
                  {linkPickerMatches.length === 0 ? (
                    <p className="px-2.5 py-1.5 text-[12px] text-[var(--text-muted)]">
                      No matching items.
                    </p>
                  ) : (
                    linkPickerMatches.map((cand) => (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => {
                          updateProduction(
                            { links: [...selectedProduction.links, cand.id] },
                            undefined,
                            false
                          );
                          setLinkQuery('');
                        }}
                        className="w-full text-left px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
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

              {outgoingLinks.length > 0 && (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {outgoingLinks.map((linked) => (
                    <div
                      key={linked.id}
                      className="py-1.5 flex items-center justify-between gap-2 text-[12px]"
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
                          updateProduction(
                            {
                              links: selectedProduction.links.filter(
                                (id) => id !== linked.id
                              ),
                            },
                            undefined,
                            false
                          )
                        }
                        aria-label={`Unlink ${linked.title}`}
                        className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {incomingBacklinks.length > 0 && (
                <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1.5">
                  <div className="text-[12px] text-[var(--text-muted)]">
                    Linked from ({incomingBacklinks.length})
                  </div>
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {incomingBacklinks.map((source) => (
                      <div
                        key={source.id}
                        className="py-1.5 flex items-center justify-between gap-2 text-[12px]"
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
                </div>
              )}
            </section>
          </aside>
        </div>
      </div>
    );
  }

  // --- Templates Editor / Library View ---
  if (showTemplates) {
    const tplData = selectedTemplate
      ? normalizeTemplateData(selectedTemplate.data)
      : null;

    const updateTemplate = (
      tpl: WorkspaceItem<PipelineTemplateItemData>,
      patch: Partial<WorkspaceItem<PipelineTemplateItemData>>,
      dataPatch?: Partial<PipelineTemplateItemData>,
      skipUndo = true
    ) => {
      const base = normalizeTemplateData(tpl.data);
      onUpsertItem(
        {
          ...tpl,
          ...patch,
          data: {
            ...base,
            ...(dataPatch ?? {}),
          },
          updatedAt: Date.now(),
        },
        { skipUndo }
      );
    };

    return (
      <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 min-w-0">
        <header className="pb-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowTemplates(false)}
              className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
              <span>Pipelines</span>
            </button>
            <span className="text-[var(--text-muted)]">/</span>
            <h1 className="text-[18px] font-medium text-[var(--text-primary)]">
              Pipeline templates
            </h1>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const title = newTplTitle.trim() || 'Untitled template';
              const created = createBlankPipelineTemplateItem(title);
              onUpsertItem(created);
              setNewTplTitle('');
              setSelectedTemplateId(created.id);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={newTplTitle}
              onChange={(e) => setNewTplTitle(e.target.value)}
              placeholder="New template title"
              aria-label="New pipeline template title"
              className="w-44 rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer shrink-0"
            >
              New template
            </button>
          </form>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-[240px_minmax(0,1fr)] gap-6 items-start">
          {/* Template List */}
          <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
            {activeTemplates.length === 0 ? (
              <p className="py-4 text-[13px] text-[var(--text-secondary)]">
                No templates saved. Create one above or save from a production.
              </p>
            ) : (
              activeTemplates.map((tpl) => {
                const info = normalizeTemplateData(tpl.data);
                const active = selectedTemplate?.id === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setSelectedTemplateId(tpl.id);
                      setConfirmDeleteTplId(null);
                    }}
                    className="relative w-full text-left py-3 px-3 hover:bg-[var(--bg-subtle)]/60 cursor-pointer"
                    style={
                      active
                        ? { boxShadow: 'inset 2px 0 0 var(--accent)' }
                        : undefined
                    }
                  >
                    <div
                      className={`text-[13px] truncate ${
                        active
                          ? 'font-medium text-[var(--text-primary)]'
                          : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {tpl.title}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5">
                      {info.kind ? `${info.kind} · ` : ''}
                      {info.stages.length}{' '}
                      {info.stages.length === 1 ? 'stage' : 'stages'}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Selected Template Editor */}
          {selectedTemplate && tplData ? (
            <div className="min-w-0 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--border-hairline)]">
                <div className="flex-1 min-w-[200px] space-y-2">
                  <input
                    type="text"
                    value={selectedTemplate.title}
                    onChange={(e) =>
                      updateTemplate(
                        selectedTemplate,
                        { title: e.target.value },
                        undefined,
                        true
                      )
                    }
                    aria-label="Template title"
                    className="w-full bg-transparent text-[18px] font-medium text-[var(--text-primary)] focus:outline-none"
                  />
                  <input
                    type="text"
                    list="pipeline-tpl-kind-suggestions"
                    value={tplData.kind}
                    onChange={(e) =>
                      updateTemplate(
                        selectedTemplate,
                        {},
                        { kind: e.target.value },
                        true
                      )
                    }
                    placeholder="Default kind (e.g. Drama episode)"
                    aria-label="Template default kind"
                    className="w-56 rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  />
                  <datalist id="pipeline-tpl-kind-suggestions">
                    {PRODUCTION_KIND_SUGGESTIONS.map((k) => (
                      <option key={k} value={k} />
                    ))}
                  </datalist>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const prod = createProductionFromTemplate({
                        title: `${selectedTemplate.title}`,
                        template: selectedTemplate,
                      });
                      onUpsertItem(prod);
                      setShowTemplates(false);
                      onSelectProductionId(prod.id);
                    }}
                    className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                  >
                    Use template
                  </button>

                  {confirmDeleteTplId === selectedTemplate.id ? (
                    <div className="flex items-center gap-1.5 text-[12px]">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteForeverItem(selectedTemplate.id);
                          setConfirmDeleteTplId(null);
                          setSelectedTemplateId(null);
                        }}
                        className="px-2.5 py-1 rounded-[6px] bg-[var(--text-primary)] text-[var(--bg-card)] font-medium cursor-pointer"
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteTplId(null)}
                        className="text-[var(--text-secondary)] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDeleteTplId(selectedTemplate.id)
                      }
                      className="px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>

              <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                {tplData.stages.map((st, idx) => (
                  <div key={st.id} className="py-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-1 min-w-[180px]">
                        <span className="text-[12px] text-[var(--text-muted)] tabular-nums w-5">
                          {idx + 1}.
                        </span>
                        <input
                          type="text"
                          value={st.title}
                          onChange={(e) => {
                            const nextStages = tplData.stages.map((item) =>
                              item.id === st.id
                                ? { ...item, title: e.target.value }
                                : item
                            );
                            updateTemplate(
                              selectedTemplate,
                              {},
                              { stages: nextStages },
                              true
                            );
                          }}
                          aria-label={`Template stage ${idx + 1} title`}
                          className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1 text-[13px] font-medium bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        />
                      </div>

                      <div className="flex items-center gap-3 text-[12px]">
                        <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={st.isGate}
                            onChange={(e) => {
                              const nextStages = tplData.stages.map((item) =>
                                item.id === st.id
                                  ? { ...item, isGate: e.target.checked }
                                  : item
                              );
                              updateTemplate(
                                selectedTemplate,
                                {},
                                { stages: nextStages },
                                false
                              );
                            }}
                            className="accent-[var(--text-primary)] w-3.5 h-3.5 cursor-pointer"
                          />
                          <span>Gate</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const nextStages = tplData.stages.filter(
                              (item) => item.id !== st.id
                            );
                            updateTemplate(
                              selectedTemplate,
                              {},
                              { stages: nextStages },
                              false
                            );
                          }}
                          className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    </div>

                    <div className="pl-7 space-y-1.5">
                      {st.steps.map((stepTitle, sIdx) => (
                        <div
                          key={sIdx}
                          className="flex items-center justify-between gap-2 text-[12px]"
                        >
                          <input
                            type="text"
                            value={stepTitle}
                            onChange={(e) => {
                              const nextSteps = st.steps.map((v, i) =>
                                i === sIdx ? e.target.value : v
                              );
                              const nextStages = tplData.stages.map((item) =>
                                item.id === st.id
                                  ? { ...item, steps: nextSteps }
                                  : item
                              );
                              updateTemplate(
                                selectedTemplate,
                                {},
                                { stages: nextStages },
                                true
                              );
                            }}
                            aria-label={`Template stage ${idx + 1} step ${sIdx + 1}`}
                            className="flex-1 min-w-0 rounded-[4px] px-2 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const nextSteps = st.steps.filter(
                                (_, i) => i !== sIdx
                              );
                              const nextStages = tplData.stages.map((item) =>
                                item.id === st.id
                                  ? { ...item, steps: nextSteps }
                                  : item
                              );
                              updateTemplate(
                                selectedTemplate,
                                {},
                                { stages: nextStages },
                                false
                              );
                            }}
                            aria-label={`Remove template step ${stepTitle}`}
                            className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                          </button>
                        </div>
                      ))}

                      <div className="flex gap-2 pt-1">
                        <input
                          type="text"
                          value={newTplStepDrafts[st.id] ?? ''}
                          onChange={(e) =>
                            setNewTplStepDrafts((prev) => ({
                              ...prev,
                              [st.id]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const draft = (
                                newTplStepDrafts[st.id] ?? ''
                              ).trim();
                              if (!draft) return;
                              const nextStages = tplData.stages.map((item) =>
                                item.id === st.id
                                  ? { ...item, steps: [...item.steps, draft] }
                                  : item
                              );
                              updateTemplate(
                                selectedTemplate,
                                {},
                                { stages: nextStages },
                                false
                              );
                              setNewTplStepDrafts((prev) => ({
                                ...prev,
                                [st.id]: '',
                              }));
                            }
                          }}
                          placeholder="Add step"
                          className="flex-1 min-w-0 rounded-[4px] px-2 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const draft = (
                              newTplStepDrafts[st.id] ?? ''
                            ).trim();
                            if (!draft) return;
                            const nextStages = tplData.stages.map((item) =>
                              item.id === st.id
                                ? { ...item, steps: [...item.steps, draft] }
                                : item
                            );
                            updateTemplate(
                              selectedTemplate,
                              {},
                              { stages: nextStages },
                              false
                            );
                            setNewTplStepDrafts((prev) => ({
                              ...prev,
                              [st.id]: '',
                            }));
                          }}
                          className="px-2.5 py-1 rounded-[4px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Add stage to template */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const title = newTplStageTitle.trim();
                  if (!title) return;
                  const added: PipelineTemplateStage = {
                    id: `ts-${Date.now().toString(36)}`,
                    title,
                    isGate: newTplStageGate,
                    steps: [],
                  };
                  updateTemplate(
                    selectedTemplate,
                    {},
                    { stages: [...tplData.stages, added] },
                    false
                  );
                  setNewTplStageTitle('');
                  setNewTplStageGate(false);
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="text"
                  value={newTplStageTitle}
                  onChange={(e) => setNewTplStageTitle(e.target.value)}
                  placeholder="Add stage to template"
                  className="flex-1 min-w-[180px] rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                />
                <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newTplStageGate}
                    onChange={(e) => setNewTplStageGate(e.target.checked)}
                    className="accent-[var(--text-primary)] w-3.5 h-3.5 cursor-pointer"
                  />
                  <span>Gate</span>
                </label>
                <button
                  type="submit"
                  disabled={!newTplStageTitle.trim()}
                  className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                >
                  Add stage
                </button>
              </form>
            </div>
          ) : (
            <p className="text-[13px] text-[var(--text-secondary)]">
              Select a template or create a new one.
            </p>
          )}
        </div>
      </div>
    );
  }

  // --- Pipelines List Page (#/pipelines) ---
  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 min-w-0">
      <header className="pb-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[18px] font-medium text-[var(--text-primary)]">
            Pipelines
          </h1>
          <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
            Track creative productions through numbered stages and review gates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTemplates(true)}
            className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer"
          >
            Templates ({activeTemplates.length})
          </button>
          <button
            type="button"
            onClick={openNewProductionForm}
            className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>New production</span>
          </button>
        </div>
      </header>

      {/* New Production Dialog / Inline Panel */}
      {newProdOpen && (
        <form
          onSubmit={handleCreateProduction}
          className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[var(--text-primary)]">
              New production
            </span>
            <button
              type="button"
              onClick={() => setNewProdOpen(false)}
              aria-label="Cancel new production"
              className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-1">
              <label
                htmlFor="new-prod-title"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Title
              </label>
              <input
                ref={newProdInputRef}
                id="new-prod-title"
                type="text"
                value={newProdTitle}
                onChange={(e) => setNewProdTitle(e.target.value)}
                placeholder="Episode 04: The Signal"
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-1">
              <label
                htmlFor="new-prod-template"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Template
              </label>
              <select
                id="new-prod-template"
                value={newProdTemplateId}
                onChange={(e) => {
                  const id = e.target.value;
                  setNewProdTemplateId(id);
                  if (!kindTouched) {
                    const tpl = activeTemplates.find((t) => t.id === id);
                    setNewProdKind(
                      tpl ? normalizeTemplateData(tpl.data).kind || '' : ''
                    );
                  }
                }}
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              >
                {activeTemplates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.title}
                  </option>
                ))}
                <option value="">Blank (no stages)</option>
              </select>
            </div>

            <div className="sm:col-span-1">
              <label
                htmlFor="new-prod-kind"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Kind
              </label>
              <input
                id="new-prod-kind"
                type="text"
                list="new-prod-kind-suggestions"
                value={newProdKind}
                onChange={(e) => {
                  setKindTouched(true);
                  setNewProdKind(e.target.value);
                }}
                placeholder="Drama episode"
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />
              <datalist id="new-prod-kind-suggestions">
                {PRODUCTION_KIND_SUGGESTIONS.map((k) => (
                  <option key={k} value={k} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setNewProdOpen(false)}
              className="px-3 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!newProdTitle.trim()}
              className="px-3.5 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
            >
              Create production
            </button>
          </div>
        </form>
      )}

      {/* Filters Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex items-center gap-4 text-[13px]"
          role="tablist"
          aria-label="Filter productions by status"
        >
          {(
            [
              { id: 'active', label: 'Active' },
              { id: 'done', label: 'Done' },
              { id: 'all', label: 'All' },
            ] as const
          ).map((tab) => {
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(tab.id)}
                className={`relative pb-1 cursor-pointer transition-colors ${
                  active
                    ? 'font-medium text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{tab.label}</span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 right-0 bottom-0 h-[2px]"
                    style={{ backgroundColor: 'var(--accent)' }}
                  />
                )}
              </button>
            );
          })}
        </div>

        <select
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value)}
          aria-label="Filter productions by kind"
          className="rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
        >
          <option value="all">All kinds</option>
          {distinctKinds.map((kind) => (
            <option key={kind} value={kind}>
              {kind}
            </option>
          ))}
        </select>
      </div>

      {/* Productions Hairline List */}
      {filteredProductions.length === 0 ? (
        <div className="py-10 border-y border-[var(--border-hairline)] text-[13px] text-[var(--text-secondary)]">
          {activeProductions.length === 0
            ? 'No productions yet. Start one from a template with New production.'
            : 'No productions match the current filter.'}
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
          {filteredProductions.map((prod) => {
            const data = normalizeProductionData(prod.data);
            const prog = getProductionProgress(data.stages);
            return (
              <button
                key={prod.id}
                type="button"
                onClick={() => onSelectProductionId(prod.id)}
                className="w-full py-3.5 px-2 text-left hover:bg-[var(--bg-subtle)]/50 transition-colors cursor-pointer space-y-2"
              >
                <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1 sm:gap-4">
                  <div className="min-w-0 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                    <span className="text-[14px] font-medium text-[var(--text-primary)] break-words">
                      {prod.title}
                    </span>
                    {data.kind && (
                      <span className="text-[12px] text-[var(--text-muted)]">
                        {data.kind}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-[var(--text-secondary)] shrink-0">
                    <span>{prog.currentStageTitle}</span>
                    <span className="tabular-nums text-[var(--text-muted)]">
                      {prog.stageCountLabel}
                    </span>
                  </div>
                </div>

                {/* 2px neutral line */}
                <div className="h-[2px] w-full bg-[var(--bg-subtle)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--text-secondary)]"
                    style={{
                      width: `${Math.round(prog.progressRatio * 100)}%`,
                    }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
