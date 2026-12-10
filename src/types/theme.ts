export type ThemeId = 'system' | 'paper' | 'ink';

export type LegacyThemeId =
  | 'light'
  | 'dark'
  | 'nordic-linen'
  | 'midnight-aurora'
  | 'botanical-sage'
  | 'midnight-lake'
  | 'aurora'
  | 'sakura-ink'
  | 'paper-studio'
  | 'terminal-neon'
  | 'sunset-atelier';

export type AccentPaletteId = 'vermilion';

export type BackdropMode = 'clean' | 'image';

export type CardDensity = 'comfortable' | 'compact';

export type ColumnWidthMode = 'narrow' | 'standard' | 'wide';

export type AnimationIntensity = 'off' | 'subtle' | 'normal';

export type FontPairId = 'editorial-sans' | 'editorial-serif';

export type ReducedMotionMode = 'system' | 'reduce' | 'motion';

export type RoomView =
  | 'today'
  | 'board'
  | 'list'
  | 'timeline'
  | 'roadmaps'
  | 'study'
  | 'week'
  | 'overview'
  | 'automations'
  | 'prompts'
  | 'ideas'
  | 'notes'
  | 'moodboards'
  | 'habits'
  | 'decisions'
  | 'pipelines'
  | 'shots'
  | 'bible'
  | 'recipes'
  | 'failures'
  | 'journal'
  | 'screenplay'
  | 'breakdown';

export type RoomGroupId =
  | 'Create'
  | 'Write'
  | 'Produce'
  | 'Plan'
  | 'Learn'
  | 'Track'
  | 'Lab';

export type SidebarGroupId = 'Pinned' | RoomGroupId;

export type TodayWidgetId = 'focus' | 'due' | 'stages' | 'recent';

export interface FilmGrammarEntry {
  code?: string;
  term: string;
  meaning: string;
}

export interface PromptBuilderSectionTemplate {
  id: string;
  label: string;
  template: string;
}

export type ShortcutActionId =
  | 'quickCapture'
  | 'newTask'
  | 'search'
  | 'commandPalette'
  | 'shortcuts'
  | 'addColumn'
  | 'focusTimer'
  | 'roomToday'
  | 'roomBoard'
  | 'roomList'
  | 'roomTimeline'
  | 'roomRoadmaps'
  | 'roomStudy'
  | 'roomWeek'
  | 'roomOverview'
  | 'roomAutomations'
  | 'roomPrompts'
  | 'roomIdeas'
  | 'roomNotes'
  | 'roomMoodboards'
  | 'roomHabits'
  | 'roomDecisions'
  | 'roomPipelines'
  | 'roomShots'
  | 'roomBible'
  | 'roomRecipes'
  | 'roomFailures'
  | 'roomJournal'
  | 'roomScreenplay'
  | 'roomBreakdown'
  | 'newDream'
  | 'mode1'
  | 'mode2'
  | 'mode3'
  | 'mode4';

export interface JournalPinHash {
  saltBase64: string;
  hashBase64: string;
  iterations: number;
}

export type JournalEncryptionMigrationState = 'idle' | 'encrypting' | 'decrypting';

export interface JournalEncryptionMetadata {
  version: 1;
  enabled: boolean;
  kdfIterations: number;
  passphraseSaltBase64: string;
  passphraseWrapIvBase64: string;
  wrappedKeyByPassphraseBase64: string;
  recoverySaltBase64: string;
  recoveryWrapIvBase64: string;
  wrappedKeyByRecoveryBase64: string;
  checkIvBase64: string;
  checkCiphertextBase64: string;
  migrationState?: JournalEncryptionMigrationState;
}

export type ShortcutMap = Record<ShortcutActionId, string>;

export interface ThemeTokens {
  bgPage: string;
  bgCard: string;
  bgSubtle: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  borderHairline: string;
  borderStrong: string;
  accent: string;
  accentHover: string;
  accentSoft: string;
  accentContrast: string;
  shadowOverlay: string;
}

export interface ThemePreset {
  id: Exclude<ThemeId, 'system'>;
  name: string;
  subtitle: string;
  isDark: boolean;
  previewSwatches: [string, string, string];
  tokens: ThemeTokens;
}

export interface FontPair {
  id: FontPairId;
  name: string;
  description: string;
  displayFont: string;
  bodyFont: string;
}

export interface WorkspaceMode {
  id: string;
  name: string;
  theme: ThemeId;
  density: CardDensity;
  animationIntensity: AnimationIntensity;
  defaultView: RoomView;
  builtIn?: boolean;
}

export type BreakdownShotNumberStyle = 'S01.1' | '1A' | 'plain' | 'legacy';

export interface BreakdownColumnViewPreset {
  id: string;
  name: string;
  columns: string[];
  builtIn?: boolean;
}

export interface AppearanceSettings {
  // Theme & Accent
  theme: ThemeId;

  // Navigation Layout & Prompt Library
  sidebarCollapsed?: boolean;
  sidebarCollapsedGroups?: SidebarGroupId[];
  pinnedRooms?: RoomView[];
  hiddenRooms?: RoomView[];
  roomOrderByGroup?: Partial<Record<RoomGroupId, RoomView[]>>;
  promptCategories?: string[];

  // Optional Background Image (off by default)
  backdropMode: BackdropMode;
  customImageUrl: string;
  scrimOpacity: number;

  // Typography, Density & Planning
  textSizePx: number;
  fontPair: FontPairId;
  cardDensity: CardDensity;
  columnWidth: ColumnWidthMode;
  weekStartsOn?: 'monday' | 'sunday';

  // Review, Focus Timer & Learning
  sundayReviewReminder?: boolean;
  focusTimerEnabled?: boolean;
  focusTimerSound?: boolean;
  focusPresets?: [number, number, number];
  focusBreakMinutes?: number;
  learningSkillLimit?: number;
  studyNewCardsPerDay?: number;
  studyReviewsPerDay?: number;
  studyGoalUnit?: 'minutes' | 'cards';
  studyDailyGoalTarget?: number;
  filmShotSizes?: FilmGrammarEntry[];
  filmCameraAngles?: FilmGrammarEntry[];
  filmCameraMovements?: FilmGrammarEntry[];
  promptBuilderStillSections?: PromptBuilderSectionTemplate[];
  promptBuilderMotionSections?: PromptBuilderSectionTemplate[];

  // Motion & Sound
  animationsEnabled: boolean;
  animationIntensity: AnimationIntensity;
  soundEnabled: boolean;
  soundVolume: number;

  // Accessibility
  highContrast: boolean;
  minTextSizePx: number;
  reducedMotionMode: ReducedMotionMode;
  dyslexiaFont: boolean;
  largeClickTargets: boolean;

  // Modes, Today layout & Shortcuts
  activeModeId: string;
  modes: WorkspaceMode[];
  shortcuts: ShortcutMap;
  todayWidgetOrder: TodayWidgetId[];

  // Journal & Privacy
  journalPinHash?: JournalPinHash | null;
  journalEncryption?: JournalEncryptionMetadata | null;
  journalAutoLockMinutes?: number;
  journalCountInOverview?: boolean;
  journalIncludeInExport?: boolean;
  journalDictationEnabled?: boolean;
  journalMorningShortcutEnabled?: boolean;
  journalMorningStartHour?: number;
  journalMorningEndHour?: number;
  journalDailyPrompts?: [string, string, string];

  // Screenplay Format & Page Settings
  screenplayPaperSize?: 'letter' | 'a4';
  screenplayMinutesPerPage?: number;
  screenplayDialogueIndentIn?: number;
  screenplayDialogueWidthIn?: number;
  screenplayParentheticalIndentIn?: number;
  screenplayCharacterIndentIn?: number;

  // Breakdown Settings
  breakdownCharTrigger?: string;
  breakdownPropTrigger?: string;
  breakdownClipLimitSec?: number;
  breakdownWordsPerSec?: number;
  breakdownShotNumberStyle?: BreakdownShotNumberStyle;
  breakdownColumnViews?: BreakdownColumnViewPreset[];
}
