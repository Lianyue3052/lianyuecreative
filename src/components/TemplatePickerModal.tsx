import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Plus, X } from 'lucide-react';
import type { CardTemplate, Column, Tag } from '../types/kanban.ts';
import { resolveTemplateTagNames } from '../utils/templateHelpers.ts';

interface TemplatePickerModalProps {
  open: boolean;
  templates: CardTemplate[];
  columns: Column[];
  tags: Tag[];
  defaultColumnId: string;
  onClose: () => void;
  onCreateFromTemplate: (
    template: CardTemplate,
    options: { columnId: string; titleOverride?: string }
  ) => void;
  onOpenManageTemplates?: () => void;
}

export function TemplatePickerModal({
  open,
  templates,
  columns,
  tags,
  defaultColumnId,
  onClose,
  onCreateFromTemplate,
  onOpenManageTemplates,
}: TemplatePickerModalProps) {
  const [selectedId, setSelectedId] = useState<string>('');
  const [columnId, setColumnId] = useState<string>(defaultColumnId);
  const [titleOverride, setTitleOverride] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    setColumnId(defaultColumnId || columns[0]?.id || 'col-todo');
    const first = templates[0];
    setSelectedId(first?.id ?? '');
    setTitleOverride(first ? first.titlePattern || first.name : '');
  }, [open, defaultColumnId, columns, templates]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const selected = templates.find((t) => t.id === selectedId) ?? templates[0];

  const handleSelectTemplate = (tpl: CardTemplate) => {
    setSelectedId(tpl.id);
    setTitleOverride(tpl.titlePattern || tpl.name);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    onCreateFromTemplate(selected, {
      columnId,
      titleOverride: titleOverride.trim() || undefined,
    });
    onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4 bg-black/25"
        >
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="New card from template"
            className="w-full max-w-lg rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] overflow-hidden flex flex-col max-h-[80dvh]"
          >
            <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                  New from template
                </h2>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Choose a saved card template to create a card.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close template picker"
                className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>

            {templates.length === 0 ? (
              <div className="p-6 space-y-3 text-center">
                <p className="text-[13px] text-[var(--text-secondary)]">
                  No templates saved yet.
                </p>
                {onOpenManageTemplates && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenManageTemplates();
                    }}
                    className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] cursor-pointer"
                  >
                    Manage templates in Settings
                  </button>
                )}
              </div>
            ) : (
              <form
                onSubmit={handleSubmit}
                className="flex-1 overflow-y-auto kanban-scroll p-5 space-y-4"
              >
                <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-[6px]">
                  {templates.map((tpl) => {
                    const isSelected = selected?.id === tpl.id;
                    const tplTags = resolveTemplateTagNames(tpl, tags);
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleSelectTemplate(tpl)}
                        className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[var(--bg-subtle)]'
                            : 'hover:bg-[var(--bg-page)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-medium text-[var(--text-primary)]">
                            {tpl.name}
                          </span>
                          <span className="text-[12px] text-[var(--text-muted)] tabular-nums shrink-0">
                            {tpl.checklist.length}{' '}
                            {tpl.checklist.length === 1 ? 'step' : 'steps'}
                          </span>
                        </div>
                        {tpl.description && (
                          <p className="text-[12px] text-[var(--text-secondary)] mt-0.5 line-clamp-2">
                            {tpl.description}
                          </p>
                        )}
                        {(tplTags.length > 0 || tpl.checklist.length > 0) && (
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--text-muted)]">
                            {tplTags.map((t) => (
                              <span key={t}>#{t}</span>
                            ))}
                            {tpl.checklist.length > 0 && (
                              <span className="truncate">
                                {tpl.checklist.slice(0, 3).join(' · ')}
                                {tpl.checklist.length > 3 ? '…' : ''}
                              </span>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="tpl-picker-title"
                      className="block text-[12px] text-[var(--text-secondary)] mb-1"
                    >
                      Card title
                    </label>
                    <input
                      id="tpl-picker-title"
                      type="text"
                      value={titleOverride}
                      onChange={(e) => setTitleOverride(e.target.value)}
                      placeholder={selected?.titlePattern || selected?.name || 'Card title'}
                      className="w-full rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="tpl-picker-stage"
                      className="block text-[12px] text-[var(--text-secondary)] mb-1"
                    >
                      Stage
                    </label>
                    <select
                      id="tpl-picker-stage"
                      value={columnId}
                      onChange={(e) => setColumnId(e.target.value)}
                      className="w-full rounded-[6px] px-2.5 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                    >
                      {columns.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="pt-2 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2">
                  {onOpenManageTemplates ? (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenManageTemplates();
                      }}
                      className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Manage templates
                    </button>
                  ) : (
                    <span />
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-3 py-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={!selected}
                      className="px-3.5 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-45 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>Create card</span>
                    </button>
                  </div>
                </div>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
