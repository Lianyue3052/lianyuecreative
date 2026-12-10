import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ClipboardEvent as ReactClipboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  Download,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';
import type { AppearanceSettings } from '../types/theme.ts';
import type {
  ItemVersion,
  ScreenplayItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  exportFountainText,
  exportPlainText,
  formatLineAsFountainElement,
  paginateFountain,
  parseFountainDocument,
  parseImportedScreenplayText,
  reorderSceneInFountainText,
  type FountainElementType,
  type PaginatedScriptPage,
} from '../utils/fountainParser.ts';
import { sanitizeFilename } from '../utils/promptHelpers.ts';
import {
  createBlankScreenplayItem,
  formatSceneRuntimeLabel,
  formatScreenplayRuntimeSummary,
  getScreenplayByteSize,
  isScreenplayItem,
  normalizeScreenplayData,
  SCREENPLAY_SIZE_WARNING_BYTES,
} from '../utils/screenplayHelpers.ts';
import { formatRelativeTime, normalizeTagName } from '../utils/taskHelpers.ts';
import { getIncomingBacklinks, getOutgoingLinks } from '../utils/workspaceData.ts';

type ScreenplayTab = 'write' | 'page' | 'info' | 'versions';
type QuickElementType =
  | 'scene_heading'
  | 'action'
  | 'character'
  | 'dialogue'
  | 'parenthetical'
  | 'transition';

interface ScreenplayViewProps {
  allItems: WorkspaceItem[];
  allWorkspaceTags: string[];
  appearance: AppearanceSettings;
  selectedItemId: string | null;
  newScreenplaySignal?: number;
  onSelectItemId: (id: string | null) => void;
  onUpsertItem: (item: WorkspaceItem, options?: { skipUndo?: boolean }) => void;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onDuplicateItem: (item: WorkspaceItem) => WorkspaceItem;
  onLoadVersions: (itemId: string) => Promise<ItemVersion[]>;
  onSaveVersion: (item: WorkspaceItem, summary: string) => Promise<ItemVersion>;
  onSaveScreenplayAutoVersion?: (
    item: WorkspaceItem,
    cachedVersions?: ItemVersion[]
  ) => Promise<ItemVersion[] | null>;
  onFlushPendingWrites?: () => Promise<void>;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
  onNotify: (title: string, summary: string) => void;
}

const TAB_CYCLE_TYPES: QuickElementType[] = [
  'scene_heading',
  'action',
  'character',
  'transition',
];

const QUICK_ELEMENT_BUTTONS: { type: QuickElementType; label: string; keyNum: string }[] = [
  { type: 'scene_heading', label: 'Scene', keyNum: '1' },
  { type: 'action', label: 'Action', keyNum: '2' },
  { type: 'character', label: 'Character', keyNum: '3' },
  { type: 'dialogue', label: 'Dialogue', keyNum: '4' },
  { type: 'parenthetical', label: 'Paren', keyNum: '5' },
  { type: 'transition', label: 'Transition', keyNum: '6' },
];

const ELEMENT_PLACEHOLDERS: Record<FountainElementType, string> = {
  scene_heading: 'INT. LOCATION - DAY',
  action: 'Action...',
  character: 'CHARACTER',
  dialogue: 'Dialogue...',
  parenthetical: '(beat)',
  transition: 'CUT TO:',
  centered: '> Centered <',
  note: '[[Note]]',
  section: '# Section',
  synopsis: '= Synopsis',
  page_break: '===',
  blank: '',
};

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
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

interface AutocompleteSuggestion {
  label: string;
  insertText: string;
  source: string;
}

interface FountainLineInputProps {
  lineIndex: number;
  value: string;
  effectiveType: FountainElementType;
  isActive: boolean;
  isHighlighted: boolean;
  dialogueIndentIn: number;
  dialogueWidthIn: number;
  parentheticalIndentIn: number;
  characterIndentIn: number;
  registerRef: (lineIndex: number, el: HTMLTextAreaElement | null) => void;
  onFocusLine: (lineIndex: number) => void;
  onChangeLine: (lineIndex: number, nextValue: string, selectionStart: number) => void;
  onKeyDownLine: (lineIndex: number, e: ReactKeyboardEvent<HTMLTextAreaElement>) => void;
  onPasteLine: (lineIndex: number, e: ReactClipboardEvent<HTMLTextAreaElement>) => void;
  suggestions?: AutocompleteSuggestion[];
  suggestionIndex?: number;
  onSelectSuggestion?: (s: AutocompleteSuggestion) => void;
}

function FountainLineInput({
  lineIndex,
  value,
  effectiveType,
  isActive,
  isHighlighted,
  dialogueIndentIn,
  dialogueWidthIn,
  parentheticalIndentIn,
  characterIndentIn,
  registerRef,
  onFocusLine,
  onChangeLine,
  onKeyDownLine,
  onPasteLine,
  suggestions = [],
  suggestionIndex = 0,
  onSelectSuggestion,
}: FountainLineInputProps) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const [isNarrow, setIsNarrow] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 700 : false
  );

  useEffect(() => {
    const onResize = () => {
      setIsNarrow(window.innerWidth < 700);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const syncHeight = useCallback(() => {
    const el = localRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(22, el.scrollHeight)}px`;
  }, []);

  useEffect(() => {
    syncHeight();
  }, [value, isNarrow, dialogueWidthIn, dialogueIndentIn, parentheticalIndentIn, characterIndentIn, syncHeight]);

  useEffect(() => {
    const onResize = () => syncHeight();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [syncHeight]);

  const setRefs = useCallback(
    (el: HTMLTextAreaElement | null) => {
      localRef.current = el;
      registerRef(lineIndex, el);
    },
    [lineIndex, registerRef]
  );

  // Responsive margins that obey user's configured inch measurements on desktop and clamp cleanly for 320px phones
  const lineWrapperStyle = useMemo<React.CSSProperties>(() => {
    const dIndent = isNarrow
      ? `${Math.min(44, Math.round(dialogueIndentIn * 14))}px`
      : `${dialogueIndentIn}in`;
    const dMaxWidth = isNarrow
      ? '100%'
      : `calc(${dialogueIndentIn}in + ${dialogueWidthIn}in)`;
    const pIndent = isNarrow
      ? `${Math.min(68, Math.round(parentheticalIndentIn * 14))}px`
      : `${parentheticalIndentIn}in`;
    const cIndent = isNarrow
      ? `${Math.min(92, Math.round(characterIndentIn * 14))}px`
      : `${characterIndentIn}in`;

    switch (effectiveType) {
      case 'character':
        return { paddingLeft: cIndent, maxWidth: '100%' };
      case 'dialogue':
        return { paddingLeft: dIndent, maxWidth: dMaxWidth };
      case 'parenthetical':
        return {
          paddingLeft: pIndent,
          maxWidth: isNarrow ? '100%' : `calc(${parentheticalIndentIn}in + 2.5in)`,
        };
      case 'transition':
        return { textAlign: 'right' };
      case 'centered':
        return { textAlign: 'center' };
      default:
        return {};
    }
  }, [
    characterIndentIn,
    dialogueIndentIn,
    dialogueWidthIn,
    effectiveType,
    isNarrow,
    parentheticalIndentIn,
  ]);

  const textStyleClass = useMemo(() => {
    switch (effectiveType) {
      case 'scene_heading':
        return 'font-bold uppercase text-[var(--text-primary)]';
      case 'character':
        return 'uppercase text-[var(--text-primary)]';
      case 'transition':
        return 'uppercase text-[var(--text-primary)] text-right';
      case 'centered':
        return 'text-center text-[var(--text-primary)]';
      case 'note':
      case 'section':
      case 'synopsis':
        return 'text-[var(--text-muted)] italic';
      case 'page_break':
        return 'text-[var(--text-muted)] text-center';
      default:
        return 'text-[var(--text-primary)]';
    }
  }, [effectiveType]);

  return (
    <div
      className={`relative rounded-[4px] transition-colors ${
        isHighlighted
          ? 'bg-[var(--accent-soft)]'
          : isActive
          ? 'bg-[var(--bg-subtle)]/40'
          : ''
      }`}
      style={lineWrapperStyle}
    >
      <textarea
        ref={setRefs}
        rows={1}
        value={value}
        onFocus={() => onFocusLine(lineIndex)}
        onChange={(e) => {
          const sel = e.target.selectionStart ?? e.target.value.length;
          onChangeLine(lineIndex, e.target.value, sel);
        }}
        onKeyDown={(e) => onKeyDownLine(lineIndex, e)}
        onPaste={(e) => onPasteLine(lineIndex, e)}
        placeholder={isActive ? ELEMENT_PLACEHOLDERS[effectiveType] : ''}
        aria-label={`Script line ${lineIndex + 1}`}
        spellCheck
        className={`screenplay-sheet-input w-full resize-none overflow-hidden bg-transparent border-0 px-1 py-0.5 focus:outline-none placeholder:text-[var(--text-muted)] placeholder:opacity-60 ${textStyleClass}`}
        style={{ textAlign: effectiveType === 'transition' ? 'right' : effectiveType === 'centered' ? 'center' : 'left' }}
      />
      {isActive && suggestions.length > 0 && onSelectSuggestion ? (
        <div
          className="absolute left-0 top-full z-30 mt-1 w-64 max-w-[85vw] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] py-1"
          style={{ boxShadow: 'var(--shadow-overlay)' }}
          role="listbox"
          aria-label="Autocomplete suggestions"
        >
          {suggestions.map((s, idx) => (
            <button
              key={`${s.label}-${idx}`}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onSelectSuggestion(s);
              }}
              className={`w-full px-2.5 py-1.5 text-left text-[12px] flex items-center justify-between gap-2 ${
                idx === suggestionIndex
                  ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <span className="truncate font-mono">{s.label}</span>
              <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                {s.source}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ScaledPageSheet({
  page,
  paperSize,
  dialogueIndentIn,
  dialogueWidthIn,
  parentheticalIndentIn,
  characterIndentIn,
}: {
  page: PaginatedScriptPage;
  paperSize: 'letter' | 'a4';
  dialogueIndentIn: number;
  dialogueWidthIn: number;
  parentheticalIndentIn: number;
  characterIndentIn: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pageWidthPx = paperSize === 'a4' ? 794 : 816; // 8.27in or 8.5in at 96dpi
  const pageHeightPx = paperSize === 'a4' ? 1123 : 1056; // 11.69in or 11in at 96dpi
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateScale = () => {
      const avail = el.clientWidth;
      if (avail > 0) {
        setScale(Math.min(1, avail / pageWidthPx));
      }
    };
    updateScale();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateScale);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, [pageWidthPx]);

  // Adjust margins proportionally from 1.5in left page edge to content coordinates
  const contentDialogueOffsetIn = Math.max(0, dialogueIndentIn);
  const contentParenOffsetIn = Math.max(0, parentheticalIndentIn);
  const contentCharOffsetIn = Math.max(0, characterIndentIn);

  return (
    <div
      ref={containerRef}
      className="w-full flex justify-center overflow-hidden"
      style={{ height: `${Math.round(pageHeightPx * scale)}px` }}
    >
      <div
        className="relative shrink-0 border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] origin-top"
        style={{
          width: `${pageWidthPx}px`,
          height: `${pageHeightPx}px`,
          padding: '1in 1in 1in 1.5in',
          transform: `scale(${scale})`,
          fontFamily: 'var(--font-screenplay)',
          fontSize: '12pt',
          lineHeight: '16px',
        }}
      >
        {page.showPageNumber ? (
          <div
            className="absolute tabular-nums text-[var(--text-primary)]"
            style={{ top: '0.5in', right: '1in' }}
          >
            {page.pageNumber}.
          </div>
        ) : null}

        <div className="w-full h-full overflow-hidden">
          {page.lines.map((line) => {
            if (line.type === 'blank') {
              return <div key={line.id} style={{ height: '16px' }} />;
            }
            const style: React.CSSProperties = {
              minHeight: '16px',
              lineHeight: '16px',
              whiteSpace: 'pre-wrap',
            };
            if (line.type === 'scene_heading') {
              style.fontWeight = 700;
              style.textTransform = 'uppercase';
            } else if (line.type === 'character') {
              style.paddingLeft = `${contentCharOffsetIn}in`;
              style.textTransform = 'uppercase';
            } else if (line.type === 'dialogue') {
              style.paddingLeft = `${contentDialogueOffsetIn}in`;
              style.maxWidth = `${contentDialogueOffsetIn + dialogueWidthIn}in`;
            } else if (line.type === 'parenthetical') {
              style.paddingLeft = `${contentParenOffsetIn}in`;
              style.maxWidth = `${contentParenOffsetIn + 2.5}in`;
            } else if (line.type === 'transition') {
              style.textAlign = 'right';
              style.textTransform = 'uppercase';
            } else if (line.type === 'centered') {
              style.textAlign = 'center';
            } else if (line.type === 'more') {
              style.paddingLeft = `${contentCharOffsetIn}in`;
            }
            return (
              <div key={line.id} style={style}>
                {line.text}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ScreenplayView({
  allItems,
  allWorkspaceTags,
  appearance,
  selectedItemId,
  newScreenplaySignal = 0,
  onSelectItemId,
  onUpsertItem,
  onArchiveItem,
  onDeleteForeverItem,
  onDuplicateItem,
  onLoadVersions,
  onSaveVersion,
  onSaveScreenplayAutoVersion,
  onFlushPendingWrites,
  onOpenLinkedItem,
  onNotify,
}: ScreenplayViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [productionFilter, setProductionFilter] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<ScreenplayTab>('write');
  const [focusMode, setFocusMode] = useState(false);

  // Panels
  const [showScenesPanel, setShowScenesPanel] = useState(true);
  const [showCharsPanel, setShowCharsPanel] = useState(false);

  // Find & Replace
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [findMatchCase, setFindMatchCase] = useState(false);
  const [currentFindMatchIdx, setCurrentFindMatchIdx] = useState(0);

  // Active editor tracking
  const [activeLineIndex, setActiveLineIndex] = useState<number>(0);
  const [emptyLineHints, setEmptyLineHints] = useState<
    Record<number, QuickElementType>
  >({});
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const [autocompleteDismissedLine, setAutocompleteDismissedLine] = useState<
    number | null
  >(null);

  // Draft state for selected screenplay (decoupled from every keystroke to keep Firestore & typing fast)
  const [draftItem, setDraftItem] = useState<WorkspaceItem<ScreenplayItemData> | null>(
    null
  );
  const [debouncedBody, setDebouncedBody] = useState('');

  // Versions
  const [versions, setVersions] = useState<ItemVersion[]>([]);
  const [versionNote, setVersionNote] = useState('');
  const [savingVersion, setSavingVersion] = useState(false);
  const [compareVersion, setCompareVersion] = useState<ItemVersion | null>(null);

  // Menus & Modals
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [itemMenuOpen, setItemMenuOpen] = useState(false);
  const [confirmDeleteForever, setConfirmDeleteForever] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importTitleFallback, setImportTitleFallback] = useState('Imported screenplay');
  const [importTargetMode, setImportTargetMode] = useState<'new' | 'replace'>('new');
  const [tagInput, setTagInput] = useState('');
  const [linkQuery, setLinkQuery] = useState('');
  const [draggingSceneIndex, setDraggingSceneIndex] = useState<number | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);

  const lineRefs = useRef<Map<number, HTMLTextAreaElement>>(new Map());
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const itemMenuRef = useRef<HTMLDivElement | null>(null);
  const importFileRef = useRef<HTMLInputElement | null>(null);

  const draftItemRef = useRef<WorkspaceItem<ScreenplayItemData> | null>(null);
  const isDirtyRef = useRef(false);
  const versionsRef = useRef<ItemVersion[]>([]);
  const lastNewSignalRef = useRef(newScreenplaySignal);

  versionsRef.current = versions;

  const screenplays = useMemo(
    () =>
      allItems
        .filter(
          (i): i is WorkspaceItem<ScreenplayItemData> =>
            i.archivedAt === null && isScreenplayItem(i)
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [allItems]
  );

  const productions = useMemo(
    () =>
      allItems
        .filter((i) => i.archivedAt === null && i.type === 'production')
        .sort((a, b) => a.title.localeCompare(b.title)),
    [allItems]
  );

  const bibleCharacters = useMemo(
    () =>
      allItems
        .filter((i) => i.archivedAt === null && i.type === 'character')
        .map((i) => i.title.trim())
        .filter(Boolean),
    [allItems]
  );

  const bibleLocations = useMemo(
    () =>
      allItems
        .filter((i) => i.archivedAt === null && i.type === 'location')
        .map((i) => i.title.trim())
        .filter(Boolean),
    [allItems]
  );

  const filteredScreenplays = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return screenplays.filter((sp) => {
      const spData = normalizeScreenplayData(sp.data);
      if (productionFilter !== 'all' && spData.productionId !== productionFilter) {
        return false;
      }
      if (!q) return true;
      return (
        sp.title.toLowerCase().includes(q) ||
        spData.author.toLowerCase().includes(q) ||
        spData.draftLabel.toLowerCase().includes(q) ||
        spData.logline.toLowerCase().includes(q) ||
        sp.body.toLowerCase().includes(q) ||
        sp.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [productionFilter, screenplays, searchQuery]);

  const selectedRemoteItem = useMemo(
    () => screenplays.find((s) => s.id === selectedItemId) ?? null,
    [screenplays, selectedItemId]
  );

  // Format settings
  const paperSize: 'letter' | 'a4' =
    appearance.screenplayPaperSize === 'a4' ? 'a4' : 'letter';
  const minutesPerPage =
    typeof appearance.screenplayMinutesPerPage === 'number' &&
    appearance.screenplayMinutesPerPage > 0
      ? appearance.screenplayMinutesPerPage
      : 1;
  const dialogueIndentIn =
    typeof appearance.screenplayDialogueIndentIn === 'number'
      ? appearance.screenplayDialogueIndentIn
      : 1;
  const dialogueWidthIn =
    typeof appearance.screenplayDialogueWidthIn === 'number'
      ? appearance.screenplayDialogueWidthIn
      : 3.5;
  const parentheticalIndentIn =
    typeof appearance.screenplayParentheticalIndentIn === 'number'
      ? appearance.screenplayParentheticalIndentIn
      : 1.6;
  const characterIndentIn =
    typeof appearance.screenplayCharacterIndentIn === 'number'
      ? appearance.screenplayCharacterIndentIn
      : 2.2;

  const flushDraftNow = useCallback(() => {
    const current = draftItemRef.current;
    if (current && isDirtyRef.current) {
      isDirtyRef.current = false;
      onUpsertItem(current, { skipUndo: true });
    }
  }, [onUpsertItem]);

  // Sync when switching selected screenplay or receiving new remote item
  const prevSelectedIdRef = useRef<string | null>(null);
  useEffect(() => {
    const prevId = prevSelectedIdRef.current;
    const nextId = selectedRemoteItem?.id ?? null;

    if (prevId && prevId !== nextId) {
      const departing = draftItemRef.current;
      if (departing && departing.id === prevId) {
        if (isDirtyRef.current) {
          isDirtyRef.current = false;
          onUpsertItem(departing, { skipUndo: true });
        }
        if (onSaveScreenplayAutoVersion) {
          void onSaveScreenplayAutoVersion(departing, versionsRef.current);
        }
      }
    }

    prevSelectedIdRef.current = nextId;

    if (!selectedRemoteItem) {
      setDraftItem(null);
      draftItemRef.current = null;
      setDebouncedBody('');
      isDirtyRef.current = false;
      return;
    }

    if (
      !draftItemRef.current ||
      draftItemRef.current.id !== selectedRemoteItem.id ||
      !isDirtyRef.current
    ) {
      const normalized: WorkspaceItem<ScreenplayItemData> = {
        ...selectedRemoteItem,
        data: normalizeScreenplayData(selectedRemoteItem.data),
      };
      setDraftItem(normalized);
      draftItemRef.current = normalized;
      setDebouncedBody(normalized.body);
      isDirtyRef.current = false;
    }

    if (prevId !== nextId) {
      setEmptyLineHints({});
      setCompareVersion(null);
      setItemMenuOpen(false);
      setConfirmDeleteForever(false);
      setExportMenuOpen(false);
      setActiveLineIndex(0);
    }
  }, [onSaveScreenplayAutoVersion, onUpsertItem, selectedRemoteItem]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushDraftNow();
      }
    };
    const handlePageHide = () => {
      flushDraftNow();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [flushDraftNow]);

  // Auto-version + flush on unmount (e.g. navigating away from Screenplay room)
  useEffect(() => {
    return () => {
      const current = draftItemRef.current;
      if (current) {
        if (isDirtyRef.current) {
          isDirtyRef.current = false;
          onUpsertItem(current, { skipUndo: true });
        }
        if (onSaveScreenplayAutoVersion) {
          void onSaveScreenplayAutoVersion(current, versionsRef.current);
        }
      }
      if (onFlushPendingWrites) {
        void onFlushPendingWrites();
      }
    };
  }, [onFlushPendingWrites, onSaveScreenplayAutoVersion, onUpsertItem]);

  // Load versions when script changes
  useEffect(() => {
    let cancelled = false;
    if (!selectedItemId) {
      setVersions([]);
      return;
    }
    void onLoadVersions(selectedItemId).then((loaded) => {
      if (!cancelled) {
        setVersions(loaded);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [onLoadVersions, selectedItemId]);

  // Debounce Fountain parse/pagination ~150ms
  const draftBody = draftItem?.body ?? '';
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedBody(draftBody);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [draftBody]);

  // Debounce pushing draft item up to workspace state (~350ms + useWorkspaceSync 1500ms write debounce = ~1.5-1.8s after typing stops)
  useEffect(() => {
    if (!draftItem || !isDirtyRef.current) return;
    const timer = window.setTimeout(() => {
      flushDraftNow();
    }, 350);
    return () => window.clearTimeout(timer);
  }, [draftItem, flushDraftNow]);

  // Create new script signal from + menu / command palette
  useEffect(() => {
    if (newScreenplaySignal > lastNewSignalRef.current) {
      lastNewSignalRef.current = newScreenplaySignal;
      const created = createBlankScreenplayItem();
      onUpsertItem(created);
      onSelectItemId(created.id);
      setActiveTab('write');
    }
  }, [newScreenplaySignal, onSelectItemId, onUpsertItem]);

  // Close menus on outside click
  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(e.target as Node)
      ) {
        setExportMenuOpen(false);
      }
      if (
        itemMenuRef.current &&
        !itemMenuRef.current.contains(e.target as Node)
      ) {
        setItemMenuOpen(false);
        setConfirmDeleteForever(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, []);

  // Ctrl/Cmd + . Focus mode shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === '.') {
        e.preventDefault();
        if (draftItemRef.current) {
          setFocusMode((prev) => !prev);
        }
      } else if (e.key === 'Escape' && focusMode) {
        setFocusMode(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusMode]);

  const parsedDoc = useMemo(
    () => parseFountainDocument(debouncedBody, { parseTitlePage: false }),
    [debouncedBody]
  );

  // Also keep instant line-level classification synced immediately with rawLines so Enter/Tab/Ctrl+1..6 feel instant even before 150ms debounce settles
  const liveParsedLines = useMemo(
    () => parseFountainDocument(draftBody, { parseTitlePage: false }).lines,
    [draftBody]
  );

  const paginated = useMemo(
    () =>
      paginateFountain(debouncedBody, {
        paperSize,
        dialogueWidthIn,
        minutesPerPage,
      }),
    [debouncedBody, dialogueWidthIn, minutesPerPage, paperSize]
  );

  const draftByteSize = useMemo(
    () => (draftItem ? getScreenplayByteSize(draftItem) : 0),
    [draftItem]
  );

  const runtimeSummary = useMemo(() => {
    const target = draftItem?.data?.targetRuntime ?? '';
    return formatScreenplayRuntimeSummary({
      pageCount: paginated.pageCount,
      estimatedMinutes: paginated.estimatedMinutes,
      targetRuntime: target,
    });
  }, [draftItem?.data?.targetRuntime, paginated.estimatedMinutes, paginated.pageCount]);

  const updateDraft = useCallback(
    (
      updater: (
        prev: WorkspaceItem<ScreenplayItemData>
      ) => WorkspaceItem<ScreenplayItemData>
    ) => {
      setDraftItem((prev) => {
        if (!prev) return prev;
        const next = {
          ...updater(prev),
          updatedAt: Date.now(),
        };
        draftItemRef.current = next;
        isDirtyRef.current = true;
        return next;
      });
    },
    []
  );

  const registerLineRef = useCallback(
    (lineIdx: number, el: HTMLTextAreaElement | null) => {
      if (el) {
        lineRefs.current.set(lineIdx, el);
      } else {
        lineRefs.current.delete(lineIdx);
      }
    },
    []
  );

  const focusLine = useCallback((lineIdx: number, caretPos?: number) => {
    setActiveLineIndex(lineIdx);
    requestAnimationFrame(() => {
      const target = lineRefs.current.get(lineIdx);
      if (!target) return;
      target.focus();
      const pos =
        caretPos !== undefined
          ? Math.max(0, Math.min(target.value.length, caretPos))
          : target.value.length;
      target.setSelectionRange(pos, pos);
      target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }, []);

  const rawLines = useMemo(
    () => (draftBody || '').replace(/\r\n?/g, '\n').split('\n'),
    [draftBody]
  );

  const getEffectiveLineType = useCallback(
    (idx: number): FountainElementType => {
      const parsed = liveParsedLines[idx];
      if (!parsed) return 'action';
      if (parsed.type === 'blank' && emptyLineHints[idx]) {
        return emptyLineHints[idx];
      }
      return parsed.type;
    },
    [emptyLineHints, liveParsedLines]
  );

  // Autocomplete candidates for active line
  const autocompleteSuggestions = useMemo<AutocompleteSuggestion[]>(() => {
    if (!draftItem || autocompleteDismissedLine === activeLineIndex) return [];
    const currentRaw = rawLines[activeLineIndex] ?? '';
    const effType = getEffectiveLineType(activeLineIndex);
    const trimmed = currentRaw.trim();

    if (effType === 'character') {
      const needle = trimmed.replace(/^@/, '').toLowerCase();
      const seen = new Set<string>();
      const out: AutocompleteSuggestion[] = [];
      for (const ch of parsedDoc.characters) {
        const up = ch.name.toUpperCase();
        if (seen.has(up)) continue;
        if (!needle || up.toLowerCase().includes(needle)) {
          if (up !== trimmed.toUpperCase() || !trimmed) {
            seen.add(up);
            out.push({ label: up, insertText: up, source: 'Script' });
          }
        }
      }
      for (const bName of bibleCharacters) {
        const up = bName.toUpperCase();
        if (seen.has(up)) continue;
        if (!needle || up.toLowerCase().includes(needle)) {
          if (up !== trimmed.toUpperCase() || !trimmed) {
            seen.add(up);
            out.push({ label: up, insertText: up, source: 'Bible' });
          }
        }
      }
      return out.slice(0, 6);
    }

    if (effType === 'scene_heading') {
      const upper = currentRaw.toUpperCase();
      const prefixMatch = upper.match(
        /^(\.?(?:INT\.?\/EXT\.?|INT\.|EXT\.|I\/E\.|EST\.)\s+)(.*)$/
      );
      if (!prefixMatch) return [];
      const prefix = prefixMatch[1];
      const typedLoc = prefixMatch[2].trim();
      const needle = typedLoc.toLowerCase();

      const seen = new Set<string>();
      const out: AutocompleteSuggestion[] = [];

      // Locations from script headings
      for (const sc of parsedDoc.scenes) {
        const cleanHeading = sc.heading.toUpperCase();
        const locPart = cleanHeading
          .replace(/^(?:INT\.?\/EXT\.?|INT\.|EXT\.|I\/E\.|EST\.)\s+/, '')
          .replace(/\s+-\s+(DAY|NIGHT|MORNING|EVENING|DUSK|DAWN|LATER|CONTINUOUS)$/i, '')
          .trim();
        if (!locPart || seen.has(locPart)) continue;
        if (!needle || locPart.toLowerCase().includes(needle)) {
          if (locPart !== typedLoc) {
            seen.add(locPart);
            out.push({
              label: locPart,
              insertText: `${prefix}${locPart}`,
              source: 'Script',
            });
          }
        }
      }

      // Locations from Bible
      for (const bLoc of bibleLocations) {
        const up = bLoc.toUpperCase();
        if (seen.has(up)) continue;
        if (!needle || up.toLowerCase().includes(needle)) {
          if (up !== typedLoc) {
            seen.add(up);
            out.push({
              label: up,
              insertText: `${prefix}${up}`,
              source: 'Bible',
            });
          }
        }
      }

      return out.slice(0, 6);
    }

    return [];
  }, [
    activeLineIndex,
    autocompleteDismissedLine,
    bibleCharacters,
    bibleLocations,
    draftItem,
    getEffectiveLineType,
    parsedDoc.characters,
    parsedDoc.scenes,
    rawLines,
  ]);

  useEffect(() => {
    setSuggestionIndex(0);
  }, [activeLineIndex, autocompleteSuggestions.length]);

  const applySuggestion = useCallback(
    (lineIdx: number, suggestion: AutocompleteSuggestion) => {
      updateDraft((prev) => {
        const lines = (prev.body || '').replace(/\r\n?/g, '\n').split('\n');
        lines[lineIdx] = suggestion.insertText;
        return { ...prev, body: lines.join('\n') };
      });
      setEmptyLineHints((prev) => {
        if (!prev[lineIdx]) return prev;
        const copy = { ...prev };
        delete copy[lineIdx];
        return copy;
      });
      setAutocompleteDismissedLine(lineIdx);
      focusLine(lineIdx, suggestion.insertText.length);
    },
    [focusLine, updateDraft]
  );

  const applyQuickElementType = useCallback(
    (lineIdx: number, targetType: QuickElementType) => {
      const currentRaw = rawLines[lineIdx] ?? '';
      if (currentRaw.trim() === '') {
        setEmptyLineHints((prev) => ({ ...prev, [lineIdx]: targetType }));
        if (targetType === 'scene_heading' && currentRaw === '') {
          // Focus ready to type scene heading
        }
        focusLine(lineIdx);
        return;
      }
      const formatted = formatLineAsFountainElement(currentRaw, targetType);
      updateDraft((prev) => {
        const lines = (prev.body || '').replace(/\r\n?/g, '\n').split('\n');
        lines[lineIdx] = formatted;
        return { ...prev, body: lines.join('\n') };
      });
      setEmptyLineHints((prev) => {
        const copy = { ...prev };
        delete copy[lineIdx];
        return copy;
      });
      focusLine(lineIdx, formatted.length);
    },
    [focusLine, rawLines, updateDraft]
  );

  const handleLineChange = useCallback(
    (lineIdx: number, nextValue: string, selectionStart: number) => {
      setAutocompleteDismissedLine(null);
      const hint = emptyLineHints[lineIdx];
      const currentType = liveParsedLines[lineIdx]?.type;

      let adjusted = nextValue;
      // Auto-uppercase scene headings & characters cleanly as user types
      if (
        hint === 'scene_heading' ||
        hint === 'character' ||
        currentType === 'scene_heading' ||
        currentType === 'character'
      ) {
        if (hint === 'character' && adjusted.startsWith('@')) {
          adjusted = '@' + adjusted.slice(1).toUpperCase();
        } else {
          adjusted = adjusted.toUpperCase();
        }
      }

      if (adjusted.trim() !== '' && emptyLineHints[lineIdx]) {
        setEmptyLineHints((prev) => {
          const copy = { ...prev };
          delete copy[lineIdx];
          return copy;
        });
      }

      // If user accidentally typed/inserted newline inside single-line textarea
      if (adjusted.includes('\n')) {
        const parts = adjusted.replace(/\r\n?/g, '\n').split('\n');
        updateDraft((prev) => {
          const lines = (prev.body || '').replace(/\r\n?/g, '\n').split('\n');
          lines.splice(lineIdx, 1, ...parts);
          return { ...prev, body: lines.join('\n') };
        });
        focusLine(lineIdx + parts.length - 1, parts[parts.length - 1].length);
        return;
      }

      updateDraft((prev) => {
        const lines = (prev.body || '').replace(/\r\n?/g, '\n').split('\n');
        lines[lineIdx] = adjusted;
        return { ...prev, body: lines.join('\n') };
      });

      if (adjusted !== nextValue) {
        requestAnimationFrame(() => {
          const el = lineRefs.current.get(lineIdx);
          if (el) {
            el.setSelectionRange(selectionStart, selectionStart);
          }
        });
      }
    },
    [emptyLineHints, focusLine, liveParsedLines, updateDraft]
  );

  const handleLinePaste = useCallback(
    (lineIdx: number, e: ReactClipboardEvent<HTMLTextAreaElement>) => {
      const text = e.clipboardData.getData('text/plain');
      if (!text || !/[\r\n]/.test(text)) return;
      e.preventDefault();
      const pastedLines = text.replace(/\r\n?/g, '\n').split('\n');
      const target = e.currentTarget;
      const start = target.selectionStart ?? target.value.length;
      const end = target.selectionEnd ?? target.value.length;
      const before = target.value.slice(0, start);
      const after = target.value.slice(end);

      pastedLines[0] = before + pastedLines[0];
      pastedLines[pastedLines.length - 1] =
        pastedLines[pastedLines.length - 1] + after;

      updateDraft((prev) => {
        const lines = (prev.body || '').replace(/\r\n?/g, '\n').split('\n');
        lines.splice(lineIdx, 1, ...pastedLines);
        return { ...prev, body: lines.join('\n') };
      });
      setEmptyLineHints({});
      const focusIdx = lineIdx + pastedLines.length - 1;
      focusLine(focusIdx, pastedLines[pastedLines.length - 1].length - after.length);
    },
    [focusLine, updateDraft]
  );

  const handleLineKeyDown = useCallback(
    (lineIdx: number, e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      const target = e.currentTarget;
      const val = target.value;
      const selStart = target.selectionStart ?? 0;
      const selEnd = target.selectionEnd ?? 0;
      const effType = getEffectiveLineType(lineIdx);

      // Autocomplete navigation
      if (autocompleteSuggestions.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSuggestionIndex((prev) => (prev + 1) % autocompleteSuggestions.length);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSuggestionIndex(
            (prev) =>
              (prev - 1 + autocompleteSuggestions.length) %
              autocompleteSuggestions.length
          );
          return;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          const chosen = autocompleteSuggestions[suggestionIndex] ?? autocompleteSuggestions[0];
          if (chosen) {
            applySuggestion(lineIdx, chosen);
          }
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          setAutocompleteDismissedLine(lineIdx);
          return;
        }
      }

      // Ctrl/Cmd + 1..6 element type shortcuts
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        const numMap: Record<string, QuickElementType> = {
          '1': 'scene_heading',
          '2': 'action',
          '3': 'character',
          '4': 'dialogue',
          '5': 'parenthetical',
          '6': 'transition',
        };
        if (numMap[e.key]) {
          e.preventDefault();
          applyQuickElementType(lineIdx, numMap[e.key]);
          return;
        }
      }

      // Tab on empty line cycles Scene heading -> Action -> Character -> Transition
      if (e.key === 'Tab' && !e.shiftKey && val.trim() === '') {
        e.preventDefault();
        const curIdx = TAB_CYCLE_TYPES.indexOf(effType as QuickElementType);
        const nextType =
          TAB_CYCLE_TYPES[(curIdx + 1) % TAB_CYCLE_TYPES.length] ?? 'scene_heading';
        setEmptyLineHints((prev) => ({ ...prev, [lineIdx]: nextType }));
        return;
      }

      // Smart Enter
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const before = val.slice(0, selStart);
        const after = val.slice(selEnd);

        // Scene heading -> blank line + Action
        if (effType === 'scene_heading' && after.trim() === '') {
          const upperHeading = before.trimEnd().toUpperCase();
          updateDraft((prev) => {
            const lines = (prev.body || '').replace(/\r\n?/g, '\n').split('\n');
            lines[lineIdx] = upperHeading;
            lines.splice(lineIdx + 1, 0, '', '');
            return { ...prev, body: lines.join('\n') };
          });
          setEmptyLineHints((prev) => ({
            ...prev,
            [lineIdx + 2]: 'action',
          }));
          focusLine(lineIdx + 2, 0);
          return;
        }

        // Character -> immediate Dialogue line (no blank line)
        if (effType === 'character' && after.trim() === '') {
          const upperChar = before.trimEnd().toUpperCase();
          updateDraft((prev) => {
            const lines = (prev.body || '').replace(/\r\n?/g, '\n').split('\n');
            lines[lineIdx] = upperChar;
            lines.splice(lineIdx + 1, 0, '');
            return { ...prev, body: lines.join('\n') };
          });
          setEmptyLineHints((prev) => ({
            ...prev,
            [lineIdx + 1]: 'dialogue',
          }));
          focusLine(lineIdx + 1, 0);
          return;
        }

        // Default Enter splits line
        updateDraft((prev) => {
          const lines = (prev.body || '').replace(/\r\n?/g, '\n').split('\n');
          lines.splice(lineIdx, 1, before, after);
          return { ...prev, body: lines.join('\n') };
        });
        focusLine(lineIdx + 1, 0);
        return;
      }

      // Backspace at index 0 merges with previous line
      if (e.key === 'Backspace' && selStart === 0 && selEnd === 0) {
        if (emptyLineHints[lineIdx] && val === '') {
          e.preventDefault();
          setEmptyLineHints((prev) => {
            const copy = { ...prev };
            delete copy[lineIdx];
            return copy;
          });
          return;
        }
        if (lineIdx > 0) {
          e.preventDefault();
          const prevLineText = rawLines[lineIdx - 1] ?? '';
          const joinPos = prevLineText.length;
          updateDraft((prev) => {
            const lines = (prev.body || '').replace(/\r\n?/g, '\n').split('\n');
            lines.splice(lineIdx - 1, 2, prevLineText + val);
            return { ...prev, body: lines.join('\n') };
          });
          focusLine(lineIdx - 1, joinPos);
          return;
        }
      }

      // Cross-line Up / Down
      if (e.key === 'ArrowUp' && lineIdx > 0 && selStart === 0) {
        e.preventDefault();
        focusLine(lineIdx - 1);
        return;
      }
      if (
        e.key === 'ArrowDown' &&
        lineIdx < rawLines.length - 1 &&
        selEnd >= val.length
      ) {
        e.preventDefault();
        focusLine(lineIdx + 1, 0);
      }
    },
    [
      applyQuickElementType,
      applySuggestion,
      autocompleteSuggestions,
      emptyLineHints,
      focusLine,
      getEffectiveLineType,
      rawLines,
      suggestionIndex,
      updateDraft,
    ]
  );

  // Find & Replace matches
  const findMatches = useMemo(() => {
    if (!findQuery) return [];
    const needle = findMatchCase ? findQuery : findQuery.toLowerCase();
    const matches: Array<{ lineIndex: number; start: number; end: number }> = [];
    rawLines.forEach((line, idx) => {
      const hay = findMatchCase ? line : line.toLowerCase();
      let from = 0;
      while (from <= hay.length) {
        const pos = hay.indexOf(needle, from);
        if (pos === -1) break;
        matches.push({ lineIndex: idx, start: pos, end: pos + needle.length });
        from = pos + Math.max(1, needle.length);
      }
    });
    return matches;
  }, [findMatchCase, findQuery, rawLines]);

  const highlightedLineSet = useMemo(() => {
    const set = new Set<number>();
    for (const m of findMatches) set.add(m.lineIndex);
    return set;
  }, [findMatches]);

  const jumpToFindMatch = useCallback(
    (idx: number) => {
      if (findMatches.length === 0) return;
      const safeIdx = ((idx % findMatches.length) + findMatches.length) % findMatches.length;
      setCurrentFindMatchIdx(safeIdx);
      const m = findMatches[safeIdx];
      setActiveTab('write');
      focusLine(m.lineIndex, m.end);
    },
    [findMatches, focusLine]
  );

  const handleReplaceNext = useCallback(() => {
    if (findMatches.length === 0) return;
    const safeIdx = currentFindMatchIdx % findMatches.length;
    const m = findMatches[safeIdx];
    updateDraft((prev) => {
      const lines = (prev.body || '').replace(/\r\n?/g, '\n').split('\n');
      const line = lines[m.lineIndex] ?? '';
      lines[m.lineIndex] =
        line.slice(0, m.start) + replaceQuery + line.slice(m.end);
      return { ...prev, body: lines.join('\n') };
    });
  }, [currentFindMatchIdx, findMatches, replaceQuery, updateDraft]);

  const handleReplaceAll = useCallback(() => {
    if (!findQuery || findMatches.length === 0) return;
    const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped, findMatchCase ? 'g' : 'gi');
    updateDraft((prev) => ({
      ...prev,
      body: (prev.body || '').replace(re, replaceQuery),
    }));
    onNotify('Replaced all', `Replaced ${findMatches.length} occurrence(s).`);
  }, [findMatchCase, findMatches.length, findQuery, onNotify, replaceQuery, updateDraft]);

  const handleCreateNewScreenplay = () => {
    flushDraftNow();
    const created = createBlankScreenplayItem();
    onUpsertItem(created);
    onSelectItemId(created.id);
    setActiveTab('write');
  };

  const handleSceneJump = (lineIndex: number) => {
    setActiveTab('write');
    setFocusMode(false);
    focusLine(lineIndex, 0);
  };

  const handleMoveScene = (fromIdx: number, toIdx: number) => {
    if (
      !draftItem ||
      fromIdx === toIdx ||
      toIdx < 0 ||
      toIdx >= parsedDoc.scenes.length
    ) {
      return;
    }
    flushDraftNow();
    const reordered = reorderSceneInFountainText(draftItem.body, fromIdx, toIdx);
    const updated: WorkspaceItem<ScreenplayItemData> = {
      ...draftItem,
      body: reordered,
      updatedAt: Date.now(),
    };
    setDraftItem(updated);
    draftItemRef.current = updated;
    isDirtyRef.current = false;
    setDebouncedBody(reordered);
    onUpsertItem(updated);
  };

  const handleSaveManualVersion = async () => {
    if (!draftItem) return;
    flushDraftNow();
    setSavingVersion(true);
    try {
      const saved = await onSaveVersion(
        draftItem,
        versionNote.trim() || 'Manual snapshot'
      );
      setVersions((prev) => [saved, ...prev]);
      setVersionNote('');
      onNotify('Version saved', saved.summary);
    } catch (err) {
      onNotify(
        'Could not save version',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setSavingVersion(false);
    }
  };

  const handleApplyVersionRestore = (ver: ItemVersion) => {
    if (!draftItem) return;
    const snap = ver.snapshot;
    const nextData = normalizeScreenplayData(
      snap.data as Partial<ScreenplayItemData>
    );
    const restored: WorkspaceItem<ScreenplayItemData> = {
      ...draftItem,
      title: snap.title || draftItem.title,
      body: typeof snap.body === 'string' ? snap.body : draftItem.body,
      tags: Array.isArray(snap.tags) ? [...snap.tags] : draftItem.tags,
      links: Array.isArray(snap.links) ? [...snap.links] : draftItem.links,
      updatedAt: Date.now(),
      data: nextData,
    };
    setDraftItem(restored);
    draftItemRef.current = restored;
    isDirtyRef.current = false;
    setDebouncedBody(restored.body);
    onUpsertItem(restored);
    setCompareVersion(null);
    setActiveTab('write');
    onNotify('Version restored', 'Restored selected script snapshot.');
  };

  // Exports
  const handleExportFountain = () => {
    if (!draftItem) return;
    flushDraftNow();
    const text = exportFountainText({
      title: draftItem.title,
      author: draftItem.data.author,
      draftLabel: draftItem.data.draftLabel,
      body: draftItem.body,
    });
    downloadTextFile(`${sanitizeFilename(draftItem.title)}.fountain`, text);
    setExportMenuOpen(false);
    onNotify('Exported .fountain', `${draftItem.title}.fountain downloaded.`);
  };

  const handleExportTxt = () => {
    if (!draftItem) return;
    flushDraftNow();
    const text = exportPlainText({
      title: draftItem.title,
      author: draftItem.data.author,
      draftLabel: draftItem.data.draftLabel,
      body: draftItem.body,
    });
    downloadTextFile(`${sanitizeFilename(draftItem.title)}.txt`, text);
    setExportMenuOpen(false);
    onNotify('Exported .txt', `${draftItem.title}.txt downloaded.`);
  };

  const handleExportPdf = () => {
    if (!draftItem) return;
    flushDraftNow();
    setExportMenuOpen(false);
    setIsPrinting(true);
    document.body.classList.add('screenplay-printing');

    const cleanup = () => {
      document.body.classList.remove('screenplay-printing');
      setIsPrinting(false);
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.print();
        // Fallback cleanup if browser doesn't emit afterprint promptly
        window.setTimeout(() => {
          if (document.body.classList.contains('screenplay-printing')) {
            cleanup();
          }
        }, 1500);
      });
    });
  };

  // Import .fountain / .txt
  const handleImportFileChosen = async (file: File) => {
    const content = await file.text();
    const baseName = file.name.replace(/\.(fountain|txt|md)$/i, '').trim() || 'Imported screenplay';
    setImportTitleFallback(baseName);
    setImportText(content);
    setImportModalOpen(true);
  };

  const handleConfirmImport = () => {
    const parsedImport = parseImportedScreenplayText(importText, importTitleFallback);
    if (!parsedImport.body.trim() && !parsedImport.title.trim()) {
      onNotify('Nothing to import', 'Paste or load a Fountain or plain text script first.');
      return;
    }

    if (importTargetMode === 'replace' && draftItem) {
      const updated: WorkspaceItem<ScreenplayItemData> = {
        ...draftItem,
        title: parsedImport.title || draftItem.title,
        body: parsedImport.body,
        updatedAt: Date.now(),
        data: {
          ...draftItem.data,
          author: parsedImport.author || draftItem.data.author,
          draftLabel: parsedImport.draftLabel || draftItem.data.draftLabel,
        },
      };
      setDraftItem(updated);
      draftItemRef.current = updated;
      isDirtyRef.current = false;
      setDebouncedBody(updated.body);
      onUpsertItem(updated);
      onNotify('Imported script', `Updated "${updated.title}".`);
    } else {
      flushDraftNow();
      const created = createBlankScreenplayItem({
        title: parsedImport.title,
        author: parsedImport.author,
        draftLabel: parsedImport.draftLabel,
        body: parsedImport.body,
      });
      onUpsertItem(created);
      onSelectItemId(created.id);
      setActiveTab('write');
      onNotify('Imported script', `Created "${created.title}".`);
    }

    setImportModalOpen(false);
    setImportText('');
  };

  const handleAddTag = (raw: string) => {
    if (!draftItem) return;
    const norm = normalizeTagName(raw);
    if (!norm) return;
    if (draftItem.tags.includes(norm) || draftItem.tags.length >= 8) {
      setTagInput('');
      return;
    }
    const next = {
      ...draftItem,
      tags: [...draftItem.tags, norm],
      updatedAt: Date.now(),
    };
    setDraftItem(next);
    draftItemRef.current = next;
    isDirtyRef.current = false;
    onUpsertItem(next);
    setTagInput('');
  };

  const handleRemoveTag = (tag: string) => {
    if (!draftItem) return;
    const next = {
      ...draftItem,
      tags: draftItem.tags.filter((t) => t !== tag),
      updatedAt: Date.now(),
    };
    setDraftItem(next);
    draftItemRef.current = next;
    isDirtyRef.current = false;
    onUpsertItem(next);
  };

  const handleLinkProduction = (nextProdId: string) => {
    if (!draftItem) return;
    const prevProdId = draftItem.data.productionId;
    const cleanedLinks = draftItem.links.filter((id) => id !== prevProdId);
    const nextLinks = nextProdId
      ? Array.from(new Set([nextProdId, ...cleanedLinks]))
      : cleanedLinks;
    const next: WorkspaceItem<ScreenplayItemData> = {
      ...draftItem,
      links: nextLinks,
      updatedAt: Date.now(),
      data: {
        ...draftItem.data,
        productionId: nextProdId,
      },
    };
    setDraftItem(next);
    draftItemRef.current = next;
    isDirtyRef.current = false;
    onUpsertItem(next);
  };

  const outgoingLinks = useMemo(
    () => (draftItem ? getOutgoingLinks(draftItem, allItems) : []),
    [allItems, draftItem]
  );

  const incomingBacklinks = useMemo(
    () => (draftItem ? getIncomingBacklinks(draftItem.id, allItems) : []),
    [allItems, draftItem]
  );

  const linkCandidates = useMemo(() => {
    if (!draftItem) return [];
    const q = linkQuery.trim().toLowerCase();
    if (!q) return [];
    const linkedSet = new Set(draftItem.links);
    return allItems
      .filter(
        (i) =>
          i.archivedAt === null &&
          i.id !== draftItem.id &&
          !linkedSet.has(i.id) &&
          i.title.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [allItems, draftItem, linkQuery]);

  const printPortalNode =
    isPrinting && draftItem && typeof document !== 'undefined'
      ? createPortal(
          <div className="screenplay-print-portal" aria-hidden="true">
            <style>{`@page { size: ${paperSize === 'a4' ? 'A4' : 'letter'}; margin: 0; }`}</style>
            {paginated.pages.map((page) => {
              const pageWidth = paperSize === 'a4' ? '210mm' : '8.5in';
              const pageHeight = paperSize === 'a4' ? '297mm' : '11in';
              return (
                <div
                  key={page.pageNumber}
                  className="screenplay-print-page"
                  style={{ width: pageWidth, height: pageHeight }}
                >
                  {page.showPageNumber ? (
                    <div className="screenplay-print-page-number">
                      {page.pageNumber}.
                    </div>
                  ) : null}
                  {page.lines.map((line) => {
                    if (line.type === 'blank') {
                      return <div key={line.id} style={{ height: '16px' }} />;
                    }
                    const style: React.CSSProperties = {
                      minHeight: '16px',
                      lineHeight: '16px',
                      whiteSpace: 'pre-wrap',
                      color: '#000000',
                    };
                    if (line.type === 'scene_heading') {
                      style.fontWeight = 700;
                      style.textTransform = 'uppercase';
                    } else if (line.type === 'character') {
                      style.paddingLeft = `${characterIndentIn}in`;
                      style.textTransform = 'uppercase';
                    } else if (line.type === 'dialogue') {
                      style.paddingLeft = `${dialogueIndentIn}in`;
                      style.maxWidth = `${dialogueIndentIn + dialogueWidthIn}in`;
                    } else if (line.type === 'parenthetical') {
                      style.paddingLeft = `${parentheticalIndentIn}in`;
                      style.maxWidth = `${parentheticalIndentIn + 2.5}in`;
                    } else if (line.type === 'transition') {
                      style.textAlign = 'right';
                      style.textTransform = 'uppercase';
                    } else if (line.type === 'centered') {
                      style.textAlign = 'center';
                    } else if (line.type === 'more') {
                      style.paddingLeft = `${characterIndentIn}in`;
                    }
                    return (
                      <div key={line.id} style={style}>
                        {line.text}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>,
          document.body
        )
      : null;

  // Focus mode renders clean full-screen Paper/Ink sheet only
  if (focusMode && draftItem) {
    return (
      <>
        <div className="fixed inset-0 z-50 bg-[var(--bg-page)] text-[var(--text-primary)] flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-4 sm:px-8 py-3 border-b border-[var(--border-hairline)]">
            <div className="text-[13px] text-[var(--text-secondary)] truncate">
              {draftItem.title || 'Untitled screenplay'} · {runtimeSummary}
            </div>
            <button
              type="button"
              onClick={() => setFocusMode(false)}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>Exit focus</span>
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-3 sm:px-8 py-6 sm:py-10">
            <div className="mx-auto w-full max-w-[816px] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 sm:px-[0.9in] py-6 sm:py-10">
              <div className="space-y-0.5">
                {rawLines.map((lineText, idx) => (
                  <FountainLineInput
                    key={idx}
                    lineIndex={idx}
                    value={lineText}
                    effectiveType={getEffectiveLineType(idx)}
                    isActive={activeLineIndex === idx}
                    isHighlighted={highlightedLineSet.has(idx)}
                    dialogueIndentIn={dialogueIndentIn}
                    dialogueWidthIn={dialogueWidthIn}
                    parentheticalIndentIn={parentheticalIndentIn}
                    characterIndentIn={characterIndentIn}
                    registerRef={registerLineRef}
                    onFocusLine={(lIdx) => setActiveLineIndex(lIdx)}
                    onChangeLine={handleLineChange}
                    onKeyDownLine={handleLineKeyDown}
                    onPasteLine={handleLinePaste}
                    suggestions={
                      activeLineIndex === idx ? autocompleteSuggestions : []
                    }
                    suggestionIndex={suggestionIndex}
                    onSelectSuggestion={(s) => applySuggestion(idx, s)}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Mobile element bar in focus mode */}
          <div className="md:hidden border-t border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 py-1.5 overflow-x-auto">
            <div className="flex items-center gap-1 min-w-max">
              {QUICK_ELEMENT_BUTTONS.map((btn) => (
                <button
                  key={btn.type}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyQuickElementType(activeLineIndex, btn.type);
                  }}
                  className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        {printPortalNode}
      </>
    );
  }

  return (
    <>
      <div className="mx-auto w-full max-w-[1440px]">
        <div className="grid grid-cols-1 lg:grid-cols-[270px_minmax(0,1fr)] gap-6 items-start">
          {/* Left Pane: Screenplay List */}
          <aside
            className={`${
              selectedItemId ? 'hidden lg:block' : 'block'
            } rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 space-y-3`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
                Screenplays
              </h2>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setImportTargetMode('new');
                    setImportText('');
                    setImportModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] px-2 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import</span>
                </button>
                <button
                  type="button"
                  onClick={handleCreateNewScreenplay}
                  className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--accent)] px-2.5 py-1 text-[12px] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New</span>
                </button>
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter scripts..."
                className="w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] pl-8 pr-2.5 py-1.5 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--border-strong)]"
              />
            </div>

            {productions.length > 0 ? (
              <div>
                <select
                  value={productionFilter}
                  onChange={(e) => setProductionFilter(e.target.value)}
                  aria-label="Filter by production"
                  className="w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] focus:outline-none focus:border-[var(--border-strong)]"
                >
                  <option value="all">All productions</option>
                  {productions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="space-y-1">
              {filteredScreenplays.length === 0 ? (
                <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
                  No screenplays yet.
                </div>
              ) : (
                filteredScreenplays.map((sp) => {
                  const active = sp.id === selectedItemId;
                  const spData = normalizeScreenplayData(sp.data);
                  const prodTitle = spData.productionId
                    ? productions.find((p) => p.id === spData.productionId)?.title
                    : '';
                  return (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => onSelectItemId(sp.id)}
                      className={`w-full text-left rounded-[6px] border px-3 py-2.5 transition-colors ${
                        active
                          ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
                          : 'border-transparent hover:bg-[var(--bg-subtle)]/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                          {sp.title || 'Untitled screenplay'}
                        </span>
                        <span className="shrink-0 text-[11px] text-[var(--text-muted)] tabular-nums">
                          {formatRelativeTime(sp.updatedAt)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
                        <span className="truncate">
                          {spData.draftLabel || 'Draft 1'}
                          {spData.author ? ` · ${spData.author}` : ''}
                        </span>
                        {prodTitle ? (
                          <span className="shrink-0 text-[11px] text-[var(--text-muted)] truncate max-w-[110px]">
                            {prodTitle}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right Pane: Active Screenplay Workspace */}
          <section
            className={`${
              selectedItemId ? 'block' : 'hidden lg:block'
            } min-w-0 space-y-4`}
          >
            {!draftItem ? (
              <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-6 py-16 text-center space-y-3">
                <h1 className="font-display text-[20px] font-medium text-[var(--text-primary)]">
                  Screenplay
                </h1>
                <p className="text-[14px] text-[var(--text-secondary)] max-w-md mx-auto">
                  Write scripts in Fountain format, review formatted pages and estimated runtime, reorder scenes, and export clean PDF or Fountain drafts.
                </p>
                <div className="flex items-center justify-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleCreateNewScreenplay}
                    className="rounded-[6px] bg-[var(--accent)] px-3.5 py-2 text-[13px] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
                  >
                    New screenplay
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setImportTargetMode('new');
                      setImportText('');
                      setImportModalOpen(true);
                    }}
                    className="rounded-[6px] border border-[var(--border-hairline)] px-3.5 py-2 text-[13px] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    Import .fountain / .txt
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Back button on phones */}
                <div className="lg:hidden">
                  <button
                    type="button"
                    onClick={() => {
                      flushDraftNow();
                      onSelectItemId(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>All screenplays</span>
                  </button>
                </div>

                {/* Script Header & Controls */}
                <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3.5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <input
                        type="text"
                        value={draftItem.title}
                        onChange={(e) =>
                          updateDraft((prev) => ({ ...prev, title: e.target.value }))
                        }
                        placeholder="Untitled screenplay"
                        aria-label="Screenplay title"
                        className="w-full bg-transparent border-0 p-0 font-display text-[20px] font-medium text-[var(--text-primary)] focus:outline-none"
                      />
                      <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                        {draftItem.data.draftLabel || 'Draft 1'}
                        {draftItem.data.author ? ` · ${draftItem.data.author}` : ''}
                        {' · '}
                        {runtimeSummary}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setFindOpen((v) => !v)}
                        className={`rounded-[6px] border px-2.5 py-1 text-[12px] transition-colors ${
                          findOpen
                            ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                            : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        Find
                      </button>

                      <button
                        type="button"
                        onClick={() => setFocusMode(true)}
                        title="Focus mode (Ctrl/Cmd + .)"
                        className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        <span>Focus</span>
                      </button>

                      {/* Export Dropdown */}
                      <div className="relative" ref={exportMenuRef}>
                        <button
                          type="button"
                          onClick={() => setExportMenuOpen((v) => !v)}
                          className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Export</span>
                        </button>
                        {exportMenuOpen ? (
                          <div
                            className="absolute right-0 top-full z-30 mt-1 w-44 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] py-1"
                            style={{ boxShadow: 'var(--shadow-overlay)' }}
                          >
                            <button
                              type="button"
                              onClick={handleExportFountain}
                              className="w-full px-3 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                            >
                              Export .fountain
                            </button>
                            <button
                              type="button"
                              onClick={handleExportTxt}
                              className="w-full px-3 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                            >
                              Export .txt
                            </button>
                            <button
                              type="button"
                              onClick={handleExportPdf}
                              className="w-full px-3 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                            >
                              Export PDF (Courier)
                            </button>
                          </div>
                        ) : null}
                      </div>

                      {/* Overflow Menu */}
                      <div className="relative" ref={itemMenuRef}>
                        <button
                          type="button"
                          onClick={() => {
                            setItemMenuOpen((v) => !v);
                            setConfirmDeleteForever(false);
                          }}
                          aria-label="More script actions"
                          className="rounded-[6px] border border-[var(--border-hairline)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <MoreHorizontal className="w-3.5 h-3.5" />
                        </button>
                        {itemMenuOpen ? (
                          <div
                            className="absolute right-0 top-full z-30 mt-1 w-48 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] py-1"
                            style={{ boxShadow: 'var(--shadow-overlay)' }}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setItemMenuOpen(false);
                                setImportTargetMode('replace');
                                setImportText('');
                                setImportModalOpen(true);
                              }}
                              className="w-full px-3 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                            >
                              Import into this script
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                flushDraftNow();
                                setItemMenuOpen(false);
                                const dup = onDuplicateItem(draftItem);
                                onSelectItemId(dup.id);
                              }}
                              className="w-full px-3 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                            >
                              Duplicate script
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setItemMenuOpen(false);
                                onArchiveItem(draftItem.id);
                                onSelectItemId(null);
                              }}
                              className="w-full px-3 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                            >
                              Move to trash
                            </button>
                            {!confirmDeleteForever ? (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteForever(true)}
                                className="w-full px-3 py-1.5 text-left text-[12px] text-[var(--accent)] hover:bg-[var(--bg-subtle)]"
                              >
                                Delete forever
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setItemMenuOpen(false);
                                  onDeleteForeverItem(draftItem.id);
                                  onSelectItemId(null);
                                }}
                                className="w-full px-3 py-1.5 text-left text-[12px] font-medium text-[var(--accent)] bg-[var(--accent-soft)]"
                              >
                                Confirm permanent delete
                              </button>
                            )}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Mode Tabs & Panel Toggles */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5">
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: 'write', label: 'Write' },
                          { id: 'page', label: 'Page' },
                          { id: 'info', label: 'Info' },
                          { id: 'versions', label: `Versions (${versions.length})` },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setActiveTab(tab.id)}
                          className={`rounded-[6px] px-2.5 py-1 text-[12px] transition-colors ${
                            activeTab === tab.id
                              ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    {(activeTab === 'write' || activeTab === 'page') && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setShowScenesPanel((v) => !v)}
                          className={`rounded-[6px] border px-2 py-1 text-[12px] ${
                            showScenesPanel
                              ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                              : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                          }`}
                        >
                          Scenes ({parsedDoc.scenes.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowCharsPanel((v) => !v)}
                          className={`rounded-[6px] border px-2 py-1 text-[12px] ${
                            showCharsPanel
                              ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                              : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                          }`}
                        >
                          Characters ({parsedDoc.characters.length})
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Size Warning (~800 KB threshold) */}
                  {draftByteSize >= SCREENPLAY_SIZE_WARNING_BYTES ? (
                    <div className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                      This script is {Math.round(draftByteSize / 1024)} KB, approaching the 1 MiB document cap. Consider splitting it into a new script, for example one per episode.
                    </div>
                  ) : null}

                  {/* Find & Replace Bar */}
                  {findOpen ? (
                    <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-2.5 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={findQuery}
                        onChange={(e) => {
                          setFindQuery(e.target.value);
                          setCurrentFindMatchIdx(0);
                        }}
                        placeholder="Find..."
                        aria-label="Find in screenplay"
                        className="min-w-[140px] flex-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-1 text-[12px] text-[var(--text-primary)] focus:outline-none"
                      />
                      <input
                        type="text"
                        value={replaceQuery}
                        onChange={(e) => setReplaceQuery(e.target.value)}
                        placeholder="Replace with..."
                        aria-label="Replace text"
                        className="min-w-[140px] flex-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-1 text-[12px] text-[var(--text-primary)] focus:outline-none"
                      />
                      <label className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={findMatchCase}
                          onChange={(e) => setFindMatchCase(e.target.checked)}
                        />
                        <span>Case</span>
                      </label>
                      <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        {findMatches.length > 0
                          ? `${(currentFindMatchIdx % findMatches.length) + 1} / ${findMatches.length}`
                          : '0 matches'}
                      </span>
                      <button
                        type="button"
                        onClick={() => jumpToFindMatch(currentFindMatchIdx - 1)}
                        disabled={findMatches.length === 0}
                        className="rounded-[6px] border border-[var(--border-hairline)] px-2 py-1 text-[12px] text-[var(--text-secondary)] disabled:opacity-40"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        onClick={() => jumpToFindMatch(currentFindMatchIdx + 1)}
                        disabled={findMatches.length === 0}
                        className="rounded-[6px] border border-[var(--border-hairline)] px-2 py-1 text-[12px] text-[var(--text-secondary)] disabled:opacity-40"
                      >
                        Next
                      </button>
                      <button
                        type="button"
                        onClick={handleReplaceNext}
                        disabled={findMatches.length === 0}
                        className="rounded-[6px] border border-[var(--border-hairline)] px-2 py-1 text-[12px] text-[var(--text-primary)] disabled:opacity-40"
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        onClick={handleReplaceAll}
                        disabled={findMatches.length === 0}
                        className="rounded-[6px] border border-[var(--border-hairline)] px-2 py-1 text-[12px] text-[var(--text-primary)] disabled:opacity-40"
                      >
                        Replace all
                      </button>
                      <button
                        type="button"
                        onClick={() => setFindOpen(false)}
                        aria-label="Close find bar"
                        className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : null}
                </div>

                {/* Write / Page Body + Optional Collapsible Side Panels */}
                {(activeTab === 'write' || activeTab === 'page') && (
                  <div
                    className={`grid grid-cols-1 gap-4 items-start ${
                      showScenesPanel || showCharsPanel
                        ? 'xl:grid-cols-[minmax(0,1fr)_260px]'
                        : ''
                    }`}
                  >
                    <div className="min-w-0 space-y-3">
                      {activeTab === 'write' ? (
                        <div className="space-y-2">
                          {/* Subtle Fountain Element Selector & Shortcuts hint on desktop */}
                          <div className="hidden md:flex items-center justify-between gap-2 px-1 text-[11px] text-[var(--text-muted)]">
                            <div className="flex items-center gap-1">
                              {QUICK_ELEMENT_BUTTONS.map((btn) => {
                                const eff = getEffectiveLineType(activeLineIndex);
                                const isCurrent = eff === btn.type;
                                return (
                                  <button
                                    key={btn.type}
                                    type="button"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      applyQuickElementType(activeLineIndex, btn.type);
                                    }}
                                    className={`rounded-[4px] px-2 py-0.5 border text-[11px] ${
                                      isCurrent
                                        ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                                        : 'border-transparent hover:border-[var(--border-hairline)] text-[var(--text-secondary)]'
                                    }`}
                                  >
                                    {btn.label}
                                  </button>
                                );
                              })}
                            </div>
                            <span>Tab on empty line cycles · Ctrl/Cmd+1–6 sets type</span>
                          </div>

                          {/* Single-Column Courier Fountain Sheet */}
                          <div
                            onClick={(e) => {
                              if (e.target === e.currentTarget && rawLines.length > 0) {
                                focusLine(rawLines.length - 1);
                              }
                            }}
                            className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 sm:px-8 py-5 sm:py-8 min-h-[520px] cursor-text"
                          >
                            <div className="space-y-0.5 max-w-[6.5in] mx-auto">
                              {rawLines.map((lineText, idx) => (
                                <FountainLineInput
                                  key={idx}
                                  lineIndex={idx}
                                  value={lineText}
                                  effectiveType={getEffectiveLineType(idx)}
                                  isActive={activeLineIndex === idx}
                                  isHighlighted={highlightedLineSet.has(idx)}
                                  dialogueIndentIn={dialogueIndentIn}
                                  dialogueWidthIn={dialogueWidthIn}
                                  parentheticalIndentIn={parentheticalIndentIn}
                                  characterIndentIn={characterIndentIn}
                                  registerRef={registerLineRef}
                                  onFocusLine={(lIdx) => setActiveLineIndex(lIdx)}
                                  onChangeLine={handleLineChange}
                                  onKeyDownLine={handleLineKeyDown}
                                  onPasteLine={handleLinePaste}
                                  suggestions={
                                    activeLineIndex === idx
                                      ? autocompleteSuggestions
                                      : []
                                  }
                                  suggestionIndex={suggestionIndex}
                                  onSelectSuggestion={(s) => applySuggestion(idx, s)}
                                />
                              ))}
                            </div>
                          </div>

                          {/* Phone Sticky Accessory Element Toolbar */}
                          <div className="md:hidden sticky bottom-[68px] z-20 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 py-1.5 overflow-x-auto">
                            <div className="flex items-center gap-1 min-w-max">
                              {QUICK_ELEMENT_BUTTONS.map((btn) => {
                                const eff = getEffectiveLineType(activeLineIndex);
                                const isCurrent = eff === btn.type;
                                return (
                                  <button
                                    key={btn.type}
                                    type="button"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      applyQuickElementType(activeLineIndex, btn.type);
                                    }}
                                    className={`px-2.5 py-1.5 rounded-[6px] border text-[12px] ${
                                      isCurrent
                                        ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                                        : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                                    }`}
                                  >
                                    {btn.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      ) : (
                        /* Page View */
                        <div className="space-y-4">
                          <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)] px-1">
                            <span>
                              {paperSize === 'a4' ? 'A4' : 'US Letter'} · {paginated.linesPerPage} lines per page
                            </span>
                            <span className="tabular-nums">{runtimeSummary}</span>
                          </div>
                          {paginated.pages.map((page) => (
                            <ScaledPageSheet
                              key={page.pageNumber}
                              page={page}
                              paperSize={paperSize}
                              dialogueIndentIn={dialogueIndentIn}
                              dialogueWidthIn={dialogueWidthIn}
                              parentheticalIndentIn={parentheticalIndentIn}
                              characterIndentIn={characterIndentIn}
                            />
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Collapsible Scenes & Characters Panels */}
                    {(showScenesPanel || showCharsPanel) && (
                      <aside className="space-y-3">
                        {showScenesPanel ? (
                          <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 space-y-2">
                            <button
                              type="button"
                              onClick={() => setShowScenesPanel((v) => !v)}
                              className="w-full flex items-center justify-between text-[12px] font-medium text-[var(--text-primary)]"
                            >
                              <span>Scenes ({paginated.scenes.length})</span>
                              <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                            </button>
                            {paginated.scenes.length === 0 ? (
                              <p className="text-[12px] text-[var(--text-muted)]">
                                Start a line with INT. or EXT. to add a scene heading.
                              </p>
                            ) : (
                              <div className="space-y-1">
                                {paginated.scenes.map((sc, idx) => (
                                  <div
                                    key={`${sc.lineIndex}-${idx}`}
                                    draggable
                                    onDragStart={() => setDraggingSceneIndex(idx)}
                                    onDragOver={(e) => e.preventDefault()}
                                    onDrop={(e) => {
                                      e.preventDefault();
                                      if (
                                        draggingSceneIndex !== null &&
                                        draggingSceneIndex !== idx
                                      ) {
                                        handleMoveScene(draggingSceneIndex, idx);
                                      }
                                      setDraggingSceneIndex(null);
                                    }}
                                    onDragEnd={() => setDraggingSceneIndex(null)}
                                    className={`group rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2.5 py-1.5 space-y-1 ${
                                      draggingSceneIndex === idx ? 'opacity-50' : ''
                                    }`}
                                  >
                                    <div className="flex items-start justify-between gap-2">
                                      <button
                                        type="button"
                                        onClick={() => handleSceneJump(sc.lineIndex)}
                                        className="text-left text-[12px] font-medium text-[var(--text-primary)] hover:underline break-words flex-1"
                                      >
                                        {sc.sceneNumber}. {sc.heading}
                                      </button>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] tabular-nums">
                                      <span>
                                        p. {sc.pageNumber} ·{' '}
                                        {formatSceneRuntimeLabel(sc.estimatedMinutes)}
                                      </span>
                                      <div className="flex items-center gap-1 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
                                        <button
                                          type="button"
                                          onClick={() => handleMoveScene(idx, idx - 1)}
                                          disabled={idx === 0}
                                          aria-label={`Move scene ${sc.sceneNumber} up`}
                                          className="p-0.5 rounded hover:bg-[var(--bg-subtle)] disabled:opacity-30"
                                        >
                                          <ArrowUp className="w-3 h-3" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleMoveScene(idx, idx + 1)}
                                          disabled={idx === paginated.scenes.length - 1}
                                          aria-label={`Move scene ${sc.sceneNumber} down`}
                                          className="p-0.5 rounded hover:bg-[var(--bg-subtle)] disabled:opacity-30"
                                        >
                                          <ArrowDown className="w-3 h-3" />
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : null}

                        {showCharsPanel ? (
                          <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 space-y-2">
                            <button
                              type="button"
                              onClick={() => setShowCharsPanel((v) => !v)}
                              className="w-full flex items-center justify-between text-[12px] font-medium text-[var(--text-primary)]"
                            >
                              <span>Characters ({parsedDoc.characters.length})</span>
                              <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                            </button>
                            {parsedDoc.characters.length === 0 ? (
                              <p className="text-[12px] text-[var(--text-muted)]">
                                No speaking characters detected yet.
                              </p>
                            ) : (
                              <div className="divide-y divide-[var(--border-hairline)]">
                                {parsedDoc.characters.map((ch) => (
                                  <div
                                    key={ch.name}
                                    className="py-1.5 flex items-center justify-between gap-2 text-[12px]"
                                  >
                                    <span className="font-mono text-[var(--text-primary)] truncate">
                                      {ch.name}
                                    </span>
                                    <span className="shrink-0 text-[var(--text-muted)] tabular-nums">
                                      {ch.dialogueLines}{' '}
                                      {ch.dialogueLines === 1 ? 'line' : 'lines'}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : null}
                      </aside>
                    )}
                  </div>
                )}

                {/* Info Tab */}
                {activeTab === 'info' && (
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 sm:p-6 space-y-5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <label className="space-y-1 block">
                        <span className="text-[12px] text-[var(--text-secondary)]">
                          Title
                        </span>
                        <input
                          type="text"
                          value={draftItem.title}
                          onChange={(e) =>
                            updateDraft((prev) => ({ ...prev, title: e.target.value }))
                          }
                          className="w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                        />
                      </label>

                      <label className="space-y-1 block">
                        <span className="text-[12px] text-[var(--text-secondary)]">
                          Author
                        </span>
                        <input
                          type="text"
                          value={draftItem.data.author}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              data: { ...prev.data, author: e.target.value },
                            }))
                          }
                          placeholder="Writer name"
                          className="w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                        />
                      </label>

                      <label className="space-y-1 block">
                        <span className="text-[12px] text-[var(--text-secondary)]">
                          Draft label
                        </span>
                        <input
                          type="text"
                          value={draftItem.data.draftLabel}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              data: { ...prev.data, draftLabel: e.target.value },
                            }))
                          }
                          placeholder="Draft 1"
                          className="w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                        />
                      </label>

                      <label className="space-y-1 block">
                        <span className="text-[12px] text-[var(--text-secondary)]">
                          Target runtime
                        </span>
                        <input
                          type="text"
                          value={draftItem.data.targetRuntime}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              data: { ...prev.data, targetRuntime: e.target.value },
                            }))
                          }
                          placeholder="e.g. 1:00 or 12 min"
                          className="w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                        />
                      </label>
                    </div>

                    <label className="space-y-1 block">
                      <span className="text-[12px] text-[var(--text-secondary)]">
                        Production
                      </span>
                      <select
                        value={draftItem.data.productionId}
                        onChange={(e) => handleLinkProduction(e.target.value)}
                        className="w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                      >
                        <option value="">No production linked</option>
                        {productions.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1 block">
                      <span className="text-[12px] text-[var(--text-secondary)]">
                        Logline
                      </span>
                      <textarea
                        rows={2}
                        value={draftItem.data.logline}
                        onChange={(e) =>
                          updateDraft((prev) => ({
                            ...prev,
                            data: { ...prev.data, logline: e.target.value },
                          }))
                        }
                        placeholder="One or two sentences summarizing the story..."
                        className="w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-2 text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                      />
                    </label>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <label className="space-y-1 block">
                        <span className="text-[12px] text-[var(--text-secondary)]">
                          Hook (first three seconds)
                        </span>
                        <textarea
                          rows={2}
                          value={draftItem.data.hook}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              data: { ...prev.data, hook: e.target.value },
                            }))
                          }
                          placeholder="Opening image or question..."
                          className="w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-2 text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                        />
                      </label>

                      <label className="space-y-1 block">
                        <span className="text-[12px] text-[var(--text-secondary)]">
                          Cliffhanger
                        </span>
                        <textarea
                          rows={2}
                          value={draftItem.data.cliffhanger}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              data: { ...prev.data, cliffhanger: e.target.value },
                            }))
                          }
                          placeholder="Closing turn or unresolved question..."
                          className="w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-2 text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                        />
                      </label>
                    </div>

                    {/* Tags */}
                    <div className="space-y-2 border-t border-[var(--border-hairline)] pt-4">
                      <div className="text-[12px] text-[var(--text-secondary)]">Tags</div>
                      <div className="flex flex-wrap items-center gap-2">
                        {draftItem.tags.map((tag) => (
                          <span
                            key={tag}
                            className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-hairline)] px-2 py-0.5 text-[12px] text-[var(--text-primary)]"
                          >
                            <span>#{tag}</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveTag(tag)}
                              aria-label={`Remove tag ${tag}`}
                              className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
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
                          list="screenplay-tag-suggestions"
                          placeholder="Add tag..."
                          className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2.5 py-1 text-[12px] text-[var(--text-primary)] focus:outline-none"
                        />
                        <datalist id="screenplay-tag-suggestions">
                          {allWorkspaceTags.map((t) => (
                            <option key={t} value={t} />
                          ))}
                        </datalist>
                      </div>
                    </div>

                    {/* Links & Backlinks */}
                    <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                      <div className="space-y-2">
                        <div className="text-[12px] text-[var(--text-secondary)]">
                          Links
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {outgoingLinks.map((linked) => (
                            <div
                              key={linked.id}
                              className="inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--border-hairline)] px-2 py-0.5 text-[12px]"
                            >
                              <button
                                type="button"
                                onClick={() => onOpenLinkedItem(linked)}
                                className="text-[var(--text-primary)] hover:underline"
                              >
                                {linked.title || 'Untitled'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  updateDraft((prev) => ({
                                    ...prev,
                                    links: prev.links.filter((id) => id !== linked.id),
                                  }))
                                }
                                aria-label={`Unlink ${linked.title}`}
                                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                        <div className="relative max-w-sm">
                          <input
                            type="text"
                            value={linkQuery}
                            onChange={(e) => setLinkQuery(e.target.value)}
                            placeholder="Link another item..."
                            className="w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2.5 py-1 text-[12px] text-[var(--text-primary)] focus:outline-none"
                          />
                          {linkCandidates.length > 0 ? (
                            <div className="mt-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] py-1">
                              {linkCandidates.map((cand) => (
                                <button
                                  key={cand.id}
                                  type="button"
                                  onClick={() => {
                                    updateDraft((prev) => ({
                                      ...prev,
                                      links: Array.from(new Set([...prev.links, cand.id])),
                                    }));
                                    setLinkQuery('');
                                  }}
                                  className="w-full px-2.5 py-1 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between"
                                >
                                  <span className="truncate">{cand.title}</span>
                                  <span className="text-[11px] text-[var(--text-muted)]">
                                    {cand.type}
                                  </span>
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </div>

                      {incomingBacklinks.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="text-[12px] text-[var(--text-secondary)]">
                            Linked from
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {incomingBacklinks.map((src) => (
                              <button
                                key={src.id}
                                type="button"
                                onClick={() => onOpenLinkedItem(src)}
                                className="rounded-[4px] border border-[var(--border-hairline)] px-2 py-0.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                              >
                                {src.title || 'Untitled'}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>
                )}

                {/* Versions Tab */}
                {activeTab === 'versions' && (
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={versionNote}
                        onChange={(e) => setVersionNote(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleSaveManualVersion();
                          }
                        }}
                        placeholder="Short note for this version..."
                        className="min-w-[200px] flex-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                      />
                      <button
                        type="button"
                        disabled={savingVersion}
                        onClick={() => void handleSaveManualVersion()}
                        className="rounded-[6px] bg-[var(--accent)] px-3.5 py-1.5 text-[13px] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                      >
                        {savingVersion ? 'Saving...' : 'Save version'}
                      </button>
                    </div>

                    <p className="text-[12px] text-[var(--text-muted)]">
                      Automatic versions are saved when leaving the editor if more than 200 characters changed (at most once per hour; last 30 automatic versions kept, plus all manual versions).
                    </p>

                    {compareVersion ? (
                      <div className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-page)] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-[13px] font-medium text-[var(--text-primary)]">
                              Compare saved version with current script
                            </div>
                            <div className="text-[12px] text-[var(--text-secondary)]">
                              Saved {new Date(compareVersion.timestamp).toLocaleString()} ·{' '}
                              {compareVersion.summary}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setCompareVersion(null)}
                              className="rounded-[6px] border border-[var(--border-hairline)] px-3 py-1 text-[12px] text-[var(--text-secondary)]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleApplyVersionRestore(compareVersion)}
                              className="rounded-[6px] bg-[var(--accent)] px-3 py-1 text-[12px] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
                            >
                              Restore this version
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 space-y-1.5">
                            <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                              Saved version ({compareVersion.snapshot.title})
                            </div>
                            <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap font-mono text-[12px] text-[var(--text-primary)]">
                              {compareVersion.snapshot.body}
                            </pre>
                          </div>
                          <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 space-y-1.5">
                            <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                              Current script ({draftItem.title})
                            </div>
                            <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap font-mono text-[12px] text-[var(--text-primary)]">
                              {draftItem.body}
                            </pre>
                          </div>
                        </div>
                      </div>
                    ) : null}

                    {versions.length === 0 ? (
                      <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
                        No saved versions yet.
                      </div>
                    ) : (
                      <div className="divide-y divide-[var(--border-hairline)]">
                        {versions.map((ver) => (
                          <div
                            key={ver.id}
                            className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="text-[13px] text-[var(--text-primary)]">
                                {ver.summary || 'Saved snapshot'}
                              </div>
                              <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                                {ver.kind === 'auto' ? 'Automatic' : 'Manual'} ·{' '}
                                {new Date(ver.timestamp).toLocaleString()} ·{' '}
                                {ver.snapshot.body.length.toLocaleString()} chars
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setCompareVersion(ver)}
                              className="rounded-[6px] border border-[var(--border-hairline)] px-2.5 py-1 text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                            >
                              Restore
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Import Modal */}
      {importModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setImportModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 space-y-4"
            style={{ boxShadow: 'var(--shadow-overlay)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-medium text-[var(--text-primary)]">
                Import .fountain or .txt script
              </h3>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                ref={importFileRef}
                type="file"
                accept=".fountain,.txt,.md,text/plain"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void handleImportFileChosen(file);
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => importFileRef.current?.click()}
                className="rounded-[6px] border border-[var(--border-hairline)] px-3 py-1.5 text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
              >
                Choose .fountain / .txt file
              </button>

              {draftItem ? (
                <select
                  value={importTargetMode}
                  onChange={(e) =>
                    setImportTargetMode(
                      e.target.value === 'replace' ? 'replace' : 'new'
                    )
                  }
                  className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)]"
                >
                  <option value="new">Create new screenplay</option>
                  <option value="replace">Replace current screenplay</option>
                </select>
              ) : null}
            </div>

            <textarea
              rows={10}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder="Or paste Fountain / plain script text here..."
              className="w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-3 font-mono text-[12px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
            />

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="rounded-[6px] border border-[var(--border-hairline)] px-3 py-1.5 text-[12px] text-[var(--text-secondary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmImport}
                className="rounded-[6px] bg-[var(--accent)] px-3.5 py-1.5 text-[12px] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
              >
                Import script
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {printPortalNode}
    </>
  );
}
