import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Accessibility,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Book,
  Check,
  ChevronRight,
  Clock,
  Copy,
  Download,
  FileText,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Palette,
  Plus,
  RotateCcw,
  Sliders,
  Trash2,
  Type,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  DEFAULT_FILM_CAMERA_ANGLES,
  DEFAULT_FILM_CAMERA_MOVEMENTS,
  DEFAULT_FILM_SHOT_SIZES,
  DEFAULT_JOURNAL_DAILY_PROMPTS,
  DEFAULT_PROMPT_CATEGORIES,
  FONT_PAIRS,
  PROMPT_BUILDER_VARIABLES,
  ROOM_GROUPS_ORDER,
  SECTION_DEFAULTS,
  SHORTCUT_LABELS,
  THEME_PRESETS,
  getOrderedRoomsForGroup,
} from '../data/presets.ts';
import type { BoardState, CardTemplate, Priority } from '../types/kanban.ts';
import type {
  AnimationIntensity,
  AppearanceSettings,
  BackdropMode,
  CardDensity,
  ColumnWidthMode,
  FilmGrammarEntry,
  FontPairId,
  JournalEncryptionMetadata,
  PromptBuilderSectionTemplate,
  ReducedMotionMode,
  RoomGroupId,
  RoomView,
  ShortcutActionId,
  WorkspaceMode,
} from '../types/theme.ts';
import {
  ITEM_TYPES,
  type ItemType,
  type WorkspaceExportPayload,
  type WorkspaceItem,
} from '../types/workspace.ts';
import {
  getEffectivePromptSections,
  type PromptBuilderMode,
} from '../utils/bibleHelpers.ts';
import {
  computeStorageEstimateSummary,
  formatStorageBytes,
} from '../utils/creativeRoomsHelpers.ts';
import {
  type CloudStorageCheckResult,
  type CouldNotSaveItem,
  FIRESTORE_EVENTS_LIMIT,
  FIRESTORE_EVENTS_WARNING_THRESHOLD,
  FIRESTORE_ITEMS_LIMIT,
  FIRESTORE_ITEMS_WARNING_THRESHOLD,
  FIRESTORE_SETTINGS_LIMIT,
  FIRESTORE_SETTINGS_WARNING_THRESHOLD,
} from '../utils/firestoreSync.ts';
import {
  getImageStorageStats,
  type ImageStorageStats,
} from '../utils/imageStore.ts';
import {
  type EncryptedJournalBackupPayload,
  setupJournalEncryptionEnvelope,
  validateEncryptedJournalBackup,
  validateJournalPassphrase as validateJournalE2EEPassphrase,
} from '../utils/journalCrypto.ts';
import {
  hashJournalPasscode,
  validateJournalPasscode,
} from '../utils/journalHelpers.ts';
import type { JournalMigrationProgress } from '../utils/journalMigration.ts';
import { playCompletionChime } from '../utils/sensory.ts';
import {
  type SkillImportPreview,
  previewSkillMarkdownImport,
} from '../utils/skillMarkdownImport.ts';
import { normalizeTagName } from '../utils/taskHelpers.ts';
import { resolveTemplateTagNames } from '../utils/templateHelpers.ts';
import { validateWorkspaceImport } from '../utils/workspaceData.ts';
import {
  getWriteBudgetToday,
  subscribeWriteBudget,
  WRITE_BUDGET_WARNING_THRESHOLD,
} from '../utils/writeBudget.ts';

export type StudioTab =
  | 'themes'
  | 'backdrop'
  | 'type'
  | 'workflow'
  | 'templates'
  | 'modes'
  | 'motion'
  | 'a11y'
  | 'prompts'
  | 'journal'
  | 'data';

interface CustomizeDrawerProps {
  uid: string;
  userEmail?: string | null;
  settings: AppearanceSettings;
  board: BoardState;
  allItems?: WorkspaceItem[];
  couldNotSaveItems?: CouldNotSaveItem[];
  workspaceCounts?: { items: number; settings: number; events: number };
  workspaceItemCountsByType?: Partial<Record<ItemType, number>>;
  pendingWritesCount?: number;
  outboxCount?: number;
  lastSuccessfulSaveAt?: number | null;
  onRunCloudStorageCheck?: () => Promise<CloudStorageCheckResult>;
  onRetrySync?: () => Promise<void> | void;
  onDiscardOutboxItem?: (itemId: string) => void;
  initialTab?: StudioTab;
  legacyBackupExists?: boolean;
  isJournalLocked?: boolean;
  journalMigrationProgress?: JournalMigrationProgress | null;
  onUpdate: (patch: Partial<AppearanceSettings>) => void;
  onApply: () => void;
  onCancel: () => void;
  onReset: () => void;
  onResetSection: (section: keyof typeof SECTION_DEFAULTS) => void;
  onApplyMode: (modeId: string) => void;
  onCreateMode: (name: string, defaultView: RoomView) => void;
  onRenameMode: (modeId: string, nextName: string) => void;
  onUpdateModeSettings: (modeId: string, patch: Partial<WorkspaceMode>) => void;
  onDeleteMode: (modeId: string) => void;
  onExportThemeJson: () => void;
  onImportThemeJson: (file: File) => void;
  onExportBackup: () => void;
  onImportBackup: (
    payload: WorkspaceExportPayload | BoardState,
    mode: 'merge' | 'replace',
    appearance?: Partial<AppearanceSettings>
  ) => void;
  onApplySkillMarkdownImport?: (preview: SkillImportPreview) => void;
  onClearLegacyBackup?: () => void;
  onRenamePromptCategory?: (oldName: string, newName: string) => void;
  onUpdateCardTemplates?: (next: CardTemplate[]) => void;
  onJournalPinConfigured?: (action: 'set' | 'removed') => void;
  onExportJournalPlainText?: () => Promise<void> | void;
  onExportJournalEncrypted?: () => Promise<void>;
  onRestoreEncryptedJournalBackup?: (
    backup: EncryptedJournalBackupPayload,
    passphrase: string,
    mode: 'merge' | 'replace'
  ) => Promise<void>;
  onConfirmEnableJournalEncryption?: (setup: {
    metadata: JournalEncryptionMetadata;
    dataKey: CryptoKey;
  }) => Promise<void>;
  onChangeJournalPassphrase?: (options: {
    currentSecret: string;
    secretType: 'passphrase' | 'recovery';
    newPassphrase: string;
  }) => Promise<void>;
  onDisableJournalEncryption?: (passphrase: string) => Promise<void>;
}

export function CustomizeDrawer({
  uid,
  userEmail = null,
  settings,
  board,
  allItems = [],
  couldNotSaveItems = [],
  workspaceCounts = { items: 0, settings: 0, events: 0 },
  workspaceItemCountsByType,
  pendingWritesCount = 0,
  outboxCount = 0,
  lastSuccessfulSaveAt = null,
  onRunCloudStorageCheck,
  onRetrySync,
  onDiscardOutboxItem,
  initialTab = 'themes',
  legacyBackupExists = false,
  isJournalLocked = false,
  journalMigrationProgress = null,
  onUpdate,
  onApply,
  onCancel,
  onReset,
  onResetSection,
  onApplyMode,
  onCreateMode,
  onRenameMode,
  onUpdateModeSettings,
  onDeleteMode,
  onExportThemeJson,
  onImportThemeJson,
  onExportBackup,
  onImportBackup,
  onApplySkillMarkdownImport,
  onClearLegacyBackup,
  onRenamePromptCategory,
  onUpdateCardTemplates,
  onJournalPinConfigured,
  onExportJournalPlainText,
  onExportJournalEncrypted,
  onRestoreEncryptedJournalBackup,
  onConfirmEnableJournalEncryption,
  onChangeJournalPassphrase,
  onDisableJournalEncryption,
}: CustomizeDrawerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const themeImportRef = useRef<HTMLInputElement | null>(null);
  const skillMdInputRef = useRef<HTMLInputElement | null>(null);
  const encryptedJournalInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [mobileInSection, setMobileInSection] = useState<boolean>(
    () => initialTab !== 'themes'
  );
  const [dragRoom, setDragRoom] = useState<{
    group: RoomGroupId;
    roomId: RoomView;
  } | null>(null);
  const [dragOverRoom, setDragOverRoom] = useState<{
    group: RoomGroupId;
    roomId: RoomView;
  } | null>(null);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [urlInput, setUrlInput] = useState(settings.customImageUrl);
  const [newModeName, setNewModeName] = useState('');
  const [newModeView, setNewModeView] = useState<RoomView>('board');
  const [capturingShortcut, setCapturingShortcut] =
    useState<ShortcutActionId | null>(null);
  const [pendingImport, setPendingImport] = useState<{
    payload: WorkspaceExportPayload;
    summary: { itemCount: number; versionCount: number; fileCount: number };
  } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [pendingSkillImport, setPendingSkillImport] =
    useState<SkillImportPreview | null>(null);
  const [skillImportError, setSkillImportError] = useState<string | null>(null);
  const [showFilmGrammarRef, setShowFilmGrammarRef] = useState(false);
  const [confirmClearBackup, setConfirmClearBackup] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const [editingCategoryDraft, setEditingCategoryDraft] = useState('');
  const [newTplName, setNewTplName] = useState('');
  const [newTplPattern, setNewTplPattern] = useState('');
  const [newTplDesc, setNewTplDesc] = useState('');
  const [newTplTags, setNewTplTags] = useState('');
  const [newTplPriority, setNewTplPriority] = useState<Priority>('medium');
  const [newTplChecklist, setNewTplChecklist] = useState('');
  const [editingTplId, setEditingTplId] = useState<string | null>(null);
  const [editTplName, setEditTplName] = useState('');
  const [editTplPattern, setEditTplPattern] = useState('');
  const [editTplDesc, setEditTplDesc] = useState('');
  const [editTplTags, setEditTplTags] = useState('');
  const [editTplPriority, setEditTplPriority] = useState<Priority>('medium');
  const [editTplChecklist, setEditTplChecklist] = useState('');
  const [newGrammarDrafts, setNewGrammarDrafts] = useState<{
    sizes: string;
    angles: string;
    movements: string;
  }>({ sizes: '', angles: '', movements: '' });
  const [promptBuilderMode, setPromptBuilderMode] =
    useState<PromptBuilderMode>('still');
  const [showPromptVarRef, setShowPromptVarRef] = useState(false);
  const [storageEstimate, setStorageEstimate] = useState<{
    usageBytes: number;
    quotaBytes: number;
    percentUsed: number;
    isNearLimit: boolean;
  } | null>(null);
  const [imageStats, setImageStats] = useState<ImageStorageStats | null>(null);
  const [writeBudget, setWriteBudget] = useState(() => getWriteBudgetToday());
  const [copiedFailedItemId, setCopiedFailedItemId] = useState<string | null>(null);
  const [checkingCloudStorage, setCheckingCloudStorage] = useState(false);
  const [cloudCheckResult, setCloudCheckResult] =
    useState<CloudStorageCheckResult | null>(null);
  const [journalPinDraft, setJournalPinDraft] = useState('');
  const [journalPinConfirm, setJournalPinConfirm] = useState('');
  const [journalPinError, setJournalPinError] = useState<string | null>(null);
  const [journalPinSavedNotice, setJournalPinSavedNotice] = useState<string | null>(null);
  const [isHashingPin, setIsHashingPin] = useState(false);

  // Journal E2EE setup, passphrase rotation, disable, and backup/restore state
  const [encryptSetupStep, setEncryptSetupStep] = useState<
    'closed' | 'backup' | 'passphrase' | 'recovery'
  >('closed');
  const [backupStepConfirmed, setBackupStepConfirmed] = useState(false);
  const [e2eePassDraft, setE2eePassDraft] = useState('');
  const [e2eePassConfirm, setE2eePassConfirm] = useState('');
  const [e2eeSetupError, setE2eeSetupError] = useState<string | null>(null);
  const [e2eeWorking, setE2eeWorking] = useState(false);
  const [pendingE2eeSetup, setPendingE2eeSetup] = useState<{
    metadata: JournalEncryptionMetadata;
    recoveryCode: string;
    dataKey: CryptoKey;
  } | null>(null);
  const [recoverySavedChecked, setRecoverySavedChecked] = useState(false);
  const [recoveryCopied, setRecoveryCopied] = useState(false);

  const [changePassOpen, setChangePassOpen] = useState(false);
  const [changeSecretType, setChangeSecretType] = useState<'passphrase' | 'recovery'>('passphrase');
  const [changeCurrentSecret, setChangeCurrentSecret] = useState('');
  const [changeNewPass, setChangeNewPass] = useState('');
  const [changeNewPassConfirm, setChangeNewPassConfirm] = useState('');
  const [changePassError, setChangePassError] = useState<string | null>(null);
  const [changePassNotice, setChangePassNotice] = useState<string | null>(null);
  const [changePassWorking, setChangePassWorking] = useState(false);

  const [turnOffOpen, setTurnOffOpen] = useState(false);
  const [turnOffPassphrase, setTurnOffPassphrase] = useState('');
  const [turnOffError, setTurnOffError] = useState<string | null>(null);
  const [turnOffWorking, setTurnOffWorking] = useState(false);

  const [journalExportWorking, setJournalExportWorking] = useState(false);
  const [journalExportError, setJournalExportError] = useState<string | null>(null);
  const [pendingEncryptedRestore, setPendingEncryptedRestore] =
    useState<EncryptedJournalBackupPayload | null>(null);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [restoreWorking, setRestoreWorking] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreSuccessNotice, setRestoreSuccessNotice] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      setPendingE2eeSetup(null);
      setE2eePassDraft('');
      setE2eePassConfirm('');
      setChangeCurrentSecret('');
      setChangeNewPass('');
      setChangeNewPassConfirm('');
      setTurnOffPassphrase('');
      setRestorePassphrase('');
    };
  }, []);

  useEffect(() => {
    setTab(initialTab);
    setMobileInSection(initialTab !== 'themes');
  }, [initialTab]);

  useEffect(() => {
    setWriteBudget(getWriteBudgetToday());
    return subscribeWriteBudget((next) => setWriteBudget(next));
  }, []);

  useEffect(() => {
    if (tab !== 'data') return;
    let active = true;

    void getImageStorageStats(uid)
      .then((stats) => {
        if (active) setImageStats(stats);
      })
      .catch(() => {
        if (active) setImageStats(null);
      });

    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
      setStorageEstimate(null);
      return () => {
        active = false;
      };
    }

    void navigator.storage
      .estimate()
      .then((est) => {
        if (!active) return;
        setStorageEstimate(
          computeStorageEstimateSummary(est.usage, est.quota)
        );
      })
      .catch(() => {
        if (active) setStorageEstimate(null);
      });
    return () => {
      active = false;
    };
  }, [tab, uid]);

  const handleSelectBackupFile = async (file: File) => {
    setImportError(null);
    setPendingImport(null);
    try {
      const text = await file.text();
      const raw = JSON.parse(text) as unknown;
      const validated = validateWorkspaceImport(raw);
      if (validated.valid) {
        setPendingImport({
          payload: validated.payload,
          summary: validated.summary,
        });
        return;
      }

      // Also tolerate legacy v1 board export format by normalizing into WorkspaceExportPayload
      const legacy = raw as {
        board?: BoardState;
        appearance?: Partial<AppearanceSettings>;
      };
      const candidateBoard =
        legacy?.board && Array.isArray(legacy.board.columns)
          ? legacy.board
          : null;
      if (candidateBoard && Array.isArray(candidateBoard.tasks)) {
        const convertedPayload: WorkspaceExportPayload = {
          version: 1,
          exportedAt: new Date().toISOString(),
          items: candidateBoard.tasks.map((t) => ({
            id: t.id,
            type: 'card',
            title: t.title,
            body: t.notes ?? '',
            tags: [],
            links: t.links ?? [],
            createdAt: t.createdAt ?? t.updatedAt ?? Date.now(),
            updatedAt: t.updatedAt ?? Date.now(),
            archivedAt: t.archivedAt ?? null,
            data: {
              columnId: t.columnId,
              order: t.order ?? 0,
              dueDate: t.dueDate ?? '',
              priority: t.priority ?? 'medium',
              subtasks: t.subtasks ?? [],
              progress: t.progress ?? 0,
              progressManual: t.progressManual,
              attachmentsCount: t.attachmentsCount ?? 0,
              commentsCount: t.commentsCount ?? 0,
              attachments: t.attachments,
              comments: t.comments,
            },
          })),
          versions: [],
          settings: {
            board_meta_v1: {
              projectTitle: candidateBoard.projectTitle,
              clientName: candidateBoard.clientName,
              timelineLabel: candidateBoard.timelineLabel,
              columns: candidateBoard.columns,
              tags: candidateBoard.tags,
              rules: candidateBoard.rules,
              transitionLog: candidateBoard.transitionLog,
              cardTemplates: candidateBoard.cardTemplates ?? [],
            },
            ...(legacy.appearance ? { appearance_v1: legacy.appearance } : {}),
          },
          files: [],
        };
        setPendingImport({
          payload: convertedPayload,
          summary: {
            itemCount: convertedPayload.items.length,
            versionCount: 0,
            fileCount: 0,
          },
        });
        return;
      }

      setImportError(validated.error);
    } catch {
      setImportError('Could not parse the selected JSON file.');
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const dataUrl = reader.result;
        setUrlInput(dataUrl);
        onUpdate({
          backdropMode: 'image',
          customImageUrl: dataUrl,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const applyCustomUrl = (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    onUpdate({
      backdropMode: 'image',
      customImageUrl: urlInput.trim(),
    });
  };

  const handleShortcutKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    actionId: ShortcutActionId
  ) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      setCapturingShortcut(null);
      return;
    }
    if (['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) return;
    const parts: string[] = [];
    if (e.metaKey || e.ctrlKey) parts.push('mod');
    if (e.altKey) parts.push('alt');
    if (e.shiftKey && e.key.length > 1) parts.push('shift');
    parts.push(e.key.toLowerCase());
    onUpdate({
      shortcuts: {
        ...settings.shortcuts,
        [actionId]: parts.join('+'),
      },
    });
    setCapturingShortcut(null);
  };

  const renderSectionHeader = (
    title: string,
    sectionKey?: keyof typeof SECTION_DEFAULTS
  ) => (
    <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-hairline)] mb-3">
      <span className="text-[13px] font-medium text-[var(--text-primary)]">
        {title}
      </span>
      {sectionKey && (
        <button
          type="button"
          onClick={() => onResetSection(sectionKey)}
          className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span>Reset section</span>
        </button>
      )}
    </div>
  );

  const settingsSections = [
    { id: 'themes', label: 'Themes', icon: Palette },
    { id: 'backdrop', label: 'Backdrop', icon: ImageIcon },
    { id: 'type', label: 'Type', icon: Type },
    { id: 'workflow', label: 'Workflow', icon: Clock },
    { id: 'templates', label: 'Templates', icon: FileText },
    { id: 'modes', label: 'Modes', icon: Layers },
    { id: 'motion', label: 'Motion', icon: Sliders },
    { id: 'a11y', label: 'Accessibility', icon: Accessibility },
    { id: 'prompts', label: 'Prompts', icon: FileText },
    { id: 'journal', label: 'Journal', icon: Book },
    { id: 'data', label: 'Data', icon: Download },
  ] as const;

  const activeSectionMeta =
    settingsSections.find((s) => s.id === tab) ?? settingsSections[0];

  const moveRoomInGroup = (
    group: RoomGroupId,
    fromIdx: number,
    toIdx: number
  ) => {
    const orderedIds = getOrderedRoomsForGroup(
      group,
      settings.roomOrderByGroup
    ).map((r) => r.id);
    if (
      fromIdx < 0 ||
      fromIdx >= orderedIds.length ||
      toIdx < 0 ||
      toIdx >= orderedIds.length ||
      fromIdx === toIdx
    ) {
      return;
    }
    const nextIds = [...orderedIds];
    const [moved] = nextIds.splice(fromIdx, 1);
    nextIds.splice(toIdx, 0, moved);
    onUpdate({
      roomOrderByGroup: {
        ...(settings.roomOrderByGroup ?? {}),
        [group]: nextIds,
      },
    });
  };

  const toggleRoomHidden = (roomId: RoomView) => {
    const currentHidden = settings.hiddenRooms ?? [];
    const exists = currentHidden.includes(roomId);
    onUpdate({
      hiddenRooms: exists
        ? currentHidden.filter((id) => id !== roomId)
        : [...currentHidden, roomId],
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-50 flex justify-end bg-black/25"
      onClick={onCancel}
    >
      <motion.aside
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        aria-label="Settings"
        className="w-full min-[700px]:max-w-2xl h-full bg-[var(--bg-card)] border-l border-[var(--border-hairline)] flex flex-col shadow-[var(--shadow-overlay)] overflow-x-hidden"
      >
        {/* Header */}
        <div className="px-4 min-[700px]:px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {mobileInSection && (
              <button
                type="button"
                data-tap-target
                onClick={() => setMobileInSection(false)}
                aria-label="Back to settings sections"
                className="min-[700px]:hidden -ml-1.5 px-2 py-1 rounded-[6px] text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                <span>Back</span>
              </button>
            )}
            <div className="min-w-0">
              <h2 className="text-[15px] font-medium text-[var(--text-primary)] truncate">
                <span className="min-[700px]:hidden">
                  {mobileInSection ? activeSectionMeta.label : 'Settings'}
                </span>
                <span className="hidden min-[700px]:inline">Settings</span>
              </h2>
              <p className="hidden min-[700px]:block text-[12px] text-[var(--text-secondary)]">
                Appearance changes preview live. Data tools export or restore JSON.
              </p>
            </div>
          </div>
          <button
            type="button"
            data-tap-target
            onClick={onCancel}
            aria-label="Close settings"
            className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        {/* Body: Left vertical nav + content on desktop; single-column list -> section on phone */}
        <div className="flex-1 min-h-0 flex flex-col min-[700px]:flex-row overflow-hidden">
          {/* Phone (<700px) Single-Column Section Index */}
          {!mobileInSection && (
            <nav
              aria-label="Settings sections"
              className="min-[700px]:hidden flex-1 overflow-y-auto px-4 py-3"
            >
              <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                {settingsSections.map((item) => {
                  const IconComp = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-tap-target
                      onClick={() => {
                        setTab(item.id);
                        setMobileInSection(true);
                      }}
                      className="w-full min-h-[44px] py-3 flex items-center justify-between gap-3 text-left text-[15px] text-[var(--text-primary)] cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-3 min-w-0">
                        <IconComp
                          className="w-4 h-4 text-[var(--text-secondary)] shrink-0"
                          strokeWidth={1.5}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      <ChevronRight
                        className="w-4 h-4 text-[var(--text-muted)] shrink-0"
                        strokeWidth={1.5}
                      />
                    </button>
                  );
                })}
              </div>
            </nav>
          )}

          {/* Desktop (>=700px) Vertical Left Section Rail */}
          <nav
            aria-label="Settings sections"
            className="hidden min-[700px]:flex flex-col w-[176px] shrink-0 border-r border-[var(--border-hairline)] overflow-y-auto sidebar-scroll py-3 px-2 space-y-0.5"
          >
            {settingsSections.map((item) => {
              const IconComp = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative w-full h-9 px-3 rounded-[6px] text-[13px] flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]/50'
                  }`}
                >
                  <IconComp className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Scrollable Section Content */}
          <div
            className={`flex-1 min-w-0 overflow-y-auto kanban-scroll p-4 min-[700px]:p-5 space-y-6 ${
              !mobileInSection ? 'hidden min-[700px]:block' : 'block'
            }`}
          >
          {tab === 'themes' && (
            <section>
              {renderSectionHeader('Theme', 'theme')}
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => onUpdate({ theme: 'system' })}
                  className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-[6px] border text-left transition-colors cursor-pointer ${
                    settings.theme === 'system'
                      ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
                      : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div>
                    <div className="text-[13px] font-medium text-[var(--text-primary)]">
                      System
                    </div>
                    <div className="text-[12px] text-[var(--text-secondary)]">
                      Follows your operating system light or dark setting
                    </div>
                  </div>
                  {settings.theme === 'system' && (
                    <Check
                      className="w-4 h-4 text-[var(--text-primary)] shrink-0"
                      strokeWidth={1.5}
                    />
                  )}
                </button>

                {THEME_PRESETS.map((preset) => {
                  const active = settings.theme === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onUpdate({ theme: preset.id })}
                      className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-[6px] border text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
                          : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <div>
                        <div className="text-[13px] font-medium text-[var(--text-primary)]">
                          {preset.name}
                        </div>
                        <div className="text-[12px] text-[var(--text-secondary)]">
                          {preset.subtitle}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {preset.previewSwatches.map((hex, i) => (
                          <span
                            key={i}
                            className="w-3.5 h-3.5 rounded-full border border-[var(--border-strong)]"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {tab === 'backdrop' && (
            <section className="space-y-4">
              {renderSectionHeader('Canvas backdrop', 'backdrop')}
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-[6px] bg-[var(--bg-subtle)] border border-[var(--border-hairline)]">
                {(
                  [
                    { id: 'clean', label: 'Clean paper' },
                    { id: 'image', label: 'Custom image' },
                  ] as { id: BackdropMode; label: string }[]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onUpdate({ backdropMode: m.id })}
                    className={`py-1.5 px-2 rounded-[4px] text-[12px] font-medium transition-colors cursor-pointer ${
                      settings.backdropMode === m.id
                        ? 'bg-[var(--bg-card)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {settings.backdropMode === 'image' && (
                <div className="space-y-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full py-2 px-3 rounded-[6px] border border-dashed border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" strokeWidth={1.5} />
                    <span>Upload image</span>
                  </button>

                  <form onSubmit={applyCustomUrl} className="flex gap-2">
                    <input
                      type="url"
                      value={urlInput.startsWith('data:') ? '' : urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      placeholder="Paste image URL"
                      className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] cursor-pointer shrink-0"
                    >
                      Set
                    </button>
                  </form>

                  {settings.customImageUrl && (
                    <div className="space-y-2">
                      <div className="flex justify-between text-[12px]">
                        <span className="text-[var(--text-secondary)]">
                          Image wash opacity
                        </span>
                        <span className="tabular-nums text-[var(--text-secondary)]">
                          {settings.scrimOpacity}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={40}
                        max={95}
                        value={settings.scrimOpacity}
                        onChange={(e) =>
                          onUpdate({ scrimOpacity: Number(e.target.value) })
                        }
                        className="w-full accent-[var(--text-primary)] cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setUrlInput('');
                          onUpdate({
                            backdropMode: 'clean',
                            customImageUrl: '',
                          });
                        }}
                        className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        Remove image
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {tab === 'type' && (
            <section className="space-y-5">
              {renderSectionHeader('Type and spacing', 'layout')}

              <div>
                <span className="block text-[12px] text-[var(--text-secondary)] mb-1.5">
                  Font pair
                </span>
                <div className="space-y-1.5">
                  {FONT_PAIRS.map((fp) => (
                    <button
                      key={fp.id}
                      type="button"
                      onClick={() => onUpdate({ fontPair: fp.id as FontPairId })}
                      className={`w-full px-3 py-2.5 rounded-[6px] border text-left flex items-center justify-between cursor-pointer ${
                        settings.fontPair === fp.id
                          ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
                          : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <div>
                        <div className="text-[13px] font-medium text-[var(--text-primary)]">
                          {fp.name}
                        </div>
                        <div className="text-[12px] text-[var(--text-secondary)]">
                          {fp.description}
                        </div>
                      </div>
                      {settings.fontPair === fp.id && (
                        <Check
                          className="w-4 h-4 text-[var(--text-primary)] shrink-0"
                          strokeWidth={1.5}
                        />
                      )}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                    Card density
                  </label>
                  <select
                    value={settings.cardDensity}
                    onChange={(e) =>
                      onUpdate({ cardDensity: e.target.value as CardDensity })
                    }
                    className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  >
                    <option value="comfortable">Comfortable</option>
                    <option value="compact">Compact</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                    Column width
                  </label>
                  <select
                    value={settings.columnWidth}
                    onChange={(e) =>
                      onUpdate({ columnWidth: e.target.value as ColumnWidthMode })
                    }
                    className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  >
                    <option value="narrow">Narrow (260px)</option>
                    <option value="standard">Standard (280px)</option>
                    <option value="wide">Wide (312px)</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[12px] mb-1">
                  <span className="text-[var(--text-secondary)]">
                    Base text size
                  </span>
                  <span className="tabular-nums text-[var(--text-secondary)]">
                    {settings.textSizePx}px
                  </span>
                </div>
                <input
                  type="range"
                  min={13}
                  max={17}
                  value={settings.textSizePx}
                  onChange={(e) =>
                    onUpdate({ textSizePx: Number(e.target.value) })
                  }
                  className="w-full accent-[var(--text-primary)] cursor-pointer"
                />
              </div>

              <div>
                <label
                  htmlFor="first-day-week-select"
                  className="block text-[12px] text-[var(--text-secondary)] mb-1"
                >
                  First day of the week
                </label>
                <select
                  id="first-day-week-select"
                  value={settings.weekStartsOn ?? 'monday'}
                  onChange={(e) =>
                    onUpdate({
                      weekStartsOn: e.target.value as 'monday' | 'sunday',
                    })
                  }
                  className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                >
                  <option value="monday">Monday</option>
                  <option value="sunday">Sunday</option>
                </select>
              </div>
            </section>
          )}

          {tab === 'workflow' && (
            <section className="space-y-5">
              {renderSectionHeader('Planning, review, and focus', 'workflow')}

              {/* Rooms visibility & ordering per group */}
              <div className="space-y-3">
                <div>
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">
                    Rooms
                  </div>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Show or hide rooms in the sidebar, and drag or move rooms to reorder them inside their group. Hidden rooms stay reachable via Search and the Command palette.
                  </p>
                </div>

                <div className="space-y-3">
                  {ROOM_GROUPS_ORDER.map((group) => {
                    const roomsInGroup = getOrderedRoomsForGroup(
                      group,
                      settings.roomOrderByGroup
                    );
                    if (roomsInGroup.length === 0) return null;

                    return (
                      <div
                        key={group}
                        className="rounded-[6px] border border-[var(--border-hairline)] overflow-hidden"
                      >
                        <div className="px-3 py-1.5 bg-[var(--bg-page)] border-b border-[var(--border-hairline)] text-[11px] font-medium tracking-wide text-[var(--text-muted)]">
                          {group}
                        </div>
                        <div className="divide-y divide-[var(--border-hairline)]">
                          {roomsInGroup.map((room, idx) => {
                            const isHidden = (settings.hiddenRooms ?? []).includes(
                              room.id
                            );
                            const isDropTarget =
                              dragOverRoom?.group === group &&
                              dragOverRoom?.roomId === room.id &&
                              dragRoom?.roomId !== room.id;

                            return (
                              <div
                                key={room.id}
                                draggable
                                onDragStart={(e) => {
                                  setDragRoom({ group, roomId: room.id });
                                  e.dataTransfer.effectAllowed = 'move';
                                  e.dataTransfer.setData('text/plain', room.id);
                                }}
                                onDragOver={(e) => {
                                  if (dragRoom?.group !== group) return;
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = 'move';
                                  setDragOverRoom({ group, roomId: room.id });
                                }}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  if (!dragRoom || dragRoom.group !== group) {
                                    setDragRoom(null);
                                    setDragOverRoom(null);
                                    return;
                                  }
                                  const fromIdx = roomsInGroup.findIndex(
                                    (r) => r.id === dragRoom.roomId
                                  );
                                  if (fromIdx !== -1 && fromIdx !== idx) {
                                    moveRoomInGroup(group, fromIdx, idx);
                                  }
                                  setDragRoom(null);
                                  setDragOverRoom(null);
                                }}
                                onDragEnd={() => {
                                  setDragRoom(null);
                                  setDragOverRoom(null);
                                }}
                                className={`px-3 py-2 flex items-center justify-between gap-2 text-[13px] transition-colors ${
                                  isDropTarget
                                    ? 'bg-[var(--bg-subtle)]'
                                    : 'bg-[var(--bg-card)]'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    aria-hidden="true"
                                    title="Drag to reorder"
                                    className="hidden min-[700px]:inline-flex text-[var(--text-muted)] cursor-grab shrink-0"
                                  >
                                    <GripVertical
                                      className="w-3.5 h-3.5"
                                      strokeWidth={1.5}
                                    />
                                  </span>
                                  <span
                                    className={`truncate ${
                                      isHidden
                                        ? 'text-[var(--text-muted)]'
                                        : 'text-[var(--text-primary)]'
                                    }`}
                                  >
                                    {room.label}
                                  </span>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() =>
                                      moveRoomInGroup(group, idx, idx - 1)
                                    }
                                    aria-label={`Move ${room.label} up`}
                                    className="p-1.5 rounded-[4px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-25 cursor-pointer"
                                  >
                                    <ArrowUp
                                      className="w-3.5 h-3.5"
                                      strokeWidth={1.5}
                                    />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === roomsInGroup.length - 1}
                                    onClick={() =>
                                      moveRoomInGroup(group, idx, idx + 1)
                                    }
                                    aria-label={`Move ${room.label} down`}
                                    className="p-1.5 rounded-[4px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-25 cursor-pointer"
                                  >
                                    <ArrowDown
                                      className="w-3.5 h-3.5"
                                      strokeWidth={1.5}
                                    />
                                  </button>
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={!isHidden}
                                    aria-label={`Show ${room.label} in sidebar`}
                                    onClick={() => toggleRoomHidden(room.id)}
                                    className={`ml-1 w-8 h-[18px] rounded-full border transition-colors relative cursor-pointer shrink-0 ${
                                      !isHidden
                                        ? 'bg-[var(--text-primary)] border-[var(--text-primary)]'
                                        : 'bg-[var(--bg-page)] border-[var(--border-strong)]'
                                    }`}
                                  >
                                    <span
                                      aria-hidden="true"
                                      className={`block w-3 h-3 rounded-full transition-transform ${
                                        !isHidden
                                          ? 'translate-x-[15px] bg-[var(--bg-card)]'
                                          : 'translate-x-[2px] bg-[var(--text-muted)]'
                                      }`}
                                    />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3 pt-3 border-t border-[var(--border-hairline)]">
                <label className="flex items-start justify-between gap-3 text-[13px] text-[var(--text-primary)] cursor-pointer">
                  <div>
                    <div className="font-medium">Remind me on Sundays</div>
                    <div className="text-[12px] text-[var(--text-secondary)]">
                      Shows a quiet reminder line on Today on Sundays.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.sundayReviewReminder)}
                    onChange={(e) =>
                      onUpdate({ sundayReviewReminder: e.target.checked })
                    }
                    className="accent-[var(--text-primary)] w-4 h-4 mt-0.5 cursor-pointer shrink-0"
                  />
                </label>

                <div className="pt-3 border-t border-[var(--border-hairline)] space-y-3">
                  <label className="flex items-start justify-between gap-3 text-[13px] text-[var(--text-primary)] cursor-pointer">
                    <div>
                      <div className="font-medium">Focus timer</div>
                      <div className="text-[12px] text-[var(--text-secondary)]">
                        Adds a Focus timer to the top bar (shortcut F). Off by default.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(settings.focusTimerEnabled)}
                      onChange={(e) =>
                        onUpdate({ focusTimerEnabled: e.target.checked })
                      }
                      className="accent-[var(--text-primary)] w-4 h-4 mt-0.5 cursor-pointer shrink-0"
                    />
                  </label>

                  {settings.focusTimerEnabled && (
                    <div className="space-y-4 pl-0 pt-2 border-t border-[var(--border-hairline)]">
                      <label className="flex items-center justify-between gap-3 text-[13px] text-[var(--text-primary)] cursor-pointer">
                        <span>Focus completion chime</span>
                        <input
                          type="checkbox"
                          checked={Boolean(settings.focusTimerSound)}
                          onChange={(e) =>
                            onUpdate({ focusTimerSound: e.target.checked })
                          }
                          className="accent-[var(--text-primary)] w-4 h-4 cursor-pointer shrink-0"
                        />
                      </label>

                      <div>
                        <span className="block text-[12px] text-[var(--text-secondary)] mb-1.5">
                          Focus presets (minutes)
                        </span>
                        <div className="grid grid-cols-3 gap-2">
                          {([0, 1, 2] as const).map((idx) => {
                            const presets = settings.focusPresets ?? [15, 25, 50];
                            return (
                              <input
                                key={idx}
                                type="number"
                                min={1}
                                max={180}
                                aria-label={`Focus preset ${idx + 1} minutes`}
                                value={presets[idx]}
                                onChange={(e) => {
                                  const val = Math.max(
                                    1,
                                    Math.min(180, Number(e.target.value) || 1)
                                  );
                                  const next: [number, number, number] = [
                                    presets[0],
                                    presets[1],
                                    presets[2],
                                  ];
                                  next[idx] = val;
                                  onUpdate({ focusPresets: next });
                                }}
                                className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              />
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="focus-break-minutes"
                          className="block text-[12px] text-[var(--text-secondary)] mb-1"
                        >
                          Short break after each session (minutes)
                        </label>
                        <input
                          id="focus-break-minutes"
                          type="number"
                          min={1}
                          max={60}
                          value={settings.focusBreakMinutes ?? 5}
                          onChange={(e) =>
                            onUpdate({
                              focusBreakMinutes: Math.max(
                                1,
                                Math.min(60, Number(e.target.value) || 5)
                              ),
                            })
                          }
                          className="w-28 rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-[var(--border-hairline)] space-y-1.5">
                  <label
                    htmlFor="learning-skill-limit"
                    className="block text-[13px] font-medium text-[var(--text-primary)]"
                  >
                    Learning focus limit
                  </label>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Warn in Roadmaps when more than this many skills are marked
                    Learning.
                  </p>
                  <input
                    id="learning-skill-limit"
                    type="number"
                    min={1}
                    max={20}
                    value={settings.learningSkillLimit ?? 3}
                    onChange={(e) =>
                      onUpdate({
                        learningSkillLimit: Math.max(
                          1,
                          Math.min(20, Number(e.target.value) || 3)
                        ),
                      })
                    }
                    className="w-28 rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  />
                </div>

                <div className="pt-3 border-t border-[var(--border-hairline)] space-y-3">
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">
                    Study and flashcards
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="study-new-per-day"
                        className="block text-[12px] text-[var(--text-secondary)] mb-1"
                      >
                        New cards per day
                      </label>
                      <input
                        id="study-new-per-day"
                        type="number"
                        min={0}
                        max={500}
                        value={settings.studyNewCardsPerDay ?? 20}
                        onChange={(e) =>
                          onUpdate({
                            studyNewCardsPerDay: Math.max(
                              0,
                              Math.min(500, Number(e.target.value) || 0)
                            ),
                          })
                        }
                        className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="study-reviews-per-day"
                        className="block text-[12px] text-[var(--text-secondary)] mb-1"
                      >
                        Reviews per day
                      </label>
                      <input
                        id="study-reviews-per-day"
                        type="number"
                        min={0}
                        max={1000}
                        value={settings.studyReviewsPerDay ?? 100}
                        onChange={(e) =>
                          onUpdate({
                            studyReviewsPerDay: Math.max(
                              0,
                              Math.min(1000, Number(e.target.value) || 0)
                            ),
                          })
                        }
                        className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="study-daily-goal-target"
                        className="block text-[12px] text-[var(--text-secondary)] mb-1"
                      >
                        Daily study goal
                      </label>
                      <input
                        id="study-daily-goal-target"
                        type="number"
                        min={1}
                        max={600}
                        value={settings.studyDailyGoalTarget ?? 20}
                        onChange={(e) =>
                          onUpdate({
                            studyDailyGoalTarget: Math.max(
                              1,
                              Math.min(600, Number(e.target.value) || 20)
                            ),
                          })
                        }
                        className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="study-goal-unit"
                        className="block text-[12px] text-[var(--text-secondary)] mb-1"
                      >
                        Goal unit
                      </label>
                      <select
                        id="study-goal-unit"
                        value={settings.studyGoalUnit ?? 'minutes'}
                        onChange={(e) =>
                          onUpdate({
                            studyGoalUnit: e.target.value as 'minutes' | 'cards',
                          })
                        }
                        className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      >
                        <option value="minutes">Minutes</option>
                        <option value="cards">Cards</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Film Grammar Lists (Shot sizes, Camera angles, Camera movements) */}
                <div className="pt-3 border-t border-[var(--border-hairline)] space-y-4">
                  <div>
                    <div className="text-[13px] font-medium text-[var(--text-primary)]">
                      Film grammar lists
                    </div>
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      Options shown in Shot dropdowns. Defaults are used when a list is empty.
                    </p>
                  </div>

                  {(
                    [
                      {
                        key: 'sizes' as const,
                        settingKey: 'filmShotSizes' as const,
                        label: 'Shot sizes',
                        defaults: DEFAULT_FILM_SHOT_SIZES,
                      },
                      {
                        key: 'angles' as const,
                        settingKey: 'filmCameraAngles' as const,
                        label: 'Camera angles',
                        defaults: DEFAULT_FILM_CAMERA_ANGLES,
                      },
                      {
                        key: 'movements' as const,
                        settingKey: 'filmCameraMovements' as const,
                        label: 'Camera movements',
                        defaults: DEFAULT_FILM_CAMERA_MOVEMENTS,
                      },
                    ] as const
                  ).map((group) => {
                    const currentRaw = settings[group.settingKey];
                    const effectiveList: FilmGrammarEntry[] =
                      Array.isArray(currentRaw) && currentRaw.length > 0
                        ? currentRaw
                        : group.defaults;
                    const draft = newGrammarDrafts[group.key];

                    const updateList = (next: FilmGrammarEntry[]) => {
                      onUpdate({ [group.settingKey]: next });
                    };

                    return (
                      <div key={group.key} className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-medium text-[var(--text-primary)]">
                            {group.label} ({effectiveList.length})
                          </span>
                        </div>

                        <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px]">
                          {effectiveList.map((entry, idx) => (
                            <div
                              key={`${group.key}-${idx}`}
                              className="px-2.5 py-1.5 flex items-center gap-2 text-[12px]"
                            >
                              <input
                                type="text"
                                value={entry.term}
                                onChange={(e) =>
                                  updateList(
                                    effectiveList.map((item, i) =>
                                      i === idx
                                        ? { ...item, term: e.target.value }
                                        : item
                                    )
                                  )
                                }
                                aria-label={`${group.label} term ${idx + 1}`}
                                className="flex-1 min-w-0 bg-transparent text-[var(--text-primary)] focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  updateList(
                                    effectiveList.filter((_, i) => i !== idx)
                                  )
                                }
                                aria-label={`Remove ${entry.term}`}
                                className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                              </button>
                            </div>
                          ))}
                        </div>

                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={draft}
                            onChange={(e) =>
                              setNewGrammarDrafts((prev) => ({
                                ...prev,
                                [group.key]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                const trimmed = draft.trim();
                                if (!trimmed) return;
                                updateList([
                                  ...effectiveList,
                                  { term: trimmed, meaning: '' },
                                ]);
                                setNewGrammarDrafts((prev) => ({
                                  ...prev,
                                  [group.key]: '',
                                }));
                              }
                            }}
                            placeholder={`Add ${group.label.toLowerCase().slice(0, -1)}`}
                            className="flex-1 min-w-0 rounded-[6px] px-2.5 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                          <button
                            type="button"
                            disabled={!draft.trim()}
                            onClick={() => {
                              const trimmed = draft.trim();
                              if (!trimmed) return;
                              updateList([
                                ...effectiveList,
                                { term: trimmed, meaning: '' },
                              ]);
                              setNewGrammarDrafts((prev) => ({
                                ...prev,
                                [group.key]: '',
                              }));
                            }}
                            className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer shrink-0"
                          >
                            Add
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Prompt builder templates (Still / Motion) */}
              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-[12px] font-medium text-[var(--text-primary)]">
                      Prompt builder templates
                    </span>
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      Customize section order, labels, and variable placeholders used on Shot pages.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowPromptVarRef((p) => !p)}
                      className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                    >
                      {showPromptVarRef ? 'Hide variables' : 'Variables'}
                    </button>
                  </div>
                </div>

                {showPromptVarRef && (
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                    {PROMPT_BUILDER_VARIABLES.map((v) => (
                      <div key={v.key} className="min-w-0">
                        <span className="font-mono text-[var(--text-primary)]">
                          {`{{${v.key}}}`}
                        </span>{' '}
                        <span className="text-[var(--text-muted)]">
                          — {v.description}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-3 text-[12px] border-b border-[var(--border-hairline)] pb-2">
                  {(
                    [
                      { id: 'still', label: 'Still template' },
                      { id: 'motion', label: 'Motion template' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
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

                {(() => {
                  const sections = getEffectivePromptSections(
                    settings,
                    promptBuilderMode
                  );
                  const commitSections = (
                    next: PromptBuilderSectionTemplate[]
                  ) => {
                    onUpdate(
                      promptBuilderMode === 'motion'
                        ? { promptBuilderMotionSections: next }
                        : { promptBuilderStillSections: next }
                    );
                  };

                  return (
                    <div className="space-y-2.5">
                      {sections.map((sec, idx) => (
                        <div
                          key={`${sec.id}-${idx}`}
                          className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-2.5 space-y-2"
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={sec.label}
                              onChange={(e) => {
                                const next = [...sections];
                                next[idx] = { ...sec, label: e.target.value };
                                commitSections(next);
                              }}
                              aria-label="Prompt section label"
                              placeholder="Section label"
                              className="flex-1 min-w-0 rounded-[4px] px-2 py-1 text-[12px] font-medium bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                            />
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => {
                                if (idx === 0) return;
                                const next = [...sections];
                                [next[idx - 1], next[idx]] = [
                                  next[idx],
                                  next[idx - 1],
                                ];
                                commitSections(next);
                              }}
                              aria-label="Move section up"
                              className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" strokeWidth={1.5} />
                            </button>
                            <button
                              type="button"
                              disabled={idx === sections.length - 1}
                              onClick={() => {
                                if (idx === sections.length - 1) return;
                                const next = [...sections];
                                [next[idx], next[idx + 1]] = [
                                  next[idx + 1],
                                  next[idx],
                                ];
                                commitSections(next);
                              }}
                              aria-label="Move section down"
                              className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                            </button>
                            <button
                              type="button"
                              disabled={sections.length <= 1}
                              onClick={() =>
                                commitSections(
                                  sections.filter((_, i) => i !== idx)
                                )
                              }
                              aria-label="Remove section"
                              className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                            </button>
                          </div>
                          <textarea
                            rows={2}
                            value={sec.template}
                            onChange={(e) => {
                              const next = [...sections];
                              next[idx] = { ...sec, template: e.target.value };
                              commitSections(next);
                            }}
                            aria-label={`${sec.label} template`}
                            placeholder="{{variables}}..."
                            className="w-full rounded-[4px] px-2 py-1 text-[12px] font-mono bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                        </div>
                      ))}

                      <button
                        type="button"
                        onClick={() =>
                          commitSections([
                            ...sections,
                            {
                              id: `${promptBuilderMode}-custom-${Date.now().toString(36)}`,
                              label: 'Custom section',
                              template: '',
                            },
                          ])
                        }
                        className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>Add section</span>
                      </button>
                    </div>
                  );
                })()}
              </div>

              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
                {renderSectionHeader('Screenplay format', 'screenplay')}
                <p className="text-[11px] text-[var(--text-muted)]">
                  Page size, runtime estimate, and Fountain dialogue/character column margins for Page view and PDF print.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1 text-[12px]">
                    <span className="text-[var(--text-secondary)]">Paper size</span>
                    <select
                      value={settings.screenplayPaperSize ?? 'letter'}
                      onChange={(e) =>
                        onUpdate({
                          screenplayPaperSize: e.target.value as 'letter' | 'a4',
                        })
                      }
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    >
                      <option value="letter">US Letter (8.5 × 11 in)</option>
                      <option value="a4">A4 (210 × 297 mm)</option>
                    </select>
                  </label>
                  <label className="block space-y-1 text-[12px]">
                    <span className="text-[var(--text-secondary)]">
                      Minutes per page
                    </span>
                    <input
                      type="number"
                      min={0.25}
                      max={5}
                      step={0.1}
                      value={settings.screenplayMinutesPerPage ?? 1}
                      onChange={(e) => {
                        const val = Number.parseFloat(e.target.value);
                        if (Number.isFinite(val)) {
                          onUpdate({
                            screenplayMinutesPerPage: Math.min(5, Math.max(0.25, val)),
                          });
                        }
                      }}
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] tabular-nums"
                    />
                  </label>
                  <label className="block space-y-1 text-[12px]">
                    <span className="text-[var(--text-secondary)]">
                      Dialogue left margin (in)
                    </span>
                    <input
                      type="number"
                      min={0.5}
                      max={3}
                      step={0.1}
                      value={settings.screenplayDialogueIndentIn ?? 1}
                      onChange={(e) => {
                        const val = Number.parseFloat(e.target.value);
                        if (Number.isFinite(val)) {
                          onUpdate({
                            screenplayDialogueIndentIn: Math.min(3, Math.max(0.5, val)),
                          });
                        }
                      }}
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] tabular-nums"
                    />
                  </label>
                  <label className="block space-y-1 text-[12px]">
                    <span className="text-[var(--text-secondary)]">
                      Dialogue width (in)
                    </span>
                    <input
                      type="number"
                      min={2}
                      max={5.5}
                      step={0.1}
                      value={settings.screenplayDialogueWidthIn ?? 3.5}
                      onChange={(e) => {
                        const val = Number.parseFloat(e.target.value);
                        if (Number.isFinite(val)) {
                          onUpdate({
                            screenplayDialogueWidthIn: Math.min(5.5, Math.max(2, val)),
                          });
                        }
                      }}
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] tabular-nums"
                    />
                  </label>
                  <label className="block space-y-1 text-[12px]">
                    <span className="text-[var(--text-secondary)]">
                      Parenthetical margin (in)
                    </span>
                    <input
                      type="number"
                      min={0.5}
                      max={3.5}
                      step={0.1}
                      value={settings.screenplayParentheticalIndentIn ?? 1.6}
                      onChange={(e) => {
                        const val = Number.parseFloat(e.target.value);
                        if (Number.isFinite(val)) {
                          onUpdate({
                            screenplayParentheticalIndentIn: Math.min(
                              3.5,
                              Math.max(0.5, val)
                            ),
                          });
                        }
                      }}
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] tabular-nums"
                    />
                  </label>
                  <label className="block space-y-1 text-[12px]">
                    <span className="text-[var(--text-secondary)]">
                      Character cue margin (in)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={4}
                      step={0.1}
                      value={settings.screenplayCharacterIndentIn ?? 2.2}
                      onChange={(e) => {
                        const val = Number.parseFloat(e.target.value);
                        if (Number.isFinite(val)) {
                          onUpdate({
                            screenplayCharacterIndentIn: Math.min(4, Math.max(1, val)),
                          });
                        }
                      }}
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] tabular-nums"
                    />
                  </label>
                </div>
              </div>

              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
                {renderSectionHeader('Breakdown', 'workflow')}
                <p className="text-[11px] text-[var(--text-muted)]">
                  Mention triggers, clip duration limit, dialogue pace, and default shot numbering for the Breakdown tables.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1 text-[12px]">
                    <span className="text-[var(--text-secondary)]">
                      Character trigger
                    </span>
                    <input
                      type="text"
                      maxLength={3}
                      value={settings.breakdownCharTrigger ?? '@'}
                      onChange={(e) => {
                        const next = e.target.value.trim().slice(0, 1) || '@';
                        onUpdate({ breakdownCharTrigger: next });
                      }}
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] font-mono"
                    />
                  </label>
                  <label className="block space-y-1 text-[12px]">
                    <span className="text-[var(--text-secondary)]">
                      Prop trigger
                    </span>
                    <input
                      type="text"
                      maxLength={3}
                      value={settings.breakdownPropTrigger ?? '&'}
                      onChange={(e) => {
                        const next = e.target.value.trim().slice(0, 1) || '&';
                        onUpdate({ breakdownPropTrigger: next });
                      }}
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] font-mono"
                    />
                  </label>
                  <label className="block space-y-1 text-[12px]">
                    <span className="text-[var(--text-secondary)]">
                      Clip limit (seconds)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      step={1}
                      value={settings.breakdownClipLimitSec ?? 10}
                      onChange={(e) => {
                        const val = Number.parseFloat(e.target.value);
                        if (Number.isFinite(val)) {
                          onUpdate({
                            breakdownClipLimitSec: Math.min(120, Math.max(1, val)),
                          });
                        }
                      }}
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] tabular-nums"
                    />
                  </label>
                  <label className="block space-y-1 text-[12px]">
                    <span className="text-[var(--text-secondary)]">
                      Dialogue pace (words/s)
                    </span>
                    <input
                      type="number"
                      min={0.5}
                      max={8}
                      step={0.1}
                      value={settings.breakdownWordsPerSec ?? 2.5}
                      onChange={(e) => {
                        const val = Number.parseFloat(e.target.value);
                        if (Number.isFinite(val)) {
                          onUpdate({
                            breakdownWordsPerSec: Math.min(8, Math.max(0.5, val)),
                          });
                        }
                      }}
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] tabular-nums"
                    />
                  </label>
                </div>
                <label className="block space-y-1 text-[12px]">
                  <span className="text-[var(--text-secondary)]">
                    Default shot numbering
                  </span>
                  <select
                    value={settings.breakdownShotNumberStyle ?? 'S01.1'}
                    onChange={(e) =>
                      onUpdate({
                        breakdownShotNumberStyle: e.target
                          .value as AppearanceSettings['breakdownShotNumberStyle'],
                      })
                    }
                    className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  >
                    <option value="S01.1">Scene + dot (S01.1, S01.2)</option>
                    <option value="1A">Scene + letter (1A, 1B)</option>
                    <option value="plain">Plain sequence (1, 2, 3)</option>
                    <option value="legacy">Production SH01 (SH01)</option>
                  </select>
                </label>
              </div>
            </section>
          )}

          {tab === 'templates' && (
            <section className="space-y-4">
              {renderSectionHeader('Card templates')}
              <p className="text-[12px] text-[var(--text-secondary)]">
                Add, rename, duplicate, or delete reusable card templates.
              </p>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = newTplName.trim();
                  if (!name || !onUpdateCardTemplates) return;
                  const parsedTags = Array.from(
                    new Set(
                      newTplTags
                        .split(/[,\s]+/)
                        .map((t) => normalizeTagName(t))
                        .filter(Boolean)
                    )
                  ).slice(0, 8);
                  const parsedChecklist = newTplChecklist
                    .split(/\r?\n/)
                    .map((s) => s.trim())
                    .filter(Boolean);
                  const created: CardTemplate = {
                    id: `tpl-${Date.now().toString(36)}-${Math.random()
                      .toString(36)
                      .slice(2, 5)}`,
                    name,
                    titlePattern: newTplPattern.trim() || name,
                    ...(newTplDesc.trim() ? { description: newTplDesc.trim() } : {}),
                    priority: newTplPriority,
                    tagIds: [],
                    tags: parsedTags,
                    checklist: parsedChecklist,
                  };
                  onUpdateCardTemplates([...(board.cardTemplates ?? []), created]);
                  setNewTplName('');
                  setNewTplPattern('');
                  setNewTplDesc('');
                  setNewTplTags('');
                  setNewTplPriority('medium');
                  setNewTplChecklist('');
                }}
                className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-3 space-y-2.5"
              >
                <div className="text-[12px] font-medium text-[var(--text-primary)]">
                  Add template
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={newTplName}
                    onChange={(e) => setNewTplName(e.target.value)}
                    placeholder="Template name"
                    aria-label="New template name"
                    className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  />
                  <select
                    value={newTplPriority}
                    onChange={(e) => setNewTplPriority(e.target.value as Priority)}
                    aria-label="New template priority"
                    className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  >
                    <option value="low">Low priority</option>
                    <option value="medium">Medium priority</option>
                    <option value="high">High priority</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={newTplPattern}
                  onChange={(e) => setNewTplPattern(e.target.value)}
                  placeholder="Title pattern (e.g. Release: )"
                  aria-label="New template title pattern"
                  className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                />
                <input
                  type="text"
                  value={newTplDesc}
                  onChange={(e) => setNewTplDesc(e.target.value)}
                  placeholder="Description"
                  aria-label="New template description"
                  className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                />
                <input
                  type="text"
                  value={newTplTags}
                  onChange={(e) => setNewTplTags(e.target.value)}
                  placeholder="Tags (e.g. design print)"
                  aria-label="New template tags"
                  className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                />
                <textarea
                  rows={3}
                  value={newTplChecklist}
                  onChange={(e) => setNewTplChecklist(e.target.value)}
                  placeholder="Checklist steps (one per line)"
                  aria-label="New template checklist steps"
                  className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={!newTplName.trim()}
                    className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>Add template</span>
                  </button>
                </div>
              </form>

              <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px]">
                {(board.cardTemplates ?? []).length === 0 ? (
                  <div className="p-3 text-[12px] text-[var(--text-muted)]">
                    No templates saved.
                  </div>
                ) : (
                  (board.cardTemplates ?? []).map((tpl) => {
                    const isEditing = editingTplId === tpl.id;
                    const resolvedTags = resolveTemplateTagNames(tpl, board.tags);
                    const allTemplates = board.cardTemplates ?? [];

                    return (
                      <div key={tpl.id} className="p-3 space-y-2">
                        {isEditing ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (!onUpdateCardTemplates) return;
                              const nextName = editTplName.trim() || tpl.name;
                              const nextTags = Array.from(
                                new Set(
                                  editTplTags
                                    .split(/[,\s]+/)
                                    .map((t) => normalizeTagName(t))
                                    .filter(Boolean)
                                )
                              ).slice(0, 8);
                              const nextChecklist = editTplChecklist
                                .split(/\r?\n/)
                                .map((s) => s.trim())
                                .filter(Boolean);
                              onUpdateCardTemplates(
                                allTemplates.map((item) =>
                                  item.id === tpl.id
                                    ? {
                                        ...item,
                                        name: nextName,
                                        titlePattern:
                                          editTplPattern.trim() || nextName,
                                        description: editTplDesc.trim() || undefined,
                                        priority: editTplPriority,
                                        tagIds: [],
                                        tags: nextTags,
                                        checklist: nextChecklist,
                                      }
                                    : item
                                )
                              );
                              setEditingTplId(null);
                            }}
                            className="space-y-2"
                          >
                            <div className="grid grid-cols-2 gap-2">
                              <input
                                type="text"
                                autoFocus
                                value={editTplName}
                                onChange={(e) => setEditTplName(e.target.value)}
                                aria-label="Edit template name"
                                className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-strong)] text-[var(--text-primary)]"
                              />
                              <select
                                value={editTplPriority}
                                onChange={(e) =>
                                  setEditTplPriority(e.target.value as Priority)
                                }
                                aria-label="Edit template priority"
                                className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                              >
                                <option value="low">Low</option>
                                <option value="medium">Medium</option>
                                <option value="high">High</option>
                              </select>
                            </div>
                            <input
                              type="text"
                              value={editTplPattern}
                              onChange={(e) => setEditTplPattern(e.target.value)}
                              placeholder="Title pattern"
                              aria-label="Edit template title pattern"
                              className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                            />
                            <input
                              type="text"
                              value={editTplDesc}
                              onChange={(e) => setEditTplDesc(e.target.value)}
                              placeholder="Description"
                              aria-label="Edit template description"
                              className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                            />
                            <input
                              type="text"
                              value={editTplTags}
                              onChange={(e) => setEditTplTags(e.target.value)}
                              placeholder="Tags (space or comma separated)"
                              aria-label="Edit template tags"
                              className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                            />
                            <textarea
                              rows={3}
                              value={editTplChecklist}
                              onChange={(e) => setEditTplChecklist(e.target.value)}
                              placeholder="Checklist steps (one per line)"
                              aria-label="Edit template checklist steps"
                              className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingTplId(null)}
                                className="px-2.5 py-1 text-[12px] text-[var(--text-secondary)] cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                className="px-3 py-1 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] cursor-pointer"
                              >
                                Save
                              </button>
                            </div>
                          </form>
                        ) : (
                          <>
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                                  {tpl.name}
                                </div>
                                {tpl.titlePattern && tpl.titlePattern !== tpl.name && (
                                  <div className="text-[12px] text-[var(--text-secondary)] truncate">
                                    Title: {tpl.titlePattern}
                                  </div>
                                )}
                                {tpl.description && (
                                  <div className="text-[12px] text-[var(--text-secondary)] line-clamp-2">
                                    {tpl.description}
                                  </div>
                                )}
                                <div className="text-[12px] text-[var(--text-muted)] tabular-nums mt-0.5">
                                  {tpl.checklist.length}{' '}
                                  {tpl.checklist.length === 1 ? 'step' : 'steps'}
                                  {resolvedTags.length > 0
                                    ? ` · ${resolvedTags.map((t) => `#${t}`).join(' ')}`
                                    : ''}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0 text-[12px]">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingTplId(tpl.id);
                                    setEditTplName(tpl.name);
                                    setEditTplPattern(tpl.titlePattern || tpl.name);
                                    setEditTplDesc(tpl.description ?? '');
                                    setEditTplPriority(tpl.priority);
                                    setEditTplTags(resolvedTags.join(' '));
                                    setEditTplChecklist(tpl.checklist.join('\n'));
                                  }}
                                  className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!onUpdateCardTemplates) return;
                                    const copy: CardTemplate = {
                                      ...tpl,
                                      id: `tpl-${Date.now().toString(36)}-${Math.random()
                                        .toString(36)
                                        .slice(2, 5)}`,
                                      name: `${tpl.name} copy`,
                                      tagIds: [...(tpl.tagIds ?? [])],
                                      tags: [...resolvedTags],
                                      checklist: [...tpl.checklist],
                                    };
                                    onUpdateCardTemplates([...allTemplates, copy]);
                                  }}
                                  title={`Duplicate ${tpl.name}`}
                                  aria-label={`Duplicate template ${tpl.name}`}
                                  className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!onUpdateCardTemplates) return;
                                    onUpdateCardTemplates(
                                      allTemplates.filter((item) => item.id !== tpl.id)
                                    );
                                  }}
                                  aria-label={`Delete template ${tpl.name}`}
                                  className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                </button>
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          )}

          {tab === 'modes' && (
            <section className="space-y-4">
              {renderSectionHeader('Workspace modes', 'modes')}
              <p className="text-[12px] text-[var(--text-secondary)]">
                Switch preset combinations with Alt+1 through Alt+4 or from the command palette.
              </p>

              <div className="space-y-2.5">
                {settings.modes.map((m, idx) => {
                  const active = settings.activeModeId === m.id;
                  return (
                    <div
                      key={m.id}
                      className={`rounded-[6px] border p-3 space-y-2 ${
                        active
                          ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
                          : 'border-[var(--border-hairline)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <input
                          type="text"
                          value={m.name}
                          onChange={(e) => onRenameMode(m.id, e.target.value)}
                          aria-label={`Mode name ${m.name}`}
                          className="text-[13px] font-medium bg-transparent border-b border-transparent focus:border-[var(--border-strong)] text-[var(--text-primary)] focus:outline-none w-32 min-w-0"
                        />
                        <div className="flex items-center gap-1.5">
                          {idx < 4 && (
                            <kbd className="px-1.5 py-0.5 rounded-[4px] text-[11px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-secondary)]">
                              Alt+{idx + 1}
                            </kbd>
                          )}
                          <button
                            type="button"
                            onClick={() => onApplyMode(m.id)}
                            className={`px-2.5 py-1 rounded-[6px] text-[12px] font-medium cursor-pointer ${
                              active
                                ? 'bg-[var(--text-primary)] text-[var(--bg-card)]'
                                : 'border border-[var(--border-hairline)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                            }`}
                          >
                            {active ? 'Active' : 'Activate'}
                          </button>
                          {!m.builtIn && (
                            <button
                              type="button"
                              onClick={() => onDeleteMode(m.id)}
                              aria-label={`Delete mode ${m.name}`}
                              className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        <select
                          value={m.theme}
                          onChange={(e) =>
                            onUpdateModeSettings(m.id, {
                              theme: e.target.value as WorkspaceMode['theme'],
                            })
                          }
                          className="rounded-[6px] px-2 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        >
                          <option value="system">System</option>
                          <option value="paper">Paper</option>
                          <option value="ink">Ink</option>
                        </select>
                        <select
                          value={m.defaultView}
                          onChange={(e) =>
                            onUpdateModeSettings(m.id, {
                              defaultView: e.target.value as RoomView,
                            })
                          }
                          className="rounded-[6px] px-2 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        >
                          <option value="ideas">Ideas</option>
                          <option value="notes">Notes</option>
                          <option value="moodboards">Canvas</option>
                          <option value="prompts">Prompts</option>
                          <option value="decisions">Decisions</option>
                          <option value="journal">Journal</option>
                          <option value="screenplay">Screenplay</option>
                          <option value="pipelines">Pipelines</option>
                          <option value="shots">Shots</option>
                          <option value="breakdown">Breakdown</option>
                          <option value="bible">Bible</option>
                          <option value="recipes">Recipes</option>
                          <option value="failures">Failures</option>
                          <option value="today">Today</option>
                          <option value="week">Week</option>
                          <option value="board">Board</option>
                          <option value="list">List</option>
                          <option value="timeline">Timeline</option>
                          <option value="roadmaps">Roadmaps</option>
                          <option value="study">Study</option>
                          <option value="habits">Habits</option>
                          <option value="overview">Overview</option>
                          <option value="automations">Automations</option>
                        </select>
                        <select
                          value={m.animationIntensity}
                          onChange={(e) =>
                            onUpdateModeSettings(m.id, {
                              animationIntensity: e.target
                                .value as AnimationIntensity,
                            })
                          }
                          className="rounded-[6px] px-2 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        >
                          <option value="off">Motion off</option>
                          <option value="subtle">Subtle</option>
                          <option value="normal">Normal</option>
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="rounded-[6px] border border-dashed border-[var(--border-hairline)] p-3 space-y-2">
                <span className="block text-[12px] font-medium text-[var(--text-primary)]">
                  Save current settings as a mode
                </span>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newModeName}
                    onChange={(e) => setNewModeName(e.target.value)}
                    placeholder="Mode name"
                    className="flex-1 min-w-[120px] rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  />
                  <select
                    value={newModeView}
                    onChange={(e) => setNewModeView(e.target.value as RoomView)}
                    className="rounded-[6px] px-2 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  >
                    <option value="ideas">Ideas</option>
                    <option value="notes">Notes</option>
                    <option value="moodboards">Canvas</option>
                    <option value="prompts">Prompts</option>
                    <option value="decisions">Decisions</option>
                    <option value="journal">Journal</option>
                    <option value="screenplay">Screenplay</option>
                    <option value="pipelines">Pipelines</option>
                    <option value="shots">Shots</option>
                    <option value="breakdown">Breakdown</option>
                    <option value="bible">Bible</option>
                    <option value="recipes">Recipes</option>
                    <option value="failures">Failures</option>
                    <option value="today">Today</option>
                    <option value="week">Week</option>
                    <option value="board">Board</option>
                    <option value="list">List</option>
                    <option value="timeline">Timeline</option>
                    <option value="roadmaps">Roadmaps</option>
                    <option value="study">Study</option>
                    <option value="habits">Habits</option>
                    <option value="overview">Overview</option>
                  </select>
                  <button
                    type="button"
                    disabled={!newModeName.trim()}
                    onClick={() => {
                      onCreateMode(newModeName, newModeView);
                      setNewModeName('');
                    }}
                    className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>Save</span>
                  </button>
                </div>
              </div>
            </section>
          )}

          {tab === 'motion' && (
            <section className="space-y-4">
              {renderSectionHeader('Motion and sound', 'motion')}

              <div>
                <span className="block text-[12px] text-[var(--text-secondary)] mb-1.5">
                  Animation level
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-[6px] bg-[var(--bg-subtle)] border border-[var(--border-hairline)]">
                  {(
                    [
                      { id: 'off', label: 'Off' },
                      { id: 'subtle', label: 'Subtle' },
                      { id: 'normal', label: 'Normal' },
                    ] as { id: AnimationIntensity; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onUpdate({
                          animationIntensity: opt.id,
                          animationsEnabled: opt.id !== 'off',
                        })
                      }
                      className={`py-1.5 rounded-[4px] text-[12px] font-medium cursor-pointer ${
                        settings.animationIntensity === opt.id
                          ? 'bg-[var(--bg-card)] text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t border-[var(--border-hairline)] space-y-3">
                <label className="flex items-center justify-between text-[13px] text-[var(--text-primary)] cursor-pointer">
                  <span className="inline-flex items-center gap-2">
                    <Volume2 className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                    <span>Completion and drop sounds</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.soundEnabled}
                    onChange={(e) =>
                      onUpdate({ soundEnabled: e.target.checked })
                    }
                    className="accent-[var(--text-primary)] w-4 h-4 cursor-pointer"
                  />
                </label>

                {settings.soundEnabled && (
                  <div className="space-y-2">
                    <div className="flex justify-between text-[12px]">
                      <span className="text-[var(--text-secondary)]">
                        Volume
                      </span>
                      <span className="tabular-nums text-[var(--text-secondary)]">
                        {settings.soundVolume}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={100}
                      value={settings.soundVolume}
                      onChange={(e) =>
                        onUpdate({ soundVolume: Number(e.target.value) })
                      }
                      className="w-full accent-[var(--text-primary)] cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        playCompletionChime(true, settings.soundVolume)
                      }
                      className="px-3 py-1 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                    >
                      Test sound
                    </button>
                  </div>
                )}
              </div>
            </section>
          )}

          {tab === 'a11y' && (
            <section className="space-y-4">
              {renderSectionHeader('Accessibility', 'accessibility')}

              <div className="space-y-3">
                {(
                  [
                    ['highContrast', 'High contrast borders and secondary type'],
                    ['dyslexiaFont', 'Dyslexia-friendly font (Lexend)'],
                    ['largeClickTargets', 'Larger 36px minimum button targets'],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center justify-between text-[13px] text-[var(--text-primary)] cursor-pointer"
                  >
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings[key])}
                      onChange={(e) => onUpdate({ [key]: e.target.checked })}
                      className="accent-[var(--text-primary)] w-4 h-4 cursor-pointer"
                    />
                  </label>
                ))}
              </div>

              <div>
                <div className="flex justify-between text-[12px] mb-1">
                  <span className="text-[var(--text-secondary)]">
                    Minimum text size
                  </span>
                  <span className="tabular-nums text-[var(--text-secondary)]">
                    {settings.minTextSizePx}px
                  </span>
                </div>
                <input
                  type="range"
                  min={12}
                  max={16}
                  value={settings.minTextSizePx}
                  onChange={(e) =>
                    onUpdate({ minTextSizePx: Number(e.target.value) })
                  }
                  className="w-full accent-[var(--text-primary)] cursor-pointer"
                />
              </div>

              <div>
                <span className="block text-[12px] text-[var(--text-secondary)] mb-1.5">
                  Reduced motion
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-[6px] bg-[var(--bg-subtle)] border border-[var(--border-hairline)]">
                  {(
                    [
                      { id: 'system', label: 'Follow OS' },
                      { id: 'reduce', label: 'Reduce' },
                      { id: 'motion', label: 'Allow' },
                    ] as { id: ReducedMotionMode; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdate({ reducedMotionMode: opt.id })}
                      className={`py-1.5 rounded-[4px] text-[12px] font-medium cursor-pointer ${
                        settings.reducedMotionMode === opt.id
                          ? 'bg-[var(--bg-card)] text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}

          {tab === 'prompts' && (
            <section className="space-y-4">
              {renderSectionHeader('Prompt categories', 'prompts')}
              <p className="text-[12px] text-[var(--text-secondary)]">
                Add, rename, or remove categories shown in Prompts.
              </p>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = newCategoryName.trim();
                  if (!trimmed) return;
                  const current =
                    settings.promptCategories ?? DEFAULT_PROMPT_CATEGORIES;
                  if (
                    !current.some(
                      (c) => c.toLowerCase() === trimmed.toLowerCase()
                    )
                  ) {
                    onUpdate({ promptCategories: [...current, trimmed] });
                  }
                  setNewCategoryName('');
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="New category"
                  aria-label="New prompt category"
                  className="flex-1 min-w-0 rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                />
                <button
                  type="submit"
                  disabled={!newCategoryName.trim()}
                  className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-45 inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>Add</span>
                </button>
              </form>

              <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px] px-3">
                {(settings.promptCategories ?? DEFAULT_PROMPT_CATEGORIES).map(
                  (cat) => {
                    const isEditing = editingCategory === cat;
                    const categoriesList =
                      settings.promptCategories ?? DEFAULT_PROMPT_CATEGORIES;

                    return (
                      <div
                        key={cat}
                        className="py-2 flex items-center justify-between gap-2 text-[13px]"
                      >
                        {isEditing ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              const nextName = editingCategoryDraft.trim();
                              if (
                                nextName &&
                                nextName !== cat &&
                                !categoriesList.some(
                                  (c) =>
                                    c.toLowerCase() === nextName.toLowerCase()
                                )
                              ) {
                                onUpdate({
                                  promptCategories: categoriesList.map((c) =>
                                    c === cat ? nextName : c
                                  ),
                                });
                                onRenamePromptCategory?.(cat, nextName);
                              }
                              setEditingCategory(null);
                            }}
                            className="flex-1 flex items-center gap-1.5 min-w-0"
                          >
                            <input
                              type="text"
                              autoFocus
                              value={editingCategoryDraft}
                              onChange={(e) =>
                                setEditingCategoryDraft(e.target.value)
                              }
                              className="flex-1 min-w-0 rounded-[4px] px-2 py-1 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                            />
                            <button
                              type="submit"
                              className="px-2 py-1 rounded-[4px] text-[11px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] cursor-pointer"
                            >
                              Save
                            </button>
                          </form>
                        ) : (
                          <>
                            <span className="text-[var(--text-primary)] truncate">
                              {cat}
                            </span>
                            <div className="flex items-center gap-2 shrink-0 text-[12px]">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCategory(cat);
                                  setEditingCategoryDraft(cat);
                                }}
                                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                Rename
                              </button>
                              <button
                                type="button"
                                disabled={categoriesList.length <= 1}
                                onClick={() =>
                                  onUpdate({
                                    promptCategories: categoriesList.filter(
                                      (c) => c !== cat
                                    ),
                                  })
                                }
                                aria-label={`Delete category ${cat}`}
                                className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  }
                )}
              </div>
            </section>
          )}

          {tab === 'journal' && (
            <section className="space-y-5">
              {renderSectionHeader('Journal and privacy', 'journal')}

              {/* End-to-End Encryption */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[13px] font-medium text-[var(--text-primary)]">
                    End-to-end encryption
                  </span>
                  <span className="text-[12px] text-[var(--text-muted)]">
                    {settings.journalEncryption?.enabled ? 'Enabled' : 'Off'}
                  </span>
                </div>

                {journalMigrationProgress && journalMigrationProgress.total > 0 && (
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-2 text-[12px] text-[var(--text-secondary)] tabular-nums">
                    {journalMigrationProgress.mode === 'encrypting'
                      ? `Encrypting entries: ${journalMigrationProgress.completed} of ${journalMigrationProgress.total}...`
                      : `Decrypting entries: ${journalMigrationProgress.completed} of ${journalMigrationProgress.total}...`}
                  </div>
                )}

                {!settings.journalEncryption?.enabled ? (
                  <>
                    <p className="text-[12px] text-[var(--text-muted)]">
                      Encrypts dream and reflection entries and sketches in your browser with AES-256 before syncing. Nothing readable is stored in your account database.
                    </p>

                    {encryptSetupStep === 'closed' && (
                      <button
                        type="button"
                        onClick={() => {
                          setEncryptSetupStep('backup');
                          setBackupStepConfirmed(false);
                          setE2eeSetupError(null);
                          setPendingE2eeSetup(null);
                          setRecoverySavedChecked(false);
                        }}
                        className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
                      >
                        Turn on encryption
                      </button>
                    )}

                    {encryptSetupStep === 'backup' && (
                      <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-3 space-y-3">
                        <div className="text-[12px] font-medium text-[var(--text-primary)]">
                          Step 1 of 3: Download a plain-text backup first
                        </div>
                        <p className="text-[12px] text-[var(--text-secondary)]">
                          Before encrypting anything, save a plain-text copy of your journal.
                        </p>
                        <p className="text-[12px]" style={{ color: 'var(--accent)' }}>
                          If you lose both the passphrase and the recovery code, your journal cannot be recovered by anyone.
                        </p>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isJournalLocked || journalExportWorking}
                            onClick={async () => {
                              setJournalExportError(null);
                              setJournalExportWorking(true);
                              try {
                                await onExportJournalPlainText?.();
                                setBackupStepConfirmed(true);
                              } catch (err) {
                                setJournalExportError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Could not export plain-text backup.'
                                );
                              } finally {
                                setJournalExportWorking(false);
                              }
                            }}
                            className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                          >
                            {journalExportWorking
                              ? 'Preparing...'
                              : 'Download plain-text backup (.txt)'}
                          </button>
                          {isJournalLocked && (
                            <span className="text-[12px] text-[var(--text-muted)]">
                              Unlock Journal first to export plain text.
                            </span>
                          )}
                        </div>

                        {journalExportError && (
                          <p className="text-[12px]" style={{ color: 'var(--accent)' }}>
                            {journalExportError}
                          </p>
                        )}

                        <label className="flex items-start gap-2 text-[12px] text-[var(--text-primary)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={backupStepConfirmed}
                            onChange={(e) => setBackupStepConfirmed(e.target.checked)}
                            className="mt-0.5 accent-[var(--text-primary)] w-3.5 h-3.5 shrink-0 cursor-pointer"
                          />
                          <span>
                            I have saved my plain-text backup or confirmed I want to continue without one.
                          </span>
                        </label>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEncryptSetupStep('closed');
                              setBackupStepConfirmed(false);
                              setE2eeSetupError(null);
                            }}
                            className="px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={!backupStepConfirmed}
                            onClick={() => {
                              setE2eeSetupError(null);
                              setEncryptSetupStep('passphrase');
                            }}
                            className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                          >
                            Continue
                          </button>
                        </div>
                      </div>
                    )}

                    {encryptSetupStep === 'passphrase' && (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          setE2eeSetupError(null);
                          const err = validateJournalE2EEPassphrase(e2eePassDraft);
                          if (err) {
                            setE2eeSetupError(err);
                            return;
                          }
                          if (e2eePassDraft !== e2eePassConfirm) {
                            setE2eeSetupError('Passphrases do not match.');
                            return;
                          }
                          setE2eeWorking(true);
                          try {
                            const envelope = await setupJournalEncryptionEnvelope(e2eePassDraft);
                            setPendingE2eeSetup(envelope);
                            setE2eePassDraft('');
                            setE2eePassConfirm('');
                            setRecoverySavedChecked(false);
                            setRecoveryCopied(false);
                            setEncryptSetupStep('recovery');
                          } catch (err) {
                            setE2eeSetupError(
                              err instanceof Error
                                ? err.message
                                : 'Could not set up encryption keys in this browser.'
                            );
                          } finally {
                            setE2eeWorking(false);
                          }
                        }}
                        className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-3 space-y-2.5"
                      >
                        <div className="text-[12px] font-medium text-[var(--text-primary)]">
                          Step 2 of 3: Choose a passphrase
                        </div>
                        <p className="text-[12px] text-[var(--text-muted)]">
                          Use at least 8 characters. Your passphrase is never stored anywhere.
                        </p>
                        <div className="grid grid-cols-1 min-[520px]:grid-cols-2 gap-2">
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={e2eePassDraft}
                            onChange={(e) => {
                              setE2eePassDraft(e.target.value);
                              setE2eeSetupError(null);
                            }}
                            placeholder="At least 8 characters"
                            aria-label="Encryption passphrase"
                            className="w-full min-w-0 rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={e2eePassConfirm}
                            onChange={(e) => {
                              setE2eePassConfirm(e.target.value);
                              setE2eeSetupError(null);
                            }}
                            placeholder="Confirm passphrase"
                            aria-label="Confirm encryption passphrase"
                            className="w-full min-w-0 rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                        </div>
                        <p className="text-[12px]" style={{ color: 'var(--accent)' }}>
                          If you lose both the passphrase and the recovery code, your journal cannot be recovered by anyone.
                        </p>
                        {e2eeSetupError && (
                          <p className="text-[12px]" style={{ color: 'var(--accent)' }}>
                            {e2eeSetupError}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              setE2eePassDraft('');
                              setE2eePassConfirm('');
                              setE2eeSetupError(null);
                              setEncryptSetupStep('backup');
                            }}
                            className="px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            Back
                          </button>
                          <button
                            type="submit"
                            disabled={e2eeWorking || e2eePassDraft.length === 0}
                            className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                          >
                            {e2eeWorking ? 'Generating key...' : 'Generate recovery code'}
                          </button>
                        </div>
                      </form>
                    )}

                    {encryptSetupStep === 'recovery' && pendingE2eeSetup && (
                      <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-3 space-y-3">
                        <div className="text-[12px] font-medium text-[var(--text-primary)]">
                          Step 3 of 3: Save your recovery code
                        </div>
                        <p className="text-[12px] text-[var(--text-secondary)]">
                          This recovery code is shown only once and is never stored. Keep it in a safe place outside this app.
                        </p>

                        <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-2.5 font-mono text-[13px] tracking-wide text-[var(--text-primary)] break-all select-all">
                          {pendingE2eeSetup.recoveryCode}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(
                                  pendingE2eeSetup.recoveryCode
                                );
                                setRecoveryCopied(true);
                              } catch {
                                setRecoveryCopied(false);
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-card)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                          >
                            {recoveryCopied ? 'Copied' : 'Copy code'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const content = [
                                'Atelier Board — Journal Recovery Code',
                                `Generated: ${new Date().toISOString()}`,
                                '',
                                pendingE2eeSetup.recoveryCode,
                                '',
                                'Keep this code somewhere safe. Anyone with this code and access to your account can unlock your encrypted journal.',
                              ].join('\n');
                              const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement('a');
                              a.href = url;
                              a.download = `atelier-journal-recovery-code-${new Date()
                                .toISOString()
                                .slice(0, 10)}.txt`;
                              a.click();
                              URL.revokeObjectURL(url);
                            }}
                            className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-card)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                          >
                            Download (.txt)
                          </button>
                        </div>

                        <p className="text-[12px]" style={{ color: 'var(--accent)' }}>
                          If you lose both the passphrase and the recovery code, your journal cannot be recovered by anyone.
                        </p>

                        <label className="flex items-start gap-2 text-[12px] text-[var(--text-primary)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={recoverySavedChecked}
                            onChange={(e) => setRecoverySavedChecked(e.target.checked)}
                            className="mt-0.5 accent-[var(--text-primary)] w-3.5 h-3.5 shrink-0 cursor-pointer"
                          />
                          <span>I have saved my recovery code</span>
                        </label>

                        {e2eeSetupError && (
                          <p className="text-[12px]" style={{ color: 'var(--accent)' }}>
                            {e2eeSetupError}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <button
                            type="button"
                            disabled={e2eeWorking}
                            onClick={() => {
                              setPendingE2eeSetup(null);
                              setRecoverySavedChecked(false);
                              setE2eeSetupError(null);
                              setEncryptSetupStep('closed');
                            }}
                            className="px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={!recoverySavedChecked || e2eeWorking}
                            onClick={async () => {
                              if (!pendingE2eeSetup) return;
                              setE2eeWorking(true);
                              setE2eeSetupError(null);
                              try {
                                await onConfirmEnableJournalEncryption?.({
                                  metadata: pendingE2eeSetup.metadata,
                                  dataKey: pendingE2eeSetup.dataKey,
                                });
                                setPendingE2eeSetup(null);
                                setRecoverySavedChecked(false);
                                setEncryptSetupStep('closed');
                              } catch (err) {
                                setE2eeSetupError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Could not enable journal encryption.'
                                );
                              } finally {
                                setE2eeWorking(false);
                              }
                            }}
                            className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                          >
                            {e2eeWorking ? 'Starting...' : 'Encrypt journal'}
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="space-y-3">
                    <p className="text-[12px] text-[var(--text-muted)]">
                      Your journal entries and sketches are encrypted with your key before syncing. Your recovery code continues to unlock your journal until you turn encryption off.
                    </p>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setChangePassOpen((prev) => !prev);
                          setTurnOffOpen(false);
                          setChangePassError(null);
                          setChangePassNotice(null);
                        }}
                        className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-page)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                      >
                        Change passphrase
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTurnOffOpen((prev) => !prev);
                          setChangePassOpen(false);
                          setTurnOffError(null);
                        }}
                        className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-page)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        Turn off encryption
                      </button>
                    </div>

                    {changePassNotice && !changePassOpen && (
                      <p className="text-[12px] text-[var(--text-secondary)]">
                        {changePassNotice}
                      </p>
                    )}

                    {changePassOpen && (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          setChangePassError(null);
                          setChangePassNotice(null);
                          if (!changeCurrentSecret.trim()) {
                            setChangePassError(
                              changeSecretType === 'recovery'
                                ? 'Enter your recovery code.'
                                : 'Enter your current passphrase.'
                            );
                            return;
                          }
                          const err = validateJournalE2EEPassphrase(changeNewPass);
                          if (err) {
                            setChangePassError(err);
                            return;
                          }
                          if (changeNewPass !== changeNewPassConfirm) {
                            setChangePassError('New passphrases do not match.');
                            return;
                          }
                          setChangePassWorking(true);
                          try {
                            await onChangeJournalPassphrase?.({
                              currentSecret: changeCurrentSecret,
                              secretType: changeSecretType,
                              newPassphrase: changeNewPass,
                            });
                            setChangeCurrentSecret('');
                            setChangeNewPass('');
                            setChangeNewPassConfirm('');
                            setChangePassOpen(false);
                            setChangePassNotice('Passphrase updated.');
                          } catch (err) {
                            setChangePassError(
                              err instanceof Error
                                ? err.message
                                : 'Could not change passphrase.'
                            );
                          } finally {
                            setChangePassWorking(false);
                          }
                        }}
                        className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-3 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[12px] font-medium text-[var(--text-primary)]">
                            Change passphrase
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setChangeSecretType((prev) =>
                                prev === 'passphrase' ? 'recovery' : 'passphrase'
                              );
                              setChangeCurrentSecret('');
                              setChangePassError(null);
                            }}
                            className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                          >
                            {changeSecretType === 'passphrase'
                              ? 'Use recovery code instead'
                              : 'Use current passphrase'}
                          </button>
                        </div>

                        <input
                          type={changeSecretType === 'recovery' ? 'text' : 'password'}
                          autoComplete={
                            changeSecretType === 'recovery' ? 'off' : 'current-password'
                          }
                          value={changeCurrentSecret}
                          onChange={(e) => {
                            setChangeCurrentSecret(e.target.value);
                            setChangePassError(null);
                          }}
                          placeholder={
                            changeSecretType === 'recovery'
                              ? 'Recovery code (XXXX-XXXX-...)'
                              : 'Current passphrase'
                          }
                          aria-label={
                            changeSecretType === 'recovery'
                              ? 'Recovery code'
                              : 'Current passphrase'
                          }
                          className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        />

                        <div className="grid grid-cols-1 min-[520px]:grid-cols-2 gap-2">
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={changeNewPass}
                            onChange={(e) => {
                              setChangeNewPass(e.target.value);
                              setChangePassError(null);
                            }}
                            placeholder="New passphrase (8+ chars)"
                            aria-label="New passphrase"
                            className="w-full min-w-0 rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={changeNewPassConfirm}
                            onChange={(e) => {
                              setChangeNewPassConfirm(e.target.value);
                              setChangePassError(null);
                            }}
                            placeholder="Confirm new passphrase"
                            aria-label="Confirm new passphrase"
                            className="w-full min-w-0 rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                          />
                        </div>

                        {changePassError && (
                          <p className="text-[12px]" style={{ color: 'var(--accent)' }}>
                            {changePassError}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setChangePassOpen(false);
                              setChangeCurrentSecret('');
                              setChangeNewPass('');
                              setChangeNewPassConfirm('');
                              setChangePassError(null);
                            }}
                            className="px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={changePassWorking}
                            className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                          >
                            {changePassWorking ? 'Updating...' : 'Update passphrase'}
                          </button>
                        </div>
                      </form>
                    )}

                    {turnOffOpen && (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          setTurnOffError(null);
                          if (!turnOffPassphrase) {
                            setTurnOffError('Enter your passphrase.');
                            return;
                          }
                          setTurnOffWorking(true);
                          try {
                            await onDisableJournalEncryption?.(turnOffPassphrase);
                            setTurnOffPassphrase('');
                            setTurnOffOpen(false);
                          } catch (err) {
                            setTurnOffError(
                              err instanceof Error
                                ? err.message
                                : 'Could not turn off encryption.'
                            );
                          } finally {
                            setTurnOffWorking(false);
                          }
                        }}
                        className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-3 space-y-2.5"
                      >
                        <div className="text-[12px] font-medium text-[var(--text-primary)]">
                          Turn off journal encryption
                        </div>
                        <p className="text-[12px] text-[var(--text-secondary)]">
                          Enter your passphrase to decrypt your journal entries and sketches back to standard storage.
                        </p>
                        <input
                          type="password"
                          autoComplete="current-password"
                          value={turnOffPassphrase}
                          onChange={(e) => {
                            setTurnOffPassphrase(e.target.value);
                            setTurnOffError(null);
                          }}
                          placeholder="Passphrase"
                          aria-label="Passphrase to turn off encryption"
                          className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        />
                        {turnOffError && (
                          <p className="text-[12px]" style={{ color: 'var(--accent)' }}>
                            {turnOffError}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setTurnOffOpen(false);
                              setTurnOffPassphrase('');
                              setTurnOffError(null);
                            }}
                            className="px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={turnOffWorking}
                            className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                          >
                            {turnOffWorking ? 'Decrypting...' : 'Decrypt and turn off'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </div>

              {/* Lock & Auto-lock */}
              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-medium text-[var(--text-primary)]">
                    Journal lock
                  </span>
                  <span className="text-[12px] text-[var(--text-muted)]">
                    {settings.journalEncryption?.enabled
                      ? 'Passphrase active'
                      : settings.journalPinHash
                      ? 'PIN set'
                      : 'No PIN set'}
                  </span>
                </div>

                {settings.journalEncryption?.enabled ? (
                  <p className="text-[12px] text-[var(--text-muted)]">
                    Journal unlock uses your encryption passphrase or recovery code while encryption is enabled.
                  </p>
                ) : (
                  <>
                    <p className="text-[12px] text-[var(--text-muted)]">
                      This hides entries inside the app. It is not encryption, and the text is stored in your account database.
                    </p>

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setJournalPinError(null);
                        setJournalPinSavedNotice(null);
                        const err = validateJournalPasscode(journalPinDraft);
                        if (err) {
                          setJournalPinError(err);
                          return;
                        }
                        if (journalPinDraft !== journalPinConfirm) {
                          setJournalPinError('Entries do not match.');
                          return;
                        }
                        setIsHashingPin(true);
                        try {
                          const hashed = await hashJournalPasscode(journalPinDraft);
                          onUpdate({ journalPinHash: hashed });
                          onJournalPinConfigured?.('set');
                          setJournalPinDraft('');
                          setJournalPinConfirm('');
                          setJournalPinSavedNotice(
                            settings.journalPinHash ? 'PIN updated.' : 'PIN saved.'
                          );
                        } catch {
                          setJournalPinError('Could not save PIN in this browser.');
                        } finally {
                          setIsHashingPin(false);
                        }
                      }}
                      className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-3 space-y-2.5"
                    >
                      <div className="text-[12px] font-medium text-[var(--text-primary)]">
                        {settings.journalPinHash
                          ? 'Change PIN or passphrase'
                          : 'Set PIN or passphrase'}
                      </div>
                      <div className="grid grid-cols-1 min-[520px]:grid-cols-2 gap-2">
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={journalPinDraft}
                          onChange={(e) => {
                            setJournalPinDraft(e.target.value);
                            setJournalPinError(null);
                            setJournalPinSavedNotice(null);
                          }}
                          placeholder="At least 4 characters"
                          aria-label="New PIN or passphrase"
                          className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        />
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={journalPinConfirm}
                          onChange={(e) => {
                            setJournalPinConfirm(e.target.value);
                            setJournalPinError(null);
                            setJournalPinSavedNotice(null);
                          }}
                          placeholder="Confirm PIN or passphrase"
                          aria-label="Confirm PIN or passphrase"
                          className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                        />
                      </div>
                      {journalPinError && (
                        <p
                          className="text-[12px]"
                          style={{ color: 'var(--accent)' }}
                        >
                          {journalPinError}
                        </p>
                      )}
                      {journalPinSavedNotice && (
                        <p className="text-[12px] text-[var(--text-secondary)]">
                          {journalPinSavedNotice}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          {settings.journalPinHash && (
                            <button
                              type="button"
                              onClick={() => {
                                onUpdate({ journalPinHash: null });
                                onJournalPinConfigured?.('removed');
                                setJournalPinDraft('');
                                setJournalPinConfirm('');
                                setJournalPinError(null);
                                setJournalPinSavedNotice('PIN removed.');
                              }}
                              className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              Remove PIN
                            </button>
                          )}
                        </div>
                        <button
                          type="submit"
                          disabled={isHashingPin || journalPinDraft.length === 0}
                          className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                        >
                          {isHashingPin
                            ? 'Saving...'
                            : settings.journalPinHash
                            ? 'Update PIN'
                            : 'Save PIN'}
                        </button>
                      </div>
                    </form>
                  </>
                )}

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[13px] text-[var(--text-primary)]">
                      Auto-lock after idle minutes
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      Also locks when hidden for this long and on sign out.
                    </div>
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={240}
                    value={settings.journalAutoLockMinutes ?? 5}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (!Number.isFinite(val)) return;
                      onUpdate({
                        journalAutoLockMinutes: Math.max(
                          1,
                          Math.min(240, Math.round(val))
                        ),
                      });
                    }}
                    aria-label="Auto-lock idle minutes"
                    className="w-20 rounded-[6px] px-2.5 py-1.5 text-[12px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] shrink-0"
                  />
                </div>
              </div>

              {/* Capture & Morning shortcut */}
              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
                <label className="flex items-center justify-between gap-3 text-[13px] text-[var(--text-primary)] cursor-pointer">
                  <div>
                    <div>Morning shortcut</div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      Open straight to a new dream entry during chosen hours.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.journalMorningShortcutEnabled)}
                    onChange={(e) =>
                      onUpdate({
                        journalMorningShortcutEnabled: e.target.checked,
                      })
                    }
                    className="accent-[var(--text-primary)] w-4 h-4 cursor-pointer shrink-0"
                  />
                </label>

                <div className="flex flex-wrap items-center gap-2 pl-0.5 text-[12px] text-[var(--text-secondary)]">
                  <span>From</span>
                  <select
                    value={settings.journalMorningStartHour ?? 5}
                    onChange={(e) =>
                      onUpdate({
                        journalMorningStartHour: Number(e.target.value),
                      })
                    }
                    aria-label="Morning shortcut start hour"
                    className="rounded-[6px] px-2 py-1 text-[12px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}:00
                      </option>
                    ))}
                  </select>
                  <span>to</span>
                  <select
                    value={settings.journalMorningEndHour ?? 10}
                    onChange={(e) =>
                      onUpdate({
                        journalMorningEndHour: Number(e.target.value),
                      })
                    }
                    aria-label="Morning shortcut end hour"
                    className="rounded-[6px] px-2 py-1 text-[12px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}:00
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1 pt-1">
                  <label className="flex items-center justify-between gap-3 text-[13px] text-[var(--text-primary)] cursor-pointer">
                    <span>Microphone dictation button</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings.journalDictationEnabled)}
                      onChange={(e) =>
                        onUpdate({ journalDictationEnabled: e.target.checked })
                      }
                      className="accent-[var(--text-primary)] w-4 h-4 cursor-pointer shrink-0"
                    />
                  </label>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    In some browsers, dictation sends audio to the browser maker&apos;s service.
                  </p>
                </div>
              </div>

              {/* Daily reflection prompts */}
              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2.5">
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  Daily reflection prompts
                </div>
                {(
                  settings.journalDailyPrompts ?? DEFAULT_JOURNAL_DAILY_PROMPTS
                ).map((promptText, idx) => (
                  <div key={idx} className="space-y-1">
                    <label className="block text-[12px] text-[var(--text-muted)]">
                      Prompt {idx + 1}
                    </label>
                    <input
                      type="text"
                      value={promptText}
                      onChange={(e) => {
                        const base: [string, string, string] = [
                          ...(settings.journalDailyPrompts ??
                            DEFAULT_JOURNAL_DAILY_PROMPTS),
                        ] as [string, string, string];
                        base[idx] = e.target.value;
                        onUpdate({ journalDailyPrompts: base });
                      }}
                      placeholder={DEFAULT_JOURNAL_DAILY_PROMPTS[idx]}
                      aria-label={`Daily reflection prompt ${idx + 1}`}
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    />
                  </div>
                ))}
              </div>

              {/* Overview & Journal Backups */}
              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
                <label className="flex items-center justify-between gap-3 text-[13px] text-[var(--text-primary)] cursor-pointer">
                  <span>Count journaling in Overview</span>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.journalCountInOverview)}
                    onChange={(e) =>
                      onUpdate({ journalCountInOverview: e.target.checked })
                    }
                    className="accent-[var(--text-primary)] w-4 h-4 cursor-pointer shrink-0"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 text-[13px] text-[var(--text-primary)] cursor-pointer">
                  <span>Include journal in export</span>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.journalIncludeInExport)}
                    onChange={(e) =>
                      onUpdate({ journalIncludeInExport: e.target.checked })
                    }
                    className="accent-[var(--text-primary)] w-4 h-4 cursor-pointer shrink-0"
                  />
                </label>

                <div className="pt-2 space-y-2">
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">
                    Journal backups
                  </div>
                  <input
                    ref={encryptedJournalInputRef}
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      setRestoreError(null);
                      setRestoreSuccessNotice(null);
                      try {
                        const raw = JSON.parse(await f.text()) as unknown;
                        const validated = validateEncryptedJournalBackup(raw);
                        if (!validated.valid) {
                          setRestoreError(validated.error);
                          setPendingEncryptedRestore(null);
                        } else {
                          setPendingEncryptedRestore(validated.payload);
                          setRestorePassphrase('');
                        }
                      } catch {
                        setRestoreError('Could not read the selected JSON file.');
                        setPendingEncryptedRestore(null);
                      }
                    }}
                  />

                  <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isJournalLocked || journalExportWorking}
                      onClick={async () => {
                        setJournalExportError(null);
                        setJournalExportWorking(true);
                        try {
                          await onExportJournalPlainText?.();
                        } catch (err) {
                          setJournalExportError(
                            err instanceof Error
                              ? err.message
                              : 'Could not export plain text.'
                          );
                        } finally {
                          setJournalExportWorking(false);
                        }
                      }}
                      className="py-2 px-3 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                    >
                      Export plain text (.txt)
                    </button>

                    {settings.journalEncryption?.enabled && (
                      <button
                        type="button"
                        disabled={journalExportWorking}
                        onClick={async () => {
                          setJournalExportError(null);
                          setJournalExportWorking(true);
                          try {
                            await onExportJournalEncrypted?.();
                          } catch (err) {
                            setJournalExportError(
                              err instanceof Error
                                ? err.message
                                : 'Could not export encrypted backup.'
                            );
                          } finally {
                            setJournalExportWorking(false);
                          }
                        }}
                        className="py-2 px-3 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                      >
                        Export encrypted (.json)
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setRestoreError(null);
                        setRestoreSuccessNotice(null);
                        encryptedJournalInputRef.current?.click();
                      }}
                      className="py-2 px-3 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Restore encrypted backup
                    </button>
                  </div>

                  {isJournalLocked && (
                    <p className="text-[12px] text-[var(--text-muted)]">
                      Unlock Journal to export plain text.
                    </p>
                  )}

                  {journalExportError && (
                    <p className="text-[12px]" style={{ color: 'var(--accent)' }}>
                      {journalExportError}
                    </p>
                  )}

                  {restoreError && (
                    <p className="text-[12px]" style={{ color: 'var(--accent)' }}>
                      {restoreError}
                    </p>
                  )}

                  {restoreSuccessNotice && (
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      {restoreSuccessNotice}
                    </p>
                  )}

                  {pendingEncryptedRestore && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setRestoreError(null);
                        setRestoreSuccessNotice(null);
                        if (!restorePassphrase) {
                          setRestoreError('Enter the passphrase for this backup.');
                          return;
                        }
                        setRestoreWorking(true);
                        try {
                          await onRestoreEncryptedJournalBackup?.(
                            pendingEncryptedRestore,
                            restorePassphrase,
                            restoreMode
                          );
                          setPendingEncryptedRestore(null);
                          setRestorePassphrase('');
                          setRestoreSuccessNotice('Encrypted journal backup restored.');
                        } catch (err) {
                          setRestoreError(
                            err instanceof Error
                              ? err.message
                              : 'Could not restore encrypted backup.'
                          );
                        } finally {
                          setRestoreWorking(false);
                        }
                      }}
                      className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-3 space-y-2.5"
                    >
                      <div className="text-[12px] font-medium text-[var(--text-primary)]">
                        Restore {pendingEncryptedRestore.entries.length} encrypted{' '}
                        {pendingEncryptedRestore.entries.length === 1 ? 'entry' : 'entries'}
                      </div>
                      <input
                        type="password"
                        autoComplete="off"
                        value={restorePassphrase}
                        onChange={(e) => {
                          setRestorePassphrase(e.target.value);
                          setRestoreError(null);
                        }}
                        placeholder="Backup passphrase"
                        aria-label="Backup passphrase"
                        className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      />
                      <div className="flex flex-wrap items-center gap-3 text-[12px] text-[var(--text-secondary)]">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="radio"
                            name="journal-restore-mode"
                            checked={restoreMode === 'merge'}
                            onChange={() => setRestoreMode('merge')}
                            className="accent-[var(--text-primary)]"
                          />
                          <span>Merge with existing</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="radio"
                            name="journal-restore-mode"
                            checked={restoreMode === 'replace'}
                            onChange={() => setRestoreMode('replace')}
                            className="accent-[var(--text-primary)]"
                          />
                          <span>Replace journal entries</span>
                        </label>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setPendingEncryptedRestore(null);
                            setRestorePassphrase('');
                            setRestoreError(null);
                          }}
                          className="px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={restoreWorking}
                          className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                        >
                          {restoreWorking ? 'Restoring...' : 'Restore backup'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>
            </section>
          )}

          {tab === 'data' && (
            <>
              <section className="space-y-2.5">
                {renderSectionHeader('Keyboard shortcuts', 'shortcuts')}
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Select a shortcut and press a new key combination.
                </p>
                <div className="divide-y divide-[var(--border-hairline)] rounded-[6px] border border-[var(--border-hairline)] px-3">
                  {(Object.keys(SHORTCUT_LABELS) as ShortcutActionId[]).map(
                    (actionId) => {
                      const capturing = capturingShortcut === actionId;
                      return (
                        <div
                          key={actionId}
                          className="py-2 flex items-center justify-between gap-2 text-[12px]"
                        >
                          <span className="text-[var(--text-secondary)]">
                            {SHORTCUT_LABELS[actionId]}
                          </span>
                          <button
                            type="button"
                            onClick={() => setCapturingShortcut(actionId)}
                            onKeyDown={(e) => handleShortcutKeyDown(e, actionId)}
                            className={`px-2 py-0.5 rounded-[4px] text-[12px] tabular-nums border cursor-pointer ${
                              capturing
                                ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-page)] text-[var(--text-primary)]'
                            }`}
                          >
                            {capturing
                              ? 'Press key...'
                              : settings.shortcuts[actionId]}
                          </button>
                        </div>
                      );
                    }
                  )}
                </div>
              </section>

              <section className="space-y-3">
                {renderSectionHeader('Export and import')}
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Export one versioned JSON file containing everything, or import and choose Merge or Replace.
                </p>

                <input
                  ref={themeImportRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onImportThemeJson(f);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <input
                  ref={backupInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleSelectBackupFile(f);
                    e.target.value = '';
                  }}
                  className="hidden"
                />

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={onExportBackup}
                    className="py-2 px-3 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>Export workspace</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => backupInputRef.current?.click()}
                    className="py-2 px-3 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>Import workspace</span>
                  </button>
                  <button
                    type="button"
                    onClick={onExportThemeJson}
                    className="py-2 px-3 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>Export theme</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => themeImportRef.current?.click()}
                    className="py-2 px-3 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>Import theme</span>
                  </button>
                </div>

                {importError && (
                  <div className="rounded-[6px] border border-[var(--accent)] px-3 py-2 text-[12px] text-[var(--accent)]">
                    {importError}
                  </div>
                )}

                {pendingImport && (
                  <div className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-3 space-y-2.5">
                    <div className="text-[12px] font-medium text-[var(--text-primary)]">
                      Merge or replace?
                    </div>
                    <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                      Found {pendingImport.summary.itemCount} items,{' '}
                      {pendingImport.summary.versionCount} versions, and{' '}
                      {pendingImport.summary.fileCount} files.
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onImportBackup(pendingImport.payload, 'merge');
                          setPendingImport(null);
                        }}
                        className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--text-primary)] cursor-pointer"
                      >
                        Merge
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onImportBackup(pendingImport.payload, 'replace');
                          setPendingImport(null);
                        }}
                        className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingImport(null)}
                        className="px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Import skill roadmaps from Markdown */}
              {onApplySkillMarkdownImport && (
                <section className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">
                    Import roadmap from Markdown
                  </div>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Select one or more Markdown skill taxonomy files. Duplicates
                    merge by title and Film grammar tables save to Settings and a
                    note.
                  </p>

                  <input
                    ref={skillMdInputRef}
                    type="file"
                    multiple
                    accept=".md,.markdown,text/markdown,text/plain"
                    onChange={async (e) => {
                      const fileList = e.target.files;
                      if (!fileList || fileList.length === 0) return;
                      setSkillImportError(null);
                      setPendingSkillImport(null);
                      try {
                        const loaded = await Promise.all(
                          Array.from(fileList).map(async (f) => ({
                            name: f.name,
                            content: await f.text(),
                          }))
                        );
                        const preview = previewSkillMarkdownImport(
                          loaded,
                          allItems
                        );
                        if (
                          preview.totalFoundSkills === 0 &&
                          !preview.filmGrammarMarkdown
                        ) {
                          setSkillImportError(
                            'No matching Skill tables or Film grammar sections were found in the selected files.'
                          );
                        } else {
                          setPendingSkillImport(preview);
                        }
                      } catch {
                        setSkillImportError(
                          'Could not read the selected Markdown files.'
                        );
                      }
                      e.target.value = '';
                    }}
                    className="hidden"
                  />

                  <button
                    type="button"
                    onClick={() => skillMdInputRef.current?.click()}
                    className="w-full py-2 px-3 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>Import roadmap from Markdown</span>
                  </button>

                  {skillImportError && (
                    <div
                      className="rounded-[6px] border px-3 py-2 text-[12px]"
                      style={{
                        borderColor: 'var(--accent)',
                        color: 'var(--accent)',
                      }}
                    >
                      {skillImportError}
                    </div>
                  )}

                  {pendingSkillImport && (
                    <div className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-3 space-y-2.5 text-[12px]">
                      <div className="font-medium text-[var(--text-primary)] tabular-nums">
                        {pendingSkillImport.previewLabel}
                      </div>
                      {(pendingSkillImport.filmShotSizes.length > 0 ||
                        pendingSkillImport.filmCameraAngles.length > 0 ||
                        pendingSkillImport.filmCameraMovements.length > 0) && (
                        <div className="text-[var(--text-secondary)] tabular-nums">
                          Film grammar:{' '}
                          {pendingSkillImport.filmShotSizes.length} shot sizes,{' '}
                          {pendingSkillImport.filmCameraAngles.length} angles,{' '}
                          {pendingSkillImport.filmCameraMovements.length}{' '}
                          movements.
                        </div>
                      )}
                      {pendingSkillImport.seedRoadmapPreviewTitles.length > 0 && (
                        <div className="text-[var(--text-secondary)]">
                          Will create roadmaps:{' '}
                          {pendingSkillImport.seedRoadmapPreviewTitles.join(
                            ', '
                          )}
                          .
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onApplySkillMarkdownImport(pendingSkillImport);
                            setPendingSkillImport(null);
                          }}
                          className="px-3 py-1.5 rounded-[6px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
                        >
                          Confirm import
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingSkillImport(null)}
                          className="px-2.5 py-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {((settings.filmShotSizes?.length ?? 0) > 0 ||
                    (settings.filmCameraAngles?.length ?? 0) > 0 ||
                    (settings.filmCameraMovements?.length ?? 0) > 0) && (
                    <div className="pt-1 space-y-2">
                      <button
                        type="button"
                        onClick={() => setShowFilmGrammarRef((v) => !v)}
                        className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4 cursor-pointer"
                      >
                        {showFilmGrammarRef
                          ? 'Hide film grammar lists'
                          : 'View imported film grammar lists'}
                      </button>

                      {showFilmGrammarRef && (
                        <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-3 space-y-3 text-[12px] max-h-56 overflow-y-auto kanban-scroll">
                          {(settings.filmShotSizes?.length ?? 0) > 0 && (
                            <div>
                              <div className="font-medium text-[var(--text-primary)] mb-1">
                                Shot sizes ({settings.filmShotSizes?.length})
                              </div>
                              <div className="space-y-0.5 text-[var(--text-secondary)]">
                                {settings.filmShotSizes?.map((item, idx) => (
                                  <div key={`${item.term}-${idx}`}>
                                    {item.code ? `${item.code} · ` : ''}
                                    <span className="text-[var(--text-primary)]">
                                      {item.term}
                                    </span>
                                    {item.meaning ? ` — ${item.meaning}` : ''}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                          {(settings.filmCameraAngles?.length ?? 0) > 0 && (
                            <div>
                              <div className="font-medium text-[var(--text-primary)] mb-1">
                                Camera angles (
                                {settings.filmCameraAngles?.length})
                              </div>
                              <div className="space-y-0.5 text-[var(--text-secondary)]">
                                {settings.filmCameraAngles?.map((item, idx) => (
                                  <div key={`${item.term}-${idx}`}>
                                    <span className="text-[var(--text-primary)]">
                                      {item.term}
                                    </span>
                                    {item.meaning ? ` — ${item.meaning}` : ''}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                          {(settings.filmCameraMovements?.length ?? 0) > 0 && (
                            <div>
                              <div className="font-medium text-[var(--text-primary)] mb-1">
                                Camera movements (
                                {settings.filmCameraMovements?.length})
                              </div>
                              <div className="space-y-0.5 text-[var(--text-secondary)]">
                                {settings.filmCameraMovements?.map(
                                  (item, idx) => (
                                    <div key={`${item.term}-${idx}`}>
                                      <span className="text-[var(--text-primary)]">
                                        {item.term}
                                      </span>
                                      {item.meaning ? ` — ${item.meaning}` : ''}
                                    </div>
                                  )
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}

              {onClearLegacyBackup && (
                <section className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">
                    Local browser backup
                  </div>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    {legacyBackupExists
                      ? 'Your previous local IndexedDB and browser storage copy is still kept safely on this device.'
                      : 'No local browser backup is stored on this device.'}
                  </p>
                  {legacyBackupExists && (
                    !confirmClearBackup ? (
                      <button
                        type="button"
                        onClick={() => setConfirmClearBackup(true)}
                        className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] cursor-pointer"
                      >
                        Clear local backup
                      </button>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onClearLegacyBackup();
                            setConfirmClearBackup(false);
                          }}
                          className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] cursor-pointer"
                        >
                          Confirm clear local backup
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearBackup(false)}
                          className="px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    )
                  )}
                </section>
              )}

              {couldNotSaveItems.length > 0 && (
                <section className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className="text-[13px] font-medium"
                      style={{ color: 'var(--accent)' }}
                    >
                      Items that could not be saved ({couldNotSaveItems.length})
                    </div>
                  </div>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    These items are still kept in memory on this screen, so other items continued saving normally. Edit or split them into smaller items, or copy the raw JSON before leaving.
                  </p>
                  <div className="space-y-2">
                    {couldNotSaveItems.map((entry) => {
                      const title =
                        entry.item.title.trim() ||
                        (entry.item.type === 'journal_entry'
                          ? 'Untitled journal entry'
                          : 'Untitled item');
                      const isCopied = copiedFailedItemId === entry.item.id;
                      return (
                        <div
                          key={entry.item.id}
                          className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-2.5 space-y-2 text-[12px]"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-medium text-[var(--text-primary)] truncate">
                                {title}
                              </div>
                              <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                                {entry.reason}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {onRetrySync && (
                                <button
                                  type="button"
                                  onClick={() => void onRetrySync()}
                                  className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[11px] font-medium text-[var(--text-primary)] cursor-pointer"
                                >
                                  Retry
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  const json = JSON.stringify(entry.item, null, 2);
                                  if (typeof navigator !== 'undefined' && navigator.clipboard) {
                                    void navigator.clipboard.writeText(json).then(() => {
                                      setCopiedFailedItemId(entry.item.id);
                                      window.setTimeout(() => {
                                        setCopiedFailedItemId((prev) =>
                                          prev === entry.item.id ? null : prev
                                        );
                                      }, 2500);
                                    });
                                  }
                                }}
                                className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[11px] font-medium text-[var(--text-primary)] cursor-pointer"
                              >
                                {isCopied ? 'Copied' : 'Copy item as JSON'}
                              </button>
                              {onDiscardOutboxItem && (
                                <button
                                  type="button"
                                  onClick={() => onDiscardOutboxItem(entry.item.id)}
                                  className="px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  Discard
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              <section className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  Sync and usage
                </div>
                <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-2.5 space-y-1.5 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-secondary)]">
                      Writes today (estimate)
                    </span>
                    <span className="tabular-nums font-medium text-[var(--text-primary)]">
                      {writeBudget.count.toLocaleString()}
                    </span>
                  </div>
                  {writeBudget.count >= WRITE_BUDGET_WARNING_THRESHOLD && (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Writes today are high (over 15,000). Most day-to-day work stays well under this limit.
                    </p>
                  )}
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)]">
                    <span className="text-[var(--text-secondary)]">
                      Outbox (unconfirmed items)
                    </span>
                    <span className="tabular-nums font-medium text-[var(--text-primary)]">
                      {outboxCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)]">
                    <span className="text-[var(--text-secondary)]">
                      Last successful save
                    </span>
                    <span className="tabular-nums text-[var(--text-primary)]">
                      {lastSuccessfulSaveAt
                        ? new Date(lastSuccessfulSaveAt).toLocaleString()
                        : 'None this session'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)]">
                    <span className="text-[var(--text-secondary)]">
                      Loaded records
                    </span>
                    <span className="tabular-nums text-[var(--text-primary)]">
                      {workspaceCounts.items.toLocaleString()} / {FIRESTORE_ITEMS_LIMIT.toLocaleString()} items,{' '}
                      {workspaceCounts.events.toLocaleString()} / {FIRESTORE_EVENTS_LIMIT.toLocaleString()} events,{' '}
                      {workspaceCounts.settings.toLocaleString()} / {FIRESTORE_SETTINGS_LIMIT.toLocaleString()} settings
                    </span>
                  </div>
                  {(workspaceCounts.items >= FIRESTORE_ITEMS_WARNING_THRESHOLD ||
                    workspaceCounts.events >= FIRESTORE_EVENTS_WARNING_THRESHOLD ||
                    workspaceCounts.settings >= FIRESTORE_SETTINGS_WARNING_THRESHOLD) && (
                    <p className="text-[11px] text-[var(--text-secondary)] pt-1 border-t border-[var(--border-hairline)]">
                      You are approaching the workspace load limit ({FIRESTORE_ITEMS_LIMIT.toLocaleString()} items, {FIRESTORE_EVENTS_LIMIT.toLocaleString()} events, {FIRESTORE_SETTINGS_LIMIT.toLocaleString()} settings documents). Only the loaded cap is read at startup; export a backup or remove unused items to stay comfortably below these caps.
                    </p>
                  )}
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)]">
                    <span className="text-[var(--text-secondary)]">
                      Cloud images
                    </span>
                    <span className="tabular-nums text-[var(--text-primary)]">
                      {imageStats
                        ? `${imageStats.count} (${formatStorageBytes(imageStats.totalBytes)})`
                        : 'Loading...'}
                    </span>
                  </div>
                </div>

                {onRunCloudStorageCheck && (
                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      disabled={checkingCloudStorage}
                      onClick={() => {
                        if (checkingCloudStorage) return;
                        setCheckingCloudStorage(true);
                        void onRunCloudStorageCheck()
                          .then((res) => {
                            setCloudCheckResult(res);
                          })
                          .finally(() => {
                            setCheckingCloudStorage(false);
                          });
                      }}
                      className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] cursor-pointer disabled:opacity-60"
                    >
                      {checkingCloudStorage
                        ? 'Checking cloud storage...'
                        : 'Check cloud storage'}
                    </button>

                    {cloudCheckResult && (
                      <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 py-2.5 space-y-2 text-[12px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--text-secondary)]">
                            Signed-in email
                          </span>
                          <span className="text-[var(--text-primary)] truncate">
                            {cloudCheckResult.email || userEmail || 'Not signed in'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)]">
                          <span className="text-[var(--text-secondary)]">
                            Project ID
                          </span>
                          <span className="text-[var(--text-primary)] truncate font-mono text-[11px]">
                            {cloudCheckResult.projectId}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)]">
                          <span className="text-[var(--text-secondary)]">
                            Database
                          </span>
                          <span className="text-[var(--text-primary)] truncate font-mono text-[11px]">
                            {cloudCheckResult.databaseId}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)]">
                          <span className="text-[var(--text-secondary)]">
                            Round trip
                          </span>
                          <span
                            className="text-[var(--text-primary)] tabular-nums"
                            style={
                              cloudCheckResult.ok
                                ? undefined
                                : { color: 'var(--accent)' }
                            }
                          >
                            {cloudCheckResult.ok
                              ? `Succeeded (${cloudCheckResult.roundTripMs ?? 0} ms)`
                              : `Failed: ${cloudCheckResult.errorReason || 'Unknown error'}`}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)]">
                          <span className="text-[var(--text-secondary)]">
                            Pending writes
                          </span>
                          <span className="tabular-nums text-[var(--text-primary)]">
                            {pendingWritesCount}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)]">
                          <span className="text-[var(--text-secondary)]">
                            Outbox count
                          </span>
                          <span className="tabular-nums text-[var(--text-primary)]">
                            {outboxCount}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)]">
                          <span className="text-[var(--text-secondary)]">
                            Last successful save
                          </span>
                          <span className="tabular-nums text-[var(--text-primary)]">
                            {lastSuccessfulSaveAt
                              ? new Date(lastSuccessfulSaveAt).toLocaleString()
                              : 'None this session'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)]">
                          <span className="text-[var(--text-secondary)]">
                            Images, events, canvas elements
                          </span>
                          <span className="tabular-nums text-[var(--text-primary)]">
                            {cloudCheckResult.imagesCount ?? 'Unavailable'} images,{' '}
                            {cloudCheckResult.eventsCount ?? workspaceCounts.events} events,{' '}
                            {cloudCheckResult.canvasElementsCount ?? 'Unavailable'} elements
                          </span>
                        </div>
                        <div className="pt-1 border-t border-[var(--border-hairline)] space-y-1">
                          <div className="text-[11px] text-[var(--text-secondary)]">
                            Items by type ({cloudCheckResult.itemCount} total)
                          </div>
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                            {ITEM_TYPES.map((def) => {
                              const count =
                                (workspaceItemCountsByType?.[def.type] ??
                                  cloudCheckResult.itemCountsByType[def.type]) ??
                                0;
                              if (count === 0) return null;
                              return (
                                <div
                                  key={def.type}
                                  className="flex items-center justify-between gap-2"
                                >
                                  <span className="text-[var(--text-secondary)] truncate">
                                    {def.pluralLabel}
                                  </span>
                                  <span className="tabular-nums text-[var(--text-primary)]">
                                    {count}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {storageEstimate && storageEstimate.quotaBytes > 0 ? (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between text-[12px] tabular-nums">
                      <span className="text-[var(--text-secondary)]">
                        Offline cache: {formatStorageBytes(storageEstimate.usageBytes)} used of{' '}
                        {formatStorageBytes(storageEstimate.quotaBytes)}
                      </span>
                      <span className="text-[var(--text-primary)] font-medium">
                        {storageEstimate.percentUsed}%
                      </span>
                    </div>
                    <div className="h-[2px] w-full bg-[var(--border-hairline)] overflow-hidden">
                      <div
                        className="h-full"
                        style={{
                          width: `${storageEstimate.percentUsed}%`,
                          backgroundColor: storageEstimate.isNearLimit
                            ? 'var(--accent)'
                            : 'var(--text-primary)',
                        }}
                      />
                    </div>
                    {storageEstimate.isNearLimit && (
                      <p
                        className="text-[12px]"
                        style={{ color: 'var(--accent)' }}
                      >
                        Browser storage is {storageEstimate.percentUsed}% full. Consider exporting a workspace backup and removing unused canvas or note images.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Offline cache estimate is not available in this context.
                  </p>
                )}
              </section>

              <section className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  Reset settings
                </div>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Restore all appearance, theme, layout, workflow, room order, and shortcut preferences to their defaults. Your cards, notes, and workspace items are not deleted.
                </p>
                {!confirmResetAll ? (
                  <button
                    type="button"
                    onClick={() => setConfirmResetAll(true)}
                    className="px-3 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>Reset all settings</span>
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onReset();
                        setConfirmResetAll(false);
                      }}
                      className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] cursor-pointer"
                    >
                      Confirm reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmResetAll(false)}
                      className="px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </section>
            </>
          )}
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="px-4 min-[700px]:px-5 py-3.5 border-t border-[var(--border-hairline)] bg-[var(--bg-card)] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onApply}
            className="px-4 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
          >
            Apply
          </button>
        </div>
      </motion.aside>
    </motion.div>
  );
}
