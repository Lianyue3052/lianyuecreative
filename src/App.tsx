import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AnimatePresence,
  LayoutGroup,
  MotionConfig,
  motion,
  useReducedMotion,
} from 'motion/react';
import {
  Bookmark,
  Check,
  ChevronDown,
  ListFilter,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { AuthGate } from './components/AuthGate.tsx';
import { AutomationsView } from './components/AutomationsView.tsx';
import { BibleView } from './components/BibleView.tsx';
import { BoardConfigModal } from './components/BoardConfigModal.tsx';
import {
  BreakdownView,
  type BreakdownTabId,
} from './components/BreakdownView.tsx';
import { CommandPalette } from './components/CommandPalette.tsx';
import {
  CustomizeDrawer,
  type StudioTab,
} from './components/CustomizeDrawer.tsx';
import { DecisionsView } from './components/DecisionsView.tsx';
import { FailuresView } from './components/FailuresView.tsx';
import { FocusTimerControl } from './components/FocusTimerControl.tsx';
import { HabitsView } from './components/HabitsView.tsx';
import { IdeasView } from './components/IdeasView.tsx';
import {
  JournalView,
  type JournalDraftRequest,
} from './components/JournalView.tsx';
import { KanbanColumn } from './components/KanbanColumn.tsx';
import { ListView } from './components/ListView.tsx';
import { MobileBottomBar } from './components/MobileBottomBar.tsx';
import { MoodboardsView } from './components/MoodboardsView.tsx';
import { NotesView } from './components/NotesView.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { PipelinesView } from './components/PipelinesView.tsx';
import { PromptsView } from './components/PromptsView.tsx';
import { QuickCaptureModal } from './components/QuickCaptureModal.tsx';
import { RecipesView } from './components/RecipesView.tsx';
import { RoadmapView } from './components/RoadmapView.tsx';
import { ScreenplayView } from './components/ScreenplayView.tsx';
import { ShortcutsModal } from './components/ShortcutsModal.tsx';
import { ShotsView } from './components/ShotsView.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { SkillPanelDrawer } from './components/SkillPanelDrawer.tsx';
import { SkillRoadmapsView } from './components/SkillRoadmapsView.tsx';
import { StudyView } from './components/StudyView.tsx';
import { TagManagerModal } from './components/TagManagerModal.tsx';
import { TaskCard } from './components/TaskCard.tsx';
import { TaskDrawer } from './components/TaskDrawer.tsx';
import { TemplatePickerModal } from './components/TemplatePickerModal.tsx';
import { TodayView } from './components/TodayView.tsx';
import { WeekView } from './components/WeekView.tsx';
import { WeeklyReviewView } from './components/WeeklyReviewView.tsx';
import {
  DEFAULT_JOURNAL_DAILY_PROMPTS,
  DEFAULT_PROMPT_CATEGORIES,
  WORKSPACE_ROOMS,
} from './data/presets.ts';
import { useAppearance } from './hooks/useAppearance.ts';
import { useAuth } from './hooks/useAuth.tsx';
import { useWorkspaceSync } from './hooks/useWorkspaceSync.ts';
import type {
  BoardState,
  CardTemplate,
  Priority,
  SavedView,
  Task,
} from './types/kanban.ts';
import type {
  AppearanceSettings,
  JournalEncryptionMetadata,
  RoomView,
  SidebarGroupId,
  ThemeId,
} from './types/theme.ts';
import type {
  DeckItemData,
  EncryptedJournalEntryData,
  IdeaItemData,
  ItemType,
  JournalEntryData,
  NoteItemData,
  PipelineTemplateItemData,
  ProductionItemData,
  ProjectItemData,
  SceneItemData,
  SerializedFileRecord,
  ShotItemData,
  SkillItemData,
  SubjectItemData,
  TakeItemData,
  TakeReviewNote,
  WorkspaceExportPayload,
  WorkspaceItem,
} from './types/workspace.ts';
import {
  createBlankCharacterItem,
  createBlankLocationItem,
  createBlankLookItem,
  isBibleItem,
} from './utils/bibleHelpers.ts';
import { createBlankPropItem, isPropItem } from './utils/breakdownHelpers.ts';
import {
  buildBoardCardFromIdea,
  createBlankIdeaItem,
  createBlankMoodboardItem,
  createNoteFromIdea,
  createNoteFromTemplate,
  isMoodboardItem,
  isRegularNoteItem,
} from './utils/creativeRoomsHelpers.ts';
import {
  createBlankDecisionItem,
  getDueDecisionReviews,
  isDecisionItem,
} from './utils/decisionHelpers.ts';
import {
  fetchUserWorkspaceOnce,
  runCloudStorageRoundTripCheck,
} from './utils/firestoreSync.ts';
import { createBlankHabitItem } from './utils/habitHelpers.ts';
import { formatHashRoute, parseHashRoute } from './utils/hashRoute.ts';
import {
  batchUploadImageRecords,
  clearDecryptedJournalImagesFromCache,
  deleteImage,
  prepareDecryptedImageRecord,
  prepareEncryptedImageRecord,
  serializeAllUserImages,
  type StoredImageRecord,
} from './utils/imageStore.ts';
import {
  buildEncryptedJournalBackup,
  decryptBackupEntriesWithPassphrase,
  decryptJournalEntry,
  type EncryptedJournalBackupPayload,
  encryptJournalEntry,
  formatJournalPlainTextExport,
  isEncryptedJournalEntry,
  rewrapJournalPassphrase,
  unlockJournalWithPassphrase,
} from './utils/journalCrypto.ts';
import {
  createBlankDailyEntry,
  createBlankDreamEntry,
  extractJournalFileIds,
  findDailyEntryForDate,
  getJournalEntryDisplayTitle,
  isHourInMorningWindow,
  isJournalEntryItem,
  normalizeJournalEntryData,
} from './utils/journalHelpers.ts';
import {
  type JournalMigrationProgress,
  partitionJournalEncryptionCandidates,
  runJournalDecryptionMigration,
  runJournalEncryptionMigration,
} from './utils/journalMigration.ts';
import {
  buildBoardCardFromPipelineStep,
  createBlankPipelineTemplateItem,
  createProductionFromTemplate,
  isPipelineTemplateItem,
  isProductionItem,
  normalizeProductionData,
} from './utils/pipelineHelpers.ts';
import {
  createBlankProjectItem,
  isProjectItem,
} from './utils/projectHelpers.ts';
import {
  createBlankChainItem,
  createBlankPromptItem,
} from './utils/promptHelpers.ts';
import {
  createBlankScreenplayItem,
  isScreenplayItem,
} from './utils/screenplayHelpers.ts';
import { playCompletionChime, playDropClick } from './utils/sensory.ts';
import {
  buildBoardCardFromTakeNote,
  computeRenumberedShots,
  createBlankSceneItem,
  createBlankShotItem,
  isSceneItem,
  isShotItem,
  isTakeItem,
  normalizeSceneData,
  normalizeShotData,
  normalizeTakeData,
} from './utils/shotsHelpers.ts';
import {
  applySkillMarkdownImport,
  type SkillImportPreview,
} from './utils/skillMarkdownImport.ts';
import {
  buildBoardCardFromSkill,
  createBlankRoadmapItem,
  createBlankSkillItem,
  isRoadmapItem,
  isSkillItem,
} from './utils/skillRoadmapHelpers.ts';
import {
  createBlankFailureItem,
  createBlankRecipeItem,
  createRecipeFromTake,
  getTopFailuresLast30Days,
  isFailureItem,
  isRecipeItem,
} from './utils/recipeFailureHelpers.ts';
import {
  computeSidebarDueCount,
  createBlankDeckItem,
  createBlankSubjectItem,
  isDeckItem,
  isSubjectItem,
} from './utils/studyHelpers.ts';
import {
  getActiveTasks,
  getDueStatus,
  getTodayIso,
  isDoneColumn,
  isTaskArchived,
  normalizeTagName,
  parseQuickAddPhrase,
} from './utils/taskHelpers.ts';
import {
  buildTemplateFromTask,
  createTaskFromTemplate,
} from './utils/templateHelpers.ts';
import {
  clearLocalBackupData,
  hasLocalWorkspaceStorage,
  inspectLocalDataForMigration,
  isMigrationPromptDismissed,
  setMigrationPromptDismissed,
  uploadLocalDataToFirebase,
  type CloudMigrationResult,
  type LocalDataInspection,
} from './utils/migration.ts';
import {
  applyWorkspaceImport,
  buildWorkspaceExport,
  collectNonJournalReferencedFileIds,
  isItemArchived,
  searchAllItems,
} from './utils/workspaceData.ts';

interface ActivePointerDrag {
  task: Task;
  pointerType: string;
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  offsetX: number;
  offsetY: number;
  width: number;
  active: boolean;
  longPressTimer: number | null;
}

const VIEW_LABELS: Record<RoomView, string> = {
  board: 'Board',
  list: 'Board',
  timeline: 'Timeline',
  roadmaps: 'Roadmaps',
  study: 'Study',
  week: 'Week',
  automations: 'Automations',
  today: 'Today',
  ideas: 'Ideas',
  notes: 'Notes',
  moodboards: 'Canvas',
  prompts: 'Prompts',
  decisions: 'Decisions',
  pipelines: 'Pipelines',
  shots: 'Shots',
  breakdown: 'Breakdown',
  bible: 'Bible',
  recipes: 'Recipes',
  failures: 'Failures',
  journal: 'Journal',
  screenplay: 'Screenplay',
  habits: 'Habits',
  overview: 'Overview',
};

function matchesShortcut(e: KeyboardEvent, combo: string): boolean {
  if (!combo) return false;
  const parts = combo.toLowerCase().split('+');
  const key = parts[parts.length - 1];
  const needsMod = parts.includes('mod');
  const needsAlt = parts.includes('alt');
  const needsShift = parts.includes('shift');

  const hasMod = e.metaKey || e.ctrlKey;
  if (needsMod !== hasMod) return false;
  if (needsAlt !== e.altKey) return false;
  if (/^[a-z]$/.test(key) && needsShift !== e.shiftKey) return false;
  if (needsShift && !e.shiftKey) return false;
  return e.key.toLowerCase() === key;
}

export default function App() {
  const {
    user,
    authReady,
    signingIn,
    authError,
    signInWithGoogle,
    signOutUser,
    registerBeforeSignOut,
  } = useAuth();

  if (!authReady) {
    return <div className="min-h-dvh w-full bg-[var(--bg-page)]" />;
  }

  if (!user) {
    return (
      <AuthGate
        signingIn={signingIn}
        errorMessage={authError}
        onContinueWithGoogle={signInWithGoogle}
      />
    );
  }

  return (
    <AuthenticatedAtelierApp
      key={user.uid}
      user={user}
      signOutUser={signOutUser}
      registerBeforeSignOut={registerBeforeSignOut}
    />
  );
}

interface AuthenticatedAtelierAppProps {
  user: User;
  signOutUser: () => Promise<void>;
  registerBeforeSignOut: (fn: (() => Promise<void>) | null) => void;
}

function AuthenticatedAtelierApp({
  user,
  signOutUser,
  registerBeforeSignOut,
}: AuthenticatedAtelierAppProps) {
  const prefersReduced = useReducedMotion();
  const notifyToastRef = useRef<(title: string, summary: string) => void>(
    () => {}
  );

  const {
    board,
    extraItems,
    items,
    events,
    trackingSince,
    studyDailyLedger,
    remoteAppearance,
    remoteFocusTimer,
    remoteCloudMigrationDone,
    customSettings,
    updateCustomSetting,
    isRemoteSettingsHydrated,
    syncStatus,
    topBarSyncStatus,
    syncBanner,
    outboxCount,
    unsyncedItemIds,
    couldNotSaveItems,
    workspaceCounts,
    pendingWritesCount,
    lastSuccessfulSaveAt,
    retrySyncNow,
    discardOutboxItem,
    runManualCloudCheck,
    recordFocusSession,
    recordManualStudySession,
    recordFlashcardReview,
    recordJournalOverviewEvent,
    actorName,
    savedViews,
    updateSavedViews,
    persistFocusTimerSession,
    flushAllPendingWrites,
    isHydrated,
    saveStatus,
    presence,
    clientId,
    toasts,
    dismissToast,
    notifyToast,
    dispatch,
    replaceWorkspaceState,
    upsertWorkspaceItem,
    upsertWorkspaceItems,
    archiveWorkspaceItem,
    restoreWorkspaceItem,
    deleteForeverWorkspaceItem,
    duplicateWorkspaceItem,
    recordPromptUse,
    recordRecipeUse,
    loadItemVersions,
    savePromptVersion,
    saveScreenplayAutoVersion,
    importPrompts,
    renamePromptCategory,
    toggleHabitCompletion,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useWorkspaceSync({
    uid: user.uid,
    userEmail: user.email ?? null,
  });

  const [copiedBannerJson, setCopiedBannerJson] = useState(false);

  const workspaceItemCountsByType = useMemo(() => {
    const counts: Partial<Record<ItemType, number>> = {};
    for (const item of items) {
      counts[item.type] = (counts[item.type] ?? 0) + 1;
    }
    return counts;
  }, [items]);

  useEffect(() => {
    notifyToastRef.current = (title, summary) => notifyToast(title, summary);
  }, [notifyToast]);

  const {
    settings,
    resolvedTheme,
    isAppearanceSyncing,
    flushPendingAppearance,
    updateSettings,
    replaceAppearance,
    resetAppearance,
    resetSection,
    applyMode,
    createMode,
    renameMode,
    updateModeSettings,
    deleteMode,
  } = useAppearance({
    uid: user.uid,
    remoteAppearance,
    remoteHydrated: isRemoteSettingsHydrated,
  });

  const combinedSyncStatus =
    syncStatus === 'offline'
      ? 'offline'
      : syncStatus === 'syncing' || isAppearanceSyncing
      ? 'syncing'
      : 'synced';
  const combinedSaveStatus =
    combinedSyncStatus === 'syncing' ? 'saving' : saveStatus;
  const effectiveTopBarSyncStatus =
    topBarSyncStatus.status === 'saved' && isAppearanceSyncing
      ? { status: 'saving' as const, label: 'Saving' }
      : topBarSyncStatus;

  const [journalLocked, setJournalLocked] = useState<boolean>(true);
  const [journalDek, setJournalDek] = useState<CryptoKey | null>(null);
  const journalDekRef = useRef<CryptoKey | null>(null);
  const [decryptedJournalMap, setDecryptedJournalMap] = useState<
    Map<string, { sig: string; entry: WorkspaceItem<JournalEntryData> }>
  >(() => new Map());
  const decryptedJournalMapRef = useRef(decryptedJournalMap);
  useEffect(() => {
    decryptedJournalMapRef.current = decryptedJournalMap;
  }, [decryptedJournalMap]);

  const [journalMigrationProgress, setJournalMigrationProgress] =
    useState<JournalMigrationProgress | null>(null);
  const journalMigrationCancelRef = useRef<boolean>(false);
  const journalMigrationRunningRef = useRef<boolean>(false);

  const journalFlushRef = useRef<(() => void) | null>(null);
  const hasJournalPin = Boolean(settings.journalPinHash);
  const hasJournalEncryption = Boolean(settings.journalEncryption?.enabled);
  const hasJournalLock = hasJournalEncryption || hasJournalPin;
  const isJournalPrivateLocked = hasJournalEncryption
    ? journalDek === null
    : hasJournalPin && journalLocked;

  const registerJournalFlushPending = useCallback((fn: () => void) => {
    journalFlushRef.current = fn;
    return () => {
      if (journalFlushRef.current === fn) {
        journalFlushRef.current = null;
      }
    };
  }, []);

  const lockJournalNow = useCallback(() => {
    journalMigrationCancelRef.current = true;
    journalFlushRef.current?.();
    journalDekRef.current = null;
    setJournalDek(null);
    setJournalLocked(true);
    setDecryptedJournalMap(new Map());
    clearDecryptedJournalImagesFromCache(user.uid);
    setSelectedJournalId(null);
  }, [user.uid]);

  useEffect(() => {
    return () => {
      journalMigrationCancelRef.current = true;
      journalDekRef.current = null;
      setJournalDek(null);
      setDecryptedJournalMap(new Map());
      clearDecryptedJournalImagesFromCache(user.uid);
    };
  }, [user.uid]);

  useEffect(() => {
    registerBeforeSignOut(async () => {
      lockJournalNow();
      await Promise.all([flushAllPendingWrites(), flushPendingAppearance()]);
    });
    return () => registerBeforeSignOut(null);
  }, [
    flushAllPendingWrites,
    flushPendingAppearance,
    lockJournalNow,
    registerBeforeSignOut,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const flushAllOnLeave = () => {
      journalFlushRef.current?.();
      void flushAllPendingWrites();
      void flushPendingAppearance();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushAllOnLeave();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', flushAllOnLeave);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', flushAllOnLeave);
    };
  }, [flushAllPendingWrites, flushPendingAppearance]);

  const [localInspection, setLocalInspection] =
    useState<LocalDataInspection | null>(null);
  const [localBackupExists, setLocalBackupExists] = useState(false);
  const [migrationDismissed, setMigrationDismissed] = useState(() =>
    isMigrationPromptDismissed(user.uid)
  );
  const [migrationRunning, setMigrationRunning] = useState(false);
  const [migrationStage, setMigrationStage] = useState('');
  const [migrationResult, setMigrationResult] =
    useState<CloudMigrationResult | null>(null);
  const [migrationError, setMigrationError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([
      inspectLocalDataForMigration(),
      hasLocalWorkspaceStorage(),
    ])
      .then(([inspection, hasStorage]) => {
        if (!active) return;
        setLocalInspection(inspection);
        setLocalBackupExists(hasStorage || inspection.hasData);
      })
      .catch(() => {
        // Ignore local inspection errors
      });
    return () => {
      active = false;
    };
  }, [user.uid]);

  const handleStartCloudMigration = async () => {
    if (migrationRunning) return;
    setMigrationRunning(true);
    setMigrationError(null);
    setMigrationStage('Starting upload...');
    try {
      const result = await uploadLocalDataToFirebase(user.uid, (stage) => {
        setMigrationStage(stage);
      });
      setMigrationResult(result);
      if (result.verified) {
        notifyToast(
          'Upload complete',
          `Uploaded ${result.actual.cards} cards, ${result.actual.notes} notes, and ${result.actual.images} images.`
        );
      } else {
        setMigrationError(
          'Some records could not be verified after upload. Your local browser data is unchanged.'
        );
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Upload could not complete.';
      setMigrationError(message);
    } finally {
      setMigrationRunning(false);
    }
  };

  const [view, setView] = useState<RoomView>(() =>
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).view
      : 'board'
  );
  const [overviewSubroute, setOverviewSubroute] = useState<'review' | null>(() =>
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).overviewSubroute
      : null
  );
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);
  const [selectedPromptId, setSelectedPromptId] = useState<string | null>(() =>
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).promptId
      : null
  );
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(() =>
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).noteId
      : null
  );
  const [selectedMoodboardId, setSelectedMoodboardId] = useState<string | null>(
    () =>
      typeof window !== 'undefined'
        ? parseHashRoute(window.location.hash).moodboardId
        : null
  );
  const [isCanvasPopout, setIsCanvasPopout] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? Boolean(parseHashRoute(window.location.hash).isCanvasPopout)
      : false
  );
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(() =>
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).projectId
      : null
  );
  const [selectedRoadmapId, setSelectedRoadmapId] = useState<string | null>(() =>
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).roadmapId
      : null
  );
  const [selectedDecisionId, setSelectedDecisionId] = useState<string | null>(
    () =>
      typeof window !== 'undefined'
        ? parseHashRoute(window.location.hash).decisionId
        : null
  );
  const [selectedProductionId, setSelectedProductionId] = useState<
    string | null
  >(() => {
    if (typeof window === 'undefined') return null;
    const parsed = parseHashRoute(window.location.hash);
    return parsed.view === 'pipelines' ? parsed.productionId : null;
  });
  const [selectedShotProductionId, setSelectedShotProductionId] = useState<
    string | null
  >(() => {
    if (typeof window === 'undefined') return null;
    const parsed = parseHashRoute(window.location.hash);
    return parsed.view === 'shots' ? parsed.productionId : null;
  });
  const [selectedShotId, setSelectedShotId] = useState<string | null>(() =>
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).shotId
      : null
  );
  const [selectedBreakdownProductionId, setSelectedBreakdownProductionId] =
    useState<string | null>(() => {
      if (typeof window === 'undefined') return null;
      const parsed = parseHashRoute(window.location.hash);
      return parsed.view === 'breakdown' ? parsed.productionId : null;
    });
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTabId>(() => {
    if (typeof window === 'undefined') return 'shots';
    const parsed = parseHashRoute(window.location.hash);
    return parsed.view === 'breakdown' ? parsed.breakdownTab : 'shots';
  });
  const [selectedPropId, setSelectedPropId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const parsed = parseHashRoute(window.location.hash);
    return parsed.view === 'breakdown' ? parsed.breakdownPropId : null;
  });
  const [breakdownFocusRowId, setBreakdownFocusRowId] = useState<string | null>(
    () => {
      if (typeof window === 'undefined') return null;
      const parsed = parseHashRoute(window.location.hash);
      return parsed.view === 'breakdown' ? parsed.breakdownRowId : null;
    }
  );
  const [selectedBibleKind, setSelectedBibleKind] = useState<
    'character' | 'location' | 'look' | null
  >(() =>
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).bibleKind
      : null
  );
  const [selectedBibleId, setSelectedBibleId] = useState<string | null>(() =>
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).bibleItemId
      : null
  );
  const [selectedRecipeId, setSelectedRecipeId] = useState<string | null>(() =>
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).recipeId
      : null
  );
  const [selectedFailureId, setSelectedFailureId] = useState<string | null>(
    () =>
      typeof window !== 'undefined'
        ? parseHashRoute(window.location.hash).failureId
        : null
  );
  const [selectedJournalId, setSelectedJournalId] = useState<string | null>(
    () =>
      typeof window !== 'undefined'
        ? parseHashRoute(window.location.hash).journalId
        : null
  );
  const [selectedScreenplayId, setSelectedScreenplayId] = useState<
    string | null
  >(() =>
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).screenplayId
      : null
  );
  const [journalDraftRequest, setJournalDraftRequest] =
    useState<JournalDraftRequest | null>(null);
  const [roadmapsSubroute, setRoadmapsSubroute] = useState<'library' | null>(
    () =>
      typeof window !== 'undefined'
        ? parseHashRoute(window.location.hash).roadmapsSubroute
        : null
  );
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(
    () =>
      typeof window !== 'undefined'
        ? parseHashRoute(window.location.hash).subjectId
        : null
  );
  const [studySubroute, setStudySubroute] = useState<'review' | null>(() =>
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).studySubroute
      : null
  );
  const [studyReviewFilter, setStudyReviewFilter] = useState<{
    deckId?: string | null;
    subjectId?: string | null;
  } | null>(() => {
    if (typeof window === 'undefined') return null;
    const parsed = parseHashRoute(window.location.hash);
    if (parsed.studyReviewDeckId || parsed.studyReviewSubjectId) {
      return {
        deckId: parsed.studyReviewDeckId,
        subjectId: parsed.studyReviewSubjectId,
      };
    }
    return null;
  });
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
  const [distractionFreeNotes, setDistractionFreeNotes] = useState(false);
  const [ideaFocusSignal, setIdeaFocusSignal] = useState(0);
  const [newNoteSignal, setNewNoteSignal] = useState(0);
  const [newMoodboardSignal, setNewMoodboardSignal] = useState(0);
  const [newPromptSignal, setNewPromptSignal] = useState(0);
  const [newDecisionSignal, setNewDecisionSignal] = useState(0);
  const [newHabitSignal, setNewHabitSignal] = useState(0);
  const [newSubjectSignal, setNewSubjectSignal] = useState(0);
  const [newProductionSignal, setNewProductionSignal] = useState(0);
  const [newShotSignal, setNewShotSignal] = useState(0);
  const [newScreenplaySignal, setNewScreenplaySignal] = useState(0);
  const [newBibleSignal, setNewBibleSignal] = useState<{
    seq: number;
    kind: 'character' | 'location' | 'look';
  } | null>(null);
  const [focusOpenSignal, setFocusOpenSignal] = useState(0);
  const [subjectTimerRequest, setSubjectTimerRequest] = useState<{
    id: number;
    subjectId: string;
    subjectTitle: string;
  } | null>(null);
  const pendingCardIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).cardId
      : null
  );
  const pendingPromptIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).promptId
      : null
  );
  const pendingNoteIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).noteId
      : null
  );
  const pendingMoodboardIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).moodboardId
      : null
  );
  const pendingProjectIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).projectId
      : null
  );
  const pendingRoadmapIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).roadmapId
      : null
  );
  const pendingDecisionIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).decisionId
      : null
  );
  const pendingProductionIdRef = useRef<string | null>(
    typeof window !== 'undefined' &&
      parseHashRoute(window.location.hash).view === 'pipelines'
      ? parseHashRoute(window.location.hash).productionId
      : null
  );
  const pendingShotProductionIdRef = useRef<string | null>(
    typeof window !== 'undefined' &&
      parseHashRoute(window.location.hash).view === 'shots'
      ? parseHashRoute(window.location.hash).productionId
      : null
  );
  const pendingShotIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).shotId
      : null
  );
  const pendingBreakdownProductionIdRef = useRef<string | null>(
    typeof window !== 'undefined' &&
      parseHashRoute(window.location.hash).view === 'breakdown'
      ? parseHashRoute(window.location.hash).productionId
      : null
  );
  const pendingPropIdRef = useRef<string | null>(
    typeof window !== 'undefined' &&
      parseHashRoute(window.location.hash).view === 'breakdown'
      ? parseHashRoute(window.location.hash).breakdownPropId
      : null
  );
  const pendingBibleIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).bibleItemId
      : null
  );
  const pendingRecipeIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).recipeId
      : null
  );
  const pendingFailureIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).failureId
      : null
  );
  const pendingSubjectIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).subjectId
      : null
  );
  const pendingJournalIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).journalId
      : null
  );
  const pendingScreenplayIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? parseHashRoute(window.location.hash).screenplayId
      : null
  );
  const morningShortcutCheckedRef = useRef(false);
  const initialHashEmptyRef = useRef(
    typeof window !== 'undefined'
      ? window.location.hash.replace(/^#\/?/, '').trim() === ''
      : false
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [activeProjectFilter, setActiveProjectFilter] = useState<string | null>(
    null
  );
  const [todayOnly, setTodayOnly] = useState(false);
  const [priorityFilter, setPriorityFilter] = useState<Priority | 'all'>('all');

  // Mobile (<700px) single-column switcher
  const [activeMobileColumnId, setActiveMobileColumnId] = useState<string>(
    () => board.columns[0]?.id ?? 'col-todo'
  );
  const [mobileColumnMenuOpen, setMobileColumnMenuOpen] = useState(false);
  const mobileColumnMenuRef = useRef<HTMLDivElement | null>(null);

  // Top bar popovers
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const plusMenuRef = useRef<HTMLDivElement | null>(null);
  const filterMenuRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  // Saved Views
  const [activeSavedViewId, setActiveSavedViewId] = useState<string | null>(null);
  const [savingView, setSavingView] = useState(false);
  const [newViewName, setNewViewName] = useState('');

  // Quick Add bar & Quick Capture modal
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddInput, setQuickAddInput] = useState('');
  const [showQuickCapture, setShowQuickCapture] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const mobileSearchInputRef = useRef<HTMLInputElement | null>(null);
  const quickAddInputRef = useRef<HTMLInputElement | null>(null);

  // Drag & drop state (pointer + keyboard)
  const pointerDragRef = useRef<ActivePointerDrag | null>(null);
  const suppressClickRef = useRef(false);
  const [overlayDrag, setOverlayDrag] = useState<{
    task: Task;
    x: number;
    y: number;
    width: number;
  } | null>(null);
  const [dropColumnId, setDropColumnId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [keyboardGrabbedTaskId, setKeyboardGrabbedTaskId] = useState<string | null>(
    null
  );
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  // Drawers & Modals
  const [drawerState, setDrawerState] = useState<
    | { open: false }
    | { open: true; mode: 'edit'; taskId: string }
    | { open: true; mode: 'create'; columnId: string }
  >({ open: false });
  const [showCustomize, setShowCustomize] = useState(false);
  const [customizeInitialTab, setCustomizeInitialTab] =
    useState<StudioTab>('themes');
  const appearanceSnapshotRef = useRef<AppearanceSettings | null>(null);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showBoardConfig, setShowBoardConfig] = useState(false);
  const [showTagManager, setShowTagManager] = useState(false);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);

  // Inline Add Column at end of Board
  const [addingColumn, setAddingColumn] = useState(false);
  const [newColumnTitle, setNewColumnTitle] = useState('');
  const [bgImgError, setBgImgError] = useState(false);

  const reducedBySetting =
    settings.reducedMotionMode === 'reduce' ||
    (settings.reducedMotionMode === 'system' && Boolean(prefersReduced));
  const motionOff =
    !settings.animationsEnabled ||
    settings.animationIntensity === 'off' ||
    reducedBySetting;

  // Listen to browser hashchange (Back/Forward and manual URL changes)
  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHashRoute(window.location.hash);
      setView(parsed.view);
      setIsCanvasPopout(
        parsed.view === 'moodboards' ? Boolean(parsed.isCanvasPopout) : false
      );
      setOverviewSubroute(
        parsed.view === 'overview' ? parsed.overviewSubroute : null
      );
      if (parsed.view === 'prompts') {
        if (parsed.promptId) {
          const targetPrompt = extraItems.find(
            (i) => i.id === parsed.promptId && !isItemArchived(i)
          );
          if (targetPrompt) {
            setSelectedPromptId(targetPrompt.id);
          } else {
            pendingPromptIdRef.current = parsed.promptId;
          }
        } else {
          setSelectedPromptId(null);
        }
      }
      if (parsed.view === 'notes') {
        if (parsed.noteId) {
          const targetNote = extraItems.find(
            (i) =>
              isRegularNoteItem(i) &&
              i.id === parsed.noteId &&
              !isItemArchived(i)
          );
          if (targetNote) {
            setSelectedNoteId(targetNote.id);
          } else {
            pendingNoteIdRef.current = parsed.noteId;
          }
        } else {
          setSelectedNoteId(null);
        }
      }
      if (parsed.view === 'moodboards') {
        if (parsed.moodboardId) {
          const targetMb = extraItems.find(
            (i) =>
              isMoodboardItem(i) &&
              i.id === parsed.moodboardId &&
              !isItemArchived(i)
          );
          if (targetMb) {
            setSelectedMoodboardId(targetMb.id);
          } else {
            pendingMoodboardIdRef.current = parsed.moodboardId;
          }
        } else {
          setSelectedMoodboardId(null);
        }
        if (parsed.redirectedFromMoodboard) {
          const canonical = formatHashRoute(
            'moodboards',
            parsed.moodboardId,
            parsed.cardId,
            { popout: parsed.isCanvasPopout }
          );
          if (window.location.hash !== canonical) {
            window.location.replace(canonical);
          }
        }
      }
      if (parsed.view === 'timeline') {
        if (parsed.projectId) {
          const targetProject = extraItems.find(
            (i) =>
              isProjectItem(i) &&
              i.id === parsed.projectId &&
              !isItemArchived(i)
          );
          if (targetProject) {
            setSelectedProjectId(targetProject.id);
          } else {
            pendingProjectIdRef.current = parsed.projectId;
          }
        } else {
          setSelectedProjectId(null);
        }
        if (parsed.redirectedFromRoadmap) {
          const canonical = formatHashRoute(
            'timeline',
            parsed.projectId,
            parsed.cardId
          );
          if (window.location.hash !== canonical) {
            window.location.replace(canonical);
          }
        }
      }
      if (parsed.view === 'roadmaps') {
        setRoadmapsSubroute(parsed.roadmapsSubroute);
        if (parsed.roadmapId) {
          const targetRoadmap = extraItems.find(
            (i) =>
              isRoadmapItem(i) &&
              i.id === parsed.roadmapId &&
              !isItemArchived(i)
          );
          if (targetRoadmap) {
            setSelectedRoadmapId(targetRoadmap.id);
          } else {
            pendingRoadmapIdRef.current = parsed.roadmapId;
          }
        } else {
          setSelectedRoadmapId(null);
        }
      }
      if (parsed.view === 'decisions') {
        if (parsed.decisionId) {
          const targetDecision = extraItems.find(
            (i) =>
              isDecisionItem(i) &&
              i.id === parsed.decisionId &&
              !isItemArchived(i)
          );
          if (targetDecision) {
            setSelectedDecisionId(targetDecision.id);
          } else {
            pendingDecisionIdRef.current = parsed.decisionId;
          }
        } else {
          setSelectedDecisionId(null);
        }
      }
      if (parsed.view === 'pipelines') {
        if (parsed.productionId) {
          const targetProd = extraItems.find(
            (i) =>
              isProductionItem(i) &&
              i.id === parsed.productionId &&
              !isItemArchived(i)
          );
          if (targetProd) {
            setSelectedProductionId(targetProd.id);
          } else {
            pendingProductionIdRef.current = parsed.productionId;
          }
        } else {
          setSelectedProductionId(null);
        }
      }
      if (parsed.view === 'shots') {
        if (parsed.shotId) {
          const targetShot = extraItems.find(
            (i): i is WorkspaceItem<ShotItemData> =>
              isShotItem(i) &&
              i.id === parsed.shotId &&
              !isItemArchived(i)
          );
          if (targetShot) {
            setSelectedShotId(targetShot.id);
            const sd = normalizeShotData(targetShot.data);
            if (sd.productionId) {
              setSelectedShotProductionId(sd.productionId);
            }
          } else {
            pendingShotIdRef.current = parsed.shotId;
          }
        } else {
          setSelectedShotId(null);
          if (parsed.productionId) {
            const targetProd = extraItems.find(
              (i) =>
                isProductionItem(i) &&
                i.id === parsed.productionId &&
                !isItemArchived(i)
            );
            if (targetProd) {
              setSelectedShotProductionId(targetProd.id);
            } else {
              pendingShotProductionIdRef.current = parsed.productionId;
            }
          } else {
            setSelectedShotProductionId(null);
          }
        }
      }
      if (parsed.view === 'breakdown') {
        setBreakdownTab(parsed.breakdownTab);
        setBreakdownFocusRowId(parsed.breakdownRowId);
        if (parsed.productionId) {
          const targetProd = extraItems.find(
            (i) =>
              isProductionItem(i) &&
              i.id === parsed.productionId &&
              !isItemArchived(i)
          );
          if (targetProd) {
            setSelectedBreakdownProductionId(targetProd.id);
          } else {
            pendingBreakdownProductionIdRef.current = parsed.productionId;
          }
        } else {
          setSelectedBreakdownProductionId(null);
        }
        if (parsed.breakdownPropId) {
          const targetProp = extraItems.find(
            (i) =>
              isPropItem(i) &&
              i.id === parsed.breakdownPropId &&
              !isItemArchived(i)
          );
          if (targetProp) {
            setSelectedPropId(targetProp.id);
          } else {
            pendingPropIdRef.current = parsed.breakdownPropId;
          }
        } else {
          setSelectedPropId(null);
        }
      }
      if (parsed.view === 'bible') {
        if (parsed.bibleItemId) {
          const targetBible = extraItems.find(
            (i) =>
              isBibleItem(i) &&
              i.id === parsed.bibleItemId &&
              (!parsed.bibleKind || i.type === parsed.bibleKind) &&
              !isItemArchived(i)
          );
          if (targetBible) {
            setSelectedBibleKind(
              targetBible.type as 'character' | 'location' | 'look'
            );
            setSelectedBibleId(targetBible.id);
          } else {
            pendingBibleIdRef.current = parsed.bibleItemId;
          }
        } else {
          setSelectedBibleKind(null);
          setSelectedBibleId(null);
        }
      }
      if (parsed.view === 'recipes') {
        if (parsed.recipeId) {
          const targetRecipe = extraItems.find(
            (i) => isRecipeItem(i) && i.id === parsed.recipeId && !isItemArchived(i)
          );
          if (targetRecipe) {
            setSelectedRecipeId(targetRecipe.id);
          } else {
            pendingRecipeIdRef.current = parsed.recipeId;
          }
        } else {
          setSelectedRecipeId(null);
        }
      }
      if (parsed.view === 'failures') {
        if (parsed.failureId) {
          const targetFailure = extraItems.find(
            (i) => isFailureItem(i) && i.id === parsed.failureId && !isItemArchived(i)
          );
          if (targetFailure) {
            setSelectedFailureId(targetFailure.id);
          } else {
            pendingFailureIdRef.current = parsed.failureId;
          }
        } else {
          setSelectedFailureId(null);
        }
      }
      if (parsed.view === 'study') {
        setStudySubroute(parsed.studySubroute);
        if (parsed.studySubroute === 'review') {
          setSelectedSubjectId(null);
          if (parsed.studyReviewDeckId || parsed.studyReviewSubjectId) {
            setStudyReviewFilter({
              deckId: parsed.studyReviewDeckId,
              subjectId: parsed.studyReviewSubjectId,
            });
          } else {
            setStudyReviewFilter(null);
          }
        } else if (parsed.subjectId) {
          const targetSubject = extraItems.find(
            (i) =>
              isSubjectItem(i) &&
              i.id === parsed.subjectId &&
              !isItemArchived(i)
          );
          if (targetSubject) {
            setSelectedSubjectId(targetSubject.id);
          } else {
            pendingSubjectIdRef.current = parsed.subjectId;
          }
        } else {
          setSelectedSubjectId(null);
        }
      }
      if (parsed.view === 'journal') {
        if (parsed.journalId) {
          const targetJournal = extraItems.find(
            (i) =>
              isJournalEntryItem(i) &&
              i.id === parsed.journalId &&
              !isItemArchived(i)
          );
          if (targetJournal) {
            setSelectedJournalId(targetJournal.id);
          } else {
            pendingJournalIdRef.current = parsed.journalId;
          }
        } else {
          setSelectedJournalId(null);
        }
      }
      if (parsed.view === 'screenplay') {
        if (parsed.screenplayId) {
          const targetScript = extraItems.find(
            (i) =>
              isScreenplayItem(i) &&
              i.id === parsed.screenplayId &&
              !isItemArchived(i)
          );
          if (targetScript) {
            setSelectedScreenplayId(targetScript.id);
          } else {
            pendingScreenplayIdRef.current = parsed.screenplayId;
          }
        } else {
          setSelectedScreenplayId(null);
        }
      }
      if (parsed.cardId) {
        const target = board.tasks.find(
          (t) => t.id === parsed.cardId && !isTaskArchived(t)
        );
        if (target) {
          setDrawerState({ open: true, mode: 'edit', taskId: target.id });
        } else {
          pendingCardIdRef.current = parsed.cardId;
        }
      } else {
        setDrawerState((prev) =>
          prev.open && prev.mode === 'edit' ? { open: false } : prev
        );
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [board.tasks, extraItems]);

  // Immediately normalize legacy #/moodboard(s) URLs on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const parsed = parseHashRoute(window.location.hash);
    if (parsed.redirectedFromMoodboard && parsed.view === 'moodboards') {
      const canonical = formatHashRoute(
        'moodboards',
        parsed.moodboardId,
        parsed.cardId,
        { popout: parsed.isCanvasPopout }
      );
      if (window.location.hash !== canonical) {
        window.location.replace(canonical);
      }
    }
  }, []);

  // Resolve deep-linked items after hydration and sync hash state cleanly
  useEffect(() => {
    if (!isHydrated) return;
    if (pendingCardIdRef.current) {
      const cardId = pendingCardIdRef.current;
      pendingCardIdRef.current = null;
      const target = board.tasks.find(
        (t) => t.id === cardId && !isTaskArchived(t)
      );
      if (target) {
        setDrawerState({ open: true, mode: 'edit', taskId: target.id });
        return;
      }
    }
    if (pendingPromptIdRef.current) {
      const promptId = pendingPromptIdRef.current;
      pendingPromptIdRef.current = null;
      const targetPrompt = extraItems.find(
        (i) => i.id === promptId && !isItemArchived(i)
      );
      if (targetPrompt) {
        setSelectedPromptId(targetPrompt.id);
        return;
      }
    }
    if (pendingNoteIdRef.current) {
      const noteId = pendingNoteIdRef.current;
      pendingNoteIdRef.current = null;
      const targetNote = extraItems.find(
        (i) => isRegularNoteItem(i) && i.id === noteId && !isItemArchived(i)
      );
      if (targetNote) {
        setSelectedNoteId(targetNote.id);
        return;
      }
    }
    if (pendingMoodboardIdRef.current) {
      const mbId = pendingMoodboardIdRef.current;
      pendingMoodboardIdRef.current = null;
      const targetMb = extraItems.find(
        (i) => isMoodboardItem(i) && i.id === mbId && !isItemArchived(i)
      );
      if (targetMb) {
        setSelectedMoodboardId(targetMb.id);
        return;
      }
    }
    if (pendingProjectIdRef.current) {
      const projectId = pendingProjectIdRef.current;
      pendingProjectIdRef.current = null;
      const targetProject = extraItems.find(
        (i) => isProjectItem(i) && i.id === projectId && !isItemArchived(i)
      );
      if (targetProject) {
        setSelectedProjectId(targetProject.id);
        return;
      }
    }
    if (pendingRoadmapIdRef.current) {
      const roadmapId = pendingRoadmapIdRef.current;
      pendingRoadmapIdRef.current = null;
      const targetRoadmap = extraItems.find(
        (i) => isRoadmapItem(i) && i.id === roadmapId && !isItemArchived(i)
      );
      if (targetRoadmap) {
        setSelectedRoadmapId(targetRoadmap.id);
        return;
      }
    }
    if (pendingDecisionIdRef.current) {
      const decisionId = pendingDecisionIdRef.current;
      pendingDecisionIdRef.current = null;
      const targetDecision = extraItems.find(
        (i) => isDecisionItem(i) && i.id === decisionId && !isItemArchived(i)
      );
      if (targetDecision) {
        setSelectedDecisionId(targetDecision.id);
        return;
      }
    }
    if (pendingProductionIdRef.current) {
      const prodId = pendingProductionIdRef.current;
      pendingProductionIdRef.current = null;
      const targetProd = extraItems.find(
        (i) => isProductionItem(i) && i.id === prodId && !isItemArchived(i)
      );
      if (targetProd) {
        setSelectedProductionId(targetProd.id);
        return;
      }
    }
    if (pendingShotProductionIdRef.current) {
      const prodId = pendingShotProductionIdRef.current;
      pendingShotProductionIdRef.current = null;
      const targetProd = extraItems.find(
        (i) => isProductionItem(i) && i.id === prodId && !isItemArchived(i)
      );
      if (targetProd) {
        setSelectedShotProductionId(targetProd.id);
        return;
      }
    }
    if (pendingShotIdRef.current) {
      const shotId = pendingShotIdRef.current;
      pendingShotIdRef.current = null;
      const targetShot = extraItems.find(
        (i): i is WorkspaceItem<ShotItemData> =>
          isShotItem(i) && i.id === shotId && !isItemArchived(i)
      );
      if (targetShot) {
        setSelectedShotId(targetShot.id);
        const sd = normalizeShotData(targetShot.data);
        if (sd.productionId) {
          setSelectedShotProductionId(sd.productionId);
        }
        return;
      }
    }
    if (pendingBreakdownProductionIdRef.current) {
      const prodId = pendingBreakdownProductionIdRef.current;
      pendingBreakdownProductionIdRef.current = null;
      const targetProd = extraItems.find(
        (i) => isProductionItem(i) && i.id === prodId && !isItemArchived(i)
      );
      if (targetProd) {
        setSelectedBreakdownProductionId(targetProd.id);
        return;
      }
    }
    if (pendingPropIdRef.current) {
      const propId = pendingPropIdRef.current;
      pendingPropIdRef.current = null;
      const targetProp = extraItems.find(
        (i) => isPropItem(i) && i.id === propId && !isItemArchived(i)
      );
      if (targetProp) {
        setSelectedPropId(targetProp.id);
        return;
      }
    }
    if (pendingSubjectIdRef.current) {
      const subjId = pendingSubjectIdRef.current;
      pendingSubjectIdRef.current = null;
      const targetSubj = extraItems.find(
        (i) => isSubjectItem(i) && i.id === subjId && !isItemArchived(i)
      );
      if (targetSubj) {
        setSelectedSubjectId(targetSubj.id);
        return;
      }
    }
    if (pendingBibleIdRef.current) {
      const bibleId = pendingBibleIdRef.current;
      pendingBibleIdRef.current = null;
      const targetBible = extraItems.find(
        (i) => isBibleItem(i) && i.id === bibleId && !isItemArchived(i)
      );
      if (targetBible) {
        setSelectedBibleKind(
          targetBible.type as 'character' | 'location' | 'look'
        );
        setSelectedBibleId(targetBible.id);
        return;
      }
    }
    if (pendingRecipeIdRef.current) {
      const recipeId = pendingRecipeIdRef.current;
      pendingRecipeIdRef.current = null;
      const targetRecipe = extraItems.find(
        (i) => isRecipeItem(i) && i.id === recipeId && !isItemArchived(i)
      );
      if (targetRecipe) {
        setSelectedRecipeId(targetRecipe.id);
        return;
      }
    }
    if (pendingFailureIdRef.current) {
      const failureId = pendingFailureIdRef.current;
      pendingFailureIdRef.current = null;
      const targetFailure = extraItems.find(
        (i) => isFailureItem(i) && i.id === failureId && !isItemArchived(i)
      );
      if (targetFailure) {
        setSelectedFailureId(targetFailure.id);
        return;
      }
    }
    if (pendingJournalIdRef.current) {
      const journalId = pendingJournalIdRef.current;
      pendingJournalIdRef.current = null;
      const targetJournal = extraItems.find(
        (i) =>
          isJournalEntryItem(i) && i.id === journalId && !isItemArchived(i)
      );
      if (targetJournal) {
        setSelectedJournalId(targetJournal.id);
        return;
      }
    }
    if (pendingScreenplayIdRef.current) {
      const screenplayId = pendingScreenplayIdRef.current;
      pendingScreenplayIdRef.current = null;
      const targetScript = extraItems.find(
        (i) =>
          isScreenplayItem(i) && i.id === screenplayId && !isItemArchived(i)
      );
      if (targetScript) {
        setSelectedScreenplayId(targetScript.id);
        return;
      }
    }
    const activeRouteItemId =
      view === 'prompts'
        ? selectedPromptId
        : view === 'notes'
        ? selectedNoteId
        : view === 'moodboards'
        ? selectedMoodboardId
        : view === 'decisions'
        ? selectedDecisionId
        : view === 'pipelines'
        ? selectedProductionId
        : view === 'shots'
        ? selectedShotId
          ? `shot/${selectedShotId}`
          : selectedShotProductionId
        : view === 'breakdown'
        ? breakdownTab === 'props' && selectedPropId
          ? `${selectedBreakdownProductionId || '__none__'}/props/${selectedPropId}`
          : `${selectedBreakdownProductionId || '__none__'}/${breakdownTab}`
        : view === 'bible'
        ? selectedBibleKind && selectedBibleId
          ? `${selectedBibleKind}/${selectedBibleId}`
          : null
        : view === 'recipes'
        ? selectedRecipeId
        : view === 'failures'
        ? selectedFailureId
        : view === 'journal'
        ? selectedJournalId
        : view === 'screenplay'
        ? selectedScreenplayId
        : view === 'timeline'
        ? selectedProjectId
        : view === 'roadmaps'
        ? roadmapsSubroute === 'library'
          ? 'library'
          : selectedRoadmapId
        : view === 'study'
        ? studySubroute === 'review'
          ? 'review'
          : selectedSubjectId
        : view === 'overview'
        ? overviewSubroute
        : null;
    const activeCardId =
      drawerState.open && drawerState.mode === 'edit'
        ? drawerState.taskId
        : null;
    let nextHash = formatHashRoute(view, activeRouteItemId, activeCardId, {
      popout: view === 'moodboards' ? isCanvasPopout : undefined,
    });
    if (view === 'breakdown' && breakdownFocusRowId) {
      const sep = nextHash.includes('?') ? '&' : '?';
      nextHash = `${nextHash}${sep}row=${encodeURIComponent(breakdownFocusRowId)}`;
    }
    if (view === 'study' && studySubroute === 'review' && studyReviewFilter) {
      const q = new URLSearchParams();
      if (studyReviewFilter.deckId) q.set('deck', studyReviewFilter.deckId);
      if (studyReviewFilter.subjectId) {
        q.set('subject', studyReviewFilter.subjectId);
      }
      if (activeCardId) q.set('card', activeCardId);
      const qs = q.toString();
      if (qs) nextHash = `#/study/review?${qs}`;
    }
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
  }, [
    isHydrated,
    view,
    overviewSubroute,
    selectedPromptId,
    selectedNoteId,
    selectedMoodboardId,
    isCanvasPopout,
    selectedDecisionId,
    selectedProductionId,
    selectedShotProductionId,
    selectedShotId,
    selectedBreakdownProductionId,
    breakdownTab,
    selectedPropId,
    breakdownFocusRowId,
    selectedBibleKind,
    selectedBibleId,
    selectedRecipeId,
    selectedFailureId,
    selectedJournalId,
    selectedScreenplayId,
    selectedProjectId,
    selectedRoadmapId,
    roadmapsSubroute,
    selectedSubjectId,
    studySubroute,
    studyReviewFilter,
    drawerState,
    board.tasks,
    extraItems,
  ]);

  // Morning shortcut: launch straight to a new dream during morning window
  useEffect(() => {
    if (!isRemoteSettingsHydrated || morningShortcutCheckedRef.current) return;
    morningShortcutCheckedRef.current = true;
    if (!settings.journalMorningShortcutEnabled) return;
    if (!initialHashEmptyRef.current) return;
    const hour = new Date().getHours();
    if (
      isHourInMorningWindow(
        hour,
        settings.journalMorningStartHour ?? 5,
        settings.journalMorningEndHour ?? 11
      )
    ) {
      setView('journal');
      setSelectedJournalId(null);
      setJournalDraftRequest((prev) => ({
        seq: (prev?.seq ?? 0) + 1,
        kind: 'dream',
      }));
    }
  }, [
    isRemoteSettingsHydrated,
    settings.journalMorningEndHour,
    settings.journalMorningShortcutEnabled,
    settings.journalMorningStartHour,
  ]);

  // Journal auto-lock after idle minutes and when tab is hidden
  const hiddenAtRef = useRef<number | null>(null);
  useEffect(() => {
    if (!hasJournalLock || isJournalPrivateLocked) {
      hiddenAtRef.current = null;
      return;
    }
    const autoLockMs = Math.max(1, settings.journalAutoLockMinutes ?? 5) * 60_000;
    let idleTimer = window.setTimeout(() => {
      lockJournalNow();
    }, autoLockMs);

    const resetIdleTimer = () => {
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        lockJournalNow();
      }, autoLockMs);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        hiddenAtRef.current = Date.now();
      } else {
        const hiddenAt = hiddenAtRef.current;
        hiddenAtRef.current = null;
        if (hiddenAt !== null && Date.now() - hiddenAt >= autoLockMs) {
          lockJournalNow();
          return;
        }
        resetIdleTimer();
      }
    };

    const eventsToWatch: (keyof WindowEventMap)[] = [
      'pointerdown',
      'keydown',
      'input',
      'touchstart',
    ];
    for (const evtName of eventsToWatch) {
      window.addEventListener(evtName, resetIdleTimer, { passive: true });
    }
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearTimeout(idleTimer);
      for (const evtName of eventsToWatch) {
        window.removeEventListener(evtName, resetIdleTimer);
      }
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [
    hasJournalLock,
    isJournalPrivateLocked,
    lockJournalNow,
    settings.journalAutoLockMinutes,
  ]);

  // Decrypt journal entries incrementally into memory only while unlocked
  useEffect(() => {
    if (!hasJournalEncryption || !journalDek) {
      if (decryptedJournalMapRef.current.size > 0) {
        setDecryptedJournalMap(new Map());
      }
      clearDecryptedJournalImagesFromCache(user.uid);
      return;
    }

    let active = true;
    const rawJournalItems = extraItems.filter((i) => i.type === 'journal_entry');
    if (rawJournalItems.length === 0) {
      if (decryptedJournalMapRef.current.size > 0) {
        setDecryptedJournalMap(new Map());
      }
      return;
    }

    void (async () => {
      const nextMap = new Map<
        string,
        { sig: string; entry: WorkspaceItem<JournalEntryData> }
      >();
      let changed = false;

      for (const item of rawJournalItems) {
        if (!active || journalDekRef.current !== journalDek) return;
        const encrypted = isEncryptedJournalEntry(item);
        const sig = encrypted
          ? `${item.updatedAt}:${item.archivedAt ?? 'a'}:${
              item.data.encryptedPayload.ivBase64
            }:${item.data.encryptedPayload.ciphertextBase64.slice(0, 32)}:${
              item.data.encryptedPayload.ciphertextBase64.length
            }`
          : `plain:${item.updatedAt}:${item.archivedAt ?? 'a'}`;

        const cached = decryptedJournalMapRef.current.get(item.id);
        if (cached && cached.sig === sig) {
          nextMap.set(item.id, cached);
          continue;
        }

        if (encrypted) {
          try {
            const dec = await decryptJournalEntry(item, journalDek);
            nextMap.set(item.id, { sig, entry: dec });
            changed = true;
          } catch {
            // Skip entry if unreadable under current key
          }
        } else {
          nextMap.set(item.id, {
            sig,
            entry: item as WorkspaceItem<JournalEntryData>,
          });
          changed = true;
        }
      }

      if (!active || journalDekRef.current !== journalDek) return;
      if (changed || nextMap.size !== decryptedJournalMapRef.current.size) {
        setDecryptedJournalMap(nextMap);
      }
    })();

    return () => {
      active = false;
    };
  }, [extraItems, hasJournalEncryption, journalDek, user.uid]);

  // Auto-resume pending batched encryption or decryption migration while unlocked
  useEffect(() => {
    const encMeta = settings.journalEncryption;
    if (
      !isHydrated ||
      !isRemoteSettingsHydrated ||
      !encMeta?.enabled ||
      !journalDek ||
      journalMigrationRunningRef.current
    ) {
      return;
    }

    const { plaintextJournalEntries } = partitionJournalEncryptionCandidates(extraItems);
    const shouldEncrypt =
      encMeta.migrationState === 'encrypting' || plaintextJournalEntries.length > 0;
    const shouldDecrypt = encMeta.migrationState === 'decrypting';

    if (!shouldEncrypt && !shouldDecrypt) {
      return;
    }

    journalMigrationRunningRef.current = true;
    journalMigrationCancelRef.current = false;

    void (async () => {
      try {
        if (shouldDecrypt) {
          const res = await runJournalDecryptionMigration({
            uid: user.uid,
            dek: journalDek,
            onBatchProgress: (progress) => setJournalMigrationProgress(progress),
            isCancelled: () =>
              journalMigrationCancelRef.current || journalDekRef.current !== journalDek,
          });
          if (!res.cancelled) {
            if (appearanceSnapshotRef.current) {
              appearanceSnapshotRef.current = {
                ...appearanceSnapshotRef.current,
                journalEncryption: null,
              };
            }
            updateSettings({ journalEncryption: null });
            window.setTimeout(() => {
              void flushPendingAppearance();
            }, 20);
            journalDekRef.current = null;
            setJournalDek(null);
            setJournalLocked(false);
            setDecryptedJournalMap(new Map());
            clearDecryptedJournalImagesFromCache(user.uid);
            notifyToast(
              'Journal encryption turned off',
              'Restored plain-text journal entries.'
            );
          }
        } else if (shouldEncrypt) {
          const res = await runJournalEncryptionMigration({
            uid: user.uid,
            dek: journalDek,
            onBatchProgress: (progress) => setJournalMigrationProgress(progress),
            isCancelled: () =>
              journalMigrationCancelRef.current || journalDekRef.current !== journalDek,
          });
          if (!res.cancelled) {
            const doneMeta: JournalEncryptionMetadata = {
              ...encMeta,
              migrationState: 'idle',
            };
            if (appearanceSnapshotRef.current) {
              appearanceSnapshotRef.current = {
                ...appearanceSnapshotRef.current,
                journalEncryption: doneMeta,
              };
            }
            updateSettings({ journalEncryption: doneMeta });
            window.setTimeout(() => {
              void flushPendingAppearance();
            }, 20);
            if (res.total > 0) {
              notifyToast(
                'Journal encrypted',
                `Encrypted ${res.completed} ${
                  res.completed === 1 ? 'entry' : 'entries'
                }.`
              );
            }
          }
        }
      } catch {
        notifyToast(
          'Journal migration paused',
          'Could not finish processing all entries. Unlock again to resume.'
        );
      } finally {
        journalMigrationRunningRef.current = false;
        setJournalMigrationProgress(null);
      }
    })();
  }, [
    extraItems,
    flushPendingAppearance,
    isHydrated,
    isRemoteSettingsHydrated,
    journalDek,
    notifyToast,
    settings.journalEncryption,
    updateSettings,
    user.uid,
  ]);

  useEffect(() => {
    if (view !== 'notes' && distractionFreeNotes) {
      setDistractionFreeNotes(false);
    }
  }, [view, distractionFreeNotes]);

  // Keep mobile column switcher pointing at a valid column
  useEffect(() => {
    if (
      board.columns.length > 0 &&
      !board.columns.some((c) => c.id === activeMobileColumnId)
    ) {
      setActiveMobileColumnId(board.columns[0].id);
    }
  }, [board.columns, activeMobileColumnId]);

  useEffect(() => {
    if (!plusMenuOpen && !filterMenuOpen && !moreMenuOpen && !mobileColumnMenuOpen) {
      return;
    }
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (plusMenuRef.current && !plusMenuRef.current.contains(target)) {
        setPlusMenuOpen(false);
      }
      if (filterMenuRef.current && !filterMenuRef.current.contains(target)) {
        setFilterMenuOpen(false);
      }
      if (moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
      if (
        mobileColumnMenuRef.current &&
        !mobileColumnMenuRef.current.contains(target)
      ) {
        setMobileColumnMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [plusMenuOpen, filterMenuOpen, moreMenuOpen, mobileColumnMenuOpen]);

  useEffect(() => {
    if (searchOpen) {
      window.requestAnimationFrame(() => {
        if (window.innerWidth < 700) {
          mobileSearchInputRef.current?.focus();
        } else {
          searchInputRef.current?.focus();
        }
      });
    }
  }, [searchOpen]);

  useEffect(() => {
    if (quickAddOpen) {
      window.requestAnimationFrame(() => quickAddInputRef.current?.focus());
    }
  }, [quickAddOpen]);

  const activeTasks = useMemo(
    () => getActiveTasks(board.tasks),
    [board.tasks]
  );

  const activeTask = useMemo(() => {
    if (!drawerState.open || drawerState.mode !== 'edit') return undefined;
    return board.tasks.find(
      (t) => t.id === drawerState.taskId && !isTaskArchived(t)
    );
  }, [board.tasks, drawerState]);

  const publicExtraItems = useMemo(() => {
    if (isJournalPrivateLocked) {
      return extraItems.filter((i) => i.type !== 'journal_entry');
    }
    const out: WorkspaceItem[] = [];
    for (const item of extraItems) {
      if (item.type === 'journal_entry' && isEncryptedJournalEntry(item)) {
        const dec = decryptedJournalMap.get(item.id)?.entry;
        if (dec) out.push(dec);
      } else {
        out.push(item);
      }
    }
    return out;
  }, [decryptedJournalMap, extraItems, isJournalPrivateLocked]);

  const publicVisibleItems = useMemo(() => {
    if (isJournalPrivateLocked) {
      return items.filter((i) => i.type !== 'journal_entry');
    }
    const out: WorkspaceItem[] = [];
    for (const item of items) {
      if (item.type === 'journal_entry' && isEncryptedJournalEntry(item)) {
        const dec = decryptedJournalMap.get(item.id)?.entry;
        if (dec) out.push(dec);
      } else {
        out.push(item);
      }
    }
    return out;
  }, [decryptedJournalMap, isJournalPrivateLocked, items]);

  const publicEvents = useMemo(
    () =>
      events.filter((e) => {
        if (e.type === 'journal_entry_logged') {
          return Boolean(settings.journalCountInOverview) && !isJournalPrivateLocked;
        }
        return true;
      }),
    [events, isJournalPrivateLocked, settings.journalCountInOverview]
  );

  const journalEntries = useMemo(() => {
    if (isJournalPrivateLocked) return [];
    return publicExtraItems.filter(
      (i): i is WorkspaceItem<JournalEntryData> =>
        isJournalEntryItem(i) &&
        !isItemArchived(i) &&
        !isEncryptedJournalEntry(i)
    );
  }, [isJournalPrivateLocked, publicExtraItems]);

  const allWorkspaceTags = useMemo(() => {
    const set = new Set<string>();
    for (const t of board.tags) {
      const norm = normalizeTagName(t.name);
      if (norm) set.add(norm);
    }
    for (const item of publicExtraItems) {
      if (item.archivedAt !== null) continue;
      for (const raw of item.tags) {
        const norm = normalizeTagName(raw);
        if (norm) set.add(norm);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [board.tags, publicExtraItems]);

  const colMap = useMemo(
    () => new Map(board.columns.map((c) => [c.id, c])),
    [board.columns]
  );

  // Card counts per tag for Filter popover
  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const task of activeTasks) {
      for (const tid of task.tagIds) {
        counts.set(tid, (counts.get(tid) ?? 0) + 1);
      }
    }
    return counts;
  }, [activeTasks]);

  const filterTagsWithCounts = useMemo(() => {
    return board.tags
      .map((tag) => ({
        tag,
        count: tagCounts.get(tag.id) ?? 0,
      }))
      .filter((entry) => entry.count > 0 || activeTagFilter === entry.tag.id);
  }, [board.tags, tagCounts, activeTagFilter]);

  const activeProjects = useMemo(
    () =>
      extraItems
        .filter(
          (i): i is WorkspaceItem<ProjectItemData> =>
            isProjectItem(i) && !isItemArchived(i)
        )
        .sort((a, b) => a.title.localeCompare(b.title)),
    [extraItems]
  );

  const activePipelineTemplates = useMemo(
    () =>
      extraItems
        .filter(
          (i): i is WorkspaceItem<PipelineTemplateItemData> =>
            isPipelineTemplateItem(i) && !isItemArchived(i)
        )
        .sort((a, b) => a.title.localeCompare(b.title)),
    [extraItems]
  );

  const activeProductions = useMemo(
    () =>
      extraItems
        .filter(
          (i): i is WorkspaceItem<ProductionItemData> =>
            isProductionItem(i) && !isItemArchived(i)
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [extraItems]
  );

  const dueDecisions = useMemo(
    () => getDueDecisionReviews(items),
    [items]
  );

  const studyDueCount = useMemo(
    () =>
      computeSidebarDueCount(items, studyDailyLedger, {
        newCardsPerDay: settings.studyNewCardsPerDay ?? 20,
        reviewsPerDay: settings.studyReviewsPerDay ?? 100,
      }),
    [
      items,
      settings.studyNewCardsPerDay,
      settings.studyReviewsPerDay,
      studyDailyLedger,
    ]
  );

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = activeTasks.filter((task) => {
      if (activeTagFilter && !task.tagIds.includes(activeTagFilter)) {
        return false;
      }
      if (activeProjectFilter && task.projectId !== activeProjectFilter) {
        return false;
      }
      if (priorityFilter !== 'all' && task.priority !== priorityFilter) {
        return false;
      }
      if (todayOnly) {
        const isDone = isDoneColumn(colMap.get(task.columnId));
        const status = getDueStatus(task.dueDate, isDone);
        if (status !== 'today' && status !== 'overdue') return false;
      }
      if (!q) return true;
      const inTitle = task.title.toLowerCase().includes(q);
      const inNotes = task.notes.toLowerCase().includes(q);
      const inTags = task.tagIds.some((tid) => {
        const tag = board.tags.find((tg) => tg.id === tid);
        return tag?.name.toLowerCase().includes(q);
      });
      return inTitle || inNotes || inTags;
    });

    return [...list].sort((a, b) => a.order - b.order);
  }, [
    activeTasks,
    board.tags,
    activeTagFilter,
    activeProjectFilter,
    priorityFilter,
    todayOnly,
    searchQuery,
    colMap,
  ]);

  const quickAddPreview = useMemo(() => {
    if (!quickAddInput.trim()) return null;
    return parseQuickAddPhrase(quickAddInput, board.tags);
  }, [quickAddInput, board.tags]);

  const globalSearchRoomMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const hiddenSet = new Set<RoomView>(settings.hiddenRooms ?? []);
    const matched = WORKSPACE_ROOMS.filter(
      (room) =>
        room.label.toLowerCase().includes(q) ||
        room.group.toLowerCase().includes(q)
    ).map((room) => ({
      id: room.id as RoomView,
      label: room.label,
      group: room.group,
      isHidden: hiddenSet.has(room.id),
    }));
    if ('list'.includes(q)) {
      matched.push({
        id: 'list',
        label: 'List',
        group: 'Plan',
        isHidden: hiddenSet.has('board'),
      });
    }
    return matched;
  }, [searchQuery, settings.hiddenRooms]);

  const globalSearchItemGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return searchAllItems(publicVisibleItems, q, 5);
  }, [publicVisibleItems, searchQuery]);

  const topFailuresLast30Days = useMemo(
    () => getTopFailuresLast30Days(publicVisibleItems, 3),
    [publicVisibleItems]
  );

  const hasActiveFilters =
    Boolean(activeTagFilter) ||
    Boolean(activeProjectFilter) ||
    priorityFilter !== 'all' ||
    todayOnly ||
    Boolean(searchQuery.trim());

  const checkWipLimitWarning = useCallback(
    (targetColId: string, movingTaskId?: string) => {
      const destCol = board.columns.find((c) => c.id === targetColId);
      if (!destCol?.wipLimit) return;
      const existingCount = activeTasks.filter(
        (t) => t.columnId === targetColId && t.id !== movingTaskId
      ).length;
      const nextCount = existingCount + 1;
      if (nextCount > destCol.wipLimit) {
        notifyToast(
          `Limit exceeded in ${destCol.title}`,
          `${nextCount} of ${destCol.wipLimit} cards in column.`,
          { actionLabel: 'Undo', onAction: undo }
        );
      } else if (nextCount === destCol.wipLimit) {
        notifyToast(
          `${destCol.title} is at its limit`,
          `${nextCount} of ${destCol.wipLimit} cards.`
        );
      }
    },
    [activeTasks, board.columns, notifyToast, undo]
  );

  const moveTaskWithFeedback = useCallback(
    (taskId: string, toColumnId: string, toOrder = 999) => {
      const task = board.tasks.find((t) => t.id === taskId);
      if (!task) return;
      const fromColId = task.columnId;
      dispatch({
        type: 'task:move',
        taskId,
        toColumnId,
        toOrder,
        actorName,
      });

      if (fromColId !== toColumnId) {
        const destCol = board.columns.find((c) => c.id === toColumnId);
        if (isDoneColumn(destCol)) {
          playCompletionChime(settings.soundEnabled, settings.soundVolume);
        } else {
          playDropClick(settings.soundEnabled, settings.soundVolume);
        }
        if (destCol?.wipLimit) {
          checkWipLimitWarning(toColumnId, taskId);
        } else {
          notifyToast(
            `Moved "${task.title}"`,
            `Placed in ${destCol?.title ?? 'new stage'}.`,
            { actionLabel: 'Undo', onAction: undo }
          );
        }
      } else {
        playDropClick(settings.soundEnabled, settings.soundVolume);
      }
    },
    [
      actorName,
      board.columns,
      board.tasks,
      checkWipLimitWarning,
      dispatch,
      notifyToast,
      settings.soundEnabled,
      settings.soundVolume,
      undo,
    ]
  );

  const handleQuickCreateFromPhrase = useCallback(
    (phrase: string, preferredColumnId?: string) => {
      const parsed = parseQuickAddPhrase(phrase, board.tags);
      const title = parsed.title || phrase.trim();
      if (!title) return;

      const createdTagIds: string[] = [];
      parsed.newTagNames.forEach((tagName, idx) => {
        const newTagId = `tag-${Date.now().toString(36)}-${idx}`;
        dispatch({
          type: 'tag:create',
          tag: {
            id: newTagId,
            name: tagName,
          },
          actorName,
        });
        createdTagIds.push(newTagId);
      });

      const defaultCol =
        preferredColumnId ??
        board.columns.find((c) => c.id === 'col-todo')?.id ??
        board.columns[0]?.id ??
        'col-todo';

      const newTask: Task = {
        id: `task-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 6)}`,
        columnId: defaultCol,
        order: 999,
        title,
        notes: '',
        priority: parsed.priority,
        progress: 0,
        dueDate: parsed.dueDate,
        tagIds: [...parsed.matchedTagIds, ...createdTagIds].slice(0, 8),
        subtasks: [],
        attachmentsCount: 0,
        commentsCount: 0,
        updatedAt: Date.now(),
      };

      dispatch({ type: 'task:create', task: newTask, actorName });
      notifyToast('Card created', `"${title}" added to board.`, {
        actionLabel: 'Undo',
        onAction: undo,
      });
    },
    [actorName, board.columns, board.tags, dispatch, notifyToast, undo]
  );

  const handleQuickAddInColumn = useCallback(
    (columnId: string, title: string) => {
      const newTask: Task = {
        id: `task-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 6)}`,
        columnId,
        order: 999,
        title,
        notes: '',
        priority: 'medium',
        progress: 0,
        dueDate: getTodayIso(),
        tagIds: [],
        subtasks: [],
        attachmentsCount: 0,
        commentsCount: 0,
        updatedAt: Date.now(),
      };
      dispatch({ type: 'task:create', task: newTask, actorName });
      checkWipLimitWarning(columnId, newTask.id);
    },
    [actorName, checkWipLimitWarning, dispatch]
  );

  const handleDuplicateTask = useCallback(
    (source: Task) => {
      const copy: Task = {
        ...source,
        id: `task-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 5)}`,
        title: `${source.title} (copy)`,
        order: source.order + 1,
        updatedAt: Date.now(),
      };
      dispatch({ type: 'task:create', task: copy, actorName });
      notifyToast('Card duplicated', `Created "${copy.title}".`, {
        actionLabel: 'Undo',
        onAction: undo,
      });
    },
    [actorName, dispatch, notifyToast, undo]
  );

  const handleArchiveTask = useCallback(
    (taskId: string) => {
      const deleted = board.tasks.find((t) => t.id === taskId);
      dispatch({ type: 'task:archive', taskId, actorName });
      setDrawerState((prev) =>
        prev.open && prev.mode === 'edit' && prev.taskId === taskId
          ? { open: false }
          : prev
      );
      if (deleted) {
        notifyToast('Deleted. Undo', `Removed "${deleted.title}" from active views.`, {
          actionLabel: 'Undo',
          durationMs: 8000,
          onAction: () => {
            dispatch({ type: 'task:restore', taskId, actorName });
          },
        });
      }
    },
    [actorName, board.tasks, dispatch, notifyToast]
  );

  const handleDeleteForeverTask = useCallback(
    (taskId: string) => {
      const deleted = board.tasks.find((t) => t.id === taskId);
      dispatch({ type: 'task:delete', taskId, actorName });
      setDrawerState((prev) =>
        prev.open && prev.mode === 'edit' && prev.taskId === taskId
          ? { open: false }
          : prev
      );
      if (deleted) {
        notifyToast('Deleted permanently', `Removed "${deleted.title}".`);
      }
    },
    [actorName, board.tasks, dispatch, notifyToast]
  );

  const handleApplyMode = useCallback(
    (modeId: string) => {
      const applied = applyMode(modeId);
      if (applied) {
        setView(applied.defaultView);
        notifyToast('Mode switched', `Active mode: ${applied.name}.`);
      }
    },
    [applyMode, notifyToast]
  );

  // Global Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (matchesShortcut(e, settings.shortcuts.commandPalette)) {
        e.preventDefault();
        setShowCommandPalette((prev) => !prev);
        return;
      }

      // Ctrl+. or Cmd+. toggles distraction-free writing inside Notes even while typing
      if (mod && e.key === '.' && view === 'notes') {
        e.preventDefault();
        setDistractionFreeNotes((prev) => !prev);
        return;
      }

      // Ctrl+L or Cmd+L locks Journal immediately when inside Journal and lock is configured
      if (
        mod &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'l' &&
        view === 'journal' &&
        hasJournalLock &&
        !isJournalPrivateLocked
      ) {
        e.preventDefault();
        lockJournalNow();
        return;
      }

      if (mod && e.key.toLowerCase() === 'z') {
        if (isTyping) return;
        e.preventDefault();
        if (e.shiftKey) {
          if (canRedo) redo();
        } else {
          if (canUndo) undo();
        }
        return;
      }

      if (
        isTyping ||
        showCommandPalette ||
        showQuickCapture ||
        drawerState.open ||
        Boolean(selectedSkillId)
      ) {
        return;
      }

      if (target?.closest('[data-roadmap-skill-node]')) {
        return;
      }

      const modeIds = [
        settings.shortcuts.mode1,
        settings.shortcuts.mode2,
        settings.shortcuts.mode3,
        settings.shortcuts.mode4,
      ];
      for (let i = 0; i < modeIds.length; i++) {
        if (matchesShortcut(e, modeIds[i]) && settings.modes[i]) {
          e.preventDefault();
          handleApplyMode(settings.modes[i].id);
          return;
        }
      }

      if (matchesShortcut(e, settings.shortcuts.shortcuts) || e.key === '?') {
        e.preventDefault();
        setShowShortcuts((prev) => !prev);
      } else if (matchesShortcut(e, settings.shortcuts.search)) {
        if (
          view === 'prompts' ||
          view === 'notes' ||
          view === 'moodboards' ||
          view === 'decisions' ||
          view === 'bible' ||
          view === 'journal'
        ) {
          return;
        }
        e.preventDefault();
        setSearchOpen(true);
      } else if (matchesShortcut(e, settings.shortcuts.quickCapture)) {
        e.preventDefault();
        setShowQuickCapture(true);
      } else if (matchesShortcut(e, settings.shortcuts.newDream)) {
        e.preventDefault();
        setDrawerState({ open: false });
        setView('journal');
        setSelectedJournalId(null);
        setJournalDraftRequest((prev) => ({
          seq: (prev?.seq ?? 0) + 1,
          kind: 'dream',
        }));
      } else if (matchesShortcut(e, settings.shortcuts.newTask)) {
        e.preventDefault();
        if (view === 'prompts') {
          setNewPromptSignal((n) => n + 1);
        } else if (view === 'notes') {
          setNewNoteSignal((n) => n + 1);
        } else if (view === 'moodboards') {
          setNewMoodboardSignal((n) => n + 1);
        } else if (view === 'decisions') {
          setNewDecisionSignal((n) => n + 1);
        } else if (view === 'habits') {
          setNewHabitSignal((n) => n + 1);
        } else if (view === 'study') {
          setNewSubjectSignal((n) => n + 1);
        } else if (view === 'pipelines') {
          setNewProductionSignal((n) => n + 1);
        } else if (view === 'shots') {
          setSelectedShotId(null);
          setNewShotSignal((n) => n + 1);
        } else if (view === 'bible') {
          setNewBibleSignal((prev) => ({
            seq: (prev?.seq ?? 0) + 1,
            kind: selectedBibleKind ?? 'character',
          }));
        } else if (view === 'journal') {
          setSelectedJournalId(null);
          setJournalDraftRequest((prev) => ({
            seq: (prev?.seq ?? 0) + 1,
            kind: 'dream',
          }));
        } else if (view === 'screenplay') {
          setNewScreenplaySignal((n) => n + 1);
        } else if (view === 'ideas') {
          setIdeaFocusSignal((n) => n + 1);
        } else {
          const colId =
            board.columns.find((c) => c.id === 'col-todo')?.id ??
            board.columns[0]?.id ??
            'col-todo';
          setDrawerState({ open: true, mode: 'create', columnId: colId });
        }
      } else if (matchesShortcut(e, settings.shortcuts.addColumn)) {
        e.preventDefault();
        setView('board');
        setAddingColumn(true);
      } else if (matchesShortcut(e, settings.shortcuts.roomToday)) {
        e.preventDefault();
        setView('today');
      } else if (matchesShortcut(e, settings.shortcuts.roomBoard)) {
        e.preventDefault();
        setView('board');
      } else if (matchesShortcut(e, settings.shortcuts.roomList)) {
        e.preventDefault();
        setView('list');
      } else if (matchesShortcut(e, settings.shortcuts.roomTimeline)) {
        e.preventDefault();
        setView('timeline');
      } else if (matchesShortcut(e, settings.shortcuts.roomWeek)) {
        e.preventDefault();
        setView('week');
      } else if (matchesShortcut(e, settings.shortcuts.roomAutomations)) {
        e.preventDefault();
        setView('automations');
      } else if (matchesShortcut(e, settings.shortcuts.roomIdeas)) {
        e.preventDefault();
        setView('ideas');
      } else if (matchesShortcut(e, settings.shortcuts.roomNotes)) {
        e.preventDefault();
        setView('notes');
      } else if (matchesShortcut(e, settings.shortcuts.roomMoodboards)) {
        e.preventDefault();
        setView('moodboards');
      } else if (matchesShortcut(e, settings.shortcuts.roomPrompts)) {
        e.preventDefault();
        setView('prompts');
      } else if (matchesShortcut(e, settings.shortcuts.roomDecisions)) {
        e.preventDefault();
        setView('decisions');
      } else if (matchesShortcut(e, settings.shortcuts.roomPipelines)) {
        e.preventDefault();
        setView('pipelines');
      } else if (matchesShortcut(e, settings.shortcuts.roomShots)) {
        e.preventDefault();
        setView('shots');
      } else if (matchesShortcut(e, settings.shortcuts.roomBreakdown)) {
        e.preventDefault();
        setView('breakdown');
      } else if (matchesShortcut(e, settings.shortcuts.roomBible)) {
        e.preventDefault();
        setView('bible');
      } else if (matchesShortcut(e, settings.shortcuts.roomRecipes)) {
        e.preventDefault();
        setView('recipes');
      } else if (matchesShortcut(e, settings.shortcuts.roomFailures)) {
        e.preventDefault();
        setView('failures');
      } else if (matchesShortcut(e, settings.shortcuts.roomJournal)) {
        e.preventDefault();
        setView('journal');
      } else if (matchesShortcut(e, settings.shortcuts.roomScreenplay)) {
        e.preventDefault();
        setView('screenplay');
      } else if (matchesShortcut(e, settings.shortcuts.roomHabits)) {
        e.preventDefault();
        setView('habits');
      } else if (matchesShortcut(e, settings.shortcuts.roomOverview)) {
        e.preventDefault();
        setView('overview');
        setOverviewSubroute(null);
      } else if (matchesShortcut(e, settings.shortcuts.roomRoadmaps)) {
        e.preventDefault();
        setView('roadmaps');
      } else if (matchesShortcut(e, settings.shortcuts.roomStudy)) {
        e.preventDefault();
        setView('study');
        setStudySubroute(null);
      } else if (
        settings.focusTimerEnabled &&
        matchesShortcut(e, settings.shortcuts.focusTimer)
      ) {
        e.preventDefault();
        setFocusOpenSignal((n) => n + 1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    board.columns,
    canRedo,
    canUndo,
    drawerState.open,
    handleApplyMode,
    hasJournalLock,
    isJournalPrivateLocked,
    lockJournalNow,
    redo,
    selectedBibleKind,
    selectedSkillId,
    settings.focusTimerEnabled,
    settings.modes,
    settings.shortcuts,
    showCommandPalette,
    showQuickCapture,
    undo,
    view,
  ]);

  const handleOpenTaskById = useCallback(
    (taskId: string) => {
      const target = board.tasks.find(
        (t) => t.id === taskId && !isTaskArchived(t)
      );
      if (!target) return;
      setSelectedSkillId(null);
      setDrawerState({ open: true, mode: 'edit', taskId: target.id });
      dispatch({ type: 'presence:focus', activeTaskId: target.id });
    },
    [board.tasks, dispatch]
  );

  const handleOpenTask = (task: Task) => {
    if (suppressClickRef.current) return;
    setSelectedSkillId(null);
    setDrawerState({ open: true, mode: 'edit', taskId: task.id });
    dispatch({ type: 'presence:focus', activeTaskId: task.id });
  };

  const handleCloseDrawer = () => {
    setDrawerState({ open: false });
    dispatch({ type: 'presence:focus', activeTaskId: null });
  };

  const handleOpenWorkspaceItem = useCallback(
    (item: WorkspaceItem) => {
      if (item.type === 'card') {
        handleOpenTaskById(item.id);
        return;
      }
      setDrawerState({ open: false });
      dispatch({ type: 'presence:focus', activeTaskId: null });
      if (item.type === 'skill') {
        setSelectedSkillId(item.id);
        return;
      }
      setSelectedSkillId(null);
      if (item.type === 'roadmap') {
        setView('roadmaps');
        setRoadmapsSubroute(null);
        setSelectedRoadmapId(item.id);
        return;
      }
      if (item.type === 'project') {
        setView('timeline');
        setSelectedProjectId(item.id);
        return;
      }
      if (item.type === 'idea') {
        setView('ideas');
        return;
      }
      if (item.type === 'moodboard') {
        setView('moodboards');
        setSelectedMoodboardId(item.id);
        setIsCanvasPopout(false);
        return;
      }
      if (item.type === 'decision') {
        setView('decisions');
        setSelectedDecisionId(item.id);
        return;
      }
      if (item.type === 'production') {
        setView('pipelines');
        setSelectedProductionId(item.id);
        return;
      }
      if (item.type === 'template') {
        setView('pipelines');
        setSelectedProductionId(null);
        return;
      }
      if (item.type === 'shot') {
        const sData = normalizeShotData((item as WorkspaceItem<ShotItemData>).data);
        setView('shots');
        if (sData.productionId) setSelectedShotProductionId(sData.productionId);
        setSelectedShotId(item.id);
        return;
      }
      if (item.type === 'scene') {
        const scData = normalizeSceneData((item as WorkspaceItem<SceneItemData>).data);
        setView('shots');
        setSelectedShotId(null);
        if (scData.productionId) setSelectedShotProductionId(scData.productionId);
        return;
      }
      if (item.type === 'take') {
        const tkData = normalizeTakeData((item as WorkspaceItem<TakeItemData>).data);
        setView('shots');
        if (tkData.productionId) setSelectedShotProductionId(tkData.productionId);
        setSelectedShotId(tkData.shotId || null);
        return;
      }
      if (
        item.type === 'character' ||
        item.type === 'location' ||
        item.type === 'look'
      ) {
        setView('bible');
        setSelectedBibleKind(item.type);
        setSelectedBibleId(item.id);
        return;
      }
      if (isRecipeItem(item)) {
        setView('recipes');
        setSelectedRecipeId(item.id);
        return;
      }
      if (isFailureItem(item)) {
        setView('failures');
        setSelectedFailureId(item.id);
        return;
      }
      if (isPropItem(item)) {
        setView('breakdown');
        setBreakdownTab('props');
        setSelectedPropId(item.id);
        return;
      }
      if (isJournalEntryItem(item)) {
        setView('journal');
        setSelectedJournalId(item.id);
        return;
      }
      if (isScreenplayItem(item)) {
        setView('screenplay');
        setSelectedScreenplayId(item.id);
        return;
      }
      if (item.type === 'habit') {
        setView('habits');
        return;
      }
      if (item.type === 'subject') {
        setView('study');
        setStudySubroute(null);
        setSelectedSubjectId(item.id);
        return;
      }
      if (item.type === 'deck') {
        const dData = item.data as DeckItemData;
        setView('study');
        setStudySubroute(null);
        setSelectedSubjectId(dData.subjectId || null);
        return;
      }
      if (item.type === 'note') {
        if ((item.data as NoteItemData | undefined)?.kind === 'review') {
          setView('overview');
          setOverviewSubroute('review');
          setSelectedReviewId(item.id);
        } else {
          setView('notes');
          setSelectedNoteId(item.id);
        }
        return;
      }
      setView('prompts');
      setSelectedPromptId(item.id);
    },
    [dispatch, handleOpenTaskById]
  );

  const selectRoomView = useCallback((nextView: RoomView) => {
    setView(nextView);
    if (nextView !== 'moodboards') {
      setIsCanvasPopout(false);
    }
    if (nextView === 'overview') {
      setOverviewSubroute(null);
    }
    if (nextView === 'roadmaps') {
      setRoadmapsSubroute(null);
    }
    if (nextView === 'study') {
      setStudySubroute(null);
      setStudyReviewFilter(null);
    }
  }, []);

  const openWeeklyReview = useCallback(() => {
    setView('overview');
    setOverviewSubroute('review');
    setSelectedReviewId(null);
  }, []);

  const handleCreateAndOpenPrompt = useCallback(() => {
    const categories = settings.promptCategories ?? DEFAULT_PROMPT_CATEGORIES;
    const created = createBlankPromptItem(categories[0] ?? 'Other');
    upsertWorkspaceItem(created);
    setDrawerState({ open: false });
    setView('prompts');
    setSelectedPromptId(created.id);
  }, [settings.promptCategories, upsertWorkspaceItem]);

  const handleCreateAndOpenNote = useCallback(() => {
    const created = createNoteFromTemplate('blank');
    upsertWorkspaceItem(created);
    setDrawerState({ open: false });
    setView('notes');
    setSelectedNoteId(created.id);
  }, [upsertWorkspaceItem]);

  const handleCreateAndOpenMoodboard = useCallback(() => {
    const created = createBlankMoodboardItem();
    upsertWorkspaceItem(created);
    setDrawerState({ open: false });
    setView('moodboards');
    setSelectedMoodboardId(created.id);
  }, [upsertWorkspaceItem]);

  const handleCreateAndOpenDecision = useCallback(() => {
    const created = createBlankDecisionItem();
    upsertWorkspaceItem(created);
    setDrawerState({ open: false });
    setView('decisions');
    setSelectedDecisionId(created.id);
  }, [upsertWorkspaceItem]);

  const handleCreateAndOpenHabit = useCallback(() => {
    setDrawerState({ open: false });
    setView('habits');
    setNewHabitSignal((n) => n + 1);
  }, []);

  const handleCreateAndOpenSubject = useCallback(() => {
    const created = createBlankSubjectItem('Untitled subject');
    upsertWorkspaceItem(created);
    setDrawerState({ open: false });
    setView('study');
    setStudySubroute(null);
    setSelectedSubjectId(created.id);
  }, [upsertWorkspaceItem]);

  const handleCreateAndOpenProduction = useCallback(() => {
    setDrawerState({ open: false });
    setView('pipelines');
    setSelectedProductionId(null);
    setNewProductionSignal((n) => n + 1);
  }, []);

  const handleOpenNewShot = useCallback(() => {
    setDrawerState({ open: false });
    setView('shots');
    setSelectedShotId(null);
    window.setTimeout(() => setNewShotSignal((n) => n + 1), 30);
  }, []);

  const handleOpenNewDream = useCallback(() => {
    setDrawerState({ open: false });
    setView('journal');
    setSelectedJournalId(null);
    setJournalDraftRequest((prev) => ({
      seq: (prev?.seq ?? 0) + 1,
      kind: 'dream',
    }));
  }, []);

  const handleOpenNewDailyReflection = useCallback(() => {
    setDrawerState({ open: false });
    setView('journal');
    setJournalDraftRequest((prev) => ({
      seq: (prev?.seq ?? 0) + 1,
      kind: 'daily',
    }));
  }, []);

  const handleCreateAndOpenScreenplay = useCallback(() => {
    const created = createBlankScreenplayItem();
    upsertWorkspaceItem(created);
    setDrawerState({ open: false });
    setView('screenplay');
    setSelectedScreenplayId(created.id);
  }, [upsertWorkspaceItem]);

  const handleCreateAndOpenBibleEntry = useCallback(
    (kind: 'character' | 'location' | 'look') => {
      const created =
        kind === 'character'
          ? createBlankCharacterItem('Untitled character')
          : kind === 'location'
          ? createBlankLocationItem('Untitled location')
          : createBlankLookItem('Untitled look');
      upsertWorkspaceItem(created);
      setDrawerState({ open: false });
      setView('bible');
      setSelectedBibleKind(kind);
      setSelectedBibleId(created.id);
    },
    [upsertWorkspaceItem]
  );

  const handleSaveShotPromptAsLibraryPrompt = useCallback(
    ({ title, body, shotId }: { title: string; body: string; shotId: string }) => {
      const categories = settings.promptCategories ?? DEFAULT_PROMPT_CATEGORIES;
      const base = createBlankPromptItem(categories[0] ?? 'Image');
      const created = {
        ...base,
        title: title.trim() || 'Shot prompt',
        body,
        links: [shotId],
      };
      upsertWorkspaceItem(created);
      notifyToast('Prompt saved', `Saved "${created.title}" to Prompts.`, {
        actionLabel: 'Open',
        onAction: () => {
          setView('prompts');
          setSelectedPromptId(created.id);
        },
      });
    },
    [notifyToast, settings.promptCategories, upsertWorkspaceItem]
  );

  const handleSaveTakeAsRecipe = useCallback(
    (take: WorkspaceItem<TakeItemData>, shot: WorkspaceItem<ShotItemData>) => {
      const created = createRecipeFromTake(take, shot);
      const updatedTake = take.links.includes(created.id)
        ? take
        : {
            ...take,
            links: [...take.links, created.id],
            updatedAt: Date.now(),
          };
      upsertWorkspaceItems([created, updatedTake]);
      notifyToast('Recipe saved', `Saved "${created.title}" to Recipes.`, {
        actionLabel: 'Open',
        onAction: () => {
          setView('recipes');
          setSelectedRecipeId(created.id);
        },
      });
    },
    [notifyToast, upsertWorkspaceItems]
  );

  const handleCreateAndOpenRecipe = useCallback(() => {
    const created = createBlankRecipeItem('Untitled recipe');
    upsertWorkspaceItem(created);
    setDrawerState({ open: false });
    setView('recipes');
    setSelectedRecipeId(created.id);
  }, [upsertWorkspaceItem]);

  const handleCreateAndOpenFailure = useCallback(() => {
    const created = createBlankFailureItem('Untitled failure');
    upsertWorkspaceItem(created);
    setDrawerState({ open: false });
    setView('failures');
    setSelectedFailureId(created.id);
  }, [upsertWorkspaceItem]);

  const handleCreateAndOpenProp = useCallback(() => {
    const created = createBlankPropItem('Untitled prop');
    upsertWorkspaceItem(created, { immediate: true });
    setDrawerState({ open: false });
    setView('breakdown');
    setBreakdownTab('props');
    setSelectedPropId(created.id);
  }, [upsertWorkspaceItem]);

  const handleCreateBoardCardFromPipelineStep = useCallback(
    (
      production: WorkspaceItem<ProductionItemData>,
      stageId: string,
      stepId: string,
      _stepTitle: string
    ) => {
      const data = normalizeProductionData(production.data);
      const stage = data.stages.find((s) => s.id === stageId);
      const step = stage?.steps.find((s) => s.id === stepId);
      if (!stage || !step) return;

      const card = buildBoardCardFromPipelineStep(
        production,
        stage,
        step,
        board.columns
      );
      dispatch({ type: 'task:create', task: card, actorName });

      const nextStages = data.stages.map((st) =>
        st.id !== stageId
          ? st
          : {
              ...st,
              steps: st.steps.map((s) =>
                s.id === stepId ? { ...s, cardId: card.id } : s
              ),
            }
      );
      const nextLinks = production.links.includes(card.id)
        ? production.links
        : [...production.links, card.id];

      upsertWorkspaceItem(
        {
          ...production,
          links: nextLinks,
          data: {
            ...data,
            stages: nextStages,
          },
          updatedAt: Date.now(),
        },
        { skipUndo: true }
      );

      notifyToast(
        'Card created',
        `Added "${card.title}" to ${board.columns[0]?.title ?? 'board'}.`,
        {
          actionLabel: 'Undo',
          onAction: undo,
        }
      );
    },
    [actorName, board.columns, dispatch, notifyToast, undo, upsertWorkspaceItem]
  );

  const handleCreateFixCardFromTakeNote = useCallback(
    (
      shot: WorkspaceItem<ShotItemData>,
      take: WorkspaceItem<TakeItemData>,
      note: TakeReviewNote
    ) => {
      const card = buildBoardCardFromTakeNote({
        shot,
        take,
        note,
        columns: board.columns,
      });
      dispatch({ type: 'task:create', task: card, actorName });

      const td = normalizeTakeData(take.data);
      const nextNotes = td.reviewNotes.map((n) =>
        n.id === note.id ? { ...n, cardId: card.id } : n
      );
      const nextTakeLinks = take.links.includes(card.id)
        ? take.links
        : [...take.links, card.id];
      const nextShotLinks = shot.links.includes(card.id)
        ? shot.links
        : [...shot.links, card.id];

      upsertWorkspaceItems(
        [
          {
            ...take,
            links: nextTakeLinks,
            data: {
              ...td,
              reviewNotes: nextNotes,
            },
            updatedAt: Date.now(),
          },
          {
            ...shot,
            links: nextShotLinks,
            updatedAt: Date.now(),
          },
        ],
        { skipUndo: true }
      );

      notifyToast(
        'Card created',
        `Added "${card.title}" to ${board.columns[0]?.title ?? 'board'}.`,
        {
          actionLabel: 'Undo',
          onAction: undo,
        }
      );
    },
    [actorName, board.columns, dispatch, notifyToast, undo, upsertWorkspaceItems]
  );

  const handleCreateExplainNoteForSubject = useCallback(
    (subject: WorkspaceItem<SubjectItemData>) => {
      const noteTitle = `${subject.title || 'Subject'}: explain it simply`;
      const created = createNoteFromTemplate('explain', noteTitle);
      const linkedNote = {
        ...created,
        links: [subject.id],
      };
      upsertWorkspaceItem(linkedNote);
      setView('notes');
      setSelectedNoteId(linkedNote.id);
      notifyToast('Note created', `Opened "${linkedNote.title}" in Notes.`, {
        actionLabel: 'Undo',
        onAction: undo,
      });
    },
    [notifyToast, undo, upsertWorkspaceItem]
  );

  const handleCreateFromTemplate = useCallback(
    (
      template: CardTemplate,
      options?: { columnId?: string; titleOverride?: string }
    ) => {
      const targetColId =
        options?.columnId ||
        board.columns.find((c) => c.id === 'col-todo')?.id ||
        board.columns[0]?.id ||
        'col-todo';
      const { task, newTags } = createTaskFromTemplate(template, {
        columnId: targetColId,
        existingTags: board.tags,
        order: 999,
        titleOverride: options?.titleOverride,
      });
      for (const tg of newTags) {
        dispatch({ type: 'tag:create', tag: tg, actorName });
      }
      dispatch({ type: 'task:create', task, actorName });
      checkWipLimitWarning(targetColId, task.id);
      setDrawerState({ open: true, mode: 'edit', taskId: task.id });
      notifyToast('Card created', `Created "${task.title}" from ${template.name}.`, {
        actionLabel: 'Undo',
        onAction: undo,
      });
    },
    [actorName, board.columns, board.tags, checkWipLimitWarning, dispatch, notifyToast, undo]
  );

  const handleSaveCardAsTemplate = useCallback(
    (task: Task) => {
      const created = buildTemplateFromTask(task, board.tags);
      const nextTemplates = [...(board.cardTemplates ?? []), created];
      dispatch({
        type: 'board:update_config',
        cardTemplates: nextTemplates,
        actorName,
      });
      notifyToast('Template saved', `Saved "${created.name}" to templates.`, {
        actionLabel: 'Undo',
        onAction: undo,
      });
    },
    [actorName, board.cardTemplates, board.tags, dispatch, notifyToast, undo]
  );

  const handleMakeCardFromIdea = useCallback(
    (idea: WorkspaceItem<IdeaItemData>) => {
      const { task, newTags } = buildBoardCardFromIdea(
        idea,
        board.columns,
        board.tags
      );
      for (const tg of newTags) {
        dispatch({ type: 'tag:create', tag: tg, actorName });
      }
      dispatch({ type: 'task:create', task, actorName });
      if (!idea.links.includes(task.id)) {
        upsertWorkspaceItem(
          {
            ...idea,
            links: [...idea.links, task.id],
            updatedAt: Date.now(),
          },
          { skipUndo: true }
        );
      }
      notifyToast(
        'Card created',
        `Added "${task.title}" to ${board.columns[0]?.title ?? 'board'}.`,
        {
          actionLabel: 'Undo',
          onAction: undo,
        }
      );
    },
    [
      actorName,
      board.columns,
      board.tags,
      dispatch,
      notifyToast,
      undo,
      upsertWorkspaceItem,
    ]
  );

  const handleMakeNoteFromIdea = useCallback(
    (idea: WorkspaceItem<IdeaItemData>) => {
      const created = createNoteFromIdea(idea);
      upsertWorkspaceItem(created);
      if (!idea.links.includes(created.id)) {
        upsertWorkspaceItem(
          {
            ...idea,
            links: [...idea.links, created.id],
            updatedAt: Date.now(),
          },
          { skipUndo: true }
        );
      }
      setView('notes');
      setSelectedNoteId(created.id);
      notifyToast('Note created', `Opened "${created.title}" in Notes.`, {
        actionLabel: 'Undo',
        onAction: undo,
      });
    },
    [notifyToast, undo, upsertWorkspaceItem]
  );

  const handleCreateAndOpenProject = useCallback(() => {
    const created = createBlankProjectItem('Untitled project');
    upsertWorkspaceItem(created);
    setDrawerState({ open: false });
    setView('timeline');
    setSelectedProjectId(created.id);
  }, [upsertWorkspaceItem]);

  // Pointer hit-testing helper for drag and drop
  const computeDropTargetAtPoint = useCallback(
    (clientX: number, clientY: number) => {
      const colEls = Array.from(
        document.querySelectorAll<HTMLElement>('[data-column-id]')
      ).filter((el) => el.offsetParent !== null);

      let matchedColEl: HTMLElement | null = null;
      for (const el of colEls) {
        const r = el.getBoundingClientRect();
        if (
          clientX >= r.left &&
          clientX <= r.right &&
          clientY >= r.top &&
          clientY <= r.bottom
        ) {
          matchedColEl = el;
          break;
        }
      }

      if (!matchedColEl) {
        return { columnId: null, index: null };
      }

      const colId = matchedColEl.getAttribute('data-column-id');
      if (!colId) return { columnId: null, index: null };

      const slotEls = Array.from(
        matchedColEl.querySelectorAll<HTMLElement>('[data-card-slot-index]')
      );
      let targetIdx = slotEls.length;
      for (let i = 0; i < slotEls.length; i++) {
        const r = slotEls[i].getBoundingClientRect();
        const midY = r.top + r.height / 2;
        if (clientY < midY) {
          targetIdx = i;
          break;
        }
      }

      return { columnId: colId, index: targetIdx };
    },
    []
  );

  const handlePointerDragStart = useCallback(
    (e: React.PointerEvent<HTMLElement>, task: Task) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest('button, select, input, a')) return;

      const rect = e.currentTarget.getBoundingClientRect();
      const dragEntry: ActivePointerDrag = {
        task,
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        clientX: e.clientX,
        clientY: e.clientY,
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top,
        width: rect.width,
        active: false,
        longPressTimer: null,
      };

      if (e.pointerType === 'touch') {
        dragEntry.longPressTimer = window.setTimeout(() => {
          const current = pointerDragRef.current;
          if (!current || current !== dragEntry) return;
          current.active = true;
          current.longPressTimer = null;
          suppressClickRef.current = true;
          setKeyboardGrabbedTaskId(null);
          setOverlayDrag({
            task: current.task,
            x: current.clientX - current.offsetX,
            y: current.clientY - current.offsetY,
            width: current.width,
          });
          const hit = computeDropTargetAtPoint(current.clientX, current.clientY);
          setDropColumnId(hit.columnId);
          setDropIndex(hit.index);
        }, 300);
      }

      pointerDragRef.current = dragEntry;
    },
    [computeDropTargetAtPoint]
  );

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const drag = pointerDragRef.current;
      if (!drag) return;

      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.active) {
        if (drag.pointerType === 'touch') {
          if (Math.hypot(dx, dy) > 8) {
            if (drag.longPressTimer !== null) {
              window.clearTimeout(drag.longPressTimer);
            }
            pointerDragRef.current = null;
          }
          return;
        }
        if (Math.hypot(dx, dy) < 6) return;
        drag.active = true;
        suppressClickRef.current = true;
        setKeyboardGrabbedTaskId(null);
      }

      drag.clientX = e.clientX;
      drag.clientY = e.clientY;
      setOverlayDrag({
        task: drag.task,
        x: e.clientX - drag.offsetX,
        y: e.clientY - drag.offsetY,
        width: drag.width,
      });

      const hit = computeDropTargetAtPoint(e.clientX, e.clientY);
      setDropColumnId(hit.columnId);
      setDropIndex(hit.index);
    };

    const handlePointerUp = () => {
      const drag = pointerDragRef.current;
      if (!drag) return;
      if (drag.longPressTimer !== null) {
        window.clearTimeout(drag.longPressTimer);
      }
      pointerDragRef.current = null;

      if (drag.active) {
        const hit = computeDropTargetAtPoint(drag.clientX, drag.clientY);
        const targetColId = hit.columnId ?? dropColumnId;
        if (targetColId) {
          const colTasks = activeTasks
            .filter((t) => t.columnId === targetColId && t.id !== drag.task.id)
            .sort((a, b) => a.order - b.order);
          const targetOrder =
            hit.index !== null ? hit.index : colTasks.length;

          moveTaskWithFeedback(drag.task.id, targetColId, targetOrder);
        }

        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 60);
      }

      setOverlayDrag(null);
      setDropColumnId(null);
      setDropIndex(null);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [
    activeTasks,
    computeDropTargetAtPoint,
    dropColumnId,
    moveTaskWithFeedback,
  ]);

  // Auto-scroll window near top/bottom viewport edges during active drag
  useEffect(() => {
    if (!overlayDrag) return;
    let rafId = 0;

    const tick = () => {
      const drag = pointerDragRef.current;
      if (!drag || !drag.active) return;

      const edgeThreshold = 76;
      let scrollDeltaY = 0;
      if (drag.clientY < edgeThreshold) {
        scrollDeltaY = -Math.ceil((edgeThreshold - drag.clientY) / 4);
      } else if (drag.clientY > window.innerHeight - edgeThreshold) {
        scrollDeltaY = Math.ceil(
          (drag.clientY - (window.innerHeight - edgeThreshold)) / 4
        );
      }

      if (scrollDeltaY !== 0) {
        window.scrollBy(0, scrollDeltaY);
        const hit = computeDropTargetAtPoint(drag.clientX, drag.clientY);
        setDropColumnId(hit.columnId);
        setDropIndex(hit.index);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [overlayDrag !== null, computeDropTargetAtPoint]);

  const handleArrowNavigateTask = useCallback(
    (e: React.KeyboardEvent<HTMLElement>, task: Task) => {
      const colIdx = board.columns.findIndex((c) => c.id === task.columnId);
      if (colIdx === -1) return;

      const tasksInCol = filteredTasks.filter((t) => t.columnId === task.columnId);
      const pos = tasksInCol.findIndex((t) => t.id === task.id);

      let nextTask: Task | undefined;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        nextTask = tasksInCol[pos + 1] ?? tasksInCol[0];
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        nextTask = tasksInCol[pos - 1] ?? tasksInCol[tasksInCol.length - 1];
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const step = e.key === 'ArrowRight' ? 1 : -1;
        for (let offset = 1; offset <= board.columns.length; offset++) {
          const idx =
            (colIdx + step * offset + board.columns.length) % board.columns.length;
          const col = board.columns[idx];
          const colCards = filteredTasks.filter((t) => t.columnId === col.id);
          if (colCards.length > 0) {
            nextTask = colCards[Math.min(pos, colCards.length - 1)];
            break;
          }
        }
      }

      if (nextTask) {
        document
          .querySelector<HTMLElement>(`[data-task-id="${nextTask.id}"]`)
          ?.focus();
      }
    },
    [board.columns, filteredTasks]
  );

  const handleKeyboardGrabToggle = useCallback(
    (task: Task) => {
      if (keyboardGrabbedTaskId === task.id) {
        setKeyboardGrabbedTaskId(null);
        setDropColumnId(null);
        setDropIndex(null);
        setLiveAnnouncement(`Released "${task.title}".`);
        return;
      }

      const colTasks = filteredTasks.filter((t) => t.columnId === task.columnId);
      const currentIdx = colTasks.findIndex((t) => t.id === task.id);
      const colTitle =
        board.columns.find((c) => c.id === task.columnId)?.title ?? 'column';

      setKeyboardGrabbedTaskId(task.id);
      setDropColumnId(task.columnId);
      setDropIndex(Math.max(0, currentIdx));
      setLiveAnnouncement(
        `Picked up "${task.title}" in ${colTitle}, position ${
          currentIdx + 1
        }. Use arrow keys to move, Space or Enter to drop, Escape to cancel.`
      );
    },
    [board.columns, filteredTasks, keyboardGrabbedTaskId]
  );

  const handleKeyboardMove = useCallback(
    (e: React.KeyboardEvent<HTMLElement>, task: Task) => {
      const currentColId = dropColumnId ?? task.columnId;
      const colIdx = board.columns.findIndex((c) => c.id === currentColId);
      const colTasks = filteredTasks.filter(
        (t) => t.columnId === currentColId && t.id !== task.id
      );
      const currentPos =
        dropIndex !== null ? dropIndex : Math.max(0, colTasks.length);

      if (e.key === 'Escape') {
        e.preventDefault();
        setKeyboardGrabbedTaskId(null);
        setDropColumnId(null);
        setDropIndex(null);
        setLiveAnnouncement(`Cancelled moving "${task.title}".`);
        return;
      }

      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const targetColId = dropColumnId ?? task.columnId;
        const targetOrder = dropIndex ?? colTasks.length;
        const colTitle =
          board.columns.find((c) => c.id === targetColId)?.title ?? 'column';

        moveTaskWithFeedback(task.id, targetColId, targetOrder);
        setKeyboardGrabbedTaskId(null);
        setDropColumnId(null);
        setDropIndex(null);
        setLiveAnnouncement(
          `Dropped "${task.title}" in ${colTitle}, position ${targetOrder + 1}.`
        );

        window.requestAnimationFrame(() => {
          document
            .querySelector<HTMLElement>(`[data-task-id="${task.id}"]`)
            ?.focus();
        });
        return;
      }

      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const nextColIdx =
          e.key === 'ArrowLeft'
            ? Math.max(0, colIdx - 1)
            : Math.min(board.columns.length - 1, colIdx + 1);
        const nextCol = board.columns[nextColIdx];
        if (!nextCol) return;
        const nextTasks = filteredTasks.filter(
          (t) => t.columnId === nextCol.id && t.id !== task.id
        );
        const clampedPos = Math.min(currentPos, nextTasks.length);
        setDropColumnId(nextCol.id);
        setDropIndex(clampedPos);
        setLiveAnnouncement(
          `Moved "${task.title}" over ${nextCol.title}, position ${
            clampedPos + 1
          }.`
        );
        return;
      }

      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const nextPos =
          e.key === 'ArrowUp'
            ? Math.max(0, currentPos - 1)
            : Math.min(colTasks.length, currentPos + 1);
        const colTitle = board.columns[colIdx]?.title ?? 'column';
        setDropColumnId(currentColId);
        setDropIndex(nextPos);
        setLiveAnnouncement(
          `Moved "${task.title}" to position ${nextPos + 1} in ${colTitle}.`
        );
      }
    },
    [
      board.columns,
      dropColumnId,
      dropIndex,
      filteredTasks,
      moveTaskWithFeedback,
    ]
  );

  // Column actions
  const handleAddColumnSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newColumnTitle.trim();
    if (!trimmed) return;
    const newId = `col-${Date.now().toString(36)}`;
    dispatch({
      type: 'column:create',
      column: {
        id: newId,
        title: trimmed,
        tone: 'slate',
      },
      actorName,
    });
    setActiveMobileColumnId(newId);
    setNewColumnTitle('');
    setAddingColumn(false);
  };

  const handleMoveColumnOrder = (
    columnId: string,
    direction: 'left' | 'right'
  ) => {
    const idx = board.columns.findIndex((c) => c.id === columnId);
    if (idx === -1) return;
    const swapIdx = direction === 'left' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= board.columns.length) return;
    const nextIds = board.columns.map((c) => c.id);
    [nextIds[idx], nextIds[swapIdx]] = [nextIds[swapIdx], nextIds[idx]];
    dispatch({ type: 'column:reorder', columnIds: nextIds, actorName });
  };

  // Saved Views actions
  const applySavedView = (sv: SavedView) => {
    setActiveSavedViewId(sv.id);
    const normalizedView: RoomView =
      sv.view === 'roadmap' ? 'timeline' : sv.view;
    setView(normalizedView);
    setSearchQuery(sv.searchQuery);
    setActiveTagFilter(sv.activeTagFilter);
    setTodayOnly(sv.todayOnly);
    setPriorityFilter(sv.priorityFilter);
    setMoreMenuOpen(false);
  };

  const handleSaveCurrentView = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newViewName.trim();
    if (!trimmed) return;
    const created: SavedView = {
      id: `sv-${Date.now().toString(36)}`,
      name: trimmed,
      view:
        view === 'automations' ||
        view === 'prompts' ||
        view === 'ideas' ||
        view === 'notes' ||
        view === 'moodboards' ||
        view === 'decisions' ||
        view === 'pipelines' ||
        view === 'shots' ||
        view === 'breakdown' ||
        view === 'bible' ||
        view === 'recipes' ||
        view === 'failures' ||
        view === 'journal' ||
        view === 'screenplay' ||
        view === 'habits' ||
        view === 'overview' ||
        view === 'roadmaps' ||
        view === 'study'
          ? 'board'
          : view,
      searchQuery,
      activeTagFilter,
      todayOnly,
      priorityFilter,
    };
    updateSavedViews((prev) => [...prev, created]);
    setActiveSavedViewId(created.id);
    setNewViewName('');
    setSavingView(false);
    notifyToast('View saved', `Saved "${trimmed}".`);
  };

  // Export & Import JSON
  const handleExportThemeJson = () => {
    const payload = {
      version: 2,
      exportedAt: new Date().toISOString(),
      appearance: settings,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `atelier-theme-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notifyToast('Theme exported', 'Downloaded appearance settings JSON.');
  };

  const handleImportThemeJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        appearance?: Partial<AppearanceSettings>;
      } & Partial<AppearanceSettings>;
      const candidate = parsed.appearance ?? parsed;
      replaceAppearance(candidate);
      notifyToast('Theme imported', 'Applied appearance settings.');
    } catch {
      notifyToast('Import failed', 'Could not read the selected JSON file.');
    }
  };

  const handleExportBackup = async () => {
    try {
      const payload = await buildWorkspaceExport(
        user.uid,
        board,
        settings,
        savedViews,
        { includeJournal: Boolean(settings.journalIncludeInExport) }
      );
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `atelier-workspace-${dateStamp}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notifyToast(
        'Workspace exported',
        `Saved ${payload.items.length} items and settings.`
      );
    } catch {
      notifyToast('Export failed', 'Could not export workspace data.');
    }
  };

  const handleImportBackup = async (
    payload: WorkspaceExportPayload | BoardState,
    mode: 'merge' | 'replace',
    appearance?: Partial<AppearanceSettings>
  ) => {
    try {
      if ('items' in payload) {
        const result = await applyWorkspaceImport(
          user.uid,
          payload,
          mode,
          board,
          settings,
          savedViews,
          extraItems
        );
        replaceWorkspaceState(result.board, result.extraItems);
        replaceAppearance(result.appearance);
        updateSavedViews(result.savedViews);
        notifyToast(
          mode === 'replace' ? 'Workspace replaced' : 'Workspace merged',
          `Loaded ${result.board.columns.length} columns and ${
            getActiveTasks(result.board.tasks).length
          } active cards.`
        );
      } else {
        dispatch({ type: 'board:replace', board: payload, actorName });
        if (appearance) {
          replaceAppearance(appearance);
        }
        notifyToast(
          'Workspace imported',
          `Loaded ${payload.columns.length} columns and ${payload.tasks.length} cards.`
        );
      }
    } catch {
      notifyToast('Import failed', 'Could not apply imported workspace data.');
    }
  };

  const handleSaveJournalEntry = useCallback(
    async (
      entry: WorkspaceItem<JournalEntryData>,
      options?: { skipUndo?: boolean }
    ) => {
      if (settings.journalEncryption?.enabled) {
        const dek = journalDekRef.current;
        if (!dek) {
          lockJournalNow();
          notifyToast('Journal is locked', 'Unlock Journal to save changes.');
          return;
        }
        const encrypted = await encryptJournalEntry(entry, dek);
        const sig = `${encrypted.updatedAt}:${encrypted.archivedAt ?? 'a'}:${
          encrypted.data.encryptedPayload.ivBase64
        }:${encrypted.data.encryptedPayload.ciphertextBase64.slice(0, 32)}:${
          encrypted.data.encryptedPayload.ciphertextBase64.length
        }`;
        if (journalDekRef.current === dek) {
          setDecryptedJournalMap((prev) => {
            const next = new Map(prev);
            next.set(entry.id, { sig, entry });
            return next;
          });
        }
        upsertWorkspaceItem(encrypted, options);
        return;
      }
      upsertWorkspaceItem(entry, options);
    },
    [
      lockJournalNow,
      notifyToast,
      settings.journalEncryption?.enabled,
      upsertWorkspaceItem,
    ]
  );

  const handleDuplicateJournalEntry = useCallback(
    (entry: WorkspaceItem<JournalEntryData>): WorkspaceItem | null => {
      const now = Date.now();
      const copy: WorkspaceItem<JournalEntryData> = {
        ...entry,
        id: `journal_entry-${now.toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 6)}`,
        title: entry.title ? `${entry.title} (copy)` : 'Untitled entry (copy)',
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      };
      void handleSaveJournalEntry(copy);
      return copy;
    },
    [handleSaveJournalEntry]
  );

  const handleDeleteForeverJournalEntry = useCallback(
    (itemId: string) => {
      if (settings.journalEncryption?.enabled) {
        const decryptedEntry = decryptedJournalMapRef.current.get(itemId)?.entry;
        if (decryptedEntry) {
          const candidateFileIds = extractJournalFileIds(decryptedEntry);
          if (candidateFileIds.length > 0) {
            const stillReferenced = collectNonJournalReferencedFileIds(extraItems);
            for (const task of board.tasks) {
              for (const att of task.attachments ?? []) {
                if (att.value?.startsWith('file://')) {
                  stillReferenced.add(att.value.slice('file://'.length));
                }
              }
            }
            for (const [otherId, cached] of decryptedJournalMapRef.current.entries()) {
              if (otherId === itemId) continue;
              for (const fid of extractJournalFileIds(cached.entry)) {
                stillReferenced.add(fid);
              }
            }
            for (const fid of candidateFileIds) {
              if (!stillReferenced.has(fid)) {
                void deleteImage(fid, user.uid).catch(() => {});
              }
            }
          }
          setDecryptedJournalMap((prev) => {
            if (!prev.has(itemId)) return prev;
            const next = new Map(prev);
            next.delete(itemId);
            return next;
          });
        }
      }
      deleteForeverWorkspaceItem(itemId);
    },
    [
      board.tasks,
      deleteForeverWorkspaceItem,
      extraItems,
      settings.journalEncryption?.enabled,
      user.uid,
    ]
  );

  const handleExportJournalPlainText = useCallback(() => {
    if (isJournalPrivateLocked) {
      throw new Error('Unlock your journal before exporting plain text.');
    }
    const activeDecrypted = publicExtraItems.filter(
      (i): i is WorkspaceItem<JournalEntryData> =>
        isJournalEntryItem(i) &&
        !isItemArchived(i) &&
        !isEncryptedJournalEntry(i)
    );
    const text = formatJournalPlainTextExport(activeDecrypted);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `atelier-journal-plaintext-${dateStamp}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    notifyToast(
      'Plain-text backup saved',
      `Exported ${activeDecrypted.length} journal ${
        activeDecrypted.length === 1 ? 'entry' : 'entries'
      }.`
    );
  }, [isJournalPrivateLocked, notifyToast, publicExtraItems]);

  const handleExportJournalEncrypted = useCallback(async () => {
    const encMeta = settings.journalEncryption;
    if (!encMeta?.enabled) {
      throw new Error(
        'Turn on journal encryption before exporting an encrypted backup.'
      );
    }
    const [{ items: rawItems }, allFiles] = await Promise.all([
      fetchUserWorkspaceOnce(user.uid),
      serializeAllUserImages(user.uid),
    ]);
    const payload = await buildEncryptedJournalBackup({
      metadata: encMeta,
      rawItems,
      files: allFiles,
      dek: journalDekRef.current,
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `atelier-journal-encrypted-${dateStamp}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notifyToast(
      'Encrypted backup saved',
      `Exported ${payload.entries.length} encrypted journal ${
        payload.entries.length === 1 ? 'entry' : 'entries'
      }.`
    );
  }, [notifyToast, settings.journalEncryption, user.uid]);

  const handleRestoreEncryptedJournalBackup = useCallback(
    async (
      backup: EncryptedJournalBackupPayload,
      passphrase: string,
      mode: 'merge' | 'replace'
    ) => {
      const encryptionActive = Boolean(settings.journalEncryption?.enabled);
      const activeDek = journalDekRef.current;
      if (encryptionActive && !activeDek) {
        throw new Error(
          'Unlock your journal first before restoring a backup into your encrypted journal.'
        );
      }

      const { entries: restoredPlain, backupKey } =
        await decryptBackupEntriesWithPassphrase(backup, passphrase);

      const nonJournalFileIds = collectNonJournalReferencedFileIds(extraItems);
      for (const task of board.tasks) {
        for (const att of task.attachments ?? []) {
          if (att.value?.startsWith('file://')) {
            nonJournalFileIds.add(att.value.slice('file://'.length));
          }
        }
      }

      const fileIdRemap = new Map<string, string>();
      const imagesToUpload: StoredImageRecord[] = [];

      for (const f of backup.files ?? []) {
        if (
          f.mimeType !== 'application/octet-stream' ||
          !f.ivBase64 ||
          !f.ciphertextBase64
        ) {
          continue;
        }
        try {
          const storedInput: StoredImageRecord = {
            id: f.id,
            ownerItemId: 'journal_restore',
            name: f.name || 'Encrypted image',
            mimeType: 'application/octet-stream',
            width: 1,
            height: 1,
            sizeBytes: f.size,
            dataUrl: '',
            createdAt: typeof f.createdAt === 'number' ? f.createdAt : Date.now(),
            encryptionVersion: 1,
            ivBase64: f.ivBase64,
            ciphertextBase64: f.ciphertextBase64,
          };
          const plainImg = await prepareDecryptedImageRecord(
            storedInput,
            backupKey
          );
          let targetId = f.id;
          if (nonJournalFileIds.has(f.id)) {
            targetId = `file-${Date.now().toString(36)}-${Math.random()
              .toString(36)
              .slice(2, 6)}`;
            fileIdRemap.set(f.id, targetId);
          }

          if (encryptionActive && activeDek) {
            const reEncrypted = await prepareEncryptedImageRecord(
              plainImg,
              activeDek,
              {
                forcedId: targetId,
                ownerItemId: 'journal_restore',
              }
            );
            imagesToUpload.push(reEncrypted);
          } else {
            imagesToUpload.push({
              ...plainImg,
              id: targetId,
            });
          }
        } catch {
          // Skip unreadable attachment
        }
      }

      if (imagesToUpload.length > 0) {
        await batchUploadImageRecords(user.uid, imagesToUpload);
      }

      const remappedEntries = restoredPlain.map((entry) => {
        if (fileIdRemap.size === 0) return entry;
        let nextBody = entry.body;
        for (const [oldId, newId] of fileIdRemap.entries()) {
          const oldRef = `file://${oldId}`;
          const newRef = `file://${newId}`;
          if (nextBody.includes(oldRef)) {
            nextBody = nextBody.split(oldRef).join(newRef);
          }
        }
        const nextSketches = Array.isArray(entry.data?.sketches)
          ? entry.data.sketches.map((s) => {
              if (!s.startsWith('file://')) return s;
              const fid = s.slice('file://'.length);
              const mapped = fileIdRemap.get(fid);
              return mapped ? `file://${mapped}` : s;
            })
          : [];
        return {
          ...entry,
          body: nextBody,
          data: {
            ...entry.data,
            sketches: nextSketches,
          },
        };
      });

      let restoredItemsToApply: WorkspaceItem[] = remappedEntries;
      if (encryptionActive && activeDek) {
        const encryptedRestored: WorkspaceItem<EncryptedJournalEntryData>[] = [];
        const decUpdates = new Map<
          string,
          { sig: string; entry: WorkspaceItem<JournalEntryData> }
        >();
        for (const entry of remappedEntries) {
          const enc = await encryptJournalEntry(entry, activeDek);
          encryptedRestored.push(enc);
          const sig = `${enc.updatedAt}:${enc.archivedAt ?? 'a'}:${
            enc.data.encryptedPayload.ivBase64
          }:${enc.data.encryptedPayload.ciphertextBase64.slice(0, 32)}:${
            enc.data.encryptedPayload.ciphertextBase64.length
          }`;
          decUpdates.set(entry.id, { sig, entry });
        }
        restoredItemsToApply = encryptedRestored;
        setDecryptedJournalMap((prev) => {
          const next = mode === 'replace' ? new Map() : new Map(prev);
          for (const [id, val] of decUpdates.entries()) {
            next.set(id, val);
          }
          return next;
        });
      }

      const nonJournal = extraItems.filter((i) => i.type !== 'journal_entry');
      let nextExtra: WorkspaceItem[];
      if (mode === 'replace') {
        nextExtra = [...restoredItemsToApply, ...nonJournal];
      } else {
        const restoredById = new Map(restoredItemsToApply.map((e) => [e.id, e]));
        const keptExisting = extraItems.filter(
          (i) => i.type === 'journal_entry' && !restoredById.has(i.id)
        );
        nextExtra = [...restoredItemsToApply, ...keptExisting, ...nonJournal];
      }

      replaceWorkspaceState(board, nextExtra);
      notifyToast(
        mode === 'replace' ? 'Journal replaced' : 'Journal merged',
        `Restored ${remappedEntries.length} journal ${
          remappedEntries.length === 1 ? 'entry' : 'entries'
        }.`
      );
    },
    [
      board,
      extraItems,
      notifyToast,
      replaceWorkspaceState,
      settings.journalEncryption?.enabled,
      user.uid,
    ]
  );

  const handleConfirmEnableJournalEncryption = useCallback(
    async ({
      metadata,
      dataKey,
    }: {
      metadata: JournalEncryptionMetadata;
      dataKey: CryptoKey;
    }) => {
      journalMigrationCancelRef.current = false;
      journalDekRef.current = dataKey;
      setJournalDek(dataKey);
      setJournalLocked(false);

      if (appearanceSnapshotRef.current) {
        appearanceSnapshotRef.current = {
          ...appearanceSnapshotRef.current,
          journalEncryption: metadata,
          journalPinHash: null,
        };
      }
      updateSettings({
        journalEncryption: metadata,
        journalPinHash: null,
      });
      window.setTimeout(() => {
        void flushPendingAppearance();
      }, 20);
      notifyToast('Encryption enabled', 'Encrypting journal entries in the background.');
    },
    [flushPendingAppearance, notifyToast, updateSettings]
  );

  const handleChangeJournalPassphrase = useCallback(
    async (options: {
      currentSecret: string;
      secretType: 'passphrase' | 'recovery';
      newPassphrase: string;
    }) => {
      const currentMeta = settings.journalEncryption;
      if (!currentMeta?.enabled) {
        throw new Error('Journal encryption is not enabled.');
      }
      const nextMeta = await rewrapJournalPassphrase({
        metadata: currentMeta,
        currentSecret: options.currentSecret,
        secretType: options.secretType,
        newPassphrase: options.newPassphrase,
      });
      if (appearanceSnapshotRef.current) {
        appearanceSnapshotRef.current = {
          ...appearanceSnapshotRef.current,
          journalEncryption: nextMeta,
        };
      }
      updateSettings({ journalEncryption: nextMeta });
      window.setTimeout(() => {
        void flushPendingAppearance();
      }, 20);
      notifyToast('Passphrase updated', 'Re-wrapped journal encryption key.');
    },
    [flushPendingAppearance, notifyToast, settings.journalEncryption, updateSettings]
  );

  const handleDisableJournalEncryption = useCallback(
    async (passphrase: string) => {
      const currentMeta = settings.journalEncryption;
      if (!currentMeta?.enabled) {
        throw new Error('Journal encryption is not enabled.');
      }
      const dek = await unlockJournalWithPassphrase(passphrase, currentMeta);
      if (!dek) {
        throw new Error('Incorrect passphrase.');
      }

      if (journalMigrationRunningRef.current) {
        journalMigrationCancelRef.current = true;
        for (let attempt = 0; attempt < 20; attempt++) {
          if (!journalMigrationRunningRef.current) break;
          await new Promise((resolve) => window.setTimeout(resolve, 50));
        }
      }

      journalMigrationCancelRef.current = false;
      journalMigrationRunningRef.current = true;
      journalDekRef.current = dek;
      setJournalDek(dek);
      setJournalLocked(false);

      const decryptingMeta: JournalEncryptionMetadata = {
        ...currentMeta,
        migrationState: 'decrypting',
      };
      if (appearanceSnapshotRef.current) {
        appearanceSnapshotRef.current = {
          ...appearanceSnapshotRef.current,
          journalEncryption: decryptingMeta,
        };
      }
      updateSettings({ journalEncryption: decryptingMeta });
      window.setTimeout(() => {
        void flushPendingAppearance();
      }, 20);

      try {
        const res = await runJournalDecryptionMigration({
          uid: user.uid,
          dek,
          onBatchProgress: (progress) => setJournalMigrationProgress(progress),
          isCancelled: () => journalMigrationCancelRef.current,
        });
        if (!res.cancelled) {
          if (appearanceSnapshotRef.current) {
            appearanceSnapshotRef.current = {
              ...appearanceSnapshotRef.current,
              journalEncryption: null,
            };
          }
          updateSettings({ journalEncryption: null });
          window.setTimeout(() => {
            void flushPendingAppearance();
          }, 20);
          journalDekRef.current = null;
          setJournalDek(null);
          setJournalLocked(false);
          setDecryptedJournalMap(new Map());
          clearDecryptedJournalImagesFromCache(user.uid);
          notifyToast(
            'Journal encryption turned off',
            'Restored plain-text journal entries.'
          );
        }
      } finally {
        journalMigrationRunningRef.current = false;
        setJournalMigrationProgress(null);
      }
    },
    [
      flushPendingAppearance,
      notifyToast,
      settings.journalEncryption,
      updateSettings,
      user.uid,
    ]
  );

  const activeSkill = useMemo(() => {
    if (!selectedSkillId) return null;
    const found = extraItems.find(
      (i): i is WorkspaceItem<SkillItemData> =>
        isSkillItem(i) && i.id === selectedSkillId && !isItemArchived(i)
    );
    return found ?? null;
  }, [extraItems, selectedSkillId]);

  const handleMakeProjectCardFromSkill = useCallback(
    (skill: WorkspaceItem<SkillItemData>) => {
      const card = buildBoardCardFromSkill(skill, board.columns);
      dispatch({ type: 'task:create', task: card, actorName });
      if (!skill.links.includes(card.id)) {
        upsertWorkspaceItem(
          {
            ...skill,
            links: [...skill.links, card.id],
            updatedAt: Date.now(),
          },
          { skipUndo: true }
        );
      }
      notifyToast(
        'Card created',
        `Added "${card.title}" to ${board.columns[0]?.title ?? 'board'}.`,
        {
          actionLabel: 'Undo',
          onAction: undo,
        }
      );
    },
    [actorName, board.columns, dispatch, notifyToast, undo, upsertWorkspaceItem]
  );

  const handleApplySkillMarkdownImport = useCallback(
    (preview: SkillImportPreview) => {
      const prevFilmSettings = {
        filmShotSizes: settings.filmShotSizes ?? [],
        filmCameraAngles: settings.filmCameraAngles ?? [],
        filmCameraMovements: settings.filmCameraMovements ?? [],
      };
      const applied = applySkillMarkdownImport(preview, extraItems);
      replaceWorkspaceState(board, applied.nextExtraItems);
      const settingsPatch: Partial<AppearanceSettings> = {};
      if (applied.filmShotSizes) {
        settingsPatch.filmShotSizes = applied.filmShotSizes;
      }
      if (applied.filmCameraAngles) {
        settingsPatch.filmCameraAngles = applied.filmCameraAngles;
      }
      if (applied.filmCameraMovements) {
        settingsPatch.filmCameraMovements = applied.filmCameraMovements;
      }
      if (Object.keys(settingsPatch).length > 0) {
        updateSettings(settingsPatch);
      }
      setView('roadmaps');
      setRoadmapsSubroute(null);
      notifyToast(
        'Markdown imported',
        `${preview.previewLabel}${
          applied.createdRoadmaps.length > 0
            ? ` · Created ${applied.createdRoadmaps.join(', ')}`
            : ''
        }.`,
        {
          actionLabel: 'Undo',
          onAction: () => {
            undo();
            if (Object.keys(settingsPatch).length > 0) {
              updateSettings(prevFilmSettings);
            }
          },
        }
      );
    },
    [
      board,
      extraItems,
      notifyToast,
      replaceWorkspaceState,
      settings.filmCameraAngles,
      settings.filmCameraMovements,
      settings.filmShotSizes,
      undo,
      updateSettings,
    ]
  );

  const openAppearancePanel = (initialTab: StudioTab = 'themes') => {
    appearanceSnapshotRef.current = settings;
    setCustomizeInitialTab(initialTab);
    setShowCustomize(true);
    setMoreMenuOpen(false);
  };

  const cycleTheme = () => {
    const order: ThemeId[] = ['system', 'paper', 'ink'];
    const next = order[(order.indexOf(settings.theme) + 1) % order.length];
    updateSettings({ theme: next });
  };

  const togglePaperInkTheme = () => {
    updateSettings({
      theme: resolvedTheme.id === 'ink' ? 'paper' : 'ink',
    });
  };

  const toggleSidebarGroupCollapse = (group: SidebarGroupId) => {
    const current = settings.sidebarCollapsedGroups ?? [];
    const exists = current.includes(group);
    updateSettings({
      sidebarCollapsedGroups: exists
        ? current.filter((g) => g !== group)
        : [...current, group],
    });
  };

  const togglePinRoom = (roomId: RoomView) => {
    const current = settings.pinnedRooms ?? [];
    const exists = current.includes(roomId);
    updateSettings({
      pinnedRooms: exists
        ? current.filter((id) => id !== roomId)
        : [...current, roomId],
    });
  };

  const themeLabel =
    settings.theme === 'system'
      ? `System (${resolvedTheme.name})`
      : resolvedTheme.name;

  const hasCustomImage =
    settings.backdropMode === 'image' &&
    Boolean(settings.customImageUrl.trim()) &&
    !bgImgError;

  const activeMobileColumn =
    board.columns.find((c) => c.id === activeMobileColumnId) ?? board.columns[0];
  const activeMobileColIndex = activeMobileColumn
    ? board.columns.findIndex((c) => c.id === activeMobileColumn.id)
    : 0;
  const activeMobileColCount = activeMobileColumn
    ? filteredTasks.filter((t) => t.columnId === activeMobileColumn.id).length
    : 0;

  const renderColumnCardProps = (column: typeof board.columns[number], colIndex: number) => {
    const colTasks = filteredTasks.filter((t) => t.columnId === column.id);
    return (
      <KanbanColumn
        column={column}
        columnIndex={colIndex}
        totalColumns={board.columns.length}
        allColumns={board.columns}
        tasks={colTasks}
        tags={board.tags}
        presence={presence}
        currentClientId={clientId}
        activeTagFilter={activeTagFilter}
        draggingTaskId={overlayDrag?.task.id ?? null}
        keyboardGrabbedTaskId={keyboardGrabbedTaskId}
        focusedTaskId={
          drawerState.open && drawerState.mode === 'edit'
            ? drawerState.taskId
            : null
        }
        unsyncedItemIds={unsyncedItemIds}
        isDropTarget={dropColumnId === column.id}
        dropIndex={dropColumnId === column.id ? dropIndex : null}
        cardDensity={settings.cardDensity}
        animationsEnabled={!motionOff}
        animationIntensity={settings.animationIntensity}
        onSelectTask={handleOpenTask}
        onAddTask={(columnId) =>
          setDrawerState({
            open: true,
            mode: 'create',
            columnId,
          })
        }
        onQuickAddTask={handleQuickAddInColumn}
        onTagClick={(tagId) =>
          setActiveTagFilter((prev) => (prev === tagId ? null : tagId))
        }
        onInlineUpdateTask={(taskId, patch) => {
          dispatch({
            type: 'task:update',
            taskId,
            patch,
            actorName,
          });
          notifyToast('Card updated', 'Saved inline edit.', {
            actionLabel: 'Undo',
            onAction: undo,
          });
        }}
        onMoveTaskToColumn={(taskId, toColumnId) =>
          moveTaskWithFeedback(taskId, toColumnId, 999)
        }
        onDuplicateTask={handleDuplicateTask}
        onSaveAsTemplate={handleSaveCardAsTemplate}
        onDeleteTask={handleArchiveTask}
        onDeleteForeverTask={handleDeleteForeverTask}
        onUpdateColumn={(columnId, patch) =>
          dispatch({
            type: 'column:update',
            columnId,
            patch,
            actorName,
          })
        }
        onDeleteColumn={(columnId) =>
          dispatch({
            type: 'column:delete',
            columnId,
            actorName,
          })
        }
        onMoveColumnOrder={handleMoveColumnOrder}
        onPointerDragStart={handlePointerDragStart}
        onKeyboardGrabToggle={handleKeyboardGrabToggle}
        onKeyboardMove={handleKeyboardMove}
        onArrowNavigateTask={handleArrowNavigateTask}
      />
    );
  };

  return (
    <MotionConfig reducedMotion={motionOff ? 'always' : 'user'}>
      <div className="relative min-h-[100dvh] w-full flex bg-[var(--bg-page)] text-[var(--text-primary)] safe-area-shell">
        {/* Screen-reader live region */}
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {liveAnnouncement}
        </div>

        {/* Optional Static Custom Backdrop Image (off by default) */}
        {hasCustomImage && (
          <div className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden">
            <img
              src={settings.customImageUrl}
              alt=""
              referrerPolicy="no-referrer"
              onError={() => setBgImgError(true)}
              className="w-full h-full object-cover"
            />
            <div
              className="absolute inset-0"
              style={{
                backgroundColor: 'var(--bg-page)',
                opacity: Math.max(0.4, Math.min(0.96, settings.scrimOpacity / 100)),
              }}
            />
          </div>
        )}

        {/* Left Desktop Sidebar (hidden in distraction-free Notes or Canvas pop-out mode) */}
        {!(
          (distractionFreeNotes && view === 'notes') ||
          (isCanvasPopout && view === 'moodboards')
        ) && (
          <Sidebar
            activeView={view}
            collapsed={Boolean(settings.sidebarCollapsed)}
            resolvedThemeId={resolvedTheme.id === 'ink' ? 'ink' : 'paper'}
            editorialSerif={settings.fontPair === 'editorial-serif'}
            studyDueCount={studyDueCount}
            collapsedGroups={settings.sidebarCollapsedGroups}
            pinnedRooms={settings.pinnedRooms}
            hiddenRooms={settings.hiddenRooms}
            roomOrderByGroup={settings.roomOrderByGroup}
            onSelectView={selectRoomView}
            onToggleCollapse={() =>
              updateSettings({ sidebarCollapsed: !settings.sidebarCollapsed })
            }
            onToggleGroupCollapse={toggleSidebarGroupCollapse}
            onTogglePinRoom={togglePinRoom}
            onOpenSettings={() => openAppearancePanel('themes')}
            onToggleTheme={togglePaperInkTheme}
          />
        )}

        <div
          className={`flex-1 min-w-0 flex flex-col min-h-[100dvh] ${
            (distractionFreeNotes && view === 'notes') ||
            (isCanvasPopout && view === 'moodboards')
              ? ''
              : 'mobile-bottom-clearance'
          }`}
        >
          {/* Quiet 56px Slim Top Bar */}
          {!(
            (distractionFreeNotes && view === 'notes') ||
            (isCanvasPopout && view === 'moodboards')
          ) && (
            <header className="sticky top-0 z-30 shrink-0 h-14 px-3 min-[380px]:px-4 min-[700px]:px-6 border-b border-[var(--border-hairline)] bg-[var(--bg-page)] flex items-center justify-between gap-2 min-[700px]:gap-4">
            {/* Phone (<700px) full-width search bar */}
            {searchOpen ? (
              <div className="min-[700px]:hidden relative flex items-center gap-2 w-full">
                <div className="relative flex-1 flex items-center min-w-0">
                  <Search
                    className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 pointer-events-none"
                    strokeWidth={1.5}
                  />
                  <input
                    ref={mobileSearchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setActiveSavedViewId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setSearchQuery('');
                        setSearchOpen(false);
                      } else if (
                        e.key === 'Enter' &&
                        globalSearchRoomMatches.length > 0 &&
                        view !== 'board' &&
                        view !== 'list'
                      ) {
                        e.preventDefault();
                        selectRoomView(globalSearchRoomMatches[0].id);
                        setSearchQuery('');
                        setSearchOpen(false);
                      }
                    }}
                    placeholder="Search cards, rooms, or #tags"
                    aria-label="Search cards and rooms"
                    className="w-full rounded-[6px] pl-9 pr-3 py-1.5 bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  data-tap-target
                  onClick={() => {
                    setSearchQuery('');
                    setSearchOpen(false);
                  }}
                  aria-label="Close search"
                  className="flex items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" strokeWidth={1.5} />
                </button>

                {searchQuery.trim().length > 0 &&
                  (globalSearchRoomMatches.length > 0 ||
                    globalSearchItemGroups.length > 0) && (
                    <div className="absolute left-0 right-0 top-12 z-40 max-h-[60vh] overflow-y-auto rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1.5 text-[13px]">
                      {globalSearchRoomMatches.length > 0 && (
                        <div>
                          <div className="px-3 py-1 text-[11px] text-[var(--text-muted)]">
                            Rooms
                          </div>
                          {globalSearchRoomMatches.map((rm) => (
                            <button
                              key={rm.id}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                selectRoomView(rm.id);
                                setSearchQuery('');
                                setSearchOpen(false);
                              }}
                              className="w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                            >
                              <span>{rm.label}</span>
                              <span className="text-[11px] text-[var(--text-muted)]">
                                {rm.isHidden ? `${rm.group} · Hidden` : rm.group}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      {globalSearchItemGroups.map((grp) => (
                        <div key={grp.type}>
                          <div className="px-3 py-1 text-[11px] text-[var(--text-muted)]">
                            {grp.label}
                          </div>
                          {grp.items.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                handleOpenWorkspaceItem(item);
                                setSearchQuery('');
                                setSearchOpen(false);
                              }}
                              className="w-full px-3 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] truncate cursor-pointer"
                            >
                              {item.type === 'journal_entry'
                                ? getJournalEntryDisplayTitle(
                                    item as WorkspaceItem<JournalEntryData>
                                  )
                                : item.title}
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
              </div>
            ) : null}

            {/* Left: Page Title + Subtle Autosave Status */}
            <div
              className={`items-center gap-3 min-w-0 flex-1 ${
                searchOpen ? 'hidden min-[700px]:flex' : 'flex'
              }`}
            >
              <a
                href="#/board"
                onClick={(e) => {
                  e.preventDefault();
                  setView('board');
                }}
                className={`min-[700px]:hidden min-w-0 truncate text-[var(--text-primary)] ${
                  settings.fontPair === 'editorial-serif'
                    ? 'font-serif-editorial text-[18px] leading-none'
                    : 'text-[15px] font-medium tracking-tight'
                }`}
              >
                Atelier Board
              </a>

              <span className="hidden min-[700px]:inline text-[15px] font-medium text-[var(--text-primary)] truncate">
                {VIEW_LABELS[view]}
              </span>

              <span
                className="text-[12px] shrink-0 max-w-[260px] truncate"
                style={
                  effectiveTopBarSyncStatus.status === 'error'
                    ? { color: 'var(--accent)' }
                    : { color: 'var(--text-muted)' }
                }
                title={effectiveTopBarSyncStatus.label}
              >
                {effectiveTopBarSyncStatus.label}
              </span>
            </div>

          {/* Right Controls: Focus, Search, +, Filter, ... */}
          <div
            className={`items-center gap-0 min-[380px]:gap-0.5 min-[700px]:gap-1.5 shrink-0 ${
              searchOpen ? 'hidden min-[700px]:flex' : 'flex'
            }`}
          >
            <FocusTimerControl
              enabled={Boolean(settings.focusTimerEnabled)}
              soundEnabled={Boolean(settings.focusTimerSound)}
              soundVolume={settings.soundVolume}
              presets={settings.focusPresets ?? [15, 25, 50]}
              breakMinutes={settings.focusBreakMinutes ?? 5}
              tasks={board.tasks}
              columns={board.columns}
              openSignal={focusOpenSignal}
              subjectStartRequest={subjectTimerRequest}
              storedSession={remoteFocusTimer}
              sessionHydrated={isRemoteSettingsHydrated}
              onPersistSession={persistFocusTimerSession}
              onUpdatePresets={(nextPresets) =>
                updateSettings({ focusPresets: nextPresets })
              }
              onRecordFocusSession={recordFocusSession}
            />

            {/* Search button (desktop expands inline; mobile opens full-width above) */}
            {(searchOpen || searchQuery) ? (
              <div className="hidden min-[700px]:flex relative items-center">
                <Search
                  className="w-4 h-4 text-[var(--text-secondary)] absolute left-2.5 pointer-events-none"
                  strokeWidth={1.5}
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchOpen(true);
                    setActiveSavedViewId(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setSearchQuery('');
                      setSearchOpen(false);
                    } else if (
                      e.key === 'Enter' &&
                      globalSearchRoomMatches.length > 0 &&
                      view !== 'board' &&
                      view !== 'list'
                    ) {
                      e.preventDefault();
                      selectRoomView(globalSearchRoomMatches[0].id);
                      setSearchQuery('');
                      setSearchOpen(false);
                    }
                  }}
                  onBlur={() => {
                    setSearchOpen(false);
                  }}
                  placeholder="Search cards or rooms"
                  aria-label="Search cards and rooms"
                  className="w-52 rounded-[6px] pl-8 pr-7 py-1 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchOpen(false);
                  }}
                  aria-label="Close search"
                  className="absolute right-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                </button>

                {searchOpen &&
                  searchQuery.trim().length > 0 &&
                  (globalSearchRoomMatches.length > 0 ||
                    globalSearchItemGroups.length > 0) && (
                    <div className="absolute right-0 top-9 z-40 w-72 max-h-[55vh] overflow-y-auto kanban-scroll rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1.5 text-[12px]">
                      {globalSearchRoomMatches.length > 0 && (
                        <div>
                          <div className="px-3 py-1 text-[11px] text-[var(--text-muted)]">
                            Rooms
                          </div>
                          {globalSearchRoomMatches.map((rm) => (
                            <button
                              key={rm.id}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                selectRoomView(rm.id);
                                setSearchQuery('');
                                setSearchOpen(false);
                              }}
                              className="w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                            >
                              <span>{rm.label}</span>
                              <span className="text-[11px] text-[var(--text-muted)]">
                                {rm.isHidden ? `${rm.group} · Hidden` : rm.group}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      {globalSearchItemGroups.map((grp) => (
                        <div key={grp.type}>
                          <div className="px-3 py-1 text-[11px] text-[var(--text-muted)]">
                            {grp.label}
                          </div>
                          {grp.items.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                handleOpenWorkspaceItem(item);
                                setSearchQuery('');
                                setSearchOpen(false);
                              }}
                              className="w-full px-3 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] truncate cursor-pointer"
                            >
                              {item.type === 'journal_entry'
                                ? getJournalEntryDisplayTitle(
                                    item as WorkspaceItem<JournalEntryData>
                                  )
                                : item.title}
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
              </div>
            ) : null}

            <button
              type="button"
              data-tap-target
              onClick={() => setSearchOpen(true)}
              aria-label="Search cards (/)"
              title="Search cards (/)"
              className={`relative p-2 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors flex items-center justify-center cursor-pointer ${
                searchOpen || searchQuery ? 'min-[700px]:hidden' : ''
              }`}
            >
              <Search className="w-4 h-4" strokeWidth={1.5} />
              {searchQuery.trim() && (
                <span className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-[var(--text-primary)]" />
              )}
            </button>

            {/* + Create Menu */}
            <div className="relative" ref={plusMenuRef}>
              <button
                type="button"
                data-tap-target
                onClick={() => {
                  setPlusMenuOpen((prev) => !prev);
                  setFilterMenuOpen(false);
                  setMoreMenuOpen(false);
                }}
                aria-label="Create card or column"
                aria-expanded={plusMenuOpen}
                title="New card or column"
                className="p-2 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors flex items-center justify-center cursor-pointer"
              >
                <Plus className="w-4 h-4" strokeWidth={1.5} />
              </button>

              {plusMenuOpen && (
                <div className="absolute right-0 top-12 min-[700px]:top-10 z-40 w-48 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]">
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      setShowQuickCapture(true);
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                  >
                    <span>Quick capture</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">C</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      const colId =
                        board.columns.find((c) => c.id === 'col-todo')?.id ??
                        board.columns[0]?.id ??
                        'col-todo';
                      setDrawerState({
                        open: true,
                        mode: 'create',
                        columnId: colId,
                      });
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                  >
                    <span>New card</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">N</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      setShowTemplatePicker(true);
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    New from template
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenProject();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    New project
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      setView('ideas');
                      setIdeaFocusSignal((n) => n + 1);
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    New idea
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenNote();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                  >
                    <span>New note</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {view === 'notes' ? 'N' : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenMoodboard();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                  >
                    <span>New canvas</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {view === 'moodboards' ? 'N' : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenPrompt();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                  >
                    <span>New prompt</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {view === 'prompts' ? 'N' : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenDecision();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                  >
                    <span>New decision</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {view === 'decisions' ? 'N' : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenHabit();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                  >
                    <span>New habit</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {view === 'habits' ? 'N' : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenSubject();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                  >
                    <span>New subject</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {view === 'study' ? 'N' : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenProduction();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                  >
                    <span>New production</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {view === 'pipelines' ? 'N' : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleOpenNewShot();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                  >
                    <span>New shot</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {view === 'shots' ? 'N' : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenProp();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    New prop (Breakdown)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenBibleEntry('character');
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    New character (Bible)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenBibleEntry('location');
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    New location (Bible)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenBibleEntry('look');
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    New look (Bible)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenRecipe();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    New recipe
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenFailure();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    New failure
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleOpenNewDream();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                  >
                    <span>New dream</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {(settings.shortcuts.newDream || 'D').toUpperCase()}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleOpenNewDailyReflection();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    New reflection
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      handleCreateAndOpenScreenplay();
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                  >
                    <span>New screenplay</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {view === 'screenplay' ? 'N' : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      if (view !== 'board' && view !== 'list') setView('board');
                      setQuickAddOpen(true);
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    Quick add phrase
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      setView('board');
                      setAddingColumn(true);
                    }}
                    className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                  >
                    <span>Add column</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      Shift+C
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* Filter Popover */}
            <div className="relative" ref={filterMenuRef}>
              <button
                type="button"
                data-tap-target
                onClick={() => {
                  setFilterMenuOpen((prev) => !prev);
                  setPlusMenuOpen(false);
                  setMoreMenuOpen(false);
                }}
                aria-label="Filter cards"
                aria-expanded={filterMenuOpen}
                title="Filter"
                className="relative p-2 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors flex items-center justify-center cursor-pointer"
              >
                <ListFilter className="w-4 h-4" strokeWidth={1.5} />
                {(activeTagFilter ||
                  activeProjectFilter ||
                  priorityFilter !== 'all' ||
                  todayOnly) && (
                  <span className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-[var(--text-primary)]" />
                )}
              </button>

              {filterMenuOpen && (
                <div className="fixed left-4 right-4 top-16 min-[700px]:fixed min-[700px]:left-auto min-[700px]:right-14 min-[700px]:top-14 z-40 min-[700px]:w-64 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] p-3 space-y-3 text-[13px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium text-[var(--text-primary)]">
                      Filters
                    </span>
                    {(activeTagFilter ||
                      activeProjectFilter ||
                      priorityFilter !== 'all' ||
                      todayOnly ||
                      activeSavedViewId) && (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTagFilter(null);
                          setActiveProjectFilter(null);
                          setPriorityFilter('all');
                          setTodayOnly(false);
                          setActiveSavedViewId(null);
                        }}
                        className="text-[12px] text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                      >
                        Clear all
                      </button>
                    )}
                  </div>

                  <div>
                    <span className="block text-[12px] text-[var(--text-secondary)] mb-1.5">
                      Tag
                    </span>
                    <div className="max-h-40 overflow-y-auto kanban-scroll divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px]">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTagFilter(null);
                          setActiveSavedViewId(null);
                        }}
                        className={`w-full px-2.5 py-1.5 text-left text-[12px] flex items-center justify-between hover:bg-[var(--bg-subtle)] cursor-pointer ${
                          activeTagFilter === null
                            ? 'text-[var(--text-primary)] font-medium bg-[var(--bg-subtle)]/50'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        <span>All tags</span>
                        <span className="tabular-nums">{activeTasks.length}</span>
                      </button>
                      {filterTagsWithCounts.map(({ tag, count }) => {
                        const isSelected = activeTagFilter === tag.id;
                        return (
                          <button
                            key={tag.id}
                            type="button"
                            onClick={() => {
                              setActiveTagFilter(isSelected ? null : tag.id);
                              setActiveSavedViewId(null);
                            }}
                            className={`w-full px-2.5 py-1.5 text-left text-[12px] flex items-center justify-between hover:bg-[var(--bg-subtle)] cursor-pointer ${
                              isSelected
                                ? 'text-[var(--text-primary)] font-medium bg-[var(--bg-subtle)]/50'
                                : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            <span className="truncate">
                              #{normalizeTagName(tag.name)}
                            </span>
                            <span className="tabular-nums shrink-0">{count}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="filter-project-select"
                      className="block text-[12px] text-[var(--text-secondary)] mb-1"
                    >
                      Project
                    </label>
                    <select
                      id="filter-project-select"
                      value={activeProjectFilter ?? ''}
                      onChange={(e) => {
                        setActiveProjectFilter(e.target.value || null);
                        setActiveSavedViewId(null);
                      }}
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    >
                      <option value="">All projects</option>
                      {activeProjects.map((proj) => (
                        <option key={proj.id} value={proj.id}>
                          {proj.title}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                      Priority
                    </label>
                    <select
                      value={priorityFilter}
                      onChange={(e) => {
                        setPriorityFilter(e.target.value as Priority | 'all');
                        setActiveSavedViewId(null);
                      }}
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    >
                      <option value="all">All priorities</option>
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </select>
                  </div>

                  <label className="flex items-center justify-between text-[12px] text-[var(--text-primary)] pt-1 cursor-pointer">
                    <span>Due today or overdue</span>
                    <input
                      type="checkbox"
                      checked={todayOnly}
                      onChange={(e) => {
                        setTodayOnly(e.target.checked);
                        setActiveSavedViewId(null);
                      }}
                      className="accent-[var(--text-primary)] w-4 h-4 cursor-pointer"
                    />
                  </label>
                </div>
              )}
            </div>

            {/* ... Overflow Menu */}
            <div className="relative" ref={moreMenuRef}>
              <button
                type="button"
                data-tap-target
                onClick={() => {
                  setMoreMenuOpen((prev) => !prev);
                  setPlusMenuOpen(false);
                  setFilterMenuOpen(false);
                }}
                aria-label="More workspace options"
                aria-expanded={moreMenuOpen}
                title="More"
                className="p-2 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors flex items-center justify-center cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
              </button>

              {moreMenuOpen && (
                <div className="absolute right-0 top-12 min-[700px]:top-10 z-40 w-64 max-w-[calc(100vw-16px)] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1.5 text-[13px]">
                  <button
                    type="button"
                    onClick={() => {
                      setView(view === 'today' ? 'board' : 'today');
                      setMoreMenuOpen(false);
                    }}
                    className="w-full text-left px-3.5 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                  >
                    <span>Today overview</span>
                    {view === 'today' && <Check className="w-3.5 h-3.5" strokeWidth={1.5} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      openWeeklyReview();
                      setMoreMenuOpen(false);
                    }}
                    className="w-full text-left px-3.5 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    Weekly review
                  </button>

                  <div className="my-1.5 border-t border-[var(--border-hairline)] pt-1.5">
                    <div className="px-3.5 py-1 text-[11px] text-[var(--text-secondary)]">
                      Saved views
                    </div>
                    {savedViews.map((sv) => (
                      <div
                        key={sv.id}
                        className="flex items-center justify-between px-3.5 py-1 hover:bg-[var(--bg-subtle)]"
                      >
                        <button
                          type="button"
                          onClick={() => applySavedView(sv)}
                          className={`flex-1 text-left text-[12px] truncate cursor-pointer ${
                            activeSavedViewId === sv.id
                              ? 'text-[var(--text-primary)] font-medium'
                              : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          {sv.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            updateSavedViews((prev) =>
                              prev.filter((item) => item.id !== sv.id)
                            );
                            if (activeSavedViewId === sv.id) {
                              setActiveSavedViewId(null);
                            }
                          }}
                          aria-label={`Remove ${sv.name}`}
                          className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" strokeWidth={1.5} />
                        </button>
                      </div>
                    ))}
                    {savingView ? (
                      <form
                        onSubmit={handleSaveCurrentView}
                        className="px-3.5 py-1.5 flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={newViewName}
                          onChange={(e) => setNewViewName(e.target.value)}
                          placeholder="View name"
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
                      <button
                        type="button"
                        onClick={() => setSavingView(true)}
                        className="w-full text-left px-3.5 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Bookmark className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>Save current view</span>
                      </button>
                    )}
                  </div>

                  <div className="my-1.5 border-t border-[var(--border-hairline)] pt-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setShowBoardConfig(true);
                        setMoreMenuOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Board settings
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowTagManager(true);
                        setMoreMenuOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Manage tags
                    </button>
                    <button
                      type="button"
                      onClick={() => openAppearancePanel('themes')}
                      className="w-full text-left px-3.5 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Settings
                    </button>
                    <button
                      type="button"
                      onClick={cycleTheme}
                      className="w-full text-left px-3.5 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                    >
                      <span>Theme</span>
                      <span className="text-[12px] text-[var(--text-secondary)]">
                        {themeLabel}
                      </span>
                    </button>
                  </div>

                  <div className="my-1.5 border-t border-[var(--border-hairline)] pt-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setShowCommandPalette(true);
                        setMoreMenuOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                    >
                      <span>Command palette</span>
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        Ctrl/Cmd+K
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={!canUndo}
                      onClick={() => {
                        undo();
                        setMoreMenuOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
                    >
                      Undo
                    </button>
                    <button
                      type="button"
                      disabled={!canRedo}
                      onClick={() => {
                        redo();
                        setMoreMenuOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
                    >
                      Redo
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowShortcuts(true);
                        setMoreMenuOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between cursor-pointer"
                    >
                      <span>Keyboard shortcuts</span>
                      <span className="text-[11px] text-[var(--text-secondary)]">?</span>
                    </button>

                    <div className="my-1 border-t border-[var(--border-hairline)]" />
                    <div className="px-3.5 py-1.5 space-y-0.5">
                      <div className="text-[12px] text-[var(--text-primary)] truncate">
                        {user.email || user.displayName || 'Signed in'}
                      </div>
                      <div
                        className="text-[11px] truncate"
                        style={
                          effectiveTopBarSyncStatus.status === 'error'
                            ? { color: 'var(--accent)' }
                            : { color: 'var(--text-muted)' }
                        }
                      >
                        {effectiveTopBarSyncStatus.label}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void signOutUser();
                      }}
                      className="w-full text-left px-3.5 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      Sign out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>
          )}

        {syncBanner && (
          <div
            role="status"
            aria-live="polite"
            className="relative z-10 shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 sm:px-6 py-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 text-[13px]">
              <p
                className="min-w-0 flex-1 break-words"
                style={
                  syncBanner.kind === 'error'
                    ? { color: 'var(--accent)' }
                    : { color: 'var(--text-primary)' }
                }
              >
                {syncBanner.message}
              </p>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void Promise.all([retrySyncNow(), flushPendingAppearance()]);
                  }}
                  className="px-3 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] cursor-pointer"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const json = JSON.stringify(syncBanner.unsavedItems, null, 2);
                    if (typeof navigator !== 'undefined' && navigator.clipboard) {
                      void navigator.clipboard.writeText(json).then(() => {
                        setCopiedBannerJson(true);
                        window.setTimeout(() => {
                          setCopiedBannerJson(false);
                        }, 2500);
                      });
                    }
                  }}
                  className="px-3 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                >
                  {copiedBannerJson ? 'Copied' : 'Copy unsaved items as JSON'}
                </button>
                <button
                  type="button"
                  onClick={() => openAppearancePanel('data')}
                  className="px-2 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Details
                </button>
              </div>
            </div>
          </div>
        )}

        {isRemoteSettingsHydrated &&
          !remoteCloudMigrationDone &&
          !migrationDismissed &&
          ((localInspection?.hasData ?? false) ||
            migrationResult !== null ||
            migrationError !== null) &&
          !(distractionFreeNotes && view === 'notes') && (
            <div className="relative z-10 shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 sm:px-6 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3 text-[13px]">
                <div className="space-y-0.5 min-w-0">
                  {migrationResult?.verified ? (
                    <p className="text-[var(--text-primary)]">
                      Uploaded {migrationResult.actual.cards} cards,{' '}
                      {migrationResult.actual.notes} notes,{' '}
                      {migrationResult.actual.tags} tags, and{' '}
                      {migrationResult.actual.images} images to your account. Your local browser backup is still kept until you clear it in Settings.
                    </p>
                  ) : (
                    <>
                      <p className="text-[var(--text-primary)] font-medium">
                        Upload your existing data
                      </p>
                      <p className="text-[12px] text-[var(--text-secondary)]">
                        Found {localInspection?.counts.cards ?? 0} cards,{' '}
                        {localInspection?.counts.notes ?? 0} notes,{' '}
                        {localInspection?.counts.tags ?? 0} tags, and{' '}
                        {localInspection?.counts.images ?? 0} images in this browser.
                        {migrationRunning && migrationStage
                          ? ` ${migrationStage}`
                          : ''}
                      </p>
                      {migrationError && (
                        <p className="text-[12px] text-[var(--text-secondary)]">
                          {migrationError}
                        </p>
                      )}
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {migrationResult?.verified ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMigrationPromptDismissed(user.uid, true);
                        setMigrationDismissed(true);
                      }}
                      className="px-3 py-1 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                    >
                      Done
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={migrationRunning}
                        onClick={() => void handleStartCloudMigration()}
                        className="px-3 py-1 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-60 cursor-pointer"
                      >
                        {migrationRunning
                          ? 'Uploading...'
                          : migrationError
                          ? 'Retry'
                          : 'Upload your existing data'}
                      </button>
                      <button
                        type="button"
                        disabled={migrationRunning}
                        onClick={() => {
                          setMigrationPromptDismissed(user.uid, true);
                          setMigrationDismissed(true);
                        }}
                        className="px-2.5 py-1 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 cursor-pointer"
                      >
                        Not now
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

        {/* Optional Quick Add Phrase Strip */}
        {quickAddOpen && !(distractionFreeNotes && view === 'notes') && (
          <div className="relative z-20 shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 sm:px-6 py-2.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!quickAddInput.trim()) return;
                handleQuickCreateFromPhrase(quickAddInput);
                setQuickAddInput('');
                setQuickAddOpen(false);
              }}
              className="flex flex-wrap items-center gap-2 max-w-3xl"
            >
              <input
                ref={quickAddInputRef}
                type="text"
                value={quickAddInput}
                onChange={(e) => setQuickAddInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setQuickAddInput('');
                    setQuickAddOpen(false);
                  }
                }}
                placeholder='Quick add: "Poster concept friday high #studio"'
                aria-label="Quick add phrase"
                className="flex-1 min-w-[200px] rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!quickAddInput.trim()}
                className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-45 cursor-pointer"
              >
                Add card
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickAddInput('');
                  setQuickAddOpen(false);
                }}
                className="px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cancel
              </button>
              {quickAddPreview && (
                <span className="w-full text-[12px] text-[var(--text-secondary)] tabular-nums">
                  {quickAddPreview.title || 'Card'} · {quickAddPreview.priority} ·{' '}
                  {quickAddPreview.dueDate}
                </span>
              )}
            </form>
          </div>
        )}

        {/* Quiet Active Filter Summary Strip (only visible when filtering) */}
        {hasActiveFilters && (view === 'board' || view === 'list') && (
          <div className="relative z-10 shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-page)] px-4 sm:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
            <div className="flex flex-wrap items-center gap-2">
              <span>
                Showing {filteredTasks.length} of {activeTasks.length} cards
              </span>
              {activeTagFilter && (
                <span>
                  · #
                  {normalizeTagName(
                    board.tags.find((t) => t.id === activeTagFilter)?.name ??
                      'tag'
                  )}
                </span>
              )}
              {activeProjectFilter && (
                <span>
                  ·{' '}
                  {activeProjects.find((p) => p.id === activeProjectFilter)
                    ?.title ?? 'Project'}
                </span>
              )}
              {priorityFilter !== 'all' && <span>· {priorityFilter} priority</span>}
              {todayOnly && <span>· due today or overdue</span>}
              {searchQuery.trim() && <span>· matching "{searchQuery.trim()}"</span>}
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveTagFilter(null);
                setActiveProjectFilter(null);
                setPriorityFilter('all');
                setTodayOnly(false);
                setSearchQuery('');
                setActiveSavedViewId(null);
              }}
              className="text-[var(--text-primary)] underline underline-offset-2 shrink-0 cursor-pointer"
            >
              Clear filters
            </button>
          </div>
        )}

        {/* Main Workspace Viewport (Single unified page scroll) */}
        <main className="relative z-10 flex-1 w-full">
          {(view === 'board' || view === 'list') && (
            <div className="w-full px-4 sm:px-6 pt-5 pb-1 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-4">
                {/* Quiet text switch between Board and List inside Board room */}
                <div
                  role="tablist"
                  aria-label="Board display mode"
                  className="inline-flex items-center gap-4 text-[13px]"
                >
                  {(
                    [
                      { id: 'board', label: 'Board' },
                      { id: 'list', label: 'List' },
                    ] as const
                  ).map((mode) => {
                    const isActive = view === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => setView(mode.id)}
                        className={`relative pb-1 cursor-pointer transition-colors ${
                          isActive
                            ? 'font-medium text-[var(--text-primary)]'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <span>{mode.label}</span>
                        {isActive && (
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

                <div className="flex items-baseline gap-4 text-[12px]">
                  <span className="tabular-nums text-[var(--text-secondary)]">
                    {activeTasks.length} {activeTasks.length === 1 ? 'card' : 'cards'}
                  </span>
                  {view === 'board' && !addingColumn && (
                    <button
                      type="button"
                      onClick={() => setAddingColumn(true)}
                      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Add column
                    </button>
                  )}
                </div>
              </div>

              {view === 'board' && addingColumn && (
                <form
                  onSubmit={handleAddColumnSubmit}
                  className="flex flex-wrap items-center gap-2 max-w-md rounded-[6px] p-2.5 border border-[var(--border-hairline)] bg-[var(--bg-card)]"
                >
                  <input
                    type="text"
                    autoFocus
                    value={newColumnTitle}
                    onChange={(e) => setNewColumnTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setNewColumnTitle('');
                        setAddingColumn(false);
                      }
                    }}
                    placeholder="Column name"
                    aria-label="New column name"
                    className="flex-1 min-w-[140px] rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                  />
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="submit"
                      disabled={!newColumnTitle.trim()}
                      className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                    >
                      Add column
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNewColumnTitle('');
                        setAddingColumn(false);
                      }}
                      className="px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {view === 'today' && (
            <TodayView
              board={board}
              sundayReviewReminder={Boolean(settings.sundayReviewReminder)}
              dueDecisions={dueDecisions}
              onSelectTask={handleOpenTask}
              onOpenDecision={(decisionId) => {
                setView('decisions');
                setSelectedDecisionId(decisionId);
              }}
              onOpenNewTask={() => {
                const colId =
                  board.columns.find((c) => c.id === 'col-todo')?.id ??
                  board.columns[0]?.id ??
                  'col-todo';
                setDrawerState({ open: true, mode: 'create', columnId: colId });
              }}
              onJumpToWeek={() => setView('week')}
              onOpenWeeklyReview={openWeeklyReview}
              onUpdateTask={(taskId, patch) =>
                dispatch({ type: 'task:update', taskId, patch, actorName })
              }
            />
          )}

          {view === 'week' && (
            <WeekView
              board={board}
              weekStartsOn={settings.weekStartsOn ?? 'monday'}
              onSelectTask={handleOpenTask}
              onSetPlannedFor={(taskId, plannedFor) =>
                dispatch({
                  type: 'task:update',
                  taskId,
                  patch: { plannedFor },
                  actorName,
                })
              }
            />
          )}

          {view === 'timeline' && (
            <RoadmapView
              allItems={publicVisibleItems}
              columns={board.columns}
              tasks={board.tasks}
              selectedProjectId={selectedProjectId}
              weekStartsOn={settings.weekStartsOn ?? 'monday'}
              onSelectProjectId={setSelectedProjectId}
              onUpsertItem={upsertWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onDuplicateItem={duplicateWorkspaceItem}
              onSelectTask={handleOpenTask}
              onCreateProjectCard={(title, projectId) => {
                const firstCol = board.columns[0]?.id ?? 'col-ideas';
                const now = Date.now();
                const newTask: Task = {
                  id: `task-${now.toString(36)}-${Math.random()
                    .toString(36)
                    .slice(2, 6)}`,
                  columnId: firstCol,
                  order: 999,
                  title,
                  notes: '',
                  priority: 'medium',
                  progress: 0,
                  dueDate: '',
                  projectId,
                  tagIds: [],
                  subtasks: [],
                  attachmentsCount: 0,
                  commentsCount: 0,
                  createdAt: now,
                  updatedAt: now,
                  archivedAt: null,
                  links: [],
                };
                dispatch({ type: 'task:create', task: newTask, actorName });
              }}
              onOpenLinkedItem={handleOpenWorkspaceItem}
            />
          )}

          {view === 'roadmaps' && (
            <SkillRoadmapsView
              allItems={publicVisibleItems}
              selectedRoadmapId={selectedRoadmapId}
              subroute={roadmapsSubroute}
              learningSkillLimit={settings.learningSkillLimit ?? 3}
              onSelectRoadmapId={(id) => {
                setRoadmapsSubroute(null);
                setSelectedRoadmapId(id);
              }}
              onOpenLibrary={() => {
                setSelectedRoadmapId(null);
                setRoadmapsSubroute('library');
              }}
              onOpenSkill={(skillId) => setSelectedSkillId(skillId)}
              onUpsertItem={upsertWorkspaceItem}
              onDuplicateItem={duplicateWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onOpenSettingsData={() => openAppearancePanel('data')}
            />
          )}

          {view === 'study' && (
            <StudyView
              allItems={publicVisibleItems}
              events={publicEvents}
              allWorkspaceTags={allWorkspaceTags}
              dailyLedger={studyDailyLedger}
              weekStartsOn={settings.weekStartsOn ?? 'monday'}
              studyNewCardsPerDay={settings.studyNewCardsPerDay ?? 20}
              studyReviewsPerDay={settings.studyReviewsPerDay ?? 100}
              studyGoalUnit={settings.studyGoalUnit ?? 'minutes'}
              studyDailyGoalTarget={settings.studyDailyGoalTarget ?? 20}
              selectedSubjectId={selectedSubjectId}
              subroute={studySubroute}
              reviewFilter={studyReviewFilter}
              newSubjectSignal={newSubjectSignal}
              onSelectSubjectId={(id) => {
                setStudySubroute(null);
                setStudyReviewFilter(null);
                setSelectedSubjectId(id);
              }}
              onStartReview={(filter) => {
                setStudyReviewFilter(filter ?? null);
                setStudySubroute('review');
              }}
              onExitReview={() => {
                setStudySubroute(null);
                setStudyReviewFilter(null);
              }}
              onUpsertItem={upsertWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onRecordManualSession={recordManualStudySession}
              onRecordFlashcardReview={recordFlashcardReview}
              onStartSubjectTimer={(subjectId, subjectTitle) =>
                setSubjectTimerRequest({
                  id: Date.now(),
                  subjectId,
                  subjectTitle,
                })
              }
              onCreateExplainNote={handleCreateExplainNoteForSubject}
              onOpenLinkedItem={handleOpenWorkspaceItem}
              onOpenStudySettings={() => openAppearancePanel('workflow')}
              onNotify={(title, summary) => notifyToast(title, summary)}
            />
          )}

          {view === 'board' && (
            <div className="w-full px-4 sm:px-6 py-6">
              {/* Phone (<700px): Single column view with top pill column switcher */}
              <div className="min-[700px]:hidden space-y-4">
                {activeMobileColumn && (
                  <div className="relative" ref={mobileColumnMenuRef}>
                    <button
                      type="button"
                      data-tap-target
                      onClick={() => setMobileColumnMenuOpen((prev) => !prev)}
                      aria-expanded={mobileColumnMenuOpen}
                      className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-2 text-[13px] font-medium text-[var(--text-primary)] inline-flex items-center gap-2 cursor-pointer"
                    >
                      <span>{activeMobileColumn.title}</span>
                      <span className="tabular-nums text-[var(--text-secondary)]">
                        {activeMobileColCount}
                      </span>
                      <ChevronDown
                        className="w-4 h-4 text-[var(--text-secondary)]"
                        strokeWidth={1.5}
                      />
                    </button>

                    {mobileColumnMenuOpen && (
                      <div className="absolute left-0 top-12 z-40 w-60 max-w-[calc(100vw-32px)] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]">
                        {board.columns.map((c) => {
                          const count = filteredTasks.filter(
                            (t) => t.columnId === c.id
                          ).length;
                          const isCurrent = c.id === activeMobileColumn.id;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setActiveMobileColumnId(c.id);
                                setMobileColumnMenuOpen(false);
                              }}
                              className={`w-full text-left px-3.5 py-2 flex items-center justify-between hover:bg-[var(--bg-subtle)] cursor-pointer ${
                                isCurrent
                                  ? 'text-[var(--text-primary)] font-medium'
                                  : 'text-[var(--text-secondary)]'
                              }`}
                            >
                              <span className="truncate">{c.title}</span>
                              <span className="flex items-center gap-2 shrink-0 tabular-nums">
                                <span>{count}</span>
                                {isCurrent && (
                                  <Check className="w-3.5 h-3.5" strokeWidth={1.5} />
                                )}
                              </span>
                            </button>
                          );
                        })}

                        <div className="my-1 border-t border-[var(--border-hairline)] pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              setMobileColumnMenuOpen(false);
                              setAddingColumn(true);
                            }}
                            className="w-full text-left px-3.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] inline-flex items-center gap-2 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                            <span>Add column</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {activeMobileColumn && (
                  <div className="min-w-0">
                    {renderColumnCardProps(
                      activeMobileColumn,
                      Math.max(0, activeMobileColIndex)
                    )}
                  </div>
                )}
              </div>

              {/* Tablet & Desktop (>=700px): Wrapping CSS grid (no horizontal scroll) */}
              <div className="hidden min-[700px]:block">
                <LayoutGroup>
                  <div className="board-grid w-full">
                    <AnimatePresence initial={false}>
                      {board.columns.map((column, colIndex) => (
                        <div key={column.id} className="min-w-0">
                          {renderColumnCardProps(column, colIndex)}
                        </div>
                      ))}
                    </AnimatePresence>
                  </div>
                </LayoutGroup>
              </div>
            </div>
          )}

          {view === 'list' && (
            <ListView
              columns={board.columns}
              tasks={filteredTasks}
              tags={board.tags}
              unsyncedItemIds={unsyncedItemIds}
              onSelectTask={handleOpenTask}
              onMoveTask={(taskId, toColumnId) =>
                moveTaskWithFeedback(taskId, toColumnId, 999)
              }
              onInlineUpdateTask={(taskId, patch) => {
                dispatch({
                  type: 'task:update',
                  taskId,
                  patch,
                  actorName,
                });
                notifyToast('Card updated', 'Saved inline edit.', {
                  actionLabel: 'Undo',
                  onAction: undo,
                });
              }}
              onBulkUpdateTasks={(taskIds, patch, addTagId) => {
                dispatch({
                  type: 'tasks:bulk_update',
                  taskIds,
                  patch,
                  addTagId,
                  actorName,
                });
                notifyToast(
                  'Bulk update applied',
                  `Updated ${taskIds.length} ${
                    taskIds.length === 1 ? 'card' : 'cards'
                  }.`,
                  { actionLabel: 'Undo', onAction: undo }
                );
              }}
            />
          )}

          {view === 'automations' && (
            <AutomationsView
              board={board}
              columns={board.columns}
              tags={board.tags}
              rules={board.rules}
              transitionLog={board.transitionLog}
              onToggleRule={(ruleId, enabled) =>
                dispatch({ type: 'rule:toggle', ruleId, enabled, actorName })
              }
              onCreateRule={(rule) =>
                dispatch({ type: 'rule:create', rule, actorName })
              }
              onDeleteRule={(ruleId) =>
                dispatch({ type: 'rule:delete', ruleId, actorName })
              }
              onUndoEvent={(eventId) => {
                dispatch({ type: 'event:undo', eventId, actorName });
                notifyToast(
                  'Automation undone',
                  'Restored the card to its prior state.'
                );
              }}
            />
          )}

          {view === 'ideas' && (
            <IdeasView
              allItems={publicVisibleItems}
              allWorkspaceTags={allWorkspaceTags}
              unsyncedItemIds={unsyncedItemIds}
              focusSignal={ideaFocusSignal}
              onUpsertItem={upsertWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onMakeCardFromIdea={handleMakeCardFromIdea}
              onMakeNoteFromIdea={handleMakeNoteFromIdea}
            />
          )}

          {view === 'notes' && (
            <NotesView
              allItems={publicVisibleItems}
              allWorkspaceTags={allWorkspaceTags}
              unsyncedItemIds={unsyncedItemIds}
              selectedItemId={selectedNoteId}
              newNoteSignal={newNoteSignal}
              distractionFree={distractionFreeNotes}
              onToggleDistractionFree={() =>
                setDistractionFreeNotes((v) => !v)
              }
              onSelectItemId={setSelectedNoteId}
              onUpsertItem={upsertWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onDuplicateItem={duplicateWorkspaceItem}
              onLoadVersions={loadItemVersions}
              onSaveVersion={savePromptVersion}
              onOpenLinkedItem={handleOpenWorkspaceItem}
              onNotify={(title, summary) => notifyToast(title, summary)}
            />
          )}

          {view === 'moodboards' && (
            <MoodboardsView
              uid={user.uid}
              allItems={publicVisibleItems}
              allWorkspaceTags={allWorkspaceTags}
              selectedItemId={selectedMoodboardId}
              newMoodboardSignal={newMoodboardSignal}
              isPopout={isCanvasPopout}
              onSelectItemId={setSelectedMoodboardId}
              onOpenPopout={(boardId) => {
                const popoutHash = formatHashRoute(
                  'moodboards',
                  boardId,
                  null,
                  { popout: true }
                );
                const link = document.createElement('a');
                link.href = `${window.location.origin}${window.location.pathname}${popoutHash}`;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.click();
              }}
              onExitPopout={() => {
                setIsCanvasPopout(false);
              }}
              onUpsertItem={upsertWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onDuplicateItem={duplicateWorkspaceItem}
              onOpenLinkedItem={handleOpenWorkspaceItem}
              onNotify={(title, summary) => notifyToast(title, summary)}
            />
          )}

          {view === 'prompts' && (
            <PromptsView
              uid={user.uid}
              allItems={publicVisibleItems}
              categories={
                settings.promptCategories ?? DEFAULT_PROMPT_CATEGORIES
              }
              allWorkspaceTags={allWorkspaceTags}
              unsyncedItemIds={unsyncedItemIds}
              selectedItemId={selectedPromptId}
              newPromptSignal={newPromptSignal}
              onSelectItemId={setSelectedPromptId}
              onUpsertItem={upsertWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onDuplicateItem={duplicateWorkspaceItem}
              onRecordPromptUse={recordPromptUse}
              onLoadVersions={loadItemVersions}
              onSaveVersion={savePromptVersion}
              onImportPrompts={importPrompts}
              onOpenLinkedItem={handleOpenWorkspaceItem}
              onNotify={(title, summary) => notifyToast(title, summary)}
            />
          )}

          {view === 'decisions' && (
            <DecisionsView
              allItems={publicVisibleItems}
              allWorkspaceTags={allWorkspaceTags}
              selectedItemId={selectedDecisionId}
              newDecisionSignal={newDecisionSignal}
              onSelectItemId={setSelectedDecisionId}
              onUpsertItem={upsertWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onDuplicateItem={duplicateWorkspaceItem}
              onOpenLinkedItem={handleOpenWorkspaceItem}
            />
          )}

          {view === 'pipelines' && (
            <PipelinesView
              allItems={publicVisibleItems}
              columns={board.columns}
              tasks={board.tasks}
              allWorkspaceTags={allWorkspaceTags}
              selectedProductionId={selectedProductionId}
              newProductionSignal={newProductionSignal}
              onSelectProductionId={setSelectedProductionId}
              onUpsertItem={upsertWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onCreateBoardCard={handleCreateBoardCardFromPipelineStep}
              onSelectTask={handleOpenTask}
              onOpenLinkedItem={handleOpenWorkspaceItem}
              onOpenShots={(prodId) => {
                setSelectedShotProductionId(prodId);
                setSelectedShotId(null);
                setView('shots');
              }}
              onNotify={(title, summary) => notifyToast(title, summary)}
            />
          )}

          {view === 'shots' && (
            <ShotsView
              allItems={publicVisibleItems}
              columns={board.columns}
              tasks={board.tasks}
              allWorkspaceTags={allWorkspaceTags}
              appearanceSettings={settings}
              selectedProductionId={selectedShotProductionId}
              selectedShotId={selectedShotId}
              newShotSignal={newShotSignal}
              onSelectProductionId={(id) => {
                setSelectedShotProductionId(id);
                setSelectedShotId(null);
              }}
              onSelectShotId={setSelectedShotId}
              onOpenProduction={(prodId) => {
                setSelectedProductionId(prodId);
                setView('pipelines');
              }}
              onOpenPipelinesList={() => {
                setSelectedProductionId(null);
                setView('pipelines');
              }}
              onUpsertItem={upsertWorkspaceItem}
              onUpsertItems={upsertWorkspaceItems}
              onArchiveItem={archiveWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onCreateFixCard={handleCreateFixCardFromTakeNote}
              onSelectTask={handleOpenTask}
              onOpenLinkedItem={handleOpenWorkspaceItem}
              onSaveAsPrompt={handleSaveShotPromptAsLibraryPrompt}
              onSaveTakeAsRecipe={handleSaveTakeAsRecipe}
              onRecordRecipeUse={recordRecipeUse}
              onOpenSettings={() => openAppearancePanel('workflow')}
              onOpenBreakdownTable={() => {
                setSelectedBreakdownProductionId(selectedShotProductionId);
                setBreakdownTab('shots');
                setSelectedPropId(null);
                setView('breakdown');
              }}
              onNotify={(title, summary) => notifyToast(title, summary)}
            />
          )}

          {view === 'breakdown' && (
            <BreakdownView
              allItems={publicVisibleItems}
              allWorkspaceTags={allWorkspaceTags}
              appearanceSettings={settings}
              customSettings={customSettings}
              selectedProductionId={selectedBreakdownProductionId}
              activeTab={breakdownTab}
              selectedPropId={selectedPropId}
              focusedRowId={breakdownFocusRowId}
              onSelectProductionId={(id) => {
                setSelectedBreakdownProductionId(id);
                setBreakdownFocusRowId(null);
              }}
              onChangeTab={(nextTab) => {
                setBreakdownTab(nextTab);
                setBreakdownFocusRowId(null);
                if (nextTab !== 'props') setSelectedPropId(null);
              }}
              onSelectPropId={(propId) => setSelectedPropId(propId)}
              onFocusRowId={(rowId) => setBreakdownFocusRowId(rowId)}
              onOpenShotsRoom={(prodId, shotId) => {
                setSelectedShotProductionId(prodId);
                setSelectedShotId(shotId ?? null);
                setView('shots');
              }}
              onOpenProduction={(prodId) => {
                setSelectedProductionId(prodId);
                setView('pipelines');
              }}
              onOpenPipelinesList={() => {
                setSelectedProductionId(null);
                setView('pipelines');
              }}
              onOpenBibleCharacter={(charId) => {
                setView('bible');
                setSelectedBibleKind('character');
                setSelectedBibleId(charId);
              }}
              onUpdateAppearance={(patch) => updateSettings(patch)}
              onUpdateCustomSetting={(rawKey, val, immediate) =>
                updateCustomSetting(rawKey, val, immediate)
              }
              onUpsertItem={upsertWorkspaceItem}
              onUpsertItems={upsertWorkspaceItems}
              onArchiveItem={archiveWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onDuplicateItem={duplicateWorkspaceItem}
              onOpenLinkedItem={handleOpenWorkspaceItem}
              onNotify={(title, summary) => notifyToast(title, summary)}
            />
          )}

          {view === 'bible' && (
            <BibleView
              allItems={publicVisibleItems}
              allWorkspaceTags={allWorkspaceTags}
              selectedKind={selectedBibleKind}
              selectedItemId={selectedBibleId}
              newBibleSignal={newBibleSignal}
              onSelectEntry={(kind, id) => {
                setSelectedBibleKind(kind);
                setSelectedBibleId(id);
              }}
              onUpsertItem={upsertWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onDuplicateItem={duplicateWorkspaceItem}
              onOpenLinkedItem={handleOpenWorkspaceItem}
              onNotify={(title, summary) => notifyToast(title, summary)}
            />
          )}

          {view === 'recipes' && (
            <RecipesView
              uid={user.uid}
              allItems={publicVisibleItems}
              allWorkspaceTags={allWorkspaceTags}
              selectedRecipeId={selectedRecipeId}
              onSelectRecipeId={setSelectedRecipeId}
              onUpsertItem={upsertWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onDuplicateItem={duplicateWorkspaceItem}
              onRecordRecipeUse={recordRecipeUse}
              onLoadVersions={loadItemVersions}
              onSaveVersion={savePromptVersion}
              onOpenLinkedItem={handleOpenWorkspaceItem}
              onNotify={(title, summary) => notifyToast(title, summary)}
            />
          )}

          {view === 'failures' && (
            <FailuresView
              allItems={publicVisibleItems}
              allWorkspaceTags={allWorkspaceTags}
              selectedFailureId={selectedFailureId}
              onSelectFailureId={setSelectedFailureId}
              onUpsertItem={upsertWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onDuplicateItem={duplicateWorkspaceItem}
              onOpenLinkedItem={handleOpenWorkspaceItem}
            />
          )}

          {view === 'journal' && (
            <JournalView
              uid={user.uid}
              entries={journalEntries}
              allLinkableItems={publicVisibleItems}
              allWorkspaceTags={allWorkspaceTags}
              unsyncedItemIds={unsyncedItemIds}
              selectedEntryId={selectedJournalId}
              draftRequest={journalDraftRequest}
              hasPin={hasJournalLock}
              encryptionEnabled={hasJournalEncryption}
              encryptionMeta={settings.journalEncryption ?? null}
              encryptionKey={journalDek}
              migrationProgress={journalMigrationProgress}
              isLocked={isJournalPrivateLocked}
              pinHash={settings.journalPinHash ?? null}
              dictationEnabled={Boolean(settings.journalDictationEnabled)}
              dailyPrompts={
                settings.journalDailyPrompts ?? DEFAULT_JOURNAL_DAILY_PROMPTS
              }
              countInOverview={Boolean(settings.journalCountInOverview)}
              onSelectEntry={setSelectedJournalId}
              onSaveEntry={(entry, options) => {
                void handleSaveJournalEntry(entry, options);
              }}
              onRecordOverview={recordJournalOverviewEvent}
              onDuplicateEntry={handleDuplicateJournalEntry}
              onArchiveEntry={archiveWorkspaceItem}
              onDeleteForeverEntry={handleDeleteForeverJournalEntry}
              onOpenLinkedItem={handleOpenWorkspaceItem}
              onUnlockSuccess={() => setJournalLocked(false)}
              onUnlockWithKey={(dek) => {
                journalDekRef.current = dek;
                setJournalDek(dek);
                setJournalLocked(false);
              }}
              onLockNow={lockJournalNow}
              registerFlushPending={registerJournalFlushPending}
            />
          )}

          {view === 'screenplay' && (
            <ScreenplayView
              allItems={publicVisibleItems}
              allWorkspaceTags={allWorkspaceTags}
              appearance={settings}
              selectedItemId={selectedScreenplayId}
              newScreenplaySignal={newScreenplaySignal}
              onSelectItemId={setSelectedScreenplayId}
              onUpsertItem={upsertWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onDuplicateItem={duplicateWorkspaceItem}
              onLoadVersions={loadItemVersions}
              onSaveVersion={savePromptVersion}
              onSaveScreenplayAutoVersion={saveScreenplayAutoVersion}
              onFlushPendingWrites={flushAllPendingWrites}
              onOpenLinkedItem={handleOpenWorkspaceItem}
              onNotify={(title, summary) => notifyToast(title, summary)}
            />
          )}

          {view === 'habits' && (
            <HabitsView
              allItems={publicVisibleItems}
              weekStartsOn={settings.weekStartsOn ?? 'monday'}
              newHabitSignal={newHabitSignal}
              onUpsertItem={upsertWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onRestoreItem={restoreWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onToggleCompletion={toggleHabitCompletion}
            />
          )}
          {view === 'overview' && overviewSubroute !== 'review' && (
            <OverviewView
              board={board}
              events={publicEvents}
              trackingSince={trackingSince}
              weekStartsOn={settings.weekStartsOn ?? 'monday'}
              focusTimerEnabled={Boolean(settings.focusTimerEnabled)}
              productions={activeProductions}
              onOpenProduction={(prodId) => {
                setView('pipelines');
                setSelectedProductionId(prodId);
              }}
              topFailures={topFailuresLast30Days}
              onOpenFailure={(failureId) => {
                setView('failures');
                setSelectedFailureId(failureId);
              }}
              onOpenReview={openWeeklyReview}
            />
          )}

          {view === 'overview' && overviewSubroute === 'review' && (
            <WeeklyReviewView
              board={board}
              events={publicEvents}
              allItems={publicVisibleItems}
              weekStartsOn={settings.weekStartsOn ?? 'monday'}
              selectedReviewId={selectedReviewId}
              onBackToOverview={() => {
                setView('overview');
                setOverviewSubroute(null);
              }}
              onSelectTask={handleOpenTask}
              onSaveReviewNote={(note) => {
                upsertWorkspaceItem(note);
                notifyToast('Review saved', `Created "${note.title}".`);
              }}
              onDeleteReviewNote={(itemId) => archiveWorkspaceItem(itemId)}
            />
          )}
        </main>
        </div>

        {/* Phone (<700px) Bottom Navigation Bar (hidden in distraction-free Notes or Canvas pop-out mode) */}
        {!(
          (distractionFreeNotes && view === 'notes') ||
          (isCanvasPopout && view === 'moodboards')
        ) && (
          <MobileBottomBar
            activeView={view}
            resolvedThemeId={resolvedTheme.id === 'ink' ? 'ink' : 'paper'}
            studyDueCount={studyDueCount}
            pinnedRooms={settings.pinnedRooms}
            hiddenRooms={settings.hiddenRooms}
            roomOrderByGroup={settings.roomOrderByGroup}
            onSelectView={selectRoomView}
            onTogglePinRoom={togglePinRoom}
            onOpenQuickCapture={() => {
              if (view === 'ideas') {
                setIdeaFocusSignal((n) => n + 1);
              } else {
                setShowQuickCapture(true);
              }
            }}
            onOpenSettings={() => openAppearancePanel('themes')}
            onToggleTheme={togglePaperInkTheme}
          />
        )}

        {/* Flat Floating Drag Overlay (no tilt, subtle overlay shadow only) */}
        {overlayDrag && (
          <div
            className="fixed top-0 left-0 z-50 pointer-events-none"
            style={{
              width: overlayDrag.width,
              transform: `translate3d(${overlayDrag.x}px, ${overlayDrag.y}px, 0)`,
            }}
          >
            <TaskCard
              task={overlayDrag.task}
              tags={board.tags}
              activeTagFilter={activeTagFilter}
              focusedBy={[]}
              isOverlay
              density={settings.cardDensity}
              animationsEnabled={!motionOff}
              animationIntensity={settings.animationIntensity}
              onSelect={() => {}}
              onTagClick={() => {}}
            />
          </div>
        )}

        {/* Flat Bottom-Right Toast Stack */}
        <div className="fixed bottom-5 mobile-toast-offset min-[700px]:bottom-5 right-5 z-40 flex flex-col gap-2 max-w-[calc(100vw-40px)] sm:max-w-sm pointer-events-none">
          <AnimatePresence>
            {toasts.map((toast) => (
              <motion.div
                key={toast.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="pointer-events-auto rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] px-4 py-3 flex items-start gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                    {toast.title}
                  </div>
                  <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                    {toast.summary}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {toast.actionLabel && toast.onAction && (
                    <button
                      type="button"
                      onClick={() => {
                        toast.onAction?.();
                        dismissToast(toast.id);
                      }}
                      className="text-[12px] font-medium text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
                    >
                      {toast.actionLabel}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => dismissToast(toast.id)}
                    aria-label="Dismiss notification"
                    className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>

        {/* Card Detail / Creation Sheet */}
        <AnimatePresence>
          {drawerState.open && (
            <TaskDrawer
              mode={drawerState.mode}
              initialColumnId={
                drawerState.mode === 'create'
                  ? drawerState.columnId
                  : activeTask?.columnId ?? board.columns[0]?.id ?? 'col-todo'
              }
              task={activeTask}
              columns={board.columns}
              tags={board.tags}
              allTasks={activeTasks}
              allItems={publicVisibleItems}
              cardEvents={
                activeTask ? events.filter((e) => e.itemId === activeTask.id) : []
              }
              cardTemplates={board.cardTemplates}
              actorName={actorName}
              saveStatus={combinedSaveStatus}
              onClose={handleCloseDrawer}
              onCreateTask={(task) => {
                dispatch({ type: 'task:create', task, actorName });
                checkWipLimitWarning(task.columnId, task.id);
              }}
              onUpdateTask={(taskId, patch) =>
                dispatch({ type: 'task:update', taskId, patch, actorName })
              }
              onDeleteTask={handleArchiveTask}
              onDeleteForeverTask={handleDeleteForeverTask}
              onDuplicateTask={handleDuplicateTask}
              onSaveAsTemplate={handleSaveCardAsTemplate}
              onCreateTag={(tag) =>
                dispatch({ type: 'tag:create', tag, actorName })
              }
              onOpenLinkedItem={handleOpenWorkspaceItem}
              onCopyLinkedPrompt={(promptItem) => recordPromptUse(promptItem.id)}
              onConvertStepToCard={(stepTitle, colId, parentTitle) => {
                const now = Date.now();
                const newCard: Task = {
                  id: `task-${now.toString(36)}-${Math.random()
                    .toString(36)
                    .slice(2, 5)}`,
                  columnId: colId,
                  order: 999,
                  title: stepTitle,
                  notes: `Split from "${parentTitle}".`,
                  priority: 'medium',
                  progress: 0,
                  dueDate: getTodayIso(),
                  tagIds: [],
                  subtasks: [],
                  attachmentsCount: 0,
                  commentsCount: 0,
                  createdAt: now,
                  updatedAt: now,
                  archivedAt: null,
                  links: [],
                };
                dispatch({ type: 'task:create', task: newCard, actorName });
                notifyToast('Card created', `Split "${stepTitle}" into a card.`, {
                  actionLabel: 'Undo',
                  onAction: undo,
                });
              }}
            />
          )}
        </AnimatePresence>

        {/* Template Picker Modal */}
        <TemplatePickerModal
          open={showTemplatePicker}
          templates={board.cardTemplates ?? []}
          columns={board.columns}
          tags={board.tags}
          defaultColumnId={
            board.columns.find((c) => c.id === 'col-todo')?.id ??
            board.columns[0]?.id ??
            'col-todo'
          }
          onClose={() => setShowTemplatePicker(false)}
          onCreateFromTemplate={(tpl, opts) => {
            setShowTemplatePicker(false);
            handleCreateFromTemplate(tpl, opts);
          }}
          onOpenManageTemplates={() => {
            setShowTemplatePicker(false);
            openAppearancePanel('templates');
          }}
        />

        {/* Skill Details Side Sheet */}
        <AnimatePresence>
          {activeSkill && (
            <SkillPanelDrawer
              skill={activeSkill}
              allItems={publicVisibleItems}
              onClose={() => setSelectedSkillId(null)}
              onUpsertItem={upsertWorkspaceItem}
              onArchiveItem={archiveWorkspaceItem}
              onDeleteForeverItem={deleteForeverWorkspaceItem}
              onOpenSkill={(skillId) => setSelectedSkillId(skillId)}
              onOpenLinkedItem={handleOpenWorkspaceItem}
              onMakeProjectCard={handleMakeProjectCardFromSkill}
            />
          )}
        </AnimatePresence>

        {/* Quick Capture Modal (C shortcut or Phone + button) */}
        <QuickCaptureModal
          open={showQuickCapture}
          columns={board.columns}
          promptCategories={
            settings.promptCategories ?? DEFAULT_PROMPT_CATEGORIES
          }
          pipelineTemplates={activePipelineTemplates}
          productions={activeProductions}
          defaultType={
            view === 'prompts'
              ? 'prompt'
              : view === 'ideas'
              ? 'idea'
              : view === 'notes'
              ? 'note'
              : view === 'moodboards'
              ? 'moodboard'
              : view === 'decisions'
              ? 'decision'
              : view === 'pipelines'
              ? 'production'
              : view === 'shots'
              ? 'shot'
              : view === 'breakdown'
              ? 'prop'
              : view === 'bible'
              ? (selectedBibleKind ?? 'character')
              : view === 'recipes'
              ? 'recipe'
              : view === 'failures'
              ? 'failure'
              : view === 'habits'
              ? 'habit'
              : view === 'timeline'
              ? 'project'
              : view === 'roadmaps'
              ? 'skill'
              : view === 'study'
              ? 'subject'
              : view === 'journal'
              ? 'journal_entry'
              : view === 'screenplay'
              ? 'screenplay'
              : 'card'
          }
          defaultJournalKind="dream"
          defaultColumnId={
            board.columns.find((c) => c.id === 'col-todo')?.id ??
            board.columns[0]?.id ??
            'col-todo'
          }
          defaultProductionId={
            view === 'shots'
              ? selectedShotProductionId
              : view === 'breakdown'
              ? selectedBreakdownProductionId
              : view === 'pipelines'
              ? selectedProductionId
              : activeProductions[0]?.id ?? null
          }
          onClose={() => setShowQuickCapture(false)}
          onSave={({
            title,
            type,
            columnId,
            category,
            targetDaysPerWeek,
            pipelineTemplateId,
            productionId,
            journalKind,
          }) => {
            if (type === 'journal_entry') {
              if (isJournalPrivateLocked) {
                setView('journal');
                setSelectedJournalId(null);
                notifyToast(
                  'Journal is locked',
                  'Unlock Journal before adding an entry.'
                );
                return;
              }
              if (journalKind === 'daily') {
                const todayIso = getTodayIso();
                const existing = findDailyEntryForDate(journalEntries, todayIso);
                if (existing) {
                  if (title.trim()) {
                    const norm = normalizeJournalEntryData(
                      existing.data,
                      settings.journalDailyPrompts
                    );
                    const nextResponses = norm.reflectionResponses.map((r, idx) =>
                      idx === 0
                        ? {
                            ...r,
                            answer: r.answer.trimEnd()
                              ? `${r.answer.trimEnd()}\n${title.trim()}`
                              : title.trim(),
                          }
                        : r
                    );
                    const updated: WorkspaceItem<JournalEntryData> = {
                      ...existing,
                      data: {
                        ...norm,
                        reflectionResponses: nextResponses,
                      },
                      updatedAt: Date.now(),
                    };
                    void handleSaveJournalEntry(updated);
                    if (settings.journalCountInOverview) {
                      recordJournalOverviewEvent(updated.id, norm.date);
                    }
                  }
                  setView('journal');
                  setSelectedJournalId(existing.id);
                  notifyToast('Saved', 'Updated today’s reflection.');
                } else if (title.trim()) {
                  const created = createBlankDailyEntry(
                    settings.journalDailyPrompts,
                    { date: todayIso }
                  );
                  created.data.reflectionResponses =
                    created.data.reflectionResponses.map((r, idx) =>
                      idx === 0 ? { ...r, answer: title.trim() } : r
                    );
                  void handleSaveJournalEntry(created);
                  if (settings.journalCountInOverview) {
                    recordJournalOverviewEvent(created.id, created.data.date);
                  }
                  setView('journal');
                  setSelectedJournalId(created.id);
                  notifyToast('Saved', 'Added daily reflection.');
                } else {
                  handleOpenNewDailyReflection();
                }
                return;
              }
              if (title.trim()) {
                const created = createBlankDreamEntry({ body: title.trim() });
                void handleSaveJournalEntry(created);
                if (settings.journalCountInOverview) {
                  recordJournalOverviewEvent(created.id, created.data.date);
                }
                setView('journal');
                setSelectedJournalId(created.id);
                notifyToast('Saved', 'Added dream entry.');
              } else {
                handleOpenNewDream();
              }
              return;
            }
            if (type === 'shot') {
              const targetProdId =
                productionId ||
                selectedShotProductionId ||
                activeProductions[0]?.id ||
                '';
              const existingScenes = extraItems
                .filter(
                  (i): i is WorkspaceItem<SceneItemData> =>
                    isSceneItem(i) &&
                    !isItemArchived(i) &&
                    normalizeSceneData(i.data).productionId === targetProdId
                )
                .sort(
                  (a, b) =>
                    normalizeSceneData(a.data).number -
                      normalizeSceneData(b.data).number || a.createdAt - b.createdAt
                );
              let sceneToUse = existingScenes[0] ?? null;
              const toSave: WorkspaceItem[] = [];
              if (!sceneToUse && targetProdId) {
                sceneToUse = createBlankSceneItem(targetProdId, 'Scene 1', 1);
                toSave.push(sceneToUse);
              }
              const nextScenes = sceneToUse
                ? existingScenes.length > 0
                  ? existingScenes
                  : [sceneToUse]
                : [];
              const existingShots = extraItems.filter(
                (i): i is WorkspaceItem<ShotItemData> =>
                  isShotItem(i) &&
                  !isItemArchived(i) &&
                  normalizeShotData(i.data).productionId === targetProdId
              );
              const targetSceneId = sceneToUse?.id ?? '';
              const nextOrder = existingShots.filter(
                (sh) => normalizeShotData(sh.data).sceneId === targetSceneId
              ).length;
              const newShot = createBlankShotItem({
                productionId: targetProdId,
                sceneId: targetSceneId,
                purpose: title,
                order: nextOrder,
              });
              const renumbered = computeRenumberedShots(nextScenes, [
                ...existingShots,
                newShot,
              ]);
              const createdUpdated =
                renumbered.find((s) => s.id === newShot.id) ?? newShot;
              toSave.push(...renumbered);
              upsertWorkspaceItems(toSave);
              setView('shots');
              if (targetProdId) setSelectedShotProductionId(targetProdId);
              setSelectedShotId(createdUpdated.id);
              notifyToast(
                'Saved',
                `Added shot ${normalizeShotData(createdUpdated.data).number}.`,
                {
                  actionLabel: 'Undo',
                  onAction: undo,
                }
              );
              return;
            }
            if (type === 'scene') {
              const targetProdId =
                productionId ||
                selectedShotProductionId ||
                activeProductions[0]?.id ||
                '';
              const existingScenes = extraItems.filter(
                (i): i is WorkspaceItem<SceneItemData> =>
                  isSceneItem(i) &&
                  !isItemArchived(i) &&
                  normalizeSceneData(i.data).productionId === targetProdId
              );
              const nextNum =
                existingScenes.reduce(
                  (m, sc) => Math.max(m, normalizeSceneData(sc.data).number),
                  0
                ) + 1;
              const scene = createBlankSceneItem(targetProdId, title, nextNum);
              upsertWorkspaceItem(scene);
              setView('shots');
              if (targetProdId) setSelectedShotProductionId(targetProdId);
              setSelectedShotId(null);
              notifyToast('Saved', `Added scene "${scene.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'character') {
              const charItem = createBlankCharacterItem(title);
              upsertWorkspaceItem(charItem);
              setView('bible');
              setSelectedBibleKind('character');
              setSelectedBibleId(charItem.id);
              notifyToast('Saved', `Added character "${charItem.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'location') {
              const locItem = createBlankLocationItem(title);
              upsertWorkspaceItem(locItem);
              setView('bible');
              setSelectedBibleKind('location');
              setSelectedBibleId(locItem.id);
              notifyToast('Saved', `Added location "${locItem.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'look') {
              const lookItem = createBlankLookItem(title);
              upsertWorkspaceItem(lookItem);
              setView('bible');
              setSelectedBibleKind('look');
              setSelectedBibleId(lookItem.id);
              notifyToast('Saved', `Added look "${lookItem.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'recipe') {
              const recipeItem = createBlankRecipeItem(title);
              upsertWorkspaceItem(recipeItem);
              setView('recipes');
              setSelectedRecipeId(recipeItem.id);
              notifyToast('Saved', `Added recipe "${recipeItem.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'failure') {
              const failureItem = createBlankFailureItem(title);
              upsertWorkspaceItem(failureItem);
              setView('failures');
              setSelectedFailureId(failureItem.id);
              notifyToast('Saved', `Added failure "${failureItem.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'prop') {
              const propItem = createBlankPropItem(title);
              upsertWorkspaceItem(propItem, { immediate: true });
              setView('breakdown');
              setBreakdownTab('props');
              setSelectedPropId(propItem.id);
              notifyToast('Saved', `Added prop "${propItem.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'screenplay') {
              const scriptItem = createBlankScreenplayItem({
                title,
                productionId: productionId || '',
              });
              upsertWorkspaceItem(scriptItem);
              setView('screenplay');
              setSelectedScreenplayId(scriptItem.id);
              notifyToast('Saved', `Added screenplay "${scriptItem.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'production') {
              const tpl =
                activePipelineTemplates.find(
                  (t) => t.id === pipelineTemplateId
                ) ??
                activePipelineTemplates[0] ??
                null;
              const prod = createProductionFromTemplate({
                title,
                template: pipelineTemplateId === '' ? null : tpl,
              });
              upsertWorkspaceItem(prod);
              setView('pipelines');
              setSelectedProductionId(prod.id);
              notifyToast('Saved', `Added production "${prod.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'template') {
              const tpl = createBlankPipelineTemplateItem(title);
              upsertWorkspaceItem(tpl);
              setView('pipelines');
              setSelectedProductionId(null);
              notifyToast('Saved', `Added template "${tpl.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'habit') {
              const habit = createBlankHabitItem(title, targetDaysPerWeek ?? 5);
              upsertWorkspaceItem(habit);
              setView('habits');
              notifyToast('Saved', `Added habit "${habit.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'decision') {
              const decision = createBlankDecisionItem(title);
              upsertWorkspaceItem(decision);
              setView('decisions');
              setSelectedDecisionId(decision.id);
              notifyToast('Saved', `Added decision "${decision.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'idea') {
              const idea = createBlankIdeaItem(title);
              upsertWorkspaceItem(idea);
              setView('ideas');
              notifyToast('Saved', `Added idea "${idea.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'note') {
              const note = createNoteFromTemplate('blank', title);
              upsertWorkspaceItem(note);
              setView('notes');
              setSelectedNoteId(note.id);
              notifyToast('Saved', `Added note "${note.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'moodboard') {
              const mb = createBlankMoodboardItem(title);
              upsertWorkspaceItem(mb);
              setView('moodboards');
              setSelectedMoodboardId(mb.id);
              notifyToast('Saved', `Added canvas "${mb.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'skill') {
              const skill = createBlankSkillItem(title);
              upsertWorkspaceItem(skill);
              setView('roadmaps');
              setSelectedSkillId(skill.id);
              notifyToast('Saved', `Added skill "${title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'roadmap') {
              const rm = createBlankRoadmapItem(title);
              upsertWorkspaceItem(rm);
              setView('roadmaps');
              setRoadmapsSubroute(null);
              setSelectedRoadmapId(rm.id);
              notifyToast('Saved', `Added roadmap "${title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'subject') {
              const subj = createBlankSubjectItem(title);
              upsertWorkspaceItem(subj);
              setView('study');
              setStudySubroute(null);
              setSelectedSubjectId(subj.id);
              notifyToast('Saved', `Added subject "${subj.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'deck') {
              const deck = createBlankDeckItem(
                title,
                view === 'study' && selectedSubjectId ? selectedSubjectId : ''
              );
              upsertWorkspaceItem(deck);
              setView('study');
              setStudySubroute(null);
              notifyToast('Saved', `Added deck "${deck.title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'project') {
              const proj = createBlankProjectItem(title);
              upsertWorkspaceItem(proj);
              setView('timeline');
              setSelectedProjectId(proj.id);
              return;
            }
            if (type === 'prompt') {
              const prompt = {
                ...createBlankPromptItem(category),
                title,
              };
              upsertWorkspaceItem(prompt);
              setView('prompts');
              setSelectedPromptId(prompt.id);
              notifyToast('Saved', `Added prompt "${title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            if (type === 'chain') {
              const chain = createBlankChainItem(title);
              upsertWorkspaceItem(chain);
              setView('prompts');
              setSelectedPromptId(chain.id);
              notifyToast('Saved', `Added chain "${title}".`, {
                actionLabel: 'Undo',
                onAction: undo,
              });
              return;
            }
            const now = Date.now();
            const newTask: Task = {
              id: `task-${now.toString(36)}-${Math.random()
                .toString(36)
                .slice(2, 6)}`,
              columnId,
              order: 999,
              title,
              notes: '',
              priority: 'medium',
              progress: 0,
              dueDate: getTodayIso(),
              tagIds: [],
              subtasks: [],
              attachmentsCount: 0,
              commentsCount: 0,
              createdAt: now,
              updatedAt: now,
              archivedAt: null,
              links: [],
            };
            dispatch({ type: 'task:create', task: newTask, actorName });
            checkWipLimitWarning(columnId, newTask.id);
            notifyToast('Saved', `Added "${title}".`);
          }}
        />

        {/* Settings & Appearance Drawer */}
        <AnimatePresence>
          {showCustomize && (
            <CustomizeDrawer
              uid={user.uid}
              userEmail={user.email ?? null}
              settings={settings}
              board={board}
              allItems={publicVisibleItems}
              couldNotSaveItems={couldNotSaveItems}
              workspaceCounts={workspaceCounts}
              workspaceItemCountsByType={workspaceItemCountsByType}
              pendingWritesCount={pendingWritesCount}
              outboxCount={outboxCount}
              lastSuccessfulSaveAt={lastSuccessfulSaveAt}
              onRunCloudStorageCheck={runManualCloudCheck}
              onRetrySync={retrySyncNow}
              onDiscardOutboxItem={discardOutboxItem}
              initialTab={customizeInitialTab}
              legacyBackupExists={localBackupExists}
              isJournalLocked={isJournalPrivateLocked}
              journalMigrationProgress={journalMigrationProgress}
              onUpdate={(patch) => {
                if (patch.customImageUrl !== undefined) {
                  setBgImgError(false);
                }
                updateSettings(patch);
              }}
              onJournalPinConfigured={() => setJournalLocked(false)}
              onExportJournalPlainText={handleExportJournalPlainText}
              onExportJournalEncrypted={handleExportJournalEncrypted}
              onRestoreEncryptedJournalBackup={handleRestoreEncryptedJournalBackup}
              onConfirmEnableJournalEncryption={handleConfirmEnableJournalEncryption}
              onChangeJournalPassphrase={handleChangeJournalPassphrase}
              onDisableJournalEncryption={handleDisableJournalEncryption}
              onApply={() => {
                appearanceSnapshotRef.current = null;
                setShowCustomize(false);
              }}
              onCancel={() => {
                if (appearanceSnapshotRef.current) {
                  replaceAppearance(appearanceSnapshotRef.current);
                }
                appearanceSnapshotRef.current = null;
                setShowCustomize(false);
              }}
              onReset={() => {
                setBgImgError(false);
                resetAppearance();
              }}
              onResetSection={resetSection}
              onApplyMode={handleApplyMode}
              onCreateMode={(name, defaultView) => {
                const created = createMode(name, defaultView);
                if (created) {
                  notifyToast('Mode created', `Saved "${created.name}".`);
                }
              }}
              onRenameMode={renameMode}
              onUpdateModeSettings={updateModeSettings}
              onDeleteMode={deleteMode}
              onExportThemeJson={handleExportThemeJson}
              onImportThemeJson={handleImportThemeJson}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
              onApplySkillMarkdownImport={handleApplySkillMarkdownImport}
              onClearLegacyBackup={() => {
                void clearLocalBackupData().then(() => {
                  setLocalBackupExists(false);
                  setLocalInspection(null);
                  notifyToast(
                    'Backup cleared',
                    'Removed local browser backup data.'
                  );
                });
              }}
              onRenamePromptCategory={renamePromptCategory}
              onUpdateCardTemplates={(next) =>
                dispatch({
                  type: 'board:update_config',
                  cardTemplates: next,
                  actorName,
                })
              }
            />
          )}
        </AnimatePresence>

        {/* Command Palette (Ctrl/Cmd+K) */}
        <CommandPalette
          open={showCommandPalette}
          board={board}
          allItems={publicVisibleItems}
          modes={settings.modes}
          canUndo={canUndo}
          canRedo={canRedo}
          onClose={() => setShowCommandPalette(false)}
          onSwitchView={selectRoomView}
          onApplyMode={handleApplyMode}
          onOpenBoardConfig={() => setShowBoardConfig(true)}
          onSelectTask={handleOpenTask}
          onSelectItem={handleOpenWorkspaceItem}
          onQuickCreateTask={(phrase) => handleQuickCreateFromPhrase(phrase)}
          onMoveTask={(taskId, toColId) => moveTaskWithFeedback(taskId, toColId)}
          onOpenNewTaskModal={() => {
            const colId =
              board.columns.find((c) => c.id === 'col-todo')?.id ??
              board.columns[0]?.id ??
              'col-todo';
            setDrawerState({ open: true, mode: 'create', columnId: colId });
          }}
          onOpenTemplatePicker={() => setShowTemplatePicker(true)}
          onCreateFromTemplate={(tpl) => handleCreateFromTemplate(tpl)}
          onOpenNewNote={handleCreateAndOpenNote}
          onOpenNewMoodboard={handleCreateAndOpenMoodboard}
          onOpenNewPrompt={handleCreateAndOpenPrompt}
          onOpenNewDecision={handleCreateAndOpenDecision}
          onOpenNewHabit={handleCreateAndOpenHabit}
          onOpenNewProject={handleCreateAndOpenProject}
          onOpenNewSubject={handleCreateAndOpenSubject}
          onOpenNewProduction={handleCreateAndOpenProduction}
          onOpenNewShot={handleOpenNewShot}
          onOpenNewProp={handleCreateAndOpenProp}
          onOpenNewCharacter={() => handleCreateAndOpenBibleEntry('character')}
          onOpenNewLocation={() => handleCreateAndOpenBibleEntry('location')}
          onOpenNewLook={() => handleCreateAndOpenBibleEntry('look')}
          onOpenNewRecipe={handleCreateAndOpenRecipe}
          onOpenNewFailure={handleCreateAndOpenFailure}
          onOpenNewDream={handleOpenNewDream}
          onOpenNewDailyReflection={handleOpenNewDailyReflection}
          onOpenNewScreenplay={handleCreateAndOpenScreenplay}
          onLockJournal={hasJournalPin ? lockJournalNow : undefined}
          journalLocked={isJournalPrivateLocked}
          onOpenStudyReview={() => {
            setView('study');
            setStudyReviewFilter(null);
            setStudySubroute('review');
          }}
          onOpenSkillLibrary={() => {
            setView('roadmaps');
            setSelectedRoadmapId(null);
            setRoadmapsSubroute('library');
          }}
          onOpenWeeklyReview={openWeeklyReview}
          onUndo={undo}
          onRedo={redo}
          onToggleTheme={cycleTheme}
        />

        {/* Keyboard Shortcuts Dialog */}
        <ShortcutsModal
          open={showShortcuts}
          shortcuts={settings.shortcuts}
          onUpdateShortcuts={(next) => updateSettings({ shortcuts: next })}
          onResetShortcuts={() => resetSection('shortcuts')}
          onClose={() => setShowShortcuts(false)}
        />

        {/* Board Settings Dialog */}
        <BoardConfigModal
          open={showBoardConfig}
          board={board}
          onClose={() => setShowBoardConfig(false)}
          onUpdateConfig={(config) =>
            dispatch({
              type: 'board:update_config',
              ...config,
              actorName,
            })
          }
        />

        {/* Tag Manager Dialog */}
        <AnimatePresence>
          {showTagManager && (
            <TagManagerModal
              tags={board.tags}
              tasks={activeTasks}
              allItems={publicVisibleItems}
              onCreateTag={(tag) =>
                dispatch({ type: 'tag:create', tag, actorName })
              }
              onDeleteTag={(tagId) =>
                dispatch({ type: 'tag:delete', tagId, actorName })
              }
              onClose={() => setShowTagManager(false)}
            />
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
