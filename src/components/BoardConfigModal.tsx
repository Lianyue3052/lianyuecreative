import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Copy, FileText, Layers, Plus, Trash2, X } from 'lucide-react';
import { COLUMN_PRESETS } from '../data/presets.ts';
import type {
  BoardState,
  CardTemplate,
  Column,
  Priority,
} from '../types/kanban.ts';
import { normalizeTagName } from '../utils/taskHelpers.ts';
import { resolveTemplateTagNames } from '../utils/templateHelpers.ts';

interface BoardConfigModalProps {
  open: boolean;
  board: BoardState;
  onClose: () => void;
  onUpdateConfig: (config: {
    cardTemplates?: CardTemplate[];
    columns?: Column[];
  }) => void;
}

type ConfigTab = 'templates' | 'presets';

export function BoardConfigModal({
  open,
  board,
  onClose,
  onUpdateConfig,
}: BoardConfigModalProps) {
  const [tab, setTab] = useState<ConfigTab>('templates');

  const [tplName, setTplName] = useState('');
  const [tplPattern, setTplPattern] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [tplPriority, setTplPriority] = useState<Priority>('medium');
  const [tplTagIds, setTplTagIds] = useState<string[]>([]);
  const [tplChecklist, setTplChecklist] = useState(
    'Define scope\nBuild draft\nReview and ship'
  );
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const cardTemplates = board.cardTemplates ?? [];

  const handleAddTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = tplName.trim();
    if (!trimmed) return;
    const checklist = tplChecklist
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    const tagMap = new Map(board.tags.map((t) => [t.id, normalizeTagName(t.name)]));
    const tagNames = tplTagIds
      .map((id) => tagMap.get(id))
      .filter((n): n is string => Boolean(n));

    const nextTpl: CardTemplate = {
      id: `tpl-${Date.now().toString(36)}`,
      name: trimmed,
      titlePattern: tplPattern.trim() || trimmed,
      description: tplDesc.trim() || undefined,
      priority: tplPriority,
      tagIds: tplTagIds,
      tags: tagNames,
      checklist,
    };
    onUpdateConfig({ cardTemplates: [...cardTemplates, nextTpl] });
    setTplName('');
    setTplPattern('');
    setTplDesc('');
    setTplTagIds([]);
  };

  const handleRenameTemplate = (tplId: string) => {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (!trimmed) return;
    onUpdateConfig({
      cardTemplates: cardTemplates.map((t) =>
        t.id === tplId ? { ...t, name: trimmed } : t
      ),
    });
  };

  const handleDuplicateTemplate = (tpl: CardTemplate) => {
    const copy: CardTemplate = {
      ...tpl,
      id: `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`,
      name: `${tpl.name} copy`,
      tagIds: [...(tpl.tagIds ?? [])],
      tags: resolveTemplateTagNames(tpl, board.tags),
      checklist: [...tpl.checklist],
    };
    onUpdateConfig({ cardTemplates: [...cardTemplates, copy] });
  };

  const handleDeleteTemplate = (tplId: string) => {
    onUpdateConfig({
      cardTemplates: cardTemplates.filter((t) => t.id !== tplId),
    });
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/25"
        >
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Board settings"
            className="w-full max-w-2xl max-h-[85dvh] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-6 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-4">
              <div>
                <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                  Board settings
                </h2>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Card templates and stage presets.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close board settings"
                className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>

            {/* Tabs */}
            <div className="px-6 pt-3 pb-2 border-b border-[var(--border-hairline)] flex items-center gap-2">
              {(
                [
                  { id: 'templates', label: 'Card templates', icon: FileText },
                  { id: 'presets', label: 'Stage presets', icon: Layers },
                ] as const
              ).map((item) => {
                const IconComp = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`px-3 py-1.5 rounded-[6px] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <IconComp className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto kanban-scroll p-6 space-y-5">
              {tab === 'templates' && (
                <>
                  <form
                    onSubmit={handleAddTemplate}
                    className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-4 space-y-3"
                  >
                    <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                      Create card template
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        value={tplName}
                        onChange={(e) => setTplName(e.target.value)}
                        placeholder="Template name (e.g. Launch brief)"
                        className="rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      />
                      <select
                        value={tplPriority}
                        onChange={(e) => setTplPriority(e.target.value as Priority)}
                        className="rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      >
                        <option value="low">Low priority</option>
                        <option value="medium">Medium priority</option>
                        <option value="high">High priority</option>
                      </select>
                    </div>
                    <input
                      type="text"
                      value={tplPattern}
                      onChange={(e) => setTplPattern(e.target.value)}
                      placeholder="Optional title pattern (defaults to template name)"
                      className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    />
                    <input
                      type="text"
                      value={tplDesc}
                      onChange={(e) => setTplDesc(e.target.value)}
                      placeholder="Optional starter note"
                      className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    />
                    <div>
                      <span className="block text-[12px] text-[var(--text-secondary)] mb-1">
                        Starter checklist (one step per line)
                      </span>
                      <textarea
                        rows={3}
                        value={tplChecklist}
                        onChange={(e) => setTplChecklist(e.target.value)}
                        className="w-full rounded-[6px] px-3 py-2 text-[13px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                      />
                    </div>
                    {board.tags.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[12px] text-[var(--text-secondary)] mr-1">
                          Tags:
                        </span>
                        {board.tags.map((tag) => {
                          const active = tplTagIds.includes(tag.id);
                          return (
                            <button
                              key={tag.id}
                              type="button"
                              onClick={() =>
                                setTplTagIds((prev) =>
                                  active
                                    ? prev.filter((id) => id !== tag.id)
                                    : [...prev, tag.id]
                                )
                              }
                              className={`px-2 py-0.5 rounded-[4px] text-[12px] border cursor-pointer ${
                                active
                                  ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                                  : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                              }`}
                            >
                              #{normalizeTagName(tag.name)}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={!tplName.trim()}
                        className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-45 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>Save template</span>
                      </button>
                    </div>
                  </form>

                  <div className="space-y-2">
                    <h4 className="text-[12px] font-medium text-[var(--text-secondary)]">
                      Saved templates ({cardTemplates.length})
                    </h4>
                    {cardTemplates.map((tpl) => {
                      const tplTags = resolveTemplateTagNames(tpl, board.tags);
                      return (
                        <div
                          key={tpl.id}
                          className="flex items-start justify-between gap-3 px-3.5 py-2.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)]"
                        >
                          <div className="min-w-0 flex-1">
                            {renamingId === tpl.id ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  handleRenameTemplate(tpl.id);
                                }}
                                className="flex items-center gap-2"
                              >
                                <input
                                  type="text"
                                  autoFocus
                                  value={renameDraft}
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  onBlur={() => handleRenameTemplate(tpl.id)}
                                  className="rounded-[4px] px-2 py-0.5 text-[13px] bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--text-primary)]"
                                />
                              </form>
                            ) : (
                              <div className="flex items-center gap-2">
                                <span className="text-[13px] font-medium text-[var(--text-primary)] wrap-anywhere">
                                  {tpl.name}
                                </span>
                                <span className="text-[12px] text-[var(--text-secondary)]">
                                  {tpl.priority}
                                </span>
                              </div>
                            )}
                            <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                              {tpl.checklist.length} starter checklist steps
                              {tplTags.length > 0
                                ? ` · ${tplTags.map((t) => `#${t}`).join(' ')}`
                                : ''}
                              {tpl.description ? ` · ${tpl.description}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingId(tpl.id);
                                setRenameDraft(tpl.name);
                              }}
                              className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              Rename
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDuplicateTemplate(tpl)}
                              aria-label={`Duplicate template ${tpl.name}`}
                              className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteTemplate(tpl.id)}
                              aria-label={`Delete template ${tpl.name}`}
                              className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {tab === 'presets' && (
                <div className="space-y-3">
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    Switch your board columns to another workflow. Cards keep their data; any card in a removed column moves to the first stage.
                  </p>
                  <div className="space-y-3">
                    {COLUMN_PRESETS.map((preset) => (
                      <div
                        key={preset.id}
                        className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                            {preset.name}
                          </h3>
                          <p className="text-[12px] text-[var(--text-secondary)]">
                            {preset.description}
                          </p>
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {preset.columns.map((c) => (
                              <span
                                key={c.id}
                                className="px-2 py-0.5 rounded-[4px] text-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]"
                              >
                                {c.title}
                              </span>
                            ))}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            onUpdateConfig({ columns: preset.columns });
                            onClose();
                          }}
                          className="px-3.5 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 transition-opacity shrink-0 cursor-pointer"
                        >
                          Apply preset
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
