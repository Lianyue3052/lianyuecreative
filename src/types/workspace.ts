import type { CardAttachment, Priority, Subtask, TaskComment } from './kanban.ts';

export type ItemType =
  | 'card'
  | 'idea'
  | 'note'
  | 'moodboard'
  | 'prompt'
  | 'chain'
  | 'project'
  | 'skill'
  | 'roadmap'
  | 'habit'
  | 'decision'
  | 'subject'
  | 'deck'
  | 'template'
  | 'production'
  | 'scene'
  | 'shot'
  | 'take'
  | 'character'
  | 'location'
  | 'look'
  | 'recipe'
  | 'failure'
  | 'journal_entry'
  | 'screenplay'
  | 'prop';

export interface ItemTypeDefinition {
  type: ItemType;
  label: string;
  pluralLabel: string;
  defaultRoom:
    | 'board'
    | 'ideas'
    | 'notes'
    | 'moodboards'
    | 'prompts'
    | 'timeline'
    | 'roadmaps'
    | 'study'
    | 'overview'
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
}

export const ITEM_TYPES: ItemTypeDefinition[] = [
  {
    type: 'card',
    label: 'Card',
    pluralLabel: 'Cards',
    defaultRoom: 'board',
  },
  {
    type: 'idea',
    label: 'Idea',
    pluralLabel: 'Ideas',
    defaultRoom: 'ideas',
  },
  {
    type: 'note',
    label: 'Note',
    pluralLabel: 'Notes',
    defaultRoom: 'notes',
  },
  {
    type: 'moodboard',
    label: 'Canvas',
    pluralLabel: 'Canvas boards',
    defaultRoom: 'moodboards',
  },
  {
    type: 'project',
    label: 'Project',
    pluralLabel: 'Projects',
    defaultRoom: 'timeline',
  },
  {
    type: 'skill',
    label: 'Skill',
    pluralLabel: 'Skills',
    defaultRoom: 'roadmaps',
  },
  {
    type: 'roadmap',
    label: 'Roadmap',
    pluralLabel: 'Roadmaps',
    defaultRoom: 'roadmaps',
  },
  {
    type: 'prompt',
    label: 'Prompt',
    pluralLabel: 'Prompts',
    defaultRoom: 'prompts',
  },
  {
    type: 'chain',
    label: 'Chain',
    pluralLabel: 'Chains',
    defaultRoom: 'prompts',
  },
  {
    type: 'habit',
    label: 'Habit',
    pluralLabel: 'Habits',
    defaultRoom: 'habits',
  },
  {
    type: 'decision',
    label: 'Decision',
    pluralLabel: 'Decisions',
    defaultRoom: 'decisions',
  },
  {
    type: 'subject',
    label: 'Subject',
    pluralLabel: 'Subjects',
    defaultRoom: 'study',
  },
  {
    type: 'deck',
    label: 'Deck',
    pluralLabel: 'Decks',
    defaultRoom: 'study',
  },
  {
    type: 'production',
    label: 'Production',
    pluralLabel: 'Productions',
    defaultRoom: 'pipelines',
  },
  {
    type: 'template',
    label: 'Template',
    pluralLabel: 'Templates',
    defaultRoom: 'pipelines',
  },
  {
    type: 'scene',
    label: 'Scene',
    pluralLabel: 'Scenes',
    defaultRoom: 'shots',
  },
  {
    type: 'shot',
    label: 'Shot',
    pluralLabel: 'Shots',
    defaultRoom: 'shots',
  },
  {
    type: 'take',
    label: 'Take',
    pluralLabel: 'Takes',
    defaultRoom: 'shots',
  },
  {
    type: 'character',
    label: 'Character',
    pluralLabel: 'Characters',
    defaultRoom: 'bible',
  },
  {
    type: 'location',
    label: 'Location',
    pluralLabel: 'Locations',
    defaultRoom: 'bible',
  },
  {
    type: 'look',
    label: 'Look',
    pluralLabel: 'Looks',
    defaultRoom: 'bible',
  },
  {
    type: 'recipe',
    label: 'Recipe',
    pluralLabel: 'Recipes',
    defaultRoom: 'recipes',
  },
  {
    type: 'failure',
    label: 'Failure',
    pluralLabel: 'Failures',
    defaultRoom: 'failures',
  },
  {
    type: 'journal_entry',
    label: 'Journal entry',
    pluralLabel: 'Journal entries',
    defaultRoom: 'journal',
  },
  {
    type: 'screenplay',
    label: 'Screenplay',
    pluralLabel: 'Screenplays',
    defaultRoom: 'screenplay',
  },
  {
    type: 'prop',
    label: 'Prop',
    pluralLabel: 'Props',
    defaultRoom: 'breakdown',
  },
];

export interface CardItemData {
  columnId: string;
  order: number;
  dueDate: string;
  plannedFor?: string;
  projectId?: string | null;
  priority: Priority;
  subtasks: Subtask[];
  progress: number;
  progressManual?: boolean;
  attachmentsCount: number;
  commentsCount: number;
  attachments?: CardAttachment[];
  comments?: TaskComment[];
}

export interface PromptExample {
  id: string;
  kind: 'text' | 'image';
  content: string; // text content or 'file://<fileId>'
  note: string;
  createdAt: number;
}

export interface PromptVariablePref {
  remember: boolean;
  value: string;
}

export interface PromptItemData {
  category: string;
  usageNote: string;
  useCount: number;
  lastUsedAt: number | null;
  pinned: boolean;
  variablePrefs: Record<string, PromptVariablePref>;
  examples: PromptExample[];
}

export interface ChainItemData {
  description: string;
  promptIds: string[];
}

export type ProjectStatus = 'active' | 'paused' | 'done';

export interface ProjectMilestone {
  id: string;
  label: string;
  date: string;
}

export interface ProjectItemData {
  goal: string;
  startDate: string;
  dueDate: string;
  status: ProjectStatus;
  milestones: ProjectMilestone[];
}

export type NoteTemplateId = 'blank' | 'explain' | 'brief';

export interface NoteItemData {
  kind?: 'review' | 'note';
  template?: NoteTemplateId;
  weekStartIso?: string;
  weekEndIso?: string;
  wentWell?: string;
  toChange?: string;
  nextWeekFocus?: string;
}

export interface IdeaItemData {
  source?: string;
}

export type BoardViewMode = 'grid' | 'canvas';

export type MoodboardElementKind = 'image' | 'text' | 'swatch';

export interface MoodboardElement {
  id: string;
  kind: MoodboardElementKind;
  content: string; // 'file://<id>' for image, plain snippet for text, '#RRGGBB' for swatch
  caption: string;
  sourceUrl: string;
  palette?: string[];
  createdAt: number;
}

export type CanvasElementKind = 'image' | 'text' | 'swatch' | 'frame' | 'link';

export interface CanvasElement {
  id: string;
  boardId: string;
  kind: CanvasElementKind;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zOrder: number;
  parentFrameId?: string | null;
  content: string; // 'file://<id>' for image, note text, '#RRGGBB', frame title, or 'https://...'
  thumbnailRef?: string | null;
  highDetail?: boolean;
  naturalWidth?: number;
  naturalHeight?: number;
  aspectLocked?: boolean;
  caption: string;
  sourceUrl: string;
  palette?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface MoodboardItemData {
  items: MoodboardElement[];
  viewMode?: BoardViewMode;
  canvasInitialized?: boolean;
}

export type SkillFunction =
  | ''
  | 'Understand'
  | 'Imagine'
  | 'Design'
  | 'Produce'
  | 'Engineer'
  | 'Deliver';

export type SkillStatus = 'not_started' | 'learning' | 'done' | 'skipped';

export type SkillPriority = '' | 'now' | 'next' | 'later';

export interface SkillExercise {
  id: string;
  text: string;
  done: boolean;
}

export interface SkillResource {
  id: string;
  title: string;
  url: string;
}

export interface SkillItemData {
  summary: string;
  function: SkillFunction;
  discipline: string;
  group: string;
  tools: string[];
  prerequisites: string[];
  status: SkillStatus;
  level: number;
  targetLevel: number;
  priority: SkillPriority;
  exercises: SkillExercise[];
  projectIdea: string;
  resources: SkillResource[];
  notes: string;
}

export type RoadmapPlacement = 'main' | 'left' | 'right';

export interface RoadmapEntry {
  id: string;
  skillId: string;
  placement: RoadmapPlacement;
}

export interface RoadmapStage {
  id: string;
  title: string;
  entries: RoadmapEntry[];
}

export interface RoadmapItemData {
  summary: string;
  stages: RoadmapStage[];
}

export interface HabitItemData {
  targetDaysPerWeek: number;
  paused: boolean;
  completions: string[]; // unique sorted local YYYY-MM-DD strings
}

export interface DecisionItemData {
  date: string; // local YYYY-MM-DD
  context: string;
  options: string[];
  choice: string;
  why: string;
  reviewDate: string; // optional local YYYY-MM-DD
}

export type StudyResourceStatus = 'not_started' | 'in_progress' | 'done';

export interface StudyResource {
  id: string;
  title: string;
  link: string;
  kind: string; // free text e.g. course, book, video
  current: number;
  total: number;
  unit: string;
}

export interface StudyFlashcard {
  id: string;
  frontText: string;
  frontImage: string; // '' | 'file://...' | 'https://...'
  backText: string;
  backImage: string;
  interval: number; // days
  ease: number; // starts 2.5, min 1.3
  dueDate: string; // local YYYY-MM-DD
  repetitions: number;
  createdAt: number;
  lastReviewedAt: number | null;
}

export interface StudyLogEntry {
  id: string;
  dateIso: string; // local YYYY-MM-DD
  minutes: number;
  timestamp: number;
  source: 'focus' | 'manual';
  note?: string;
}

export interface SubjectItemData {
  goal: string;
  targetDate: string; // optional local YYYY-MM-DD
  resources: StudyResource[];
  sessions: StudyLogEntry[];
}

export interface DeckItemData {
  subjectId: string;
  cards: StudyFlashcard[];
}

export type ProductionStageStatus = 'not_started' | 'in_progress' | 'done';

export interface ProductionStageStep {
  id: string;
  title: string;
  completed: boolean;
  cardId?: string;
}

export interface ProductionStageLink {
  id: string;
  kind: 'item' | 'url';
  targetId?: string;
  title: string;
  url?: string;
}

export interface ProductionStage {
  id: string;
  title: string;
  status: ProductionStageStatus;
  steps: ProductionStageStep[];
  notes: string;
  links: ProductionStageLink[];
  isGate: boolean;
  approvedDate: string; // local YYYY-MM-DD or ''
  approvedNote: string;
  gateBypassNote?: string;
}

export interface PipelineTemplateStage {
  id: string;
  title: string;
  isGate: boolean;
  steps: string[];
}

export interface PipelineTemplateItemData {
  kind: string;
  stages: PipelineTemplateStage[];
}

export interface ProductionItemData {
  kind: string;
  targetRuntime: string;
  dueDate: string; // optional local YYYY-MM-DD
  creditsBudget: number | null;
  creditsUsed: number;
  creditsUnit: string;
  templateId?: string;
  lookId?: string;
  finalPublishedLink?: string;
  finalFileLocation?: string;
  stages: ProductionStage[];
}

export type ContinuityCategory =
  | 'Wardrobe'
  | 'Props'
  | 'Time of day'
  | 'Lighting'
  | 'Positions in frame';

export interface SceneContinuityItem {
  label: ContinuityCategory;
  checked: boolean;
  note: string;
}

export interface SceneItemData {
  productionId: string;
  number: number;
  locationId: string;
  timeOfDay: string;
  summary: string;
  continuity: SceneContinuityItem[];
  characterStates?: Record<string, Record<string, string>>;
  targetDurationSec?: number;
}

export type ShotStatus =
  | 'planned'
  | 'still_approved'
  | 'generated'
  | 'approved'
  | 'rejected';

export type DialogueSpeakerMark = '' | 'V.O.' | 'O.S.';

export interface ShotItemData {
  productionId: string;
  sceneId: string;
  order: number;
  number: string; // e.g. S03 SH12 or S03.1
  purpose: string; // one sentence, required before marking approved
  shotSize: string;
  cameraAngle: string;
  cameraMovement: string;
  lensFeel: string;
  action: string;
  dialogueLine: string;
  dialogueSpeakerId?: string;
  dialogueSpeakerMark?: DialogueSpeakerMark;
  durationSec: number;
  characterIds: string[];
  propIds?: string[];
  wardrobeByCharacter?: Record<string, string>;
  locationId: string;
  locationVariantId?: string;
  status: ShotStatus;
  selectedTakeId: string;
  notes: string;
}

export type TakeStage = 'still' | 'motion';
export type TakeVerdict = 'keep' | 'reject' | '';

export interface TakeReviewNote {
  id: string;
  timecode: string;
  text: string;
  cardId?: string;
}

export interface TakeItemData {
  productionId: string;
  shotId: string;
  takeNumber: number;
  stage: TakeStage;
  tool: string;
  promptUsed: string;
  whatIChanged: string;
  aspectRatio: string;
  durationSec: number;
  creditsSpent: number;
  thumbnailFileId: string; // '' or 'file://<id>' stored in shared imageStore
  verdict: TakeVerdict;
  usedInFinalCut: boolean;
  failureReason: string;
  recipeNotes: string;
  reviewNotes: TakeReviewNote[];
}

export type BibleImageLabel =
  | 'front'
  | 'side'
  | 'three quarter'
  | 'expression'
  | 'full body'
  | 'other';

export interface BibleReferenceImage {
  id: string;
  fileId: string; // 'file://<id>' stored in IndexedDB files store
  label: BibleImageLabel;
  note?: string;
  createdAt: number;
}

export interface CharacterRelationship {
  id: string;
  characterId: string;
  note: string;
}

export interface CharacterVoiceNotes {
  tone: string;
  pace: string;
  accent: string;
  voiceModel: string;
}

export interface CharacterWardrobeSet {
  id: string;
  name: string;
  description: string;
  images: BibleReferenceImage[];
}

export interface CharacterAttributeRow {
  key: string;
  label: string;
  group: string;
  value: string;
}

export interface CharacterItemData {
  role: string;
  description: string;
  identityBlock: string;
  goal: string;
  flaw: string;
  arc: string;
  relationships: CharacterRelationship[];
  voiceNotes: CharacterVoiceNotes;
  wardrobeSets: CharacterWardrobeSet[];
  images: BibleReferenceImage[];
  attributes?: CharacterAttributeRow[];
}

export interface LocationTimeVariant {
  id: string;
  timeOfDay: string;
  description: string;
  images: BibleReferenceImage[];
}

export interface LocationItemData {
  description: string;
  identityBlock: string;
  lightingNotes: string;
  variants: LocationTimeVariant[];
  images: BibleReferenceImage[];
}

export interface LookItemData {
  styleBlock: string;
  palette: string[]; // hex strings e.g. '#D9480F'
  avoid: string[];
  defaultAspectRatio: string;
  moodboardId: string;
}

export type RecipeKind = 'still' | 'motion';
export type RecipeStatus = 'working' | 'needs_rework' | 'retired';

export interface RecipeItemData {
  purpose: string;
  kind: RecipeKind;
  tool: string;
  promptText: string;
  referenceStills: string[]; // up to 6 'file://<id>' refs via imageStore
  settingsNotes: string;
  whatMakesItWork: string;
  whatToAvoid: string;
  status: RecipeStatus;
  useCount: number;
  lastUsedAt: number | null;
}

export interface FailureFix {
  id: string;
  text: string;
  tool: string;
  date: string; // local YYYY-MM-DD
  linkedItemId: string; // optional recipe or take ID
}

export interface FailureItemData {
  name: string;
  whatItLooksLike: string;
  possibleCauses: string[];
  fixes: FailureFix[];
}

export type JournalEntryKind = 'dream' | 'daily' | 'experience';

export type JournalDreamType =
  | ''
  | 'ordinary'
  | 'recurring'
  | 'nightmare'
  | 'lucid'
  | 'other';

export interface JournalEmotion {
  id: string;
  name: string;
  strength?: 1 | 2 | 3 | 4 | 5;
}

export interface JournalReflectionResponse {
  prompt: string;
  answer: string;
}

export interface JournalEntryData {
  kind: JournalEntryKind;
  date: string; // local YYYY-MM-DD
  time: string; // local HH:MM
  people: string[];
  places: string[];
  emotions: JournalEmotion[];
  dreamType: JournalDreamType;
  wakingLifeNote: string;
  sketches: string[]; // 'file://...' refs stored via shared image helper
  reflectionResponses: JournalReflectionResponse[];
  oneWord: string;
}

export interface JournalEncryptedPayload {
  v: 1;
  ivBase64: string;
  ciphertextBase64: string;
}

export interface EncryptedJournalEntryData {
  encryptedPayload: JournalEncryptedPayload;
}

export interface ScreenplayItemData {
  author: string;
  draftLabel: string;
  productionId: string;
  logline: string;
  hook: string;
  cliffhanger: string;
  targetRuntime: string;
}

export type PropCategory =
  | 'hero prop'
  | 'set dressing'
  | 'wardrobe'
  | 'vehicle'
  | 'other';

export type PropStatus = 'Needed' | 'Designed' | 'Approved';

export interface PropItemData {
  category: PropCategory;
  description: string;
  identityBlock: string;
  images: BibleReferenceImage[];
  ownerCharacterId: string;
  status: PropStatus;
  notes: string;
}

export interface BreakdownAttributeDef {
  key: string;
  label: string;
  group: string;
  scope: 'scene' | 'profile';
}

export interface ProductionBreakdownSchema {
  productionId: string;
  sceneRows: BreakdownAttributeDef[];
  profileRows: BreakdownAttributeDef[];
  updatedAt: number;
}

export type WorkspaceItemData =
  | CardItemData
  | IdeaItemData
  | MoodboardItemData
  | PromptItemData
  | ChainItemData
  | ProjectItemData
  | NoteItemData
  | SkillItemData
  | RoadmapItemData
  | HabitItemData
  | DecisionItemData
  | SubjectItemData
  | DeckItemData
  | PipelineTemplateItemData
  | ProductionItemData
  | SceneItemData
  | ShotItemData
  | TakeItemData
  | CharacterItemData
  | LocationItemData
  | LookItemData
  | RecipeItemData
  | FailureItemData
  | JournalEntryData
  | EncryptedJournalEntryData
  | ScreenplayItemData
  | PropItemData;

export interface WorkspaceItem<TData = WorkspaceItemData> {
  id: string;
  type: ItemType;
  title: string;
  body: string;
  tags: string[]; // plain lowercase normalized strings, max 8
  links: string[]; // outgoing item IDs
  createdAt: number;
  updatedAt: number;
  archivedAt: number | null;
  data: TData;
}

export type ActivityEventType =
  | 'created'
  | 'moved'
  | 'completed'
  | 'reopened'
  | 'checklist_checked'
  | 'checklist_unchecked'
  | 'edited'
  | 'archived'
  | 'focus_finished'
  | 'habit_completed'
  | 'flashcard_reviewed'
  | 'journal_entry_logged';

export interface ActivityEvent {
  id: string;
  type: ActivityEventType;
  timestamp: number;
  dateIso: string; // local YYYY-MM-DD
  itemId: string;
  itemTitle?: string;
  fromStage?: string;
  toStage?: string;
  subtaskTitle?: string;
  minutes?: number;
  dueDateAtCompletion?: string;
  subjectId?: string;
  subjectTitle?: string;
  deckId?: string;
}

export interface FocusTimerSessionState {
  phase: 'focus' | 'break';
  status: 'running' | 'paused';
  startedAt: number | null;
  durationSeconds: number;
  remainingWhenPaused: number;
  plannedMinutes: number;
  cardId: string | null;
  cardTitle: string | null;
  subjectId?: string | null;
  subjectTitle?: string | null;
  breakMinutes: number;
}

export interface ItemVersion {
  id: string;
  itemId: string;
  timestamp: number;
  summary: string;
  kind?: 'manual' | 'auto';
  snapshot: WorkspaceItem;
}

export interface StoredFileRecord {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: number;
  blob: Blob;
}

export interface SerializedFileRecord {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: number;
  dataUrl: string;
  encryptionVersion?: number;
  ivBase64?: string;
  ciphertextBase64?: string;
}

export interface WorkspaceExportPayload {
  version: number;
  exportedAt: string;
  items: WorkspaceItem[];
  versions: ItemVersion[];
  canvasElements?: CanvasElement[];
  events?: ActivityEvent[];
  settings: Record<string, unknown>;
  files?: SerializedFileRecord[];
}

export interface PromptExportPayload {
  version: number;
  exportedAt: string;
  prompts: WorkspaceItem<PromptItemData>[];
  versions?: ItemVersion[];
  files?: SerializedFileRecord[];
  categories?: string[];
}

export interface LegacyBackupRecord {
  createdAt: number;
  boardRaw?: string | null;
  appearanceRaw?: string | null;
  savedViewsRaw?: string | null;
  actorNameRaw?: string | null;
  idbBoard?: unknown;
  idbAppearance?: unknown;
  counts?: {
    cards: number;
    checklistSteps: number;
    tags: number;
  };
}

export interface MigrationVerificationReport {
  verified: boolean;
  preCounts: {
    cards: number;
    checklistSteps: number;
    tags: number;
  };
  postCounts: {
    cards: number;
    checklistSteps: number;
    tags: number;
  };
}
