import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  MoreHorizontal,
  Plus,
  Upload,
  X,
} from 'lucide-react';
import type { Column, Task } from '../types/kanban.ts';
import type { AppearanceSettings } from '../types/theme.ts';
import type {
  ProductionItemData,
  SceneItemData,
  ShotItemData,
  ShotStatus,
  TakeItemData,
  TakeReviewNote,
  TakeStage,
  TakeVerdict,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  assemblePromptFromSections,
  buildPromptSectionsForShot,
  isCharacterItem,
  isLocationItem,
  normalizeCharacterData,
  normalizeLocationData,
  type PromptBuilderMode,
} from '../utils/bibleHelpers.ts';
import { loadImage, saveImage } from '../utils/imageStore.ts';
import { isProductionItem, normalizeProductionData } from '../utils/pipelineHelpers.ts';
import { copyTextToClipboard } from '../utils/promptHelpers.ts';
import {
  findFailureByReason,
  formatRecipeKindLabel,
  isFailureItem,
  isRecipeItem,
  normalizeFailureData,
  normalizeRecipeData,
  resolveRecipeVariablesForShot,
  upsertFailureForRejectedTake,
} from '../utils/recipeFailureHelpers.ts';
import {
  applyTakeVerdictToShot,
  computeProductionCreditsMetrics,
  computeRenumberedShots,
  createBlankSceneItem,
  createBlankShotItem,
  createTakeFromPrevious,
  exportShotListCsv,
  exportShotListMarkdown,
  formatRuntimeSeconds,
  formatShotBoardRuntimeLabel,
  formatShotGrammarLine,
  getFilmGrammarOptions,
  getShotStatusLabel,
  isSceneItem,
  isShotItem,
  isTakeItem,
  normalizeSceneData,
  normalizeShotData,
  normalizeTakeData,
  pad2,
  reorderShotAndRenumber,
  SHOT_STATUS_OPTIONS,
  TAKE_FAILURE_SUGGESTIONS,
} from '../utils/shotsHelpers.ts';
import { isTaskArchived, normalizeTagName } from '../utils/taskHelpers.ts';
import {
  getIncomingBacklinks,
  getOutgoingLinks,
  isItemArchived,
} from '../utils/workspaceData.ts';

interface ShotsViewProps {
  allItems: WorkspaceItem[];
  columns: Column[];
  tasks: Task[];
  allWorkspaceTags: string[];
  appearanceSettings: AppearanceSettings;
  selectedProductionId: string | null;
  selectedShotId: string | null;
  newShotSignal?: number;
  onSelectProductionId: (id: string | null) => void;
  onSelectShotId: (id: string | null) => void;
  onOpenProduction: (productionId: string) => void;
  onOpenPipelinesList: () => void;
  onUpsertItem: (item: WorkspaceItem, options?: { skipUndo?: boolean }) => void;
  onUpsertItems: (items: WorkspaceItem[], options?: { skipUndo?: boolean }) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onCreateFixCard: (
    shot: WorkspaceItem<ShotItemData>,
    take: WorkspaceItem<TakeItemData>,
    note: TakeReviewNote
  ) => void;
  onSelectTask: (task: Task) => void;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
  onSaveAsPrompt?: (options: {
    title: string;
    body: string;
    shotId: string;
  }) => void;
  onSaveTakeAsRecipe?: (
    take: WorkspaceItem<TakeItemData>,
    shot: WorkspaceItem<ShotItemData>
  ) => void;
  onRecordRecipeUse?: (recipeId: string) => void;
  onOpenSettings: () => void;
  onOpenBreakdownTable?: () => void;
  onNotify?: (title: string, summary: string) => void;
}

function ThumbnailImage({
  fileId,
  alt,
  className = '',
}: {
  fileId: string;
  alt: string;
  className?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [shouldLoad, setShouldLoad] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const cleanId = fileId.startsWith('file://')
    ? fileId.slice('file://'.length)
    : fileId;

  useEffect(() => {
    if (!cleanId) {
      setUrl(null);
      setShouldLoad(false);
      return;
    }
    const el = anchorRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setShouldLoad(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldLoad(true);
          observer.disconnect();
        }
      },
      { rootMargin: '160px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [cleanId]);

  useEffect(() => {
    if (!cleanId || !shouldLoad) return;
    let active = true;
    void loadImage(cleanId).then((rec) => {
      if (!active || !rec?.dataUrl) return;
      setUrl(rec.dataUrl);
    });
    return () => {
      active = false;
    };
  }, [cleanId, shouldLoad]);

  if (!cleanId) return null;
  if (!url) {
    return (
      <div
        ref={anchorRef}
        className={`bg-[var(--bg-subtle)] ${className}`}
        aria-hidden="true"
      />
    );
  }
  return (
    <img
      src={url}
      alt={alt}
      loading="lazy"
      className={`object-cover bg-[var(--bg-subtle)] ${className}`}
    />
  );
}

export function ShotsView({
  allItems,
  tasks,
  allWorkspaceTags,
  appearanceSettings,
  selectedProductionId,
  selectedShotId,
  newShotSignal = 0,
  onSelectProductionId,
  onSelectShotId,
  onOpenProduction,
  onOpenPipelinesList,
  onUpsertItem,
  onUpsertItems,
  onArchiveItem,
  onDeleteForeverItem,
  onCreateFixCard,
  onSelectTask,
  onOpenLinkedItem,
  onSaveAsPrompt,
  onSaveTakeAsRecipe,
  onRecordRecipeUse,
  onOpenSettings,
  onOpenBreakdownTable,
  onNotify,
}: ShotsViewProps) {
  const [statusFilter, setStatusFilter] = useState<ShotStatus | 'all'>('all');
  const [sceneFilter, setSceneFilter] = useState<string>('all');
  const [characterFilter, setCharacterFilter] = useState<string>('all');
  const [creditsOpen, setCreditsOpen] = useState(false);

  // Quick add shot bar
  const [quickPurpose, setQuickPurpose] = useState('');
  const [quickSceneId, setQuickSceneId] = useState<string>('');
  const quickAddRef = useRef<HTMLInputElement | null>(null);
  const lastSignalRef = useRef(newShotSignal);

  // New scene inline form
  const [newSceneOpen, setNewSceneOpen] = useState(false);
  const [newSceneTitle, setNewSceneTitle] = useState('');
  const [expandedSceneIds, setExpandedSceneIds] = useState<Record<string, boolean>>({});
  const [sceneLocQueries, setSceneLocQueries] = useState<Record<string, string>>({});

  // Drag & drop desktop state
  const [draggingShotId, setDraggingShotId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    sceneId: string;
    index: number;
  } | null>(null);

  // Phone Move menu state
  const [moveMenuShotId, setMoveMenuShotId] = useState<string | null>(null);

  // Shot Detail Page state
  const [statusWarning, setStatusWarning] = useState<string | null>(null);
  const [charQuery, setCharQuery] = useState('');
  const [shotLocQuery, setShotLocQuery] = useState('');
  const [shotLinkQuery, setShotLinkQuery] = useState('');
  const [shotTagInput, setShotTagInput] = useState('');
  const [shotMenuOpen, setShotMenuOpen] = useState(false);
  const [confirmDeleteShot, setConfirmDeleteShot] = useState(false);
  const shotMenuRef = useRef<HTMLDivElement | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  // Takes UI state
  const [expandedTakeIds, setExpandedTakeIds] = useState<Record<string, boolean>>({});
  const [focusChangedTakeId, setFocusChangedTakeId] = useState<string | null>(null);
  const changedInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [reviewTcDrafts, setReviewTcDrafts] = useState<Record<string, string>>({});
  const [reviewTextDrafts, setReviewTextDrafts] = useState<Record<string, string>>({});
  const [dragOverTakeId, setDragOverTakeId] = useState<string | null>(null);

  // Prompt Builder UI state
  const [promptBuilderOpen, setPromptBuilderOpen] = useState(true);
  const [promptBuilderMode, setPromptBuilderMode] =
    useState<PromptBuilderMode>('still');
  const [promptSectionOverrides, setPromptSectionOverrides] = useState<
    Record<string, string>
  >({});
  const [copiedBuiltPrompt, setCopiedBuiltPrompt] = useState(false);

  // Start from recipe UI state
  const [recipeStarterOpen, setRecipeStarterOpen] = useState(false);
  const [starterRecipeId, setStarterRecipeId] = useState('');
  const [starterVarOverrides, setStarterVarOverrides] = useState<
    Record<string, string>
  >({});

  useEffect(() => {
    setRecipeStarterOpen(false);
    setStarterVarOverrides({});
  }, [selectedShotId]);

  const activeItems = useMemo(
    () => allItems.filter((i) => !isItemArchived(i)),
    [allItems]
  );

  const activeRecipes = useMemo(
    () =>
      activeItems
        .filter(isRecipeItem)
        .map((r) => ({ ...r, data: normalizeRecipeData(r.data, r.body) }))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [activeItems]
  );

  const activeFailures = useMemo(
    () =>
      activeItems
        .filter(isFailureItem)
        .map((f) => ({ ...f, data: normalizeFailureData(f.data, f.title) })),
    [activeItems]
  );

  const failureReasonSuggestions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const f of activeFailures) {
      const label = (f.title || f.data.name).trim();
      if (!label) continue;
      const key = label.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(label);
      }
    }
    for (const raw of TAKE_FAILURE_SUGGESTIONS) {
      const key = raw.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(raw);
      }
    }
    return list;
  }, [activeFailures]);

  const activeItemMap = useMemo(
    () => new Map(activeItems.map((i) => [i.id, i])),
    [activeItems]
  );

  const activeTaskMap = useMemo(() => {
    const map = new Map<string, Task>();
    for (const t of tasks) {
      if (!isTaskArchived(t)) map.set(t.id, t);
    }
    return map;
  }, [tasks]);

  const productions = useMemo(
    () =>
      activeItems
        .filter((i): i is WorkspaceItem<ProductionItemData> =>
          isProductionItem(i)
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [activeItems]
  );

  const selectedShot = useMemo(() => {
    if (!selectedShotId) return null;
    const found = activeItems.find(
      (i): i is WorkspaceItem<ShotItemData> =>
        isShotItem(i) && i.id === selectedShotId
    );
    return found ?? null;
  }, [activeItems, selectedShotId]);

  const activeProduction = useMemo(() => {
    if (selectedShot) {
      const sData = normalizeShotData(selectedShot.data);
      const fromShot = productions.find((p) => p.id === sData.productionId);
      if (fromShot) return fromShot;
    }
    if (selectedProductionId) {
      const found = productions.find((p) => p.id === selectedProductionId);
      if (found) return found;
    }
    return productions[0] ?? null;
  }, [productions, selectedProductionId, selectedShot]);

  const prodScenes = useMemo(() => {
    if (!activeProduction) return [];
    return activeItems
      .filter(
        (i): i is WorkspaceItem<SceneItemData> =>
          isSceneItem(i) &&
          normalizeSceneData(i.data).productionId === activeProduction.id
      )
      .sort(
        (a, b) =>
          normalizeSceneData(a.data).number -
            normalizeSceneData(b.data).number || a.createdAt - b.createdAt
      );
  }, [activeItems, activeProduction]);

  const prodShots = useMemo(() => {
    if (!activeProduction) return [];
    const sceneOrderMap = new Map(prodScenes.map((sc, idx) => [sc.id, idx]));
    return activeItems
      .filter(
        (i): i is WorkspaceItem<ShotItemData> =>
          isShotItem(i) &&
          normalizeShotData(i.data).productionId === activeProduction.id
      )
      .sort((a, b) => {
        const ad = normalizeShotData(a.data);
        const bd = normalizeShotData(b.data);
        const aScene = sceneOrderMap.get(ad.sceneId) ?? Number.MAX_SAFE_INTEGER;
        const bScene = sceneOrderMap.get(bd.sceneId) ?? Number.MAX_SAFE_INTEGER;
        if (aScene !== bScene) return aScene - bScene;
        return ad.order - bd.order || a.createdAt - b.createdAt;
      });
  }, [activeItems, activeProduction, prodScenes]);

  const allTakes = useMemo(
    () => activeItems.filter((i): i is WorkspaceItem<TakeItemData> => isTakeItem(i)),
    [activeItems]
  );

  const prodTakes = useMemo(() => {
    if (!activeProduction) return [];
    const shotIdSet = new Set(prodShots.map((s) => s.id));
    return allTakes.filter((t) => {
      const td = normalizeTakeData(t.data);
      return td.productionId === activeProduction.id || shotIdSet.has(td.shotId);
    });
  }, [activeProduction, allTakes, prodShots]);

  const takeMap = useMemo(
    () => new Map(allTakes.map((t) => [t.id, t])),
    [allTakes]
  );

  const toolSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const tk of allTakes) {
      const tool = normalizeTagName(normalizeTakeData(tk.data).tool)
        ? normalizeTakeData(tk.data).tool.trim()
        : '';
      if (tool) set.add(tool);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allTakes]);

  const filmGrammar = useMemo(
    () => getFilmGrammarOptions(appearanceSettings),
    [appearanceSettings]
  );

  useEffect(() => {
    if (newShotSignal !== lastSignalRef.current) {
      lastSignalRef.current = newShotSignal;
      if (selectedShotId) {
        onSelectShotId(null);
      }
      window.setTimeout(() => quickAddRef.current?.focus(), 40);
    }
  }, [newShotSignal, onSelectShotId, selectedShotId]);

  useEffect(() => {
    if (
      prodScenes.length > 0 &&
      (!quickSceneId || !prodScenes.some((sc) => sc.id === quickSceneId))
    ) {
      setQuickSceneId(prodScenes[0].id);
    }
  }, [prodScenes, quickSceneId]);

  useEffect(() => {
    setStatusWarning(null);
    setShotMenuOpen(false);
    setConfirmDeleteShot(false);
    setCopiedBuiltPrompt(false);
  }, [selectedShotId]);

  useEffect(() => {
    if (!focusChangedTakeId) return;
    const el = changedInputRefs.current[focusChangedTakeId];
    if (el) {
      el.focus();
      setFocusChangedTakeId(null);
    }
  }, [focusChangedTakeId, allTakes.length]);

  useEffect(() => {
    if (!shotMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (
        shotMenuRef.current &&
        !shotMenuRef.current.contains(e.target as Node)
      ) {
        setShotMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [shotMenuOpen]);

  // Helper to resolve thumbnail fileId for a shot on the board
  const getShotBoardThumbnail = useCallback(
    (shot: WorkspaceItem<ShotItemData>): string => {
      const d = normalizeShotData(shot.data);
      if (d.selectedTakeId) {
        const sel = takeMap.get(d.selectedTakeId);
        if (sel) {
          const fid = normalizeTakeData(sel.data).thumbnailFileId;
          if (fid) return fid;
        }
      }
      return '';
    },
    [takeMap]
  );

  const handleQuickAddShot = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProduction) return;
    const purpose = quickPurpose.trim();
    if (!purpose) return;

    let targetSceneId = quickSceneId;
    const createdItems: WorkspaceItem[] = [];
    let workingScenes = [...prodScenes];

    if (!targetSceneId || !workingScenes.some((s) => s.id === targetSceneId)) {
      const firstScene = createBlankSceneItem(
        activeProduction.id,
        'Scene 1',
        1
      );
      createdItems.push(firstScene);
      workingScenes = [firstScene];
      targetSceneId = firstScene.id;
      setQuickSceneId(firstScene.id);
    }

    const existingInScene = prodShots.filter(
      (s) => normalizeShotData(s.data).sceneId === targetSceneId
    );
    const createdShot = createBlankShotItem({
      productionId: activeProduction.id,
      sceneId: targetSceneId,
      purpose,
      order: existingInScene.length,
    });
    const allWorkingShots = [...prodShots, createdShot];
    const renumbered = computeRenumberedShots(workingScenes, allWorkingShots);
    const renumberedMap = new Map(renumbered.map((s) => [s.id, s]));
    const finalShot = renumberedMap.get(createdShot.id) ?? createdShot;
    const otherUpdates = renumbered.filter((s) => s.id !== createdShot.id);

    onUpsertItems([...createdItems, finalShot, ...otherUpdates]);
    setQuickPurpose('');
  };

  const handleAddScene = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProduction) return;
    const nextNum =
      prodScenes.reduce(
        (max, sc) => Math.max(max, normalizeSceneData(sc.data).number),
        0
      ) + 1;
    const title = newSceneTitle.trim() || `Scene ${nextNum}`;
    const created = createBlankSceneItem(activeProduction.id, title, nextNum);
    onUpsertItem(created);
    setNewSceneTitle('');
    setNewSceneOpen(false);
    setQuickSceneId(created.id);
    setExpandedSceneIds((prev) => ({ ...prev, [created.id]: true }));
  };

  const handleUpdateScene = (
    scene: WorkspaceItem<SceneItemData>,
    topPatch: Partial<Pick<WorkspaceItem, 'title' | 'links'>>,
    dataPatch: Partial<SceneItemData>,
    skipUndo = false
  ) => {
    const prevData = normalizeSceneData(scene.data);
    const nextData: SceneItemData = {
      ...prevData,
      ...dataPatch,
    };
    const nextScene: WorkspaceItem<SceneItemData> = {
      ...scene,
      ...topPatch,
      data: nextData,
      updatedAt: Date.now(),
    };
    if (
      typeof dataPatch.number === 'number' &&
      dataPatch.number !== prevData.number
    ) {
      const nextScenes = prodScenes.map((s) =>
        s.id === scene.id ? nextScene : s
      );
      const renumbered = computeRenumberedShots(nextScenes, prodShots);
      onUpsertItems([nextScene, ...renumbered], { skipUndo });
    } else {
      onUpsertItem(nextScene, { skipUndo });
    }
  };

  const handleReorderShot = (
    shotId: string,
    targetSceneId: string,
    targetIndex: number
  ) => {
    const changes = reorderShotAndRenumber({
      scenes: prodScenes,
      shots: prodShots,
      shotId,
      targetSceneId,
      targetIndex,
    });
    if (changes.length > 0) {
      onUpsertItems(changes);
    }
  };

  const handleDeleteScene = (scene: WorkspaceItem<SceneItemData>) => {
    const remainingScenes = prodScenes.filter((s) => s.id !== scene.id);
    const affectedShots = prodShots.map((sh) => {
      const sd = normalizeShotData(sh.data);
      if (sd.sceneId !== scene.id) return sh;
      return {
        ...sh,
        data: {
          ...sd,
          sceneId: remainingScenes[0]?.id ?? '',
        },
      };
    });
    const renumbered = computeRenumberedShots(remainingScenes, affectedShots);
    if (renumbered.length > 0) {
      onUpsertItems(renumbered, { skipUndo: true });
    }
    onArchiveItem(scene.id);
  };

  const triggerDownload = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  // --- Empty state if no Productions exist yet ---
  if (!activeProduction && !selectedShot) {
    return (
      <div className="max-w-3xl w-full mx-auto px-4 sm:px-6 py-10 space-y-4 min-w-0">
        <div className="pb-4 border-b border-[var(--border-hairline)]">
          <h1 className="text-[20px] font-medium text-[var(--text-primary)]">
            Shots
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-1">
            Plan scenes, shots, and generation takes for each production.
          </p>
        </div>
        <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 space-y-3">
          <p className="text-[14px] text-[var(--text-primary)]">
            Create a production in Pipelines first to start its shot board.
          </p>
          <button
            type="button"
            onClick={onOpenPipelinesList}
            className="px-3.5 py-2 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
          >
            Go to Pipelines
          </button>
        </div>
      </div>
    );
  }

  // --- SHOT DETAIL PAGE (#/shots/shot/ID) ---
  if (selectedShot) {
    const sData = normalizeShotData(selectedShot.data);
    const shotTakes = allTakes
      .filter((t) => normalizeTakeData(t.data).shotId === selectedShot.id)
      .sort(
        (a, b) =>
          normalizeTakeData(b.data).takeNumber -
            normalizeTakeData(a.data).takeNumber || b.createdAt - a.createdAt
      );
    const selectedTake = sData.selectedTakeId
      ? shotTakes.find((t) => t.id === sData.selectedTakeId) ??
        takeMap.get(sData.selectedTakeId)
      : undefined;
    const selectedTakePrompt = selectedTake
      ? normalizeTakeData(selectedTake.data).promptUsed
      : '';
    const unitLabel = activeProduction
      ? normalizeProductionData(activeProduction.data).creditsUnit || 'credits'
      : 'credits';

    const updateShot = (
      topPatch: Partial<Pick<WorkspaceItem, 'title' | 'tags' | 'links'>>,
      dataPatch: Partial<ShotItemData>,
      skipUndo = false
    ) => {
      const nextData: ShotItemData = { ...sData, ...dataPatch };
      if (dataPatch.purpose !== undefined) {
        topPatch = {
          ...topPatch,
          title: dataPatch.purpose.trim() || selectedShot.title,
        };
      }
      const nextShot: WorkspaceItem<ShotItemData> = {
        ...selectedShot,
        ...topPatch,
        data: nextData,
        updatedAt: Date.now(),
      };
      onUpsertItem(nextShot, { skipUndo });
    };

    const handleShotStatusChange = (nextStatus: ShotStatus) => {
      if (nextStatus === 'approved' && !sData.purpose.trim()) {
        setStatusWarning(
          'Add a one-sentence purpose before marking this shot Approved.'
        );
        return;
      }
      setStatusWarning(null);
      updateShot({}, { status: nextStatus }, false);
    };

    const handleNewTake = () => {
      const created = createTakeFromPrevious(selectedShot, shotTakes);
      onUpsertItem(created);
      setExpandedTakeIds((prev) => ({ ...prev, [created.id]: true }));
      setFocusChangedTakeId(created.id);
    };

    const handleTakeVerdict = (
      take: WorkspaceItem<TakeItemData>,
      verdict: TakeVerdict
    ) => {
      const res = applyTakeVerdictToShot({
        shot: selectedShot,
        take,
        verdict,
      });
      if (res.validationError) {
        setStatusWarning(res.validationError);
        onNotify?.('Purpose required', res.validationError);
      } else {
        setStatusWarning(null);
      }
      if (verdict === 'reject') {
        const sync = upsertFailureForRejectedTake(allItems, res.nextTake);
        if (sync) {
          const others = sync.itemsToUpsert.filter(
            (i) => i.id !== res.nextTake.id
          );
          onUpsertItems([res.nextShot, sync.updatedTake, ...others]);
          return;
        }
      }
      onUpsertItems([res.nextShot, res.nextTake]);
    };

    const handleCopyPrompt = async () => {
      if (!selectedTakePrompt.trim()) return;
      try {
        await navigator.clipboard.writeText(selectedTakePrompt);
        setCopiedPrompt(true);
        window.setTimeout(() => setCopiedPrompt(false), 1800);
        onNotify?.('Prompt copied', `Copied prompt for ${sData.number}.`);
      } catch {
        onNotify?.('Copy failed', 'Clipboard is unavailable here.');
      }
    };

    const handleTakeThumbnailUpload = async (
      take: WorkspaceItem<TakeItemData>,
      file: File
    ) => {
      if (!file.type.startsWith('image/')) {
        onNotify?.(
          'Images only',
          'Thumbnails accept small still images only (no video or audio files).'
        );
        return;
      }
      try {
        const saved = await saveImage({
          file,
          ownerItemId: take.id,
          name: file.name,
          variant: 'thumbnail',
        });
        const td = normalizeTakeData(take.data);
        onUpsertItem({
          ...take,
          updatedAt: Date.now(),
          data: { ...td, thumbnailFileId: saved.ref },
        });
      } catch (err) {
        onNotify?.(
          'Thumbnail skipped',
          err instanceof Error ? err.message : 'Could not compress thumbnail.'
        );
      }
    };

    const sceneCand = sData.sceneId ? activeItemMap.get(sData.sceneId) : undefined;
    const shotScene = sceneCand && isSceneItem(sceneCand) ? sceneCand : null;

    const builtPrompt = buildPromptSectionsForShot({
      shot: selectedShot,
      scene: shotScene,
      production: activeProduction,
      shotTakes,
      allItems,
      settings: appearanceSettings,
      mode: promptBuilderMode,
    });

    const effectiveBuiltSections = builtPrompt.sections.map((sec) => {
      const overrideKey = `${selectedShot.id}:${promptBuilderMode}:${sec.id}`;
      const hasOverride = Object.prototype.hasOwnProperty.call(
        promptSectionOverrides,
        overrideKey
      );
      return {
        ...sec,
        text: hasOverride ? promptSectionOverrides[overrideKey] : sec.text,
      };
    });

    const assembledBuiltPrompt = assemblePromptFromSections(
      effectiveBuiltSections
    );

    const hasSectionOverrides = builtPrompt.sections.some((sec) =>
      Object.prototype.hasOwnProperty.call(
        promptSectionOverrides,
        `${selectedShot.id}:${promptBuilderMode}:${sec.id}`
      )
    );

    const handleCopyBuiltPrompt = async () => {
      if (!assembledBuiltPrompt.trim()) return;
      await copyTextToClipboard(assembledBuiltPrompt);
      setCopiedBuiltPrompt(true);
      window.setTimeout(() => setCopiedBuiltPrompt(false), 1800);
      onNotify?.(
        'Prompt copied',
        `Copied ${promptBuilderMode} prompt for ${sData.number}.`
      );
    };

    const handleSaveBuiltPromptAsTake = () => {
      if (!assembledBuiltPrompt.trim()) return;
      const baseTake = createTakeFromPrevious(selectedShot, shotTakes);
      const created: WorkspaceItem<TakeItemData> = {
        ...baseTake,
        data: {
          ...normalizeTakeData(baseTake.data),
          stage: promptBuilderMode,
          promptUsed: assembledBuiltPrompt,
          aspectRatio: builtPrompt.effectiveAspectRatio,
        },
      };
      onUpsertItem(created);
      setExpandedTakeIds((prev) => ({ ...prev, [created.id]: true }));
      setFocusChangedTakeId(created.id);
      onNotify?.(
        'Saved take prompt',
        `Created Take ${normalizeTakeData(created.data).takeNumber} (${promptBuilderMode}).`
      );
    };

    const charMatches = charQuery.trim()
      ? activeItems
          .filter(
            (cand) =>
              cand.id !== selectedShot.id &&
              cand.type !== 'take' &&
              cand.type !== 'shot' &&
              cand.type !== 'template' &&
              !sData.characterIds.includes(cand.id) &&
              (cand.title.toLowerCase().includes(charQuery.toLowerCase()) ||
                cand.type.toLowerCase().includes(charQuery.toLowerCase()))
          )
          .sort((a, b) => {
            const aBib = a.type === 'character' ? 0 : 1;
            const bBib = b.type === 'character' ? 0 : 1;
            return aBib - bBib || a.title.localeCompare(b.title);
          })
          .slice(0, 8)
      : [];

    const shotLocMatches = shotLocQuery.trim()
      ? activeItems
          .filter(
            (cand) =>
              cand.id !== selectedShot.id &&
              cand.type !== 'take' &&
              cand.type !== 'shot' &&
              cand.type !== 'template' &&
              cand.id !== sData.locationId &&
              (cand.title.toLowerCase().includes(shotLocQuery.toLowerCase()) ||
                cand.type.toLowerCase().includes(shotLocQuery.toLowerCase()))
          )
          .sort((a, b) => {
            const aBib = a.type === 'location' ? 0 : 1;
            const bBib = b.type === 'location' ? 0 : 1;
            return aBib - bBib || a.title.localeCompare(b.title);
          })
          .slice(0, 8)
      : [];

    const shotLinkMatches = shotLinkQuery.trim()
      ? activeItems
          .filter(
            (cand) =>
              cand.id !== selectedShot.id &&
              cand.type !== 'template' &&
              !selectedShot.links.includes(cand.id) &&
              (cand.title.toLowerCase().includes(shotLinkQuery.toLowerCase()) ||
                cand.type.toLowerCase().includes(shotLinkQuery.toLowerCase()))
          )
          .slice(0, 8)
      : [];

    const outgoingLinks = getOutgoingLinks(selectedShot, allItems);
    const incomingBacklinks = getIncomingBacklinks(selectedShot.id, allItems);
    const tagSuggestions = normalizeTagName(shotTagInput)
      ? allWorkspaceTags
          .filter(
            (t) =>
              !selectedShot.tags.includes(t) &&
              t.includes(normalizeTagName(shotTagInput))
          )
          .slice(0, 6)
      : [];

    const shotSizeOpts =
      sData.shotSize && !filmGrammar.sizes.includes(sData.shotSize)
        ? [sData.shotSize, ...filmGrammar.sizes]
        : filmGrammar.sizes;
    const shotAngleOpts =
      sData.cameraAngle && !filmGrammar.angles.includes(sData.cameraAngle)
        ? [sData.cameraAngle, ...filmGrammar.angles]
        : filmGrammar.angles;
    const shotMovementOpts =
      sData.cameraMovement &&
      !filmGrammar.movements.includes(sData.cameraMovement)
        ? [sData.cameraMovement, ...filmGrammar.movements]
        : filmGrammar.movements;

    return (
      <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 min-w-0">
        {/* Top Nav Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={() => onSelectShotId(null)}
            className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
            <span>Back to shot board</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyPrompt()}
              disabled={!selectedTakePrompt.trim()}
              className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>{copiedPrompt ? 'Copied prompt' : 'Copy prompt'}</span>
            </button>

            <div className="relative" ref={shotMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setShotMenuOpen((p) => !p);
                  setConfirmDeleteShot(false);
                }}
                aria-label="Shot options"
                className="p-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
              </button>
              {shotMenuOpen && (
                <div className="absolute right-0 top-10 z-30 w-48 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]">
                  <button
                    type="button"
                    onClick={() => {
                      setShotMenuOpen(false);
                      const remaining = prodShots.filter(
                        (s) => s.id !== selectedShot.id
                      );
                      const renumbered = computeRenumberedShots(
                        prodScenes,
                        remaining
                      );
                      if (renumbered.length > 0) {
                        onUpsertItems(renumbered, { skipUndo: true });
                      }
                      onArchiveItem(selectedShot.id);
                      onSelectShotId(null);
                    }}
                    className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    Archive shot
                  </button>
                  {!confirmDeleteShot ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteShot(true)}
                      className="w-full text-left px-3.5 py-2 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Delete permanently
                    </button>
                  ) : (
                    <div className="px-3.5 py-2 border-t border-[var(--border-hairline)] space-y-2">
                      <p className="text-[12px] text-[var(--text-secondary)]">
                        Delete forever?
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setShotMenuOpen(false);
                            const remaining = prodShots.filter(
                              (s) => s.id !== selectedShot.id
                            );
                            const renumbered = computeRenumberedShots(
                              prodScenes,
                              remaining
                            );
                            if (renumbered.length > 0) {
                              onUpsertItems(renumbered, { skipUndo: true });
                            }
                            onDeleteForeverItem(selectedShot.id);
                            onSelectShotId(null);
                          }}
                          className="px-2.5 py-1 rounded-[4px] bg-[var(--text-primary)] text-[var(--bg-card)] text-[12px] cursor-pointer"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteShot(false)}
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

        {/* Shot Header & Fields at the top */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <div className="text-[12px] text-[var(--text-muted)] tabular-nums">
                {sData.number}
                {activeProduction ? ` · ${activeProduction.title}` : ''}
              </div>
              <h1 className="text-[20px] font-medium text-[var(--text-primary)] break-words">
                {sData.purpose.trim() || selectedShot.title || 'Untitled shot'}
              </h1>
            </div>
            <div className="text-[13px] text-[var(--text-secondary)]">
              {getShotStatusLabel(sData.status)}
            </div>
          </div>

          {statusWarning && (
            <div
              role="alert"
              className="rounded-[6px] border px-3 py-2 text-[12px] flex items-center justify-between gap-2"
              style={{
                borderColor: 'var(--accent)',
                color: 'var(--accent)',
              }}
            >
              <span>{statusWarning}</span>
              <button
                type="button"
                onClick={() => setStatusWarning(null)}
                aria-label="Dismiss warning"
                className="cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            </div>
          )}

          {/* Purpose (one sentence, required before Approved) */}
          <div>
            <label
              htmlFor="shot-purpose-input"
              className="block text-[11px] text-[var(--text-muted)] mb-1"
            >
              Purpose (one sentence, required before marking Approved)
            </label>
            <input
              id="shot-purpose-input"
              type="text"
              value={sData.purpose}
              onChange={(e) => {
                if (e.target.value.trim()) setStatusWarning(null);
                updateShot({}, { purpose: e.target.value }, true);
              }}
              placeholder="Why does this shot exist in the scene?"
              className="w-full rounded-[6px] px-3 py-2 text-[14px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
            />
          </div>

          {/* Structured Shot Metadata Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="min-w-0">
              <label
                htmlFor="shot-scene-select"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Scene
              </label>
              <select
                id="shot-scene-select"
                value={sData.sceneId}
                onChange={(e) => {
                  const targetSceneId = e.target.value;
                  const targetCount = prodShots.filter(
                    (s) =>
                      normalizeShotData(s.data).sceneId === targetSceneId &&
                      s.id !== selectedShot.id
                  ).length;
                  const changes = reorderShotAndRenumber({
                    scenes: prodScenes,
                    shots: prodShots,
                    shotId: selectedShot.id,
                    targetSceneId,
                    targetIndex: targetCount,
                  });
                  if (changes.length > 0) onUpsertItems(changes);
                }}
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              >
                {prodScenes.map((sc) => {
                  const sd = normalizeSceneData(sc.data);
                  return (
                    <option key={sc.id} value={sc.id}>
                      S{pad2(sd.number)} · {sc.title}
                    </option>
                  );
                })}
                {!sData.sceneId && <option value="">Unassigned</option>}
              </select>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="shot-status-select"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Status
              </label>
              <select
                id="shot-status-select"
                value={sData.status}
                onChange={(e) =>
                  handleShotStatusChange(e.target.value as ShotStatus)
                }
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              >
                {SHOT_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="shot-duration-input"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Duration (seconds)
              </label>
              <input
                id="shot-duration-input"
                type="number"
                min={0}
                step="0.5"
                value={sData.durationSec}
                onChange={(e) =>
                  updateShot(
                    {},
                    {
                      durationSec: Math.max(0, Number(e.target.value) || 0),
                    },
                    true
                  )
                }
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="shot-lens-input"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Lens feel
              </label>
              <input
                id="shot-lens-input"
                type="text"
                value={sData.lensFeel}
                onChange={(e) =>
                  updateShot({}, { lensFeel: e.target.value }, true)
                }
                placeholder="35mm, shallow depth"
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              />
            </div>
          </div>

          {/* Film Grammar Dropdowns */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="min-w-0">
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="shot-size-select"
                  className="text-[11px] text-[var(--text-muted)]"
                >
                  Shot size
                </label>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Edit list
                </button>
              </div>
              <select
                id="shot-size-select"
                value={sData.shotSize}
                onChange={(e) =>
                  updateShot({}, { shotSize: e.target.value }, false)
                }
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              >
                <option value="">Select size</option>
                {shotSizeOpts.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="shot-angle-select"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Camera angle
              </label>
              <select
                id="shot-angle-select"
                value={sData.cameraAngle}
                onChange={(e) =>
                  updateShot({}, { cameraAngle: e.target.value }, false)
                }
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              >
                <option value="">Select angle</option>
                {shotAngleOpts.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="shot-movement-select"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Camera movement
              </label>
              <select
                id="shot-movement-select"
                value={sData.cameraMovement}
                onChange={(e) =>
                  updateShot({}, { cameraMovement: e.target.value }, false)
                }
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              >
                <option value="">Select movement</option>
                {shotMovementOpts.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label
                htmlFor="shot-action-input"
                className="block text-[11px] text-[var(--text-muted)] mb-1"
              >
                Action
              </label>
              <textarea
                id="shot-action-input"
                rows={2}
                value={sData.action}
                onChange={(e) =>
                  updateShot({}, { action: e.target.value }, true)
                }
                placeholder="What happens in frame"
                className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </div>

            <div className="min-w-0 space-y-3">
              <div>
                <label
                  htmlFor="shot-dialogue-input"
                  className="block text-[11px] text-[var(--text-muted)] mb-1"
                >
                  Dialogue line
                </label>
                <input
                  id="shot-dialogue-input"
                  type="text"
                  value={sData.dialogueLine}
                  onChange={(e) =>
                    updateShot({}, { dialogueLine: e.target.value }, true)
                  }
                  placeholder="Optional spoken line"
                  className="w-full rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="shot-notes-input"
                  className="block text-[11px] text-[var(--text-muted)] mb-1"
                >
                  Shot notes
                </label>
                <input
                  id="shot-notes-input"
                  type="text"
                  value={sData.notes}
                  onChange={(e) =>
                    updateShot({}, { notes: e.target.value }, true)
                  }
                  placeholder="Continuity or blocking notes"
                  className="w-full rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Main Grid: Prompt Builder + Takes on left, Links & Tags on right */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_270px] gap-8 items-start">
          <div className="min-w-0 space-y-6">
            {/* Build Prompt Panel */}
            <section className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 space-y-3.5 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setPromptBuilderOpen((p) => !p)}
                    className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-primary)] cursor-pointer"
                  >
                    {promptBuilderOpen ? (
                      <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                    )}
                    <span>Build prompt</span>
                  </button>

                  {promptBuilderOpen && (
                    <div
                      role="tablist"
                      aria-label="Prompt builder mode"
                      className="flex items-center gap-2.5 text-[12px]"
                    >
                      {(
                        [
                          { id: 'still', label: 'Still' },
                          { id: 'motion', label: 'Motion' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          role="tab"
                          aria-selected={promptBuilderMode === m.id}
                          onClick={() => setPromptBuilderMode(m.id)}
                          className={`cursor-pointer ${
                            promptBuilderMode === m.id
                              ? 'text-[var(--text-primary)] font-medium underline underline-offset-4'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {promptBuilderOpen && (
                  <div className="flex flex-wrap items-center gap-2.5 text-[11px]">
                    {hasSectionOverrides && (
                      <button
                        type="button"
                        onClick={() =>
                          setPromptSectionOverrides((prev) => {
                            const next = { ...prev };
                            const prefix = `${selectedShot.id}:${promptBuilderMode}:`;
                            for (const key of Object.keys(next)) {
                              if (key.startsWith(prefix)) delete next[key];
                            }
                            return next;
                          })
                        }
                        className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                      >
                        Reset sections
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Edit template
                    </button>
                  </div>
                )}
              </div>

              {promptBuilderOpen && (
                <div className="space-y-3.5">
                  {/* Quiet warnings */}
                  {builtPrompt.warnings.length > 0 && (
                    <div className="space-y-0.5">
                      {builtPrompt.warnings.map((w, idx) => (
                        <p
                          key={idx}
                          className="text-[12px] text-[var(--text-muted)]"
                        >
                          {w}
                        </p>
                      ))}
                    </div>
                  )}

                  {/* Motion mode selected still reminder */}
                  {promptBuilderMode === 'motion' &&
                    builtPrompt.stillThumbnailFileId && (
                      <div className="flex items-center gap-3 p-2.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)]">
                        <ThumbnailImage
                          fileId={builtPrompt.stillThumbnailFileId}
                          alt="Starting still frame"
                          className="w-20 h-12 rounded-[4px] border border-[var(--border-hairline)] shrink-0"
                        />
                        <div className="min-w-0 text-[12px] text-[var(--text-secondary)]">
                          Starting still reference. Static subject appearance is omitted so motion prompt focuses on movement and change.
                        </div>
                      </div>
                    )}

                  {/* Editable Ordered Sections */}
                  <div className="space-y-2.5">
                    {effectiveBuiltSections.map((sec) => {
                      const overrideKey = `${selectedShot.id}:${promptBuilderMode}:${sec.id}`;
                      return (
                        <div key={sec.id} className="min-w-0">
                          <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                            {sec.label}
                          </label>
                          <textarea
                            rows={sec.text.includes('\n') ? 3 : 2}
                            value={sec.text}
                            onChange={(e) => {
                              const val = e.target.value;
                              setPromptSectionOverrides((prev) => ({
                                ...prev,
                                [overrideKey]: val,
                              }));
                            }}
                            placeholder={`Empty — add ${sec.label.toLowerCase()} details`}
                            className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] leading-[1.5] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* Assembled Prompt Preview */}
                  <div className="space-y-1.5 pt-2 border-t border-[var(--border-hairline)]">
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Assembled prompt
                    </div>
                    <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-2.5 text-[12px] leading-[1.6] text-[var(--text-primary)] whitespace-pre-wrap break-words max-h-64 overflow-y-auto kanban-scroll">
                      {assembledBuiltPrompt ||
                        'Fill in shot, character, location, or look details above to assemble a prompt.'}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!assembledBuiltPrompt.trim()}
                      onClick={() => void handleCopyBuiltPrompt()}
                      className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>
                        {copiedBuiltPrompt ? 'Copied prompt' : 'Copy prompt'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={!assembledBuiltPrompt.trim()}
                      onClick={handleSaveBuiltPromptAsTake}
                      className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] bg-[var(--bg-page)] disabled:opacity-40 cursor-pointer"
                    >
                      Save as take prompt
                    </button>

                    {onSaveAsPrompt && (
                      <button
                        type="button"
                        disabled={!assembledBuiltPrompt.trim()}
                        onClick={() =>
                          onSaveAsPrompt({
                            title: `${sData.number} · ${
                              promptBuilderMode === 'motion'
                                ? 'Motion'
                                : 'Still'
                            }`,
                            body: assembledBuiltPrompt,
                            shotId: selectedShot.id,
                          })
                        }
                        className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] bg-[var(--bg-page)] disabled:opacity-40 cursor-pointer"
                      >
                        Save as prompt
                      </button>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Takes Section (newest first) */}
            <section className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[13px] font-medium text-[var(--text-secondary)]">
                  Takes ({shotTakes.length})
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  {activeRecipes.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!starterRecipeId && activeRecipes[0]) {
                          setStarterRecipeId(activeRecipes[0].id);
                        }
                        setStarterVarOverrides({});
                        setRecipeStarterOpen((prev) => !prev);
                      }}
                      className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                    >
                      {recipeStarterOpen ? 'Close recipe' : 'Start from recipe'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleNewTake}
                    className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>New take</span>
                  </button>
                </div>
              </div>

              {recipeStarterOpen &&
                (() => {
                  const chosenRecipe =
                    activeRecipes.find((r) => r.id === starterRecipeId) ??
                    activeRecipes[0] ??
                    null;
                  const resolution = chosenRecipe
                    ? resolveRecipeVariablesForShot({
                        recipe: chosenRecipe,
                        shot: selectedShot,
                        scene: shotScene,
                        production: activeProduction,
                        shotTakes,
                        allItems,
                        settings: appearanceSettings,
                        overrides: starterVarOverrides,
                      })
                    : null;

                  return (
                    <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-[var(--text-primary)]">
                          Start take from recipe
                        </span>
                        <select
                          value={chosenRecipe?.id ?? ''}
                          onChange={(e) => {
                            setStarterRecipeId(e.target.value);
                            setStarterVarOverrides({});
                          }}
                          aria-label="Choose recipe"
                          className="rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] max-w-full"
                        >
                          {activeRecipes.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.title}
                              {r.data.tool ? ` — ${r.data.tool}` : ''} (
                              {formatRecipeKindLabel(r.data.kind)})
                            </option>
                          ))}
                        </select>
                      </div>

                      {chosenRecipe && resolution && (
                        <>
                          {resolution.variables.length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {resolution.variables.map((v) => {
                                const isBibleFilled =
                                  resolution.autoFilledVars.includes(v);
                                return (
                                  <div key={v}>
                                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                                      {v}
                                      {isBibleFilled ? ' (from Bible)' : ''}
                                    </label>
                                    <input
                                      type="text"
                                      value={resolution.prefilledValues[v] ?? ''}
                                      onChange={(e) =>
                                        setStarterVarOverrides((prev) => ({
                                          ...prev,
                                          [v]: e.target.value,
                                        }))
                                      }
                                      placeholder={`Fill ${v}`}
                                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                                    />
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-2 text-[12px] text-[var(--text-primary)] whitespace-pre-wrap break-words">
                            {resolution.assembledPrompt}
                          </div>

                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setRecipeStarterOpen(false)}
                              className="px-2.5 py-1 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const baseTake = createTakeFromPrevious(
                                  selectedShot,
                                  shotTakes
                                );
                                const rd = chosenRecipe.data;
                                const createdTake: WorkspaceItem<TakeItemData> = {
                                  ...baseTake,
                                  links: Array.from(
                                    new Set([...baseTake.links, chosenRecipe.id])
                                  ),
                                  data: {
                                    ...baseTake.data,
                                    stage: rd.kind,
                                    tool: rd.tool || baseTake.data.tool,
                                    promptUsed: resolution.assembledPrompt,
                                    recipeNotes: rd.settingsNotes,
                                  },
                                };
                                const updatedRecipe = chosenRecipe.links.includes(
                                  createdTake.id
                                )
                                  ? chosenRecipe
                                  : {
                                      ...chosenRecipe,
                                      links: [
                                        ...chosenRecipe.links,
                                        createdTake.id,
                                      ],
                                      updatedAt: Date.now(),
                                    };
                                onUpsertItems([createdTake, updatedRecipe]);
                                onRecordRecipeUse?.(chosenRecipe.id);
                                setExpandedTakeIds((prev) => ({
                                  ...prev,
                                  [createdTake.id]: true,
                                }));
                                setFocusChangedTakeId(createdTake.id);
                                setRecipeStarterOpen(false);
                                setStarterVarOverrides({});
                              }}
                              className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
                            >
                              Create take
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })()}

            <datalist id="shot-take-tools">
              {toolSuggestions.map((tool) => (
                <option key={tool} value={tool} />
              ))}
            </datalist>
            <datalist id="shot-take-failures">
              {failureReasonSuggestions.map((reason) => (
                <option key={reason} value={reason} />
              ))}
            </datalist>

            {shotTakes.length === 0 ? (
              <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 text-[13px] text-[var(--text-secondary)]">
                No takes logged yet. Use New take to record prompt, model, credits, and review notes.
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                {shotTakes.map((take) => {
                  const td = normalizeTakeData(take.data);
                  const isExpanded = Boolean(expandedTakeIds[take.id]);
                  const isSelected = sData.selectedTakeId === take.id;
                  const tcDraft = reviewTcDrafts[take.id] ?? '';
                  const textDraft = reviewTextDrafts[take.id] ?? '';

                  const updateTake = (
                    patch: Partial<TakeItemData>,
                    skipUndo = false
                  ) => {
                    onUpsertItem(
                      {
                        ...take,
                        updatedAt: Date.now(),
                        data: { ...td, ...patch },
                      },
                      { skipUndo }
                    );
                  };

                  return (
                    <div
                      key={take.id}
                      className={`py-3 ${
                        isSelected ? 'border-l-2 pl-3' : ''
                      }`}
                      style={
                        isSelected
                          ? { borderLeftColor: 'var(--accent)' }
                          : undefined
                      }
                    >
                      {/* Take Row Summary */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTakeIds((prev) => ({
                              ...prev,
                              [take.id]: !isExpanded,
                            }))
                          }
                          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                        >
                          {td.thumbnailFileId ? (
                            <ThumbnailImage
                              fileId={td.thumbnailFileId}
                              alt={`Take ${td.takeNumber} thumbnail`}
                              className="w-14 h-9 rounded-[4px] border border-[var(--border-hairline)] shrink-0"
                            />
                          ) : (
                            <div className="w-14 h-9 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
                              <span className="font-medium text-[var(--text-primary)] tabular-nums">
                                Take {td.takeNumber}
                              </span>
                              <span className="text-[var(--text-secondary)]">
                                {td.stage === 'motion' ? 'Motion' : 'Still'}
                              </span>
                              {td.tool && (
                                <span className="text-[var(--text-secondary)] truncate">
                                  · {td.tool}
                                </span>
                              )}
                              <span className="text-[var(--text-muted)] tabular-nums">
                                · {td.creditsSpent} {unitLabel}
                              </span>
                              {td.usedInFinalCut && (
                                <span className="text-[var(--text-muted)]">
                                  · Final cut
                                </span>
                              )}
                            </div>
                            {td.whatIChanged && (
                              <div className="text-[12px] text-[var(--text-muted)] truncate mt-0.5">
                                {td.whatIChanged}
                              </div>
                            )}
                          </div>
                        </button>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              handleTakeVerdict(
                                take,
                                td.verdict === 'keep' ? '' : 'keep'
                              )
                            }
                            className={`px-2 py-1 rounded-[4px] border text-[12px] cursor-pointer ${
                              td.verdict === 'keep'
                                ? 'border-[var(--text-primary)] bg-[var(--text-primary)] text-[var(--bg-card)] font-medium'
                                : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            Keep
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleTakeVerdict(
                                take,
                                td.verdict === 'reject' ? '' : 'reject'
                              )
                            }
                            className={`px-2 py-1 rounded-[4px] border text-[12px] cursor-pointer ${
                              td.verdict === 'reject'
                                ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                                : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            Reject
                          </button>
                          {td.verdict === 'keep' && onSaveTakeAsRecipe && (
                            <button
                              type="button"
                              onClick={() =>
                                onSaveTakeAsRecipe(take, selectedShot)
                              }
                              className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                            >
                              Save as recipe
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTakeIds((prev) => ({
                                ...prev,
                                [take.id]: !isExpanded,
                              }))
                            }
                            aria-label={isExpanded ? 'Collapse take' : 'Expand take'}
                            className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4" strokeWidth={1.5} />
                            ) : (
                              <ChevronRight className="w-4 h-4" strokeWidth={1.5} />
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Expanded Take Details */}
                      {isExpanded && (
                        <div
                          onPaste={(e) => {
                            const files = Array.from(e.clipboardData?.files ?? []);
                            const imageFile =
                              files.find((f) => f.type.startsWith('image/')) ??
                              Array.from(e.clipboardData?.items ?? [])
                                .find(
                                  (item) =>
                                    item.kind === 'file' &&
                                    item.type.startsWith('image/')
                                )
                                ?.getAsFile() ??
                              null;
                            if (imageFile) {
                              e.preventDefault();
                              void handleTakeThumbnailUpload(take, imageFile);
                            }
                          }}
                          className="mt-3 pt-3 border-t border-[var(--border-hairline)] space-y-3"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                            <div>
                              <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                                Stage
                              </label>
                              <select
                                value={td.stage}
                                onChange={(e) =>
                                  updateTake(
                                    { stage: e.target.value as TakeStage },
                                    false
                                  )
                                }
                                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              >
                                <option value="still">Still</option>
                                <option value="motion">Motion</option>
                              </select>
                            </div>

                            <div>
                              <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                                Tool or model
                              </label>
                              <input
                                type="text"
                                list="shot-take-tools"
                                value={td.tool}
                                onChange={(e) =>
                                  updateTake({ tool: e.target.value }, true)
                                }
                                placeholder="e.g. Flux, Kling, Runway"
                                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                                Credits spent
                              </label>
                              <input
                                type="number"
                                min={0}
                                step="0.5"
                                value={td.creditsSpent}
                                onChange={(e) =>
                                  updateTake(
                                    {
                                      creditsSpent: Math.max(
                                        0,
                                        Number(e.target.value) || 0
                                      ),
                                    },
                                    true
                                  )
                                }
                                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                                Aspect ratio
                              </label>
                              <input
                                type="text"
                                value={td.aspectRatio}
                                onChange={(e) =>
                                  updateTake(
                                    { aspectRatio: e.target.value },
                                    true
                                  )
                                }
                                placeholder="16:9"
                                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <div className="sm:col-span-2">
                              <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                                What I changed (change one thing at a time)
                              </label>
                              <input
                                ref={(el) => {
                                  changedInputRefs.current[take.id] = el;
                                }}
                                type="text"
                                value={td.whatIChanged}
                                onChange={(e) =>
                                  updateTake(
                                    { whatIChanged: e.target.value },
                                    true
                                  )
                                }
                                placeholder="Change one thing at a time"
                                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                                Duration (seconds)
                              </label>
                              <input
                                type="number"
                                min={0}
                                step="0.5"
                                value={td.durationSec}
                                onChange={(e) =>
                                  updateTake(
                                    {
                                      durationSec: Math.max(
                                        0,
                                        Number(e.target.value) || 0
                                      ),
                                    },
                                    true
                                  )
                                }
                                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                              Prompt used
                            </label>
                            <textarea
                              rows={3}
                              value={td.promptUsed}
                              onChange={(e) =>
                                updateTake({ promptUsed: e.target.value }, true)
                              }
                              placeholder="Prompt text for this take"
                              className="w-full rounded-[6px] px-2.5 py-2 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                              Recipe notes
                            </label>
                            <textarea
                              rows={2}
                              value={td.recipeNotes}
                              onChange={(e) =>
                                updateTake(
                                  { recipeNotes: e.target.value },
                                  true
                                )
                              }
                              placeholder="Reference stills used, seed, or settings"
                              className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                              <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                                Failure reason
                              </label>
                              <input
                                type="text"
                                list="shot-take-failures"
                                value={td.failureReason}
                                onChange={(e) =>
                                  updateTake(
                                    { failureReason: e.target.value },
                                    true
                                  )
                                }
                                onBlur={() => {
                                  if (
                                    td.verdict === 'reject' &&
                                    td.failureReason.trim()
                                  ) {
                                    const sync = upsertFailureForRejectedTake(
                                      allItems,
                                      take
                                    );
                                    if (sync) {
                                      onUpsertItems(sync.itemsToUpsert, {
                                        skipUndo: true,
                                      });
                                    }
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (
                                    e.key === 'Enter' &&
                                    td.verdict === 'reject' &&
                                    td.failureReason.trim()
                                  ) {
                                    e.preventDefault();
                                    const sync = upsertFailureForRejectedTake(
                                      allItems,
                                      take
                                    );
                                    if (sync) {
                                      onUpsertItems(sync.itemsToUpsert, {
                                        skipUndo: true,
                                      });
                                    }
                                  }
                                }}
                                placeholder="face drift, hands, product label, motion..."
                                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              />
                              {(() => {
                                const matchedFailure = td.failureReason.trim()
                                  ? findFailureByReason(
                                      activeFailures,
                                      td.failureReason
                                    )
                                  : null;
                                if (
                                  !matchedFailure ||
                                  matchedFailure.data.fixes.length === 0
                                ) {
                                  return null;
                                }
                                return (
                                  <div className="mt-2 space-y-1 text-[12px] text-[var(--text-secondary)]">
                                    <div className="font-medium text-[var(--text-primary)]">
                                      Fixes you recorded
                                    </div>
                                    <ul className="space-y-1">
                                      {matchedFailure.data.fixes.map((fx) => (
                                        <li
                                          key={fx.id}
                                          className="leading-[1.45]"
                                        >
                                          <span className="text-[var(--text-primary)]">
                                            {fx.text}
                                          </span>
                                          {(fx.tool || fx.date) && (
                                            <span className="text-[var(--text-muted)]">
                                              {' '}
                                              — {[fx.tool, fx.date]
                                                .filter(Boolean)
                                                .join(' · ')}
                                            </span>
                                          )}
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                );
                              })()}
                            </div>

                            <div>
                              <div className="block text-[11px] text-[var(--text-muted)] mb-1">
                                Used in final cut
                              </div>
                              <div
                                role="group"
                                aria-label="Used in final cut"
                                className="inline-flex rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5 text-[12px]"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateTake({ usedInFinalCut: true }, false)
                                  }
                                  className={`px-3 py-1 rounded-[4px] cursor-pointer transition-colors ${
                                    td.usedInFinalCut
                                      ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  Yes
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateTake({ usedInFinalCut: false }, false)
                                  }
                                  className={`px-3 py-1 rounded-[4px] cursor-pointer transition-colors ${
                                    !td.usedInFinalCut
                                      ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  No
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* Thumbnail Upload (optional small still, resized by shared imageStore) */}
                          <div
                            onDragOver={(e) => {
                              e.preventDefault();
                              if (dragOverTakeId !== take.id) {
                                setDragOverTakeId(take.id);
                              }
                            }}
                            onDragLeave={() => {
                              if (dragOverTakeId === take.id) {
                                setDragOverTakeId(null);
                              }
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              setDragOverTakeId(null);
                              const dropped = e.dataTransfer?.files?.[0];
                              if (dropped) {
                                void handleTakeThumbnailUpload(take, dropped);
                              }
                            }}
                            className={`flex flex-wrap items-center gap-3 rounded-[6px] border px-3 py-2 transition-colors ${
                              dragOverTakeId === take.id
                                ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-page)]/40'
                            }`}
                          >
                            {td.thumbnailFileId && (
                              <ThumbnailImage
                                fileId={td.thumbnailFileId}
                                alt={`Take ${td.takeNumber}`}
                                className="w-24 h-16 rounded-[4px] border border-[var(--border-hairline)]"
                              />
                            )}
                            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer">
                              <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
                              <span>
                                {td.thumbnailFileId
                                  ? 'Replace still'
                                  : 'Add still'}
                              </span>
                              <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) void handleTakeThumbnailUpload(take, f);
                                  e.target.value = '';
                                }}
                                className="hidden"
                              />
                            </label>
                            <span className="text-[11px] text-[var(--text-muted)]">
                              Drop or paste a small still (images only)
                            </span>
                            {td.thumbnailFileId && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateTake({ thumbnailFileId: '' }, false)
                                }
                                className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                Remove thumbnail
                              </button>
                            )}
                          </div>

                          {/* Review Notes with Make fix card */}
                          <div className="space-y-2 pt-1">
                            <div className="text-[12px] text-[var(--text-secondary)]">
                              Review notes ({td.reviewNotes.length})
                            </div>

                            {td.reviewNotes.length > 0 && (
                              <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-card)]">
                                {td.reviewNotes.map((rn) => {
                                  const linkedCard = rn.cardId
                                    ? activeTaskMap.get(rn.cardId)
                                    : undefined;
                                  return (
                                    <div
                                      key={rn.id}
                                      className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                                    >
                                      <div className="flex items-center gap-2 min-w-0 flex-1">
                                        {rn.timecode && (
                                          <span className="tabular-nums text-[var(--text-muted)] shrink-0">
                                            {rn.timecode}
                                          </span>
                                        )}
                                        <span className="text-[var(--text-primary)] break-words min-w-0">
                                          {rn.text}
                                        </span>
                                      </div>

                                      <div className="flex items-center gap-2 shrink-0">
                                        {linkedCard ? (
                                          <button
                                            type="button"
                                            onClick={() => onSelectTask(linkedCard)}
                                            className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                                          >
                                            Card
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onCreateFixCard(
                                                selectedShot,
                                                take,
                                                rn
                                              )
                                            }
                                            className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                                          >
                                            Make fix card
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() =>
                                            updateTake(
                                              {
                                                reviewNotes:
                                                  td.reviewNotes.filter(
                                                    (n) => n.id !== rn.id
                                                  ),
                                              },
                                              false
                                            )
                                          }
                                          aria-label="Remove review note"
                                          className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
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

                            <div className="flex flex-wrap gap-1.5">
                              <input
                                type="text"
                                value={tcDraft}
                                onChange={(e) =>
                                  setReviewTcDrafts((prev) => ({
                                    ...prev,
                                    [take.id]: e.target.value,
                                  }))
                                }
                                placeholder="0:12"
                                aria-label="Review note timecode"
                                className="w-20 rounded-[6px] px-2.5 py-1 text-[12px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              />
                              <input
                                type="text"
                                value={textDraft}
                                onChange={(e) =>
                                  setReviewTextDrafts((prev) => ({
                                    ...prev,
                                    [take.id]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    const txt = textDraft.trim();
                                    if (!txt) return;
                                    const nextNote: TakeReviewNote = {
                                      id: `trn-${Date.now().toString(36)}`,
                                      timecode: tcDraft.trim(),
                                      text: txt,
                                    };
                                    updateTake(
                                      {
                                        reviewNotes: [
                                          ...td.reviewNotes,
                                          nextNote,
                                        ],
                                      },
                                      false
                                    );
                                    setReviewTcDrafts((prev) => ({
                                      ...prev,
                                      [take.id]: '',
                                    }));
                                    setReviewTextDrafts((prev) => ({
                                      ...prev,
                                      [take.id]: '',
                                    }));
                                  }
                                }}
                                placeholder="hands morph"
                                aria-label="Review note"
                                className="flex-1 min-w-[140px] rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              />
                              <button
                                type="button"
                                disabled={!textDraft.trim()}
                                onClick={() => {
                                  const txt = textDraft.trim();
                                  if (!txt) return;
                                  const nextNote: TakeReviewNote = {
                                    id: `trn-${Date.now().toString(36)}`,
                                    timecode: tcDraft.trim(),
                                    text: txt,
                                  };
                                  updateTake(
                                    {
                                      reviewNotes: [
                                        ...td.reviewNotes,
                                        nextNote,
                                      ],
                                    },
                                    false
                                  );
                                  setReviewTcDrafts((prev) => ({
                                    ...prev,
                                    [take.id]: '',
                                  }));
                                  setReviewTextDrafts((prev) => ({
                                    ...prev,
                                    [take.id]: '',
                                  }));
                                }}
                                className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer shrink-0"
                              >
                                Add note
                              </button>
                            </div>
                          </div>

                          <div className="pt-1 flex justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                if (isSelected) {
                                  updateShot({}, { selectedTakeId: '' }, true);
                                }
                                onArchiveItem(take.id);
                              }}
                              className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              Delete take
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          </div>

          {/* Right Side Strip: Characters (+ Wardrobe), Location (+ Variant), Look, Shared Links & Tags */}
          <aside className="min-w-0 space-y-6">
            {/* Characters */}
            <section className="space-y-2">
              <div className="text-[12px] text-[var(--text-muted)]">
                Characters ({sData.characterIds.length})
              </div>
              {sData.characterIds.length > 0 && (
                <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                  {sData.characterIds.map((cid) => {
                    const charItem = activeItemMap.get(cid);
                    const charWardrobes =
                      charItem && isCharacterItem(charItem)
                        ? normalizeCharacterData(charItem.data).wardrobeSets
                        : [];
                    const selectedWardrobeId =
                      sData.wardrobeByCharacter?.[cid] ?? '';
                    return (
                      <div key={cid} className="py-2 space-y-1.5 text-[12px]">
                        <div className="flex items-center justify-between gap-2">
                          {charItem ? (
                            <button
                              type="button"
                              onClick={() => onOpenLinkedItem(charItem)}
                              className="text-[var(--text-primary)] hover:underline truncate text-left cursor-pointer"
                            >
                              {charItem.title}
                            </button>
                          ) : (
                            <span className="text-[var(--text-muted)] truncate">
                              Missing item
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const nextWard = sData.wardrobeByCharacter
                                ? { ...sData.wardrobeByCharacter }
                                : undefined;
                              if (nextWard) delete nextWard[cid];
                              updateShot(
                                {
                                  links: selectedShot.links.filter(
                                    (l) => l !== cid
                                  ),
                                },
                                {
                                  characterIds: sData.characterIds.filter(
                                    (id) => id !== cid
                                  ),
                                  ...(nextWard
                                    ? { wardrobeByCharacter: nextWard }
                                    : {}),
                                },
                                false
                              );
                            }}
                            aria-label="Remove character"
                            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                          </button>
                        </div>

                        {charWardrobes.length > 0 && (
                          <select
                            value={selectedWardrobeId}
                            onChange={(e) =>
                              updateShot(
                                {},
                                {
                                  wardrobeByCharacter: {
                                    ...(sData.wardrobeByCharacter ?? {}),
                                    [cid]: e.target.value,
                                  },
                                },
                                false
                              )
                            }
                            aria-label={`Wardrobe for ${charItem?.title ?? 'character'}`}
                            className="w-full rounded-[4px] px-2 py-1 text-[11px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-secondary)]"
                          >
                            <option value="">Default wardrobe</option>
                            {charWardrobes.map((ws) => (
                              <option key={ws.id} value={ws.id}>
                                Wardrobe: {ws.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              <input
                type="text"
                value={charQuery}
                onChange={(e) => setCharQuery(e.target.value)}
                placeholder="Link character from Bible..."
                aria-label="Link character item"
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              />
              {charQuery.trim().length > 0 && (
                <div className="max-h-36 overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] divide-y divide-[var(--border-hairline)]">
                  {charMatches.length === 0 ? (
                    <p className="px-2.5 py-1.5 text-[12px] text-[var(--text-muted)]">
                      No matching items.
                    </p>
                  ) : (
                    charMatches.map((cand) => (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => {
                          const nextLinks = selectedShot.links.includes(cand.id)
                            ? selectedShot.links
                            : [...selectedShot.links, cand.id];
                          updateShot(
                            { links: nextLinks },
                            {
                              characterIds: [...sData.characterIds, cand.id],
                            },
                            false
                          );
                          setCharQuery('');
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
            </section>

            {/* Location (+ Time-of-day variant) */}
            <section className="space-y-2">
              <div className="text-[12px] text-[var(--text-muted)]">
                Location
              </div>
              {sData.locationId && activeItemMap.get(sData.locationId) ? (
                <div className="py-1.5 px-2.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] flex items-center justify-between gap-2 text-[12px]">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenLinkedItem(activeItemMap.get(sData.locationId)!)
                    }
                    className="text-[var(--text-primary)] hover:underline truncate text-left cursor-pointer"
                  >
                    {activeItemMap.get(sData.locationId)!.title}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateShot(
                        {
                          links: selectedShot.links.filter(
                            (l) => l !== sData.locationId
                          ),
                        },
                        { locationId: '', locationVariantId: '' },
                        false
                      )
                    }
                    aria-label="Clear location"
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              ) : builtPrompt.linkedLocation ? (
                <div className="text-[11px] text-[var(--text-secondary)]">
                  From scene:{' '}
                  <button
                    type="button"
                    onClick={() => onOpenLinkedItem(builtPrompt.linkedLocation!)}
                    className="underline underline-offset-2 text-[var(--text-primary)] cursor-pointer"
                  >
                    {builtPrompt.linkedLocation.title}
                  </button>
                </div>
              ) : null}

              {builtPrompt.linkedLocation &&
                isLocationItem(builtPrompt.linkedLocation) &&
                normalizeLocationData(builtPrompt.linkedLocation.data).variants
                  .length > 0 && (
                  <select
                    value={
                      sData.locationVariantId ||
                      builtPrompt.selectedVariant?.id ||
                      ''
                    }
                    onChange={(e) =>
                      updateShot(
                        {},
                        { locationVariantId: e.target.value },
                        false
                      )
                    }
                    aria-label="Location time-of-day variant"
                    className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  >
                    <option value="">Base location (no variant)</option>
                    {normalizeLocationData(
                      builtPrompt.linkedLocation.data
                    ).variants.map((v) => (
                      <option key={v.id} value={v.id}>
                        Time: {v.timeOfDay}
                      </option>
                    ))}
                  </select>
                )}

              <input
                type="text"
                value={shotLocQuery}
                onChange={(e) => setShotLocQuery(e.target.value)}
                placeholder="Link location from Bible..."
                aria-label="Link location item"
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              />
              {shotLocQuery.trim().length > 0 && (
                <div className="max-h-36 overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] divide-y divide-[var(--border-hairline)]">
                  {shotLocMatches.length === 0 ? (
                    <p className="px-2.5 py-1.5 text-[12px] text-[var(--text-muted)]">
                      No matching items.
                    </p>
                  ) : (
                    shotLocMatches.map((cand) => (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => {
                          const nextLinks = selectedShot.links.includes(cand.id)
                            ? selectedShot.links
                            : [...selectedShot.links, cand.id];
                          updateShot(
                            { links: nextLinks },
                            { locationId: cand.id, locationVariantId: '' },
                            false
                          );
                          setShotLocQuery('');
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
            </section>

            {/* Production Look Bible */}
            <section className="space-y-1.5">
              <div className="text-[12px] text-[var(--text-muted)]">
                Production look
              </div>
              {builtPrompt.lookItem ? (
                <button
                  type="button"
                  onClick={() => onOpenLinkedItem(builtPrompt.lookItem!)}
                  className="w-full py-1.5 px-2.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-left text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)] truncate cursor-pointer"
                >
                  {builtPrompt.lookItem.title}
                </button>
              ) : activeProduction ? (
                <button
                  type="button"
                  onClick={() => onOpenProduction(activeProduction.id)}
                  className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                >
                  Assign Look in pipeline
                </button>
              ) : null}
            </section>

            {/* Tags */}
            <section className="space-y-2">
              <div className="text-[12px] text-[var(--text-muted)]">Tags</div>
              {selectedShot.tags.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {selectedShot.tags.map((tg) => (
                    <span
                      key={tg}
                      className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)]"
                    >
                      <span>#{tg}</span>
                      <button
                        type="button"
                        onClick={() =>
                          updateShot(
                            {
                              tags: selectedShot.tags.filter((t) => t !== tg),
                            },
                            {},
                            false
                          )
                        }
                        aria-label={`Remove tag ${tg}`}
                        className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <X className="w-3 h-3" strokeWidth={1.5} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <input
                type="text"
                value={shotTagInput}
                onChange={(e) => setShotTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    const norm = normalizeTagName(shotTagInput);
                    if (
                      norm &&
                      !selectedShot.tags.includes(norm) &&
                      selectedShot.tags.length < 8
                    ) {
                      updateShot(
                        { tags: [...selectedShot.tags, norm] },
                        {},
                        false
                      );
                    }
                    setShotTagInput('');
                  }
                }}
                placeholder="Add tag"
                aria-label="Add tag"
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              />
              {tagSuggestions.length > 0 && (
                <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] divide-y divide-[var(--border-hairline)]">
                  {tagSuggestions.map((sug) => (
                    <button
                      key={sug}
                      type="button"
                      onClick={() => {
                        if (selectedShot.tags.length < 8) {
                          updateShot(
                            { tags: [...selectedShot.tags, sug] },
                            {},
                            false
                          );
                        }
                        setShotTagInput('');
                      }}
                      className="w-full text-left px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      #{sug}
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Shared Item Links & Backlinks */}
            <section className="space-y-2">
              <div className="text-[12px] text-[var(--text-muted)]">
                Links ({outgoingLinks.length})
              </div>
              <input
                type="text"
                value={shotLinkQuery}
                onChange={(e) => setShotLinkQuery(e.target.value)}
                placeholder="Link workspace item..."
                aria-label="Link workspace item to shot"
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              />
              {shotLinkQuery.trim().length > 0 && (
                <div className="max-h-36 overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] divide-y divide-[var(--border-hairline)]">
                  {shotLinkMatches.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={() => {
                        updateShot(
                          { links: [...selectedShot.links, cand.id] },
                          {},
                          false
                        );
                        setShotLinkQuery('');
                      }}
                      className="w-full text-left px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="truncate">{cand.title}</span>
                      <span className="text-[11px] text-[var(--text-muted)] capitalize shrink-0">
                        {cand.type}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {outgoingLinks.length > 0 && (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {outgoingLinks.map((item) => (
                    <div
                      key={item.id}
                      className="py-1.5 flex items-center justify-between gap-2 text-[12px]"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenLinkedItem(item)}
                        className="text-[var(--text-primary)] hover:underline truncate text-left cursor-pointer"
                      >
                        {item.title}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateShot(
                            {
                              links: selectedShot.links.filter(
                                (id) => id !== item.id
                              ),
                            },
                            {},
                            false
                          )
                        }
                        aria-label={`Unlink ${item.title}`}
                        className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {incomingBacklinks.length > 0 && (
                <div className="pt-2 space-y-1">
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Linked from ({incomingBacklinks.length})
                  </div>
                  {incomingBacklinks.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onOpenLinkedItem(item)}
                      className="w-full text-left py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline truncate cursor-pointer"
                    >
                      {item.title} ({item.type})
                    </button>
                  ))}
                </div>
              )}
            </section>
          </aside>
        </div>
      </div>
    );
  }

  // --- PRODUCTION SHOT BOARD (#/shots & #/shots/PRODUCTION_ID) ---
  const prodData = normalizeProductionData(activeProduction.data);
  const totalRuntimeSec = prodShots.reduce(
    (sum, s) => sum + Math.max(0, normalizeShotData(s.data).durationSec || 0),
    0
  );
  const approvedShotsCount = prodShots.filter(
    (s) => normalizeShotData(s.data).status === 'approved'
  ).length;
  const runtimeLabel = formatShotBoardRuntimeLabel(
    totalRuntimeSec,
    prodData.targetRuntime
  );

  // Available characters referenced on any shot in this production
  const characterFilterOptions = Array.from(
    new Set(
      prodShots.flatMap((s) => normalizeShotData(s.data).characterIds)
    )
  )
    .map((id) => ({ id, item: activeItemMap.get(id) }))
    .filter((entry): entry is { id: string; item: WorkspaceItem } =>
      Boolean(entry.item)
    )
    .sort((a, b) => a.item.title.localeCompare(b.item.title));

  const shotMatchesFilters = (shot: WorkspaceItem<ShotItemData>): boolean => {
    const d = normalizeShotData(shot.data);
    if (statusFilter !== 'all' && d.status !== statusFilter) return false;
    if (sceneFilter !== 'all' && d.sceneId !== sceneFilter) return false;
    if (
      characterFilter !== 'all' &&
      !d.characterIds.includes(characterFilter)
    ) {
      return false;
    }
    return true;
  };

  const ungroupedShots = prodShots.filter((sh) => {
    const d = normalizeShotData(sh.data);
    return (
      (!d.sceneId || !prodScenes.some((sc) => sc.id === d.sceneId)) &&
      shotMatchesFilters(sh)
    );
  });

  const creditsMetrics = computeProductionCreditsMetrics({
    production: activeProduction,
    scenes: prodScenes,
    shots: prodShots,
    takes: prodTakes,
  });

  const slugName = (activeProduction.title || 'production')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  return (
    <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 min-w-0">
      {/* Header Row */}
      <header className="space-y-3 pb-4 border-b border-[var(--border-hairline)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <h1 className="text-[20px] font-medium text-[var(--text-primary)]">
              Shots
            </h1>
            <select
              value={activeProduction.id}
              onChange={(e) => onSelectProductionId(e.target.value)}
              aria-label="Select production"
              className="rounded-[6px] px-2.5 py-1 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] max-w-full"
            >
              {productions.map((prod) => (
                <option key={prod.id} value={prod.id}>
                  {prod.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onOpenProduction(activeProduction.id)}
              className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4 cursor-pointer"
            >
              Production
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenBreakdownTable && (
              <button
                type="button"
                onClick={onOpenBreakdownTable}
                className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer"
              >
                Open as table
              </button>
            )}
            <button
              type="button"
              onClick={() => setCreditsOpen((v) => !v)}
              className={`px-2.5 py-1.5 rounded-[6px] border text-[12px] cursor-pointer ${
                creditsOpen
                  ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                  : 'border-[var(--border-hairline)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
              }`}
            >
              Credits ({creditsMetrics.totalSpent})
            </button>
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  `${slugName || 'shots'}-shot-list.csv`,
                  exportShotListCsv({
                    scenes: prodScenes,
                    shots: prodShots,
                    takes: prodTakes,
                  }),
                  'text/csv;charset=utf-8'
                )
              }
              className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  `${slugName || 'shots'}-shot-list.md`,
                  exportShotListMarkdown({
                    productionTitle: activeProduction.title,
                    scenes: prodScenes,
                    shots: prodShots,
                    takes: prodTakes,
                  }),
                  'text/markdown;charset=utf-8'
                )
              }
              className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Markdown</span>
            </button>
            <button
              type="button"
              onClick={() => setNewSceneOpen((v) => !v)}
              className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>New scene</span>
            </button>
          </div>
        </div>

        {/* Summary Numbers: Runtime vs target & Approved shot counts */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-[var(--text-secondary)] tabular-nums">
          <span>Runtime {runtimeLabel}</span>
          <span>·</span>
          <span>
            {approvedShotsCount} of {prodShots.length} shots approved
          </span>
        </div>
      </header>

      {/* Credits Panel (Part 5) */}
      {creditsOpen && (
        <section
          aria-label="Production credits summary"
          className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[13px] font-medium text-[var(--text-primary)]">
              Credits
            </h2>
            <span className="text-[12px] text-[var(--text-muted)]">
              Failed and rejected takes are counted in totals.
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="p-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)]">
              <div className="text-[16px] font-medium tabular-nums text-[var(--text-primary)]">
                {creditsMetrics.totalSpent} {creditsMetrics.unitLabel}
              </div>
              <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                Total spent
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-1">
                All logged takes
              </div>
            </div>

            <div className="p-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)]">
              <div className="text-[16px] font-medium tabular-nums text-[var(--text-primary)]">
                {creditsMetrics.remaining !== null
                  ? `${creditsMetrics.remaining} ${creditsMetrics.unitLabel}`
                  : 'No budget'}
              </div>
              <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                Budget remaining
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-1">
                {creditsMetrics.budget !== null
                  ? `Of ${creditsMetrics.budget} budget`
                  : 'Set budget on production'}
              </div>
            </div>

            <div className="p-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)]">
              <div className="text-[16px] font-medium tabular-nums text-[var(--text-primary)]">
                {creditsMetrics.keptSpent} vs {creditsMetrics.rejectedSpent}
              </div>
              <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                Kept vs rejected
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-1">
                Credits by take verdict
              </div>
            </div>

            <div className="p-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)]">
              <div className="text-[16px] font-medium tabular-nums text-[var(--text-primary)]">
                {creditsMetrics.costPerApprovedShot !== null
                  ? creditsMetrics.costPerApprovedShot.toFixed(1)
                  : '—'}
              </div>
              <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                Per approved shot
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-1">
                Total divided by {creditsMetrics.approvedShotsCount} approved
              </div>
            </div>

            <div className="p-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)]">
              <div className="text-[16px] font-medium tabular-nums text-[var(--text-primary)]">
                {creditsMetrics.costPerApprovedSecond !== null
                  ? creditsMetrics.costPerApprovedSecond.toFixed(1)
                  : '—'}
              </div>
              <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                Per approved second
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-1">
                Across {creditsMetrics.approvedSeconds}s approved
              </div>
            </div>
          </div>

          {creditsMetrics.perSceneRows.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[12px] text-[var(--text-secondary)]">
                Spending per scene
              </div>
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="border-y border-[var(--border-hairline)] text-[var(--text-muted)]">
                    <th className="py-2 pr-2 font-medium">Scene</th>
                    <th className="py-2 px-2 font-medium tabular-nums">Shots</th>
                    <th className="py-2 px-2 font-medium tabular-nums">Takes</th>
                    <th className="py-2 px-2 font-medium tabular-nums hidden sm:table-cell">
                      Kept
                    </th>
                    <th className="py-2 px-2 font-medium tabular-nums hidden sm:table-cell">
                      Rejected
                    </th>
                    <th className="py-2 pl-2 font-medium tabular-nums text-right">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {creditsMetrics.perSceneRows.map((row) => (
                    <tr key={row.sceneId}>
                      <td className="py-2 pr-2 text-[var(--text-primary)]">
                        {row.sceneLabel}
                      </td>
                      <td className="py-2 px-2 tabular-nums text-[var(--text-secondary)]">
                        {row.shotCount}
                      </td>
                      <td className="py-2 px-2 tabular-nums text-[var(--text-secondary)]">
                        {row.takeCount}
                      </td>
                      <td className="py-2 px-2 tabular-nums text-[var(--text-secondary)] hidden sm:table-cell">
                        {row.keptCredits}
                      </td>
                      <td className="py-2 px-2 tabular-nums text-[var(--text-secondary)] hidden sm:table-cell">
                        {row.rejectedCredits}
                      </td>
                      <td className="py-2 pl-2 tabular-nums text-[var(--text-primary)] text-right">
                        {row.totalCredits}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* New Scene Inline Form */}
      {newSceneOpen && (
        <form
          onSubmit={handleAddScene}
          className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            autoFocus
            value={newSceneTitle}
            onChange={(e) => setNewSceneTitle(e.target.value)}
            placeholder="Scene title"
            aria-label="New scene title"
            className="flex-1 min-w-[160px] rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
          />
          <button
            type="submit"
            className="px-3 py-1.5 rounded-[6px] bg-[var(--text-primary)] text-[var(--bg-card)] text-[12px] font-medium cursor-pointer"
          >
            Add scene
          </button>
          <button
            type="button"
            onClick={() => {
              setNewSceneOpen(false);
              setNewSceneTitle('');
            }}
            className="px-2 py-1.5 text-[12px] text-[var(--text-secondary)] cursor-pointer"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Quick Add Shot + Filters */}
      <div className="space-y-3">
        <form
          onSubmit={handleQuickAddShot}
          className="flex flex-wrap items-center gap-2"
        >
          <input
            ref={quickAddRef}
            type="text"
            value={quickPurpose}
            onChange={(e) => setQuickPurpose(e.target.value)}
            placeholder="Quick add shot by purpose and press Enter"
            aria-label="Quick add shot by purpose"
            className="flex-1 min-w-[200px] rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
          />
          {prodScenes.length > 1 && (
            <select
              value={quickSceneId}
              onChange={(e) => setQuickSceneId(e.target.value)}
              aria-label="Target scene for new shot"
              className="rounded-[6px] px-2.5 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
            >
              {prodScenes.map((sc) => {
                const sd = normalizeSceneData(sc.data);
                return (
                  <option key={sc.id} value={sc.id}>
                    S{pad2(sd.number)} · {sc.title}
                  </option>
                );
              })}
            </select>
          )}
          <button
            type="submit"
            disabled={!quickPurpose.trim()}
            className="px-3.5 py-2 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer shrink-0"
          >
            Add shot
          </button>
        </form>

        {/* Filters: status, scene, character */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as ShotStatus | 'all')
            }
            aria-label="Filter shots by status"
            className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
          >
            <option value="all">All statuses</option>
            {SHOT_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={sceneFilter}
            onChange={(e) => setSceneFilter(e.target.value)}
            aria-label="Filter shots by scene"
            className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
          >
            <option value="all">All scenes</option>
            {prodScenes.map((sc) => {
              const sd = normalizeSceneData(sc.data);
              return (
                <option key={sc.id} value={sc.id}>
                  S{pad2(sd.number)} · {sc.title}
                </option>
              );
            })}
          </select>

          <select
            value={characterFilter}
            onChange={(e) => setCharacterFilter(e.target.value)}
            aria-label="Filter shots by character"
            className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
          >
            <option value="all">All characters</option>
            {characterFilterOptions.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.item.title}
              </option>
            ))}
          </select>

          {(statusFilter !== 'all' ||
            sceneFilter !== 'all' ||
            characterFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all');
                setSceneFilter('all');
                setCharacterFilter('all');
              }}
              className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {/* Scenes & Responsive Shot Grid */}
      {prodScenes.length === 0 && prodShots.length === 0 ? (
        <div className="py-10 border-y border-[var(--border-hairline)] text-[13px] text-[var(--text-secondary)]">
          No scenes or shots yet. Add a shot by purpose above or create your first scene.
        </div>
      ) : (
        <div className="space-y-8">
          {prodScenes
            .filter((sc) => sceneFilter === 'all' || sc.id === sceneFilter)
            .map((scene) => {
              const scData = normalizeSceneData(scene.data);
              const sceneAllShots = prodShots.filter(
                (s) => normalizeShotData(s.data).sceneId === scene.id
              );
              const visibleShots = sceneAllShots.filter(shotMatchesFilters);
              const isSceneExpanded = Boolean(expandedSceneIds[scene.id]);
              const sceneLoc = scData.locationId
                ? activeItemMap.get(scData.locationId)
                : undefined;
              const locQuery = sceneLocQueries[scene.id] ?? '';
              const locMatches = locQuery.trim()
                ? activeItems
                    .filter(
                      (cand) =>
                        cand.id !== scene.id &&
                        cand.type !== 'take' &&
                        cand.type !== 'shot' &&
                        cand.type !== 'template' &&
                        (cand.title
                          .toLowerCase()
                          .includes(locQuery.toLowerCase()) ||
                          cand.type
                            .toLowerCase()
                            .includes(locQuery.toLowerCase()))
                    )
                    .slice(0, 6)
                : [];
              const continuityCheckedCount = scData.continuity.filter(
                (c) => c.checked
              ).length;

              return (
                <section
                  key={scene.id}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDropTarget({
                      sceneId: scene.id,
                      index: sceneAllShots.length,
                    });
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (draggingShotId) {
                      handleReorderShot(
                        draggingShotId,
                        scene.id,
                        dropTarget?.sceneId === scene.id
                          ? dropTarget.index
                          : sceneAllShots.length
                      );
                    }
                    setDraggingShotId(null);
                    setDropTarget(null);
                  }}
                  className="space-y-3"
                >
                  {/* Scene Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-hairline)]">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
                      <span className="text-[14px] font-medium text-[var(--text-primary)] tabular-nums">
                        S{pad2(scData.number)} · {scene.title}
                      </span>
                      {scData.timeOfDay && (
                        <span className="text-[12px] text-[var(--text-secondary)]">
                          {scData.timeOfDay}
                        </span>
                      )}
                      {sceneLoc && (
                        <button
                          type="button"
                          onClick={() => onOpenLinkedItem(sceneLoc)}
                          className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                        >
                          {sceneLoc.title}
                        </button>
                      )}
                      <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                        · {sceneAllShots.length}{' '}
                        {sceneAllShots.length === 1 ? 'shot' : 'shots'}
                      </span>
                      <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                        · {continuityCheckedCount}/5 continuity
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSceneIds((prev) => ({
                          ...prev,
                          [scene.id]: !isSceneExpanded,
                        }))
                      }
                      className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                    >
                      {isSceneExpanded ? 'Hide scene details' : 'Scene details'}
                    </button>
                  </div>

                  {/* Scene Details & Continuity Checklist */}
                  {isSceneExpanded && (
                    <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                            Scene title
                          </label>
                          <input
                            type="text"
                            value={scene.title}
                            onChange={(e) =>
                              handleUpdateScene(
                                scene,
                                { title: e.target.value },
                                {},
                                true
                              )
                            }
                            className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                            Scene number
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={scData.number}
                            onChange={(e) =>
                              handleUpdateScene(
                                scene,
                                {},
                                {
                                  number: Math.max(
                                    1,
                                    Math.round(Number(e.target.value) || 1)
                                  ),
                                },
                                false
                              )
                            }
                            className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                            Time of day
                          </label>
                          <input
                            type="text"
                            value={scData.timeOfDay}
                            onChange={(e) =>
                              handleUpdateScene(
                                scene,
                                {},
                                { timeOfDay: e.target.value },
                                true
                              )
                            }
                            placeholder="Golden hour, Night..."
                            className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                            Summary
                          </label>
                          <textarea
                            rows={2}
                            value={scData.summary}
                            onChange={(e) =>
                              handleUpdateScene(
                                scene,
                                {},
                                { summary: e.target.value },
                                true
                              )
                            }
                            placeholder="One-line scene beat and conflict"
                            className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label className="block text-[11px] text-[var(--text-muted)]">
                            Location (linked item)
                          </label>
                          {sceneLoc && (
                            <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] text-[12px]">
                              <button
                                type="button"
                                onClick={() => onOpenLinkedItem(sceneLoc)}
                                className="text-[var(--text-primary)] hover:underline truncate cursor-pointer"
                              >
                                {sceneLoc.title}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateScene(
                                    scene,
                                    {
                                      links: scene.links.filter(
                                        (l) => l !== scData.locationId
                                      ),
                                    },
                                    { locationId: '' },
                                    false
                                  )
                                }
                                aria-label="Clear scene location"
                                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                              </button>
                            </div>
                          )}
                          <input
                            type="text"
                            value={locQuery}
                            onChange={(e) =>
                              setSceneLocQueries((prev) => ({
                                ...prev,
                                [scene.id]: e.target.value,
                              }))
                            }
                            placeholder="Link location item..."
                            className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                          {locQuery.trim().length > 0 && (
                            <div className="max-h-32 overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] divide-y divide-[var(--border-hairline)]">
                              {locMatches.map((cand) => (
                                <button
                                  key={cand.id}
                                  type="button"
                                  onClick={() => {
                                    const nextLinks = scene.links.includes(
                                      cand.id
                                    )
                                      ? scene.links
                                      : [...scene.links, cand.id];
                                    handleUpdateScene(
                                      scene,
                                      { links: nextLinks },
                                      { locationId: cand.id },
                                      false
                                    );
                                    setSceneLocQueries((prev) => ({
                                      ...prev,
                                      [scene.id]: '',
                                    }));
                                  }}
                                  className="w-full text-left px-2.5 py-1 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                                >
                                  <span className="truncate">{cand.title}</span>
                                  <span className="text-[11px] text-[var(--text-muted)] capitalize">
                                    {cand.type}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* 5-Line Continuity Checklist */}
                      <div className="space-y-2">
                        <div className="text-[12px] text-[var(--text-secondary)]">
                          Continuity checklist
                        </div>
                        <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px] bg-[var(--bg-page)]">
                          {scData.continuity.map((entry) => (
                            <div
                              key={entry.label}
                              className="px-3 py-2 flex flex-wrap sm:flex-nowrap items-center gap-2.5 text-[12px]"
                            >
                              <label className="inline-flex items-center gap-2 min-w-[140px] text-[var(--text-primary)] cursor-pointer shrink-0">
                                <input
                                  type="checkbox"
                                  checked={entry.checked}
                                  onChange={(e) =>
                                    handleUpdateScene(
                                      scene,
                                      {},
                                      {
                                        continuity: scData.continuity.map((c) =>
                                          c.label === entry.label
                                            ? { ...c, checked: e.target.checked }
                                            : c
                                        ),
                                      },
                                      false
                                    )
                                  }
                                  className="accent-[var(--text-primary)] w-3.5 h-3.5 cursor-pointer"
                                />
                                <span>{entry.label}</span>
                              </label>
                              <input
                                type="text"
                                value={entry.note}
                                onChange={(e) =>
                                  handleUpdateScene(
                                    scene,
                                    {},
                                    {
                                      continuity: scData.continuity.map((c) =>
                                        c.label === entry.label
                                          ? { ...c, note: e.target.value }
                                          : c
                                      ),
                                    },
                                    true
                                  )
                                }
                                placeholder={`${entry.label} note`}
                                aria-label={`${entry.label} continuity note`}
                                className="flex-1 min-w-[140px] rounded-[4px] px-2 py-1 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              />
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => handleDeleteScene(scene)}
                          className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          Remove scene
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Shots Grid (repeat(auto-fill, minmax(190px, 1fr))) */}
                  {visibleShots.length === 0 ? (
                    <div className="rounded-[6px] border border-dashed border-[var(--border-hairline)] px-4 py-5 text-[12px] text-[var(--text-muted)]">
                      {sceneAllShots.length === 0
                        ? 'No shots in this scene yet. Drag a shot here or add one above.'
                        : 'No shots match the active filters.'}
                    </div>
                  ) : (
                    <div
                      className="grid gap-3 min-w-0"
                      style={{
                        gridTemplateColumns:
                          'repeat(auto-fill, minmax(190px, 1fr))',
                      }}
                    >
                      {visibleShots.map((shot) => {
                        const sd = normalizeShotData(shot.data);
                        const grammarLine = formatShotGrammarLine(sd);
                        const thumbId = getShotBoardThumbnail(shot);
                        const fullIdx = sceneAllShots.findIndex(
                          (s) => s.id === shot.id
                        );
                        const isDropBefore =
                          dropTarget?.sceneId === scene.id &&
                          dropTarget.index === fullIdx &&
                          draggingShotId !== shot.id;
                        const isMoving = moveMenuShotId === shot.id;

                        return (
                          <div
                            key={shot.id}
                            draggable
                            onDragStart={(e) => {
                              setDraggingShotId(shot.id);
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', shot.id);
                            }}
                            onDragEnd={() => {
                              setDraggingShotId(null);
                              setDropTarget(null);
                            }}
                            onDragOver={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setDropTarget({
                                sceneId: scene.id,
                                index: fullIdx,
                              });
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              if (draggingShotId && draggingShotId !== shot.id) {
                                handleReorderShot(
                                  draggingShotId,
                                  scene.id,
                                  fullIdx
                                );
                              }
                              setDraggingShotId(null);
                              setDropTarget(null);
                            }}
                            className={`rounded-[6px] border bg-[var(--bg-card)] p-2.5 flex flex-col gap-2 min-w-0 transition-colors ${
                              isDropBefore
                                ? 'border-[var(--accent)]'
                                : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                            } ${draggingShotId === shot.id ? 'opacity-50' : ''}`}
                          >
                            {/* Top Row: Shot number + Status text */}
                            <div className="flex items-center justify-between gap-2 text-[11px] min-w-0">
                              <span className="font-medium text-[var(--text-primary)] tabular-nums truncate">
                                {sd.number}
                              </span>
                              <span className="text-[var(--text-secondary)] shrink-0">
                                {getShotStatusLabel(sd.status)}
                              </span>
                            </div>

                            {/* Approved Thumbnail or Empty Outline */}
                            <button
                              type="button"
                              onClick={() => onSelectShotId(shot.id)}
                              className="block w-full aspect-video rounded-[4px] border border-[var(--border-hairline)] overflow-hidden bg-[var(--bg-page)] cursor-pointer text-left"
                            >
                              {thumbId ? (
                                <ThumbnailImage
                                  fileId={thumbId}
                                  alt={`${sd.number} thumbnail`}
                                  className="w-full h-full"
                                />
                              ) : (
                                <span className="sr-only">Open {sd.number}</span>
                              )}
                            </button>

                            {/* Purpose */}
                            <button
                              type="button"
                              onClick={() => onSelectShotId(shot.id)}
                              className="text-left text-[13px] font-medium text-[var(--text-primary)] hover:underline line-clamp-2 break-words cursor-pointer"
                            >
                              {sd.purpose.trim() || shot.title || 'Untitled shot'}
                            </button>

                            {/* Grammar muted text & Duration + Phone Move menu */}
                            <div className="mt-auto pt-1 space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                                <span className="truncate">
                                  {grammarLine || 'Shot specs unset'}
                                </span>
                                <span className="tabular-nums shrink-0">
                                  {sd.durationSec > 0
                                    ? formatRuntimeSeconds(sd.durationSec)
                                    : '0:00'}
                                </span>
                              </div>

                              {/* Phone Move menu (instead of dragging) */}
                              <div className="min-[700px]:hidden pt-1 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setMoveMenuShotId(isMoving ? null : shot.id)
                                  }
                                  className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  Move
                                </button>
                              </div>

                              {isMoving && (
                                <div className="min-[700px]:hidden pt-1.5 space-y-1.5 border-t border-[var(--border-hairline)] text-[12px]">
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={fullIdx <= 0}
                                      onClick={() => {
                                        handleReorderShot(
                                          shot.id,
                                          scene.id,
                                          fullIdx - 1
                                        );
                                        setMoveMenuShotId(null);
                                      }}
                                      className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                                    >
                                      Earlier
                                    </button>
                                    <button
                                      type="button"
                                      disabled={fullIdx >= sceneAllShots.length - 1}
                                      onClick={() => {
                                        handleReorderShot(
                                          shot.id,
                                          scene.id,
                                          fullIdx + 1
                                        );
                                        setMoveMenuShotId(null);
                                      }}
                                      className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                                    >
                                      Later
                                    </button>
                                  </div>
                                  {prodScenes.length > 1 && (
                                    <select
                                      value={scene.id}
                                      onChange={(e) => {
                                        const nextSceneId = e.target.value;
                                        const targetCount = prodShots.filter(
                                          (s) =>
                                            normalizeShotData(s.data).sceneId ===
                                            nextSceneId
                                        ).length;
                                        handleReorderShot(
                                          shot.id,
                                          nextSceneId,
                                          targetCount
                                        );
                                        setMoveMenuShotId(null);
                                      }}
                                      aria-label="Move shot to scene"
                                      className="w-full rounded-[4px] px-2 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                                    >
                                      {prodScenes.map((targetSc) => {
                                        const tsd = normalizeSceneData(
                                          targetSc.data
                                        );
                                        return (
                                          <option
                                            key={targetSc.id}
                                            value={targetSc.id}
                                          >
                                            Move to S{pad2(tsd.number)} ·{' '}
                                            {targetSc.title}
                                          </option>
                                        );
                                      })}
                                    </select>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}

          {ungroupedShots.length > 0 && sceneFilter === 'all' && (
            <section className="space-y-3">
              <div className="pb-2 border-b border-[var(--border-hairline)] text-[14px] font-medium text-[var(--text-secondary)]">
                Unassigned shots
              </div>
              <div
                className="grid gap-3 min-w-0"
                style={{
                  gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))',
                }}
              >
                {ungroupedShots.map((shot) => {
                  const sd = normalizeShotData(shot.data);
                  const grammarLine = formatShotGrammarLine(sd);
                  const thumbId = getShotBoardThumbnail(shot);
                  return (
                    <div
                      key={shot.id}
                      className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-2.5 flex flex-col gap-2 min-w-0"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-[var(--text-primary)] tabular-nums">
                          {sd.number}
                        </span>
                        <span className="text-[var(--text-secondary)]">
                          {getShotStatusLabel(sd.status)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectShotId(shot.id)}
                        className="block w-full aspect-video rounded-[4px] border border-[var(--border-hairline)] overflow-hidden bg-[var(--bg-page)] cursor-pointer"
                      >
                        {thumbId && (
                          <ThumbnailImage
                            fileId={thumbId}
                            alt={`${sd.number} thumbnail`}
                            className="w-full h-full"
                          />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectShotId(shot.id)}
                        className="text-left text-[13px] font-medium text-[var(--text-primary)] hover:underline line-clamp-2 cursor-pointer"
                      >
                        {sd.purpose.trim() || shot.title}
                      </button>
                      <div className="mt-auto flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                        <span className="truncate">
                          {grammarLine || 'Shot specs unset'}
                        </span>
                        <span className="tabular-nums shrink-0">
                          {formatRuntimeSeconds(sd.durationSec)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
