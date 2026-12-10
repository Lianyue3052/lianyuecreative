import {
  AlertCircle,
  BarChart2,
  Book,
  BookMarked,
  BookOpen,
  CalendarDays,
  CalendarRange,
  Check,
  CheckCircle2,
  Clapperboard,
  Compass,
  Feather,
  FilePenLine,
  FileText,
  Film,
  Image as ImageIcon,
  LayoutGrid,
  Lightbulb,
  Menu,
  Moon,
  Plus,
  Scale,
  ScrollText,
  Settings,
  SlidersHorizontal,
  Sun,
  Table2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  getVisibleGroupedRooms,
  getVisiblePinnedRooms,
  getWorkspaceRoomMeta,
  type WorkspaceRoomMeta,
} from '../data/presets.ts';
import type { RoomGroupId, RoomView } from '../types/theme.ts';

const ROOM_ICON_MAP: Record<RoomView, typeof LayoutGrid> = {
  ideas: Lightbulb,
  notes: FilePenLine,
  moodboards: ImageIcon,
  prompts: FileText,
  decisions: Scale,
  journal: Book,
  screenplay: Feather,
  pipelines: Film,
  shots: Clapperboard,
  breakdown: Table2,
  bible: BookMarked,
  recipes: ScrollText,
  failures: AlertCircle,
  today: Sun,
  week: CalendarDays,
  board: LayoutGrid,
  list: LayoutGrid,
  timeline: CalendarRange,
  automations: SlidersHorizontal,
  roadmaps: Compass,
  study: BookOpen,
  overview: BarChart2,
  habits: CheckCircle2,
};

interface MobileBottomBarProps {
  activeView: RoomView;
  resolvedThemeId: 'paper' | 'ink';
  studyDueCount?: number;
  pinnedRooms?: RoomView[];
  hiddenRooms?: RoomView[];
  roomOrderByGroup?: Partial<Record<RoomGroupId, RoomView[]>>;
  onSelectView: (view: RoomView) => void;
  onTogglePinRoom: (roomId: RoomView) => void;
  onOpenQuickCapture: () => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
}

export function MobileBottomBar({
  activeView,
  resolvedThemeId,
  studyDueCount = 0,
  pinnedRooms = [],
  hiddenRooms = [],
  roomOrderByGroup = {},
  onSelectView,
  onTogglePinRoom,
  onOpenQuickCapture,
  onOpenSettings,
  onToggleTheme,
}: MobileBottomBarProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!openMenuKey) return;
    const onPointerDownOutside = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-mobile-room-menu]')) return;
      setOpenMenuKey(null);
    };
    window.addEventListener('pointerdown', onPointerDownOutside);
    return () => window.removeEventListener('pointerdown', onPointerDownOutside);
  }, [openMenuKey]);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pointerStartRef.current = null;
  };

  const isBoardRoom = activeView === 'board' || activeView === 'list';
  const pinnedSet = new Set<RoomView>(pinnedRooms);
  const visiblePinned = getVisiblePinnedRooms({ pinnedRooms, hiddenRooms });
  const visibleGroups = getVisibleGroupedRooms({ hiddenRooms, roomOrderByGroup });
  const allVisibleRooms = visibleGroups.flatMap((g) => g.rooms);

  // Bottom bar uses pinned rooms first (up to 3 slots), falling back to Board when < 2 pinned
  const bottomBarRooms: WorkspaceRoomMeta[] = [];
  for (const room of visiblePinned.slice(0, 3)) {
    bottomBarRooms.push(room);
  }
  if (bottomBarRooms.length === 0) {
    const boardMeta = getWorkspaceRoomMeta('board');
    const isBoardVisible = allVisibleRooms.some((r) => r.id === 'board');
    if (isBoardVisible && boardMeta) {
      bottomBarRooms.push(boardMeta);
    } else if (allVisibleRooms[0]) {
      bottomBarRooms.push(allVisibleRooms[0]);
    }
  } else if (bottomBarRooms.length === 1) {
    const isBoardVisible = allVisibleRooms.some((r) => r.id === 'board');
    const boardMeta = getWorkspaceRoomMeta('board');
    if (
      isBoardVisible &&
      boardMeta &&
      bottomBarRooms[0].id !== 'board'
    ) {
      bottomBarRooms.push(boardMeta);
    }
  }

  const isRoomActive = (roomId: RoomView) =>
    roomId === 'board' ? isBoardRoom : activeView === roomId;

  const activeIsInBottomBar = bottomBarRooms.some((r) => isRoomActive(r.id));
  const totalCols = bottomBarRooms.length + 2;
  const gridColsClass =
    totalCols === 2
      ? 'grid-cols-2'
      : totalCols === 3
      ? 'grid-cols-3'
      : totalCols === 4
      ? 'grid-cols-4'
      : 'grid-cols-5';

  const themeText = resolvedThemeId === 'ink' ? 'Theme: Ink' : 'Theme: Paper';

  const sections: { id: string; label: string; rooms: WorkspaceRoomMeta[] }[] = [
    ...(visiblePinned.length > 0
      ? [{ id: 'Pinned', label: 'Pinned', rooms: visiblePinned }]
      : []),
    ...visibleGroups.map((g) => ({
      id: g.group,
      label: g.group,
      rooms: g.rooms,
    })),
  ];

  return (
    <>
      <nav
        aria-label="Mobile navigation"
        className="min-[700px]:hidden fixed bottom-0 left-0 right-0 z-30 bg-[var(--bg-page)] border-t border-[var(--border-hairline)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className={`h-14 px-2 grid ${gridColsClass} items-center gap-0.5`}>
          {bottomBarRooms.map((room) => {
            const Icon = ROOM_ICON_MAP[room.id];
            const active = isRoomActive(room.id);
            return (
              <button
                key={room.id}
                type="button"
                data-tap-target
                onClick={() => {
                  setMoreOpen(false);
                  onSelectView(room.id);
                }}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[44px] min-w-0 px-1 flex flex-col items-center justify-center gap-0.5 text-[11px] cursor-pointer ${
                  active
                    ? 'font-medium text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                <span className="truncate max-w-full">{room.label}</span>
              </button>
            );
          })}

          <div className="flex items-center justify-center">
            <button
              type="button"
              data-tap-target
              onClick={() => {
                setMoreOpen(false);
                onOpenQuickCapture();
              }}
              aria-label="Quick capture"
              className="min-h-[44px] min-w-[44px] px-3 rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)] inline-flex items-center justify-center cursor-pointer"
            >
              <Plus className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>

          <button
            type="button"
            data-tap-target
            onClick={() => setMoreOpen(true)}
            aria-expanded={moreOpen}
            className={`min-h-[44px] min-w-0 px-1 flex flex-col items-center justify-center gap-0.5 text-[11px] cursor-pointer ${
              moreOpen || !activeIsInBottomBar
                ? 'font-medium text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Menu className="w-4 h-4 shrink-0" strokeWidth={1.5} />
            <span>More</span>
          </button>
        </div>
      </nav>

      {/* Full-screen More overlay listing rooms & settings */}
      {moreOpen && (
        <div
          role="dialog"
          aria-label="Workspace rooms and settings"
          className="min-[700px]:hidden fixed inset-0 z-50 bg-[var(--bg-page)] flex flex-col safe-area-shell"
        >
          <div className="h-14 px-4 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <span className="text-[16px] font-medium text-[var(--text-primary)]">
              Rooms and settings
            </span>
            <button
              type="button"
              data-tap-target
              onClick={() => {
                setOpenMenuKey(null);
                setMoreOpen(false);
              }}
              aria-label="Close menu"
              className="p-2 -mr-2 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-6">
            {sections.map((section) => (
              <div key={section.id}>
                <div className="pb-2 text-[12px] text-[var(--text-muted)]">
                  {section.label}
                </div>
                <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                  {section.rooms.map((room) => {
                    const Icon = ROOM_ICON_MAP[room.id];
                    const active = isRoomActive(room.id);
                    const badgeCount =
                      room.id === 'study' && studyDueCount > 0 ? studyDueCount : 0;
                    const menuKey = `${section.id}:${room.id}`;
                    const isMenuOpen = openMenuKey === menuKey;
                    const isPinned = pinnedSet.has(room.id);

                    return (
                      <div
                        key={menuKey}
                        className="relative flex items-center gap-1"
                        data-mobile-room-menu={isMenuOpen ? 'open' : undefined}
                      >
                        <button
                          type="button"
                          data-tap-target
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            clearLongPress();
                            pointerStartRef.current = { x: e.clientX, y: e.clientY };
                            longPressTimerRef.current = window.setTimeout(() => {
                              longPressTimerRef.current = null;
                              suppressClickKeyRef.current = menuKey;
                              setOpenMenuKey(menuKey);
                            }, 450);
                          }}
                          onPointerMove={(e) => {
                            if (!pointerStartRef.current) return;
                            const dx = e.clientX - pointerStartRef.current.x;
                            const dy = e.clientY - pointerStartRef.current.y;
                            if (Math.hypot(dx, dy) > 8) {
                              clearLongPress();
                            }
                          }}
                          onPointerUp={clearLongPress}
                          onPointerCancel={clearLongPress}
                          onClick={() => {
                            if (suppressClickKeyRef.current === menuKey) {
                              suppressClickKeyRef.current = null;
                              return;
                            }
                            setOpenMenuKey(null);
                            onSelectView(room.id);
                            setMoreOpen(false);
                          }}
                          className="flex-1 min-w-0 min-h-[44px] py-3 flex items-center justify-between text-[15px] text-[var(--text-primary)] cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-3 min-w-0">
                            <Icon
                              className="w-4 h-4 text-[var(--text-secondary)] shrink-0"
                              strokeWidth={1.5}
                            />
                            <span className="truncate">{room.label}</span>
                          </span>
                          <span className="inline-flex items-center gap-2 shrink-0">
                            {badgeCount > 0 && (
                              <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                                {badgeCount} due
                              </span>
                            )}
                            {active && <Check className="w-4 h-4" strokeWidth={1.5} />}
                          </span>
                        </button>

                        <button
                          type="button"
                          data-tap-target
                          data-mobile-room-menu
                          aria-label={`${room.label} options`}
                          aria-expanded={isMenuOpen}
                          onClick={() =>
                            setOpenMenuKey((prev) =>
                              prev === menuKey ? null : menuKey
                            )
                          }
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[13px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                        >
                          ···
                        </button>

                        {isMenuOpen && (
                          <div
                            data-mobile-room-menu
                            role="menu"
                            className="absolute right-1 top-11 z-30 min-w-[96px] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[13px]"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                onTogglePinRoom(room.id);
                                setOpenMenuKey(null);
                              }}
                              className="w-full text-left px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                            >
                              {isPinned ? 'Unpin' : 'Pin'}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
              <button
                type="button"
                data-tap-target
                onClick={() => {
                  setOpenMenuKey(null);
                  setMoreOpen(false);
                  onOpenSettings();
                }}
                className="w-full min-h-[44px] py-3 flex items-center gap-3 text-[15px] text-[var(--text-primary)] cursor-pointer"
              >
                <Settings
                  className="w-4 h-4 text-[var(--text-secondary)] shrink-0"
                  strokeWidth={1.5}
                />
                <span>Settings</span>
              </button>

              <button
                type="button"
                data-tap-target
                onClick={onToggleTheme}
                className="w-full min-h-[44px] py-3 flex items-center gap-3 text-[15px] text-[var(--text-primary)] cursor-pointer"
              >
                {resolvedThemeId === 'ink' ? (
                  <Moon
                    className="w-4 h-4 text-[var(--text-secondary)] shrink-0"
                    strokeWidth={1.5}
                  />
                ) : (
                  <Sun
                    className="w-4 h-4 text-[var(--text-secondary)] shrink-0"
                    strokeWidth={1.5}
                  />
                )}
                <span>{themeText}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
