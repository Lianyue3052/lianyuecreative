import type { JournalEncryptionMetadata } from '../types/theme.ts';
import type {
  EncryptedJournalEntryData,
  JournalEncryptedPayload,
  JournalEntryData,
  SerializedFileRecord,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  getJournalEntryDisplayTitle,
  getJournalKindLabel,
  normalizeJournalEntryData,
} from './journalHelpers.ts';
import { normalizeTagName } from './taskHelpers.ts';

export const JOURNAL_E2EE_VERSION = 1 as const;
export const JOURNAL_E2EE_PBKDF2_ITERATIONS = 600_000;
export const JOURNAL_E2EE_MIN_PASSPHRASE_LENGTH = 8;
export const JOURNAL_E2EE_MAX_PASSPHRASE_LENGTH = 256;

// Unambiguous 32-character alphabet (no 0/O, 1/I/L) -> 5 bits per char, 24 chars = 120 bits
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RECOVERY_CHAR_COUNT = 24;
const JOURNAL_CHECK_MARKER = 'atelier-board-journal-e2ee-v1';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function getSubtleAndRandom(): Crypto {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    return globalThis.crypto;
  }
  throw new Error('Web Crypto API is unavailable in this browser.');
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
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

export function validateJournalPassphrase(passphrase: string): string | null {
  if (passphrase.length < JOURNAL_E2EE_MIN_PASSPHRASE_LENGTH) {
    return `Passphrase must be at least ${JOURNAL_E2EE_MIN_PASSPHRASE_LENGTH} characters.`;
  }
  if (passphrase.length > JOURNAL_E2EE_MAX_PASSPHRASE_LENGTH) {
    return `Passphrase must be ${JOURNAL_E2EE_MAX_PASSPHRASE_LENGTH} characters or fewer.`;
  }
  return null;
}

export function normalizeRecoveryCodeInput(raw: string): string {
  return raw.replace(/[\s-]+/g, '').toUpperCase();
}

export function generateRecoveryCode(): string {
  const webCrypto = getSubtleAndRandom();
  const randomBytes = webCrypto.getRandomValues(new Uint8Array(RECOVERY_CHAR_COUNT));
  let raw = '';
  for (let i = 0; i < RECOVERY_CHAR_COUNT; i++) {
    raw += RECOVERY_ALPHABET[randomBytes[i] & 31];
  }
  const groups: string[] = [];
  for (let i = 0; i < raw.length; i += 4) {
    groups.push(raw.slice(i, i + 4));
  }
  return groups.join('-');
}

async function deriveWrappingKey(
  secret: string,
  salt: Uint8Array,
  iterations: number,
  usage: 'wrapKey' | 'unwrapKey'
): Promise<CryptoKey> {
  const webCrypto = getSubtleAndRandom();
  const keyMaterial = await webCrypto.subtle.importKey(
    'raw',
    toArrayBuffer(textEncoder.encode(secret)),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return webCrypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage]
  );
}

async function wrapDataKeyWithSecret(
  dek: CryptoKey,
  secret: string,
  iterations: number
): Promise<{
  saltBase64: string;
  ivBase64: string;
  wrappedKeyBase64: string;
}> {
  const webCrypto = getSubtleAndRandom();
  const salt = webCrypto.getRandomValues(new Uint8Array(16));
  const iv = webCrypto.getRandomValues(new Uint8Array(12));
  const kek = await deriveWrappingKey(secret, salt, iterations, 'wrapKey');
  const wrapped = await webCrypto.subtle.wrapKey('raw', dek, kek, {
    name: 'AES-GCM',
    iv: toArrayBuffer(iv),
  });
  return {
    saltBase64: bytesToBase64(salt),
    ivBase64: bytesToBase64(iv),
    wrappedKeyBase64: bytesToBase64(new Uint8Array(wrapped)),
  };
}

async function unwrapDataKeyWithSecret(
  secret: string,
  saltBase64: string,
  ivBase64: string,
  wrappedKeyBase64: string,
  iterations: number,
  extractable: boolean
): Promise<CryptoKey> {
  const webCrypto = getSubtleAndRandom();
  const salt = base64ToBytes(saltBase64);
  const iv = base64ToBytes(ivBase64);
  const wrapped = base64ToBytes(wrappedKeyBase64);
  const kek = await deriveWrappingKey(secret, salt, iterations, 'unwrapKey');
  return webCrypto.subtle.unwrapKey(
    'raw',
    toArrayBuffer(wrapped),
    kek,
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt']
  );
}

export async function encryptBytesWithKey(
  plainBytes: Uint8Array,
  key: CryptoKey
): Promise<{ ivBase64: string; ciphertextBase64: string }> {
  const webCrypto = getSubtleAndRandom();
  const iv = webCrypto.getRandomValues(new Uint8Array(12));
  const encrypted = await webCrypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(plainBytes)
  );
  return {
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptBytesWithKey(
  ivBase64: string,
  ciphertextBase64: string,
  key: CryptoKey
): Promise<Uint8Array> {
  const webCrypto = getSubtleAndRandom();
  const iv = base64ToBytes(ivBase64);
  const ciphertext = base64ToBytes(ciphertextBase64);
  const decrypted = await webCrypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(ciphertext)
  );
  return new Uint8Array(decrypted);
}

async function verifyCheckMarker(
  key: CryptoKey,
  metadata: JournalEncryptionMetadata
): Promise<boolean> {
  try {
    const plainBytes = await decryptBytesWithKey(
      metadata.checkIvBase64,
      metadata.checkCiphertextBase64,
      key
    );
    return textDecoder.decode(plainBytes) === JOURNAL_CHECK_MARKER;
  } catch {
    return false;
  }
}

export async function setupJournalEncryptionEnvelope(passphrase: string): Promise<{
  metadata: JournalEncryptionMetadata;
  recoveryCode: string;
  dataKey: CryptoKey;
}> {
  const err = validateJournalPassphrase(passphrase);
  if (err) throw new Error(err);

  const webCrypto = getSubtleAndRandom();
  const iterations = JOURNAL_E2EE_PBKDF2_ITERATIONS;
  const recoveryCode = generateRecoveryCode();
  const canonicalRecovery = normalizeRecoveryCodeInput(recoveryCode);

  // Extractable solely during initial wrap; immediately discarded afterward
  const tempDek = await webCrypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );

  const [passWrap, recWrap, checkEnc] = await Promise.all([
    wrapDataKeyWithSecret(tempDek, passphrase, iterations),
    wrapDataKeyWithSecret(tempDek, canonicalRecovery, iterations),
    encryptBytesWithKey(textEncoder.encode(JOURNAL_CHECK_MARKER), tempDek),
  ]);

  // Produce a strictly non-extractable runtime CryptoKey handle for memory retention
  const runtimeDek = await unwrapDataKeyWithSecret(
    passphrase,
    passWrap.saltBase64,
    passWrap.ivBase64,
    passWrap.wrappedKeyBase64,
    iterations,
    false
  );

  const metadata: JournalEncryptionMetadata = {
    version: JOURNAL_E2EE_VERSION,
    enabled: true,
    kdfIterations: iterations,
    passphraseSaltBase64: passWrap.saltBase64,
    passphraseWrapIvBase64: passWrap.ivBase64,
    wrappedKeyByPassphraseBase64: passWrap.wrappedKeyBase64,
    recoverySaltBase64: recWrap.saltBase64,
    recoveryWrapIvBase64: recWrap.ivBase64,
    wrappedKeyByRecoveryBase64: recWrap.wrappedKeyBase64,
    checkIvBase64: checkEnc.ivBase64,
    checkCiphertextBase64: checkEnc.ciphertextBase64,
    migrationState: 'encrypting',
  };

  return {
    metadata,
    recoveryCode,
    dataKey: runtimeDek,
  };
}

export async function unlockJournalWithPassphrase(
  passphrase: string,
  metadata: JournalEncryptionMetadata
): Promise<CryptoKey | null> {
  if (!passphrase || !metadata?.enabled) return null;
  try {
    const iterations = Math.max(
      JOURNAL_E2EE_PBKDF2_ITERATIONS,
      metadata.kdfIterations || JOURNAL_E2EE_PBKDF2_ITERATIONS
    );
    const dek = await unwrapDataKeyWithSecret(
      passphrase,
      metadata.passphraseSaltBase64,
      metadata.passphraseWrapIvBase64,
      metadata.wrappedKeyByPassphraseBase64,
      iterations,
      false
    );
    const ok = await verifyCheckMarker(dek, metadata);
    return ok ? dek : null;
  } catch {
    return null;
  }
}

export async function unlockJournalWithRecoveryCode(
  recoveryCodeInput: string,
  metadata: JournalEncryptionMetadata
): Promise<CryptoKey | null> {
  const canonical = normalizeRecoveryCodeInput(recoveryCodeInput);
  if (canonical.length < RECOVERY_CHAR_COUNT || !metadata?.enabled) return null;
  try {
    const iterations = Math.max(
      JOURNAL_E2EE_PBKDF2_ITERATIONS,
      metadata.kdfIterations || JOURNAL_E2EE_PBKDF2_ITERATIONS
    );
    const dek = await unwrapDataKeyWithSecret(
      canonical,
      metadata.recoverySaltBase64,
      metadata.recoveryWrapIvBase64,
      metadata.wrappedKeyByRecoveryBase64,
      iterations,
      false
    );
    const ok = await verifyCheckMarker(dek, metadata);
    return ok ? dek : null;
  } catch {
    return null;
  }
}

export async function rewrapJournalPassphrase(options: {
  currentSecret: string;
  secretType: 'passphrase' | 'recovery';
  newPassphrase: string;
  metadata: JournalEncryptionMetadata;
}): Promise<JournalEncryptionMetadata> {
  const err = validateJournalPassphrase(options.newPassphrase);
  if (err) throw new Error(err);

  const { metadata } = options;
  const iterations = Math.max(
    JOURNAL_E2EE_PBKDF2_ITERATIONS,
    metadata.kdfIterations || JOURNAL_E2EE_PBKDF2_ITERATIONS
  );
  const secretValue =
    options.secretType === 'recovery'
      ? normalizeRecoveryCodeInput(options.currentSecret)
      : options.currentSecret;

  let tempDek: CryptoKey;
  try {
    tempDek = await unwrapDataKeyWithSecret(
      secretValue,
      options.secretType === 'recovery'
        ? metadata.recoverySaltBase64
        : metadata.passphraseSaltBase64,
      options.secretType === 'recovery'
        ? metadata.recoveryWrapIvBase64
        : metadata.passphraseWrapIvBase64,
      options.secretType === 'recovery'
        ? metadata.wrappedKeyByRecoveryBase64
        : metadata.wrappedKeyByPassphraseBase64,
      iterations,
      true
    );
  } catch {
    throw new Error(
      options.secretType === 'recovery'
        ? 'Recovery code is incorrect.'
        : 'Current passphrase is incorrect.'
    );
  }

  const valid = await verifyCheckMarker(tempDek, metadata);
  if (!valid) {
    throw new Error(
      options.secretType === 'recovery'
        ? 'Recovery code is incorrect.'
        : 'Current passphrase is incorrect.'
    );
  }

  const nextWrap = await wrapDataKeyWithSecret(
    tempDek,
    options.newPassphrase,
    iterations
  );

  return {
    ...metadata,
    kdfIterations: iterations,
    passphraseSaltBase64: nextWrap.saltBase64,
    passphraseWrapIvBase64: nextWrap.ivBase64,
    wrappedKeyByPassphraseBase64: nextWrap.wrappedKeyBase64,
  };
}

export function isEncryptedJournalEntry(
  item: WorkspaceItem | null | undefined
): item is WorkspaceItem<EncryptedJournalEntryData> {
  if (!item || item.type !== 'journal_entry') return false;
  const data = item.data as Partial<EncryptedJournalEntryData> | undefined;
  const payload = data?.encryptedPayload;
  return Boolean(
    payload &&
      typeof payload === 'object' &&
      payload.v === 1 &&
      typeof payload.ivBase64 === 'string' &&
      payload.ivBase64.length >= 12 &&
      typeof payload.ciphertextBase64 === 'string' &&
      payload.ciphertextBase64.length >= 16
  );
}

interface PlainJournalEnvelopePayload {
  v: 1;
  title: string;
  body: string;
  tags: string[];
  links: string[];
  data: JournalEntryData;
}

export async function encryptJournalEntry(
  entry: WorkspaceItem<JournalEntryData>,
  dek: CryptoKey
): Promise<WorkspaceItem<EncryptedJournalEntryData>> {
  const normalizedData = normalizeJournalEntryData(entry.data);
  const envelope: PlainJournalEnvelopePayload = {
    v: 1,
    title: typeof entry.title === 'string' ? entry.title : '',
    body: typeof entry.body === 'string' ? entry.body : '',
    tags: Array.isArray(entry.tags)
      ? entry.tags.map(normalizeTagName).filter(Boolean).slice(0, 20)
      : [],
    links: Array.isArray(entry.links)
      ? entry.links.filter((l): l is string => typeof l === 'string' && l.trim().length > 0).slice(0, 200)
      : [],
    data: normalizedData,
  };

  const encoded = textEncoder.encode(JSON.stringify(envelope));
  const encrypted = await encryptBytesWithKey(encoded, dek);

  const encryptedPayload: JournalEncryptedPayload = {
    v: 1,
    ivBase64: encrypted.ivBase64,
    ciphertextBase64: encrypted.ciphertextBase64,
  };

  return {
    id: entry.id,
    type: 'journal_entry',
    title: '',
    body: '',
    tags: [],
    links: [],
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    archivedAt: entry.archivedAt,
    data: { encryptedPayload },
  };
}

export async function decryptJournalEntry(
  item: WorkspaceItem<EncryptedJournalEntryData>,
  dek: CryptoKey
): Promise<WorkspaceItem<JournalEntryData>> {
  if (!isEncryptedJournalEntry(item)) {
    return item as unknown as WorkspaceItem<JournalEntryData>;
  }
  const payload = item.data.encryptedPayload;
  const plainBytes = await decryptBytesWithKey(
    payload.ivBase64,
    payload.ciphertextBase64,
    dek
  );
  const parsed = JSON.parse(textDecoder.decode(plainBytes)) as Partial<PlainJournalEnvelopePayload>;

  return {
    id: item.id,
    type: 'journal_entry',
    title: typeof parsed.title === 'string' ? parsed.title : '',
    body: typeof parsed.body === 'string' ? parsed.body : '',
    tags: Array.isArray(parsed.tags)
      ? parsed.tags.map(normalizeTagName).filter(Boolean).slice(0, 20)
      : [],
    links: Array.isArray(parsed.links)
      ? parsed.links.filter((l): l is string => typeof l === 'string' && l.trim().length > 0).slice(0, 200)
      : [],
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    archivedAt: item.archivedAt,
    data: normalizeJournalEntryData(parsed.data),
  };
}

// --- Journal Plain-Text & Encrypted Backup Helpers ---

export function formatJournalPlainTextExport(
  entries: WorkspaceItem<JournalEntryData>[]
): string {
  const active = entries
    .filter((e) => e.archivedAt === null)
    .sort((a, b) => {
      const da = normalizeJournalEntryData(a.data);
      const db = normalizeJournalEntryData(b.data);
      if (da.date !== db.date) return db.date.localeCompare(da.date);
      if (da.time !== db.time) return db.time.localeCompare(da.time);
      return b.createdAt - a.createdAt;
    });

  const lines: string[] = [
    'Atelier Board — Journal Backup (Plain Text)',
    `Exported: ${new Date().toISOString()}`,
    `Entries: ${active.length}`,
    '',
  ];

  for (const entry of active) {
    const d = normalizeJournalEntryData(entry.data);
    lines.push('='.repeat(64));
    lines.push(`${d.date} ${d.time} · ${getJournalKindLabel(d.kind)}`);
    lines.push(`Title: ${getJournalEntryDisplayTitle(entry)}`);
    if (entry.tags.length > 0) {
      lines.push(`Tags: ${entry.tags.map((t) => `#${t}`).join(' ')}`);
    }
    if (d.dreamType) lines.push(`Dream type: ${d.dreamType}`);
    if (d.oneWord) lines.push(`One word: ${d.oneWord}`);
    if (d.people.length > 0) lines.push(`People: ${d.people.join(', ')}`);
    if (d.places.length > 0) lines.push(`Places: ${d.places.join(', ')}`);
    if (d.emotions.length > 0) {
      lines.push(
        `Emotions: ${d.emotions
          .map((e) => (e.strength ? `${e.name} (${e.strength}/5)` : e.name))
          .join(', ')}`
      );
    }
    if (d.wakingLifeNote.trim()) {
      lines.push(`Waking life note: ${d.wakingLifeNote.trim()}`);
    }
    if (d.sketches.length > 0) {
      lines.push(`Sketches attached: ${d.sketches.length}`);
    }
    lines.push('');
    if (entry.body.trim()) {
      lines.push(entry.body.trimEnd());
      lines.push('');
    }
    if (d.reflectionResponses.length > 0) {
      for (const r of d.reflectionResponses) {
        if (!r.prompt.trim() && !r.answer.trim()) continue;
        lines.push(`Q: ${r.prompt.trim()}`);
        lines.push(r.answer.trim() ? r.answer.trimEnd() : '(no answer)');
        lines.push('');
      }
    }
  }

  return lines.join('\n');
}

export interface EncryptedJournalBackupPayload {
  version: 1;
  kind: 'atelier-journal-encrypted-backup';
  exportedAt: string;
  encryption: JournalEncryptionMetadata;
  entries: WorkspaceItem<EncryptedJournalEntryData>[];
  files: SerializedFileRecord[];
}

export async function buildEncryptedJournalBackup(options: {
  metadata: JournalEncryptionMetadata;
  rawItems: WorkspaceItem[];
  files: SerializedFileRecord[];
  dek?: CryptoKey | null;
}): Promise<EncryptedJournalBackupPayload> {
  const { metadata, rawItems, files, dek } = options;
  if (!metadata?.enabled) {
    throw new Error('Turn on journal encryption before exporting an encrypted backup.');
  }

  const journalItems = rawItems.filter((i) => i.type === 'journal_entry');
  const encryptedEntries: WorkspaceItem<EncryptedJournalEntryData>[] = [];

  for (const item of journalItems) {
    if (isEncryptedJournalEntry(item)) {
      encryptedEntries.push(item);
    } else if (dek) {
      encryptedEntries.push(
        await encryptJournalEntry(item as WorkspaceItem<JournalEntryData>, dek)
      );
    } else {
      throw new Error(
        'Some entries are not yet encrypted. Unlock your journal to finish encrypting before exporting.'
      );
    }
  }

  // Only keep encrypted sketch files referenced or typed as encrypted octet-stream
  const encryptedFiles = files.filter(
    (f) => f.mimeType === 'application/octet-stream' && Boolean(f.ciphertextBase64)
  );

  // Strip transient migrationState before writing export header
  const cleanMeta: JournalEncryptionMetadata = {
    ...metadata,
    migrationState: 'idle',
  };

  return {
    version: 1,
    kind: 'atelier-journal-encrypted-backup',
    exportedAt: new Date().toISOString(),
    encryption: cleanMeta,
    entries: encryptedEntries,
    files: encryptedFiles,
  };
}

export function validateEncryptedJournalBackup(
  raw: unknown
): { valid: true; payload: EncryptedJournalBackupPayload } | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'File is not a JSON object.' };
  }
  const obj = raw as Partial<EncryptedJournalBackupPayload>;
  if (
    obj.version !== 1 ||
    obj.kind !== 'atelier-journal-encrypted-backup' ||
    !obj.encryption ||
    !obj.encryption.enabled ||
    !Array.isArray(obj.entries)
  ) {
    return { valid: false, error: 'File is not an Atelier Board encrypted journal backup.' };
  }
  return {
    valid: true,
    payload: {
      version: 1,
      kind: 'atelier-journal-encrypted-backup',
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
      encryption: obj.encryption,
      entries: obj.entries,
      files: Array.isArray(obj.files) ? obj.files : [],
    },
  };
}

export async function decryptBackupEntriesWithPassphrase(
  backup: EncryptedJournalBackupPayload,
  passphrase: string
): Promise<{
  entries: WorkspaceItem<JournalEntryData>[];
  backupKey: CryptoKey;
}> {
  const backupKey = await unlockJournalWithPassphrase(passphrase, backup.encryption);
  if (!backupKey) {
    throw new Error('Incorrect passphrase for this encrypted backup.');
  }

  const decrypted: WorkspaceItem<JournalEntryData>[] = [];
  for (const entry of backup.entries) {
    if (!isEncryptedJournalEntry(entry)) {
      throw new Error('Backup contains an invalid encrypted entry.');
    }
    try {
      decrypted.push(await decryptJournalEntry(entry, backupKey));
    } catch {
      throw new Error('Could not decrypt one or more entries in the backup.');
    }
  }
  return { entries: decrypted, backupKey };
}
