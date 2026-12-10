import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import type { Column } from '../types/kanban.ts';
import {
  ITEM_TYPES,
  type ItemType,
  type PipelineTemplateItemData,
  type ProductionItemData,
  type WorkspaceItem,
} from '../types/workspace.ts';

interface QuickCaptureModalProps {
  open: boolean;
  columns: Column[];
  promptCategories?: string[];
  pipelineTemplates?: WorkspaceItem<PipelineTemplateItemData>[];
  productions?: WorkspaceItem<ProductionItemData>[];
  defaultType?: ItemType;
  defaultJournalKind?: 'dream' | 'daily';
  defaultColumnId: string;
  defaultProductionId?: string | null;
  onClose: () => void;
  onSave: (payload: {
    title: string;
    type: ItemType;
    columnId: string;
    category: string;
    targetDaysPerWeek?: number;
    pipelineTemplateId?: string;
    productionId?: string;
    journalKind?: 'dream' | 'daily';
  }) => void;
}

export function QuickCaptureModal({
  open,
  columns,
  promptCategories = ['Image', 'Writing', 'Code', 'Music', 'Research', 'Design', 'Other'],
  pipelineTemplates = [],
  productions = [],
  defaultType = 'card',
  defaultJournalKind = 'dream',
  defaultColumnId,
  defaultProductionId = null,
  onClose,
  onSave,
}: QuickCaptureModalProps) {
  const [title, setTitle] = useState('');
  const [itemType, setItemType] = useState<ItemType>(defaultType);
  const [journalKind, setJournalKind] = useState<'dream' | 'daily'>(
    defaultJournalKind
  );
  const [columnId, setColumnId] = useState(defaultColumnId);
  const [category, setCategory] = useState(promptCategories[0] ?? 'Other');
  const [targetDaysPerWeek, setTargetDaysPerWeek] = useState<number>(5);
  const [pipelineTemplateId, setPipelineTemplateId] = useState<string>(
    pipelineTemplates[0]?.id ?? ''
  );
  const [productionId, setProductionId] = useState<string>(
    defaultProductionId || productions[0]?.id || ''
  );
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setTitle('');
      setItemType(defaultType === 'take' ? 'shot' : defaultType);
      setJournalKind(defaultJournalKind);
      setColumnId(defaultColumnId);
      setCategory(promptCategories[0] ?? 'Other');
      setTargetDaysPerWeek(5);
      setPipelineTemplateId(pipelineTemplates[0]?.id ?? '');
      setProductionId(
        defaultType === 'screenplay'
          ? ''
          : (defaultProductionId &&
            productions.some((p) => p.id === defaultProductionId)
              ? defaultProductionId
              : productions[0]?.id) ?? ''
      );
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [
    open,
    defaultType,
    defaultJournalKind,
    defaultColumnId,
    defaultProductionId,
    promptCategories,
    pipelineTemplates,
    productions,
  ]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed && itemType !== 'journal_entry') return;
    onSave({
      title: trimmed,
      type: itemType,
      columnId,
      category,
      ...(itemType === 'habit' ? { targetDaysPerWeek } : {}),
      ...(itemType === 'production' ? { pipelineTemplateId } : {}),
      ...(itemType === 'shot' ||
      itemType === 'scene' ||
      (itemType === 'screenplay' && productionId)
        ? { productionId }
        : {}),
      ...(itemType === 'journal_entry' ? { journalKind } : {}),
    });
    setTitle('');
    onClose();
  };

  const quickCaptureTypes = ITEM_TYPES.filter((def) => def.type !== 'take');

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] px-4 bg-black/25"
        >
          <motion.form
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmit}
            role="dialog"
            aria-label="Quick capture"
            className="w-full max-w-md rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[var(--text-primary)]">
                Quick capture
              </span>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close quick capture"
                className="p-1 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>

            <input
              ref={inputRef}
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  onClose();
                }
              }}
              placeholder={
                itemType === 'shot'
                  ? 'Shot purpose and press Enter to save'
                  : itemType === 'prop'
                  ? 'Prop name and press Enter to save'
                  : itemType === 'journal_entry'
                  ? journalKind === 'daily'
                    ? 'Optional reflection note, or press Enter to open today'
                    : 'First dream line, or press Enter to open'
                  : 'Title and press Enter to save'
              }
              aria-label="Item title"
              className="w-full rounded-[6px] px-3 py-2 text-[14px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={itemType}
                  onChange={(e) => setItemType(e.target.value as ItemType)}
                  aria-label="Item type"
                  className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
                >
                  {quickCaptureTypes.map((def) => (
                    <option key={def.type} value={def.type}>
                      {def.label}
                    </option>
                  ))}
                </select>

                {itemType === 'card' && columns.length > 0 && (
                  <select
                    value={columnId}
                    onChange={(e) => setColumnId(e.target.value)}
                    aria-label="Stage"
                    className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
                  >
                    {columns.map((col) => (
                      <option key={col.id} value={col.id}>
                        {col.title}
                      </option>
                    ))}
                  </select>
                )}

                {itemType === 'prompt' && promptCategories.length > 0 && (
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    aria-label="Prompt category"
                    className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
                  >
                    {promptCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                )}

                {itemType === 'habit' && (
                  <select
                    value={targetDaysPerWeek}
                    onChange={(e) => setTargetDaysPerWeek(Number(e.target.value))}
                    aria-label="Days per week target"
                    className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
                  >
                    {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                      <option key={n} value={n}>
                        {n} {n === 1 ? 'day' : 'days'}/wk
                      </option>
                    ))}
                  </select>
                )}

                {itemType === 'production' && (
                  <select
                    value={pipelineTemplateId}
                    onChange={(e) => setPipelineTemplateId(e.target.value)}
                    aria-label="Pipeline template"
                    className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer max-w-[180px]"
                  >
                    {pipelineTemplates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.title}
                      </option>
                    ))}
                    <option value="">Blank (no stages)</option>
                  </select>
                )}

                {(itemType === 'shot' ||
                  itemType === 'scene' ||
                  itemType === 'screenplay') &&
                  productions.length > 0 && (
                    <select
                      value={productionId}
                      onChange={(e) => setProductionId(e.target.value)}
                      aria-label="Production"
                      className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer max-w-[180px]"
                    >
                      {itemType === 'screenplay' && (
                        <option value="">No production</option>
                      )}
                      {productions.map((prod) => (
                        <option key={prod.id} value={prod.id}>
                          {prod.title}
                        </option>
                      ))}
                    </select>
                  )}
                {itemType === 'journal_entry' && (
                  <select
                    value={journalKind}
                    onChange={(e) =>
                      setJournalKind(e.target.value as 'dream' | 'daily')
                    }
                    aria-label="Journal entry kind"
                    className="rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
                  >
                    <option value="dream">New dream</option>
                    <option value="daily">New reflection</option>
                  </select>
                )}
              </div>

              <button
                type="submit"
                disabled={!title.trim() && itemType !== 'journal_entry'}
                className="px-3.5 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-45 cursor-pointer"
              >
                {itemType === 'journal_entry' ? 'Open' : 'Save'}
              </button>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
