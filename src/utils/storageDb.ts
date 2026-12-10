import type {
  ActivityEvent,
  ItemVersion,
  LegacyBackupRecord,
  StoredFileRecord,
  WorkspaceItem,
} from '../types/workspace.ts';

const DB_NAME = 'atelier_board_db';
const DB_VERSION = 3;

export const STORE_ITEMS = 'items';
export const STORE_VERSIONS = 'versions';
export const STORE_FILES = 'files';
export const STORE_SETTINGS = 'settings';
export const STORE_EVENTS = 'events';
const LEGACY_KV_STORE = 'kv';

export const LEGACY_LS_KEYS = [
  'atelier_board_state_v1',
  'atelier_board_appearance_v1',
  'atelier_saved_views_v1',
  'atelier_actor_name',
] as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_ITEMS)) {
          const itemStore = db.createObjectStore(STORE_ITEMS, { keyPath: 'id' });
          itemStore.createIndex('type', 'type', { unique: false });
          itemStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_VERSIONS)) {
          const verStore = db.createObjectStore(STORE_VERSIONS, { keyPath: 'id' });
          verStore.createIndex('itemId', 'itemId', { unique: false });
          verStore.createIndex('timestamp', 'timestamp', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_FILES)) {
          const fileStore = db.createObjectStore(STORE_FILES, { keyPath: 'id' });
          fileStore.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
          db.createObjectStore(STORE_SETTINGS);
        }
        if (!db.objectStoreNames.contains(STORE_EVENTS)) {
          const eventStore = db.createObjectStore(STORE_EVENTS, { keyPath: 'id' });
          eventStore.createIndex('timestamp', 'timestamp', { unique: false });
          eventStore.createIndex('itemId', 'itemId', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// --- Settings Store ---

export async function getSetting<T>(key: string): Promise<T | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_SETTINGS, 'readonly');
    const val = await requestToPromise<T | undefined>(
      tx.objectStore(STORE_SETTINGS).get(key)
    );
    return val ?? null;
  } catch {
    return null;
  }
}

export async function setSetting<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_SETTINGS, 'readwrite');
    tx.objectStore(STORE_SETTINGS).put(value, key);
    await transactionDone(tx);
  } catch {
    // Ignore IDB write error
  }
}

export async function deleteSetting(key: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_SETTINGS, 'readwrite');
    tx.objectStore(STORE_SETTINGS).delete(key);
    await transactionDone(tx);
  } catch {
    // Ignore
  }
}

export async function getAllSettings(): Promise<Record<string, unknown>> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_SETTINGS, 'readonly');
    const store = tx.objectStore(STORE_SETTINGS);
    const keys = await requestToPromise<IDBValidKey[]>(store.getAllKeys());
    const values = await requestToPromise<unknown[]>(store.getAll());
    const out: Record<string, unknown> = {};
    keys.forEach((k, idx) => {
      out[String(k)] = values[idx];
    });
    return out;
  } catch {
    return {};
  }
}

// --- Legacy KV reader (for v1 -> v2 automatic migration) ---

export async function getLegacyKv<T>(key: string): Promise<T | null> {
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(LEGACY_KV_STORE)) return null;
    const tx = db.transaction(LEGACY_KV_STORE, 'readonly');
    const val = await requestToPromise<T | undefined>(
      tx.objectStore(LEGACY_KV_STORE).get(key)
    );
    return val ?? null;
  } catch {
    return null;
  }
}

// --- Items Store ---

export async function getAllItems(): Promise<WorkspaceItem[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_ITEMS, 'readonly');
    const list = await requestToPromise<WorkspaceItem[]>(
      tx.objectStore(STORE_ITEMS).getAll()
    );
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export async function getItemById(id: string): Promise<WorkspaceItem | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_ITEMS, 'readonly');
    const item = await requestToPromise<WorkspaceItem | undefined>(
      tx.objectStore(STORE_ITEMS).get(id)
    );
    return item ?? null;
  } catch {
    return null;
  }
}

export async function putItem(item: WorkspaceItem): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_ITEMS, 'readwrite');
    tx.objectStore(STORE_ITEMS).put(item);
    await transactionDone(tx);
  } catch {
    // Ignore IDB write error
  }
}

export async function replaceAllItems(items: WorkspaceItem[]): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_ITEMS, 'readwrite');
    const store = tx.objectStore(STORE_ITEMS);
    store.clear();
    for (const item of items) {
      store.put(item);
    }
    await transactionDone(tx);
  } catch {
    // Ignore IDB write error
  }
}

export async function deleteItemRecord(id: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_ITEMS, 'readwrite');
    tx.objectStore(STORE_ITEMS).delete(id);
    await transactionDone(tx);
  } catch {
    // Ignore
  }
}

// --- Versions Store ---

export async function getAllVersions(): Promise<ItemVersion[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_VERSIONS, 'readonly');
    const list = await requestToPromise<ItemVersion[]>(
      tx.objectStore(STORE_VERSIONS).getAll()
    );
    return Array.isArray(list) ? list.sort((a, b) => b.timestamp - a.timestamp) : [];
  } catch {
    return [];
  }
}

export async function getVersionsForItem(itemId: string): Promise<ItemVersion[]> {
  const all = await getAllVersions();
  return all.filter((v) => v.itemId === itemId);
}

export async function putVersion(version: ItemVersion): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_VERSIONS, 'readwrite');
    tx.objectStore(STORE_VERSIONS).put(version);
    await transactionDone(tx);
  } catch {
    // Ignore
  }
}

export async function replaceAllVersions(versions: ItemVersion[]): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_VERSIONS, 'readwrite');
    const store = tx.objectStore(STORE_VERSIONS);
    store.clear();
    for (const v of versions) {
      store.put(v);
    }
    await transactionDone(tx);
  } catch {
    // Ignore
  }
}

// --- Events Store ---

export async function getAllEvents(): Promise<ActivityEvent[]> {
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(STORE_EVENTS)) return [];
    const tx = db.transaction(STORE_EVENTS, 'readonly');
    const list = await requestToPromise<ActivityEvent[]>(
      tx.objectStore(STORE_EVENTS).getAll()
    );
    return Array.isArray(list)
      ? list.sort((a, b) => b.timestamp - a.timestamp)
      : [];
  } catch {
    return [];
  }
}

export async function putEvent(event: ActivityEvent): Promise<void> {
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(STORE_EVENTS)) return;
    const tx = db.transaction(STORE_EVENTS, 'readwrite');
    tx.objectStore(STORE_EVENTS).put(event);
    await transactionDone(tx);
  } catch {
    // Ignore
  }
}

export async function putEvents(events: ActivityEvent[]): Promise<void> {
  if (events.length === 0) return;
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(STORE_EVENTS)) return;
    const tx = db.transaction(STORE_EVENTS, 'readwrite');
    const store = tx.objectStore(STORE_EVENTS);
    for (const evt of events) {
      store.put(evt);
    }
    await transactionDone(tx);
  } catch {
    // Ignore
  }
}

export async function deleteEventRecord(id: string): Promise<void> {
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(STORE_EVENTS)) return;
    const tx = db.transaction(STORE_EVENTS, 'readwrite');
    tx.objectStore(STORE_EVENTS).delete(id);
    await transactionDone(tx);
  } catch {
    // Ignore
  }
}

export async function replaceAllEvents(events: ActivityEvent[]): Promise<void> {
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(STORE_EVENTS)) return;
    const tx = db.transaction(STORE_EVENTS, 'readwrite');
    const store = tx.objectStore(STORE_EVENTS);
    store.clear();
    for (const evt of events) {
      store.put(evt);
    }
    await transactionDone(tx);
  } catch {
    // Ignore
  }
}

// --- Files Store (images stored as Blobs) ---

export async function saveFileBlob(
  blob: Blob,
  name = 'image',
  forcedId?: string
): Promise<StoredFileRecord> {
  const record: StoredFileRecord = {
    id:
      forcedId ??
      `file-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    mimeType: blob.type || 'image/png',
    size: blob.size,
    createdAt: Date.now(),
    blob,
  };
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_FILES, 'readwrite');
    tx.objectStore(STORE_FILES).put(record);
    await transactionDone(tx);
  } catch {
    // Ignore
  }
  return record;
}

export async function getFileRecord(id: string): Promise<StoredFileRecord | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_FILES, 'readonly');
    const rec = await requestToPromise<StoredFileRecord | undefined>(
      tx.objectStore(STORE_FILES).get(id)
    );
    return rec ?? null;
  } catch {
    return null;
  }
}

export async function getAllFiles(): Promise<StoredFileRecord[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_FILES, 'readonly');
    const list = await requestToPromise<StoredFileRecord[]>(
      tx.objectStore(STORE_FILES).getAll()
    );
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export async function replaceAllFiles(records: StoredFileRecord[]): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_FILES, 'readwrite');
    const store = tx.objectStore(STORE_FILES);
    store.clear();
    for (const r of records) {
      store.put(r);
    }
    await transactionDone(tx);
  } catch {
    // Ignore
  }
}

export async function deleteFileRecord(id: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_FILES, 'readwrite');
    tx.objectStore(STORE_FILES).delete(id);
    await transactionDone(tx);
  } catch {
    // Ignore
  }
}

// --- Legacy Backup Inspection & Explicit User Cleanup ---

export async function getLegacyBackupStatus(): Promise<{
  exists: boolean;
  record: LegacyBackupRecord | null;
}> {
  const rec = await getSetting<LegacyBackupRecord>('legacy_backup_v1');
  if (rec) return { exists: true, record: rec };

  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    const hasLs = LEGACY_LS_KEYS.some((k) => {
      try {
        return localStorage.getItem(k) !== null;
      } catch {
        return false;
      }
    });
    if (hasLs) {
      return { exists: true, record: null };
    }
  }
  return { exists: false, record: null };
}

export async function clearLegacyBackupStorage(): Promise<void> {
  await deleteSetting('legacy_backup_v1');
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    for (const key of LEGACY_LS_KEYS) {
      try {
        localStorage.removeItem(key);
      } catch {
        // Ignore
      }
    }
  }
}

export async function clearAllLocalDataStores(): Promise<void> {
  await clearLegacyBackupStorage();
  try {
    const db = await openDb();
    const storeNames = [
      STORE_ITEMS,
      STORE_VERSIONS,
      STORE_FILES,
      STORE_SETTINGS,
      STORE_EVENTS,
      LEGACY_KV_STORE,
    ].filter((name) => db.objectStoreNames.contains(name));
    if (storeNames.length > 0) {
      const tx = db.transaction(storeNames, 'readwrite');
      for (const name of storeNames) {
        tx.objectStore(name).clear();
      }
      await transactionDone(tx);
    }
  } catch {
    // Ignore IDB clear error
  }
}

export async function hasLocalWorkspaceStorage(): Promise<boolean> {
  try {
    const [items, files, versions, events, settings, legacy] = await Promise.all([
      getAllItems(),
      getAllFiles(),
      getAllVersions(),
      getAllEvents(),
      getAllSettings(),
      getLegacyBackupStatus(),
    ]);
    if (legacy.exists) return true;
    if (items.length > 0 || files.length > 0 || versions.length > 0 || events.length > 0) {
      return true;
    }
    const meaningfulKeys = Object.keys(settings).filter(
      (k) => k !== 'migration_complete_v1' && k !== 'cloud_migration_dismissed'
    );
    return meaningfulKeys.length > 0;
  } catch {
    return false;
  }
}

// Backward-compatible aliases if anything still imports idbGet/idbSet
export async function idbGet<T>(key: string): Promise<T | null> {
  return getSetting<T>(key);
}

export async function idbSet<T>(key: string, value: T): Promise<void> {
  return setSetting(key, value);
}
