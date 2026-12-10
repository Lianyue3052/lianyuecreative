import {
  AlertCircle,
  BarChart2,
  Book,
  BookMarked,
  BookOpen,
  CalendarDays,
  CalendarRange,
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
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Scale,
  ScrollText,
  Settings,
  SlidersHorizontal,
  Sun,
  Table2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  getVisibleGroupedRooms,
  getVisiblePinnedRooms,
} from '../data/presets.ts';
import type { RoomGroupId, RoomView, SidebarGroupId } from '../types/theme.ts';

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

interface SidebarProps {
  activeView: RoomView;
  collapsed: boolean;
  resolvedThemeId: 'paper' | 'ink';
  editorialSerif: boolean;
  studyDueCount?: number;
  collapsedGroups?: SidebarGroupId[];
  pinnedRooms?: RoomView[];
  hiddenRooms?: RoomView[];
  roomOrderByGroup?: Partial<Record<RoomGroupId, RoomView[]>>;
  onSelectView: (view: RoomView) => void;
  onToggleCollapse: () => void;
  onToggleGroupCollapse: (group: SidebarGroupId) => void;
  onTogglePinRoom: (roomId: RoomView) => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
}

export function Sidebar({
  activeView,
  collapsed,
  resolvedThemeId,
  editorialSerif,
  studyDueCount = 0,
  collapsedGroups = [],
  pinnedRooms = [],
  hiddenRooms = [],
  roomOrderByGroup = {},
  onSelectView,
  onToggleCollapse,
  onToggleGroupCollapse,
  onTogglePinRoom,
  onOpenSettings,
  onToggleTheme,
}: SidebarProps) {
  const isBoardRoom = activeView === 'board' || activeView === 'list';

  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickKeyRef = useRef<string | null>(null);
  const navRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!openMenuKey) return;
    const onPointerDownOutside = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-room-menu]')) return;
      setOpenMenuKey(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuKey(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDownOutside);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDownOutside);
      window.removeEventListener('keydown', onKeyDown);
    };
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

  const pinnedSet = new Set<RoomView>(pinnedRooms);
  const collapsedSet = new Set<SidebarGroupId>(collapsedGroups);
  const visiblePinned = getVisiblePinnedRooms({ pinnedRooms, hiddenRooms });
  const visibleGroups = getVisibleGroupedRooms({ hiddenRooms, roomOrderByGroup });

  const sections: {
    id: SidebarGroupId;
    label: string;
    items: { id: RoomView; label: string; active: boolean }[];
  }[] = [
    ...(visiblePinned.length > 0
      ? [
          {
            id: 'Pinned' as const,
            label: 'Pinned',
            items: visiblePinned.map((r) => ({
              id: r.id,
              label: r.label,
              active: r.id === 'board' ? isBoardRoom : activeView === r.id,
            })),
          },
        ]
      : []),
    ...visibleGroups.map((g) => ({
      id: g.group as SidebarGroupId,
      label: g.group,
      items: g.rooms.map((r) => ({
        id: r.id,
        label: r.label,
        active: r.id === 'board' ? isBoardRoom : activeView === r.id,
      })),
    })),
  ];

  const themeText = resolvedThemeId === 'ink' ? 'Theme: Ink' : 'Theme: Paper';

  const renderRoomRow = (
    sectionId: SidebarGroupId,
    item: { id: RoomView; label: string; active: boolean }
  ) => {
    const Icon = ROOM_ICON_MAP[item.id];
    const badgeCount = item.id === 'study' && studyDueCount > 0 ? studyDueCount : 0;
    const menuKey = `${sectionId}:${item.id}`;
    const isMenuOpen = openMenuKey === menuKey;
    const isPinned = pinnedSet.has(item.id);

    return (
      <div
        key={menuKey}
        className="relative group"
        data-room-menu={isMenuOpen ? 'open' : undefined}
      >
        <div
          className={`relative w-full h-9 flex items-center transition-colors ${
            collapsed ? 'justify-center px-0' : 'pr-2'
          }`}
        >
          {item.active && (
            <span
              aria-hidden="true"
              className="absolute left-0 top-1.5 bottom-1.5 w-[2px]"
              style={{ backgroundColor: 'var(--accent)' }}
            />
          )}

          <button
            type="button"
            onPointerDown={(e) => {
              if (collapsed || e.button !== 0) return;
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
              onSelectView(item.id);
            }}
            aria-current={item.active ? 'page' : undefined}
            title={
              collapsed
                ? badgeCount > 0
                  ? `${item.label} (${badgeCount} due)`
                  : item.label
                : undefined
            }
            className={`flex-1 min-w-0 h-9 flex items-center text-[14px] transition-colors cursor-pointer ${
              collapsed ? 'justify-center px-0' : 'gap-2.5 pl-4 pr-1 text-left'
            } ${
              item.active
                ? 'font-medium text-[var(--text-primary)]'
                : 'font-normal text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Icon className="w-4 h-4 shrink-0" strokeWidth={1.5} />
            {!collapsed && <span className="truncate flex-1">{item.label}</span>}
            {!collapsed && badgeCount > 0 && (
              <span className="text-[12px] text-[var(--text-muted)] tabular-nums shrink-0">
                {badgeCount}
              </span>
            )}
          </button>

          {!collapsed && (
            <button
              type="button"
              data-room-menu
              aria-label={`${item.label} options`}
              aria-expanded={isMenuOpen}
              onClick={(e) => {
                e.stopPropagation();
                setOpenMenuKey((prev) => (prev === menuKey ? null : menuKey));
              }}
              className={`px-1.5 h-6 rounded-[4px] text-[12px] leading-none text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-opacity cursor-pointer shrink-0 ${
                isMenuOpen
                  ? 'opacity-100 text-[var(--text-primary)]'
                  : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
              }`}
            >
              ···
            </button>
          )}
        </div>

        {!collapsed && isMenuOpen && (
          <div
            data-room-menu
            role="menu"
            className="absolute right-2 top-8 z-30 min-w-[96px] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] py-1 text-[12px]"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onTogglePinRoom(item.id);
                setOpenMenuKey(null);
              }}
              className="w-full text-left px-3 py-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              {isPinned ? 'Unpin' : 'Pin'}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      aria-label="Workspace navigation"
      className={`hidden min-[700px]:flex flex-col shrink-0 sticky top-0 h-[100dvh] bg-[var(--bg-page)] border-r border-[var(--border-hairline)] transition-[width] duration-150 ease-out select-none z-20 ${
        collapsed ? 'w-[56px]' : 'w-[220px]'
      }`}
    >
      {/* Top Wordmark / Collapse Toggle */}
      <div
        className={`h-14 shrink-0 flex items-center border-b border-[var(--border-hairline)] ${
          collapsed ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        {!collapsed && (
          <a
            href="#/board"
            onClick={(e) => {
              e.preventDefault();
              onSelectView('board');
            }}
            className={`truncate text-[var(--text-primary)] ${
              editorialSerif
                ? 'font-serif-editorial text-[20px] leading-none'
                : 'text-[16px] font-medium tracking-tight'
            }`}
          >
            Atelier Board
          </a>
        )}
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="p-1.5 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer shrink-0"
        >
          {collapsed ? (
            <PanelLeftOpen className="w-4 h-4" strokeWidth={1.5} />
          ) : (
            <PanelLeftClose className="w-4 h-4" strokeWidth={1.5} />
          )}
        </button>
      </div>

      {/* Navigation Groups */}
      <nav
        ref={navRef}
        className="flex-1 py-4 overflow-y-auto sidebar-scroll space-y-4"
      >
        {sections.map((section) => {
          const isGroupCollapsed = !collapsed && collapsedSet.has(section.id);
          return (
            <div key={section.id}>
              {!collapsed && (
                <button
                  type="button"
                  aria-expanded={!isGroupCollapsed}
                  onClick={() => onToggleGroupCollapse(section.id)}
                  className="w-full px-4 pb-1.5 flex items-center justify-between text-left text-[11px] font-medium tracking-wide text-[var(--text-muted)] hover:text-[var(--text-secondary)] transition-colors cursor-pointer"
                >
                  <span>{section.label}</span>
                  {isGroupCollapsed && (
                    <span className="tabular-nums text-[11px] text-[var(--text-muted)]">
                      {section.items.length}
                    </span>
                  )}
                </button>
              )}
              {!isGroupCollapsed && (
                <div className="space-y-0.5">
                  {section.items.map((item) => renderRoomRow(section.id, item))}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Footer: Settings + Theme toggle pinned at bottom */}
      <div className="shrink-0 py-3 border-t border-[var(--border-hairline)] space-y-0.5">
        <button
          type="button"
          onClick={onOpenSettings}
          title={collapsed ? 'Settings' : undefined}
          className={`w-full h-9 flex items-center text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer ${
            collapsed ? 'justify-center px-0' : 'gap-2.5 px-4 text-left'
          }`}
        >
          <Settings className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          {!collapsed && <span className="truncate">Settings</span>}
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          title={collapsed ? themeText : 'Switch Paper / Ink theme'}
          className={`w-full h-9 flex items-center text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer ${
            collapsed ? 'justify-center px-0' : 'gap-2.5 px-4 text-left'
          }`}
        >
          {resolvedThemeId === 'ink' ? (
            <Moon className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          ) : (
            <Sun className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          )}
          {!collapsed && <span className="truncate">{themeText}</span>}
        </button>
      </div>
    </aside>
  );
}
