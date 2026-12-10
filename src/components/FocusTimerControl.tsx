import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Task } from '../types/kanban.ts';
import type { FocusTimerSessionState } from '../types/workspace.ts';
import { formatTimerClock } from '../utils/overviewHelpers.ts';
import { playCompletionChime } from '../utils/sensory.ts';
import { getActiveTasks, isDoneColumn } from '../utils/taskHelpers.ts';
import type { Column } from '../types/kanban.ts';

interface FocusTimerControlProps {
  enabled: boolean;
  soundEnabled: boolean;
  soundVolume: number;
  presets: [number, number, number];
  breakMinutes: number;
  tasks: Task[];
  columns: Column[];
  openSignal: number;
  storedSession: FocusTimerSessionState | null;
  sessionHydrated: boolean;
  onPersistSession: (next: FocusTimerSessionState | null) => void;
  subjectStartRequest?: {
    id: number;
    subjectId: string;
    subjectTitle: string;
  } | null;
  onUpdatePresets: (nextPresets: [number, number, number]) => void;
  onRecordFocusSession: (payload: {
    minutes: number;
    cardId: string | null;
    cardTitle?: string | null;
    subjectId?: string | null;
    subjectTitle?: string | null;
    timestamp?: number;
  }) => void;
}

function computeRemainingSeconds(session: FocusTimerSessionState, nowMs: number): number {
  if (session.status === 'paused' || session.startedAt === null) {
    return Math.max(0, session.remainingWhenPaused);
  }
  const elapsedSec = Math.floor((nowMs - session.startedAt) / 1000);
  return Math.max(0, session.durationSeconds - elapsedSec);
}

export function FocusTimerControl({
  enabled,
  soundEnabled,
  soundVolume,
  presets,
  breakMinutes,
  tasks,
  columns,
  openSignal,
  storedSession,
  sessionHydrated,
  onPersistSession,
  subjectStartRequest,
  onUpdatePresets,
  onRecordFocusSession,
}: FocusTimerControlProps) {
  const [session, setSession] = useState<FocusTimerSessionState | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [selectedPresetIdx, setSelectedPresetIdx] = useState(1);
  const [customMinutes, setCustomMinutes] = useState<number>(presets[1]);
  const [selectedCardId, setSelectedCardId] = useState<string>('');
  const [pendingSubject, setPendingSubject] = useState<{
    subjectId: string;
    subjectTitle: string;
  } | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const hydratedRef = useRef(false);
  const lastSubjectReqIdRef = useRef(0);

  const colMap = useMemo(
    () => new Map(columns.map((c) => [c.id, c])),
    [columns]
  );
  const selectableCards = useMemo(
    () =>
      getActiveTasks(tasks).filter(
        (t) => !isDoneColumn(colMap.get(t.columnId))
      ),
    [colMap, tasks]
  );

  // Sync customMinutes when preset selection or presets change while idle
  useEffect(() => {
    setCustomMinutes(presets[selectedPresetIdx] ?? presets[1] ?? 25);
  }, [presets, selectedPresetIdx]);

  // Open popover on F shortcut signal
  useEffect(() => {
    if (!enabled || openSignal === 0) return;
    setPendingSubject(null);
    setPopoverOpen((p) => !p);
  }, [enabled, openSignal]);

  // Open/start popover when launched from a Study Subject page
  useEffect(() => {
    if (!subjectStartRequest || subjectStartRequest.id === 0) return;
    if (subjectStartRequest.id === lastSubjectReqIdRef.current) return;
    lastSubjectReqIdRef.current = subjectStartRequest.id;
    setPendingSubject({
      subjectId: subjectStartRequest.subjectId,
      subjectTitle: subjectStartRequest.subjectTitle,
    });
    setSelectedCardId('');
    setPopoverOpen(true);
  }, [subjectStartRequest]);

  // Close popover on outside click
  useEffect(() => {
    if (!popoverOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [popoverOpen]);

  const persistSession = useCallback(
    (next: FocusTimerSessionState | null) => {
      setSession(next);
      onPersistSession(next);
    },
    [onPersistSession]
  );

  // Hydrate timer from Firestore-backed prop across devices / refreshes
  useEffect(() => {
    if (!sessionHydrated) return;
    const stored = storedSession;
    hydratedRef.current = true;
    if (!stored) {
      setSession(null);
      return;
    }

    const now = Date.now();
    const rem = computeRemainingSeconds(stored, now);
    if (stored.status === 'running' && rem <= 0) {
      if (stored.phase === 'focus' && stored.startedAt !== null) {
        const endTime = stored.startedAt + stored.durationSeconds * 1000;
        onRecordFocusSession({
          minutes: stored.plannedMinutes,
          cardId: stored.cardId,
          cardTitle: stored.cardTitle,
          subjectId: stored.subjectId ?? null,
          subjectTitle: stored.subjectTitle ?? null,
          timestamp: endTime,
        });
        const breakDuration = Math.max(1, stored.breakMinutes) * 60;
        if (now < endTime + breakDuration * 1000) {
          persistSession({
            ...stored,
            phase: 'break',
            status: 'running',
            startedAt: endTime,
            durationSeconds: breakDuration,
            remainingWhenPaused: breakDuration,
          });
          return;
        }
      }
      persistSession(null);
    } else {
      setSession(stored);
      setNowMs(now);
    }
  }, [onRecordFocusSession, persistSession, sessionHydrated, storedSession]);

  // Tick every second while running & handle phase completion
  useEffect(() => {
    if (!session || session.status !== 'running') return;
    const interval = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      const rem = computeRemainingSeconds(session, now);
      if (rem <= 0) {
        if (session.phase === 'focus') {
          onRecordFocusSession({
            minutes: session.plannedMinutes,
            cardId: session.cardId,
            cardTitle: session.cardTitle,
            subjectId: session.subjectId ?? null,
            subjectTitle: session.subjectTitle ?? null,
            timestamp: now,
          });
          if (soundEnabled) {
            playCompletionChime(true, soundVolume);
          }
          const breakSecs = Math.max(1, session.breakMinutes) * 60;
          persistSession({
            ...session,
            phase: 'break',
            status: 'running',
            startedAt: now,
            durationSeconds: breakSecs,
            remainingWhenPaused: breakSecs,
          });
        } else {
          if (soundEnabled) {
            playCompletionChime(true, soundVolume);
          }
          persistSession(null);
        }
      }
    }, 500);
    return () => window.clearInterval(interval);
  }, [onRecordFocusSession, persistSession, session, soundEnabled, soundVolume]);

  // Update browser tab title when timer is active
  useEffect(() => {
    if (!session) {
      if (document.title !== 'Atelier Board') {
        document.title = 'Atelier Board';
      }
      return;
    }
    const rem = computeRemainingSeconds(session, nowMs);
    const clock = formatTimerClock(rem);
    const prefix = session.phase === 'break' ? `Break ${clock}` : clock;
    const pausedSuffix = session.status === 'paused' ? ' (Paused)' : '';
    document.title = `${prefix}${pausedSuffix} · Atelier Board`;

    return () => {
      document.title = 'Atelier Board';
    };
  }, [nowMs, session]);

  if (!enabled && !session && !popoverOpen) return null;

  const remainingSeconds = session ? computeRemainingSeconds(session, nowMs) : 0;

  const handleStart = (e: React.FormEvent) => {
    e.preventDefault();
    const mins = Math.max(1, Math.min(180, Math.round(customMinutes || 25)));
    if (mins !== presets[selectedPresetIdx]) {
      const nextPresets: [number, number, number] = [...presets] as [
        number,
        number,
        number,
      ];
      nextPresets[selectedPresetIdx] = mins;
      onUpdatePresets(nextPresets);
    }
    const card = selectableCards.find((c) => c.id === selectedCardId) ?? null;
    const now = Date.now();
    const durationSeconds = mins * 60;
    setNowMs(now);
    persistSession({
      phase: 'focus',
      status: 'running',
      startedAt: now,
      durationSeconds,
      remainingWhenPaused: durationSeconds,
      plannedMinutes: mins,
      cardId: pendingSubject ? null : card?.id ?? null,
      cardTitle: pendingSubject ? null : card?.title ?? null,
      subjectId: pendingSubject?.subjectId ?? null,
      subjectTitle: pendingSubject?.subjectTitle ?? null,
      breakMinutes: Math.max(1, breakMinutes),
    });
    setPendingSubject(null);
    setPopoverOpen(false);
  };

  const handleTogglePause = () => {
    if (!session) return;
    const now = Date.now();
    if (session.status === 'running') {
      const rem = computeRemainingSeconds(session, now);
      persistSession({
        ...session,
        status: 'paused',
        startedAt: null,
        remainingWhenPaused: rem,
      });
    } else {
      setNowMs(now);
      persistSession({
        ...session,
        status: 'running',
        startedAt: now,
        durationSeconds: Math.max(1, session.remainingWhenPaused),
      });
    }
  };

  const handleStop = () => {
    persistSession(null);
  };

  if (session) {
    return (
      <div className="flex items-center gap-2 text-[12px] shrink-0">
        <span
          className="tabular-nums font-medium"
          style={{
            color:
              session.phase === 'focus'
                ? 'var(--accent)'
                : 'var(--text-primary)',
          }}
        >
          {session.phase === 'break' ? 'Break ' : ''}
          {formatTimerClock(remainingSeconds)}
        </span>
        {(session.subjectTitle || session.cardTitle) && (
          <span className="hidden md:inline max-w-[140px] truncate text-[var(--text-secondary)]">
            {session.subjectTitle || session.cardTitle}
          </span>
        )}
        <button
          type="button"
          onClick={handleTogglePause}
          className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          {session.status === 'paused' ? 'Resume' : 'Pause'}
        </button>
        <button
          type="button"
          onClick={handleStop}
          className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          Stop
        </button>
      </div>
    );
  }

  return (
    <div className="relative shrink-0" ref={popoverRef}>
      {enabled && (
        <button
          type="button"
          onClick={() => {
            setPendingSubject(null);
            setPopoverOpen((p) => !p);
          }}
          title="Focus timer (F)"
          className="px-2 py-1 rounded-[6px] text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
        >
          Focus
        </button>
      )}

      {popoverOpen && (
        <form
          onSubmit={handleStart}
          className="fixed left-4 right-4 top-16 min-[700px]:fixed min-[700px]:left-auto min-[700px]:right-28 min-[700px]:top-14 z-40 min-[700px]:w-72 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] p-3.5 space-y-3 text-[13px]"
        >
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[var(--text-primary)]">
              Focus timer
            </span>
            <span className="text-[11px] text-[var(--text-muted)]">
              +{breakMinutes}m break
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {presets.map((mins, idx) => {
              const active = selectedPresetIdx === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setSelectedPresetIdx(idx);
                    setCustomMinutes(mins);
                  }}
                  className={`py-1.5 rounded-[6px] text-[12px] tabular-nums border cursor-pointer ${
                    active
                      ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium'
                      : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {mins}m
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="focus-minutes-input"
              className="text-[12px] text-[var(--text-secondary)]"
            >
              Minutes
            </label>
            <input
              id="focus-minutes-input"
              type="number"
              min={1}
              max={180}
              value={customMinutes}
              onChange={(e) => setCustomMinutes(Number(e.target.value))}
              className="w-20 rounded-[6px] px-2 py-1 text-[12px] tabular-nums bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-right"
            />
          </div>

          {pendingSubject ? (
            <div className="text-[12px] text-[var(--text-secondary)] truncate">
              Subject: <span className="text-[var(--text-primary)] font-medium">{pendingSubject.subjectTitle}</span>
            </div>
          ) : (
            <div>
              <label
                htmlFor="focus-card-select"
                className="block text-[12px] text-[var(--text-secondary)] mb-1"
              >
                Card (optional)
              </label>
              <select
                id="focus-card-select"
                value={selectedCardId}
                onChange={(e) => setSelectedCardId(e.target.value)}
                className="w-full rounded-[6px] px-2.5 py-1.5 text-[12px] bg-[var(--bg-page)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
              >
                <option value="">No specific card</option>
                {selectableCards.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setPendingSubject(null);
                setPopoverOpen(false);
              }}
              className="px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3.5 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--text-primary)] text-[var(--bg-card)] hover:opacity-90 cursor-pointer"
            >
              Start
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
