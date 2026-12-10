import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  BarChart2,
  Book,
  BookMarked,
  BookOpen,
  Calendar,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  Clapperboard,
  Compass,
  Feather,
  FilePenLine,
  FileText,
  Film,
  Home,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Lightbulb,
  List as ListIcon,
  Lock,
  Plus,
  Redo2,
  Scale,
  ScrollText,
  Search,
  SlidersHorizontal,
  Sun,
  Table2,
  Undo2,
} from 'lucide-react';
import type { BoardState, CardTemplate, Task } from '../types/kanban.ts';
import type { RoomView, WorkspaceMode } from '../types/theme.ts';
import type { CardItemData, WorkspaceItem } from '../types/workspace.ts';
import {
  getJournalEntryDisplayTitle,
  isJournalEntryItem,
} from '../utils/journalHelpers.ts';
import { parseQuickAddPhrase } from '../utils/taskHelpers.ts';
import { searchAllItems } from '../utils/workspaceData.ts';

interface CommandPaletteProps {
  open: boolean;
  board: BoardState;
  allItems?: WorkspaceItem[];
  modes?: WorkspaceMode[];
  canUndo: boolean;
  canRedo: boolean;
  onClose: () => void;
  onSwitchView: (view: RoomView) => void;
  onApplyMode?: (modeId: string) => void;
  onOpenBoardConfig?: () => void;
  onSelectTask: (task: Task) => void;
  onSelectItem?: (item: WorkspaceItem) => void;
  onQuickCreateTask: (phrase: string) => void;
  onMoveTask: (taskId: string, toColumnId: string) => void;
  onOpenNewTaskModal: () => void;
  onOpenTemplatePicker?: () => void;
  onCreateFromTemplate?: (template: CardTemplate) => void;
  onOpenNewNote?: () => void;
  onOpenNewMoodboard?: () => void;
  onOpenNewPrompt?: () => void;
  onOpenNewDecision?: () => void;
  onOpenNewHabit?: () => void;
  onOpenNewProject?: () => void;
  onOpenNewSubject?: () => void;
  onOpenNewProduction?: () => void;
  onOpenNewShot?: () => void;
  onOpenNewProp?: () => void;
  onOpenNewCharacter?: () => void;
  onOpenNewLocation?: () => void;
  onOpenNewLook?: () => void;
  onOpenNewRecipe?: () => void;
  onOpenNewFailure?: () => void;
  onOpenNewDream?: () => void;
  onOpenNewDailyReflection?: () => void;
  onOpenNewScreenplay?: () => void;
  onLockJournal?: () => void;
  journalLocked?: boolean;
  onOpenStudyReview?: () => void;
  onOpenSkillLibrary?: () => void;
  onOpenWeeklyReview: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleTheme: () => void;
}

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

export function CommandPalette({
  open,
  board,
  allItems,
  modes = [],
  canUndo,
  canRedo,
  onClose,
  onSwitchView,
  onApplyMode,
  onOpenBoardConfig,
  onSelectTask,
  onSelectItem,
  onQuickCreateTask,
  onMoveTask,
  onOpenNewTaskModal,
  onOpenTemplatePicker,
  onCreateFromTemplate,
  onOpenNewNote,
  onOpenNewMoodboard,
  onOpenNewPrompt,
  onOpenNewDecision,
  onOpenNewHabit,
  onOpenNewProject,
  onOpenNewSubject,
  onOpenNewProduction,
  onOpenNewShot,
  onOpenNewProp,
  onOpenNewCharacter,
  onOpenNewLocation,
  onOpenNewLook,
  onOpenNewRecipe,
  onOpenNewFailure,
  onOpenNewDream,
  onOpenNewDailyReflection,
  onOpenNewScreenplay,
  onLockJournal,
  journalLocked = false,
  onOpenStudyReview,
  onOpenSkillLibrary,
  onOpenWeeklyReview,
  onUndo,
  onRedo,
  onToggleTheme,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim();
    const lower = q.toLowerCase();
    const list: PaletteItem[] = [];

    if (q.length > 0) {
      const parsed = parseQuickAddPhrase(q, board.tags);
      list.push({
        id: 'quick-create',
        group: 'Create',
        label: `New card "${parsed.title || q}"`,
        hint: `${parsed.priority} · ${parsed.dueDate}`,
        icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onQuickCreateTask(q);
          onClose();
        },
      });
    }

    const actions: PaletteItem[] = [
      {
        id: 'new-task',
        group: 'Actions',
        label: 'New card',
        hint: 'N',
        icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onClose();
          onOpenNewTaskModal();
        },
      },
      ...(onOpenTemplatePicker
        ? [
            {
              id: 'new-from-template',
              group: 'Actions',
              label: 'New from template',
              icon: <FileText className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenTemplatePicker();
              },
            },
          ]
        : []),
      ...(onCreateFromTemplate
        ? (board.cardTemplates ?? []).map((tpl) => ({
            id: `tpl-${tpl.id}`,
            group: 'Templates',
            label: `New from template: ${tpl.name}`,
            hint: `${tpl.checklist.length} steps`,
            icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
            run: () => {
              onClose();
              onCreateFromTemplate(tpl);
            },
          }))
        : []),
      ...(onOpenNewNote
        ? [
            {
              id: 'new-note',
              group: 'Actions',
              label: 'New note',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewNote();
              },
            },
          ]
        : []),
      ...(onOpenNewMoodboard
        ? [
            {
              id: 'new-moodboard',
              group: 'Actions',
              label: 'New canvas',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewMoodboard();
              },
            },
          ]
        : []),
      ...(onOpenNewPrompt
        ? [
            {
              id: 'new-prompt',
              group: 'Actions',
              label: 'New prompt',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewPrompt();
              },
            },
          ]
        : []),
      ...(onOpenNewDecision
        ? [
            {
              id: 'new-decision',
              group: 'Actions',
              label: 'New decision',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewDecision();
              },
            },
          ]
        : []),
      ...(onOpenNewHabit
        ? [
            {
              id: 'new-habit',
              group: 'Actions',
              label: 'New habit',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewHabit();
              },
            },
          ]
        : []),
      ...(onOpenNewProject
        ? [
            {
              id: 'new-project',
              group: 'Actions',
              label: 'New project',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewProject();
              },
            },
          ]
        : []),
      ...(onOpenNewSubject
        ? [
            {
              id: 'new-subject',
              group: 'Actions',
              label: 'New subject',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewSubject();
              },
            },
          ]
        : []),
      ...(onOpenNewProduction
        ? [
            {
              id: 'new-production',
              group: 'Actions',
              label: 'New production',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewProduction();
              },
            },
          ]
        : []),
      ...(onOpenNewShot
        ? [
            {
              id: 'new-shot',
              group: 'Actions',
              label: 'New shot',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewShot();
              },
            },
          ]
        : []),
      ...(onOpenNewProp
        ? [
            {
              id: 'new-prop',
              group: 'Actions',
              label: 'New prop (Breakdown)',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewProp();
              },
            },
          ]
        : []),
      ...(onOpenNewCharacter
        ? [
            {
              id: 'new-character',
              group: 'Actions',
              label: 'New character (Bible)',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewCharacter();
              },
            },
          ]
        : []),
      ...(onOpenNewLocation
        ? [
            {
              id: 'new-location',
              group: 'Actions',
              label: 'New location (Bible)',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewLocation();
              },
            },
          ]
        : []),
      ...(onOpenNewLook
        ? [
            {
              id: 'new-look',
              group: 'Actions',
              label: 'New look (Bible)',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewLook();
              },
            },
          ]
        : []),
      ...(onOpenNewRecipe
        ? [
            {
              id: 'new-recipe',
              group: 'Actions',
              label: 'New recipe (Recipes)',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewRecipe();
              },
            },
          ]
        : []),
      ...(onOpenNewFailure
        ? [
            {
              id: 'new-failure',
              group: 'Actions',
              label: 'New failure (Failures)',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewFailure();
              },
            },
          ]
        : []),
      ...(onOpenNewDream
        ? [
            {
              id: 'new-dream',
              group: 'Actions',
              label: 'New dream (Journal)',
              hint: 'D',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewDream();
              },
            },
          ]
        : []),
      ...(onOpenNewDailyReflection
        ? [
            {
              id: 'new-daily-reflection',
              group: 'Actions',
              label: 'New daily reflection (Journal)',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewDailyReflection();
              },
            },
          ]
        : []),
      ...(onOpenNewScreenplay
        ? [
            {
              id: 'new-screenplay',
              group: 'Actions',
              label: 'New screenplay',
              icon: <Plus className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenNewScreenplay();
              },
            },
          ]
        : []),
      ...(onLockJournal && !journalLocked
        ? [
            {
              id: 'lock-journal',
              group: 'Actions',
              label: 'Lock journal',
              hint: 'Ctrl/Cmd+L',
              icon: <Lock className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onLockJournal();
              },
            },
          ]
        : []),
      {
        id: 'view-ideas',
        group: 'Views',
        label: 'Open Ideas',
        icon: <Lightbulb className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('ideas');
          onClose();
        },
      },
      {
        id: 'view-notes',
        group: 'Views',
        label: 'Open Notes',
        icon: <FilePenLine className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('notes');
          onClose();
        },
      },
      {
        id: 'view-moodboards',
        group: 'Views',
        label: 'Open Canvas',
        icon: <ImageIcon className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('moodboards');
          onClose();
        },
      },
      {
        id: 'view-prompts',
        group: 'Views',
        label: 'Open Prompts',
        icon: <FileText className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('prompts');
          onClose();
        },
      },
      {
        id: 'view-decisions',
        group: 'Views',
        label: 'Open Decisions',
        icon: <Scale className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('decisions');
          onClose();
        },
      },
      {
        id: 'view-journal',
        group: 'Views',
        label: 'Open Journal',
        icon: <Book className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('journal');
          onClose();
        },
      },
      {
        id: 'view-screenplay',
        group: 'Views',
        label: 'Open Screenplay',
        icon: <Feather className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('screenplay');
          onClose();
        },
      },
      {
        id: 'view-pipelines',
        group: 'Views',
        label: 'Open Pipelines',
        icon: <Film className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('pipelines');
          onClose();
        },
      },
      {
        id: 'view-shots',
        group: 'Views',
        label: 'Open Shots',
        icon: <Clapperboard className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('shots');
          onClose();
        },
      },
      {
        id: 'view-breakdown',
        group: 'Views',
        label: 'Open Breakdown',
        icon: <Table2 className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('breakdown');
          onClose();
        },
      },
      {
        id: 'view-bible',
        group: 'Views',
        label: 'Open Bible',
        icon: <BookMarked className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('bible');
          onClose();
        },
      },
      {
        id: 'view-recipes',
        group: 'Views',
        label: 'Open Recipes',
        icon: <ScrollText className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('recipes');
          onClose();
        },
      },
      {
        id: 'view-failures',
        group: 'Views',
        label: 'Open Failures',
        icon: <AlertCircle className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('failures');
          onClose();
        },
      },
      {
        id: 'view-today',
        group: 'Views',
        label: 'Open Today',
        icon: <Home className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('today');
          onClose();
        },
      },
      {
        id: 'view-week',
        group: 'Views',
        label: 'Open Week',
        icon: <CalendarDays className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('week');
          onClose();
        },
      },
      {
        id: 'view-board',
        group: 'Views',
        label: 'Open Board',
        icon: <LayoutGrid className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('board');
          onClose();
        },
      },
      {
        id: 'view-list',
        group: 'Views',
        label: 'Open List',
        icon: <ListIcon className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('list');
          onClose();
        },
      },
      {
        id: 'view-timeline',
        group: 'Views',
        label: 'Open Timeline',
        icon: <CalendarRange className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('timeline');
          onClose();
        },
      },
      {
        id: 'view-roadmaps',
        group: 'Views',
        label: 'Open Roadmaps',
        icon: <Compass className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('roadmaps');
          onClose();
        },
      },
      ...(onOpenSkillLibrary
        ? [
            {
              id: 'view-skill-library',
              group: 'Views',
              label: 'Open Skill library',
              icon: <Compass className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenSkillLibrary();
              },
            },
          ]
        : []),
      {
        id: 'view-study',
        group: 'Views',
        label: 'Open Study',
        icon: <BookOpen className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('study');
          onClose();
        },
      },
      ...(onOpenStudyReview
        ? [
            {
              id: 'study-review',
              group: 'Views',
              label: 'Start study review',
              hint: 'Study',
              icon: <BookOpen className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenStudyReview();
              },
            },
          ]
        : []),
      {
        id: 'view-automations',
        group: 'Views',
        label: 'Open Automations',
        icon: <SlidersHorizontal className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('automations');
          onClose();
        },
      },
      {
        id: 'view-overview',
        group: 'Views',
        label: 'Open Overview',
        icon: <BarChart2 className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('overview');
          onClose();
        },
      },
      {
        id: 'view-habits',
        group: 'Views',
        label: 'Open Habits',
        icon: <CheckCircle2 className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onSwitchView('habits');
          onClose();
        },
      },
      {
        id: 'weekly-review',
        group: 'Views',
        label: 'Weekly review',
        hint: 'Overview',
        icon: <Calendar className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onClose();
          onOpenWeeklyReview();
        },
      },
      ...(onOpenBoardConfig
        ? [
            {
              id: 'board-config',
              group: 'Actions',
              label: 'Board settings and templates',
              icon: <SlidersHorizontal className="w-4 h-4" strokeWidth={1.5} />,
              run: () => {
                onClose();
                onOpenBoardConfig();
              },
            },
          ]
        : []),
      {
        id: 'toggle-theme',
        group: 'Appearance',
        label: 'Cycle theme (System, Paper, Ink)',
        icon: <Sun className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onToggleTheme();
          onClose();
        },
      },
    ];

    if (onApplyMode) {
      for (const m of modes) {
        actions.push({
          id: `mode-${m.id}`,
          group: 'Modes',
          label: `Switch to mode: ${m.name}`,
          hint: m.defaultView,
          icon: <Layers className="w-4 h-4" strokeWidth={1.5} />,
          run: () => {
            onApplyMode(m.id);
            onClose();
          },
        });
      }
    }

    if (canUndo) {
      actions.push({
        id: 'undo',
        group: 'History',
        label: 'Undo last change',
        hint: 'Ctrl/Cmd+Z',
        icon: <Undo2 className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onUndo();
          onClose();
        },
      });
    }

    if (canRedo) {
      actions.push({
        id: 'redo',
        group: 'History',
        label: 'Redo undone change',
        hint: 'Ctrl/Cmd+Shift+Z',
        icon: <Redo2 className="w-4 h-4" strokeWidth={1.5} />,
        run: () => {
          onRedo();
          onClose();
        },
      });
    }

    for (const act of actions) {
      if (
        !lower ||
        act.label.toLowerCase().includes(lower) ||
        act.group.toLowerCase().includes(lower)
      ) {
        list.push(act);
      }
    }

    const colMap = new Map(board.columns.map((c) => [c.id, c]));

    if (allItems && allItems.length > 0) {
      const grouped = searchAllItems(allItems, lower, 10);
      for (const group of grouped) {
        for (const item of group.items) {
          const matchedTask = board.tasks.find((t) => t.id === item.id);
          const colTitle =
            item.type === 'card'
              ? colMap.get((item.data as CardItemData).columnId)?.title ??
                group.label
              : group.label;

          const itemLabel = isJournalEntryItem(item)
            ? `${item.data.date} · ${getJournalEntryDisplayTitle(item)}`
            : item.title;

          list.push({
            id: `open-${item.id}`,
            group: group.label,
            label: itemLabel,
            hint: colTitle,
            icon: <FileText className="w-4 h-4" strokeWidth={1.5} />,
            run: () => {
              if (onSelectItem) {
                onSelectItem(item);
              } else if (matchedTask) {
                onSelectTask(matchedTask);
              }
              onClose();
            },
          });

          if (
            matchedTask &&
            (lower.startsWith('move ') ||
              (grouped.length === 1 && group.items.length <= 2))
          ) {
            for (const col of board.columns) {
              if (col.id !== matchedTask.columnId) {
                list.push({
                  id: `move-${matchedTask.id}-${col.id}`,
                  group: 'Move',
                  label: `Move "${matchedTask.title}" to ${col.title}`,
                  icon: <ArrowRight className="w-4 h-4" strokeWidth={1.5} />,
                  run: () => {
                    onMoveTask(matchedTask.id, col.id);
                    onClose();
                  },
                });
              }
            }
          }
        }
      }
    } else {
      const matchingTasks = board.tasks.filter(
        (t) =>
          !t.archivedAt &&
          (!lower ||
            t.title.toLowerCase().includes(lower) ||
            t.notes.toLowerCase().includes(lower))
      );

      for (const task of matchingTasks.slice(0, 8)) {
        const colTitle = colMap.get(task.columnId)?.title ?? '';
        list.push({
          id: `open-${task.id}`,
          group: 'Cards',
          label: task.title,
          hint: colTitle,
          icon: <FileText className="w-4 h-4" strokeWidth={1.5} />,
          run: () => {
            onSelectTask(task);
            onClose();
          },
        });

        if (lower.startsWith('move ') || matchingTasks.length <= 2) {
          for (const col of board.columns) {
            if (col.id !== task.columnId) {
              list.push({
                id: `move-${task.id}-${col.id}`,
                group: 'Move',
                label: `Move "${task.title}" to ${col.title}`,
                icon: <ArrowRight className="w-4 h-4" strokeWidth={1.5} />,
                run: () => {
                  onMoveTask(task.id, col.id);
                  onClose();
                },
              });
            }
          }
        }
      }
    }

    return list;
  }, [
    query,
    board,
    allItems,
    modes,
    canUndo,
    canRedo,
    onClose,
    onQuickCreateTask,
    onOpenNewTaskModal,
    onOpenTemplatePicker,
    onCreateFromTemplate,
    onOpenNewNote,
    onOpenNewMoodboard,
    onOpenNewPrompt,
    onOpenNewDecision,
    onOpenNewHabit,
    onOpenNewProject,
    onOpenNewSubject,
    onOpenNewProduction,
    onOpenNewShot,
    onOpenNewCharacter,
    onOpenNewLocation,
    onOpenNewLook,
    onOpenNewDream,
    onOpenNewDailyReflection,
    onOpenNewScreenplay,
    onLockJournal,
    journalLocked,
    onOpenStudyReview,
    onOpenSkillLibrary,
    onSwitchView,
    onOpenWeeklyReview,
    onOpenBoardConfig,
    onToggleTheme,
    onApplyMode,
    onUndo,
    onRedo,
    onSelectItem,
    onSelectTask,
    onMoveTask,
  ]);

  useEffect(() => {
    if (selectedIndex >= items.length) {
      setSelectedIndex(Math.max(0, items.length - 1));
    }
  }, [items.length, selectedIndex]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) =>
        items.length ? (i - 1 + items.length) % items.length : 0
      );
    } else if (e.key === 'Enter' && items[selectedIndex]) {
      e.preventDefault();
      items[selectedIndex].run();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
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
          className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/25"
        >
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={handleKeyDown}
            role="dialog"
            aria-label="Command palette"
            className="w-full max-w-xl rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] overflow-hidden"
          >
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--border-hairline)]">
              <Search className="w-4 h-4 text-[var(--text-secondary)] shrink-0" strokeWidth={1.5} />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSelectedIndex(0);
                }}
                placeholder='Search cards, switch views, or type "Poster friday high #studio"'
                className="flex-1 bg-transparent text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
              <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-[4px] bg-[var(--bg-subtle)] text-[11px] tabular-nums text-[var(--text-secondary)]">
                Esc
              </span>
            </div>

            <div className="max-h-[52vh] overflow-y-auto kanban-scroll p-2 space-y-0.5">
              {items.length === 0 && (
                <p className="py-8 text-center text-[13px] text-[var(--text-secondary)]">
                  No matching commands or cards.
                </p>
              )}
              {items.map((item, idx) => {
                const active = idx === selectedIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={item.run}
                    className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-[6px] text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]/60'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="shrink-0 text-[var(--text-secondary)]">
                        {item.icon}
                      </span>
                      <span className="text-[13px] font-medium truncate">
                        {item.label}
                      </span>
                    </div>
                    <span className="text-[12px] tabular-nums text-[var(--text-secondary)] shrink-0">
                      {item.hint ?? item.group}
                    </span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
