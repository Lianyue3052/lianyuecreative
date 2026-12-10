import type {
  AppearanceSettings,
  FilmGrammarEntry,
  FontPair,
  LegacyThemeId,
  PromptBuilderSectionTemplate,
  RoomGroupId,
  RoomView,
  ShortcutActionId,
  ShortcutMap,
  SidebarGroupId,
  ThemeId,
  ThemePreset,
  TodayWidgetId,
  WorkspaceMode,
} from '../types/theme.ts';
import type { Column, ColumnTone } from '../types/kanban.ts';

export interface WorkspaceRoomMeta {
  id: RoomView;
  label: string;
  group: RoomGroupId;
}

export const ROOM_GROUPS_ORDER: RoomGroupId[] = [
  'Create',
  'Write',
  'Produce',
  'Plan',
  'Learn',
  'Track',
  'Lab',
];

export const WORKSPACE_ROOMS: WorkspaceRoomMeta[] = [
  { id: 'ideas', label: 'Ideas', group: 'Create' },
  { id: 'notes', label: 'Notes', group: 'Create' },
  { id: 'moodboards', label: 'Canvas', group: 'Create' },
  { id: 'prompts', label: 'Prompts', group: 'Create' },
  { id: 'decisions', label: 'Decisions', group: 'Create' },
  { id: 'journal', label: 'Journal', group: 'Write' },
  { id: 'screenplay', label: 'Screenplay', group: 'Write' },
  { id: 'pipelines', label: 'Pipelines', group: 'Produce' },
  { id: 'shots', label: 'Shots', group: 'Produce' },
  { id: 'breakdown', label: 'Breakdown', group: 'Produce' },
  { id: 'bible', label: 'Bible', group: 'Produce' },
  { id: 'recipes', label: 'Recipes', group: 'Produce' },
  { id: 'failures', label: 'Failures', group: 'Produce' },
  { id: 'today', label: 'Today', group: 'Plan' },
  { id: 'week', label: 'Week', group: 'Plan' },
  { id: 'board', label: 'Board', group: 'Plan' },
  { id: 'timeline', label: 'Timeline', group: 'Plan' },
  { id: 'automations', label: 'Automations', group: 'Plan' },
  { id: 'roadmaps', label: 'Roadmaps', group: 'Learn' },
  { id: 'study', label: 'Study', group: 'Learn' },
  { id: 'overview', label: 'Overview', group: 'Track' },
  { id: 'habits', label: 'Habits', group: 'Track' },
];

const WORKSPACE_ROOM_MAP = new Map<RoomView, WorkspaceRoomMeta>(
  WORKSPACE_ROOMS.map((r) => [r.id, r])
);

export function getWorkspaceRoomMeta(id: RoomView): WorkspaceRoomMeta | undefined {
  return WORKSPACE_ROOM_MAP.get(id);
}

export function isValidSidebarGroupId(val: unknown): val is SidebarGroupId {
  return (
    val === 'Pinned' ||
    (typeof val === 'string' && ROOM_GROUPS_ORDER.includes(val as RoomGroupId))
  );
}

export function getOrderedRoomsForGroup(
  group: RoomGroupId,
  roomOrderByGroup?: Partial<Record<RoomGroupId, RoomView[]>>
): WorkspaceRoomMeta[] {
  const canonical = WORKSPACE_ROOMS.filter((r) => r.group === group);
  const customOrder = roomOrderByGroup?.[group];
  if (!Array.isArray(customOrder) || customOrder.length === 0) {
    return canonical;
  }
  const rank = new Map<RoomView, number>();
  customOrder.forEach((id, idx) => {
    if (!rank.has(id)) rank.set(id, idx);
  });
  return [...canonical].sort((a, b) => {
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return canonical.indexOf(a) - canonical.indexOf(b);
  });
}

export function getVisiblePinnedRooms(
  settings: Pick<AppearanceSettings, 'pinnedRooms' | 'hiddenRooms'>
): WorkspaceRoomMeta[] {
  const hidden = new Set<RoomView>(settings.hiddenRooms ?? []);
  const seen = new Set<RoomView>();
  const result: WorkspaceRoomMeta[] = [];
  for (const id of settings.pinnedRooms ?? []) {
    if (seen.has(id) || hidden.has(id)) continue;
    const meta = WORKSPACE_ROOM_MAP.get(id);
    if (!meta) continue;
    seen.add(id);
    result.push(meta);
  }
  return result;
}

export function getVisibleGroupedRooms(
  settings: Pick<AppearanceSettings, 'hiddenRooms' | 'roomOrderByGroup'>
): { group: RoomGroupId; rooms: WorkspaceRoomMeta[] }[] {
  const hidden = new Set<RoomView>(settings.hiddenRooms ?? []);
  const groups: { group: RoomGroupId; rooms: WorkspaceRoomMeta[] }[] = [];
  for (const group of ROOM_GROUPS_ORDER) {
    const rooms = getOrderedRoomsForGroup(group, settings.roomOrderByGroup).filter(
      (r) => !hidden.has(r.id)
    );
    if (rooms.length > 0) {
      groups.push({ group, rooms });
    }
  }
  return groups;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'paper',
    name: 'Paper',
    subtitle: 'Warm off-white paper and deep charcoal type',
    isDark: false,
    previewSwatches: ['#FAF9F6', '#FFFFFF', '#D9480F'],
    tokens: {
      bgPage: '#FAF9F6',
      bgCard: '#FFFFFF',
      bgSubtle: '#F3F1EC',
      textPrimary: '#1A1A1A',
      textSecondary: '#6B6B6B',
      textMuted: '#9A9A95',
      borderHairline: '#E7E5E0',
      borderStrong: '#D6D3CC',
      accent: '#D9480F',
      accentHover: '#BF3E0B',
      accentSoft: 'rgba(217, 72, 15, 0.08)',
      accentContrast: '#FFFFFF',
      shadowOverlay: '0 8px 24px rgba(0, 0, 0, 0.08)',
    },
  },
  {
    id: 'ink',
    name: 'Ink',
    subtitle: 'Near-black matte surface and soft paper type',
    isDark: true,
    previewSwatches: ['#0F0F10', '#161617', '#F4743B'],
    tokens: {
      bgPage: '#0F0F10',
      bgCard: '#161617',
      bgSubtle: '#1D1D1F',
      textPrimary: '#EDEDED',
      textSecondary: '#8A8A8E',
      textMuted: '#5F5F63',
      borderHairline: '#26262A',
      borderStrong: '#34343A',
      accent: '#F4743B',
      accentHover: '#F68959',
      accentSoft: 'rgba(244, 116, 59, 0.12)',
      accentContrast: '#0F0F10',
      shadowOverlay: '0 8px 24px rgba(0, 0, 0, 0.45)',
    },
  },
];

export function normalizeThemeId(id: string | undefined): ThemeId {
  if (!id) return 'system';
  if (id === 'system' || id === 'paper' || id === 'ink') return id;
  const darkLegacy = new Set<string>([
    'dark',
    'midnight-lake',
    'aurora',
    'terminal-neon',
    'sunset-atelier',
    'midnight-aurora',
  ]);
  if (darkLegacy.has(id)) return 'ink';
  const lightLegacy = new Set<string>([
    'light',
    'paper-studio',
    'sakura-ink',
    'nordic-linen',
    'botanical-sage',
  ]);
  if (lightLegacy.has(id)) return 'paper';
  return 'system';
}

export function resolveThemePreset(
  id: ThemeId | LegacyThemeId | string,
  systemPrefersDark: boolean
): ThemePreset {
  const normalized = normalizeThemeId(id);
  if (normalized === 'system') {
    return systemPrefersDark ? THEME_PRESETS[1] : THEME_PRESETS[0];
  }
  return normalized === 'ink' ? THEME_PRESETS[1] : THEME_PRESETS[0];
}

export const FONT_PAIRS: FontPair[] = [
  {
    id: 'editorial-sans',
    name: 'Instrument Sans',
    description: 'Clean neutral sans across headings and body',
    displayFont: "'Instrument Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    bodyFont: "'Instrument Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  },
  {
    id: 'editorial-serif',
    name: 'Instrument Serif & Sans',
    description: 'Quiet serif wordmark with Instrument Sans UI',
    displayFont: "'Instrument Serif', Georgia, serif",
    bodyFont: "'Instrument Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  },
];

export const DEFAULT_MODES: WorkspaceMode[] = [
  {
    id: 'mode-studio',
    name: 'Studio',
    theme: 'system',
    density: 'comfortable',
    animationIntensity: 'subtle',
    defaultView: 'board',
    builtIn: true,
  },
  {
    id: 'mode-paper',
    name: 'Paper',
    theme: 'paper',
    density: 'comfortable',
    animationIntensity: 'subtle',
    defaultView: 'board',
    builtIn: true,
  },
  {
    id: 'mode-compact',
    name: 'Compact',
    theme: 'system',
    density: 'compact',
    animationIntensity: 'subtle',
    defaultView: 'list',
    builtIn: true,
  },
  {
    id: 'mode-ink',
    name: 'Ink',
    theme: 'ink',
    density: 'comfortable',
    animationIntensity: 'subtle',
    defaultView: 'board',
    builtIn: true,
  },
];

export const DEFAULT_PROMPT_CATEGORIES: string[] = [
  'Image',
  'Writing',
  'Code',
  'Music',
  'Research',
  'Design',
  'Other',
];

export const DEFAULT_FILM_SHOT_SIZES: FilmGrammarEntry[] = [
  { term: 'extreme wide', meaning: 'Establishes vast scale and setting' },
  { term: 'wide', meaning: 'Shows full environment and character placement' },
  { term: 'full', meaning: 'Frames subject from head to toe' },
  { term: 'medium', meaning: 'Frames subject from waist up' },
  { term: 'medium close-up', meaning: 'Frames subject from chest up' },
  { term: 'close-up', meaning: 'Tight on face or detail' },
  { term: 'extreme close-up', meaning: 'Isolates eyes, hands, or key object' },
];

export const DEFAULT_FILM_CAMERA_ANGLES: FilmGrammarEntry[] = [
  { term: 'eye level', meaning: 'Neutral human perspective' },
  { term: 'low', meaning: 'Looks upward to add scale or tension' },
  { term: 'high', meaning: 'Looks downward for overview or vulnerability' },
  { term: 'over the shoulder', meaning: 'Frames action past another character' },
  { term: 'point of view', meaning: 'Shows directly what a character sees' },
  { term: 'tilted', meaning: 'Canted horizon for unease or energy' },
];

export const DEFAULT_FILM_CAMERA_MOVEMENTS: FilmGrammarEntry[] = [
  { term: 'static', meaning: 'Locked camera frame' },
  { term: 'pan', meaning: 'Horizontal camera rotation' },
  { term: 'tilt', meaning: 'Vertical camera rotation' },
  { term: 'push in', meaning: 'Moves closer toward subject' },
  { term: 'pull back', meaning: 'Moves away to reveal context' },
  { term: 'tracking', meaning: 'Follows alongside a moving subject' },
  { term: 'handheld', meaning: 'Organic motion with subtle camera shake' },
  { term: 'focus pull', meaning: 'Shifts sharp focus between planes' },
];

export const PROMPT_BUILDER_VARIABLES: { key: string; description: string }[] = [
  { key: 'purpose', description: 'Shot purpose' },
  { key: 'subjects', description: 'Linked characters identity blocks + chosen wardrobe' },
  { key: 'action', description: 'Shot action in frame' },
  { key: 'shot_size', description: 'Shot size' },
  { key: 'camera_angle', description: 'Camera angle' },
  { key: 'composition', description: 'Combined shot size and camera angle' },
  { key: 'camera_movement', description: 'Camera movement' },
  { key: 'lens_feel', description: 'Lens feel' },
  { key: 'camera', description: 'Combined camera movement and lens feel' },
  { key: 'lighting', description: 'Location lighting notes and time-of-day variant' },
  { key: 'style', description: 'Look style block (grade, grain, lens feel, mood)' },
  { key: 'palette', description: 'Look palette hex swatches' },
  { key: 'continuity', description: 'Preserve list from Bible and scene continuity' },
  { key: 'avoid', description: 'Look avoid list' },
  { key: 'constraints', description: 'Avoid list plus safety exclusions' },
  { key: 'aspect_ratio', description: 'Aspect ratio from Look or take' },
  { key: 'duration', description: 'Shot duration in seconds' },
  { key: 'output', description: 'Formatted aspect ratio and duration' },
  { key: 'timing_order', description: 'Duration and ordered motion beats' },
  { key: 'dialogue', description: 'Shot dialogue line' },
  { key: 'location_name', description: 'Location title' },
  { key: 'location_identity', description: 'Location identity block' },
  { key: 'time_of_day', description: 'Selected variant or scene time of day' },
];

export const DEFAULT_STILL_PROMPT_SECTIONS: PromptBuilderSectionTemplate[] = [
  { id: 'objective', label: 'Objective', template: '{{purpose}}' },
  { id: 'subject', label: 'Subject', template: '{{subjects}}' },
  { id: 'action', label: 'Action', template: '{{action}}' },
  { id: 'composition', label: 'Composition', template: '{{composition}}' },
  { id: 'camera', label: 'Camera', template: '{{camera}}' },
  { id: 'lighting_color', label: 'Lighting and color', template: '{{lighting}}' },
  { id: 'style_mood', label: 'Style and mood', template: '{{style_and_palette}}' },
  { id: 'continuity', label: 'Continuity', template: '{{continuity}}' },
  { id: 'constraints', label: 'Constraints', template: '{{constraints}}' },
  { id: 'output', label: 'Output', template: '{{output}}' },
];

export const DEFAULT_MOTION_PROMPT_SECTIONS: PromptBuilderSectionTemplate[] = [
  { id: 'subject_motion', label: 'Subject movement', template: '{{action}}' },
  { id: 'camera_motion', label: 'Camera movement', template: '{{camera}}' },
  { id: 'environment_motion', label: 'Environmental movement', template: '{{environment_motion}}' },
  { id: 'timing_order', label: 'Timing in order', template: '{{timing_order}}' },
  { id: 'preserve', label: 'What must not change', template: '{{continuity}}' },
  { id: 'constraints', label: 'Constraints', template: '{{constraints}}' },
  { id: 'output', label: 'Output', template: '{{output}}' },
];

export const DEFAULT_JOURNAL_DAILY_PROMPTS: [string, string, string] = [
  'What went well',
  'What was hard',
  'What I want to do tomorrow',
];

export const DEFAULT_BREAKDOWN_COLUMN_VIEWS: import('../types/theme.ts').BreakdownColumnViewPreset[] = [
  {
    id: 'view-writing',
    name: 'Writing',
    columns: ['number', 'action', 'dialogue', 'durationSec'],
    builtIn: true,
  },
  {
    id: 'view-generating',
    name: 'Generating',
    columns: ['number', 'shotType', 'characterIds', 'propIds', 'status', 'takesCount'],
    builtIn: true,
  },
  {
    id: 'view-editing',
    name: 'Editing',
    columns: ['number', 'durationSec', 'action', 'dialogue', 'status'],
    builtIn: true,
  },
];

export const DEFAULT_SHOT_TABLE_VISIBLE_COLUMNS: string[] = [
  'number',
  'durationSec',
  'action',
  'dialogue',
  'shotType',
  'characterIds',
  'propIds',
];

export const DEFAULT_CHARACTER_SCENE_ROWS: { key: string; label: string; group: string }[] = [
  { key: 'what', label: 'What', group: 'In this scene' },
  { key: 'when', label: 'When', group: 'In this scene' },
  { key: 'where', label: 'Where', group: 'In this scene' },
  { key: 'wearing', label: 'Wearing', group: 'In this scene' },
  { key: 'wants', label: 'Wants', group: 'In this scene' },
  { key: 'feeling', label: 'Feeling', group: 'In this scene' },
];

export const DEFAULT_CHARACTER_PROFILE_ROWS: { key: string; label: string; group: string }[] = [
  { key: 'age', label: 'Age', group: 'Profile' },
  { key: 'gender', label: 'Gender', group: 'Profile' },
  { key: 'look', label: 'Look', group: 'Profile' },
  { key: 'personality', label: 'Personality', group: 'Profile' },
  { key: 'belief', label: 'Belief', group: 'Profile' },
  { key: 'goal', label: 'Goal', group: 'Profile' },
  { key: 'flaw', label: 'Flaw', group: 'Profile' },
  { key: 'voice', label: 'Voice', group: 'Profile' },
];

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  quickCapture: 'c',
  newTask: 'n',
  newDream: 'd',
  search: '/',
  commandPalette: 'mod+k',
  shortcuts: '?',
  addColumn: 'shift+c',
  focusTimer: 'f',
  roomToday: '1',
  roomBoard: '2',
  roomList: '3',
  roomTimeline: '6',
  roomRoadmaps: '9',
  roomStudy: 'alt+s',
  roomWeek: '7',
  roomOverview: '8',
  roomAutomations: '4',
  roomPrompts: '5',
  roomIdeas: '0',
  roomNotes: 'alt+n',
  roomMoodboards: 'alt+m',
  roomHabits: 'alt+h',
  roomDecisions: 'alt+d',
  roomPipelines: 'alt+p',
  roomShots: 'alt+g',
  roomBreakdown: 'alt+t',
  roomBible: 'alt+b',
  roomRecipes: 'alt+r',
  roomFailures: 'alt+f',
  roomJournal: 'alt+j',
  roomScreenplay: 'alt+w',
  mode1: 'alt+1',
  mode2: 'alt+2',
  mode3: 'alt+3',
  mode4: 'alt+4',
};

export const SHORTCUT_LABELS: Record<ShortcutActionId, string> = {
  quickCapture: 'Quick capture item',
  newTask: 'Create new card (full panel)',
  newDream: 'New dream (Journal)',
  search: 'Search cards',
  commandPalette: 'Open command palette',
  shortcuts: 'Open keyboard shortcuts',
  addColumn: 'Add column',
  focusTimer: 'Open Focus timer',
  roomToday: 'Go to Today',
  roomBoard: 'Go to Board',
  roomList: 'Go to List',
  roomTimeline: 'Go to Timeline',
  roomRoadmaps: 'Go to Roadmaps',
  roomStudy: 'Go to Study',
  roomWeek: 'Go to Week',
  roomOverview: 'Go to Overview',
  roomAutomations: 'Go to Automations',
  roomPrompts: 'Go to Prompts',
  roomIdeas: 'Go to Ideas',
  roomNotes: 'Go to Notes',
  roomMoodboards: 'Go to Canvas',
  roomHabits: 'Go to Habits',
  roomDecisions: 'Go to Decisions',
  roomPipelines: 'Go to Pipelines',
  roomShots: 'Go to Shots',
  roomBreakdown: 'Go to Breakdown',
  roomBible: 'Go to Bible',
  roomRecipes: 'Go to Recipes',
  roomFailures: 'Go to Failures',
  roomJournal: 'Go to Journal',
  roomScreenplay: 'Go to Screenplay',
  mode1: 'Switch to mode 1',
  mode2: 'Switch to mode 2',
  mode3: 'Switch to mode 3',
  mode4: 'Switch to mode 4',
};

export const DEFAULT_TODAY_WIDGETS: TodayWidgetId[] = [
  'focus',
  'due',
  'stages',
  'recent',
];

export interface ColumnPreset {
  id: string;
  name: string;
  description: string;
  columns: Column[];
}

export const COLUMN_PRESETS: ColumnPreset[] = [
  {
    id: 'studio-simple',
    name: 'Ideas, To do, Doing, Done',
    description: 'Four calm stages from rough ideas to finished work',
    columns: [
      { id: 'col-ideas', title: 'Ideas', tone: 'slate' },
      { id: 'col-todo', title: 'To do', wipLimit: 6, tone: 'slate' },
      { id: 'col-progress', title: 'Doing', wipLimit: 4, tone: 'slate' },
      { id: 'col-done', title: 'Done', tone: 'slate' },
    ],
  },
  {
    id: 'editorial-desk',
    name: 'Editorial desk',
    description: 'Pitches, assigned, drafting, review, and published',
    columns: [
      { id: 'col-ideas', title: 'Pitches', tone: 'slate' },
      { id: 'col-todo', title: 'Assigned', wipLimit: 6, tone: 'slate' },
      { id: 'col-progress', title: 'Drafting', wipLimit: 4, tone: 'slate' },
      { id: 'col-review', title: 'Review', wipLimit: 4, tone: 'slate' },
      { id: 'col-done', title: 'Published', tone: 'slate' },
    ],
  },
  {
    id: 'classic-sprint',
    name: 'Product sprint',
    description: 'Backlog, active build, review, blocked, and done',
    columns: [
      { id: 'col-ideas', title: 'Ideas', tone: 'slate' },
      { id: 'col-todo', title: 'To do', wipLimit: 6, tone: 'slate' },
      { id: 'col-progress', title: 'Doing', wipLimit: 4, tone: 'slate' },
      { id: 'col-review', title: 'In review', wipLimit: 4, tone: 'slate' },
      { id: 'col-blocked', title: 'Blocked', wipLimit: 3, tone: 'slate' },
      { id: 'col-done', title: 'Done', tone: 'slate' },
    ],
  },
];

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: 'system',
  sidebarCollapsed: false,
  sidebarCollapsedGroups: [],
  pinnedRooms: [],
  hiddenRooms: [],
  roomOrderByGroup: {},
  promptCategories: DEFAULT_PROMPT_CATEGORIES,

  backdropMode: 'clean',
  customImageUrl: '',
  scrimOpacity: 85,

  textSizePx: 14,
  fontPair: 'editorial-sans',
  cardDensity: 'comfortable',
  columnWidth: 'standard',
  weekStartsOn: 'monday',

  sundayReviewReminder: false,
  focusTimerEnabled: false,
  focusTimerSound: false,
  focusPresets: [15, 25, 50],
  focusBreakMinutes: 5,
  learningSkillLimit: 3,
  studyNewCardsPerDay: 20,
  studyReviewsPerDay: 100,
  studyGoalUnit: 'minutes',
  studyDailyGoalTarget: 20,
  filmShotSizes: [],
  filmCameraAngles: [],
  filmCameraMovements: [],
  promptBuilderStillSections: [],
  promptBuilderMotionSections: [],

  animationsEnabled: true,
  animationIntensity: 'subtle',
  soundEnabled: false,
  soundVolume: 40,

  highContrast: false,
  minTextSizePx: 12,
  reducedMotionMode: 'system',
  dyslexiaFont: false,
  largeClickTargets: false,

  activeModeId: 'mode-studio',
  modes: DEFAULT_MODES,
  shortcuts: DEFAULT_SHORTCUTS,
  todayWidgetOrder: DEFAULT_TODAY_WIDGETS,

  journalPinHash: null,
  journalEncryption: null,
  journalAutoLockMinutes: 5,
  journalCountInOverview: false,
  journalIncludeInExport: false,
  journalDictationEnabled: false,
  journalMorningShortcutEnabled: false,
  journalMorningStartHour: 5,
  journalMorningEndHour: 10,
  journalDailyPrompts: DEFAULT_JOURNAL_DAILY_PROMPTS,

  screenplayPaperSize: 'letter',
  screenplayMinutesPerPage: 1,
  screenplayDialogueIndentIn: 1,
  screenplayDialogueWidthIn: 3.5,
  screenplayParentheticalIndentIn: 1.6,
  screenplayCharacterIndentIn: 2.2,

  breakdownCharTrigger: '@',
  breakdownPropTrigger: '&',
  breakdownClipLimitSec: 10,
  breakdownWordsPerSec: 2.5,
  breakdownShotNumberStyle: 'S01.1',
  breakdownColumnViews: DEFAULT_BREAKDOWN_COLUMN_VIEWS,
};

export const SECTION_DEFAULTS = {
  theme: {
    theme: DEFAULT_APPEARANCE.theme,
  },
  backdrop: {
    backdropMode: DEFAULT_APPEARANCE.backdropMode,
    customImageUrl: DEFAULT_APPEARANCE.customImageUrl,
    scrimOpacity: DEFAULT_APPEARANCE.scrimOpacity,
  },
  layout: {
    textSizePx: DEFAULT_APPEARANCE.textSizePx,
    fontPair: DEFAULT_APPEARANCE.fontPair,
    cardDensity: DEFAULT_APPEARANCE.cardDensity,
    columnWidth: DEFAULT_APPEARANCE.columnWidth,
    weekStartsOn: DEFAULT_APPEARANCE.weekStartsOn,
  },
  workflow: {
    sidebarCollapsedGroups: [] as SidebarGroupId[],
    pinnedRooms: [] as RoomView[],
    hiddenRooms: [] as RoomView[],
    roomOrderByGroup: {} as Partial<Record<RoomGroupId, RoomView[]>>,
    sundayReviewReminder: DEFAULT_APPEARANCE.sundayReviewReminder,
    focusTimerEnabled: DEFAULT_APPEARANCE.focusTimerEnabled,
    focusTimerSound: DEFAULT_APPEARANCE.focusTimerSound,
    focusPresets: [15, 25, 50] as [number, number, number],
    focusBreakMinutes: DEFAULT_APPEARANCE.focusBreakMinutes,
    learningSkillLimit: DEFAULT_APPEARANCE.learningSkillLimit,
    studyNewCardsPerDay: DEFAULT_APPEARANCE.studyNewCardsPerDay,
    studyReviewsPerDay: DEFAULT_APPEARANCE.studyReviewsPerDay,
    studyGoalUnit: DEFAULT_APPEARANCE.studyGoalUnit,
    studyDailyGoalTarget: DEFAULT_APPEARANCE.studyDailyGoalTarget,
    filmShotSizes: [],
    filmCameraAngles: [],
    filmCameraMovements: [],
    promptBuilderStillSections: [],
    promptBuilderMotionSections: [],
    breakdownCharTrigger: '@',
    breakdownPropTrigger: '&',
    breakdownClipLimitSec: 10,
    breakdownWordsPerSec: 2.5,
    breakdownShotNumberStyle: 'S01.1' as const,
    breakdownColumnViews: DEFAULT_BREAKDOWN_COLUMN_VIEWS,
  },
  modes: {
    activeModeId: DEFAULT_APPEARANCE.activeModeId,
    modes: DEFAULT_MODES,
  },
  motion: {
    animationsEnabled: DEFAULT_APPEARANCE.animationsEnabled,
    animationIntensity: DEFAULT_APPEARANCE.animationIntensity,
    soundEnabled: DEFAULT_APPEARANCE.soundEnabled,
    soundVolume: DEFAULT_APPEARANCE.soundVolume,
  },
  accessibility: {
    highContrast: DEFAULT_APPEARANCE.highContrast,
    minTextSizePx: DEFAULT_APPEARANCE.minTextSizePx,
    reducedMotionMode: DEFAULT_APPEARANCE.reducedMotionMode,
    dyslexiaFont: DEFAULT_APPEARANCE.dyslexiaFont,
    largeClickTargets: DEFAULT_APPEARANCE.largeClickTargets,
  },
  prompts: {
    promptCategories: DEFAULT_PROMPT_CATEGORIES,
  },
  shortcuts: {
    shortcuts: DEFAULT_SHORTCUTS,
  },
  journal: {
    journalAutoLockMinutes: DEFAULT_APPEARANCE.journalAutoLockMinutes,
    journalCountInOverview: DEFAULT_APPEARANCE.journalCountInOverview,
    journalIncludeInExport: DEFAULT_APPEARANCE.journalIncludeInExport,
    journalDictationEnabled: DEFAULT_APPEARANCE.journalDictationEnabled,
    journalMorningShortcutEnabled: DEFAULT_APPEARANCE.journalMorningShortcutEnabled,
    journalMorningStartHour: DEFAULT_APPEARANCE.journalMorningStartHour,
    journalMorningEndHour: DEFAULT_APPEARANCE.journalMorningEndHour,
    journalDailyPrompts: [...DEFAULT_JOURNAL_DAILY_PROMPTS] as [string, string, string],
  },
  screenplay: {
    screenplayPaperSize: 'letter',
    screenplayMinutesPerPage: 1,
    screenplayDialogueIndentIn: 1,
    screenplayDialogueWidthIn: 3.5,
    screenplayParentheticalIndentIn: 1.6,
    screenplayCharacterIndentIn: 2.2,
  },
} satisfies Record<string, Partial<AppearanceSettings>>;

export const COLUMN_TONES: { id: ColumnTone; label: string }[] = [
  { id: 'slate', label: 'Neutral' },
  { id: 'indigo', label: 'Cobalt' },
  { id: 'amber', label: 'Ochre' },
  { id: 'emerald', label: 'Sage' },
  { id: 'rose', label: 'Vermilion' },
];
