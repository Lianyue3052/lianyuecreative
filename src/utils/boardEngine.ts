import { createInitialBoardState } from '../data/seedBoard.ts';
import type {
  AutomationRule,
  BoardState,
  ClientWsMessage,
  Priority,
  Task,
  TaskUndoSnapshot,
  TransitionEvent,
} from '../types/kanban.ts';
import {
  getDueStatus,
  getEffectiveProgress,
  isDoneColumn,
  isTaskArchived,
  migrateBoardState,
  normalizeTagName,
} from './taskHelpers.ts';

const recentRuleFirings = new Map<string, number>();
const RULE_COOLDOWN_MS = 5000;

function isRuleCoolingDown(ruleId: string, taskId: string, now: number): boolean {
  const key = `${ruleId}:${taskId}`;
  const lastFired = recentRuleFirings.get(key);
  if (lastFired !== undefined && now - lastFired < RULE_COOLDOWN_MS) {
    return true;
  }
  return false;
}

function markRuleFired(ruleId: string, taskId: string, now: number): void {
  const key = `${ruleId}:${taskId}`;
  recentRuleFirings.set(key, now);
  if (recentRuleFirings.size > 400) {
    for (const [k, ts] of recentRuleFirings.entries()) {
      if (now - ts >= RULE_COOLDOWN_MS * 4) {
        recentRuleFirings.delete(k);
      }
    }
  }
}

function captureSnapshot(task: Task): TaskUndoSnapshot {
  return {
    taskId: task.id,
    columnId: task.columnId,
    order: task.order,
    progress: task.progress,
    progressManual: task.progressManual,
    priority: task.priority,
    tagIds: [...task.tagIds],
  };
}

function reindexColumn(tasks: Task[], columnId: string): Task[] {
  const inCol = tasks
    .filter((t) => t.columnId === columnId)
    .sort((a, b) => a.order - b.order);
  const orderMap = new Map<string, number>();
  inCol.forEach((t, idx) => orderMap.set(t.id, idx));
  return tasks.map((t) =>
    t.columnId === columnId ? { ...t, order: orderMap.get(t.id) ?? t.order } : t
  );
}

function getColumnTitle(board: BoardState, columnId: string): string {
  return board.columns.find((c) => c.id === columnId)?.title ?? columnId;
}

function appendEvents(
  board: BoardState,
  events: TransitionEvent[]
): TransitionEvent[] {
  if (events.length === 0) return board.transitionLog;
  return [...events, ...board.transitionLog]
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 100);
}

function matchesTagTrigger(
  board: BoardState,
  tagId: string,
  triggerValue: string
): boolean {
  if (tagId === triggerValue) return true;
  const tagObj = board.tags.find((t) => t.id === tagId);
  const targetTagObj = board.tags.find((t) => t.id === triggerValue);
  const tagNorm = normalizeTagName(tagObj?.name ?? tagId);
  const targetNorm = normalizeTagName(targetTagObj?.name ?? triggerValue);
  return Boolean(tagNorm && targetNorm && tagNorm === targetNorm);
}

function applyRuleAction(
  board: BoardState,
  task: Task,
  rule: AutomationRule,
  actorName: string,
  events: TransitionEvent[],
  visitedRules: Set<string>
): { board: BoardState; task: Task } {
  const now = Date.now();
  if (
    !rule.enabled ||
    visitedRules.has(rule.id) ||
    isRuleCoolingDown(rule.id, task.id, now)
  ) {
    return { board, task };
  }
  visitedRules.add(rule.id);

  let nextBoard = board;
  const snapshot = captureSnapshot(task);
  let nextTask: Task = { ...task, updatedAt: now };
  let didMutate = false;

  if (rule.actionType === 'set_progress') {
    const targetProgress = Math.max(0, Math.min(100, Number(rule.actionValue) || 0));
    const currentEffective = getEffectiveProgress(nextTask);
    const hasSubtasks = nextTask.subtasks.length > 0;
    const isCompleteRule =
      targetProgress === 100 &&
      (rule.id === 'rule-progress-done' ||
        isDoneColumn(nextBoard.columns.find((c) => c.id === nextTask.columnId)));

    if (isCompleteRule) {
      const hadUnchecked = hasSubtasks && nextTask.subtasks.some((s) => !s.completed);
      if (hadUnchecked) {
        nextTask.subtasks = nextTask.subtasks.map((s) => ({ ...s, completed: true }));
        nextTask.progress = 100;
        nextTask.progressManual = false;
        didMutate = true;
      } else if (nextTask.progress !== 100) {
        nextTask.progress = 100;
        if (hasSubtasks) nextTask.progressManual = false;
        didMutate = true;
      }
      if (didMutate) {
        events.push({
          id: `evt-${now}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: now,
          taskId: nextTask.id,
          taskTitle: nextTask.title,
          toColumnTitle: getColumnTitle(nextBoard, nextTask.columnId),
          ruleId: rule.id,
          ruleName: rule.name,
          summary: hadUnchecked
            ? 'Marked remaining steps done (100%)'
            : 'Completed at 100%',
          automated: true,
          actorName,
          undoSnapshot: snapshot,
        });
      }
    } else if (!hasSubtasks && nextTask.progressManual) {
      const computed =
        rule.id === 'rule-progress-start'
          ? Math.max(currentEffective, targetProgress)
          : targetProgress;

      if (computed !== nextTask.progress) {
        nextTask.progress = computed;
        didMutate = true;
        events.push({
          id: `evt-${now}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: now,
          taskId: nextTask.id,
          taskTitle: nextTask.title,
          toColumnTitle: getColumnTitle(nextBoard, nextTask.columnId),
          ruleId: rule.id,
          ruleName: rule.name,
          summary: `Set progress to ${computed}%`,
          automated: true,
          actorName,
          undoSnapshot: snapshot,
        });
      }
    }
  } else if (rule.actionType === 'move_column') {
    const targetColId = rule.actionValue;
    const colExists = nextBoard.columns.some((c) => c.id === targetColId);
    if (colExists && nextTask.columnId !== targetColId) {
      const prevColId = nextTask.columnId;
      const targetColCount = nextBoard.tasks.filter(
        (t) => t.columnId === targetColId && t.id !== nextTask.id
      ).length;

      nextTask.columnId = targetColId;
      nextTask.order = targetColCount;
      didMutate = true;

      events.push({
        id: `evt-${now}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
        taskId: nextTask.id,
        taskTitle: nextTask.title,
        fromColumnTitle: getColumnTitle(nextBoard, prevColId),
        toColumnTitle: getColumnTitle(nextBoard, targetColId),
        ruleId: rule.id,
        ruleName: rule.name,
        summary: `Moved to ${getColumnTitle(nextBoard, targetColId)}`,
        automated: true,
        actorName,
        undoSnapshot: snapshot,
      });

      markRuleFired(rule.id, nextTask.id, now);

      const enterRules = nextBoard.rules.filter(
        (r) => r.enabled && r.triggerType === 'column_enter' && r.triggerValue === targetColId
      );
      for (const cascadeRule of enterRules) {
        const res = applyRuleAction(
          nextBoard,
          nextTask,
          cascadeRule,
          actorName,
          events,
          visitedRules
        );
        nextBoard = res.board;
        nextTask = res.task;
      }
    }
  } else if (rule.actionType === 'set_priority') {
    const targetPriority = rule.actionValue as Priority;
    if (
      (targetPriority === 'low' ||
        targetPriority === 'medium' ||
        targetPriority === 'high') &&
      nextTask.priority !== targetPriority
    ) {
      nextTask.priority = targetPriority;
      didMutate = true;
      events.push({
        id: `evt-${now}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
        taskId: nextTask.id,
        taskTitle: nextTask.title,
        ruleId: rule.id,
        ruleName: rule.name,
        summary: `Set priority to ${targetPriority}`,
        automated: true,
        actorName,
        undoSnapshot: snapshot,
      });
    }
  } else if (rule.actionType === 'add_tag') {
    const tag = nextBoard.tags.find(
      (t) =>
        t.id === rule.actionValue ||
        normalizeTagName(t.name) === normalizeTagName(rule.actionValue)
    );
    if (tag && !nextTask.tagIds.includes(tag.id) && nextTask.tagIds.length < 8) {
      nextTask.tagIds = [...nextTask.tagIds, tag.id];
      didMutate = true;
      events.push({
        id: `evt-${now}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
        taskId: nextTask.id,
        taskTitle: nextTask.title,
        ruleId: rule.id,
        ruleName: rule.name,
        summary: `Added tag "${tag.name}"`,
        automated: true,
        actorName,
        undoSnapshot: snapshot,
      });
    }
  }

  if (didMutate) {
    markRuleFired(rule.id, nextTask.id, now);
    nextBoard = {
      ...nextBoard,
      rules: nextBoard.rules.map((r) =>
        r.id === rule.id ? { ...r, executionCount: r.executionCount + 1 } : r
      ),
    };
  }

  return { board: nextBoard, task: nextTask };
}

function evaluateDueRulesForTask(
  board: BoardState,
  task: Task,
  actorName: string,
  events: TransitionEvent[],
  visited: Set<string>
): { board: BoardState; task: Task } {
  const doneCol = board.columns.find((c) => isDoneColumn(c));
  const status = getDueStatus(task.dueDate, task.columnId === doneCol?.id);
  if (status !== 'overdue' && status !== 'today' && status !== 'soon') {
    return { board, task };
  }
  let nextBoard = board;
  let nextTask = task;
  const dueRules = nextBoard.rules.filter(
    (r) => r.enabled && r.triggerType === 'due_soon'
  );
  for (const rule of dueRules) {
    const alreadyLoggedRecently = nextBoard.transitionLog.some(
      (evt) =>
        evt.ruleId === rule.id &&
        evt.taskId === nextTask.id &&
        !evt.undone &&
        Date.now() - evt.timestamp < 86_400_000
    );
    if (alreadyLoggedRecently) continue;
    const res = applyRuleAction(nextBoard, nextTask, rule, actorName, events, visited);
    nextBoard = res.board;
    nextTask = res.task;
  }
  return { board: nextBoard, task: nextTask };
}

export function applyBoardMessage(
  currentBoard: BoardState,
  msg: ClientWsMessage
): { board: BoardState; events: TransitionEvent[] } {
  let board = currentBoard;
  const events: TransitionEvent[] = [];

  switch (msg.type) {
    case 'task:create': {
      if (board.tasks.some((t) => t.id === msg.task.id)) {
        return { board, events };
      }
      const colTasks = board.tasks.filter(
        (t) => t.columnId === msg.task.columnId && !isTaskArchived(t)
      );
      const now = Date.now();
      let newTask: Task = {
        ...msg.task,
        tagIds: Array.from(new Set(msg.task.tagIds ?? [])).slice(0, 8),
        links: Array.from(new Set(msg.task.links ?? [])),
        createdAt: msg.task.createdAt ?? now,
        archivedAt: msg.task.archivedAt ?? null,
        order: colTasks.length,
        updatedAt: now,
      };

      events.push({
        id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        taskId: newTask.id,
        taskTitle: newTask.title,
        toColumnTitle: getColumnTitle(board, newTask.columnId),
        summary: `Created in ${getColumnTitle(board, newTask.columnId)}`,
        automated: false,
        actorName: msg.actorName,
      });

      const visited = new Set<string>();
      const enterRules = board.rules.filter(
        (r) =>
          r.enabled &&
          r.triggerType === 'column_enter' &&
          r.triggerValue === newTask.columnId
      );
      for (const rule of enterRules) {
        const res = applyRuleAction(board, newTask, rule, msg.actorName, events, visited);
        board = res.board;
        newTask = res.task;
      }

      for (const tagId of newTask.tagIds) {
        const tagRules = board.rules.filter(
          (r) =>
            r.enabled &&
            r.triggerType === 'tag_added' &&
            matchesTagTrigger(board, tagId, r.triggerValue)
        );
        for (const rule of tagRules) {
          const res = applyRuleAction(board, newTask, rule, msg.actorName, events, visited);
          board = res.board;
          newTask = res.task;
        }
      }

      const dueRes = evaluateDueRulesForTask(board, newTask, msg.actorName, events, visited);
      board = dueRes.board;
      newTask = dueRes.task;

      const nextTasks = reindexColumn([...board.tasks, newTask], newTask.columnId);
      return {
        board: {
          ...board,
          tasks: nextTasks,
          transitionLog: appendEvents(board, events),
        },
        events,
      };
    }

    case 'task:move': {
      const existing = board.tasks.find((t) => t.id === msg.taskId);
      if (!existing) return { board, events };
      const colExists = board.columns.some((c) => c.id === msg.toColumnId);
      if (!colExists) return { board, events };

      const fromColId = existing.columnId;
      const toColId = msg.toColumnId;
      const columnChanged = fromColId !== toColId;
      const snapshot = captureSnapshot(existing);

      const withoutTask = board.tasks.filter((t) => t.id !== existing.id);
      const targetColTasks = withoutTask
        .filter((t) => t.columnId === toColId)
        .sort((a, b) => a.order - b.order);

      const clampedOrder = Math.max(0, Math.min(msg.toOrder, targetColTasks.length));
      let movedTask: Task = {
        ...existing,
        columnId: toColId,
        order: clampedOrder,
        updatedAt: Date.now(),
      };

      targetColTasks.splice(clampedOrder, 0, movedTask);
      const reorderedTarget = targetColTasks.map((t, idx) => ({ ...t, order: idx }));

      let nextTasks = [
        ...withoutTask.filter((t) => t.columnId !== toColId),
        ...reorderedTarget,
      ];
      if (columnChanged) {
        nextTasks = reindexColumn(nextTasks, fromColId);
        events.push({
          id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: Date.now(),
          taskId: movedTask.id,
          taskTitle: movedTask.title,
          fromColumnTitle: getColumnTitle(board, fromColId),
          toColumnTitle: getColumnTitle(board, toColId),
          summary: `Moved from ${getColumnTitle(board, fromColId)} to ${getColumnTitle(
            board,
            toColId
          )}`,
          automated: false,
          actorName: msg.actorName,
          undoSnapshot: snapshot,
        });

        const visited = new Set<string>();
        const enterRules = board.rules.filter(
          (r) => r.enabled && r.triggerType === 'column_enter' && r.triggerValue === toColId
        );
        for (const rule of enterRules) {
          const res = applyRuleAction(
            board,
            movedTask,
            rule,
            msg.actorName,
            events,
            visited
          );
          board = res.board;
          movedTask = res.task;
        }

        nextTasks = nextTasks.map((t) => (t.id === movedTask.id ? movedTask : t));
        nextTasks = reindexColumn(nextTasks, movedTask.columnId);
      }

      return {
        board: {
          ...board,
          tasks: nextTasks,
          transitionLog: appendEvents(board, events),
        },
        events,
      };
    }

    case 'task:update': {
      const existing = board.tasks.find((t) => t.id === msg.taskId);
      if (!existing) return { board, events };

      const prevTags = existing.tagIds;
      const prevSubtasksComplete =
        existing.subtasks.length > 0 && existing.subtasks.every((s) => s.completed);
      const prevSubtasksHalf =
        existing.subtasks.length > 0 &&
        existing.subtasks.filter((s) => s.completed).length / existing.subtasks.length >= 0.5;
      const prevColumnId = existing.columnId;
      const prevPriority = existing.priority;
      const prevDueDate = existing.dueDate;
      const snapshot = captureSnapshot(existing);

      let updated: Task = {
        ...existing,
        ...msg.patch,
        id: existing.id,
        tagIds: Array.from(new Set(msg.patch.tagIds ?? existing.tagIds)).slice(0, 8),
        updatedAt: Date.now(),
      };

      if (updated.subtasks.length > 0) {
        const done = updated.subtasks.filter((s) => s.completed).length;
        updated.progress = Math.round((done / updated.subtasks.length) * 100);
        updated.progressManual = false;
      } else if (msg.patch.progressManual === false) {
        updated.progress = 0;
      }

      const visited = new Set<string>();

      if (updated.columnId !== prevColumnId) {
        events.push({
          id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: Date.now(),
          taskId: updated.id,
          taskTitle: updated.title,
          fromColumnTitle: getColumnTitle(board, prevColumnId),
          toColumnTitle: getColumnTitle(board, updated.columnId),
          summary: `Moved to ${getColumnTitle(board, updated.columnId)}`,
          automated: false,
          actorName: msg.actorName,
          undoSnapshot: snapshot,
        });

        const enterRules = board.rules.filter(
          (r) =>
            r.enabled &&
            r.triggerType === 'column_enter' &&
            r.triggerValue === updated.columnId
        );
        for (const rule of enterRules) {
          const res = applyRuleAction(board, updated, rule, msg.actorName, events, visited);
          board = res.board;
          updated = res.task;
        }
      }

      const addedTags = updated.tagIds.filter((id) => !prevTags.includes(id));
      for (const tagId of addedTags) {
        const tagRules = board.rules.filter(
          (r) =>
            r.enabled &&
            r.triggerType === 'tag_added' &&
            matchesTagTrigger(board, tagId, r.triggerValue)
        );
        for (const rule of tagRules) {
          const res = applyRuleAction(board, updated, rule, msg.actorName, events, visited);
          board = res.board;
          updated = res.task;
        }
      }

      const removedTags = prevTags.filter((id) => !updated.tagIds.includes(id));
      for (const tagId of removedTags) {
        const tagRules = board.rules.filter(
          (r) =>
            r.enabled &&
            r.triggerType === 'tag_removed' &&
            matchesTagTrigger(board, tagId, r.triggerValue)
        );
        for (const rule of tagRules) {
          const res = applyRuleAction(board, updated, rule, msg.actorName, events, visited);
          board = res.board;
          updated = res.task;
        }
      }

      const nowSubtasksHalf =
        updated.subtasks.length > 0 &&
        updated.subtasks.filter((s) => s.completed).length / updated.subtasks.length >= 0.5;
      if (nowSubtasksHalf && !prevSubtasksHalf) {
        const halfRules = board.rules.filter(
          (r) => r.enabled && r.triggerType === 'subtasks_half'
        );
        for (const rule of halfRules) {
          const res = applyRuleAction(board, updated, rule, msg.actorName, events, visited);
          board = res.board;
          updated = res.task;
        }
      }

      const nowSubtasksComplete =
        updated.subtasks.length > 0 && updated.subtasks.every((s) => s.completed);
      if (nowSubtasksComplete && !prevSubtasksComplete) {
        const subRules = board.rules.filter(
          (r) => r.enabled && r.triggerType === 'subtasks_complete'
        );
        for (const rule of subRules) {
          const res = applyRuleAction(board, updated, rule, msg.actorName, events, visited);
          board = res.board;
          updated = res.task;
        }
      }

      if (updated.priority !== prevPriority) {
        const prioRules = board.rules.filter(
          (r) =>
            r.enabled &&
            r.triggerType === 'priority_changed' &&
            r.triggerValue === updated.priority
        );
        for (const rule of prioRules) {
          const res = applyRuleAction(board, updated, rule, msg.actorName, events, visited);
          board = res.board;
          updated = res.task;
        }
      }

      if (updated.dueDate !== prevDueDate) {
        const dueRes = evaluateDueRulesForTask(board, updated, msg.actorName, events, visited);
        board = dueRes.board;
        updated = dueRes.task;
      }

      let nextTasks = board.tasks.map((t) => (t.id === updated.id ? updated : t));
      if (updated.columnId !== prevColumnId) {
        nextTasks = reindexColumn(nextTasks, prevColumnId);
        nextTasks = reindexColumn(nextTasks, updated.columnId);
      }

      return {
        board: {
          ...board,
          tasks: nextTasks,
          transitionLog: appendEvents(board, events),
        },
        events,
      };
    }

    case 'tasks:bulk_update': {
      const targetSet = new Set(msg.taskIds);
      if (targetSet.size === 0) return { board, events };

      const touchedCols = new Set<string>();
      const nextTasks = board.tasks.map((task) => {
        if (!targetSet.has(task.id)) return task;
        touchedCols.add(task.columnId);
        if (msg.patch.columnId) touchedCols.add(msg.patch.columnId);

        let nextTagIds = task.tagIds;
        if (
          msg.addTagId &&
          !nextTagIds.includes(msg.addTagId) &&
          nextTagIds.length < 8
        ) {
          nextTagIds = [...nextTagIds, msg.addTagId];
        }

        return {
          ...task,
          ...msg.patch,
          id: task.id,
          tagIds: (msg.patch.tagIds ?? nextTagIds).slice(0, 8),
          updatedAt: Date.now(),
        };
      });

      let reindexed = nextTasks;
      for (const colId of touchedCols) {
        reindexed = reindexColumn(reindexed, colId);
      }

      events.push({
        id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        taskId: msg.taskIds[0],
        taskTitle: `${targetSet.size} ${targetSet.size === 1 ? 'task' : 'tasks'}`,
        summary: `Bulk updated ${targetSet.size} ${targetSet.size === 1 ? 'task' : 'tasks'}`,
        automated: false,
        actorName: msg.actorName,
      });

      return {
        board: {
          ...board,
          tasks: reindexed,
          transitionLog: appendEvents(board, events),
        },
        events,
      };
    }

    case 'task:archive': {
      const existing = board.tasks.find((t) => t.id === msg.taskId);
      if (!existing || isTaskArchived(existing)) return { board, events };
      const now = Date.now();
      events.push({
        id: `evt-${now}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
        taskId: existing.id,
        taskTitle: existing.title,
        summary: `Archived "${existing.title}"`,
        automated: false,
        actorName: msg.actorName,
      });
      const nextTasks = board.tasks.map((t) =>
        t.id === msg.taskId ? { ...t, archivedAt: now, updatedAt: now } : t
      );
      return {
        board: {
          ...board,
          tasks: nextTasks,
          transitionLog: appendEvents(board, events),
        },
        events,
      };
    }

    case 'task:restore': {
      const existing = board.tasks.find((t) => t.id === msg.taskId);
      if (!existing || !isTaskArchived(existing)) return { board, events };
      const now = Date.now();
      events.push({
        id: `evt-${now}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
        taskId: existing.id,
        taskTitle: existing.title,
        summary: `Restored "${existing.title}"`,
        automated: false,
        actorName: msg.actorName,
      });
      const nextTasks = reindexColumn(
        board.tasks.map((t) =>
          t.id === msg.taskId ? { ...t, archivedAt: null, updatedAt: now } : t
        ),
        existing.columnId
      );
      return {
        board: {
          ...board,
          tasks: nextTasks,
          transitionLog: appendEvents(board, events),
        },
        events,
      };
    }

    case 'task:delete': {
      const existing = board.tasks.find((t) => t.id === msg.taskId);
      if (!existing) return { board, events };
      events.push({
        id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        taskId: existing.id,
        taskTitle: existing.title,
        summary: `Deleted task "${existing.title}"`,
        automated: false,
        actorName: msg.actorName,
      });
      const cleaned = board.tasks
        .filter((t) => t.id !== msg.taskId)
        .map((t) =>
          Array.isArray(t.links) && t.links.includes(msg.taskId)
            ? { ...t, links: t.links.filter((id) => id !== msg.taskId) }
            : t
        );
      const nextTasks = reindexColumn(cleaned, existing.columnId);
      return {
        board: {
          ...board,
          tasks: nextTasks,
          transitionLog: appendEvents(board, events),
        },
        events,
      };
    }

    case 'event:undo': {
      const targetEvt = board.transitionLog.find((e) => e.id === msg.eventId);
      if (!targetEvt || targetEvt.undone || !targetEvt.undoSnapshot) {
        return { board, events };
      }
      const snap = targetEvt.undoSnapshot;
      const existing = board.tasks.find((t) => t.id === snap.taskId);
      if (!existing) return { board, events };

      const colExists = board.columns.some((c) => c.id === snap.columnId);
      const restoredColId = colExists ? snap.columnId : existing.columnId;
      const prevColId = existing.columnId;

      const restoredTask: Task = {
        ...existing,
        columnId: restoredColId,
        order: snap.order,
        progress: snap.progress,
        progressManual: snap.progressManual,
        priority: snap.priority,
        tagIds: [...snap.tagIds],
        updatedAt: Date.now(),
      };

      let nextTasks = board.tasks.map((t) =>
        t.id === restoredTask.id ? restoredTask : t
      );
      nextTasks = reindexColumn(nextTasks, prevColId);
      if (restoredColId !== prevColId) {
        nextTasks = reindexColumn(nextTasks, restoredColId);
      }

      const markedLog = board.transitionLog.map((e) =>
        e.id === targetEvt.id ? { ...e, undone: true } : e
      );

      events.push({
        id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        taskId: restoredTask.id,
        taskTitle: restoredTask.title,
        summary: targetEvt.ruleName
          ? `Reverted "${targetEvt.ruleName}"`
          : `Reverted: ${targetEvt.summary}`,
        automated: false,
        actorName: msg.actorName,
      });

      return {
        board: {
          ...board,
          tasks: nextTasks,
          transitionLog: appendEvents(
            { ...board, transitionLog: markedLog },
            events
          ),
        },
        events,
      };
    }

    case 'board:evaluate_due': {
      const dueRulesExist = board.rules.some(
        (r) => r.enabled && r.triggerType === 'due_soon'
      );
      if (!dueRulesExist) return { board, events };

      let nextBoard = board;
      const nextTasks: Task[] = [];
      for (const task of board.tasks) {
        if (isTaskArchived(task)) {
          nextTasks.push(task);
          continue;
        }
        const visited = new Set<string>();
        const res = evaluateDueRulesForTask(
          nextBoard,
          task,
          msg.actorName,
          events,
          visited
        );
        nextBoard = res.board;
        nextTasks.push(res.task);
      }

      if (events.length === 0) return { board, events };

      return {
        board: {
          ...nextBoard,
          tasks: nextTasks,
          transitionLog: appendEvents(nextBoard, events),
        },
        events,
      };
    }

    case 'tag:create': {
      const normalized = normalizeTagName(msg.tag.name);
      if (!normalized) return { board, events };
      if (
        board.tags.some(
          (t) =>
            t.id === msg.tag.id || normalizeTagName(t.name) === normalized
        )
      ) {
        return { board, events };
      }
      return {
        board: {
          ...board,
          tags: [...board.tags, { id: msg.tag.id, name: normalized }],
        },
        events,
      };
    }

    case 'tag:update': {
      return {
        board: {
          ...board,
          tags: board.tags.map((t) =>
            t.id === msg.tagId
              ? {
                  ...t,
                  name: msg.patch.name
                    ? normalizeTagName(msg.patch.name) || t.name
                    : t.name,
                }
              : t
          ),
        },
        events,
      };
    }

    case 'tag:delete': {
      return {
        board: {
          ...board,
          tags: board.tags.filter((t) => t.id !== msg.tagId),
          tasks: board.tasks.map((task) => ({
            ...task,
            tagIds: task.tagIds.filter((id) => id !== msg.tagId),
          })),
        },
        events,
      };
    }

    case 'column:create': {
      if (board.columns.some((c) => c.id === msg.column.id)) return { board, events };
      const nextCols = [...board.columns];
      const idx =
        msg.insertAt !== undefined
          ? Math.max(0, Math.min(msg.insertAt, nextCols.length))
          : nextCols.length;
      nextCols.splice(idx, 0, msg.column);
      return {
        board: {
          ...board,
          columns: nextCols,
        },
        events,
      };
    }

    case 'column:update': {
      return {
        board: {
          ...board,
          columns: board.columns.map((c) =>
            c.id === msg.columnId ? { ...c, ...msg.patch } : c
          ),
        },
        events,
      };
    }

    case 'column:delete': {
      if (board.columns.length <= 1) return { board, events };
      const targetCol = board.columns.find((c) => c.id === msg.columnId);
      if (!targetCol) return { board, events };

      const remainingCols = board.columns.filter((c) => c.id !== msg.columnId);
      const fallbackColId = remainingCols[0].id;

      let nextTasks = board.tasks.map((t) =>
        t.columnId === msg.columnId
          ? { ...t, columnId: fallbackColId, updatedAt: Date.now() }
          : t
      );
      nextTasks = reindexColumn(nextTasks, fallbackColId);

      events.push({
        id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        taskId: targetCol.id,
        taskTitle: targetCol.title,
        summary: `Removed stage "${targetCol.title}" (moved cards to ${remainingCols[0].title})`,
        automated: false,
        actorName: msg.actorName,
      });

      return {
        board: {
          ...board,
          columns: remainingCols,
          tasks: nextTasks,
          transitionLog: appendEvents(board, events),
        },
        events,
      };
    }

    case 'column:reorder': {
      const colMap = new Map(board.columns.map((c) => [c.id, c]));
      const reordered = msg.columnIds
        .map((id) => colMap.get(id))
        .filter((c): c is NonNullable<typeof c> => Boolean(c));
      const missing = board.columns.filter((c) => !msg.columnIds.includes(c.id));
      return {
        board: {
          ...board,
          columns: [...reordered, ...missing],
        },
        events,
      };
    }

    case 'rule:create': {
      if (board.rules.some((r) => r.id === msg.rule.id)) return { board, events };
      return {
        board: {
          ...board,
          rules: [msg.rule, ...board.rules],
        },
        events,
      };
    }

    case 'rule:toggle': {
      return {
        board: {
          ...board,
          rules: board.rules.map((r) =>
            r.id === msg.ruleId ? { ...r, enabled: msg.enabled } : r
          ),
        },
        events,
      };
    }

    case 'rule:delete': {
      return {
        board: {
          ...board,
          rules: board.rules.filter((r) => r.id !== msg.ruleId),
        },
        events,
      };
    }

    case 'board:update_config': {
      let nextBoard: BoardState = { ...board };
      if (msg.cardTemplates !== undefined) {
        nextBoard.cardTemplates = msg.cardTemplates;
      }
      if (msg.columns && msg.columns.length > 0) {
        const nextCols = msg.columns;
        const validIds = new Set(nextCols.map((c) => c.id));
        const fallbackColId = nextCols[0].id;
        const oldColIds = board.columns.map((c) => c.id);
        let nextTasks = board.tasks.map((t) => {
          if (validIds.has(t.columnId)) return t;
          const oldIdx = oldColIds.indexOf(t.columnId);
          const mappedCol =
            oldIdx >= 0 && nextCols[Math.min(oldIdx, nextCols.length - 1)]
              ? nextCols[Math.min(oldIdx, nextCols.length - 1)].id
              : fallbackColId;
          return { ...t, columnId: mappedCol, updatedAt: Date.now() };
        });
        for (const col of nextCols) {
          nextTasks = reindexColumn(nextTasks, col.id);
        }
        nextBoard.columns = nextCols;
        nextBoard.tasks = nextTasks;

        events.push({
          id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: Date.now(),
          taskId: 'board',
          taskTitle: nextBoard.projectTitle,
          summary: `Swapped column preset (${nextCols.map((c) => c.title).join(' · ')})`,
          automated: false,
          actorName: msg.actorName,
        });
      }
      return {
        board: {
          ...nextBoard,
          transitionLog: appendEvents(nextBoard, events),
        },
        events,
      };
    }

    case 'board:replace': {
      if (
        !msg.board ||
        !Array.isArray(msg.board.columns) ||
        msg.board.columns.length === 0 ||
        !Array.isArray(msg.board.tasks)
      ) {
        return { board, events };
      }
      const nextBoard = migrateBoardState({
        ...createInitialBoardState(),
        ...msg.board,
      });
      events.push({
        id: `evt-${Date.now()}`,
        timestamp: Date.now(),
        taskId: 'board',
        taskTitle: nextBoard.projectTitle,
        summary: 'Restored workspace from JSON backup',
        automated: false,
        actorName: msg.actorName,
      });
      return {
        board: {
          ...nextBoard,
          transitionLog: appendEvents(nextBoard, events),
        },
        events,
      };
    }

    case 'board:reset': {
      const fresh = createInitialBoardState();
      events.push({
        id: `evt-${Date.now()}`,
        timestamp: Date.now(),
        taskId: 'board',
        taskTitle: fresh.projectTitle,
        summary: 'Workspace reset to initial template',
        automated: false,
        actorName: msg.actorName,
      });
      return {
        board: {
          ...fresh,
          transitionLog: appendEvents(fresh, events),
        },
        events,
      };
    }

    default:
      return { board, events };
  }
}
