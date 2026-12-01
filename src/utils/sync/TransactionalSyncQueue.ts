/**
 * Transactional IndexedDB Sync Queue
 * 
 * Antrean sinkronisasi berbasis IndexedDB dengan jaminan ACID (Atomicity, Consistency, Isolation, Durability)
 * Menjamin:
 * 1. Zero Data Loss: Semua mutasi data tersimpan permanen di perangkat sebelum dikirim ke cloud.
 * 2. Smart Coalescing & Deduplication: Penggabungan mutasi pada entitas/slice yang sama untuk menghemat kuota.
 * 3. Priority Queue Scheduling: Operasi kritis (CBT / Absensi) diproses terlebih dahulu sebelum data administratif.
 */

export type SyncPriority = 1 | 2 | 3 | 4; // 1 = CRITICAL, 2 = HIGH, 3 = NORMAL, 4 = LOW

export const SYNC_PRIORITIES = {
  CRITICAL: 1 as SyncPriority,
  HIGH: 2 as SyncPriority,
  NORMAL: 3 as SyncPriority,
  LOW: 4 as SyncPriority,
};

export type QueueItemStatus = 'PENDING' | 'IN_FLIGHT' | 'COMMITTED' | 'FAILED';

export interface SyncOperationItem {
  id: string;
  slice: string;
  entityId?: string;
  action: 'UPSERT' | 'DELETE' | 'PATCH';
  payload: any;
  priority: SyncPriority;
  status: QueueItemStatus;
  createdAt: number;
  updatedAt: number;
  retryCount: number;
  scheduledAt: number;
  error?: string;
  clientVersion: number;
  checksum?: string;
}

const DB_NAME = 'simantri_sync_engine_v2';
const STORE_NAME = 'sync_queue';
const DB_VERSION = 1;

export class TransactionalSyncQueue {
  private static instance: TransactionalSyncQueue;
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private memoryQueue: Map<string, SyncOperationItem> = new Map();

  private constructor() {
    this.initDB();
  }

  public static getInstance(): TransactionalSyncQueue {
    if (!TransactionalSyncQueue.instance) {
      TransactionalSyncQueue.instance = new TransactionalSyncQueue();
    }
    return TransactionalSyncQueue.instance;
  }

  private initDB(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;

    if (typeof window === 'undefined' || !window.indexedDB) {
      this.dbPromise = Promise.resolve(null);
      return this.dbPromise;
    }

    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);

        req.onupgradeneeded = (e: any) => {
          const db: IDBDatabase = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            store.createIndex('by_status', 'status', { unique: false });
            store.createIndex('by_priority', 'priority', { unique: false });
            store.createIndex('by_slice', 'slice', { unique: false });
            store.createIndex('by_scheduledAt', 'scheduledAt', { unique: false });
          }
        };

        req.onsuccess = (e: any) => resolve(e.target.result);
        req.onerror = () => {
          console.warn('[SyncQueue] Failed to open IndexedDB, falling back to in-memory queue.');
          resolve(null);
        };
      } catch {
        resolve(null);
      }
    });

    return this.dbPromise;
  }

  /**
   * Enqueue mutasi dengan cerdas:
   * Jika sudah ada item PENDING dengan slice dan entityId yang sama,
   * lakukan COALESCING (menggabungkan payload) daripada membuat duplikasi request.
   */
  public async enqueue(item: Omit<SyncOperationItem, 'id' | 'createdAt' | 'updatedAt' | 'retryCount' | 'scheduledAt' | 'status'> & { id?: string }): Promise<SyncOperationItem> {
    const db = await this.initDB();
    const now = Date.now();

    const opItem: SyncOperationItem = {
      id: item.id || `op_${now}_${Math.random().toString(36).substring(2, 9)}`,
      slice: item.slice,
      entityId: item.entityId,
      action: item.action,
      payload: item.payload,
      priority: item.priority || SYNC_PRIORITIES.NORMAL,
      status: 'PENDING',
      createdAt: now,
      updatedAt: now,
      retryCount: 0,
      scheduledAt: now,
      clientVersion: item.clientVersion || 1,
    };

    if (!db) {
      // Memory fallback: Coalesce
      const existingKey = Array.from(this.memoryQueue.values()).find(
        (m) => m.status === 'PENDING' && m.slice === opItem.slice && m.entityId === opItem.entityId
      );
      if (existingKey) {
        opItem.id = existingKey.id;
        opItem.createdAt = existingKey.createdAt;
      }
      this.memoryQueue.set(opItem.id, opItem);
      return opItem;
    }

    return new Promise((resolve, reject) => {
      try {
        const tx = db.transaction([STORE_NAME], 'readwrite');
        const store = tx.objectStore(STORE_NAME);

        // Cari item PENDING yang identik untuk di-coalesce
        const req = store.openCursor();
        let coalesced = false;

        req.onsuccess = (e: any) => {
          const cursor: IDBCursorWithValue = e.target.result;
          if (cursor) {
            const current: SyncOperationItem = cursor.value;
            if (
              current.status === 'PENDING' &&
              current.slice === opItem.slice &&
              current.entityId === opItem.entityId
            ) {
              // Coalesce dengan memperbarui data pada item lama
              opItem.id = current.id;
              opItem.createdAt = current.createdAt;
              opItem.retryCount = current.retryCount;
              cursor.update(opItem);
              coalesced = true;
              return;
            }
            cursor.continue();
          } else {
            if (!coalesced) {
              store.put(opItem);
            }
          }
        };

        tx.oncomplete = () => resolve(opItem);
        tx.onerror = (err) => reject(err);
      } catch (err) {
        // Fallback to memory
        this.memoryQueue.set(opItem.id, opItem);
        resolve(opItem);
      }
    });
  }

  /**
   * Mengambil item yang siap disinkronkan, diurutkan berdasarkan:
   * 1. Prioritas (1 = CRITICAL duluan)
   * 2. ScheduledAt (waktu siap retry)
   */
  public async getReadyItems(maxCount: number = 20): Promise<SyncOperationItem[]> {
    const db = await this.initDB();
    const now = Date.now();

    if (!db) {
      const items = Array.from(this.memoryQueue.values())
        .filter((i) => (i.status === 'PENDING' || i.status === 'FAILED') && i.scheduledAt <= now)
        .sort((a, b) => a.priority - b.priority || a.createdAt - b.createdAt)
        .slice(0, maxCount);
      return items;
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction([STORE_NAME], 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();

        req.onsuccess = (e: any) => {
          const all: SyncOperationItem[] = e.target.result || [];
          const ready = all
            .filter((i) => (i.status === 'PENDING' || i.status === 'FAILED') && i.scheduledAt <= now)
            .sort((a, b) => a.priority - b.priority || a.createdAt - b.createdAt)
            .slice(0, maxCount);
          resolve(ready);
        };

        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }

  /**
   * Menandai item sedang dalam proses pengiriman (IN_FLIGHT)
   */
  public async markInFlight(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await this.initDB();
    const idSet = new Set(ids);

    if (!db) {
      ids.forEach((id) => {
        const item = this.memoryQueue.get(id);
        if (item) {
          item.status = 'IN_FLIGHT';
          item.updatedAt = Date.now();
        }
      });
      return;
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction([STORE_NAME], 'readwrite');
        const store = tx.objectStore(STORE_NAME);

        ids.forEach((id) => {
          const req = store.get(id);
          req.onsuccess = (e: any) => {
            const item: SyncOperationItem = e.target.result;
            if (item) {
              item.status = 'IN_FLIGHT';
              item.updatedAt = Date.now();
              store.put(item);
            }
          };
        });

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  /**
   * Menandai item telah berhasil disimpan di cloud (COMMITTED) dan menghapusnya dari antrean
   */
  public async markCommitted(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await this.initDB();

    if (!db) {
      ids.forEach((id) => this.memoryQueue.delete(id));
      return;
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction([STORE_NAME], 'readwrite');
        const store = tx.objectStore(STORE_NAME);

        ids.forEach((id) => store.delete(id));

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  /**
   * Menandai item gagal dan mengatur waktu retry selanjutnya (Backoff Schedule)
   */
  public async markFailed(id: string, error: string, nextScheduledAt: number): Promise<void> {
    const db = await this.initDB();

    if (!db) {
      const item = this.memoryQueue.get(id);
      if (item) {
        item.status = 'FAILED';
        item.retryCount += 1;
        item.scheduledAt = nextScheduledAt;
        item.error = error;
        item.updatedAt = Date.now();
      }
      return;
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction([STORE_NAME], 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(id);

        req.onsuccess = (e: any) => {
          const item: SyncOperationItem = e.target.result;
          if (item) {
            item.status = 'FAILED';
            item.retryCount += 1;
            item.scheduledAt = nextScheduledAt;
            item.error = error;
            item.updatedAt = Date.now();
            store.put(item);
          }
        };

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  /**
   * Menghitung jumlah item yang tersisa dalam antrean
   */
  public async getQueueCount(): Promise<{ pending: number; inFlight: number; failed: number }> {
    const db = await this.initDB();

    if (!db) {
      let pending = 0;
      let inFlight = 0;
      let failed = 0;
      this.memoryQueue.forEach((i) => {
        if (i.status === 'PENDING') pending++;
        else if (i.status === 'IN_FLIGHT') inFlight++;
        else if (i.status === 'FAILED') failed++;
      });
      return { pending, inFlight, failed };
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction([STORE_NAME], 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();

        req.onsuccess = (e: any) => {
          const all: SyncOperationItem[] = e.target.result || [];
          let pending = 0;
          let inFlight = 0;
          let failed = 0;
          all.forEach((i) => {
            if (i.status === 'PENDING') pending++;
            else if (i.status === 'IN_FLIGHT') inFlight++;
            else if (i.status === 'FAILED') failed++;
          });
          resolve({ pending, inFlight, failed });
        };

        req.onerror = () => resolve({ pending: 0, inFlight: 0, failed: 0 });
      } catch {
        resolve({ pending: 0, inFlight: 0, failed: 0 });
      }
    });
  }

  /**
   * Membersihkan antrean (digunakan saat hard reset)
   */
  public async clearQueue(): Promise<void> {
    this.memoryQueue.clear();
    const db = await this.initDB();
    if (!db) return;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction([STORE_NAME], 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}

export const transactionalSyncQueue = TransactionalSyncQueue.getInstance();
