import type {
  EncryptedJournalEntryData,
  JournalEntryData,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  commitItemsAndMetaBatched,
  fetchUserWorkspaceOnce,
  type KnownItemMeta,
  stableSerialize,
} from './firestoreSync.ts';
import {
  batchUploadImageRecords,
  fetchRawStoredImageRecord,
  listUserImages,
  prepareDecryptedImageRecord,
  prepareEncryptedImageRecord,
  type StoredImageRecord,
} from './imageStore.ts';
import {
  decryptJournalEntry,
  encryptJournalEntry,
  isEncryptedJournalEntry,
} from './journalCrypto.ts';
import { extractJournalFileIds } from './journalHelpers.ts';
import { collectNonJournalReferencedFileIds } from './workspaceData.ts';

export interface JournalMigrationProgress {
  mode: 'encrypting' | 'decrypting';
  completed: number;
  total: number;
}

export interface JournalMigrationResult {
  completed: number;
  total: number;
  cancelled: boolean;
  remaining: number;
}

export const JOURNAL_MIGRATION_BATCH_SIZE = 10;

export function partitionJournalEncryptionCandidates(items: WorkspaceItem[]): {
  plaintextJournalEntries: WorkspaceItem<JournalEntryData>[];
  encryptedJournalEntries: WorkspaceItem<EncryptedJournalEntryData>[];
} {
  const plaintextJournalEntries: WorkspaceItem<JournalEntryData>[] = [];
  const encryptedJournalEntries: WorkspaceItem<EncryptedJournalEntryData>[] = [];

  for (const item of items) {
    if (item.type !== 'journal_entry') continue;
    if (isEncryptedJournalEntry(item)) {
      encryptedJournalEntries.push(item);
    } else {
      plaintextJournalEntries.push(item as WorkspaceItem<JournalEntryData>);
    }
  }

  return { plaintextJournalEntries, encryptedJournalEntries };
}

function replaceFileRefInJournalEntry(
  entry: WorkspaceItem<JournalEntryData>,
  oldId: string,
  newId: string
): WorkspaceItem<JournalEntryData> {
  const oldRef = `file://${oldId}`;
  const newRef = `file://${newId}`;
  const nextBody = entry.body.includes(oldRef)
    ? entry.body.split(oldRef).join(newRef)
    : entry.body;
  const nextSketches = Array.isArray(entry.data?.sketches)
    ? entry.data.sketches.map((s) => (s === oldRef ? newRef : s))
    : [];
  return {
    ...entry,
    body: nextBody,
    data: {
      ...entry.data,
      sketches: nextSketches,
    },
  };
}

/**
 * Resumable, idempotent batched migration: encrypts all plaintext journal_entry
 * documents (active and archived) and their attached sketch images in small
 * batches so it can pause cleanly on tab close, offline, or lock and resume later.
 */
export async function runJournalEncryptionMigration(options: {
  uid: string;
  dek: CryptoKey;
  rawItems?: WorkspaceItem[];
  batchSize?: number;
  onBatchProgress?: (progress: JournalMigrationProgress) => void;
  isCancelled?: () => boolean;
}): Promise<JournalMigrationResult> {
  const {
    uid,
    dek,
    batchSize = JOURNAL_MIGRATION_BATCH_SIZE,
    onBatchProgress,
    isCancelled,
  } = options;

  // Fetch authoritative workspace docs if not supplied so archived entries are included
  const sourceItems =
    options.rawItems ?? (await fetchUserWorkspaceOnce(uid)).items;
  const { plaintextJournalEntries } =
    partitionJournalEncryptionCandidates(sourceItems);
  const total = plaintextJournalEntries.length;

  if (total === 0) {
    onBatchProgress?.({ mode: 'encrypting', completed: 0, total: 0 });
    return { completed: 0, total: 0, cancelled: false, remaining: 0 };
  }

  const nonJournalFileIds = collectNonJournalReferencedFileIds(sourceItems);
  const allImages = await listUserImages(uid);
  const imageById = new Map<string, StoredImageRecord>(
    allImages.map((img) => [img.id, img])
  );

  const knownMeta = new Map<string, KnownItemMeta>();
  for (const item of sourceItems) {
    knownMeta.set(item.id, {
      type: item.type,
      createdAt: item.createdAt,
      hash: stableSerialize(item),
    });
  }

  let completed = 0;
  onBatchProgress?.({ mode: 'encrypting', completed: 0, total });

  for (let i = 0; i < plaintextJournalEntries.length; i += batchSize) {
    if (isCancelled?.()) {
      return {
        completed,
        total,
        cancelled: true,
        remaining: total - completed,
      };
    }

    const slice = plaintextJournalEntries.slice(i, i + batchSize);
    const imagesToUpload: StoredImageRecord[] = [];
    const encryptedEntries: WorkspaceItem<EncryptedJournalEntryData>[] = [];
    const handledImageIds = new Set<string>();

    for (const rawEntry of slice) {
      if (isCancelled?.()) {
        return {
          completed,
          total,
          cancelled: true,
          remaining: total - completed,
        };
      }

      let workingEntry = rawEntry;
      const sketchIds = extractJournalFileIds(workingEntry);

      for (const fid of sketchIds) {
        if (handledImageIds.has(fid) && !nonJournalFileIds.has(fid)) {
          continue;
        }
        const existingRec =
          imageById.get(fid) ?? (await fetchRawStoredImageRecord(fid, uid));
        if (!existingRec) continue;

        if (nonJournalFileIds.has(fid)) {
          // Shared with a non-journal room: clone into a dedicated encrypted sketch image
          const clonedId = `file-${Date.now().toString(36)}-${Math.random()
            .toString(36)
            .slice(2, 6)}`;
          const encClone = await prepareEncryptedImageRecord(existingRec, dek, {
            forcedId: clonedId,
            ownerItemId: workingEntry.id,
          });
          imagesToUpload.push(encClone);
          imageById.set(clonedId, encClone);
          workingEntry = replaceFileRefInJournalEntry(
            workingEntry,
            fid,
            clonedId
          );
        } else if (existingRec.mimeType !== 'application/octet-stream') {
          const encRec = await prepareEncryptedImageRecord(existingRec, dek, {
            ownerItemId: workingEntry.id,
          });
          imagesToUpload.push(encRec);
          imageById.set(fid, encRec);
          handledImageIds.add(fid);
        }
      }

      encryptedEntries.push(await encryptJournalEntry(workingEntry, dek));
    }

    if (imagesToUpload.length > 0) {
      await batchUploadImageRecords(uid, imagesToUpload);
    }

    if (encryptedEntries.length > 0) {
      await commitItemsAndMetaBatched(uid, {
        itemsToWrite: encryptedEntries,
        knownItemMeta: knownMeta,
      });
    }

    completed += slice.length;
    onBatchProgress?.({ mode: 'encrypting', completed, total });
  }

  return {
    completed,
    total,
    cancelled: false,
    remaining: 0,
  };
}

/**
 * Resumable, idempotent batched migration: decrypts all encrypted journal_entry
 * documents (active and archived) and their encrypted sketch images back to
 * standard plaintext records when turning encryption off.
 */
export async function runJournalDecryptionMigration(options: {
  uid: string;
  dek: CryptoKey;
  rawItems?: WorkspaceItem[];
  batchSize?: number;
  onBatchProgress?: (progress: JournalMigrationProgress) => void;
  isCancelled?: () => boolean;
}): Promise<JournalMigrationResult> {
  const {
    uid,
    dek,
    batchSize = JOURNAL_MIGRATION_BATCH_SIZE,
    onBatchProgress,
    isCancelled,
  } = options;

  const sourceItems =
    options.rawItems ?? (await fetchUserWorkspaceOnce(uid)).items;
  const { encryptedJournalEntries } =
    partitionJournalEncryptionCandidates(sourceItems);
  const total = encryptedJournalEntries.length;

  const allImages = await listUserImages(uid);
  const imageById = new Map<string, StoredImageRecord>(
    allImages.map((img) => [img.id, img])
  );

  const knownMeta = new Map<string, KnownItemMeta>();
  for (const item of sourceItems) {
    knownMeta.set(item.id, {
      type: item.type,
      createdAt: item.createdAt,
      hash: stableSerialize(item),
    });
  }

  let completed = 0;
  onBatchProgress?.({ mode: 'decrypting', completed: 0, total });

  for (let i = 0; i < encryptedJournalEntries.length; i += batchSize) {
    if (isCancelled?.()) {
      return {
        completed,
        total,
        cancelled: true,
        remaining: total - completed,
      };
    }

    const slice = encryptedJournalEntries.slice(i, i + batchSize);
    const decryptedEntries: WorkspaceItem<JournalEntryData>[] = [];
    const imagesToUpload: StoredImageRecord[] = [];
    const handledImageIds = new Set<string>();

    for (const encItem of slice) {
      if (isCancelled?.()) {
        return {
          completed,
          total,
          cancelled: true,
          remaining: total - completed,
        };
      }

      const plainEntry = await decryptJournalEntry(encItem, dek);
      const sketchIds = extractJournalFileIds(plainEntry);
      for (const fid of sketchIds) {
        if (handledImageIds.has(fid)) continue;
        const storedRec =
          imageById.get(fid) ?? (await fetchRawStoredImageRecord(fid, uid));
        if (!storedRec || storedRec.mimeType !== 'application/octet-stream') {
          continue;
        }
        const plainImg = await prepareDecryptedImageRecord(storedRec, dek);
        imagesToUpload.push(plainImg);
        imageById.set(fid, plainImg);
        handledImageIds.add(fid);
      }

      decryptedEntries.push(plainEntry);
    }

    if (imagesToUpload.length > 0) {
      await batchUploadImageRecords(uid, imagesToUpload);
    }

    if (decryptedEntries.length > 0) {
      await commitItemsAndMetaBatched(uid, {
        itemsToWrite: decryptedEntries,
        knownItemMeta: knownMeta,
      });
    }

    completed += slice.length;
    onBatchProgress?.({ mode: 'decrypting', completed, total });
  }

  // Sweep any orphaned encrypted sketch images if remaining encrypted entries == 0
  if (!isCancelled?.()) {
    const remainingEncryptedImages = allImages.filter(
      (img) =>
        img.mimeType === 'application/octet-stream' &&
        !imagesToUploadAlreadyDecrypted(img.id, imageById)
    );
    if (remainingEncryptedImages.length > 0) {
      const extraDecrypted: StoredImageRecord[] = [];
      for (const img of remainingEncryptedImages) {
        try {
          extraDecrypted.push(await prepareDecryptedImageRecord(img, dek));
        } catch {
          // Ignore image from a different key or invalid payload
        }
      }
      if (extraDecrypted.length > 0) {
        await batchUploadImageRecords(uid, extraDecrypted);
      }
    }
  }

  return {
    completed,
    total,
    cancelled: false,
    remaining: 0,
  };
}

function imagesToUploadAlreadyDecrypted(
  id: string,
  imageById: Map<string, StoredImageRecord>
): boolean {
  const rec = imageById.get(id);
  return !rec || rec.mimeType === 'image/jpeg';
}
