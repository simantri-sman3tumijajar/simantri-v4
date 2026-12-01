/**
 * 100% Standalone Browser Persistent Store & Cross-Tab Reactive Bus
 * Menggunakan localStorage + IndexedDB + BroadcastChannel untuk persistensi lokal instan
 * dan sinkronisasi lintas tab tanpa ketergantungan SDK eksternal.
 */

export type StoreRecordData = Record<string, any>;

export interface StoreUpsertOptions {
  merge?: boolean;
}

export interface StoreRecordSnapshot<T = StoreRecordData> {
  id: string;
  collection: string;
  exists: boolean;
  data: T | null;
}

export interface StoreCollectionChange<T = StoreRecordData> {
  type: 'added' | 'modified' | 'removed';
  id: string;
  data: T | null;
}

export type StoreUnsubscribe = () => void;

const RECORD_PREFIX = 'simantri_store_rec__';
const INDEX_PREFIX = 'simantri_store_idx__';
const CHANNEL_NAME = 'simantri_local_realtime_store_v1';
const IDB_NAME = 'simantri_local_realtime_store';
const IDB_STORE = 'records';

const memoryRecords = new Map<string, StoreRecordData>();
const recordListeners = new Map<string, Set<(snap: StoreRecordSnapshot) => void>>();
const collectionListeners = new Map<
  string,
  Set<(records: Array<{ id: string; data: StoreRecordData }>, changes: StoreCollectionChange[]) => void>
>();

let idbPromise: Promise<IDBDatabase | null> | null = null;
function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };
    const timer = setTimeout(() => finish(null), 1000);
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(IDB_STORE)) {
          database.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
  return idbPromise;
}

async function idbPut(path: string, data: StoreRecordData): Promise<void> {
  try {
    const database = await openIdb();
    if (!database) return;
    const tx = database.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(data, path);
  } catch {
    // Non-fatal
  }
}

async function idbDelete(path: string): Promise<void> {
  try {
    const database = await openIdb();
    if (!database) return;
    const tx = database.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(path);
  } catch {
    // Non-fatal
  }
}

async function idbGet(path: string): Promise<StoreRecordData | null> {
  try {
    const database = await openIdb();
    if (!database) return null;
    return await new Promise((resolve) => {
      const tx = database.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(path);
      req.onsuccess = () => resolve((req.result as StoreRecordData) || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

function buildKey(colPath: string, id: string): string {
  const cleanCol = colPath.replace(/^\/+|\/+$/g, '');
  const cleanId = id.replace(/^\/+|\/+$/g, '');
  return `${cleanCol}/${cleanId}`;
}

function getCollectionIds(colPath: string): string[] {
  if (!colPath) return [];
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(INDEX_PREFIX + colPath);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCollectionIds(colPath: string, ids: string[]): void {
  if (!colPath) return;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(INDEX_PREFIX + colPath, JSON.stringify(Array.from(new Set(ids))));
    }
  } catch {
    // Ignore quota error
  }
}

function addIdToIndex(colPath: string, id: string): void {
  const current = getCollectionIds(colPath);
  if (!current.includes(id)) {
    current.push(id);
    saveCollectionIds(colPath, current);
  }
}

function removeIdFromIndex(colPath: string, id: string): void {
  const current = getCollectionIds(colPath);
  const filtered = current.filter((item) => item !== id);
  if (filtered.length !== current.length) {
    saveCollectionIds(colPath, filtered);
  }
}

function readRawSync(key: string): StoreRecordData | null {
  if (memoryRecords.has(key)) {
    return memoryRecords.get(key) || null;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(RECORD_PREFIX + key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          memoryRecords.set(key, parsed);
          return parsed;
        }
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

async function readRawAsync(key: string): Promise<StoreRecordData | null> {
  const syncVal = readRawSync(key);
  if (syncVal) return syncVal;
  const fromIdb = await idbGet(key);
  if (fromIdb) {
    memoryRecords.set(key, fromIdb);
    return fromIdb;
  }
  return null;
}

function sanitizePayload(data: StoreRecordData): StoreRecordData {
  try {
    return JSON.parse(JSON.stringify(data));
  } catch {
    return { ...data };
  }
}

function writeRawSync(colPath: string, id: string, data: StoreRecordData): void {
  const key = buildKey(colPath, id);
  const clean = sanitizePayload(data);
  memoryRecords.set(key, clean);
  addIdToIndex(colPath, id);
  try {
    if (typeof localStorage !== 'undefined') {
      const serialized = JSON.stringify(clean);
      if (serialized.length < 400_000) {
        localStorage.setItem(RECORD_PREFIX + key, serialized);
      }
    }
  } catch {
    // Fallback cleanly to IndexedDB + memoryRecords if localStorage is tight
  }
  void idbPut(key, clean);
}

function deleteRawSync(colPath: string, id: string): void {
  const key = buildKey(colPath, id);
  memoryRecords.delete(key);
  removeIdFromIndex(colPath, id);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(RECORD_PREFIX + key);
    }
  } catch {
    // Ignore
  }
  void idbDelete(key);
}

let bc: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!bc) {
    try {
      bc = new BroadcastChannel(CHANNEL_NAME);
      bc.onmessage = (ev) => {
        const msg = ev?.data;
        if (!msg || !msg.colPath || !msg.id) return;
        const key = buildKey(msg.colPath, msg.id);
        if (msg.type === 'UPSERT' && msg.data) {
          memoryRecords.set(key, msg.data);
          addIdToIndex(msg.colPath, msg.id);
          notifySubscribers(msg.colPath, msg.id, msg.changeType || 'modified');
        } else if (msg.type === 'DELETE') {
          memoryRecords.delete(key);
          removeIdFromIndex(msg.colPath, msg.id);
          notifySubscribers(msg.colPath, msg.id, 'removed');
        }
      };
    } catch {
      return null;
    }
  }
  return bc;
}

if (typeof window !== 'undefined') {
  getChannel();
  window.addEventListener('storage', (e) => {
    if (e.key && e.key.startsWith(RECORD_PREFIX)) {
      const key = e.key.slice(RECORD_PREFIX.length);
      const parts = key.split('/');
      const id = parts.pop() || '';
      const colPath = parts.join('/');
      if (!colPath || !id) return;
      if (e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          memoryRecords.set(key, parsed);
          addIdToIndex(colPath, id);
          notifySubscribers(colPath, id, 'modified');
        } catch {}
      } else {
        memoryRecords.delete(key);
        removeIdFromIndex(colPath, id);
        notifySubscribers(colPath, id, 'removed');
      }
    }
  });
}

function listRecordsSync(colPath: string): Array<{ id: string; data: StoreRecordData }> {
  const ids = getCollectionIds(colPath);
  const results: Array<{ id: string; data: StoreRecordData }> = [];
  ids.forEach((id) => {
    const d = readRawSync(buildKey(colPath, id));
    if (d !== null) {
      results.push({ id, data: { ...d } });
    }
  });
  return results;
}

function notifySubscribers(
  colPath: string,
  id: string,
  changeType: 'added' | 'modified' | 'removed'
): void {
  const key = buildKey(colPath, id);
  const rSet = recordListeners.get(key);
  if (rSet && rSet.size > 0) {
    const data = changeType === 'removed' ? null : readRawSync(key);
    const snap: StoreRecordSnapshot = {
      id,
      collection: colPath,
      exists: data !== null,
      data: data ? { ...data } : null,
    };
    rSet.forEach((cb) => {
      try {
        cb(snap);
      } catch {}
    });
  }

  const cSet = collectionListeners.get(colPath);
  if (cSet && cSet.size > 0) {
    const records = listRecordsSync(colPath);
    const changedRec = changeType === 'removed' ? null : readRawSync(key);
    const changes: StoreCollectionChange[] = [
      {
        type: changeType,
        id,
        data: changedRec ? { ...changedRec } : null,
      },
    ];
    cSet.forEach((cb) => {
      try {
        cb(records, changes);
      } catch {}
    });
  }
}

export async function getStoreRecord<T = StoreRecordData>(
  colPath: string,
  id: string
): Promise<StoreRecordSnapshot<T>> {
  const key = buildKey(colPath, id);
  const data = await readRawAsync(key);
  return {
    id,
    collection: colPath,
    exists: data !== null,
    data: data ? ({ ...data } as T) : null,
  };
}

export async function listStoreRecords<T = StoreRecordData>(
  colPath: string
): Promise<Array<{ id: string; data: T }>> {
  const ids = getCollectionIds(colPath);
  await Promise.all(ids.map((id) => readRawAsync(buildKey(colPath, id))));
  return listRecordsSync(colPath) as Array<{ id: string; data: T }>;
}

export async function upsertStoreRecord(
  colPath: string,
  id: string,
  data: StoreRecordData,
  options?: StoreUpsertOptions
): Promise<void> {
  const key = buildKey(colPath, id);
  const existing = readRawSync(key);
  const isNew = existing === null;
  const base: StoreRecordData = options?.merge && existing ? { ...existing } : {};
  const merged: StoreRecordData = { ...base };

  Object.entries(data || {}).forEach(([k, v]) => {
    if (v !== undefined) {
      merged[k] = v;
    }
  });

  writeRawSync(colPath, id, merged);

  const changeType: 'added' | 'modified' = isNew ? 'added' : 'modified';
  notifySubscribers(colPath, id, changeType);

  try {
    getChannel()?.postMessage({
      type: 'UPSERT',
      colPath,
      id,
      data: merged,
      changeType,
    });
  } catch {}
}

export async function appendUniqueToRecordField(
  colPath: string,
  id: string,
  field: string,
  item: any
): Promise<void> {
  const key = buildKey(colPath, id);
  const existing = (await readRawAsync(key)) || {};
  const arr = Array.isArray(existing[field]) ? [...existing[field]] : [];
  const serialized = typeof item === 'object' ? JSON.stringify(item) : String(item);
  const alreadyExists = arr.some(
    (ex) => (typeof ex === 'object' ? JSON.stringify(ex) : String(ex)) === serialized
  );
  if (!alreadyExists) {
    arr.push(item);
  }
  await upsertStoreRecord(colPath, id, { [field]: arr }, { merge: true });
}

export async function deleteStoreRecord(colPath: string, id: string): Promise<void> {
  deleteRawSync(colPath, id);
  notifySubscribers(colPath, id, 'removed');
  try {
    getChannel()?.postMessage({
      type: 'DELETE',
      colPath,
      id,
    });
  } catch {}
}

export async function clearStoreCollection(colPath: string): Promise<void> {
  const ids = getCollectionIds(colPath);
  for (const id of ids) {
    await deleteStoreRecord(colPath, id);
  }
}

export function subscribeStoreRecord<T = StoreRecordData>(
  colPath: string,
  id: string,
  onUpdate: (snap: StoreRecordSnapshot<T>) => void
): StoreUnsubscribe {
  const key = buildKey(colPath, id);
  let set = recordListeners.get(key);
  if (!set) {
    set = new Set();
    recordListeners.set(key, set);
  }
  set.add(onUpdate as any);

  queueMicrotask(async () => {
    if (!recordListeners.get(key)?.has(onUpdate as any)) return;
    const snap = await getStoreRecord<T>(colPath, id);
    if (!recordListeners.get(key)?.has(onUpdate as any)) return;
    onUpdate(snap);
  });

  return () => {
    recordListeners.get(key)?.delete(onUpdate as any);
  };
}

export function subscribeStoreCollection<T = StoreRecordData>(
  colPath: string,
  onUpdate: (records: Array<{ id: string; data: T }>, changes: StoreCollectionChange<T>[]) => void
): StoreUnsubscribe {
  let set = collectionListeners.get(colPath);
  if (!set) {
    set = new Set();
    collectionListeners.set(colPath, set);
  }
  set.add(onUpdate as any);

  queueMicrotask(async () => {
    if (!collectionListeners.get(colPath)?.has(onUpdate as any)) return;
    const records = await listStoreRecords<T>(colPath);
    if (!collectionListeners.get(colPath)?.has(onUpdate as any)) return;
    const initialChanges: StoreCollectionChange<T>[] = records.map((r) => ({
      type: 'added',
      id: r.id,
      data: r.data,
    }));
    onUpdate(records, initialChanges);
  });

  return () => {
    collectionListeners.get(colPath)?.delete(onUpdate as any);
  };
}
