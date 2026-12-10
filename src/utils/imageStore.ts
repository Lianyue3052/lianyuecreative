import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase.ts';
import type { SerializedFileRecord } from '../types/workspace.ts';
import { getFileRecord } from './storageDb.ts';
import { recordFirestoreWrites } from './writeBudget.ts';
import {
  base64ToBytes,
  bytesToBase64,
  decryptBytesWithKey,
  encryptBytesWithKey,
} from './journalCrypto.ts';

/**
 * Single shared image store for Atelier Board.
 * All image resizing, JPEG compression, lazy loading, stats, and Firestore persistence
 * live exclusively in this module so the underlying storage backend can be swapped later
 * (e.g. to Cloud Storage) without changing any UI room.
 */

export const MAX_IMAGE_DIMENSION = 1200;
export const MAX_HIGH_DETAIL_DIMENSION = 1600;
export const MAX_THUMBNAIL_DIMENSION = 400;
export const DEFAULT_JPEG_QUALITY = 0.75;
export const MAX_IMAGE_BYTES = 700 * 1024; // 700 KB binary cap (keeps base64 doc < 1 MiB)
export const MAX_ENCRYPTED_PLAINTEXT_BYTES = MAX_IMAGE_BYTES - 64; // leave room for AES-GCM 16B tag
const MAX_DATA_URL_LENGTH = 945_000;

export interface StoredImageRecord {
  id: string;
  ownerItemId: string;
  name: string;
  mimeType: 'image/jpeg' | 'application/octet-stream';
  width: number;
  height: number;
  sizeBytes: number;
  dataUrl: string;
  encryptionVersion?: 1;
  ivBase64?: string;
  ciphertextBase64?: string;
  createdAt: number;
}

export interface SaveImageOptions {
  file: Blob | File;
  ownerItemId?: string;
  name?: string;
  variant?: 'image' | 'thumbnail' | 'high';
  maxDimension?: number;
  forcedId?: string;
  uid?: string;
  encryptionKey?: CryptoKey | null;
}

export interface SaveImageResult {
  id: string;
  ref: string;
  record: StoredImageRecord;
}

export interface SaveCanvasImageResult {
  full: SaveImageResult;
  thumbnail: SaveImageResult;
}

export interface ImageStorageStats {
  count: number;
  totalBytes: number;
}

const imageMemoryCache = new Map<string, StoredImageRecord>();
const decryptedSketchCache = new Map<string, StoredImageRecord>();
const inflightLoads = new Map<string, Promise<StoredImageRecord | null>>();

export function normalizeImageId(refOrId: string): string {
  const trimmed = refOrId.trim();
  if (trimmed.startsWith('file://')) {
    return trimmed.slice('file://'.length);
  }
  return trimmed;
}

export function sanitizeImageDocId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `img-${Date.now().toString(36)}`;
}

function getUidOrThrow(uidOverride?: string): string {
  const uid = uidOverride ?? auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Sign in required before accessing images.');
  }
  return uid;
}

function estimateBase64Bytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const b64 = dataUrl.slice(commaIdx + 1);
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(1, Math.floor((b64.length * 3) / 4) - padding);
}

function dataUrlToBinaryBytes(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  return base64ToBytes(b64);
}

function readJpegDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return { width: 1, height: 1 };
  }
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const len = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (len < 2 || offset + 2 + len > bytes.length) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 9 <= bytes.length) {
      const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
      const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
      if (width >= 1 && width <= 4096 && height >= 1 && height <= 4096) {
        return { width, height };
      }
      break;
    }
    offset += 2 + len;
  }
  return { width: 1, height: 1 };
}

export function isUnsupportedMediaFile(file: Blob | File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('video/') || mime.startsWith('audio/')) {
    return true;
  }
  const name = 'name' in file && typeof file.name === 'string' ? file.name.toLowerCase() : '';
  return /\.(mp4|mov|webm|m4v|avi|mkv|mp3|wav|m4a|aac|ogg|flac)$/i.test(name);
}

function loadBitmapOrImage(
  blob: Blob
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; release: () => void }> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Image === 'undefined') {
      reject(new Error('Image processing requires a browser environment.'));
      return;
    }
    const img = new Image();
    const objectUrl = URL.createObjectURL(blob);
    const release = () => URL.revokeObjectURL(objectUrl);

    img.onload = () => {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (!width || !height) {
        release();
        reject(new Error('Could not read image dimensions.'));
        return;
      }
      resolve({
        width,
        height,
        draw: (ctx, w, h) => {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
        },
        release,
      });
    };

    img.onerror = () => {
      release();
      reject(new Error('Unsupported or unreadable image file.'));
    };

    img.src = objectUrl;
  });
}

function encodeCanvasJpeg(
  drawFn: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  width: number,
  height: number,
  quality: number
): Promise<{ blob: Blob; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      reject(new Error('Canvas context unavailable.'));
      return;
    }
    drawFn(ctx, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          const byteStr = atob(dataUrl.split(',')[1] ?? '');
          const bytes = new Uint8Array(byteStr.length);
          for (let i = 0; i < byteStr.length; i++) bytes[i] = byteStr.charCodeAt(i);
          resolve({
            blob: new Blob([bytes], { type: 'image/jpeg' }),
            dataUrl,
          });
          return;
        }
        resolve({ blob, dataUrl });
      },
      'image/jpeg',
      quality
    );
  });
}

export async function compressImageForFirestore(options: {
  file: Blob | File;
  ownerItemId?: string;
  name?: string;
  variant?: 'image' | 'thumbnail' | 'high';
  maxDimension?: number;
  maxBytes?: number;
  forcedId?: string;
  createdAt?: number;
}): Promise<StoredImageRecord> {
  const {
    file,
    ownerItemId = 'workspace',
    name = 'name' in file && typeof file.name === 'string' && file.name ? file.name : 'image.jpg',
    variant = 'image',
    maxDimension,
    maxBytes = MAX_IMAGE_BYTES,
    forcedId,
    createdAt = Date.now(),
  } = options;

  if (isUnsupportedMediaFile(file)) {
    throw new Error(
      'Video and audio files are not stored. Save a thumbnail image or link instead.'
    );
  }
  if (file.type && !file.type.startsWith('image/')) {
    throw new Error('Only image files can be uploaded here.');
  }

  const maxLongSide =
    typeof maxDimension === 'number' && maxDimension > 0
      ? maxDimension
      : variant === 'thumbnail'
      ? MAX_THUMBNAIL_DIMENSION
      : variant === 'high'
      ? MAX_HIGH_DETAIL_DIMENSION
      : MAX_IMAGE_DIMENSION;
  const loaded = await loadBitmapOrImage(file);

  try {
    const initialScale = Math.min(
      1,
      maxLongSide / Math.max(loaded.width, loaded.height)
    );
    let targetW = Math.max(1, Math.round(loaded.width * initialScale));
    let targetH = Math.max(1, Math.round(loaded.height * initialScale));

    const qualitySteps = [DEFAULT_JPEG_QUALITY, 0.65, 0.55, 0.45, 0.35];
    for (let scalePass = 0; scalePass < 3; scalePass++) {
      for (const quality of qualitySteps) {
        if (scalePass > 0 && quality > 0.65) continue;
        const { blob, dataUrl } = await encodeCanvasJpeg(
          loaded.draw,
          targetW,
          targetH,
          quality
        );
        const sizeBytes = blob.size || estimateBase64Bytes(dataUrl);
        if (sizeBytes <= maxBytes && dataUrl.length <= MAX_DATA_URL_LENGTH) {
          const rawId =
            forcedId ??
            `file-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          const cleanId = sanitizeImageDocId(normalizeImageId(rawId));
          return {
            id: cleanId,
            ownerItemId: sanitizeImageDocId(ownerItemId),
            name: name.slice(0, 256),
            mimeType: 'image/jpeg',
            width: targetW,
            height: targetH,
            sizeBytes,
            dataUrl,
            createdAt,
          };
        }
      }
      targetW = Math.max(1, Math.round(targetW * 0.78));
      targetH = Math.max(1, Math.round(targetH * 0.78));
    }

    throw new Error(
      'Image is still larger than 700 KB after compression. Try a smaller image.'
    );
  } finally {
    loaded.release();
  }
}

export async function prepareEncryptedImageRecord(
  plainRecord: StoredImageRecord,
  encryptionKey: CryptoKey,
  options?: { forcedId?: string; ownerItemId?: string }
): Promise<StoredImageRecord> {
  if (
    plainRecord.mimeType === 'application/octet-stream' &&
    plainRecord.encryptionVersion === 1 &&
    plainRecord.ivBase64 &&
    plainRecord.ciphertextBase64 &&
    !options?.forcedId
  ) {
    return plainRecord;
  }

  let jpegRecord = plainRecord;
  let plainBytes = dataUrlToBinaryBytes(jpegRecord.dataUrl);
  if (plainBytes.length > MAX_ENCRYPTED_PLAINTEXT_BYTES && typeof document !== 'undefined') {
    const ab = new ArrayBuffer(plainBytes.byteLength);
    new Uint8Array(ab).set(plainBytes);
    jpegRecord = await compressImageForFirestore({
      file: new Blob([ab], { type: 'image/jpeg' }),
      ownerItemId: options?.ownerItemId ?? plainRecord.ownerItemId,
      name: plainRecord.name,
      maxBytes: MAX_ENCRYPTED_PLAINTEXT_BYTES,
      forcedId: options?.forcedId ?? plainRecord.id,
      createdAt: plainRecord.createdAt,
    });
    plainBytes = dataUrlToBinaryBytes(jpegRecord.dataUrl);
  }

  const encrypted = await encryptBytesWithKey(plainBytes, encryptionKey);
  const cipherBytes = base64ToBytes(encrypted.ciphertextBase64);

  return {
    id: sanitizeImageDocId(options?.forcedId ?? jpegRecord.id),
    ownerItemId: sanitizeImageDocId(options?.ownerItemId ?? jpegRecord.ownerItemId),
    name: 'Encrypted image',
    mimeType: 'application/octet-stream',
    width: 1,
    height: 1,
    sizeBytes: Math.max(1, cipherBytes.length),
    dataUrl: '',
    encryptionVersion: 1,
    ivBase64: encrypted.ivBase64,
    ciphertextBase64: encrypted.ciphertextBase64,
    createdAt: jpegRecord.createdAt,
  };
}

export async function prepareDecryptedImageRecord(
  storedRecord: StoredImageRecord,
  encryptionKey: CryptoKey
): Promise<StoredImageRecord> {
  if (storedRecord.mimeType === 'image/jpeg') {
    return storedRecord;
  }
  if (!storedRecord.ivBase64 || !storedRecord.ciphertextBase64) {
    throw new Error('Encrypted image record is missing ciphertext.');
  }
  const plainBytes = await decryptBytesWithKey(
    storedRecord.ivBase64,
    storedRecord.ciphertextBase64,
    encryptionKey
  );
  const dims = readJpegDimensions(plainBytes);
  const dataUrl = `data:image/jpeg;base64,${bytesToBase64(plainBytes)}`;
  return {
    id: storedRecord.id,
    ownerItemId: storedRecord.ownerItemId,
    name: 'Sketch',
    mimeType: 'image/jpeg',
    width: dims.width,
    height: dims.height,
    sizeBytes: Math.max(1, plainBytes.length),
    dataUrl,
    createdAt: storedRecord.createdAt,
  };
}

export async function saveImage(options: SaveImageOptions): Promise<SaveImageResult> {
  const uid = getUidOrThrow(options.uid);
  const plainRecord = await compressImageForFirestore({
    file: options.file,
    ownerItemId: options.ownerItemId,
    name: options.name,
    variant: options.variant,
    maxDimension: options.maxDimension,
    maxBytes: options.encryptionKey ? MAX_ENCRYPTED_PLAINTEXT_BYTES : MAX_IMAGE_BYTES,
    forcedId: options.forcedId,
  });

  const recordToStore = options.encryptionKey
    ? await prepareEncryptedImageRecord(plainRecord, options.encryptionKey)
    : plainRecord;

  const path = `users/${uid}/images/${recordToStore.id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'images', recordToStore.id), recordToStore);
    recordFirestoreWrites(1);
    const cacheKey = `${uid}:${recordToStore.id}`;
    imageMemoryCache.set(cacheKey, recordToStore);
    if (options.encryptionKey) {
      decryptedSketchCache.set(cacheKey, plainRecord);
    }
    return {
      id: plainRecord.id,
      ref: `file://${plainRecord.id}`,
      record: plainRecord,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveCanvasImageWithThumbnail(options: {
  file: Blob | File;
  ownerItemId?: string;
  name?: string;
  highDetail?: boolean;
  uid?: string;
}): Promise<SaveCanvasImageResult> {
  const uid = getUidOrThrow(options.uid);
  const now = Date.now();
  const suffix = Math.random().toString(36).slice(2, 6);
  const fullId = `file-${now.toString(36)}-${suffix}`;
  const thumbId = `thumb-${now.toString(36)}-${suffix}`;

  const [fullRecord, thumbRecord] = await Promise.all([
    compressImageForFirestore({
      file: options.file,
      ownerItemId: options.ownerItemId,
      name: options.name,
      variant: options.highDetail ? 'high' : 'image',
      forcedId: fullId,
      createdAt: now,
    }),
    compressImageForFirestore({
      file: options.file,
      ownerItemId: options.ownerItemId,
      name: options.name ? `thumb-${options.name}` : 'thumb.jpg',
      variant: 'thumbnail',
      forcedId: thumbId,
      createdAt: now,
    }),
  ]);

  const batch = writeBatch(db);
  batch.set(doc(db, 'users', uid, 'images', fullRecord.id), fullRecord);
  batch.set(doc(db, 'users', uid, 'images', thumbRecord.id), thumbRecord);
  try {
    await batch.commit();
    recordFirestoreWrites(2);
    imageMemoryCache.set(`${uid}:${fullRecord.id}`, fullRecord);
    imageMemoryCache.set(`${uid}:${thumbRecord.id}`, thumbRecord);
    return {
      full: { id: fullRecord.id, ref: `file://${fullRecord.id}`, record: fullRecord },
      thumbnail: { id: thumbRecord.id, ref: `file://${thumbRecord.id}`, record: thumbRecord },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/images`);
  }
}

export function getCachedImage(
  refOrId: string,
  uidOverride?: string,
  allowDecrypted = false
): StoredImageRecord | null {
  const cleanId = normalizeImageId(refOrId);
  if (!cleanId) return null;
  const uid = uidOverride ?? auth.currentUser?.uid ?? '';
  if (!uid) return null;
  const cacheKey = `${uid}:${cleanId}`;
  if (allowDecrypted) {
    const dec = decryptedSketchCache.get(cacheKey);
    if (dec) return dec;
  }
  const stored = imageMemoryCache.get(cacheKey);
  if (!stored || stored.mimeType === 'application/octet-stream') {
    return null;
  }
  return stored;
}

export async function fetchRawStoredImageRecord(
  refOrId: string,
  uidOverride?: string
): Promise<StoredImageRecord | null> {
  const cleanId = normalizeImageId(refOrId);
  if (!cleanId) return null;
  const uid = uidOverride ?? auth.currentUser?.uid ?? '';
  if (!uid) return null;
  const cacheKey = `${uid}:${cleanId}`;
  const cached = imageMemoryCache.get(cacheKey);
  if (cached) return cached;

  const path = `users/${uid}/images/${cleanId}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'images', cleanId));
    if (snap.exists()) {
      const rec = snap.data() as StoredImageRecord;
      imageMemoryCache.set(cacheKey, rec);
      return rec;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
  return null;
}

export async function loadImage(
  refOrId: string,
  uidOverride?: string,
  decryptKey?: CryptoKey | null
): Promise<StoredImageRecord | null> {
  const cleanId = normalizeImageId(refOrId);
  if (!cleanId) return null;

  const uid = uidOverride ?? auth.currentUser?.uid ?? '';
  if (!uid) return null;

  const cacheKey = `${uid}:${cleanId}`;
  if (decryptKey) {
    const decrypted = decryptedSketchCache.get(cacheKey);
    if (decrypted) return decrypted;
  }

  const resolveRecord = async (rec: StoredImageRecord): Promise<StoredImageRecord | null> => {
    if (rec.mimeType === 'application/octet-stream') {
      if (!decryptKey) return null;
      const existingDec = decryptedSketchCache.get(cacheKey);
      if (existingDec) return existingDec;
      try {
        const plain = await prepareDecryptedImageRecord(rec, decryptKey);
        decryptedSketchCache.set(cacheKey, plain);
        return plain;
      } catch {
        return null;
      }
    }
    return rec;
  };

  const cached = imageMemoryCache.get(cacheKey);
  if (cached) return resolveRecord(cached);

  const loadKey = decryptKey ? `${cacheKey}:dec` : cacheKey;
  const inflight = inflightLoads.get(loadKey);
  if (inflight) return inflight;

  const promise = (async () => {
    const rec = await fetchRawStoredImageRecord(cleanId, uid);
    if (rec) {
      return resolveRecord(rec);
    }

    // Fallback: if local backup still has an un-migrated IndexedDB blob, decode once for preview
    try {
      const localRec = await getFileRecord(cleanId);
      if (localRec?.blob) {
        const dataUrl = await blobToDataUrl(localRec.blob);
        const fallback: StoredImageRecord = {
          id: cleanId,
          ownerItemId: 'local_backup',
          name: localRec.name,
          mimeType: 'image/jpeg',
          width: 1,
          height: 1,
          sizeBytes: localRec.size,
          dataUrl,
          createdAt: localRec.createdAt,
        };
        imageMemoryCache.set(cacheKey, fallback);
        return fallback;
      }
    } catch {
      // Ignore fallback error
    }
    return null;
  })();

  inflightLoads.set(loadKey, promise);
  try {
    return await promise;
  } finally {
    inflightLoads.delete(loadKey);
  }
}

export function clearDecryptedJournalImagesFromCache(uid?: string): void {
  if (!uid) {
    decryptedSketchCache.clear();
    return;
  }
  const prefix = `${uid}:`;
  for (const key of Array.from(decryptedSketchCache.keys())) {
    if (key.startsWith(prefix)) {
      decryptedSketchCache.delete(key);
    }
  }
}

export function clearImageMemoryCache(uid?: string): void {
  clearDecryptedJournalImagesFromCache(uid);
  if (!uid) {
    imageMemoryCache.clear();
    return;
  }
  const prefix = `${uid}:`;
  for (const key of Array.from(imageMemoryCache.keys())) {
    if (key.startsWith(prefix)) {
      imageMemoryCache.delete(key);
    }
  }
}

export async function deleteImage(
  refOrId: string,
  uidOverride?: string
): Promise<void> {
  const cleanId = normalizeImageId(refOrId);
  if (!cleanId) return;
  const uid = getUidOrThrow(uidOverride);
  const path = `users/${uid}/images/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'images', cleanId));
    recordFirestoreWrites(1);
    const cacheKey = `${uid}:${cleanId}`;
    imageMemoryCache.delete(cacheKey);
    decryptedSketchCache.delete(cacheKey);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listUserImages(
  uidOverride?: string
): Promise<StoredImageRecord[]> {
  const uid = getUidOrThrow(uidOverride);
  const path = `users/${uid}/images`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'images'), limit(2000))
    );
    const out: StoredImageRecord[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data() as StoredImageRecord;
      imageMemoryCache.set(`${uid}:${data.id}`, data);
      out.push(data);
    });
    return out;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getImageStorageStats(
  uidOverride?: string
): Promise<ImageStorageStats> {
  const images = await listUserImages(uidOverride);
  let totalBytes = 0;
  for (const img of images) {
    totalBytes += typeof img.sizeBytes === 'number' ? img.sizeBytes : 0;
  }
  return {
    count: images.length,
    totalBytes,
  };
}

export async function serializeAllUserImages(
  uidOverride?: string
): Promise<SerializedFileRecord[]> {
  const images = await listUserImages(uidOverride);
  return images.map((img) => ({
    id: img.id,
    name: img.name,
    mimeType: img.mimeType,
    size: img.sizeBytes,
    createdAt: img.createdAt,
    dataUrl: img.dataUrl,
    ...(img.encryptionVersion === 1
      ? {
          encryptionVersion: 1 as const,
          ivBase64: img.ivBase64,
          ciphertextBase64: img.ciphertextBase64,
        }
      : {}),
  }));
}

export async function saveSerializedImagesBatched(
  uid: string,
  files: SerializedFileRecord[],
  replaceExisting = false
): Promise<void> {
  if (replaceExisting) {
    const existing = await listUserImages(uid);
    for (let i = 0; i < existing.length; i += 450) {
      const batch = writeBatch(db);
      const chunk = existing.slice(i, i + 450);
      for (const img of chunk) {
        batch.delete(doc(db, 'users', uid, 'images', img.id));
        const cacheKey = `${uid}:${img.id}`;
        imageMemoryCache.delete(cacheKey);
        decryptedSketchCache.delete(cacheKey);
      }
      await batch.commit();
      recordFirestoreWrites(chunk.length);
    }
  }

  const prepared: StoredImageRecord[] = [];
  for (const f of files) {
    try {
      if (
        f.mimeType === 'application/octet-stream' &&
        f.encryptionVersion === 1 &&
        typeof f.ivBase64 === 'string' &&
        f.ivBase64.length >= 12 &&
        typeof f.ciphertextBase64 === 'string' &&
        f.ciphertextBase64.length >= 16 &&
        f.ciphertextBase64.length <= 980_000
      ) {
        const cleanId = sanitizeImageDocId(normalizeImageId(f.id));
        const cipherBytes = base64ToBytes(f.ciphertextBase64);
        if (cipherBytes.length < 1 || cipherBytes.length > MAX_IMAGE_BYTES) continue;
        prepared.push({
          id: cleanId,
          ownerItemId: 'imported',
          name: 'Encrypted image',
          mimeType: 'application/octet-stream',
          width: 1,
          height: 1,
          sizeBytes: cipherBytes.length,
          dataUrl: '',
          encryptionVersion: 1,
          ivBase64: f.ivBase64,
          ciphertextBase64: f.ciphertextBase64,
          createdAt: typeof f.createdAt === 'number' && f.createdAt >= 0 ? f.createdAt : Date.now(),
        });
        continue;
      }

      if (!f.dataUrl) continue;
      const res = await fetch(f.dataUrl);
      const blob = await res.blob();
      if (isUnsupportedMediaFile(blob)) continue;
      const compressed = await compressImageForFirestore({
        file: blob,
        ownerItemId: 'imported',
        name: f.name || 'image.jpg',
        variant: f.id.startsWith('thumb-') ? 'thumbnail' : 'high',
        forcedId: f.id,
        createdAt: f.createdAt || Date.now(),
      });
      prepared.push(compressed);
    } catch {
      // Skip invalid or oversized media
    }
  }

  for (let i = 0; i < prepared.length; i += 450) {
    const batch = writeBatch(db);
    const chunk = prepared.slice(i, i + 450);
    for (const img of chunk) {
      batch.set(doc(db, 'users', uid, 'images', img.id), img);
      imageMemoryCache.set(`${uid}:${img.id}`, img);
      if (img.mimeType === 'application/octet-stream') {
        decryptedSketchCache.delete(`${uid}:${img.id}`);
      }
    }
    const path = `users/${uid}/images`;
    try {
      await batch.commit();
      recordFirestoreWrites(chunk.length);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }
}

export async function batchUploadImageRecords(
  uid: string,
  records: StoredImageRecord[]
): Promise<void> {
  for (let i = 0; i < records.length; i += 450) {
    const batch = writeBatch(db);
    const chunk = records.slice(i, i + 450);
    for (const rec of chunk) {
      batch.set(doc(db, 'users', uid, 'images', rec.id), rec);
      const cacheKey = `${uid}:${rec.id}`;
      imageMemoryCache.set(cacheKey, rec);
      if (rec.mimeType === 'application/octet-stream') {
        decryptedSketchCache.delete(cacheKey);
      }
    }
    const path = `users/${uid}/images`;
    try {
      await batch.commit();
      recordFirestoreWrites(chunk.length);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'));
    reader.readAsDataURL(blob);
  });
}
