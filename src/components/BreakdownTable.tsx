import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import {
  ChevronDown,
  ChevronRight,
  Columns3,
  GripVertical,
  MoreHorizontal,
  Plus,
} from 'lucide-react';
import type { BreakdownColumnViewPreset } from '../types/theme.ts';
import { parseTsvClipboard } from '../utils/breakdownHelpers.ts';

export type BreakdownCellEditorType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'select'
  | 'custom'
  | 'readonly';

export interface BreakdownColumnDef<TRow> {
  key: string;
  label: string;
  type: BreakdownCellEditorType;
  defaultWeight: number;
  minWeight?: number;
  align?: 'left' | 'right';
  editable?: boolean;
  selectOptions?: { value: string; label: string }[];
  placeholder?: string;
  getValue: (row: TRow) => string | number;
  formatDisplay?: (row: TRow) => ReactNode;
  parsePasteValue?: (raw: string, row: TRow) => unknown;
  renderCustomEditor?: (params: {
    row: TRow;
    close: () => void;
  }) => ReactNode;
  renderMentionDropdown?: (params: {
    text: string;
    cursorPos: number;
    row: TRow;
    applyText: (nextText: string, nextCursor: number, extraPatch?: Record<string, unknown>) => void;
  }) => ReactNode;
}

export interface BreakdownTableGroup<TRow> {
  id: string;
  title: string;
  rows: TRow[];
}

export interface BreakdownRowMenuAction<TRow> {
  id: string;
  label: string;
  onSelect: (row: TRow) => void;
  disabled?: (row: TRow) => boolean;
}

export interface BreakdownCellPatch {
  rowId: string;
  columnKey: string;
  value: string;
}

interface BreakdownTableProps<TRow extends { id: string }> {
  rows?: TRow[];
  groups?: BreakdownTableGroup<TRow>[];
  columns: BreakdownColumnDef<TRow>[];
  visibleColumnKeys: string[];
  onChangeVisibleColumns: (nextKeys: string[]) => void;
  columnViews?: BreakdownColumnViewPreset[];
  activeViewId?: string | null;
  onSelectColumnView?: (view: BreakdownColumnViewPreset) => void;
  onSaveColumnView?: (name: string, columns: string[]) => void;
  onRenameColumnView?: (viewId: string, name: string) => void;
  onDeleteColumnView?: (viewId: string) => void;
  selectable?: boolean;
  stickyFirstColumn?: boolean;
  focusedRowId?: string | null;
  onCommitCell: (
    row: TRow,
    columnKey: string,
    nextValue: string,
    extraPatch?: Record<string, unknown>
  ) => void;
  onPasteCells?: (patches: BreakdownCellPatch[]) => void;
  onReorderRow?: (
    rowId: string,
    targetGroupId: string,
    targetIndexInGroup: number
  ) => void;
  getRowActions?: (row: TRow) => BreakdownRowMenuAction<TRow>[];
  renderGroupHeader?: (
    group: BreakdownTableGroup<TRow>,
    isCollapsed: boolean,
    toggleCollapse: () => void
  ) => ReactNode;
  onAddRowToGroup?: (groupId: string) => void;
  addRowLabel?: string;
  renderFooter?: (flatRows: TRow[]) => ReactNode;
  renderBulkBarActions?: (
    selectedIds: string[],
    clearSelection: () => void
  ) => ReactNode;
  emptyState?: ReactNode;
}

export function BreakdownTable<TRow extends { id: string }>({
  rows = [],
  groups,
  columns,
  visibleColumnKeys,
  onChangeVisibleColumns,
  columnViews,
  activeViewId,
  onSelectColumnView,
  onSaveColumnView,
  onRenameColumnView,
  onDeleteColumnView,
  selectable = true,
  stickyFirstColumn = true,
  focusedRowId,
  onCommitCell,
  onPasteCells,
  onReorderRow,
  getRowActions,
  renderGroupHeader,
  onAddRowToGroup,
  addRowLabel = 'Add row',
  renderFooter,
  renderBulkBarActions,
  emptyState,
}: BreakdownTableProps<TRow>) {
  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [focusedCell, setFocusedCell] = useState<{
    rowId: string;
    colKey: string;
  } | null>(null);
  const [editingCell, setEditingCell] = useState<{
    rowId: string;
    colKey: string;
  } | null>(null);
  const [draftValue, setDraftValue] = useState<string>('');
  const [draftExtraPatch, setDraftExtraPatch] = useState<
    Record<string, unknown> | undefined
  >(undefined);
  const [draftCursorPos, setDraftCursorPos] = useState<number>(0);

  const [columnsMenuOpen, setColumnsMenuOpen] = useState(false);
  const [viewsMenuOpen, setViewsMenuOpen] = useState(false);
  const [newViewName, setNewViewName] = useState('');
  const [renamingViewId, setRenamingViewId] = useState<string | null>(null);
  const [renameViewDraft, setRenameViewDraft] = useState('');

  const [openMenuRowId, setOpenMenuRowId] = useState<string | null>(null);
  const [dragRowId, setDragRowId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<{
    groupId: string;
    index: number;
  } | null>(null);

  const [weightOverrides, setWeightOverrides] = useState<Record<string, number>>(
    {}
  );

  const resolvedGroups = useMemo<BreakdownTableGroup<TRow>[]>(() => {
    if (groups && groups.length > 0) return groups;
    return [{ id: '__default__', title: '', rows }];
  }, [groups, rows]);

  const flatRows = useMemo(
    () => resolvedGroups.flatMap((g) => g.rows),
    [resolvedGroups]
  );

  const visibleColumns = useMemo(() => {
    const colMap = new Map(columns.map((c) => [c.key, c]));
    const ordered = visibleColumnKeys
      .map((k) => colMap.get(k))
      .filter((c): c is BreakdownColumnDef<TRow> => Boolean(c));
    return ordered.length > 0 ? ordered : columns.slice(0, 4);
  }, [columns, visibleColumnKeys]);

  // Normalized percentage widths summing cleanly to 100% of data columns
  const columnWidthPercents = useMemo(() => {
    const rawWeights = visibleColumns.map(
      (col) => weightOverrides[col.key] ?? col.defaultWeight
    );
    const total = rawWeights.reduce((acc, w) => acc + Math.max(4, w), 0) || 1;
    return rawWeights.map((w) => (Math.max(4, w) / total) * 100);
  }, [visibleColumns, weightOverrides]);

  useEffect(() => {
    if (!focusedRowId) return;
    const firstCol = visibleColumns[0];
    if (!firstCol) return;
    setFocusedCell({ rowId: focusedRowId, colKey: firstCol.key });
    const rowEl = document.getElementById(`bd-row-${focusedRowId}`);
    if (rowEl && typeof rowEl.scrollIntoView === 'function') {
      rowEl.scrollIntoView({ block: 'nearest' });
    }
  }, [focusedRowId, visibleColumns]);

  // Keep selectedIds synced with present rows
  useEffect(() => {
    const present = new Set(flatRows.map((r) => r.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => present.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [flatRows]);

  const toggleCollapseGroup = useCallback((groupId: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }));
  }, []);

  const beginEdit = useCallback(
    (row: TRow, col: BreakdownColumnDef<TRow>) => {
      if (col.editable === false || col.type === 'readonly') return;
      setFocusedCell({ rowId: row.id, colKey: col.key });
      setEditingCell({ rowId: row.id, colKey: col.key });
      const initialVal = String(col.getValue(row) ?? '');
      setDraftValue(initialVal);
      setDraftCursorPos(initialVal.length);
      setDraftExtraPatch(undefined);
    },
    []
  );

  const commitActiveEdit = useCallback(
    (overrideValue?: string, overrideExtra?: Record<string, unknown>) => {
      if (!editingCell) return;
      const row = flatRows.find((r) => r.id === editingCell.rowId);
      const col = visibleColumns.find((c) => c.key === editingCell.colKey);
      if (row && col && col.type !== 'custom' && col.type !== 'readonly') {
        const val = overrideValue !== undefined ? overrideValue : draftValue;
        const orig = String(col.getValue(row) ?? '');
        const extra = overrideExtra ?? draftExtraPatch;
        if (val !== orig || extra) {
          onCommitCell(row, col.key, val, extra);
        }
      }
      setEditingCell(null);
      setDraftExtraPatch(undefined);
    },
    [editingCell, flatRows, visibleColumns, draftValue, draftExtraPatch, onCommitCell]
  );

  const moveFocusByDelta = useCallback(
    (rowDelta: number, colDelta: number, autoEdit = false) => {
      if (flatRows.length === 0 || visibleColumns.length === 0) return;
      const curRowIdx = focusedCell
        ? flatRows.findIndex((r) => r.id === focusedCell.rowId)
        : 0;
      const curColIdx = focusedCell
        ? visibleColumns.findIndex((c) => c.key === focusedCell.colKey)
        : 0;
      let nextRowIdx = Math.max(0, curRowIdx) + rowDelta;
      let nextColIdx = Math.max(0, curColIdx) + colDelta;

      if (nextColIdx >= visibleColumns.length) {
        nextColIdx = 0;
        nextRowIdx += 1;
      } else if (nextColIdx < 0) {
        nextColIdx = visibleColumns.length - 1;
        nextRowIdx -= 1;
      }
      nextRowIdx = Math.max(0, Math.min(flatRows.length - 1, nextRowIdx));

      const targetRow = flatRows[nextRowIdx];
      const targetCol = visibleColumns[nextColIdx];
      if (!targetRow || !targetCol) return;

      if (autoEdit && targetCol.editable !== false && targetCol.type !== 'readonly') {
        beginEdit(targetRow, targetCol);
      } else {
        setFocusedCell({ rowId: targetRow.id, colKey: targetCol.key });
      }
    },
    [flatRows, visibleColumns, focusedCell, beginEdit]
  );

  const handleGridPaste = useCallback(
    (e: ClipboardEvent<HTMLElement>, anchorRow?: TRow, anchorCol?: BreakdownColumnDef<TRow>) => {
      if (!onPasteCells) return;
      const raw = e.clipboardData?.getData('text/plain') ?? '';
      if (!raw) return;
      const parsed = parseTsvClipboard(raw);
      const isMultiCell = parsed.length > 1 || (parsed[0]?.length ?? 0) > 1;
      // Only intercept if editing a non-textarea OR multi-cell TSV paste
      if (!isMultiCell && editingCell) return;
      if (!isMultiCell) return;

      const startRowId = anchorRow?.id ?? editingCell?.rowId ?? focusedCell?.rowId;
      const startColKey = anchorCol?.key ?? editingCell?.colKey ?? focusedCell?.colKey;
      if (!startRowId || !startColKey) return;

      const startRowIdx = flatRows.findIndex((r) => r.id === startRowId);
      const editableCols = visibleColumns.filter(
        (c) => c.editable !== false && c.type !== 'readonly' && c.type !== 'custom'
      );
      const startColIdx = editableCols.findIndex((c) => c.key === startColKey);
      if (startRowIdx < 0 || startColIdx < 0) return;

      e.preventDefault();
      e.stopPropagation();

      const patches: BreakdownCellPatch[] = [];
      for (let r = 0; r < parsed.length; r++) {
        const targetRow = flatRows[startRowIdx + r];
        if (!targetRow) break;
        const rowCells = parsed[r];
        for (let c = 0; c < rowCells.length; c++) {
          const targetCol = editableCols[startColIdx + c];
          if (!targetCol) break;
          patches.push({
            rowId: targetRow.id,
            columnKey: targetCol.key,
            value: rowCells[c],
          });
        }
      }
      if (patches.length > 0) {
        setEditingCell(null);
        onPasteCells(patches);
      }
    },
    [onPasteCells, editingCell, focusedCell, flatRows, visibleColumns]
  );

  const startResizeColumn = (
    e: ReactPointerEvent<HTMLSpanElement>,
    colIdx: number
  ) => {
    if (colIdx >= visibleColumns.length - 1) return;
    e.preventDefault();
    e.stopPropagation();
    const tableWidth = tableContainerRef.current?.clientWidth ?? 900;
    const startX = e.clientX;
    const leftCol = visibleColumns[colIdx];
    const rightCol = visibleColumns[colIdx + 1];
    const startLeftW = weightOverrides[leftCol.key] ?? leftCol.defaultWeight;
    const startRightW = weightOverrides[rightCol.key] ?? rightCol.defaultWeight;
    const totalWeight = visibleColumns.reduce(
      (sum, c) => sum + (weightOverrides[c.key] ?? c.defaultWeight),
      0
    );

    const handleMove = (moveEvt: PointerEvent) => {
      const dx = moveEvt.clientX - startX;
      const deltaWeight = (dx / Math.max(320, tableWidth)) * totalWeight;
      const minL = leftCol.minWeight ?? 5;
      const minR = rightCol.minWeight ?? 5;
      const maxLeftShift = startRightW - minR;
      const clampedDelta = Math.max(minL - startLeftW, Math.min(maxLeftShift, deltaWeight));
      setWeightOverrides((prev) => ({
        ...prev,
        [leftCol.key]: Number((startLeftW + clampedDelta).toFixed(2)),
        [rightCol.key]: Number((startRightW - clampedDelta).toFixed(2)),
      }));
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === flatRows.length && flatRows.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(flatRows.map((r) => r.id));
    }
  };

  const toggleSelectRow = (rowId: string) => {
    setSelectedIds((prev) =>
      prev.includes(rowId) ? prev.filter((id) => id !== rowId) : [...prev, rowId]
    );
  };

  const activeView = useMemo(
    () => (columnViews ?? []).find((v) => v.id === activeViewId) ?? null,
    [columnViews, activeViewId]
  );

  const hasActionsCol = Boolean(getRowActions);
  const leadingColCount = (selectable ? 1 : 0) + (onReorderRow ? 1 : 0);
  const totalCols = leadingColCount + visibleColumns.length + (hasActionsCol ? 1 : 0);

  return (
    <div className="space-y-2.5 min-w-0">
      {/* Toolbar: Saved Views + Columns Toggle + Bulk Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {columnViews && columnViews.length > 0 && onSelectColumnView && (
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setViewsMenuOpen((v) => !v);
                  setColumnsMenuOpen(false);
                }}
                className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-card)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>View: {activeView?.name ?? 'Custom'}</span>
                <ChevronDown className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={1.5} />
              </button>
              {viewsMenuOpen && (
                <div className="absolute left-0 top-full mt-1 w-64 rounded-[8px] bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-[var(--shadow-overlay)] z-30 p-2 space-y-1.5">
                  <p className="text-[11px] font-medium text-[var(--text-muted)] px-1.5">
                    Column views
                  </p>
                  {columnViews.map((view) => (
                    <div
                      key={view.id}
                      className="flex items-center justify-between gap-1 px-1.5 py-1 rounded-[4px] hover:bg-[var(--bg-subtle)]"
                    >
                      {renamingViewId === view.id && onRenameColumnView ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (renameViewDraft.trim()) {
                              onRenameColumnView(view.id, renameViewDraft.trim());
                            }
                            setRenamingViewId(null);
                          }}
                          className="flex items-center gap-1 flex-1"
                        >
                          <input
                            value={renameViewDraft}
                            onChange={(e) => setRenameViewDraft(e.target.value)}
                            autoFocus
                            className="w-full px-1.5 py-0.5 text-[12px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                          />
                          <button
                            type="submit"
                            className="text-[11px] text-[var(--text-primary)] px-1 cursor-pointer"
                          >
                            Save
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectColumnView(view);
                              setViewsMenuOpen(false);
                            }}
                            className={`text-left text-[12px] flex-1 truncate cursor-pointer ${
                              view.id === activeViewId
                                ? 'font-medium text-[var(--text-primary)]'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {view.name}
                          </button>
                          {!view.builtIn && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              {onRenameColumnView && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenamingViewId(view.id);
                                    setRenameViewDraft(view.name);
                                  }}
                                  className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  Rename
                                </button>
                              )}
                              {onDeleteColumnView && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteColumnView(view.id)}
                                  className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  Delete
                                </button>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  ))}
                  {onSaveColumnView && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!newViewName.trim()) return;
                        onSaveColumnView(newViewName.trim(), visibleColumns.map((c) => c.key));
                        setNewViewName('');
                      }}
                      className="pt-1.5 border-t border-[var(--border-hairline)] flex items-center gap-1"
                    >
                      <input
                        value={newViewName}
                        onChange={(e) => setNewViewName(e.target.value)}
                        placeholder="New view name..."
                        className="flex-1 min-w-0 px-2 py-1 text-[12px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                      />
                      <button
                        type="submit"
                        disabled={!newViewName.trim()}
                        className="px-2 py-1 text-[11px] rounded-[4px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                      >
                        Save view
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setColumnsMenuOpen((v) => !v);
                setViewsMenuOpen(false);
              }}
              className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] bg-[var(--bg-card)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Columns3 className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={1.5} />
              <span>Columns ({visibleColumns.length})</span>
            </button>
            {columnsMenuOpen && (
              <div className="absolute left-0 top-full mt-1 w-60 rounded-[8px] bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-[var(--shadow-overlay)] z-30 p-2 space-y-1 max-h-72 overflow-y-auto">
                <div className="flex items-center justify-between px-1.5 pb-1 border-b border-[var(--border-hairline)]">
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Show columns
                  </span>
                  {Object.keys(weightOverrides).length > 0 && (
                    <button
                      type="button"
                      onClick={() => setWeightOverrides({})}
                      className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Reset widths
                    </button>
                  )}
                </div>
                {columns.map((col) => {
                  const checked = visibleColumnKeys.includes(col.key);
                  return (
                    <label
                      key={col.key}
                      className="flex items-center gap-2 px-1.5 py-1 rounded-[4px] hover:bg-[var(--bg-subtle)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          if (checked && visibleColumns.length <= 1) return;
                          const nextSet = new Set(visibleColumnKeys);
                          if (checked) nextSet.delete(col.key);
                          else nextSet.add(col.key);
                          onChangeVisibleColumns(
                            columns
                              .map((c) => c.key)
                              .filter((k) => nextSet.has(k))
                          );
                        }}
                      />
                      <span className="truncate">{col.label}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-[6px] bg-[var(--bg-subtle)] border border-[var(--border-strong)] text-[12px]">
            <span className="font-medium text-[var(--text-primary)]">
              {selectedIds.length} selected
            </span>
            {renderBulkBarActions?.(selectedIds, () => setSelectedIds([]))}
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {flatRows.length === 0 && !groups?.length && emptyState ? (
        emptyState
      ) : (
        <>
          {/* Desktop Spreadsheet Table */}
          <div
            ref={tableContainerRef}
            onPaste={(e) => handleGridPaste(e)}
            className="hidden min-[700px]:block w-full overflow-x-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)]"
          >
            <table
              role="grid"
              className="w-full table-fixed border-collapse text-[13px] text-[var(--text-primary)]"
            >
              <thead>
                <tr className="sticky top-0 z-10 bg-[var(--bg-subtle)] border-b border-[var(--border-hairline)] text-left text-[11px] font-medium text-[var(--text-secondary)]">
                  {onReorderRow && <th className="w-7 px-1 py-2" aria-label="Reorder" />}
                  {selectable && (
                    <th className="w-8 px-2 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={
                          flatRows.length > 0 &&
                          selectedIds.length === flatRows.length
                        }
                        onChange={toggleSelectAll}
                        aria-label="Select all rows"
                      />
                    </th>
                  )}
                  {visibleColumns.map((col, colIdx) => {
                    const isFirstData = colIdx === 0 && stickyFirstColumn;
                    return (
                      <th
                        key={col.key}
                        style={{ width: `${columnWidthPercents[colIdx].toFixed(2)}%` }}
                        className={`relative px-2.5 py-2 select-none truncate border-r border-[var(--border-hairline)] last:border-r-0 ${
                          isFirstData ? 'sticky left-0 z-20 bg-[var(--bg-subtle)]' : ''
                        } ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                      >
                        <span className="truncate block">{col.label}</span>
                        {colIdx < visibleColumns.length - 1 && (
                          <span
                            role="separator"
                            aria-orientation="vertical"
                            onPointerDown={(e) => startResizeColumn(e, colIdx)}
                            title="Drag to resize column"
                            className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[var(--border-strong)]"
                          />
                        )}
                      </th>
                    );
                  })}
                  {hasActionsCol && <th className="w-9 px-1 py-2" aria-label="Row actions" />}
                </tr>
              </thead>

              <tbody>
                {resolvedGroups.map((group) => {
                  const isCollapsed = Boolean(collapsedGroups[group.id]);
                  const showGroupBanner =
                    Boolean(renderGroupHeader) || Boolean(group.title);

                  return (
                    <Fragment key={group.id}>
                      {showGroupBanner && (
                        <tr className="bg-[var(--bg-subtle)] border-b border-[var(--border-hairline)]">
                          <td colSpan={totalCols} className="px-2.5 py-1.5">
                            {renderGroupHeader ? (
                              renderGroupHeader(group, isCollapsed, () =>
                                toggleCollapseGroup(group.id)
                              )
                            ) : (
                              <button
                                type="button"
                                onClick={() => toggleCollapseGroup(group.id)}
                                className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-primary)] cursor-pointer"
                              >
                                {isCollapsed ? (
                                  <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                                )}
                                <span>{group.title}</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      )}

                      {!isCollapsed &&
                        group.rows.map((row, rowIndexInGroup) => {
                          const isSelected = selectedIds.includes(row.id);
                          const isDragging = dragRowId === row.id;
                          const isDragTarget =
                            dragOverTarget?.groupId === group.id &&
                            dragOverTarget.index === rowIndexInGroup;
                          const rowActions = getRowActions ? getRowActions(row) : [];

                          return (
                            <tr
                              key={row.id}
                              id={`bd-row-${row.id}`}
                              onDragOver={(e: DragEvent<HTMLTableRowElement>) => {
                                if (!onReorderRow || !dragRowId) return;
                                e.preventDefault();
                                setDragOverTarget({
                                  groupId: group.id,
                                  index: rowIndexInGroup,
                                });
                              }}
                              onDrop={(e: DragEvent<HTMLTableRowElement>) => {
                                if (!onReorderRow || !dragRowId) return;
                                e.preventDefault();
                                onReorderRow(dragRowId, group.id, rowIndexInGroup);
                                setDragRowId(null);
                                setDragOverTarget(null);
                              }}
                              onDragEnd={() => {
                                setDragRowId(null);
                                setDragOverTarget(null);
                              }}
                              className={`border-b border-[var(--border-hairline)] align-top transition-colors ${
                                isDragging ? 'opacity-45' : ''
                              } ${
                                isDragTarget
                                  ? 'border-t-2 border-t-[var(--accent)]'
                                  : ''
                              } hover:bg-[var(--bg-subtle)]/45`}
                            >
                              {onReorderRow && (
                                <td className="px-1 py-2 text-center text-[var(--text-muted)]">
                                  <button
                                    type="button"
                                    draggable
                                    onDragStart={(e) => {
                                      setDragRowId(row.id);
                                      e.dataTransfer.effectAllowed = 'move';
                                      e.dataTransfer.setData('text/plain', row.id);
                                    }}
                                    aria-label="Drag to reorder row"
                                    className="cursor-grab active:cursor-grabbing p-0.5 hover:text-[var(--text-primary)]"
                                  >
                                    <GripVertical className="w-3.5 h-3.5" strokeWidth={1.5} />
                                  </button>
                                </td>
                              )}

                              {selectable && (
                                <td className="px-2 py-2 text-center">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => toggleSelectRow(row.id)}
                                    aria-label={`Select row ${row.id}`}
                                  />
                                </td>
                              )}

                              {visibleColumns.map((col, colIdx) => {
                                const isFocused =
                                  focusedCell?.rowId === row.id &&
                                  focusedCell.colKey === col.key;
                                const isEditing =
                                  editingCell?.rowId === row.id &&
                                  editingCell.colKey === col.key;
                                const isFirstData = colIdx === 0 && stickyFirstColumn;

                                return (
                                  <td
                                    key={col.key}
                                    role="gridcell"
                                    tabIndex={isFocused ? 0 : -1}
                                    onClick={() => {
                                      setFocusedCell({ rowId: row.id, colKey: col.key });
                                      if (!isEditing) {
                                        beginEdit(row, col);
                                      }
                                    }}
                                    onKeyDown={(e: KeyboardEvent<HTMLTableCellElement>) => {
                                      if (isEditing) return;
                                      if (e.key === 'Enter' || e.key === 'F2') {
                                        e.preventDefault();
                                        beginEdit(row, col);
                                      } else if (e.key === 'ArrowRight') {
                                        e.preventDefault();
                                        moveFocusByDelta(0, 1);
                                      } else if (e.key === 'ArrowLeft') {
                                        e.preventDefault();
                                        moveFocusByDelta(0, -1);
                                      } else if (e.key === 'ArrowDown') {
                                        e.preventDefault();
                                        moveFocusByDelta(1, 0);
                                      } else if (e.key === 'ArrowUp') {
                                        e.preventDefault();
                                        moveFocusByDelta(-1, 0);
                                      } else if (e.key === 'Tab') {
                                        e.preventDefault();
                                        moveFocusByDelta(0, e.shiftKey ? -1 : 1);
                                      }
                                    }}
                                    className={`relative px-2.5 py-2 border-r border-[var(--border-hairline)] last:border-r-0 break-words min-w-0 ${
                                      col.align === 'right' ? 'text-right' : 'text-left'
                                    } ${
                                      isFirstData
                                        ? 'sticky left-0 z-[5] bg-[var(--bg-card)]'
                                        : ''
                                    } ${
                                      isFocused
                                        ? 'outline outline-1 -outline-offset-1 outline-[var(--accent)]'
                                        : ''
                                    } ${
                                      col.editable !== false && col.type !== 'readonly'
                                        ? 'cursor-text'
                                        : ''
                                    }`}
                                  >
                                    {isEditing ? (
                                      col.type === 'custom' && col.renderCustomEditor ? (
                                        <div onClick={(e) => e.stopPropagation()}>
                                          {col.renderCustomEditor({
                                            row,
                                            close: () => setEditingCell(null),
                                          })}
                                        </div>
                                      ) : col.type === 'select' ? (
                                        <select
                                          autoFocus
                                          value={draftValue}
                                          onChange={(e) => {
                                            const nextV = e.target.value;
                                            setDraftValue(nextV);
                                            onCommitCell(row, col.key, nextV);
                                            setEditingCell(null);
                                          }}
                                          onBlur={() => setEditingCell(null)}
                                          onKeyDown={(e) => {
                                            if (e.key === 'Escape') {
                                              e.preventDefault();
                                              setEditingCell(null);
                                            }
                                          }}
                                          className="w-full px-1.5 py-0.5 text-[12px] rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                                        >
                                          {(col.selectOptions ?? []).map((opt) => (
                                            <option key={opt.value} value={opt.value}>
                                              {opt.label}
                                            </option>
                                          ))}
                                        </select>
                                      ) : col.type === 'textarea' ? (
                                        <div className="relative" onClick={(e) => e.stopPropagation()}>
                                          <textarea
                                            autoFocus
                                            rows={2}
                                            value={draftValue}
                                            placeholder={col.placeholder}
                                            onChange={(e) => {
                                              setDraftValue(e.target.value);
                                              setDraftCursorPos(
                                                e.target.selectionStart ?? e.target.value.length
                                              );
                                            }}
                                            onSelect={(e) => {
                                              const el = e.currentTarget;
                                              setDraftCursorPos(el.selectionStart ?? el.value.length);
                                            }}
                                            onBlur={() => {
                                              // Slight delay allows mention click to commit before blur closes
                                              setTimeout(() => commitActiveEdit(), 140);
                                            }}
                                            onKeyDown={(e) => {
                                              if (e.key === 'Escape') {
                                                e.preventDefault();
                                                setEditingCell(null);
                                              } else if (e.key === 'Tab') {
                                                e.preventDefault();
                                                commitActiveEdit();
                                                moveFocusByDelta(0, e.shiftKey ? -1 : 1, true);
                                              } else if (e.key === 'Enter' && !e.shiftKey) {
                                                e.preventDefault();
                                                commitActiveEdit();
                                                moveFocusByDelta(1, 0, false);
                                              }
                                            }}
                                            className="w-full px-1.5 py-1 text-[12px] leading-snug rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)] resize-y"
                                          />
                                          {col.renderMentionDropdown &&
                                            col.renderMentionDropdown({
                                              text: draftValue,
                                              cursorPos: draftCursorPos,
                                              row,
                                              applyText: (nextText, nextCursor, extraPatch) => {
                                                setDraftValue(nextText);
                                                setDraftCursorPos(nextCursor);
                                                const mergedExtra = {
                                                  ...(draftExtraPatch ?? {}),
                                                  ...(extraPatch ?? {}),
                                                };
                                                setDraftExtraPatch(mergedExtra);
                                                onCommitCell(row, col.key, nextText, mergedExtra);
                                              },
                                            })}
                                        </div>
                                      ) : (
                                        <div className="relative" onClick={(e) => e.stopPropagation()}>
                                          <input
                                            autoFocus
                                            type={col.type === 'number' ? 'number' : 'text'}
                                            step={col.type === 'number' ? 'any' : undefined}
                                            value={draftValue}
                                            placeholder={col.placeholder}
                                            onChange={(e) => {
                                              setDraftValue(e.target.value);
                                              setDraftCursorPos(
                                                e.target.selectionStart ?? e.target.value.length
                                              );
                                            }}
                                            onBlur={() => setTimeout(() => commitActiveEdit(), 120)}
                                            onKeyDown={(e) => {
                                              if (e.key === 'Escape') {
                                                e.preventDefault();
                                                setEditingCell(null);
                                              } else if (e.key === 'Enter') {
                                                e.preventDefault();
                                                commitActiveEdit();
                                                moveFocusByDelta(1, 0, false);
                                              } else if (e.key === 'Tab') {
                                                e.preventDefault();
                                                commitActiveEdit();
                                                moveFocusByDelta(0, e.shiftKey ? -1 : 1, true);
                                              }
                                            }}
                                            className="w-full px-1.5 py-0.5 text-[12px] rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                                          />
                                        </div>
                                      )
                                    ) : col.formatDisplay ? (
                                      col.formatDisplay(row)
                                    ) : (
                                      <span className="block whitespace-pre-wrap break-words text-[12.5px] leading-snug">
                                        {String(col.getValue(row) ?? '').trim() ? (
                                          String(col.getValue(row))
                                        ) : (
                                          <span className="text-[var(--text-muted)]">—</span>
                                        )}
                                      </span>
                                    )}
                                  </td>
                                );
                              })}

                              {hasActionsCol && (
                                <td className="px-1 py-2 text-center relative">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setOpenMenuRowId((prev) =>
                                        prev === row.id ? null : row.id
                                      );
                                    }}
                                    aria-label="Row actions"
                                    className="p-1 rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                                  >
                                    <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.5} />
                                  </button>
                                  {openMenuRowId === row.id && rowActions.length > 0 && (
                                    <div
                                      onClick={(e) => e.stopPropagation()}
                                      className="absolute right-2 top-8 w-44 rounded-[6px] bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-[var(--shadow-overlay)] z-30 py-1 text-left"
                                    >
                                      {rowActions.map((act) => {
                                        const isDisabled = act.disabled
                                          ? act.disabled(row)
                                          : false;
                                        return (
                                          <button
                                            key={act.id}
                                            type="button"
                                            disabled={isDisabled}
                                            onClick={() => {
                                              setOpenMenuRowId(null);
                                              act.onSelect(row);
                                            }}
                                            className="w-full text-left px-3 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
                                          >
                                            {act.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })}

                      {!isCollapsed && onAddRowToGroup && (
                        <tr className="border-b border-[var(--border-hairline)] last:border-b-0">
                          <td colSpan={totalCols} className="px-2.5 py-1.5">
                            <button
                              type="button"
                              onClick={() => onAddRowToGroup(group.id)}
                              className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                              <span>{addRowLabel}</span>
                            </button>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>

              {renderFooter && (
                <tfoot>
                  <tr className="bg-[var(--bg-subtle)] border-t border-[var(--border-hairline)] text-[12px] text-[var(--text-secondary)]">
                    <td colSpan={totalCols} className="px-3 py-2">
                      {renderFooter(flatRows)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          {/* Mobile Stacked Cards (<700px) */}
          <div className="min-[700px]:hidden space-y-4">
            {resolvedGroups.map((group) => {
              const isCollapsed = Boolean(collapsedGroups[group.id]);
              return (
                <div key={group.id} className="space-y-2.5">
                  {(renderGroupHeader || group.title) && (
                    <div className="px-3 py-2 rounded-[6px] bg-[var(--bg-subtle)] border border-[var(--border-hairline)]">
                      {renderGroupHeader ? (
                        renderGroupHeader(group, isCollapsed, () =>
                          toggleCollapseGroup(group.id)
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={() => toggleCollapseGroup(group.id)}
                          className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-primary)] w-full text-left cursor-pointer"
                        >
                          {isCollapsed ? (
                            <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                          )}
                          <span>{group.title}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {!isCollapsed &&
                    group.rows.map((row, rowIndexInGroup) => {
                      const rowActions = getRowActions ? getRowActions(row) : [];
                      return (
                        <div
                          key={row.id}
                          className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 space-y-2.5"
                        >
                          {visibleColumns.map((col) => {
                            const isEditing =
                              editingCell?.rowId === row.id &&
                              editingCell.colKey === col.key;
                            return (
                              <div key={col.key} className="space-y-1">
                                <div className="text-[11px] font-medium text-[var(--text-muted)]">
                                  {col.label}
                                </div>
                                {isEditing ? (
                                  col.type === 'custom' && col.renderCustomEditor ? (
                                    <div>
                                      {col.renderCustomEditor({
                                        row,
                                        close: () => setEditingCell(null),
                                      })}
                                    </div>
                                  ) : col.type === 'select' ? (
                                    <select
                                      autoFocus
                                      value={draftValue}
                                      onChange={(e) => {
                                        onCommitCell(row, col.key, e.target.value);
                                        setEditingCell(null);
                                      }}
                                      onBlur={() => setEditingCell(null)}
                                      className="w-full px-2 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                                    >
                                      {(col.selectOptions ?? []).map((opt) => (
                                        <option key={opt.value} value={opt.value}>
                                          {opt.label}
                                        </option>
                                      ))}
                                    </select>
                                  ) : col.type === 'textarea' ? (
                                    <div className="space-y-1">
                                      <textarea
                                        autoFocus
                                        rows={2}
                                        value={draftValue}
                                        onChange={(e) => {
                                          setDraftValue(e.target.value);
                                          setDraftCursorPos(
                                            e.target.selectionStart ?? e.target.value.length
                                          );
                                        }}
                                        className="w-full px-2 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                                      />
                                      <div className="flex items-center gap-2">
                                        <button
                                          type="button"
                                          onClick={() => commitActiveEdit()}
                                          className="px-2 py-1 text-[11px] rounded-[4px] border border-[var(--border-strong)] text-[var(--text-primary)] cursor-pointer"
                                        >
                                          Done
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setEditingCell(null)}
                                          className="px-2 py-1 text-[11px] text-[var(--text-secondary)] cursor-pointer"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        autoFocus
                                        type={col.type === 'number' ? 'number' : 'text'}
                                        step={col.type === 'number' ? 'any' : undefined}
                                        value={draftValue}
                                        onChange={(e) => setDraftValue(e.target.value)}
                                        className="flex-1 min-w-0 px-2 py-1.5 text-[13px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => commitActiveEdit()}
                                        className="px-2 py-1 text-[11px] rounded-[4px] border border-[var(--border-strong)] text-[var(--text-primary)] cursor-pointer"
                                      >
                                        Save
                                      </button>
                                    </div>
                                  )
                                ) : (
                                  <div
                                    onClick={() => beginEdit(row, col)}
                                    className="text-[13px] text-[var(--text-primary)] py-0.5"
                                  >
                                    {col.formatDisplay ? (
                                      col.formatDisplay(row)
                                    ) : String(col.getValue(row) ?? '').trim() ? (
                                      String(col.getValue(row))
                                    ) : (
                                      <span className="text-[var(--text-muted)]">—</span>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}

                          {(onReorderRow || rowActions.length > 0) && (
                            <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              {onReorderRow && (
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={rowIndexInGroup <= 0}
                                    onClick={() =>
                                      onReorderRow(row.id, group.id, rowIndexInGroup - 1)
                                    }
                                    className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] text-[var(--text-secondary)] disabled:opacity-35 cursor-pointer"
                                  >
                                    Move up
                                  </button>
                                  <button
                                    type="button"
                                    disabled={rowIndexInGroup >= group.rows.length - 1}
                                    onClick={() =>
                                      onReorderRow(row.id, group.id, rowIndexInGroup + 1)
                                    }
                                    className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] text-[var(--text-secondary)] disabled:opacity-35 cursor-pointer"
                                  >
                                    Move down
                                  </button>
                                </div>
                              )}
                              {rowActions.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {rowActions.map((act) => (
                                    <button
                                      key={act.id}
                                      type="button"
                                      disabled={act.disabled ? act.disabled(row) : false}
                                      onClick={() => act.onSelect(row)}
                                      className="px-2 py-1 rounded-[4px] border border-[var(--border-hairline)] text-[var(--text-secondary)] disabled:opacity-35 cursor-pointer"
                                    >
                                      {act.label}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}

                  {!isCollapsed && onAddRowToGroup && (
                    <button
                      type="button"
                      onClick={() => onAddRowToGroup(group.id)}
                      className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-1 py-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>{addRowLabel}</span>
                    </button>
                  )}
                </div>
              );
            })}
            {renderFooter && (
              <div className="px-3 py-2 rounded-[6px] bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-secondary)]">
                {renderFooter(flatRows)}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
