import { DEFAULT_JOURNAL_DAILY_PROMPTS } from '../data/presets.ts';
import type { JournalPinHash } from '../types/theme.ts';
import type {
  JournalDreamType,
  JournalEmotion,
  JournalEntryData,
  JournalEntryKind,
  JournalReflectionResponse,
  WorkspaceItem,
} from '../types/workspace.ts';
import { getTodayIso, normalizeTagName } from './taskHelpers.ts';

export const JOURNAL_PBKDF2_ITERATIONS = 120_000;
export const JOURNAL_MIN_PASSCODE_LENGTH = 4;

export const JOURNAL_DREAM_TYPES: {
  id: Exclude<JournalDreamType, ''>;
  label: string;
}[] = [
  { id: 'ordinary', label: 'Ordinary' },
  { id: 'recurring', label: 'Recurring' },
  { id: 'nightmare', label: 'Nightmare' },
  { id: 'lucid', label: 'Lucid' },
  { id: 'other', label: 'Other' },
];

export function isJournalEntryItem(
  item: WorkspaceItem
): item is WorkspaceItem<JournalEntryData> {
  return item.type === 'journal_entry';
}

export function getCurrentLocalTimeHHMM(now = new Date()): string {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function hasEncryptedPayload(item: WorkspaceItem): boolean {
  const data = item.data as unknown as Record<string, unknown> | undefined;
  return Boolean(data && typeof data === 'object' && 'encryptedPayload' in data);
}

export function extractJournalFileIds(item: WorkspaceItem): string[] {
  if (!isJournalEntryItem(item) || hasEncryptedPayload(item)) return [];
  const ids = new Set<string>();
  const data = item.data as Partial<JournalEntryData> | undefined;
  if (Array.isArray(data?.sketches)) {
    for (const ref of data.sketches) {
      if (typeof ref === 'string' && ref.startsWith('file://')) {
        const clean = ref.slice('file://'.length).trim();
        if (clean) ids.add(clean);
      }
    }
  }
  if (typeof item.body === 'string' && item.body.includes('file://')) {
    for (const match of item.body.matchAll(/file:\/\/([a-zA-Z0-9_-]+)/g)) {
      if (match[1]) ids.add(match[1]);
    }
  }
  return Array.from(ids);
}

export function normalizeJournalEntryData(
  raw?: Partial<JournalEntryData> | null,
  defaultPrompts: readonly string[] = DEFAULT_JOURNAL_DAILY_PROMPTS
): JournalEntryData {
  const kind: JournalEntryKind =
    raw?.kind === 'daily' || raw?.kind === 'experience' ? raw.kind : 'dream';
  const date =
    typeof raw?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date)
      ? raw.date
      : getTodayIso();
  const time =
    typeof raw?.time === 'string' && /^\d{2}:\d{2}$/.test(raw.time)
      ? raw.time
      : '00:00';

  const cleanList = (arr: unknown): string[] =>
    Array.isArray(arr)
      ? Array.from(
          new Set(
            arr
              .map((v) => String(v ?? '').trim())
              .filter(Boolean)
              .slice(0, 50)
          )
        )
      : [];

  const emotions: JournalEmotion[] = Array.isArray(raw?.emotions)
    ? raw.emotions
        .map((e, idx) => {
          const name = String(e?.name ?? '').trim();
          if (!name) return null;
          const rawStrength = e?.strength;
          const strength =
            typeof rawStrength === 'number' &&
            Number.isInteger(rawStrength) &&
            rawStrength >= 1 &&
            rawStrength <= 5
              ? (rawStrength as 1 | 2 | 3 | 4 | 5)
              : undefined;
          return {
            id:
              typeof e?.id === 'string' && e.id.trim()
                ? e.id
                : `emo-${idx}-${name.toLowerCase().slice(0, 12)}`,
            name,
            ...(strength !== undefined ? { strength } : {}),
          } satisfies JournalEmotion;
        })
        .filter((e): e is JournalEmotion => e !== null)
        .slice(0, 30)
    : [];

  const validDreamTypes = new Set<JournalDreamType>([
    '',
    'ordinary',
    'recurring',
    'nightmare',
    'lucid',
    'other',
  ]);
  const dreamType: JournalDreamType =
    typeof raw?.dreamType === 'string' &&
    validDreamTypes.has(raw.dreamType as JournalDreamType)
      ? (raw.dreamType as JournalDreamType)
      : '';

  const sketches = Array.isArray(raw?.sketches)
    ? Array.from(
        new Set(
          raw.sketches
            .map((s) => String(s ?? '').trim())
            .filter(
              (s) => s.startsWith('file://') || s.startsWith('https://')
            )
        )
      ).slice(0, 12)
    : [];

  let reflectionResponses: JournalReflectionResponse[] = Array.isArray(
    raw?.reflectionResponses
  )
    ? raw.reflectionResponses
        .map((r) => ({
          prompt: String(r?.prompt ?? '').trim(),
          answer: String(r?.answer ?? ''),
        }))
        .filter((r) => r.prompt.length > 0 || r.answer.length > 0)
        .slice(0, 12)
    : [];

  if (kind === 'daily' && reflectionResponses.length === 0) {
    reflectionResponses = defaultPrompts.slice(0, 3).map((prompt) => ({
      prompt,
      answer: '',
    }));
  }

  return {
    kind,
    date,
    time,
    people: cleanList(raw?.people),
    places: cleanList(raw?.places),
    emotions,
    dreamType,
    wakingLifeNote:
      typeof raw?.wakingLifeNote === 'string'
        ? raw.wakingLifeNote.slice(0, 500)
        : '',
    sketches,
    reflectionResponses,
    oneWord:
      typeof raw?.oneWord === 'string' ? raw.oneWord.slice(0, 64) : '',
  };
}

export function createBlankDreamEntry(options?: {
  id?: string;
  date?: string;
  time?: string;
  title?: string;
  body?: string;
  tags?: string[];
}): WorkspaceItem<JournalEntryData> {
  const now = Date.now();
  const date =
    options?.date && /^\d{4}-\d{2}-\d{2}$/.test(options.date)
      ? options.date
      : getTodayIso();
  const time =
    options?.time && /^\d{2}:\d{2}$/.test(options.time)
      ? options.time
      : getCurrentLocalTimeHHMM();

  return {
    id:
      options?.id ??
      `journal-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'journal_entry',
    title: options?.title ?? '',
    body: options?.body ?? '',
    tags: Array.isArray(options?.tags)
      ? options.tags.map(normalizeTagName).filter(Boolean).slice(0, 8)
      : [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      kind: 'dream',
      date,
      time,
      people: [],
      places: [],
      emotions: [],
      dreamType: '',
      wakingLifeNote: '',
      sketches: [],
      reflectionResponses: [],
      oneWord: '',
    },
  };
}

export function createBlankDailyEntry(
  prompts: readonly string[] = DEFAULT_JOURNAL_DAILY_PROMPTS,
  options?: {
    id?: string;
    date?: string;
    time?: string;
    title?: string;
    body?: string;
    tags?: string[];
  }
): WorkspaceItem<JournalEntryData> {
  const now = Date.now();
  const date =
    options?.date && /^\d{4}-\d{2}-\d{2}$/.test(options.date)
      ? options.date
      : getTodayIso();
  const time =
    options?.time && /^\d{2}:\d{2}$/.test(options.time)
      ? options.time
      : getCurrentLocalTimeHHMM();
  const effectivePrompts =
    prompts.length >= 3
      ? prompts.slice(0, 3)
      : DEFAULT_JOURNAL_DAILY_PROMPTS;

  return {
    id:
      options?.id ??
      `journal-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'journal_entry',
    title: options?.title ?? '',
    body: options?.body ?? '',
    tags: Array.isArray(options?.tags)
      ? options.tags.map(normalizeTagName).filter(Boolean).slice(0, 8)
      : [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      kind: 'daily',
      date,
      time,
      people: [],
      places: [],
      emotions: [],
      dreamType: '',
      wakingLifeNote: '',
      sketches: [],
      reflectionResponses: effectivePrompts.map((prompt) => ({
        prompt,
        answer: '',
      })),
      oneWord: '',
    },
  };
}

export function isJournalEntryMeaningfulForSave(
  item: WorkspaceItem<JournalEntryData>
): boolean {
  if (hasEncryptedPayload(item)) return true;
  if (item.title.trim().length > 0) return true;
  if (item.body.trim().length > 0) return true;
  if (item.tags.length > 0) return true;
  if (item.links.length > 0) return true;
  const d = normalizeJournalEntryData(item.data);
  if (d.people.length > 0) return true;
  if (d.places.length > 0) return true;
  if (d.emotions.length > 0) return true;
  if (d.dreamType !== '') return true;
  if (d.wakingLifeNote.trim().length > 0) return true;
  if (d.sketches.length > 0) return true;
  if (d.oneWord.trim().length > 0) return true;
  if (d.reflectionResponses.some((r) => r.answer.trim().length > 0)) return true;
  return false;
}

export function findDailyEntryForDate(
  items: WorkspaceItem[],
  dateIso: string
): WorkspaceItem<JournalEntryData> | null {
  const matches = items.filter(
    (item): item is WorkspaceItem<JournalEntryData> =>
      isJournalEntryItem(item) &&
      !hasEncryptedPayload(item) &&
      item.archivedAt === null &&
      item.data?.kind === 'daily' &&
      item.data?.date === dateIso
  );
  if (matches.length === 0) return null;
  matches.sort((a, b) => b.updatedAt - a.updatedAt);
  return matches[0];
}

export function getJournalKindLabel(kind: JournalEntryKind): string {
  if (kind === 'daily') return 'Daily';
  if (kind === 'experience') return 'Experience';
  return 'Dream';
}

export function getJournalEntryDisplayTitle(
  item: WorkspaceItem<JournalEntryData>
): string {
  if (hasEncryptedPayload(item)) return 'Locked entry';
  const trimmedTitle = item.title.trim();
  if (trimmedTitle) return trimmedTitle;

  const d = normalizeJournalEntryData(item.data);
  if (d.kind === 'daily') {
    if (d.oneWord.trim()) return d.oneWord.trim();
    const firstAns = d.reflectionResponses.find((r) => r.answer.trim());
    if (firstAns) {
      const line =
        firstAns.answer
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find(Boolean) ?? '';
      if (line) return line.length > 80 ? `${line.slice(0, 77)}...` : line;
    }
    return 'Daily reflection';
  }

  const firstBodyLine =
    item.body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? '';
  if (firstBodyLine) {
    return firstBodyLine.length > 80
      ? `${firstBodyLine.slice(0, 77)}...`
      : firstBodyLine;
  }
  return d.kind === 'experience' ? 'Untitled entry' : 'Untitled dream';
}

export function formatJournalMonthHeading(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month)) return monthKey;
  const date = new Date(year, month - 1, 1);
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
  }).format(date);
}

export interface JournalListFilters {
  kind: 'all' | 'dream' | 'daily';
  query: string;
  tag: string;
  hasSketch: boolean;
}

export function sortJournalEntriesNewestFirst(
  entries: WorkspaceItem<JournalEntryData>[]
): WorkspaceItem<JournalEntryData>[] {
  return [...entries].sort((a, b) => {
    const da = normalizeJournalEntryData(a.data);
    const db = normalizeJournalEntryData(b.data);
    if (da.date !== db.date) return db.date.localeCompare(da.date);
    if (da.time !== db.time) return db.time.localeCompare(da.time);
    return b.createdAt - a.createdAt;
  });
}

export function filterJournalEntries(
  entries: WorkspaceItem<JournalEntryData>[],
  filters: JournalListFilters
): WorkspaceItem<JournalEntryData>[] {
  const lower = filters.query.trim().toLowerCase();
  const normTag = normalizeTagName(filters.tag);

  const filtered = entries.filter((entry) => {
    if (entry.archivedAt !== null || hasEncryptedPayload(entry)) return false;
    const d = normalizeJournalEntryData(entry.data);
    if (filters.kind !== 'all' && d.kind !== filters.kind) return false;
    if (normTag && !entry.tags.includes(normTag)) return false;
    if (filters.hasSketch && d.sketches.length === 0) return false;

    if (!lower) return true;
    if (entry.title.toLowerCase().includes(lower)) return true;
    if (entry.body.toLowerCase().includes(lower)) return true;
    if (entry.tags.some((t) => t.toLowerCase().includes(lower))) return true;
    if (d.date.toLowerCase().includes(lower)) return true;
    if (d.time.toLowerCase().includes(lower)) return true;
    if (getJournalKindLabel(d.kind).toLowerCase().includes(lower)) return true;
    if (d.dreamType.toLowerCase().includes(lower)) return true;
    if (d.wakingLifeNote.toLowerCase().includes(lower)) return true;
    if (d.oneWord.toLowerCase().includes(lower)) return true;
    if (d.people.some((p) => p.toLowerCase().includes(lower))) return true;
    if (d.places.some((pl) => pl.toLowerCase().includes(lower))) return true;
    if (d.emotions.some((em) => em.name.toLowerCase().includes(lower))) {
      return true;
    }
    if (
      d.reflectionResponses.some(
        (r) =>
          r.prompt.toLowerCase().includes(lower) ||
          r.answer.toLowerCase().includes(lower)
      )
    ) {
      return true;
    }
    return false;
  });

  return sortJournalEntriesNewestFirst(filtered);
}

export interface JournalMonthGroup {
  monthKey: string;
  label: string;
  entries: WorkspaceItem<JournalEntryData>[];
}

export function groupJournalEntriesByMonth(
  entries: WorkspaceItem<JournalEntryData>[]
): JournalMonthGroup[] {
  const sorted = sortJournalEntriesNewestFirst(entries);
  const byMonth = new Map<string, WorkspaceItem<JournalEntryData>[]>();
  for (const entry of sorted) {
    const d = normalizeJournalEntryData(entry.data);
    const monthKey = d.date.slice(0, 7);
    const list = byMonth.get(monthKey);
    if (list) list.push(entry);
    else byMonth.set(monthKey, [entry]);
  }
  const monthKeys = Array.from(byMonth.keys()).sort((a, b) =>
    b.localeCompare(a)
  );
  return monthKeys.map((monthKey) => ({
    monthKey,
    label: formatJournalMonthHeading(monthKey),
    entries: byMonth.get(monthKey) ?? [],
  }));
}

export function countEntriesInMonth(
  entries: WorkspaceItem<JournalEntryData>[],
  monthKey = getTodayIso().slice(0, 7)
): number {
  let count = 0;
  for (const entry of entries) {
    if (entry.archivedAt !== null) continue;
    const d = normalizeJournalEntryData(entry.data);
    if (d.date.startsWith(monthKey)) count += 1;
  }
  return count;
}

export function isHourInMorningWindow(
  hour: number,
  startHour: number,
  endHour: number
): boolean {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  const start = ((Math.floor(startHour) % 24) + 24) % 24;
  const end = ((Math.floor(endHour) % 24) + 24) % 24;
  if (start === end) return h === start;
  if (start < end) return h >= start && h < end;
  return h >= start || h < end;
}

// --- Web Crypto PBKDF2 PIN / Passphrase Hashing ---

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getWebCrypto(): Crypto {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    return globalThis.crypto;
  }
  throw new Error('Web Crypto API is unavailable in this browser.');
}

export function validateJournalPasscode(passcode: string): string | null {
  if (passcode.length < JOURNAL_MIN_PASSCODE_LENGTH) {
    return `PIN or passphrase must be at least ${JOURNAL_MIN_PASSCODE_LENGTH} characters.`;
  }
  if (passcode.length > 128) {
    return 'PIN or passphrase must be 128 characters or fewer.';
  }
  return null;
}

export async function hashJournalPasscode(
  passcode: string,
  iterations = JOURNAL_PBKDF2_ITERATIONS
): Promise<JournalPinHash> {
  const err = validateJournalPasscode(passcode);
  if (err) throw new Error(err);

  const webCrypto = getWebCrypto();
  const salt = webCrypto.getRandomValues(new Uint8Array(16));
  const encoded = new TextEncoder().encode(passcode);
  const keyMaterial = await webCrypto.subtle.importKey(
    'raw',
    encoded,
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await webCrypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return {
    saltBase64: bytesToBase64(salt),
    hashBase64: bytesToBase64(new Uint8Array(bits)),
    iterations,
  };
}

export async function verifyJournalPasscode(
  passcode: string,
  stored: JournalPinHash
): Promise<boolean> {
  if (!passcode || !stored?.saltBase64 || !stored?.hashBase64) return false;
  const webCrypto = getWebCrypto();
  const salt = base64ToBytes(stored.saltBase64);
  const expected = base64ToBytes(stored.hashBase64);
  const encoded = new TextEncoder().encode(passcode);
  const keyMaterial = await webCrypto.subtle.importKey(
    'raw',
    encoded,
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBits = await webCrypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: new Uint8Array(salt),
      iterations: stored.iterations || JOURNAL_PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    expected.length * 8
  );
  const actual = new Uint8Array(derivedBits);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) {
    diff |= actual[i] ^ expected[i];
  }
  return diff === 0;
}

// --- Browser SpeechRecognition detection ---

export interface BrowserSpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

export interface BrowserSpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: BrowserSpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognitionLike;

export function getSpeechRecognitionConstructor(): BrowserSpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionConstructor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}
