import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Plus, Trash2, X } from 'lucide-react';
import type { Tag, Task } from '../types/kanban.ts';
import type { WorkspaceItem } from '../types/workspace.ts';
import { normalizeTagName } from '../utils/taskHelpers.ts';
import { TagChip } from './TagChip.tsx';

interface TagManagerModalProps {
  tags: Tag[];
  tasks?: Task[];
  allItems?: WorkspaceItem[];
  onCreateTag: (tag: Tag) => void;
  onDeleteTag: (tagId: string) => void;
  onClose: () => void;
}

export function TagManagerModal({
  tags,
  tasks = [],
  allItems = [],
  onCreateTag,
  onDeleteTag,
  onClose,
}: TagManagerModalProps) {
  const [name, setName] = useState('');

  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    const tagByNorm = new Map(tags.map((t) => [normalizeTagName(t.name), t.id]));
    for (const task of tasks) {
      for (const tid of task.tagIds) {
        counts.set(tid, (counts.get(tid) ?? 0) + 1);
      }
    }
    for (const item of allItems) {
      if (item.type === 'card' || item.archivedAt !== null) continue;
      for (const rawTag of item.tags) {
        const tid = tagByNorm.get(normalizeTagName(rawTag));
        if (tid) {
          counts.set(tid, (counts.get(tid) ?? 0) + 1);
        }
      }
    }
    return counts;
  }, [allItems, tags, tasks]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeTagName(name);
    if (!normalized) return;
    const alreadyExists = tags.some(
      (t) => normalizeTagName(t.name) === normalized
    );
    if (!alreadyExists) {
      onCreateTag({
        id: `tag-${Date.now().toString(36)}`,
        name: normalized,
      });
    }
    setName('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/25"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 4 }}
        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Manage tags"
        className="w-full max-w-md rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-overlay)]"
      >
        <div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--border-hairline)]">
          <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
            Manage tags
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tag manager"
            className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mb-4">
          <label className="block text-[12px] text-[var(--text-secondary)] mb-1">
            New tag name
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. print"
              className="flex-1 min-w-0 rounded-[6px] px-3 py-1.5 text-[13px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
            />
            <button
              type="submit"
              disabled={!normalizeTagName(name)}
              className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 disabled:opacity-45 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Create</span>
            </button>
          </div>
        </form>

        <div className="divide-y divide-[var(--border-hairline)] max-h-60 overflow-y-auto kanban-scroll">
          {tags.length === 0 ? (
            <p className="py-6 text-center text-[12px] text-[var(--text-secondary)]">
              No tags yet. Type in any card to create tags.
            </p>
          ) : (
            tags.map((tag) => {
              const count = tagCounts.get(tag.id) ?? 0;
              return (
                <div
                  key={tag.id}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <TagChip tag={tag} />
                    {tasks.length > 0 && (
                      <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
                        ({count})
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteTag(tag.id)}
                    aria-label={`Delete ${tag.name}`}
                    className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </motion.div>
    </div>
  );
}
