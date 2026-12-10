import { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type {
  AutomationActionType,
  AutomationRule,
  AutomationTriggerType,
  BoardState,
  Column,
  Tag,
  TransitionEvent,
} from '../types/kanban.ts';
import {
  detectRuleConflicts,
  formatRelativeTime,
  normalizeTagName,
  previewRuleDryRun,
} from '../utils/taskHelpers.ts';

interface AutomationsViewProps {
  board: BoardState;
  columns: Column[];
  tags: Tag[];
  rules: AutomationRule[];
  transitionLog: TransitionEvent[];
  onToggleRule: (ruleId: string, enabled: boolean) => void;
  onCreateRule: (rule: AutomationRule) => void;
  onDeleteRule: (ruleId: string) => void;
  onUndoEvent: (eventId: string) => void;
}

function getDayGroupLabel(timestamp: number): string {
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const startOfYesterday = startOfToday - 86_400_000;

  if (timestamp >= startOfToday) return 'Today';
  if (timestamp >= startOfYesterday) return 'Yesterday';
  return new Date(timestamp).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export function AutomationsView({
  board,
  columns,
  tags,
  rules,
  transitionLog,
  onToggleRule,
  onCreateRule,
  onDeleteRule,
  onUndoEvent,
}: AutomationsViewProps) {
  const [name, setName] = useState('');
  const [triggerType, setTriggerType] =
    useState<AutomationTriggerType>('tag_added');
  const [triggerValue, setTriggerValue] = useState(tags[0]?.id ?? 'all');
  const [actionType, setActionType] =
    useState<AutomationActionType>('move_column');
  const [actionValue, setActionValue] = useState(columns[0]?.id ?? '100');

  const sortedFeed = useMemo(
    () => [...transitionLog].sort((a, b) => b.timestamp - a.timestamp),
    [transitionLog]
  );

  const groupedFeed = useMemo(() => {
    const groups: { label: string; events: TransitionEvent[] }[] = [];
    for (const evt of sortedFeed) {
      const label = getDayGroupLabel(evt.timestamp);
      const last = groups[groups.length - 1];
      if (!last || last.label !== label) {
        groups.push({ label, events: [evt] });
      } else {
        last.events.push(evt);
      }
    }
    return groups;
  }, [sortedFeed]);

  const conflictWarnings = useMemo(
    () =>
      detectRuleConflicts(
        rules,
        triggerType,
        triggerValue,
        actionType,
        actionValue
      ),
    [rules, triggerType, triggerValue, actionType, actionValue]
  );

  const dryRunMatches = useMemo(
    () =>
      previewRuleDryRun(
        board,
        triggerType,
        triggerValue,
        actionType,
        actionValue
      ),
    [board, triggerType, triggerValue, actionType, actionValue]
  );

  const handleTriggerTypeChange = (next: AutomationTriggerType) => {
    setTriggerType(next);
    if (next === 'column_enter') {
      setTriggerValue(columns[0]?.id ?? '');
    } else if (next === 'tag_added' || next === 'tag_removed') {
      setTriggerValue(tags[0]?.id ?? '');
    } else if (next === 'priority_changed') {
      setTriggerValue('high');
    } else {
      setTriggerValue('all');
    }
  };

  const handleActionTypeChange = (next: AutomationActionType) => {
    setActionType(next);
    if (next === 'move_column') {
      setActionValue(columns[0]?.id ?? '');
    } else if (next === 'set_progress') {
      setActionValue('100');
    } else if (next === 'add_tag') {
      setActionValue(tags[0]?.id ?? '');
    } else {
      setActionValue('high');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;

    const triggerTagName = normalizeTagName(
      tags.find((t) => t.id === triggerValue)?.name ?? 'tag'
    );
    const actionTagName = normalizeTagName(
      tags.find((t) => t.id === actionValue)?.name ?? 'tag'
    );

    const triggerSummary =
      triggerType === 'column_enter'
        ? `When a card enters ${
            columns.find((c) => c.id === triggerValue)?.title ?? 'column'
          }`
        : triggerType === 'subtasks_complete'
        ? 'When all checklist steps are done'
        : triggerType === 'subtasks_half'
        ? 'When half the checklist is done'
        : triggerType === 'due_soon'
        ? 'When a card is due within two days or overdue'
        : triggerType === 'priority_changed'
        ? `When priority becomes ${triggerValue}`
        : triggerType === 'tag_added'
        ? `When #${triggerTagName} is added`
        : `When #${triggerTagName} is removed`;

    const actionSummary =
      actionType === 'move_column'
        ? `move it to ${
            columns.find((c) => c.id === actionValue)?.title ?? 'column'
          }`
        : actionType === 'set_progress'
        ? `set progress to ${actionValue}%`
        : actionType === 'add_tag'
        ? `add #${actionTagName}`
        : `set priority to ${actionValue}`;

    onCreateRule({
      id: `rule-${Date.now().toString(36)}`,
      name: trimmed,
      description: `${triggerSummary}, ${actionSummary}.`,
      enabled: true,
      triggerType,
      triggerValue,
      actionType,
      actionValue,
      executionCount: 0,
    });
    setName('');
  };

  const formatRuleSentence = (rule: AutomationRule): string => {
    if (rule.description) return rule.description;
    return `${rule.triggerType} -> ${rule.actionType}`;
  };

  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      {/* Left: Rules & New Rule Form */}
      <div className="lg:col-span-7 min-w-0 space-y-8">
        <section>
          <div className="flex items-baseline justify-between gap-4 pb-3 border-b border-[var(--border-hairline)]">
            <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
              Rules
            </h2>
            <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
              {rules.filter((r) => r.enabled).length} of {rules.length} active
            </span>
          </div>

          <div className="divide-y divide-[var(--border-hairline)]">
            {rules.map((rule) => (
              <div
                key={rule.id}
                className="group py-4 flex items-start justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-[14px] font-medium text-[var(--text-primary)] wrap-anywhere">
                      {rule.name}
                    </span>
                    <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
                      {rule.executionCount}{' '}
                      {rule.executionCount === 1 ? 'run' : 'runs'}
                    </span>
                  </div>
                  <p className="text-[13px] text-[var(--text-secondary)] leading-[1.5] wrap-anywhere">
                    {formatRuleSentence(rule)}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0 pt-0.5">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={rule.enabled}
                    aria-label={`Toggle ${rule.name}`}
                    onClick={() => onToggleRule(rule.id, !rule.enabled)}
                    className={`w-9 h-5 rounded-full p-0.5 transition-colors cursor-pointer flex items-center ${
                      rule.enabled
                        ? 'bg-[var(--text-primary)] justify-end'
                        : 'bg-[var(--border-strong)] justify-start'
                    }`}
                  >
                    <span className="block w-4 h-4 rounded-full bg-[var(--bg-card)]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteRule(rule.id)}
                    aria-label={`Delete rule ${rule.name}`}
                    className="p-1.5 rounded-[6px] text-[var(--text-secondary)] opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 hover:text-[var(--text-primary)] transition-opacity cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* New rule form */}
        <form
          onSubmit={handleSubmit}
          className="pt-6 border-t border-[var(--border-hairline)] space-y-4"
        >
          <h3 className="text-[16px] font-medium text-[var(--text-primary)]">
            New rule
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                Rule name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Name this rule"
                className="w-full rounded-[6px] px-3 py-2 text-[14px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                When
              </label>
              <select
                value={triggerType}
                onChange={(e) =>
                  handleTriggerTypeChange(e.target.value as AutomationTriggerType)
                }
                className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              >
                <option value="tag_added">Tag added to card</option>
                <option value="tag_removed">Tag removed from card</option>
                <option value="column_enter">Card enters column</option>
                <option value="subtasks_complete">All checklist steps done</option>
                <option value="subtasks_half">Half of checklist done</option>
                <option value="due_soon">Due soon or overdue</option>
                <option value="priority_changed">Priority changed</option>
              </select>
            </div>

            <div>
              <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                Condition
              </label>
              {triggerType === 'subtasks_complete' ? (
                <input
                  type="text"
                  disabled
                  value="All steps checked"
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[var(--text-secondary)]"
                />
              ) : triggerType === 'subtasks_half' ? (
                <input
                  type="text"
                  disabled
                  value="50% or more checked"
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[var(--text-secondary)]"
                />
              ) : triggerType === 'due_soon' ? (
                <input
                  type="text"
                  disabled
                  value="Within two days or overdue"
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[var(--text-secondary)]"
                />
              ) : triggerType === 'priority_changed' ? (
                <select
                  value={triggerValue}
                  onChange={(e) => setTriggerValue(e.target.value)}
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                >
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              ) : triggerType === 'column_enter' ? (
                <select
                  value={triggerValue}
                  onChange={(e) => setTriggerValue(e.target.value)}
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                >
                  {columns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={triggerValue}
                  onChange={(e) => setTriggerValue(e.target.value)}
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                >
                  {tags.map((t) => (
                    <option key={t.id} value={t.id}>
                      #{normalizeTagName(t.name)}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                Then
              </label>
              <select
                value={actionType}
                onChange={(e) =>
                  handleActionTypeChange(e.target.value as AutomationActionType)
                }
                className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              >
                <option value="move_column">Move card to column</option>
                <option value="set_progress">Set progress percentage</option>
                <option value="set_priority">Set priority</option>
                <option value="add_tag">Add tag</option>
              </select>
            </div>

            <div>
              <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
                Target
              </label>
              {actionType === 'move_column' ? (
                <select
                  value={actionValue}
                  onChange={(e) => setActionValue(e.target.value)}
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                >
                  {columns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              ) : actionType === 'set_progress' ? (
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={actionValue}
                  onChange={(e) => setActionValue(e.target.value)}
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] tabular-nums bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                />
              ) : actionType === 'add_tag' ? (
                <select
                  value={actionValue}
                  onChange={(e) => setActionValue(e.target.value)}
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                >
                  {tags.map((t) => (
                    <option key={t.id} value={t.id}>
                      #{normalizeTagName(t.name)}
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={actionValue}
                  onChange={(e) => setActionValue(e.target.value)}
                  className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                >
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              )}
            </div>
          </div>

          {conflictWarnings.length > 0 && (
            <div className="space-y-1 text-[12px] text-[var(--text-primary)]">
              {conflictWarnings.map((warn, i) => (
                <p key={i}>{warn}</p>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-[12px] text-[var(--text-secondary)]">
              Matches {dryRunMatches.length}{' '}
              {dryRunMatches.length === 1 ? 'card' : 'cards'} right now
            </p>
            <button
              type="submit"
              disabled={!name.trim()}
              className="px-4 py-2 rounded-[6px] text-[13px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-45 transition-opacity cursor-pointer"
            >
              Add rule
            </button>
          </div>
        </form>
      </div>

      {/* Right: Activity Feed Grouped by Day */}
      <div className="lg:col-span-5 min-w-0 lg:sticky lg:top-[76px]">
        <div className="flex items-baseline justify-between gap-3 pb-3 border-b border-[var(--border-hairline)]">
          <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
            Activity
          </h2>
          <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
            Newest first · {sortedFeed.length}{' '}
            {sortedFeed.length === 1 ? 'event' : 'events'}
          </span>
        </div>

        {sortedFeed.length === 0 ? (
          <p className="text-[13px] text-[var(--text-secondary)] py-8">
            Move cards or check steps to see activity here.
          </p>
        ) : (
          <div className="mt-4 space-y-6">
            {groupedFeed.map((group) => (
              <div key={group.label} className="space-y-2">
                <h3 className="text-[12px] font-medium text-[var(--text-secondary)]">
                  {group.label}
                </h3>
                <div className="divide-y divide-[var(--border-hairline)]">
                  {group.events.map((evt) => (
                    <div
                      key={evt.id}
                      className={`py-3 ${evt.undone ? 'opacity-55' : ''}`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[13px] font-medium text-[var(--text-primary)] wrap-anywhere min-w-0">
                          {evt.taskTitle}
                        </span>
                        <span
                          title={new Date(evt.timestamp).toLocaleString()}
                          className="text-[12px] tabular-nums text-[var(--text-secondary)] shrink-0"
                        >
                          {formatRelativeTime(evt.timestamp)}
                        </span>
                      </div>

                      <div className="mt-1 flex items-start justify-between gap-2">
                        <div className="min-w-0 text-[12px] text-[var(--text-secondary)] wrap-anywhere">
                          <p className="text-[var(--text-primary)]">
                            {evt.automated
                              ? `Automation: ${evt.ruleName || 'Rule'}`
                              : evt.summary}
                          </p>
                          {evt.automated && <p>{evt.summary}</p>}
                          <p>
                            {evt.automated
                              ? `Triggered by ${evt.actorName}`
                              : `By ${evt.actorName}`}
                          </p>
                        </div>

                        {evt.undoSnapshot && !evt.undone ? (
                          <button
                            type="button"
                            onClick={() => onUndoEvent(evt.id)}
                            className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4 shrink-0 cursor-pointer"
                          >
                            Undo
                          </button>
                        ) : evt.undone ? (
                          <span className="text-[12px] text-[var(--text-secondary)] shrink-0">
                            Undone
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
