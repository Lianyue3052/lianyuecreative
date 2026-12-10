import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Keyboard, RotateCcw, X } from 'lucide-react';
import { SHORTCUT_LABELS } from '../data/presets.ts';
import type { ShortcutActionId, ShortcutMap } from '../types/theme.ts';

interface ShortcutsModalProps {
  open: boolean;
  shortcuts: ShortcutMap;
  onUpdateShortcuts?: (next: ShortcutMap) => void;
  onResetShortcuts?: () => void;
  onClose: () => void;
}

const FIXED_HINTS = [
  { keys: 'Arrow keys', desc: 'Move focus between cards on the board' },
  { keys: 'Space or G', desc: 'Pick up or drop focused card' },
  { keys: 'Ctrl / Cmd + L', desc: 'Lock journal (while in Journal)' },
  { keys: 'Ctrl / Cmd + Z', desc: 'Undo last change' },
  { keys: 'Ctrl / Cmd + Shift + Z', desc: 'Redo undone change' },
];

export function ShortcutsModal({
  open,
  shortcuts,
  onUpdateShortcuts,
  onResetShortcuts,
  onClose,
}: ShortcutsModalProps) {
  const [capturing, setCapturing] = useState<ShortcutActionId | null>(null);

  const handleKeyCapture = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    actionId: ShortcutActionId
  ) => {
    if (!onUpdateShortcuts) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      setCapturing(null);
      return;
    }
    if (['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) return;
    const parts: string[] = [];
    if (e.metaKey || e.ctrlKey) parts.push('mod');
    if (e.altKey) parts.push('alt');
    if (e.shiftKey && e.key.length > 1) parts.push('shift');
    parts.push(e.key.toLowerCase());
    onUpdateShortcuts({
      ...shortcuts,
      [actionId]: parts.join('+'),
    });
    setCapturing(null);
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
          className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/25"
        >
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Keyboard shortcuts"
            className="w-full max-w-md max-h-[82vh] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                  Keyboard shortcuts
                </h2>
              </div>
              <div className="flex items-center gap-1">
                {onResetShortcuts && (
                  <button
                    type="button"
                    onClick={onResetShortcuts}
                    title="Reset shortcuts to defaults"
                    className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close shortcuts"
                  className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  <X className="w-4 h-4" strokeWidth={1.5} />
                </button>
              </div>
            </div>

            <div className="p-4 overflow-y-auto kanban-scroll divide-y divide-[var(--border-hairline)]">
              {(Object.keys(SHORTCUT_LABELS) as ShortcutActionId[]).map(
                (actionId) => {
                  const isCap = capturing === actionId;
                  return (
                    <div
                      key={actionId}
                      className="py-2.5 flex items-center justify-between gap-4 text-[13px]"
                    >
                      <span className="text-[var(--text-secondary)]">
                        {SHORTCUT_LABELS[actionId]}
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdateShortcuts && setCapturing(actionId)}
                        onKeyDown={(e) => handleKeyCapture(e, actionId)}
                        title={
                          onUpdateShortcuts ? 'Click and press key to remap' : undefined
                        }
                        className={`px-2 py-0.5 rounded-[4px] border text-[12px] tabular-nums whitespace-nowrap shrink-0 ${
                          isCap
                            ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                            : 'bg-[var(--bg-page)] border-[var(--border-hairline)] text-[var(--text-primary)]'
                        } ${onUpdateShortcuts ? 'cursor-pointer' : ''}`}
                      >
                        {isCap ? 'Press key...' : shortcuts[actionId]}
                      </button>
                    </div>
                  );
                }
              )}

              {FIXED_HINTS.map((item) => (
                <div
                  key={item.keys}
                  className="py-2.5 flex items-center justify-between gap-4 text-[13px]"
                >
                  <span className="text-[var(--text-secondary)]">{item.desc}</span>
                  <kbd className="px-2 py-0.5 rounded-[4px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[12px] tabular-nums text-[var(--text-primary)] whitespace-nowrap shrink-0">
                    {item.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
