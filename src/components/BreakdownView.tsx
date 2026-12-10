import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Plus,
  Printer,
  X,
} from 'lucide-react';
import {
  DEFAULT_BREAKDOWN_COLUMN_VIEWS,
  DEFAULT_SHOT_TABLE_VISIBLE_COLUMNS,
} from '../data/presets.ts';
import type {
  AppearanceSettings,
  BreakdownColumnViewPreset,
  BreakdownShotNumberStyle,
} from '../types/theme.ts';
import type {
  BreakdownAttributeDef,
  CharacterItemData,
  DialogueSpeakerMark,
  ProductionBreakdownSchema,
  ProductionItemData,
  PropCategory,
  PropItemData,
  PropStatus,
  SceneItemData,
  ShotItemData,
  ShotStatus,
  TakeItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  isCharacterItem,
  isLocationItem,
} from '../utils/bibleHelpers.ts';
import {
  ALL_SHOT_TABLE_COLUMNS,
  copyPreviousSceneCharacterState,
  exportBreakdownShotsCsv,
  exportBreakdownShotsMarkdown,
  findActiveMentionTrigger,
  formatShotDialogueDisplay,
  formatShotTypeSummary,
  getBreakdownSchemaSettingKey,
  getCharacterAttributeValue,
  getEffectiveShotCharacterIds,
  getEffectiveShotPropIds,
  getOrderedProductionScenes,
  getPreviousSceneForProduction,
  getProductionBreakdownSchema,
  getPropAppearsInScenes,
  getPropAppearsInShots,
  getSceneCharacterIds,
  hasSceneValueChangedFromPrevious,
  insertMentionIntoTextAndLinks,
  isPropItem,
  mergeWithNextShot,
  normalizePropData,
  parseInlineDialoguePrefix,
  parseScreenplayToShotDrafts,
  PROP_CATEGORIES,
  PROP_STATUSES,
  createBlankPropItem,
  runBreakdownTableChecks,
  setCharacterAttributeData,
  splitShotAtTime,
  type BreakdownCheckIssue,
} from '../utils/breakdownHelpers.ts';
import { isProductionItem, normalizeProductionData } from '../utils/pipelineHelpers.ts';
import {
  computeRenumberedShots,
  createBlankSceneItem,
  createBlankShotItem,
  formatRuntimeSeconds,
  formatShotBoardRuntimeLabel,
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
} from '../utils/shotsHelpers.ts';
import { isItemArchived } from '../utils/workspaceData.ts';
import { BlobAwareImage } from './BlobAwareImage.tsx';
import {
  BreakdownTable,
  type BreakdownCellPatch,
  type BreakdownColumnDef,
  type BreakdownRowMenuAction,
  type BreakdownTableGroup,
} from './BreakdownTable.tsx';
import { PropDetailPanel } from './PropDetailPanel.tsx';

export type BreakdownTabId = 'shots' | 'characters' | 'props' | 'scenes';

interface BreakdownViewProps {
  allItems: WorkspaceItem[];
  allWorkspaceTags: string[];
  appearanceSettings: AppearanceSettings;
  customSettings: Record<string, unknown>;
  selectedProductionId: string | null;
  activeTab: BreakdownTabId;
  selectedPropId: string | null;
  focusedRowId: string | null;
  onSelectProductionId: (id: string | null) => void;
  onChangeTab: (tab: BreakdownTabId) => void;
  onSelectPropId: (id: string | null) => void;
  onFocusRowId: (id: string | null) => void;
  onOpenShotsRoom: (productionId: string, shotId?: string | null) => void;
  onOpenProduction: (productionId: string) => void;
  onOpenPipelinesList: () => void;
  onOpenBibleCharacter: (characterId: string) => void;
  onUpdateAppearance: (patch: Partial<AppearanceSettings>) => void;
  onUpdateCustomSetting: (
    rawKey: string,
    value: unknown,
    immediate?: boolean
  ) => void;
  onUpsertItem: (
    item: WorkspaceItem,
    options?: { skipUndo?: boolean; immediate?: boolean }
  ) => void;
  onUpsertItems: (
    items: WorkspaceItem[],
    options?: { skipUndo?: boolean; immediate?: boolean }
  ) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onDuplicateItem: (item: WorkspaceItem) => WorkspaceItem;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
  onNotify?: (title: string, summary: string) => void;
}

const TIME_OF_DAY_OPTIONS = ['Day', 'Night', 'Dawn', 'Dusk', 'Interior', 'Magic hour'];

function triggerTextDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Debounced inline input helper (1.5s text autosave, immediate flush on blur)
function DebouncedCellInput({
  value,
  placeholder,
  multiline = false,
  className = '',
  onCommit,
}: {
  value: string;
  placeholder?: string;
  multiline?: boolean;
  className?: string;
  onCommit: (nextVal: string, immediate: boolean) => void;
}) {
  const [draft, setDraft] = useState(value);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestValRef = useRef(draft);
  latestValRef.current = draft;

  useEffect(() => {
    setDraft(value);
  }, [value]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const schedule = (next: string) => {
    setDraft(next);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      onCommit(next, false);
    }, 1500);
  };

  const flushNow = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (latestValRef.current !== value) {
      onCommit(latestValRef.current, false);
    }
  };

  if (multiline) {
    return (
      <textarea
        rows={2}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => schedule(e.target.value)}
        onBlur={flushNow}
        className={className}
      />
    );
  }
  return (
    <input
      type="text"
      value={draft}
      placeholder={placeholder}
      onChange={(e) => schedule(e.target.value)}
      onBlur={flushNow}
      className={className}
    />
  );
}

export function BreakdownView({
  allItems,
  allWorkspaceTags,
  appearanceSettings,
  customSettings,
  selectedProductionId,
  activeTab,
  selectedPropId,
  focusedRowId,
  onSelectProductionId,
  onChangeTab,
  onSelectPropId,
  onFocusRowId,
  onOpenShotsRoom,
  onOpenProduction,
  onOpenPipelinesList,
  onOpenBibleCharacter,
  onUpdateAppearance,
  onUpdateCustomSetting,
  onUpsertItem,
  onUpsertItems,
  onArchiveItem,
  onDeleteForeverItem,
  onDuplicateItem,
  onOpenLinkedItem,
  onNotify,
}: BreakdownViewProps) {
  const activeItems = useMemo(
    () => allItems.filter((it) => !isItemArchived(it)),
    [allItems]
  );

  const productions = useMemo(
    () =>
      activeItems
        .filter(isProductionItem)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [activeItems]
  );

  const activeProduction = useMemo(() => {
    if (selectedProductionId) {
      const found = productions.find((p) => p.id === selectedProductionId);
      if (found) return found;
    }
    return productions[0] ?? null;
  }, [productions, selectedProductionId]);

  const prodData = useMemo(
    () =>
      activeProduction ? normalizeProductionData(activeProduction.data) : null,
    [activeProduction]
  );

  const characters = useMemo(
    () =>
      activeItems
        .filter(isCharacterItem)
        .sort((a, b) => a.title.localeCompare(b.title)),
    [activeItems]
  );
  const characterMap = useMemo(
    () => new Map(characters.map((c) => [c.id, c])),
    [characters]
  );

  const locations = useMemo(
    () =>
      activeItems
        .filter(isLocationItem)
        .sort((a, b) => a.title.localeCompare(b.title)),
    [activeItems]
  );
  const locationMap = useMemo(
    () => new Map(locations.map((l) => [l.id, l])),
    [locations]
  );

  const props = useMemo(
    () =>
      activeItems
        .filter(isPropItem)
        .sort((a, b) => a.title.localeCompare(b.title)),
    [activeItems]
  );
  const propMap = useMemo(
    () => new Map(props.map((p) => [p.id, p])),
    [props]
  );

  const screenplays = useMemo(
    () =>
      activeItems
        .filter((it) => it.type === 'screenplay')
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [activeItems]
  );

  const prodScenes = useMemo(() => {
    if (!activeProduction) return [];
    return getOrderedProductionScenes(
      activeItems.filter(isSceneItem),
      activeProduction.id
    );
  }, [activeItems, activeProduction]);

  const sceneMap = useMemo(
    () => new Map(prodScenes.map((s) => [s.id, s])),
    [prodScenes]
  );

  const prodShots = useMemo(() => {
    if (!activeProduction) return [];
    const sceneIndexMap = new Map(prodScenes.map((s, idx) => [s.id, idx]));
    return activeItems
      .filter(
        (it): it is WorkspaceItem<ShotItemData> =>
          isShotItem(it) &&
          normalizeShotData(it.data).productionId === activeProduction.id
      )
      .sort((a, b) => {
        const ad = normalizeShotData(a.data);
        const bd = normalizeShotData(b.data);
        const ai = sceneIndexMap.get(ad.sceneId) ?? Number.MAX_SAFE_INTEGER;
        const bi = sceneIndexMap.get(bd.sceneId) ?? Number.MAX_SAFE_INTEGER;
        if (ai !== bi) return ai - bi;
        return ad.order - bd.order || a.createdAt - b.createdAt;
      });
  }, [activeItems, activeProduction, prodScenes]);

  const prodTakes = useMemo(() => {
    if (!activeProduction) return [];
    return activeItems.filter(
      (it): it is WorkspaceItem<TakeItemData> =>
        isTakeItem(it) &&
        normalizeTakeData(it.data).productionId === activeProduction.id
    );
  }, [activeItems, activeProduction]);

  const takesByShot = useMemo(() => {
    const map = new Map<string, WorkspaceItem<TakeItemData>[]>();
    for (const tk of prodTakes) {
      const td = normalizeTakeData(tk.data);
      const list = map.get(td.shotId) ?? [];
      list.push(tk);
      map.set(td.shotId, list);
    }
    return map;
  }, [prodTakes]);

  const grammarOptions = useMemo(
    () => getFilmGrammarOptions(appearanceSettings),
    [appearanceSettings]
  );

  const numberingStyle: BreakdownShotNumberStyle =
    appearanceSettings.breakdownShotNumberStyle ?? 'S01.1';
  const charTrigger = appearanceSettings.breakdownCharTrigger || '@';
  const propTrigger = appearanceSettings.breakdownPropTrigger || '&';
  const clipLimitSec = appearanceSettings.breakdownClipLimitSec ?? 10;
  const wordsPerSec = appearanceSettings.breakdownWordsPerSec ?? 2.5;

  // Visible columns & views
  const columnViews = useMemo(
    () =>
      appearanceSettings.breakdownColumnViews &&
      appearanceSettings.breakdownColumnViews.length > 0
        ? appearanceSettings.breakdownColumnViews
        : DEFAULT_BREAKDOWN_COLUMN_VIEWS,
    [appearanceSettings.breakdownColumnViews]
  );
  const [visibleColumnKeys, setVisibleColumnKeys] = useState<string[]>(
    DEFAULT_SHOT_TABLE_VISIBLE_COLUMNS
  );
  const [activeViewId, setActiveViewId] = useState<string | null>(null);

  // Checks drawer state
  const [checksOpen, setChecksOpen] = useState(false);
  const checkIssues = useMemo(
    () =>
      runBreakdownTableChecks({
        production: activeProduction,
        scenes: prodScenes,
        shots: prodShots,
        characters,
        props,
        clipLimitSec,
        wordsPerSec,
      }),
    [
      activeProduction,
      prodScenes,
      prodShots,
      characters,
      props,
      clipLimitSec,
      wordsPerSec,
    ]
  );

  // Split modal state
  const [splitTargetShot, setSplitTargetShot] =
    useState<WorkspaceItem<ShotItemData> | null>(null);
  const [splitTimeInput, setSplitTimeInput] = useState('3');

  // Screenplay -> shots modal state
  const [scriptModalOpen, setScriptModalOpen] = useState(false);
  const [selectedScriptId, setSelectedScriptId] = useState<string>('');

  // Quick New Prop inline state (from shots table or props tab)
  const [newPropModalOpen, setNewPropModalOpen] = useState(false);
  const [newPropTitle, setNewPropTitle] = useState('');
  const [newPropCategory, setNewPropCategory] =
    useState<PropCategory>('hero prop');

  // Characters tab state
  const [charMatrixMode, setCharMatrixMode] = useState<'scene' | 'character'>(
    'scene'
  );
  const [selectedMatrixSceneId, setSelectedMatrixSceneId] =
    useState<string>('');
  const [charPageOffset, setCharPageOffset] = useState(0);
  const [selectedSingleCharId, setSelectedSingleCharId] = useState<string>('');
  const [editSchemaOpen, setEditSchemaOpen] = useState(false);
  const [newAttrLabel, setNewAttrLabel] = useState('');
  const [newAttrScope, setNewAttrScope] = useState<'scene' | 'profile'>('scene');
  const [newAttrGroup, setNewAttrGroup] = useState('In this scene');

  // Props tab state
  const [propsSubMode, setPropsSubMode] = useState<'all' | 'by_scene'>('all');
  const [propScenePageOffset, setPropScenePageOffset] = useState(0);
  const [appearsPopoverPropId, setAppearsPopoverPropId] = useState<
    string | null
  >(null);

  // Scenes tab visible columns
  const [sceneVisibleCols, setSceneVisibleCols] = useState<string[]>([
    'number',
    'title',
    'locationId',
    'timeOfDay',
    'summary',
    'targetDurationSec',
    'runtime',
    'shotsCount',
  ]);

  // Props tab visible columns
  const [propVisibleCols, setPropVisibleCols] = useState<string[]>([
    'title',
    'category',
    'description',
    'ownerCharacterId',
    'status',
    'appearsIn',
    'thumbnail',
  ]);

  // Print portal state
  const [printMode, setPrintMode] = useState<'shots' | 'characters' | null>(null);

  useEffect(() => {
    if (!selectedMatrixSceneId || !sceneMap.has(selectedMatrixSceneId)) {
      if (prodScenes[0]) setSelectedMatrixSceneId(prodScenes[0].id);
    }
  }, [prodScenes, sceneMap, selectedMatrixSceneId]);

  useEffect(() => {
    if (!selectedSingleCharId || !characterMap.has(selectedSingleCharId)) {
      if (characters[0]) setSelectedSingleCharId(characters[0].id);
    }
  }, [characters, characterMap, selectedSingleCharId]);

  useEffect(() => {
    if (!selectedScriptId && screenplays.length > 0) {
      const linked = screenplays.find(
        (sp) => (sp.data as { productionId?: string })?.productionId === activeProduction?.id
      );
      setSelectedScriptId(linked?.id ?? screenplays[0].id);
    }
  }, [screenplays, selectedScriptId, activeProduction?.id]);

  // Print handling
  useEffect(() => {
    const onAfterPrint = () => {
      document.body.classList.remove('breakdown-printing');
      setPrintMode(null);
    };
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('afterprint', onAfterPrint);
      document.body.classList.remove('breakdown-printing');
    };
  }, []);

  const triggerLandscapePrint = (mode: 'shots' | 'characters') => {
    setPrintMode(mode);
    document.body.classList.add('breakdown-printing');
    setTimeout(() => {
      window.print();
    }, 60);
  };

  // Production Breakdown Character Schema
  const schema = useMemo<ProductionBreakdownSchema>(() => {
    if (!activeProduction) {
      return getProductionBreakdownSchema({}, 'default');
    }
    return getProductionBreakdownSchema(customSettings, activeProduction.id);
  }, [customSettings, activeProduction]);

  const saveSchemaImmediate = useCallback(
    (nextSchema: ProductionBreakdownSchema) => {
      if (!activeProduction) return;
      onUpdateCustomSetting(
        getBreakdownSchemaSettingKey(activeProduction.id),
        {
          ...nextSchema,
          productionId: activeProduction.id,
          updatedAt: Date.now(),
        },
        true
      );
    },
    [activeProduction, onUpdateCustomSetting]
  );

  // Selected Prop detail
  const selectedPropItem = useMemo(
    () =>
      selectedPropId
        ? props.find((p) => p.id === selectedPropId) ?? null
        : null,
    [props, selectedPropId]
  );

  // --- Shot Operations ---
  const handleAddScene = useCallback(
    (title = '') => {
      if (!activeProduction) return;
      const maxNum = prodScenes.reduce(
        (m, sc) => Math.max(m, normalizeSceneData(sc.data).number),
        0
      );
      const nextNum = maxNum + 1;
      const blank = createBlankSceneItem(
        activeProduction.id,
        title || `Scene ${nextNum}`,
        nextNum
      );
      onUpsertItem(blank, { immediate: true });
      setSelectedMatrixSceneId(blank.id);
    },
    [activeProduction, prodScenes, onUpsertItem]
  );

  const handleAddShotToScene = useCallback(
    (sceneId: string) => {
      if (!activeProduction) return;
      const sc = sceneMap.get(sceneId);
      const scShots = prodShots.filter(
        (sh) => normalizeShotData(sh.data).sceneId === sceneId
      );
      const nextOrder =
        scShots.reduce(
          (m, sh) => Math.max(m, normalizeShotData(sh.data).order),
          -1
        ) + 1;
      const scNum = sc ? normalizeSceneData(sc.data).number : 0;
      const newShot = createBlankShotItem({
        productionId: activeProduction.id,
        sceneId,
        purpose: '',
        order: nextOrder,
        number: 'S01.1',
      });
      if (sc && normalizeSceneData(sc.data).locationId) {
        newShot.data.locationId = normalizeSceneData(sc.data).locationId;
      }
      const nextPool = [...prodShots, newShot];
      const renumbered = computeRenumberedShots(
        prodScenes,
        nextPool,
        numberingStyle
      );
      const updatedMap = new Map(renumbered.map((r) => [r.id, r]));
      const resolvedNew = updatedMap.get(newShot.id) ?? {
        ...newShot,
        data: {
          ...newShot.data,
          number: `S${pad2(scNum)}.${scShots.length + 1}`,
        },
      };
      updatedMap.set(resolvedNew.id, resolvedNew);
      onUpsertItems(Array.from(updatedMap.values()), { immediate: true });
    },
    [activeProduction, sceneMap, prodShots, prodScenes, numberingStyle, onUpsertItems]
  );

  const handleUpdateShotData = useCallback(
    (
      shot: WorkspaceItem<ShotItemData>,
      patch: Partial<ShotItemData>,
      options?: { immediate?: boolean; links?: string[] }
    ) => {
      const sd = normalizeShotData(shot.data);
      const nextData = normalizeShotData({ ...sd, ...patch });
      const nextTitle =
        patch.purpose !== undefined
          ? patch.purpose.trim() || 'Untitled shot'
          : shot.title;
      onUpsertItem(
        {
          ...shot,
          title: nextTitle,
          links: options?.links ?? shot.links,
          updatedAt: Date.now(),
          data: nextData,
        },
        { immediate: Boolean(options?.immediate) }
      );
    },
    [onUpsertItem]
  );

  const handleShotNumberStyleChange = (nextStyle: BreakdownShotNumberStyle) => {
    onUpdateAppearance({ breakdownShotNumberStyle: nextStyle });
    const renumbered = computeRenumberedShots(prodScenes, prodShots, nextStyle);
    if (renumbered.length > 0) {
      onUpsertItems(renumbered, { immediate: true });
    }
  };

  const handleReorderShotRow = useCallback(
    (shotId: string, targetSceneId: string, targetIndex: number) => {
      const changes = reorderShotAndRenumber({
        scenes: prodScenes,
        shots: prodShots,
        shotId,
        targetSceneId: targetSceneId === '__ungrouped__' ? '' : targetSceneId,
        targetIndex,
        numberingStyle,
      });
      if (changes.length > 0) {
        onUpsertItems(changes, { immediate: true });
      }
    },
    [prodScenes, prodShots, numberingStyle, onUpsertItems]
  );

  const handleCommitShotCell = useCallback(
    (
      shot: WorkspaceItem<ShotItemData>,
      columnKey: string,
      nextValue: string,
      extraPatch?: Record<string, unknown>
    ) => {
      const sd = normalizeShotData(shot.data);
      if (columnKey === 'durationSec') {
        const parsed = Math.max(0, Number(nextValue) || 0);
        handleUpdateShotData(shot, { durationSec: parsed });
        return;
      }
      if (columnKey === 'purpose') {
        handleUpdateShotData(shot, { purpose: nextValue });
        return;
      }
      if (columnKey === 'action') {
        const extraCharIds = Array.isArray(extraPatch?.characterIds)
          ? (extraPatch.characterIds as string[])
          : sd.characterIds;
        const extraPropIds = Array.isArray(extraPatch?.propIds)
          ? (extraPatch.propIds as string[])
          : sd.propIds ?? [];
        const extraLinks = Array.isArray(extraPatch?.links)
          ? (extraPatch.links as string[])
          : shot.links;
        handleUpdateShotData(
          shot,
          {
            action: nextValue,
            characterIds: extraCharIds,
            propIds: extraPropIds,
          },
          { links: extraLinks }
        );
        return;
      }
      if (columnKey === 'dialogue') {
        const parsed = parseInlineDialoguePrefix(nextValue, characters);
        handleUpdateShotData(shot, {
          dialogueLine: parsed.dialogueLine,
          ...(parsed.dialogueSpeakerId
            ? {
                dialogueSpeakerId: parsed.dialogueSpeakerId,
                dialogueSpeakerMark: parsed.dialogueSpeakerMark ?? '',
              }
            : {}),
        });
        return;
      }
      if (columnKey === 'cameraMovement') {
        handleUpdateShotData(shot, { cameraMovement: nextValue });
        return;
      }
      if (columnKey === 'lensFeel') {
        handleUpdateShotData(shot, { lensFeel: nextValue });
        return;
      }
      if (columnKey === 'status') {
        handleUpdateShotData(
          shot,
          { status: nextValue as ShotStatus },
          { immediate: true }
        );
        return;
      }
      if (columnKey === 'notes') {
        const extraCharIds = Array.isArray(extraPatch?.characterIds)
          ? (extraPatch.characterIds as string[])
          : sd.characterIds;
        const extraPropIds = Array.isArray(extraPatch?.propIds)
          ? (extraPatch.propIds as string[])
          : sd.propIds ?? [];
        const extraLinks = Array.isArray(extraPatch?.links)
          ? (extraPatch.links as string[])
          : shot.links;
        handleUpdateShotData(
          shot,
          {
            notes: nextValue,
            characterIds: extraCharIds,
            propIds: extraPropIds,
          },
          { links: extraLinks }
        );
      }
    },
    [characters, handleUpdateShotData]
  );

  const handlePasteShotCells = useCallback(
    (patches: BreakdownCellPatch[]) => {
      const byShotId = new Map<string, WorkspaceItem<ShotItemData>>();
      const getWorking = (id: string): WorkspaceItem<ShotItemData> | null => {
        if (byShotId.has(id)) return byShotId.get(id)!;
        const found = prodShots.find((s) => s.id === id);
        if (!found) return null;
        const cloned = { ...found, data: normalizeShotData(found.data) };
        byShotId.set(id, cloned);
        return cloned;
      };

      for (const p of patches) {
        const item = getWorking(p.rowId);
        if (!item) continue;
        const d = item.data;
        if (p.columnKey === 'durationSec') {
          d.durationSec = Math.max(0, Number(p.value) || 0);
        } else if (p.columnKey === 'purpose') {
          d.purpose = p.value;
          item.title = p.value.trim() || 'Untitled shot';
        } else if (p.columnKey === 'action') {
          d.action = p.value;
        } else if (p.columnKey === 'dialogue') {
          const parsed = parseInlineDialoguePrefix(p.value, characters);
          d.dialogueLine = parsed.dialogueLine;
          if (parsed.dialogueSpeakerId) {
            d.dialogueSpeakerId = parsed.dialogueSpeakerId;
            d.dialogueSpeakerMark = parsed.dialogueSpeakerMark ?? '';
          }
        } else if (p.columnKey === 'cameraMovement') {
          d.cameraMovement = p.value;
        } else if (p.columnKey === 'lensFeel') {
          d.lensFeel = p.value;
        } else if (p.columnKey === 'notes') {
          d.notes = p.value;
        } else if (p.columnKey === 'status') {
          const match = SHOT_STATUS_OPTIONS.find(
            (o) =>
              o.value.toLowerCase() === p.value.trim().toLowerCase() ||
              o.label.toLowerCase() === p.value.trim().toLowerCase()
          );
          if (match) d.status = match.value;
        }
        item.updatedAt = Date.now();
      }

      const list = Array.from(byShotId.values());
      if (list.length > 0) {
        onUpsertItems(list, { immediate: true });
        onNotify?.('Pasted cells', `Updated ${list.length} shot row${list.length === 1 ? '' : 's'}.`);
      }
    },
    [prodShots, characters, onUpsertItems, onNotify]
  );

  // Shots Table Columns
  const shotTableColumns = useMemo<BreakdownColumnDef<WorkspaceItem<ShotItemData>>[]>(
    () => [
      {
        key: 'number',
        label: 'Shot #',
        type: 'readonly',
        defaultWeight: 8,
        minWeight: 6,
        editable: false,
        getValue: (row) => normalizeShotData(row.data).number,
        formatDisplay: (row) => {
          const sd = normalizeShotData(row.data);
          return (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (activeProduction) onOpenShotsRoom(activeProduction.id, row.id);
              }}
              title="Open full shot"
              className="text-[12px] font-medium text-[var(--text-primary)] hover:underline cursor-pointer text-left"
            >
              {sd.number}
            </button>
          );
        },
      },
      {
        key: 'durationSec',
        label: 'Time (s)',
        type: 'number',
        defaultWeight: 7,
        minWeight: 5,
        align: 'right',
        getValue: (row) => normalizeShotData(row.data).durationSec || '',
        formatDisplay: (row) => {
          const sec = normalizeShotData(row.data).durationSec;
          return sec > 0 ? `${sec}s` : <span className="text-[var(--text-muted)]">—</span>;
        },
      },
      {
        key: 'purpose',
        label: 'Purpose',
        type: 'text',
        defaultWeight: 16,
        minWeight: 9,
        placeholder: 'One sentence purpose',
        getValue: (row) => normalizeShotData(row.data).purpose,
      },
      {
        key: 'action',
        label: 'Action',
        type: 'textarea',
        defaultWeight: 24,
        minWeight: 12,
        placeholder: `Describe action (${charTrigger} character, ${propTrigger} prop)`,
        getValue: (row) => normalizeShotData(row.data).action,
        renderMentionDropdown: ({ text, cursorPos, row, applyText }) => {
          const activeMatch = findActiveMentionTrigger(
            text,
            cursorPos,
            charTrigger,
            propTrigger
          );
          if (!activeMatch) return null;
          const q = activeMatch.query.toLowerCase();
          const pool =
            activeMatch.kind === 'character'
              ? characters.filter((c) => c.title.toLowerCase().includes(q))
              : props.filter((p) => p.title.toLowerCase().includes(q));
          if (pool.length === 0) return null;
          const sd = normalizeShotData(row.data);
          return (
            <div className="absolute left-0 top-full mt-1 w-56 rounded-[6px] bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-[var(--shadow-overlay)] z-40 py-1 max-h-44 overflow-y-auto">
              <div className="px-2 py-0.5 text-[10px] text-[var(--text-muted)]">
                Link {activeMatch.kind}
              </div>
              {pool.slice(0, 8).map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    const res = insertMentionIntoTextAndLinks({
                      text,
                      match: activeMatch,
                      targetId: cand.id,
                      targetTitle: cand.title,
                      characterIds: sd.characterIds,
                      propIds: sd.propIds ?? [],
                      links: row.links,
                    });
                    applyText(res.nextText, res.nextCursor, {
                      characterIds: res.nextCharacterIds,
                      propIds: res.nextPropIds,
                      links: res.nextLinks,
                    });
                  }}
                  className="w-full text-left px-2.5 py-1 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  {cand.title}
                </button>
              ))}
            </div>
          );
        },
      },
      {
        key: 'dialogue',
        label: 'Dialogue',
        type: 'custom',
        defaultWeight: 18,
        minWeight: 10,
        getValue: (row) => formatShotDialogueDisplay(normalizeShotData(row.data), characterMap),
        formatDisplay: (row) => {
          const text = formatShotDialogueDisplay(normalizeShotData(row.data), characterMap);
          return text ? (
            <span className="whitespace-pre-wrap break-words text-[12.5px] leading-snug">
              {text}
            </span>
          ) : (
            <span className="text-[var(--text-muted)]">—</span>
          );
        },
        renderCustomEditor: ({ row, close }) => {
          const sd = normalizeShotData(row.data);
          return (
            <div className="space-y-2 p-2 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] min-w-[210px]">
              <div className="flex items-center gap-1.5">
                <select
                  value={sd.dialogueSpeakerId ?? ''}
                  onChange={(e) => {
                    const speakerId = e.target.value;
                    handleUpdateShotData(
                      row,
                      {
                        dialogueSpeakerId: speakerId,
                        characterIds:
                          speakerId && !sd.characterIds.includes(speakerId)
                            ? [...sd.characterIds, speakerId]
                            : sd.characterIds,
                      },
                      { immediate: true }
                    );
                  }}
                  className="flex-1 min-w-0 px-1.5 py-1 text-[11px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                >
                  <option value="">No speaker</option>
                  {characters.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.title}
                    </option>
                  ))}
                </select>
                <select
                  value={sd.dialogueSpeakerMark ?? ''}
                  onChange={(e) =>
                    handleUpdateShotData(
                      row,
                      { dialogueSpeakerMark: e.target.value as DialogueSpeakerMark },
                      { immediate: true }
                    )
                  }
                  className="px-1.5 py-1 text-[11px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                >
                  <option value="">Normal</option>
                  <option value="V.O.">V.O.</option>
                  <option value="O.S.">O.S.</option>
                </select>
              </div>
              <DebouncedCellInput
                multiline
                value={sd.dialogueLine}
                placeholder="Spoken dialogue line..."
                onCommit={(val) => handleUpdateShotData(row, { dialogueLine: val })}
                className="w-full px-2 py-1 text-[12px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={close}
                  className="px-2 py-0.5 text-[11px] rounded-[4px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-primary)] cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          );
        },
      },
      {
        key: 'shotType',
        label: 'Shot type',
        type: 'custom',
        defaultWeight: 13,
        minWeight: 9,
        getValue: (row) => formatShotTypeSummary(normalizeShotData(row.data)),
        formatDisplay: (row) => {
          const text = formatShotTypeSummary(normalizeShotData(row.data));
          return text ? (
            <span className="text-[12.5px] leading-snug">{text}</span>
          ) : (
            <span className="text-[var(--text-muted)]">—</span>
          );
        },
        renderCustomEditor: ({ row, close }) => {
          const sd = normalizeShotData(row.data);
          return (
            <div className="space-y-1.5 p-2 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] min-w-[180px]">
              <select
                value={sd.shotSize}
                onChange={(e) =>
                  handleUpdateShotData(row, { shotSize: e.target.value }, { immediate: true })
                }
                aria-label="Shot size"
                className="w-full px-1.5 py-1 text-[11px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
              >
                <option value="">Size...</option>
                {grammarOptions.sizes.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz}
                  </option>
                ))}
              </select>
              <select
                value={sd.cameraAngle}
                onChange={(e) =>
                  handleUpdateShotData(
                    row,
                    { cameraAngle: e.target.value },
                    { immediate: true }
                  )
                }
                aria-label="Camera angle"
                className="w-full px-1.5 py-1 text-[11px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
              >
                <option value="">Angle...</option>
                {grammarOptions.angles.map((ang) => (
                  <option key={ang} value={ang}>
                    {ang}
                  </option>
                ))}
              </select>
              <select
                value={sd.cameraMovement}
                onChange={(e) =>
                  handleUpdateShotData(
                    row,
                    { cameraMovement: e.target.value },
                    { immediate: true }
                  )
                }
                aria-label="Camera movement"
                className="w-full px-1.5 py-1 text-[11px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
              >
                <option value="">Movement...</option>
                {grammarOptions.movements.map((mv) => (
                  <option key={mv} value={mv}>
                    {mv}
                  </option>
                ))}
              </select>
              <div className="flex justify-end pt-0.5">
                <button
                  type="button"
                  onClick={close}
                  className="px-2 py-0.5 text-[11px] rounded-[4px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          );
        },
      },
      {
        key: 'characterIds',
        label: 'Characters',
        type: 'custom',
        defaultWeight: 12,
        minWeight: 8,
        getValue: (row) => {
          const validIds = new Set(characters.map((c) => c.id));
          return getEffectiveShotCharacterIds(row, validIds)
            .map((cid) => characterMap.get(cid)?.title ?? '')
            .filter(Boolean)
            .join(', ');
        },
        renderCustomEditor: ({ row, close }) => {
          const sd = normalizeShotData(row.data);
          const validIds = new Set(characters.map((c) => c.id));
          const activeSet = new Set(getEffectiveShotCharacterIds(row, validIds));
          return (
            <div className="space-y-1 p-2 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] max-h-56 overflow-y-auto min-w-[170px]">
              {characters.length === 0 ? (
                <p className="text-[11px] text-[var(--text-muted)]">
                  No Bible characters yet.
                </p>
              ) : (
                characters.map((ch) => {
                  const checked = activeSet.has(ch.id);
                  return (
                    <label
                      key={ch.id}
                      className="flex items-center gap-2 text-[12px] text-[var(--text-primary)] py-0.5 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          const nextIds = checked
                            ? sd.characterIds.filter((id) => id !== ch.id)
                            : Array.from(new Set([...sd.characterIds, ch.id]));
                          const nextLinks = checked
                            ? row.links.filter((id) => id !== ch.id)
                            : Array.from(new Set([...row.links, ch.id]));
                          handleUpdateShotData(
                            row,
                            { characterIds: nextIds },
                            { immediate: true, links: nextLinks }
                          );
                        }}
                      />
                      <span className="truncate">{ch.title}</span>
                    </label>
                  );
                })
              )}
              <div className="flex justify-end pt-1 border-t border-[var(--border-hairline)]">
                <button
                  type="button"
                  onClick={close}
                  className="px-2 py-0.5 text-[11px] rounded-[4px] border border-[var(--border-hairline)] cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          );
        },
      },
      {
        key: 'propIds',
        label: 'Props',
        type: 'custom',
        defaultWeight: 12,
        minWeight: 8,
        getValue: (row) => {
          const validIds = new Set(props.map((p) => p.id));
          return getEffectiveShotPropIds(row, validIds)
            .map((pid) => propMap.get(pid)?.title ?? '')
            .filter(Boolean)
            .join(', ');
        },
        renderCustomEditor: ({ row, close }) => {
          const sd = normalizeShotData(row.data);
          const validIds = new Set(props.map((p) => p.id));
          const activeSet = new Set(getEffectiveShotPropIds(row, validIds));
          return (
            <div className="space-y-1.5 p-2 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] max-h-60 overflow-y-auto min-w-[180px]">
              {props.length === 0 ? (
                <p className="text-[11px] text-[var(--text-muted)]">No props yet.</p>
              ) : (
                props.map((pr) => {
                  const checked = activeSet.has(pr.id);
                  return (
                    <label
                      key={pr.id}
                      className="flex items-center gap-2 text-[12px] text-[var(--text-primary)] py-0.5 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          const curProps = sd.propIds ?? [];
                          const nextIds = checked
                            ? curProps.filter((id) => id !== pr.id)
                            : Array.from(new Set([...curProps, pr.id]));
                          const nextLinks = checked
                            ? row.links.filter((id) => id !== pr.id)
                            : Array.from(new Set([...row.links, pr.id]));
                          handleUpdateShotData(
                            row,
                            { propIds: nextIds },
                            { immediate: true, links: nextLinks }
                          );
                        }}
                      />
                      <span className="truncate">{pr.title}</span>
                    </label>
                  );
                })
              )}
              <div className="flex items-center justify-between pt-1 border-t border-[var(--border-hairline)]">
                <button
                  type="button"
                  onClick={() => {
                    close();
                    setNewPropModalOpen(true);
                  }}
                  className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  + Create prop
                </button>
                <button
                  type="button"
                  onClick={close}
                  className="px-2 py-0.5 text-[11px] rounded-[4px] border border-[var(--border-hairline)] cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          );
        },
      },
      {
        key: 'cameraMovement',
        label: 'Camera movement',
        type: 'text',
        defaultWeight: 10,
        minWeight: 7,
        getValue: (row) => normalizeShotData(row.data).cameraMovement,
      },
      {
        key: 'lensFeel',
        label: 'Lens feel',
        type: 'text',
        defaultWeight: 10,
        minWeight: 7,
        getValue: (row) => normalizeShotData(row.data).lensFeel,
      },
      {
        key: 'status',
        label: 'Status',
        type: 'select',
        defaultWeight: 10,
        minWeight: 7,
        selectOptions: SHOT_STATUS_OPTIONS,
        getValue: (row) => normalizeShotData(row.data).status,
        formatDisplay: (row) => getShotStatusLabel(normalizeShotData(row.data).status),
      },
      {
        key: 'takesCount',
        label: 'Takes',
        type: 'readonly',
        defaultWeight: 6,
        minWeight: 5,
        align: 'right',
        editable: false,
        getValue: (row) => (takesByShot.get(row.id) ?? []).length,
      },
      {
        key: 'creditsSpent',
        label: 'Credits spent',
        type: 'readonly',
        defaultWeight: 8,
        minWeight: 6,
        align: 'right',
        editable: false,
        getValue: (row) =>
          (takesByShot.get(row.id) ?? []).reduce(
            (sum, t) => sum + (normalizeTakeData(t.data).creditsSpent || 0),
            0
          ),
      },
      {
        key: 'thumbnail',
        label: 'Thumbnail',
        type: 'readonly',
        defaultWeight: 8,
        minWeight: 6,
        editable: false,
        getValue: () => '',
        formatDisplay: (row) => {
          const sd = normalizeShotData(row.data);
          const list = takesByShot.get(row.id) ?? [];
          const selected = sd.selectedTakeId
            ? list.find((t) => t.id === sd.selectedTakeId)
            : list.find((t) => Boolean(normalizeTakeData(t.data).thumbnailFileId));
          const fileId = selected
            ? normalizeTakeData(selected.data).thumbnailFileId
            : '';
          if (!fileId) {
            return <span className="text-[var(--text-muted)]">—</span>;
          }
          return (
            <BlobAwareImage
              value={fileId}
              alt={sd.number}
              className="w-10 h-7 object-cover rounded-[3px] border border-[var(--border-hairline)]"
            />
          );
        },
      },
      {
        key: 'notes',
        label: 'Notes',
        type: 'textarea',
        defaultWeight: 14,
        minWeight: 8,
        getValue: (row) => normalizeShotData(row.data).notes,
      },
    ],
    [
      activeProduction,
      charTrigger,
      propTrigger,
      characters,
      characterMap,
      props,
      propMap,
      grammarOptions,
      takesByShot,
      handleUpdateShotData,
      onOpenShotsRoom,
    ]
  );

  // Scene Groups for Shots Table
  const shotTableGroups = useMemo<BreakdownTableGroup<WorkspaceItem<ShotItemData>>[]>(() => {
    const groups: BreakdownTableGroup<WorkspaceItem<ShotItemData>>[] = prodScenes.map(
      (sc) => {
        const scData = normalizeSceneData(sc.data);
        return {
          id: sc.id,
          title: `S${pad2(scData.number)} ${sc.title}`,
          rows: prodShots.filter(
            (sh) => normalizeShotData(sh.data).sceneId === sc.id
          ),
        };
      }
    );
    const validSceneIds = new Set(prodScenes.map((s) => s.id));
    const ungrouped = prodShots.filter((sh) => {
      const sid = normalizeShotData(sh.data).sceneId;
      return !sid || !validSceneIds.has(sid);
    });
    if (ungrouped.length > 0) {
      groups.push({
        id: '__ungrouped__',
        title: 'Unassigned scene',
        rows: ungrouped,
      });
    }
    return groups;
  }, [prodScenes, prodShots]);

  const getShotRowActions = useCallback(
    (row: WorkspaceItem<ShotItemData>): BreakdownRowMenuAction<WorkspaceItem<ShotItemData>>[] => {
      const sd = normalizeShotData(row.data);
      const bucket = prodShots.filter(
        (sh) => normalizeShotData(sh.data).sceneId === sd.sceneId
      );
      const idx = bucket.findIndex((sh) => sh.id === row.id);
      const aboveShot = idx > 0 ? bucket[idx - 1] : null;
      const nextShot = idx >= 0 && idx < bucket.length - 1 ? bucket[idx + 1] : null;

      return [
        {
          id: 'open-full',
          label: 'Open full shot',
          onSelect: (r) => {
            if (activeProduction) onOpenShotsRoom(activeProduction.id, r.id);
          },
        },
        {
          id: 'fill-down',
          label: 'Fill down from above',
          disabled: () => !aboveShot,
          onSelect: (r) => {
            if (!aboveShot) return;
            const prevD = normalizeShotData(aboveShot.data);
            handleUpdateShotData(
              r,
              {
                shotSize: prevD.shotSize,
                cameraAngle: prevD.cameraAngle,
                cameraMovement: prevD.cameraMovement,
                lensFeel: prevD.lensFeel,
                characterIds: [...prevD.characterIds],
                propIds: [...(prevD.propIds ?? [])],
              },
              {
                immediate: true,
                links: Array.from(new Set([...r.links, ...aboveShot.links])),
              }
            );
          },
        },
        {
          id: 'duplicate',
          label: 'Duplicate',
          onSelect: (r) => {
            const copy = onDuplicateItem(r) as WorkspaceItem<ShotItemData>;
            const renumbered = computeRenumberedShots(
              prodScenes,
              [...prodShots.filter((s) => s.id !== copy.id), copy],
              numberingStyle
            );
            if (renumbered.length > 0) {
              onUpsertItems(renumbered, { immediate: true });
            }
          },
        },
        {
          id: 'split',
          label: 'Split row...',
          onSelect: (r) => {
            setSplitTargetShot(r);
            const curDur = normalizeShotData(r.data).durationSec;
            setSplitTimeInput(curDur > 1 ? String(Number((curDur / 2).toFixed(1))) : '2');
          },
        },
        {
          id: 'merge-next',
          label: 'Merge with next',
          disabled: () => !nextShot,
          onSelect: (r) => {
            if (!nextShot) return;
            const { updatedShots, archivedShot } = mergeWithNextShot({
              shot: r,
              nextShot,
              scenes: prodScenes,
              prodShots,
              numberingStyle,
            });
            onUpsertItems([...updatedShots, archivedShot], { immediate: true });
            onNotify?.('Shots merged', `Merged into ${normalizeShotData(r.data).number}.`);
          },
        },
        {
          id: 'archive',
          label: 'Archive shot',
          onSelect: (r) => onArchiveItem(r.id),
        },
      ];
    },
    [
      activeProduction,
      prodShots,
      prodScenes,
      numberingStyle,
      onOpenShotsRoom,
      handleUpdateShotData,
      onDuplicateItem,
      onUpsertItems,
      onNotify,
      onArchiveItem,
    ]
  );

  // Screenplay -> Shots confirmation
  const selectedScript = useMemo(
    () => screenplays.find((sp) => sp.id === selectedScriptId) ?? null,
    [screenplays, selectedScriptId]
  );

  const scriptDraftPreview = useMemo(() => {
    if (!selectedScript) return [];
    const maxScNum = prodScenes.reduce(
      (m, sc) => Math.max(m, normalizeSceneData(sc.data).number),
      0
    );
    return parseScreenplayToShotDrafts(selectedScript.body, characters, maxScNum);
  }, [selectedScript, prodScenes, characters]);

  const handleConfirmGenerateFromScript = () => {
    if (!activeProduction || scriptDraftPreview.length === 0) return;
    const newScenes: WorkspaceItem<SceneItemData>[] = [];
    const newShots: WorkspaceItem<ShotItemData>[] = [];

    for (const draftSc of scriptDraftPreview) {
      const scItem = createBlankSceneItem(
        activeProduction.id,
        draftSc.title,
        draftSc.sceneNumber
      );
      const matchedLoc = draftSc.locationName
        ? locations.find(
            (l) => l.title.trim().toLowerCase() === draftSc.locationName.trim().toLowerCase()
          )
        : undefined;
      scItem.data = normalizeSceneData({
        ...scItem.data,
        timeOfDay: draftSc.timeOfDay,
        locationId: matchedLoc?.id ?? '',
      });
      if (matchedLoc) scItem.links.push(matchedLoc.id);
      newScenes.push(scItem);

      draftSc.shots.forEach((dShot, idx) => {
        const shItem = createBlankShotItem({
          productionId: activeProduction.id,
          sceneId: scItem.id,
          purpose: dShot.purpose,
          order: idx,
          number: 'S01.1',
        });
        shItem.links = Array.from(
          new Set([
            activeProduction.id,
            ...dShot.characterIds,
            ...(matchedLoc ? [matchedLoc.id] : []),
          ])
        );
        shItem.data = normalizeShotData({
          ...shItem.data,
          action: dShot.action,
          dialogueLine: dShot.dialogueLine,
          dialogueSpeakerId: dShot.dialogueSpeakerId,
          dialogueSpeakerMark: dShot.dialogueSpeakerMark,
          durationSec: dShot.durationSec,
          characterIds: dShot.characterIds,
          locationId: matchedLoc?.id ?? '',
        });
        newShots.push(shItem);
      });
    }

    const allScenes = [...prodScenes, ...newScenes];
    const allShots = [...prodShots, ...newShots];
    const renumbered = computeRenumberedShots(
      allScenes,
      allShots,
      numberingStyle
    );
    const updatedMap = new Map<string, WorkspaceItem>();
    for (const s of newScenes) updatedMap.set(s.id, s);
    for (const sh of newShots) updatedMap.set(sh.id, sh);
    for (const r of renumbered) updatedMap.set(r.id, r);

    onUpsertItems(Array.from(updatedMap.values()), { immediate: true });
    setScriptModalOpen(false);
    onNotify?.(
      'Shots created',
      `Added ${newScenes.length} scene${newScenes.length === 1 ? '' : 's'} and ${newShots.length} shot${newShots.length === 1 ? '' : 's'} from script.`
    );
  };

  // --- Character Matrix Helpers ---
  const activeMatrixScene = useMemo(
    () => prodScenes.find((s) => s.id === selectedMatrixSceneId) ?? prodScenes[0] ?? null,
    [prodScenes, selectedMatrixSceneId]
  );
  const prevMatrixScene = useMemo(
    () =>
      activeMatrixScene
        ? getPreviousSceneForProduction(prodScenes, activeMatrixScene.id)
        : null,
    [prodScenes, activeMatrixScene]
  );

  const validCharacterIds = useMemo(
    () => new Set(characters.map((c) => c.id)),
    [characters]
  );
  const activeMatrixSceneCharSet = useMemo(
    () =>
      activeMatrixScene
        ? getSceneCharacterIds(activeMatrixScene.id, prodShots, validCharacterIds)
        : new Set<string>(),
    [activeMatrixScene, prodShots, validCharacterIds]
  );

  const pagedCharacters = useMemo(() => {
    const start = Math.min(charPageOffset, Math.max(0, characters.length - 6));
    return characters.slice(start, start + 6);
  }, [characters, charPageOffset]);

  const handleSaveMatrixSceneAttr = useCallback(
    (
      scene: WorkspaceItem<SceneItemData>,
      charId: string,
      attrKey: string,
      val: string,
      immediate = false
    ) => {
      const scData = normalizeSceneData(scene.data);
      const existingCharMap = { ...(scData.characterStates?.[charId] ?? {}) };
      existingCharMap[attrKey] = val;
      onUpsertItem(
        {
          ...scene,
          updatedAt: Date.now(),
          data: normalizeSceneData({
            ...scData,
            characterStates: {
              ...(scData.characterStates ?? {}),
              [charId]: existingCharMap,
            },
          }),
        },
        { immediate }
      );
    },
    [onUpsertItem]
  );

  const handleSaveMatrixCharProfileAttr = useCallback(
    (
      char: WorkspaceItem<CharacterItemData>,
      def: BreakdownAttributeDef,
      val: string,
      immediate = false
    ) => {
      const nextData = setCharacterAttributeData(char, def, val);
      onUpsertItem(
        {
          ...char,
          updatedAt: Date.now(),
          data: nextData,
        },
        { immediate }
      );
    },
    [onUpsertItem]
  );

  const handleAddCharToScene = useCallback(
    (charId: string, sceneId: string) => {
      if (!activeProduction) return;
      const firstShot = prodShots.find(
        (sh) => normalizeShotData(sh.data).sceneId === sceneId
      );
      if (firstShot) {
        const sd = normalizeShotData(firstShot.data);
        handleUpdateShotData(
          firstShot,
          { characterIds: Array.from(new Set([...sd.characterIds, charId])) },
          {
            immediate: true,
            links: Array.from(new Set([...firstShot.links, charId])),
          }
        );
      } else {
        const charName = characterMap.get(charId)?.title ?? 'Character';
        const newShot = createBlankShotItem({
          productionId: activeProduction.id,
          sceneId,
          purpose: `${charName} beat`,
          order: 0,
          number: 'S01.1',
        });
        newShot.links = [activeProduction.id, charId];
        newShot.data.characterIds = [charId];
        const renumbered = computeRenumberedShots(
          prodScenes,
          [...prodShots, newShot],
          numberingStyle
        );
        const map = new Map(renumbered.map((r) => [r.id, r]));
        map.set(newShot.id, map.get(newShot.id) ?? newShot);
        onUpsertItems(Array.from(map.values()), { immediate: true });
      }
    },
    [
      activeProduction,
      prodShots,
      prodScenes,
      characterMap,
      numberingStyle,
      handleUpdateShotData,
      onUpsertItems,
    ]
  );

  // Combined grouped schema rows for Matrix display
  const groupedMatrixRows = useMemo(() => {
    const allRows: BreakdownAttributeDef[] = [
      ...schema.sceneRows,
      ...schema.profileRows,
    ];
    const groupsOrder: string[] = [];
    const byGroup = new Map<string, BreakdownAttributeDef[]>();
    for (const row of allRows) {
      if (!byGroup.has(row.group)) {
        groupsOrder.push(row.group);
        byGroup.set(row.group, []);
      }
      byGroup.get(row.group)!.push(row);
    }
    return groupsOrder.map((g) => ({
      group: g,
      rows: byGroup.get(g)!,
    }));
  }, [schema]);

  // --- Props Table Columns ---
  const propTableColumns = useMemo<BreakdownColumnDef<WorkspaceItem<PropItemData>>[]>(
    () => [
      {
        key: 'title',
        label: 'Prop',
        type: 'text',
        defaultWeight: 18,
        minWeight: 10,
        getValue: (row) => row.title,
        formatDisplay: (row) => (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelectPropId(row.id);
            }}
            className="text-left font-medium text-[var(--text-primary)] hover:underline cursor-pointer"
          >
            {row.title}
          </button>
        ),
      },
      {
        key: 'category',
        label: 'Category',
        type: 'select',
        defaultWeight: 12,
        minWeight: 8,
        selectOptions: PROP_CATEGORIES.map((c) => ({
          value: c,
          label: c.charAt(0).toUpperCase() + c.slice(1),
        })),
        getValue: (row) => normalizePropData(row.data).category,
      },
      {
        key: 'description',
        label: 'Description',
        type: 'textarea',
        defaultWeight: 25,
        minWeight: 12,
        getValue: (row) => normalizePropData(row.data).description,
      },
      {
        key: 'ownerCharacterId',
        label: 'Owner',
        type: 'select',
        defaultWeight: 14,
        minWeight: 8,
        selectOptions: [
          { value: '', label: 'Shared / none' },
          ...characters.map((ch) => ({ value: ch.id, label: ch.title })),
        ],
        getValue: (row) => normalizePropData(row.data).ownerCharacterId,
        formatDisplay: (row) => {
          const oid = normalizePropData(row.data).ownerCharacterId;
          return oid ? (
            characterMap.get(oid)?.title ?? 'Unknown'
          ) : (
            <span className="text-[var(--text-muted)]">—</span>
          );
        },
      },
      {
        key: 'status',
        label: 'Status',
        type: 'select',
        defaultWeight: 10,
        minWeight: 7,
        selectOptions: PROP_STATUSES.map((s) => ({ value: s, label: s })),
        getValue: (row) => normalizePropData(row.data).status,
      },
      {
        key: 'appearsIn',
        label: 'Appears in',
        type: 'readonly',
        defaultWeight: 12,
        minWeight: 8,
        editable: false,
        getValue: (row) => getPropAppearsInShots(row.id, activeItems).length,
        formatDisplay: (row) => {
          const shotsList = getPropAppearsInShots(row.id, activeItems);
          const isOpen = appearsPopoverPropId === row.id;
          return (
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() =>
                  setAppearsPopoverPropId((prev) =>
                    prev === row.id ? null : row.id
                  )
                }
                className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
              >
                {shotsList.length} {shotsList.length === 1 ? 'shot' : 'shots'}
              </button>
              {isOpen && (
                <div className="absolute left-0 top-full mt-1 w-56 rounded-[6px] bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-[var(--shadow-overlay)] z-30 p-2 space-y-1 max-h-52 overflow-y-auto">
                  {shotsList.length === 0 ? (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Not in any shots yet.
                    </p>
                  ) : (
                    shotsList.map((sh) => {
                      const sd = normalizeShotData(sh.data);
                      return (
                        <button
                          key={sh.id}
                          type="button"
                          onClick={() => {
                            setAppearsPopoverPropId(null);
                            if (activeProduction && sd.productionId === activeProduction.id) {
                              onChangeTab('shots');
                              onFocusRowId(sh.id);
                            } else {
                              onOpenLinkedItem(sh);
                            }
                          }}
                          className="w-full text-left px-2 py-1 rounded-[4px] hover:bg-[var(--bg-subtle)] text-[12px] text-[var(--text-primary)] cursor-pointer truncate"
                        >
                          {sd.number} — {sd.purpose || sh.title}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          );
        },
      },
      {
        key: 'thumbnail',
        label: 'Thumbnail',
        type: 'readonly',
        defaultWeight: 9,
        minWeight: 6,
        editable: false,
        getValue: () => '',
        formatDisplay: (row) => {
          const pd = normalizePropData(row.data);
          const img = pd.images[0];
          if (!img) return <span className="text-[var(--text-muted)]">—</span>;
          return (
            <BlobAwareImage
              value={img.fileId}
              alt={row.title}
              className="w-10 h-7 object-cover rounded-[3px] border border-[var(--border-hairline)]"
            />
          );
        },
      },
    ],
    [
      activeItems,
      activeProduction,
      appearsPopoverPropId,
      characterMap,
      characters,
      onChangeTab,
      onFocusRowId,
      onOpenLinkedItem,
      onSelectPropId,
    ]
  );

  // --- Scenes Table Columns ---
  const sceneTableColumns = useMemo<BreakdownColumnDef<WorkspaceItem<SceneItemData>>[]>(
    () => [
      {
        key: 'number',
        label: 'Scene #',
        type: 'number',
        defaultWeight: 8,
        minWeight: 6,
        getValue: (row) => normalizeSceneData(row.data).number,
        formatDisplay: (row) => `S${pad2(normalizeSceneData(row.data).number)}`,
      },
      {
        key: 'title',
        label: 'Title',
        type: 'text',
        defaultWeight: 20,
        minWeight: 10,
        getValue: (row) => row.title,
      },
      {
        key: 'locationId',
        label: 'Location',
        type: 'select',
        defaultWeight: 16,
        minWeight: 9,
        selectOptions: [
          { value: '', label: 'None' },
          ...locations.map((loc) => ({ value: loc.id, label: loc.title })),
        ],
        getValue: (row) => normalizeSceneData(row.data).locationId,
        formatDisplay: (row) => {
          const lid = normalizeSceneData(row.data).locationId;
          return lid ? (
            locationMap.get(lid)?.title ?? 'Unknown'
          ) : (
            <span className="text-[var(--text-muted)]">—</span>
          );
        },
      },
      {
        key: 'timeOfDay',
        label: 'Time of day',
        type: 'text',
        defaultWeight: 12,
        minWeight: 8,
        getValue: (row) => normalizeSceneData(row.data).timeOfDay,
      },
      {
        key: 'summary',
        label: 'Summary',
        type: 'textarea',
        defaultWeight: 22,
        minWeight: 12,
        getValue: (row) => normalizeSceneData(row.data).summary,
      },
      {
        key: 'targetDurationSec',
        label: 'Target (s)',
        type: 'number',
        defaultWeight: 8,
        minWeight: 6,
        align: 'right',
        getValue: (row) => normalizeSceneData(row.data).targetDurationSec ?? '',
      },
      {
        key: 'runtime',
        label: 'Runtime',
        type: 'readonly',
        defaultWeight: 7,
        minWeight: 5,
        align: 'right',
        editable: false,
        getValue: (row) => {
          const total = prodShots
            .filter((sh) => normalizeShotData(sh.data).sceneId === row.id)
            .reduce((s, sh) => s + (normalizeShotData(sh.data).durationSec || 0), 0);
          return formatRuntimeSeconds(total);
        },
      },
      {
        key: 'shotsCount',
        label: 'Shots',
        type: 'readonly',
        defaultWeight: 7,
        minWeight: 5,
        align: 'right',
        editable: false,
        getValue: (row) =>
          prodShots.filter((sh) => normalizeShotData(sh.data).sceneId === row.id)
            .length,
      },
    ],
    [locations, locationMap, prodShots]
  );

  if (!activeProduction || !prodData) {
    return (
      <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 py-12 text-center space-y-4">
        <h1 className="text-[20px] font-medium text-[var(--text-primary)]">
          Breakdown
        </h1>
        <p className="text-[13px] text-[var(--text-secondary)] max-w-md mx-auto">
          Create or select a Production in Pipelines first so your shots, scenes,
          character states, and props live together in one breakdown.
        </p>
        <button
          type="button"
          onClick={onOpenPipelinesList}
          className="px-3.5 py-1.5 rounded-[6px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[13px] font-medium cursor-pointer"
        >
          Go to Pipelines
        </button>
      </div>
    );
  }

  const totalShotSeconds = prodShots.reduce(
    (acc, sh) => acc + (normalizeShotData(sh.data).durationSec || 0),
    0
  );
  const approvedShotsCount = prodShots.filter(
    (sh) => normalizeShotData(sh.data).status === 'approved'
  ).length;
  const slugName = (activeProduction.title || 'production')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const pagedPropScenes = prodScenes.slice(
    Math.min(propScenePageOffset, Math.max(0, prodScenes.length - 6)),
    Math.min(propScenePageOffset, Math.max(0, prodScenes.length - 6)) + 6
  );

  return (
    <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-5 min-w-0">
      {/* Header */}
      <header className="space-y-3 pb-3 border-b border-[var(--border-hairline)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <h1 className="text-[20px] font-medium text-[var(--text-primary)]">
              Breakdown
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
              onClick={() => onOpenShotsRoom(activeProduction.id, null)}
              className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4 cursor-pointer"
            >
              Open Shots
            </button>
            <button
              type="button"
              onClick={() => onOpenProduction(activeProduction.id)}
              className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4 cursor-pointer"
            >
              Production
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setChecksOpen((v) => !v)}
              className={`px-2.5 py-1.5 rounded-[6px] border text-[12px] cursor-pointer ${
                checksOpen
                  ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                  : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-primary)]'
              }`}
            >
              Table check ({checkIssues.length})
            </button>

            {(activeTab === 'shots' || activeTab === 'characters') && (
              <button
                type="button"
                onClick={() =>
                  triggerLandscapePrint(
                    activeTab === 'characters' ? 'characters' : 'shots'
                  )
                }
                className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Print</span>
              </button>
            )}

            {activeTab === 'shots' && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    triggerTextDownload(
                      `${slugName}-breakdown.csv`,
                      exportBreakdownShotsCsv({
                        visibleColumnKeys,
                        scenes: prodScenes,
                        shots: prodShots,
                        takes: prodTakes,
                        characters,
                        props,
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
                    triggerTextDownload(
                      `${slugName}-breakdown.md`,
                      exportBreakdownShotsMarkdown({
                        productionTitle: activeProduction.title,
                        visibleColumnKeys,
                        scenes: prodScenes,
                        shots: prodShots,
                        takes: prodTakes,
                        characters,
                        props,
                      }),
                      'text/markdown;charset=utf-8'
                    )
                  }
                  className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>Markdown</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Sub-tabs */}
        <nav className="flex flex-wrap items-center gap-4 pt-1 text-[13px]">
          {(
            [
              { id: 'shots', label: `Shots (${prodShots.length})` },
              { id: 'characters', label: `Characters (${characters.length})` },
              { id: 'props', label: `Props (${props.length})` },
              { id: 'scenes', label: `Scenes (${prodScenes.length})` },
            ] as { id: BreakdownTabId; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                onChangeTab(t.id);
                if (t.id !== 'props') onSelectPropId(null);
              }}
              className={`pb-1.5 border-b-2 transition-colors cursor-pointer ${
                activeTab === t.id
                  ? 'border-[var(--text-primary)] text-[var(--text-primary)] font-medium'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      {/* Collapsible Table Check Panel */}
      {checksOpen && (
        <section className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[12px] font-medium text-[var(--text-primary)]">
              Table check ({checkIssues.length} {checkIssues.length === 1 ? 'note' : 'notes'})
            </h2>
            <button
              type="button"
              onClick={() => setChecksOpen(false)}
              className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Close
            </button>
          </div>
          {checkIssues.length === 0 ? (
            <p className="text-[12px] text-[var(--text-secondary)]">
              Everything looks consistent across speakers, props, dialogue timing, clip limits, and scene runtimes.
            </p>
          ) : (
            <ul className="space-y-1 max-h-56 overflow-y-auto">
              {checkIssues.map((iss: BreakdownCheckIssue) => (
                <li key={iss.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (iss.tab === 'props') {
                        onChangeTab('props');
                        onSelectPropId(iss.targetId);
                      } else if (iss.tab === 'scenes') {
                        onChangeTab('scenes');
                        onFocusRowId(iss.targetId);
                      } else {
                        onChangeTab('shots');
                        onFocusRowId(iss.targetId);
                      }
                    }}
                    className="w-full text-left px-2 py-1 rounded-[4px] hover:bg-[var(--bg-subtle)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                  >
                    {iss.message}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* TAB 1: SHOTS */}
      {activeTab === 'shots' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleAddScene()}
                className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-card)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Add scene</span>
              </button>
              <button
                type="button"
                onClick={() => setScriptModalOpen(true)}
                className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-card)] text-[12px] text-[var(--text-primary)] cursor-pointer"
              >
                Make shots from script
              </button>
            </div>

            <div className="flex items-center gap-2 text-[12px]">
              <label
                htmlFor="bd-shot-style"
                className="text-[var(--text-secondary)]"
              >
                Shot numbers
              </label>
              <select
                id="bd-shot-style"
                value={numberingStyle}
                onChange={(e) =>
                  handleShotNumberStyleChange(
                    e.target.value as BreakdownShotNumberStyle
                  )
                }
                className="px-2 py-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] text-[12px]"
              >
                <option value="S01.1">S01.1</option>
                <option value="1A">1A</option>
                <option value="plain">1, 2, 3</option>
                <option value="legacy">S01 SH01</option>
              </select>
            </div>
          </div>

          <BreakdownTable
            groups={shotTableGroups}
            columns={shotTableColumns}
            visibleColumnKeys={visibleColumnKeys}
            onChangeVisibleColumns={(nextKeys) => {
              setVisibleColumnKeys(nextKeys);
              setActiveViewId(null);
            }}
            columnViews={columnViews}
            activeViewId={activeViewId}
            onSelectColumnView={(view) => {
              setActiveViewId(view.id);
              setVisibleColumnKeys(view.columns);
            }}
            onSaveColumnView={(name, cols) => {
              const newView: BreakdownColumnViewPreset = {
                id: `bdview-${Date.now().toString(36)}`,
                name,
                columns: cols,
                builtIn: false,
              };
              onUpdateAppearance({
                breakdownColumnViews: [...columnViews, newView],
              });
              setActiveViewId(newView.id);
            }}
            onRenameColumnView={(viewId, name) => {
              onUpdateAppearance({
                breakdownColumnViews: columnViews.map((v) =>
                  v.id === viewId ? { ...v, name } : v
                ),
              });
            }}
            onDeleteColumnView={(viewId) => {
              onUpdateAppearance({
                breakdownColumnViews: columnViews.filter((v) => v.id !== viewId),
              });
              if (activeViewId === viewId) setActiveViewId(null);
            }}
            focusedRowId={focusedRowId}
            onCommitCell={handleCommitShotCell}
            onPasteCells={handlePasteShotCells}
            onReorderRow={handleReorderShotRow}
            getRowActions={getShotRowActions}
            onAddRowToGroup={(groupId) => {
              if (groupId === '__ungrouped__' && prodScenes[0]) {
                handleAddShotToScene(prodScenes[0].id);
              } else if (groupId !== '__ungrouped__') {
                handleAddShotToScene(groupId);
              }
            }}
            addRowLabel="Add shot"
            renderGroupHeader={(group, isCollapsed, toggle) => {
              const sc = sceneMap.get(group.id);
              const scTotalSec = group.rows.reduce(
                (sum, r) => sum + (normalizeShotData(r.data).durationSec || 0),
                0
              );
              if (!sc) {
                return (
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <button
                      type="button"
                      onClick={toggle}
                      className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)] cursor-pointer"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                      )}
                      <span>{group.title}</span>
                    </button>
                    <span className="text-[var(--text-secondary)]">
                      {formatRuntimeSeconds(scTotalSec)}
                    </span>
                  </div>
                );
              }
              const scData = normalizeSceneData(sc.data);
              return (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={toggle}
                      aria-label={isCollapsed ? 'Expand scene' : 'Collapse scene'}
                      className="p-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                      )}
                    </button>
                    <span className="font-medium text-[var(--text-primary)]">
                      S{pad2(scData.number)}
                    </span>
                    <DebouncedCellInput
                      value={sc.title}
                      placeholder="Scene title"
                      onCommit={(val, immediate) =>
                        onUpsertItem(
                          {
                            ...sc,
                            title: val.trim() || `Scene ${scData.number}`,
                            updatedAt: Date.now(),
                          },
                          { immediate }
                        )
                      }
                      className="px-1.5 py-0.5 text-[12px] font-medium rounded-[4px] border border-transparent hover:border-[var(--border-hairline)] focus:border-[var(--border-strong)] bg-transparent focus:bg-[var(--bg-card)] text-[var(--text-primary)] w-44 max-w-full"
                    />
                    <select
                      value={scData.locationId}
                      onChange={(e) =>
                        onUpsertItem(
                          {
                            ...sc,
                            updatedAt: Date.now(),
                            data: normalizeSceneData({
                              ...scData,
                              locationId: e.target.value,
                            }),
                          },
                          { immediate: true }
                        )
                      }
                      aria-label="Scene location"
                      className="px-1.5 py-0.5 text-[11px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]"
                    >
                      <option value="">Location...</option>
                      {locations.map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          {loc.title}
                        </option>
                      ))}
                    </select>
                    <select
                      value={scData.timeOfDay}
                      onChange={(e) =>
                        onUpsertItem(
                          {
                            ...sc,
                            updatedAt: Date.now(),
                            data: normalizeSceneData({
                              ...scData,
                              timeOfDay: e.target.value,
                            }),
                          },
                          { immediate: true }
                        )
                      }
                      aria-label="Scene time of day"
                      className="px-1.5 py-0.5 text-[11px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]"
                    >
                      <option value="">Time of day...</option>
                      {TIME_OF_DAY_OPTIONS.map((tod) => (
                        <option key={tod} value={tod}>
                          {tod}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="text-[12px] text-[var(--text-secondary)] shrink-0">
                    {formatRuntimeSeconds(scTotalSec)} ({group.rows.length}{' '}
                    {group.rows.length === 1 ? 'shot' : 'shots'})
                  </div>
                </div>
              );
            }}
            renderBulkBarActions={(selectedIds, clearSelection) => (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const statusVal = e.target.value as ShotStatus;
                    if (!statusVal) return;
                    const batch = prodShots
                      .filter((s) => selectedIds.includes(s.id))
                      .map((s) => ({
                        ...s,
                        updatedAt: Date.now(),
                        data: normalizeShotData({ ...s.data, status: statusVal }),
                      }));
                    if (batch.length > 0) {
                      onUpsertItems(batch, { immediate: true });
                    }
                    e.target.value = '';
                  }}
                  className="px-2 py-0.5 text-[11px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                >
                  <option value="">Set status...</option>
                  {SHOT_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const charId = e.target.value;
                    if (!charId) return;
                    const batch = prodShots
                      .filter((s) => selectedIds.includes(s.id))
                      .map((s) => {
                        const sd = normalizeShotData(s.data);
                        return {
                          ...s,
                          links: Array.from(new Set([...s.links, charId])),
                          updatedAt: Date.now(),
                          data: normalizeShotData({
                            ...sd,
                            characterIds: Array.from(
                              new Set([...sd.characterIds, charId])
                            ),
                          }),
                        };
                      });
                    if (batch.length > 0) {
                      onUpsertItems(batch, { immediate: true });
                    }
                    e.target.value = '';
                  }}
                  className="px-2 py-0.5 text-[11px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                >
                  <option value="">Add character...</option>
                  {characters.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.title}
                    </option>
                  ))}
                </select>
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const propId = e.target.value;
                    if (!propId) return;
                    const batch = prodShots
                      .filter((s) => selectedIds.includes(s.id))
                      .map((s) => {
                        const sd = normalizeShotData(s.data);
                        return {
                          ...s,
                          links: Array.from(new Set([...s.links, propId])),
                          updatedAt: Date.now(),
                          data: normalizeShotData({
                            ...sd,
                            propIds: Array.from(
                              new Set([...(sd.propIds ?? []), propId])
                            ),
                          }),
                        };
                      });
                    if (batch.length > 0) {
                      onUpsertItems(batch, { immediate: true });
                    }
                    e.target.value = '';
                  }}
                  className="px-2 py-0.5 text-[11px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                >
                  <option value="">Add prop...</option>
                  {props.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const now = Date.now();
                    const archived = prodShots
                      .filter((s) => selectedIds.includes(s.id))
                      .map((s) => ({ ...s, archivedAt: now, updatedAt: now }));
                    if (archived.length > 0) {
                      onUpsertItems(archived, { immediate: true });
                    }
                    clearSelection();
                  }}
                  className="px-2 py-0.5 text-[11px] rounded-[4px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] cursor-pointer"
                >
                  Archive
                </button>
              </div>
            )}
            renderFooter={(rows) => (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {rows.length} {rows.length === 1 ? 'shot' : 'shots'} ·{' '}
                  {approvedShotsCount} approved
                </span>
                <span>
                  Total runtime:{' '}
                  <strong className="font-medium text-[var(--text-primary)]">
                    {formatShotBoardRuntimeLabel(
                      totalShotSeconds,
                      prodData.targetRuntime
                    )}
                  </strong>
                </span>
              </div>
            )}
            emptyState={
              <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-8 text-center space-y-3">
                <p className="text-[13px] text-[var(--text-secondary)]">
                  No scenes or shots in this production yet.
                </p>
                <div className="flex justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleAddScene('Scene 1')}
                    className="px-3 py-1.5 rounded-[6px] border border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                  >
                    Add first scene
                  </button>
                  {screenplays.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setScriptModalOpen(true)}
                      className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                    >
                      Make shots from script
                    </button>
                  )}
                </div>
              </div>
            }
          />
        </section>
      )}

      {/* TAB 2: CHARACTERS MATRIX */}
      {activeTab === 'characters' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] overflow-hidden text-[12px]">
                <button
                  type="button"
                  onClick={() => setCharMatrixMode('scene')}
                  className={`px-2.5 py-1 cursor-pointer ${
                    charMatrixMode === 'scene'
                      ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Scene matrix
                </button>
                <button
                  type="button"
                  onClick={() => setCharMatrixMode('character')}
                  className={`px-2.5 py-1 border-l border-[var(--border-hairline)] cursor-pointer ${
                    charMatrixMode === 'character'
                      ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  By character
                </button>
              </div>

              {charMatrixMode === 'scene' && prodScenes.length > 0 && (
                <select
                  value={activeMatrixScene?.id ?? ''}
                  onChange={(e) => setSelectedMatrixSceneId(e.target.value)}
                  aria-label="Matrix scene"
                  className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[12px] text-[var(--text-primary)]"
                >
                  {prodScenes.map((sc) => {
                    const d = normalizeSceneData(sc.data);
                    return (
                      <option key={sc.id} value={sc.id}>
                        S{pad2(d.number)} — {sc.title}
                      </option>
                    );
                  })}
                </select>
              )}

              {charMatrixMode === 'character' && characters.length > 0 && (
                <select
                  value={selectedSingleCharId}
                  onChange={(e) => setSelectedSingleCharId(e.target.value)}
                  aria-label="Select character"
                  className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[12px] text-[var(--text-primary)]"
                >
                  {characters.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              {charMatrixMode === 'scene' && characters.length > 6 && (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={charPageOffset === 0}
                    onClick={() => setCharPageOffset((p) => Math.max(0, p - 6))}
                    className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] disabled:opacity-35 cursor-pointer"
                  >
                    Prev 6
                  </button>
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    {charPageOffset + 1}–{Math.min(characters.length, charPageOffset + 6)} of{' '}
                    {characters.length}
                  </span>
                  <button
                    type="button"
                    disabled={charPageOffset + 6 >= characters.length}
                    onClick={() =>
                      setCharPageOffset((p) =>
                        Math.min(Math.max(0, characters.length - 6), p + 6)
                      )
                    }
                    className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] disabled:opacity-35 cursor-pointer"
                  >
                    Next 6
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => setEditSchemaOpen((v) => !v)}
                className={`px-2.5 py-1 rounded-[6px] border text-[12px] cursor-pointer ${
                  editSchemaOpen
                    ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] font-medium'
                    : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                }`}
              >
                Edit rows & groups
              </button>
            </div>
          </div>

          {/* Schema Editor Drawer */}
          {editSchemaOpen && (
            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 p-3 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[12px] font-medium text-[var(--text-primary)]">
                  Character matrix rows & groups (saved for {activeProduction.title})
                </h3>
                <button
                  type="button"
                  onClick={() => setEditSchemaOpen(false)}
                  className="text-[11px] text-[var(--text-secondary)] cursor-pointer"
                >
                  Done
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[12px]">
                {(['scene', 'profile'] as const).map((scope) => {
                  const list =
                    scope === 'scene' ? schema.sceneRows : schema.profileRows;
                  return (
                    <div
                      key={scope}
                      className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-2.5 space-y-1.5"
                    >
                      <div className="text-[11px] font-medium text-[var(--text-muted)]">
                        {scope === 'scene'
                          ? 'Scene rows (stored per scene)'
                          : 'Profile rows (stored on Character)'}
                      </div>
                      {list.map((row, idx) => (
                        <div
                          key={row.key}
                          className="flex items-center gap-1.5 text-[12px]"
                        >
                          <input
                            value={row.label}
                            onChange={(e) => {
                              const next = list.map((r) =>
                                r.key === row.key
                                  ? { ...r, label: e.target.value }
                                  : r
                              );
                              saveSchemaImmediate({
                                ...schema,
                                sceneRows: scope === 'scene' ? next : schema.sceneRows,
                                profileRows:
                                  scope === 'profile' ? next : schema.profileRows,
                              });
                            }}
                            className="flex-1 min-w-0 px-1.5 py-0.5 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)]"
                          />
                          <input
                            value={row.group}
                            onChange={(e) => {
                              const next = list.map((r) =>
                                r.key === row.key
                                  ? { ...r, group: e.target.value }
                                  : r
                              );
                              saveSchemaImmediate({
                                ...schema,
                                sceneRows: scope === 'scene' ? next : schema.sceneRows,
                                profileRows:
                                  scope === 'profile' ? next : schema.profileRows,
                              });
                            }}
                            placeholder="Group"
                            className="w-24 px-1.5 py-0.5 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[11px]"
                          />
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => {
                              const next = [...list];
                              const [moved] = next.splice(idx, 1);
                              next.splice(idx - 1, 0, moved);
                              saveSchemaImmediate({
                                ...schema,
                                sceneRows: scope === 'scene' ? next : schema.sceneRows,
                                profileRows:
                                  scope === 'profile' ? next : schema.profileRows,
                              });
                            }}
                            className="px-1 text-[11px] text-[var(--text-muted)] disabled:opacity-30 cursor-pointer"
                          >
                            Up
                          </button>
                          <button
                            type="button"
                            disabled={idx === list.length - 1}
                            onClick={() => {
                              const next = [...list];
                              const [moved] = next.splice(idx, 1);
                              next.splice(idx + 1, 0, moved);
                              saveSchemaImmediate({
                                ...schema,
                                sceneRows: scope === 'scene' ? next : schema.sceneRows,
                                profileRows:
                                  scope === 'profile' ? next : schema.profileRows,
                              });
                            }}
                            className="px-1 text-[11px] text-[var(--text-muted)] disabled:opacity-30 cursor-pointer"
                          >
                            Down
                          </button>
                          <button
                            type="button"
                            disabled={list.length <= 1}
                            onClick={() => {
                              const next = list.filter((r) => r.key !== row.key);
                              saveSchemaImmediate({
                                ...schema,
                                sceneRows: scope === 'scene' ? next : schema.sceneRows,
                                profileRows:
                                  scope === 'profile' ? next : schema.profileRows,
                              });
                            }}
                            className="px-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = newAttrLabel.trim();
                  if (!clean) return;
                  const baseKey =
                    clean
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, '_')
                      .replace(/^_|_$/g, '') || `attr_${Date.now().toString(36)}`;
                  const existingKeys = new Set([
                    ...schema.sceneRows.map((r) => r.key),
                    ...schema.profileRows.map((r) => r.key),
                  ]);
                  const uniqueKey = existingKeys.has(baseKey)
                    ? `${baseKey}_${Date.now().toString(36).slice(-3)}`
                    : baseKey;
                  const def: BreakdownAttributeDef = {
                    key: uniqueKey,
                    label: clean,
                    group:
                      newAttrGroup.trim() ||
                      (newAttrScope === 'scene' ? 'In this scene' : 'Profile'),
                    scope: newAttrScope,
                  };
                  saveSchemaImmediate({
                    ...schema,
                    sceneRows:
                      newAttrScope === 'scene'
                        ? [...schema.sceneRows, def]
                        : schema.sceneRows,
                    profileRows:
                      newAttrScope === 'profile'
                        ? [...schema.profileRows, def]
                        : schema.profileRows,
                  });
                  setNewAttrLabel('');
                }}
                className="flex flex-wrap items-center gap-2 text-[12px]"
              >
                <input
                  value={newAttrLabel}
                  onChange={(e) => setNewAttrLabel(e.target.value)}
                  placeholder="New row name..."
                  className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)]"
                />
                <select
                  value={newAttrScope}
                  onChange={(e) => {
                    const sc = e.target.value as 'scene' | 'profile';
                    setNewAttrScope(sc);
                    setNewAttrGroup(sc === 'scene' ? 'In this scene' : 'Profile');
                  }}
                  className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)]"
                >
                  <option value="scene">In this scene</option>
                  <option value="profile">Profile</option>
                </select>
                <input
                  value={newAttrGroup}
                  onChange={(e) => setNewAttrGroup(e.target.value)}
                  placeholder="Group label..."
                  className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] w-32"
                />
                <button
                  type="submit"
                  disabled={!newAttrLabel.trim()}
                  className="px-2.5 py-1 rounded-[4px] border border-[var(--border-strong)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                >
                  Add row
                </button>
              </form>
            </div>
          )}

          {characters.length === 0 ? (
            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-8 text-center text-[13px] text-[var(--text-secondary)]">
              No characters in the Bible yet. Add characters in the Bible room to populate the matrix.
            </div>
          ) : charMatrixMode === 'scene' ? (
            <>
              {/* Desktop Scene Matrix */}
              <div className="hidden min-[700px]:block w-full overflow-x-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)]">
                <table className="w-full table-fixed border-collapse text-[12.5px]">
                  <thead>
                    <tr className="sticky top-0 z-10 bg-[var(--bg-subtle)] border-b border-[var(--border-hairline)] text-left text-[11px] font-medium text-[var(--text-secondary)]">
                      <th className="w-36 px-2.5 py-2 border-r border-[var(--border-hairline)]">
                        Attribute
                      </th>
                      {pagedCharacters.map((ch) => (
                        <th
                          key={ch.id}
                          className="px-2.5 py-2 border-r border-[var(--border-hairline)] last:border-r-0"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <button
                              type="button"
                              onClick={() => onOpenBibleCharacter(ch.id)}
                              className="font-medium text-[var(--text-primary)] hover:underline truncate cursor-pointer"
                            >
                              {ch.title}
                            </button>
                            {prevMatrixScene && activeMatrixScene && (
                              <button
                                type="button"
                                onClick={() => {
                                  const nextData = copyPreviousSceneCharacterState(
                                    prevMatrixScene,
                                    activeMatrixScene,
                                    ch.id,
                                    schema.sceneRows.map((r) => r.key)
                                  );
                                  onUpsertItem(
                                    {
                                      ...activeMatrixScene,
                                      updatedAt: Date.now(),
                                      data: nextData,
                                    },
                                    { immediate: true }
                                  );
                                }}
                                title="Copy values from previous scene"
                                className="text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
                              >
                                Same as prev
                              </button>
                            )}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {groupedMatrixRows.map((grp) => (
                      <Fragment key={`grp-${grp.group}`}>
                        <tr>
                          <td
                            colSpan={1 + pagedCharacters.length}
                            className="bg-[var(--bg-subtle)]/70 px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] border-b border-[var(--border-hairline)]"
                          >
                            {grp.group}
                          </td>
                        </tr>
                        {grp.rows.map((def) => (
                          <tr
                            key={def.key}
                            className="border-b border-[var(--border-hairline)] align-top"
                          >
                            <td className="px-2.5 py-2 font-medium text-[var(--text-secondary)] border-r border-[var(--border-hairline)]">
                              {def.label}
                            </td>
                            {pagedCharacters.map((ch) => {
                              if (def.scope === 'scene') {
                                if (!activeMatrixScene) {
                                  return (
                                    <td
                                      key={ch.id}
                                      className="px-2.5 py-2 text-[var(--text-muted)] border-r border-[var(--border-hairline)] last:border-r-0"
                                    >
                                      —
                                    </td>
                                  );
                                }
                                const inScene = activeMatrixSceneCharSet.has(ch.id);
                                if (!inScene) {
                                  return (
                                    <td
                                      key={ch.id}
                                      className="px-2.5 py-2 text-[11px] text-[var(--text-muted)] border-r border-[var(--border-hairline)] last:border-r-0"
                                    >
                                      <div className="flex items-center justify-between gap-1">
                                        <span>Not in scene</span>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleAddCharToScene(
                                              ch.id,
                                              activeMatrixScene.id
                                            )
                                          }
                                          className="underline hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                                        >
                                          Add
                                        </button>
                                      </div>
                                    </td>
                                  );
                                }
                                const scVal =
                                  normalizeSceneData(activeMatrixScene.data)
                                    .characterStates?.[ch.id]?.[def.key] ?? '';
                                const changed = hasSceneValueChangedFromPrevious(
                                  prevMatrixScene,
                                  activeMatrixScene,
                                  ch.id,
                                  def.key
                                );
                                return (
                                  <td
                                    key={ch.id}
                                    className="px-2 py-1.5 border-r border-[var(--border-hairline)] last:border-r-0"
                                  >
                                    <div className="space-y-0.5">
                                      <DebouncedCellInput
                                        value={scVal}
                                        placeholder="—"
                                        onCommit={(val, immediate) =>
                                          handleSaveMatrixSceneAttr(
                                            activeMatrixScene,
                                            ch.id,
                                            def.key,
                                            val,
                                            immediate
                                          )
                                        }
                                        className="w-full px-1 py-0.5 text-[12px] rounded-[4px] border border-transparent hover:border-[var(--border-hairline)] focus:border-[var(--border-strong)] bg-transparent focus:bg-[var(--bg-card)] text-[var(--text-primary)]"
                                      />
                                      {changed && (
                                        <span className="block text-[10px] text-[var(--text-muted)] px-1">
                                          changed
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                );
                              }

                              // Profile row
                              const pVal = getCharacterAttributeValue(ch, def);
                              return (
                                <td
                                  key={ch.id}
                                  className="px-2 py-1.5 border-r border-[var(--border-hairline)] last:border-r-0"
                                >
                                  <DebouncedCellInput
                                    value={pVal}
                                    placeholder="—"
                                    onCommit={(val, immediate) =>
                                      handleSaveMatrixCharProfileAttr(
                                        ch,
                                        def,
                                        val,
                                        immediate
                                      )
                                    }
                                    className="w-full px-1 py-0.5 text-[12px] rounded-[4px] border border-transparent hover:border-[var(--border-hairline)] focus:border-[var(--border-strong)] bg-transparent focus:bg-[var(--bg-card)] text-[var(--text-primary)]"
                                  />
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Phone (<700px) stacked single-character card */}
              <div className="min-[700px]:hidden space-y-3">
                <select
                  value={selectedSingleCharId}
                  onChange={(e) => setSelectedSingleCharId(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[13px]"
                >
                  {characters.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.title}
                    </option>
                  ))}
                </select>
                {(() => {
                  const char = characterMap.get(selectedSingleCharId);
                  if (!char) return null;
                  return (
                    <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 space-y-3">
                      {groupedMatrixRows.map((grp) => (
                        <div key={grp.group} className="space-y-2">
                          <h4 className="text-[11px] font-medium text-[var(--text-muted)]">
                            {grp.group}
                          </h4>
                          {grp.rows.map((def) => {
                            if (def.scope === 'scene') {
                              if (!activeMatrixScene) return null;
                              const scVal =
                                normalizeSceneData(activeMatrixScene.data)
                                  .characterStates?.[char.id]?.[def.key] ?? '';
                              return (
                                <div key={def.key} className="space-y-0.5">
                                  <label className="block text-[11px] text-[var(--text-secondary)]">
                                    {def.label}
                                  </label>
                                  <DebouncedCellInput
                                    value={scVal}
                                    placeholder="—"
                                    onCommit={(val, immediate) =>
                                      handleSaveMatrixSceneAttr(
                                        activeMatrixScene,
                                        char.id,
                                        def.key,
                                        val,
                                        immediate
                                      )
                                    }
                                    className="w-full px-2 py-1 text-[13px] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)]"
                                  />
                                </div>
                              );
                            }
                            const pVal = getCharacterAttributeValue(char, def);
                            return (
                              <div key={def.key} className="space-y-0.5">
                                <label className="block text-[11px] text-[var(--text-secondary)]">
                                  {def.label}
                                </label>
                                <DebouncedCellInput
                                  value={pVal}
                                  placeholder="—"
                                  onCommit={(val, immediate) =>
                                    handleSaveMatrixCharProfileAttr(
                                      char,
                                      def,
                                      val,
                                      immediate
                                    )
                                  }
                                  className="w-full px-2 py-1 text-[13px] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)]"
                                />
                              </div>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </>
          ) : (
            /* By Character view (1 character across all scenes) */
            (() => {
              const char = characterMap.get(selectedSingleCharId);
              if (!char) return null;
              return (
                <div className="space-y-4">
                  <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] overflow-x-hidden">
                    <table className="w-full table-fixed border-collapse text-[12.5px]">
                      <thead>
                        <tr className="bg-[var(--bg-subtle)] border-b border-[var(--border-hairline)] text-left text-[11px] font-medium text-[var(--text-secondary)]">
                          <th className="w-36 px-2.5 py-2 border-r border-[var(--border-hairline)]">
                            Scene
                          </th>
                          {schema.sceneRows.map((def) => (
                            <th
                              key={def.key}
                              className="px-2.5 py-2 border-r border-[var(--border-hairline)] last:border-r-0"
                            >
                              {def.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {prodScenes.map((sc, sIdx) => {
                          const scData = normalizeSceneData(sc.data);
                          const inScene = getSceneCharacterIds(
                            sc.id,
                            prodShots,
                            validCharacterIds
                          ).has(char.id);
                          const prevSc = sIdx > 0 ? prodScenes[sIdx - 1] : null;
                          return (
                            <tr
                              key={sc.id}
                              className="border-b border-[var(--border-hairline)] last:border-b-0 align-top"
                            >
                              <td className="px-2.5 py-2 font-medium text-[var(--text-primary)] border-r border-[var(--border-hairline)]">
                                <div>
                                  S{pad2(scData.number)} {sc.title}
                                </div>
                                {!inScene && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddCharToScene(char.id, sc.id)
                                    }
                                    className="text-[11px] text-[var(--text-muted)] underline cursor-pointer"
                                  >
                                    Add to scene
                                  </button>
                                )}
                              </td>
                              {schema.sceneRows.map((def) => {
                                if (!inScene) {
                                  return (
                                    <td
                                      key={def.key}
                                      className="px-2.5 py-2 text-[11px] text-[var(--text-muted)] border-r border-[var(--border-hairline)] last:border-r-0"
                                    >
                                      Not in scene
                                    </td>
                                  );
                                }
                                const val =
                                  scData.characterStates?.[char.id]?.[def.key] ?? '';
                                const changed = hasSceneValueChangedFromPrevious(
                                  prevSc,
                                  sc,
                                  char.id,
                                  def.key
                                );
                                return (
                                  <td
                                    key={def.key}
                                    className="px-2 py-1.5 border-r border-[var(--border-hairline)] last:border-r-0"
                                  >
                                    <DebouncedCellInput
                                      value={val}
                                      placeholder="—"
                                      onCommit={(nextVal, immediate) =>
                                        handleSaveMatrixSceneAttr(
                                          sc,
                                          char.id,
                                          def.key,
                                          nextVal,
                                          immediate
                                        )
                                      }
                                      className="w-full px-1 py-0.5 text-[12px] rounded-[4px] border border-transparent hover:border-[var(--border-hairline)] focus:border-[var(--border-strong)] bg-transparent focus:bg-[var(--bg-card)]"
                                    />
                                    {changed && (
                                      <span className="block text-[10px] text-[var(--text-muted)] px-1">
                                        changed
                                      </span>
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Character Profile attributes below */}
                  <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                        {char.title} — Profile
                      </h3>
                      <button
                        type="button"
                        onClick={() => onOpenBibleCharacter(char.id)}
                        className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline cursor-pointer"
                      >
                        Open in Bible
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {schema.profileRows.map((def) => (
                        <div key={def.key} className="space-y-1">
                          <label className="block text-[11px] font-medium text-[var(--text-muted)]">
                            {def.label}
                          </label>
                          <DebouncedCellInput
                            value={getCharacterAttributeValue(char, def)}
                            placeholder="—"
                            onCommit={(val, immediate) =>
                              handleSaveMatrixCharProfileAttr(
                                char,
                                def,
                                val,
                                immediate
                              )
                            }
                            className="w-full px-2 py-1 text-[12px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)]"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })()
          )}
        </section>
      )}

      {/* TAB 3: PROPS */}
      {activeTab === 'props' && (
        <section className="space-y-4">
          {selectedPropItem ? (
            <PropDetailPanel
              propItem={selectedPropItem}
              allItems={allItems}
              characters={characters}
              allWorkspaceTags={allWorkspaceTags}
              onBack={() => onSelectPropId(null)}
              onUpsertItem={onUpsertItem}
              onDuplicateItem={onDuplicateItem}
              onArchiveItem={(id) => {
                onArchiveItem(id);
                onSelectPropId(null);
              }}
              onDeleteForeverItem={(id) => {
                onDeleteForeverItem(id);
                onSelectPropId(null);
              }}
              onOpenShot={(shotId) => {
                const shot = allItems.find((i) => i.id === shotId);
                const sd = shot ? normalizeShotData(shot.data as Partial<ShotItemData>) : null;
                if (sd?.productionId) {
                  onOpenShotsRoom(sd.productionId, shotId);
                }
              }}
              onOpenLinkedItem={onOpenLinkedItem}
              onNotify={onNotify}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] overflow-hidden text-[12px]">
                    <button
                      type="button"
                      onClick={() => setPropsSubMode('all')}
                      className={`px-2.5 py-1 cursor-pointer ${
                        propsSubMode === 'all'
                          ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      All props
                    </button>
                    <button
                      type="button"
                      onClick={() => setPropsSubMode('by_scene')}
                      className={`px-2.5 py-1 border-l border-[var(--border-hairline)] cursor-pointer ${
                        propsSubMode === 'by_scene'
                          ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      By scene
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setNewPropModalOpen(true)}
                  className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-card)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>New prop</span>
                </button>
              </div>

              {propsSubMode === 'all' ? (
                <BreakdownTable
                  rows={props}
                  columns={propTableColumns}
                  visibleColumnKeys={propVisibleCols}
                  onChangeVisibleColumns={setPropVisibleCols}
                  selectable={false}
                  onCommitCell={(row, colKey, val) => {
                    const pd = normalizePropData(row.data);
                    if (colKey === 'title') {
                      onUpsertItem({
                        ...row,
                        title: val.trim() || 'Untitled prop',
                        updatedAt: Date.now(),
                      });
                    } else if (colKey === 'category') {
                      onUpsertItem(
                        {
                          ...row,
                          updatedAt: Date.now(),
                          data: normalizePropData({
                            ...pd,
                            category: val as PropCategory,
                          }),
                        },
                        { immediate: true }
                      );
                    } else if (colKey === 'description') {
                      onUpsertItem({
                        ...row,
                        updatedAt: Date.now(),
                        data: normalizePropData({ ...pd, description: val }),
                      });
                    } else if (colKey === 'ownerCharacterId') {
                      onUpsertItem(
                        {
                          ...row,
                          updatedAt: Date.now(),
                          data: normalizePropData({
                            ...pd,
                            ownerCharacterId: val,
                          }),
                        },
                        { immediate: true }
                      );
                    } else if (colKey === 'status') {
                      onUpsertItem(
                        {
                          ...row,
                          updatedAt: Date.now(),
                          data: normalizePropData({
                            ...pd,
                            status: val as PropStatus,
                          }),
                        },
                        { immediate: true }
                      );
                    }
                  }}
                  getRowActions={(row) => [
                    {
                      id: 'open',
                      label: 'Open prop details',
                      onSelect: (r) => onSelectPropId(r.id),
                    },
                    {
                      id: 'duplicate',
                      label: 'Duplicate',
                      onSelect: (r) => onDuplicateItem(r),
                    },
                    {
                      id: 'archive',
                      label: 'Archive prop',
                      onSelect: (r) => onArchiveItem(r.id),
                    },
                  ]}
                  emptyState={
                    <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-8 text-center space-y-3">
                      <p className="text-[13px] text-[var(--text-secondary)]">
                        No props tracked yet.
                      </p>
                      <button
                        type="button"
                        onClick={() => setNewPropModalOpen(true)}
                        className="px-3 py-1.5 rounded-[6px] border border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                      >
                        Create first prop
                      </button>
                    </div>
                  }
                />
              ) : (
                <div className="space-y-3">
                  {prodScenes.length > 6 && (
                    <div className="flex items-center justify-end gap-2 text-[12px]">
                      <button
                        type="button"
                        disabled={propScenePageOffset === 0}
                        onClick={() =>
                          setPropScenePageOffset((p) => Math.max(0, p - 6))
                        }
                        className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] disabled:opacity-35 cursor-pointer"
                      >
                        Prev 6 scenes
                      </button>
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        {propScenePageOffset + 1}–
                        {Math.min(prodScenes.length, propScenePageOffset + 6)} of{' '}
                        {prodScenes.length}
                      </span>
                      <button
                        type="button"
                        disabled={propScenePageOffset + 6 >= prodScenes.length}
                        onClick={() =>
                          setPropScenePageOffset((p) =>
                            Math.min(Math.max(0, prodScenes.length - 6), p + 6)
                          )
                        }
                        className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] disabled:opacity-35 cursor-pointer"
                      >
                        Next 6 scenes
                      </button>
                    </div>
                  )}

                  <div className="w-full overflow-x-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)]">
                    <table className="w-full table-fixed border-collapse text-[12.5px]">
                      <thead>
                        <tr className="bg-[var(--bg-subtle)] border-b border-[var(--border-hairline)] text-left text-[11px] font-medium text-[var(--text-secondary)]">
                          <th className="w-44 px-2.5 py-2 border-r border-[var(--border-hairline)]">
                            Prop
                          </th>
                          {pagedPropScenes.map((sc) => {
                            const d = normalizeSceneData(sc.data);
                            return (
                              <th
                                key={sc.id}
                                className="px-2.5 py-2 border-r border-[var(--border-hairline)] last:border-r-0 truncate"
                              >
                                S{pad2(d.number)} {sc.title}
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {props.map((pr) => {
                          const appearedScenes = new Set(
                            getPropAppearsInScenes(
                              pr.id,
                              prodScenes,
                              prodShots
                            ).map((s) => s.id)
                          );
                          return (
                            <tr
                              key={pr.id}
                              className="border-b border-[var(--border-hairline)] last:border-b-0"
                            >
                              <td className="px-2.5 py-2 border-r border-[var(--border-hairline)]">
                                <button
                                  type="button"
                                  onClick={() => onSelectPropId(pr.id)}
                                  className="font-medium text-[var(--text-primary)] hover:underline truncate cursor-pointer"
                                >
                                  {pr.title}
                                </button>
                              </td>
                              {pagedPropScenes.map((sc) => (
                                <td
                                  key={sc.id}
                                  className="px-2.5 py-2 border-r border-[var(--border-hairline)] last:border-r-0 text-[12px]"
                                >
                                  {appearedScenes.has(sc.id) ? (
                                    <span className="text-[var(--text-primary)]">
                                      In scene
                                    </span>
                                  ) : (
                                    <span className="text-[var(--text-muted)]">—</span>
                                  )}
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* TAB 4: SCENES */}
      {activeTab === 'scenes' && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => handleAddScene()}
              className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-card)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>New scene</span>
            </button>
          </div>

          <BreakdownTable
            rows={prodScenes}
            columns={sceneTableColumns}
            visibleColumnKeys={sceneVisibleCols}
            onChangeVisibleColumns={setSceneVisibleCols}
            selectable={false}
            focusedRowId={focusedRowId}
            onCommitCell={(row, colKey, val) => {
              const scData = normalizeSceneData(row.data);
              if (colKey === 'number') {
                const nextNum = Math.max(1, Math.round(Number(val) || 1));
                const nextScenes = prodScenes.map((s) =>
                  s.id === row.id
                    ? {
                        ...s,
                        updatedAt: Date.now(),
                        data: normalizeSceneData({ ...scData, number: nextNum }),
                      }
                    : s
                );
                const renumbered = computeRenumberedShots(
                  nextScenes,
                  prodShots,
                  numberingStyle
                );
                onUpsertItems(
                  [
                    nextScenes.find((s) => s.id === row.id)!,
                    ...renumbered,
                  ],
                  { immediate: true }
                );
              } else if (colKey === 'title') {
                onUpsertItem({
                  ...row,
                  title: val.trim() || `Scene ${scData.number}`,
                  updatedAt: Date.now(),
                });
              } else if (colKey === 'locationId') {
                onUpsertItem(
                  {
                    ...row,
                    updatedAt: Date.now(),
                    data: normalizeSceneData({ ...scData, locationId: val }),
                  },
                  { immediate: true }
                );
              } else if (colKey === 'timeOfDay') {
                onUpsertItem({
                  ...row,
                  updatedAt: Date.now(),
                  data: normalizeSceneData({ ...scData, timeOfDay: val }),
                });
              } else if (colKey === 'summary') {
                onUpsertItem({
                  ...row,
                  updatedAt: Date.now(),
                  data: normalizeSceneData({ ...scData, summary: val }),
                });
              } else if (colKey === 'targetDurationSec') {
                const num = Math.max(0, Number(val) || 0);
                onUpsertItem({
                  ...row,
                  updatedAt: Date.now(),
                  data: normalizeSceneData({
                    ...scData,
                    targetDurationSec: num > 0 ? num : undefined,
                  }),
                });
              }
            }}
            onReorderRow={(rowId, _groupId, targetIndex) => {
              const idx = prodScenes.findIndex((s) => s.id === rowId);
              if (idx < 0 || idx === targetIndex) return;
              const nextOrder = [...prodScenes];
              const [moved] = nextOrder.splice(idx, 1);
              nextOrder.splice(targetIndex, 0, moved);
              const updatedScenes = nextOrder.map((sc, i) => ({
                ...sc,
                updatedAt: Date.now(),
                data: normalizeSceneData({ ...sc.data, number: i + 1 }),
              }));
              const renumbered = computeRenumberedShots(
                updatedScenes,
                prodShots,
                numberingStyle
              );
              onUpsertItems([...updatedScenes, ...renumbered], {
                immediate: true,
              });
            }}
            getRowActions={(row) => [
              {
                id: 'view-shots',
                label: 'View shots in scene',
                onSelect: (r) => {
                  onChangeTab('shots');
                  const firstShot = prodShots.find(
                    (sh) => normalizeShotData(sh.data).sceneId === r.id
                  );
                  if (firstShot) onFocusRowId(firstShot.id);
                },
              },
              {
                id: 'archive',
                label: 'Archive scene',
                onSelect: (r) => onArchiveItem(r.id),
              },
            ]}
          />
        </section>
      )}

      {/* Split Row Modal */}
      {splitTargetShot && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => setSplitTargetShot(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-[8px] bg-[var(--bg-card)] border border-[var(--border-strong)] p-4 space-y-3 shadow-[var(--shadow-overlay)]"
          >
            <h3 className="text-[14px] font-medium text-[var(--text-primary)]">
              Split {normalizeShotData(splitTargetShot.data).number}
            </h3>
            <p className="text-[12px] text-[var(--text-secondary)]">
              First shot length in seconds (total currently{' '}
              {normalizeShotData(splitTargetShot.data).durationSec || 0}s):
            </p>
            <input
              type="number"
              min="0.5"
              step="0.5"
              value={splitTimeInput}
              onChange={(e) => setSplitTimeInput(e.target.value)}
              className="w-full px-2.5 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setSplitTargetShot(null)}
                className="px-3 py-1 text-[12px] rounded-[6px] border border-[var(--border-hairline)] text-[var(--text-secondary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const sec = Math.max(0.5, Number(splitTimeInput) || 2);
                  const { updatedShots } = splitShotAtTime({
                    shot: splitTargetShot,
                    splitSec: sec,
                    scenes: prodScenes,
                    prodShots,
                    numberingStyle,
                  });
                  onUpsertItems(updatedShots, { immediate: true });
                  setSplitTargetShot(null);
                  onNotify?.('Shot split', 'Created second shot and renumbered.');
                }}
                className="px-3 py-1 text-[12px] rounded-[6px] bg-[var(--accent)] text-[var(--accent-contrast)] font-medium cursor-pointer"
              >
                Split shot
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Prop Modal */}
      {newPropModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => setNewPropModalOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (!newPropTitle.trim()) return;
              const item = createBlankPropItem(newPropTitle.trim(), {
                category: newPropCategory,
              });
              onUpsertItem(item, { immediate: true });
              setNewPropTitle('');
              setNewPropModalOpen(false);
              onChangeTab('props');
              onSelectPropId(item.id);
            }}
            className="w-full max-w-sm rounded-[8px] bg-[var(--bg-card)] border border-[var(--border-strong)] p-4 space-y-3 shadow-[var(--shadow-overlay)]"
          >
            <h3 className="text-[14px] font-medium text-[var(--text-primary)]">
              New prop
            </h3>
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[var(--text-muted)]">
                Name
              </label>
              <input
                autoFocus
                value={newPropTitle}
                onChange={(e) => setNewPropTitle(e.target.value)}
                placeholder="Brass compass, dusty briefcase..."
                className="w-full px-2.5 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[var(--text-muted)]">
                Category
              </label>
              <select
                value={newPropCategory}
                onChange={(e) =>
                  setNewPropCategory(e.target.value as PropCategory)
                }
                className="w-full px-2.5 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
              >
                {PROP_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat.charAt(0).toUpperCase() + cat.slice(1)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setNewPropModalOpen(false)}
                className="px-3 py-1 text-[12px] rounded-[6px] border border-[var(--border-hairline)] text-[var(--text-secondary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!newPropTitle.trim()}
                className="px-3 py-1 text-[12px] rounded-[6px] bg-[var(--accent)] text-[var(--accent-contrast)] font-medium disabled:opacity-40 cursor-pointer"
              >
                Create prop
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Make Shots from Script Preview Modal */}
      {scriptModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => setScriptModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-[8px] bg-[var(--bg-card)] border border-[var(--border-strong)] p-5 space-y-4 shadow-[var(--shadow-overlay)] max-h-[85vh] flex flex-col"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[15px] font-medium text-[var(--text-primary)]">
                Make shots from script
              </h3>
              <button
                type="button"
                onClick={() => setScriptModalOpen(false)}
                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>

            {screenplays.length === 0 ? (
              <p className="text-[13px] text-[var(--text-secondary)]">
                No screenplays found. Write a script in Screenplay first, then return here to draft scenes and shots.
              </p>
            ) : (
              <>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[var(--text-muted)]">
                    Select screenplay
                  </label>
                  <select
                    value={selectedScriptId}
                    onChange={(e) => setSelectedScriptId(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                  >
                    {screenplays.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.title}
                      </option>
                    ))}
                  </select>
                </div>

                <p className="text-[12px] text-[var(--text-secondary)]">
                  Preview: {scriptDraftPreview.length} new{' '}
                  {scriptDraftPreview.length === 1 ? 'scene' : 'scenes'},{' '}
                  {scriptDraftPreview.reduce((sum, s) => sum + s.shots.length, 0)}{' '}
                  drafted shots. Existing shots and scenes will not be changed.
                </p>

                <div className="flex-1 overflow-y-auto border border-[var(--border-hairline)] rounded-[6px] p-3 space-y-3 text-[12px]">
                  {scriptDraftPreview.length === 0 ? (
                    <p className="text-[var(--text-muted)]">
                      No scenes or action/dialogue beats detected in this script.
                    </p>
                  ) : (
                    scriptDraftPreview.map((sc) => (
                      <div key={sc.sceneNumber} className="space-y-1">
                        <div className="font-medium text-[var(--text-primary)]">
                          S{pad2(sc.sceneNumber)} — {sc.title}{' '}
                          {sc.timeOfDay ? `(${sc.timeOfDay})` : ''}
                        </div>
                        <ul className="pl-3 space-y-0.5 text-[var(--text-secondary)]">
                          {sc.shots.map((sh, i) => (
                            <li key={i}>
                              {sh.durationSec}s · {sh.purpose}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))
                  )}
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setScriptModalOpen(false)}
                    className="px-3 py-1.5 text-[12px] rounded-[6px] border border-[var(--border-hairline)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={scriptDraftPreview.length === 0}
                    onClick={handleConfirmGenerateFromScript}
                    className="px-3 py-1.5 text-[12px] rounded-[6px] bg-[var(--accent)] text-[var(--accent-contrast)] font-medium disabled:opacity-40 cursor-pointer"
                  >
                    Add scenes & shots
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Landscape Print Portal (Black on White) */}
      {printMode &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="breakdown-print-portal">
            <div style={{ marginBottom: '12px' }}>
              <h1 style={{ fontSize: '16px', fontWeight: 600, margin: 0 }}>
                {activeProduction.title} —{' '}
                {printMode === 'shots' ? 'Shot breakdown' : 'Character matrix'}
              </h1>
              <p style={{ fontSize: '11px', margin: '2px 0 0 0', color: '#444' }}>
                Printed {new Date().toLocaleDateString()} · Total runtime{' '}
                {formatShotBoardRuntimeLabel(totalShotSeconds, prodData.targetRuntime)}
              </p>
            </div>

            {printMode === 'shots' ? (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '10px' }}>
                <thead>
                  <tr>
                    <th style={{ border: '1px solid #222', padding: '4px', textAlign: 'left' }}>
                      Scene
                    </th>
                    {visibleColumnKeys.map((k) => {
                      const col = ALL_SHOT_TABLE_COLUMNS.find((c) => c.key === k);
                      return (
                        <th
                          key={k}
                          style={{
                            border: '1px solid #222',
                            padding: '4px',
                            textAlign: 'left',
                          }}
                        >
                          {col?.label ?? k}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {prodShots.map((sh) => {
                    const sd = normalizeShotData(sh.data);
                    const sc = sceneMap.get(sd.sceneId);
                    const scLbl = sc
                      ? `S${pad2(normalizeSceneData(sc.data).number)} ${sc.title}`
                      : 'Unassigned';
                    return (
                      <tr key={sh.id}>
                        <td style={{ border: '1px solid #ccc', padding: '4px' }}>
                          {scLbl}
                        </td>
                        {visibleColumnKeys.map((k) => {
                          let val = '';
                          if (k === 'number') val = sd.number;
                          else if (k === 'durationSec')
                            val = sd.durationSec ? `${sd.durationSec}s` : '';
                          else if (k === 'purpose') val = sd.purpose;
                          else if (k === 'action') val = sd.action;
                          else if (k === 'dialogue')
                            val = formatShotDialogueDisplay(sd, characterMap);
                          else if (k === 'shotType') val = formatShotTypeSummary(sd);
                          else if (k === 'characterIds') {
                            val = getEffectiveShotCharacterIds(
                              sh,
                              new Set(characters.map((c) => c.id))
                            )
                              .map((cid) => characterMap.get(cid)?.title ?? '')
                              .filter(Boolean)
                              .join(', ');
                          } else if (k === 'propIds') {
                            val = getEffectiveShotPropIds(
                              sh,
                              new Set(props.map((p) => p.id))
                            )
                              .map((pid) => propMap.get(pid)?.title ?? '')
                              .filter(Boolean)
                              .join(', ');
                          } else if (k === 'status') val = getShotStatusLabel(sd.status);
                          else if (k === 'notes') val = sd.notes;
                          return (
                            <td
                              key={k}
                              style={{ border: '1px solid #ccc', padding: '4px' }}
                            >
                              {val}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '10px' }}>
                <thead>
                  <tr>
                    <th style={{ border: '1px solid #222', padding: '4px', textAlign: 'left' }}>
                      Attribute
                    </th>
                    {characters.map((ch) => (
                      <th
                        key={ch.id}
                        style={{
                          border: '1px solid #222',
                          padding: '4px',
                          textAlign: 'left',
                        }}
                      >
                        {ch.title}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {groupedMatrixRows.flatMap((grp) =>
                    grp.rows.map((def) => (
                      <tr key={def.key}>
                        <td style={{ border: '1px solid #ccc', padding: '4px', fontWeight: 600 }}>
                          {def.label}
                        </td>
                        {characters.map((ch) => {
                          const val =
                            def.scope === 'scene' && activeMatrixScene
                              ? normalizeSceneData(activeMatrixScene.data)
                                  .characterStates?.[ch.id]?.[def.key] ?? ''
                              : getCharacterAttributeValue(ch, def);
                          return (
                            <td
                              key={ch.id}
                              style={{ border: '1px solid #ccc', padding: '4px' }}
                            >
                              {val}
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
