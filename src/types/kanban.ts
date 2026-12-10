export type Priority = 'low' | 'medium' | 'high';

export interface Tag {
  id: string;
  name: string;
}

export interface Subtask {
  id: string;
  title: string;
  completed: boolean;
}

export type ColumnTone =
  | 'slate'
  | 'amber'
  | 'sky'
  | 'rose'
  | 'emerald'
  | 'indigo'
  | 'violet';

export interface Column {
  id: string;
  title: string;
  wipLimit?: number;
  tone: ColumnTone;
  icon?: string;
}

export type AttachmentType = 'image' | 'swatch' | 'link';

export interface CardAttachment {
  id: string;
  type: AttachmentType;
  label: string;
  value: string;
}

export interface TaskComment {
  id: string;
  authorName: string;
  text: string;
  createdAt: number;
}

export interface CardTemplate {
  id: string;
  name: string;
  titlePattern?: string;
  description?: string;
  priority: Priority;
  tagIds: string[];
  tags?: string[];
  checklist: string[];
}

export interface Task {
  id: string;
  columnId: string;
  order: number;
  title: string;
  notes: string;
  priority: Priority;
  progress: number;
  progressManual?: boolean;
  dueDate: string;
  plannedFor?: string;
  projectId?: string | null;
  tagIds: string[];
  subtasks: Subtask[];
  attachmentsCount: number;
  commentsCount: number;
  createdAt?: number;
  updatedAt: number;
  archivedAt?: number | null;
  links?: string[];
  attachments?: CardAttachment[];
  comments?: TaskComment[];
}

export type AutomationTriggerType =
  | 'column_enter'
  | 'subtasks_complete'
  | 'subtasks_half'
  | 'tag_added'
  | 'tag_removed'
  | 'due_soon'
  | 'priority_changed';

export type AutomationActionType =
  | 'set_progress'
  | 'move_column'
  | 'set_priority'
  | 'add_tag';

export interface AutomationRule {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  triggerType: AutomationTriggerType;
  triggerValue: string;
  actionType: AutomationActionType;
  actionValue: string;
  executionCount: number;
}

export interface TaskUndoSnapshot {
  taskId: string;
  columnId: string;
  order: number;
  progress: number;
  progressManual?: boolean;
  priority: Priority;
  tagIds: string[];
}

export interface TransitionEvent {
  id: string;
  timestamp: number;
  taskId: string;
  taskTitle: string;
  fromColumnTitle?: string;
  toColumnTitle?: string;
  ruleId?: string;
  ruleName?: string;
  summary: string;
  automated: boolean;
  actorName: string;
  undoSnapshot?: TaskUndoSnapshot;
  undone?: boolean;
}

export interface BoardState {
  projectTitle: string;
  clientName: string;
  timelineLabel: string;
  columns: Column[];
  tasks: Task[];
  tags: Tag[];
  rules: AutomationRule[];
  transitionLog: TransitionEvent[];
  cardTemplates?: CardTemplate[];
}

export interface SavedView {
  id: string;
  name: string;
  view: 'today' | 'board' | 'list' | 'timeline' | 'roadmap' | 'week';
  searchQuery: string;
  activeTagFilter: string | null;
  todayOnly: boolean;
  priorityFilter: Priority | 'all';
}

export interface PresenceUser {
  clientId: string;
  name: string;
  color: string;
  activeTaskId?: string | null;
  connectedAt: number;
}

export type ClientWsMessage =
  | { type: 'presence:identify'; name: string; color: string }
  | { type: 'presence:focus'; activeTaskId: string | null }
  | { type: 'task:create'; task: Task; actorName: string }
  | { type: 'task:update'; taskId: string; patch: Partial<Task>; actorName: string }
  | {
      type: 'task:move';
      taskId: string;
      toColumnId: string;
      toOrder: number;
      actorName: string;
    }
  | { type: 'task:archive'; taskId: string; actorName: string }
  | { type: 'task:restore'; taskId: string; actorName: string }
  | { type: 'task:delete'; taskId: string; actorName: string }
  | {
      type: 'tasks:bulk_update';
      taskIds: string[];
      patch: Partial<Task>;
      addTagId?: string;
      actorName: string;
    }
  | { type: 'tag:create'; tag: Tag; actorName: string }
  | { type: 'tag:update'; tagId: string; patch: Partial<Tag>; actorName: string }
  | { type: 'tag:delete'; tagId: string; actorName: string }
  | { type: 'column:create'; column: Column; insertAt?: number; actorName: string }
  | { type: 'column:update'; columnId: string; patch: Partial<Column>; actorName: string }
  | { type: 'column:delete'; columnId: string; actorName: string }
  | { type: 'column:reorder'; columnIds: string[]; actorName: string }
  | { type: 'rule:create'; rule: AutomationRule; actorName: string }
  | { type: 'rule:toggle'; ruleId: string; enabled: boolean; actorName: string }
  | { type: 'rule:delete'; ruleId: string; actorName: string }
  | { type: 'event:undo'; eventId: string; actorName: string }
  | { type: 'board:evaluate_due'; actorName: string }
  | {
      type: 'board:update_config';
      cardTemplates?: CardTemplate[];
      columns?: Column[];
      actorName: string;
    }
  | { type: 'board:replace'; board: BoardState; actorName: string }
  | { type: 'board:reset'; actorName: string };

export type ServerWsMessage =
  | {
      type: 'board:init';
      board: BoardState;
      presence: PresenceUser[];
      clientId: string;
    }
  | {
      type: 'board:sync';
      board: BoardState;
      lastEvents?: TransitionEvent[];
    }
  | {
      type: 'presence:update';
      presence: PresenceUser[];
    }
  | {
      type: 'error';
      message: string;
    };
