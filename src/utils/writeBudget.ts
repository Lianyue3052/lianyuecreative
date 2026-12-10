const WRITE_BUDGET_KEY = 'atelier_firestore_write_budget_v1';
export const WRITE_BUDGET_WARNING_THRESHOLD = 15000;

export interface WriteBudgetState {
  dateIso: string;
  count: number;
  lastSuccessfulSaveAt?: number | null;
}

function getLocalTodayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

let memoryFallback: WriteBudgetState | null = null;
const listeners = new Set<(state: WriteBudgetState) => void>();

function readBudget(): WriteBudgetState {
  const today = getLocalTodayIso();
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(WRITE_BUDGET_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<WriteBudgetState>;
        const lastSaved =
          typeof parsed.lastSuccessfulSaveAt === 'number' &&
          Number.isFinite(parsed.lastSuccessfulSaveAt)
            ? parsed.lastSuccessfulSaveAt
            : memoryFallback?.lastSuccessfulSaveAt ?? null;
        if (parsed.dateIso === today && typeof parsed.count === 'number') {
          const val: WriteBudgetState = {
            dateIso: today,
            count: Math.max(0, Math.round(parsed.count)),
            lastSuccessfulSaveAt: lastSaved,
          };
          memoryFallback = val;
          return val;
        }
        if (lastSaved !== null && memoryFallback) {
          memoryFallback = { ...memoryFallback, lastSuccessfulSaveAt: lastSaved };
        }
      }
    }
  } catch {
    // Ignore storage read errors
  }
  if (memoryFallback && memoryFallback.dateIso === today) {
    return memoryFallback;
  }
  return {
    dateIso: today,
    count: 0,
    lastSuccessfulSaveAt: memoryFallback?.lastSuccessfulSaveAt ?? null,
  };
}

function persistBudget(state: WriteBudgetState): void {
  memoryFallback = state;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(WRITE_BUDGET_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage write errors
  }
  for (const listener of listeners) {
    listener(state);
  }
}

export function getWriteBudgetToday(): WriteBudgetState {
  return readBudget();
}

export function getLastSuccessfulSaveAt(): number | null {
  return readBudget().lastSuccessfulSaveAt ?? null;
}

export function recordFirestoreWrites(writesCount: number): WriteBudgetState {
  const n = Math.max(0, Math.round(writesCount));
  const current = readBudget();
  if (n === 0) return current;
  const next: WriteBudgetState = {
    dateIso: getLocalTodayIso(),
    count: current.count + n,
    lastSuccessfulSaveAt: Date.now(),
  };
  persistBudget(next);
  return next;
}

export function subscribeWriteBudget(
  listener: (state: WriteBudgetState) => void
): () => void {
  listeners.add(listener);
  listener(readBudget());
  return () => {
    listeners.delete(listener);
  };
}
