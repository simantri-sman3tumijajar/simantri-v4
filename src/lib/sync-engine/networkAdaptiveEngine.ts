/**
 * Universal Real-Time Data Synchronization - Layer 3: Adaptive Multi-ISP Network & Offline Queue Engine
 *
 * Designed for diverse Indonesian ISP & mobile conditions (Telkomsel, Indosat, XL, Tri, Smartfren,
 * IndiHome, Biznet, School Wi-Fi):
 * 1. Network Telemetry & Quality Profiling:
 *    - Network Information API (`effectiveType`, `rtt`, `downlink`, `saveData`) + Active Ping EMA.
 * 2. Adaptive Dispatch & Payload Compression:
 *    - TIER_HIGH_SPEED (4G/5G/Fiber, RTT <= 120ms): 0-50ms real-time stream dispatch.
 *    - TIER_BALANCED / TIER_CONSTRAINED (3G/weak 4G, RTT > 120ms): 150-300ms request coalescing
 *      with delta-only patch compression (strips heavy base64 assets when constrained).
 *    - TIER_OFFLINE: Persists every mutation to IndexedDB + LocalStorage Offline Mutation Queue.
 * 3. Offline-to-Online Auto-Recovery:
 *    - Automatic sequential flush on `online`, `visibilitychange` (visible), and `pageshow`.
 * 4. Field-Level Last-Write-Wins (LWW) Conflict Resolution.
 * 5. Zero Memory Leaks: Clean `destroy()` tearing down all listeners & timers.
 */

import {
  NetworkStatus,
  NetworkAdaptiveTier,
  QueueItem,
  SyncEvent,
  SyncPriority,
  ConflictResolution,
} from './types';
import { cloudRealtimeSyncEngine } from './cloudRealtimeSync';
import { coalesceSyncEvents, mergeEntityFieldLevelLWW } from './conflictResolver';
import {
  deleteOutboxMutation,
  getAllOutboxMutations,
  OutboxMutationItem,
  putOutboxMutation,
} from '../../utils/unifiedPersistenceEngine';

const IDB_NAME = 'simantri_offline_queue_v3';
const STORE_NAME = 'pending_mutations';
const IDB_VERSION = 1;
const STORAGE_BACKUP_KEY = 'simantri_queue_backup';

export class NetworkAdaptiveEngine {
  private static instance: NetworkAdaptiveEngine;

  private isOnline: boolean = typeof navigator !== 'undefined' ? navigator.onLine : true;
  private effectiveType: 'slow-2g' | '2g' | '3g' | '4g' | 'wifi' | 'unknown' = '4g';
  private downlinkMbps: number = 10.0;
  private rttMs: number = 35;
  private jitterMs: number = 5;
  private saveData: boolean = false;
  private lastProbeLatency: number = 35;
  private lastProbeTimestamp: number = Date.now();

  private userPreference: 'auto' | 'high_speed' | 'balanced' | 'ultra_saver' = 'auto';
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private memoryQueue: Map<string, QueueItem> = new Map();
  private isProcessingQueue: boolean = false;
  private isDestroyed: boolean = false;
  private scheduledBatchTimer: ReturnType<typeof setTimeout> | null = null;
  private telemetryProbeTimer: ReturnType<typeof setInterval> | null = null;
  private initialDrainTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners: Set<(status: NetworkStatus) => void> = new Set();

  private constructor() {
    this.loadUserPreference();
    this.hydrateBackupQueueFromLocalStorage();
    this.initNetworkListeners();
    this.refreshConnectionMetrics();
    this.initDatabase().then(() => this.hydrateMemoryQueueFromIndexedDB());
    this.startPeriodicTelemetryProbe();
    this.initialDrainTimer = setTimeout(() => {
      if (!this.isDestroyed && this.isOnline) {
        this.drainQueue();
      }
    }, 1200);
  }

  public static getInstance(): NetworkAdaptiveEngine {
    if (!NetworkAdaptiveEngine.instance) {
      NetworkAdaptiveEngine.instance = new NetworkAdaptiveEngine();
    }
    return NetworkAdaptiveEngine.instance;
  }

  private hydrateBackupQueueFromLocalStorage(): void {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_BACKUP_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((item: QueueItem) => {
          if (item && item.id && (item.status === 'PENDING' || item.status === 'IN_FLIGHT')) {
            item.status = 'PENDING';
            this.memoryQueue.set(item.id, item);
          }
        });
      }
    } catch {}
  }

  private async hydrateMemoryQueueFromIndexedDB(): Promise<void> {
    try {
      const db = await this.initDatabase();
      if (db && !this.isDestroyed) {
        const items = await new Promise<QueueItem[]>((resolve) => {
          try {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => resolve([]);
          } catch {
            resolve([]);
          }
        });
        items.forEach((item) => {
          if (item && item.id && (item.status === 'PENDING' || item.status === 'IN_FLIGHT' || item.status === 'FAILED')) {
            item.status = 'PENDING';
            item.retryCount = Math.min(item.retryCount || 0, 2);
            item.scheduledAt = Date.now();
            this.memoryQueue.set(item.id, item);
          }
        });
      }

      // Also sync state with unified outbox store for any missed items
      const unifiedItems = await getAllOutboxMutations();
      for (const u of unifiedItems) {
        if ((u.status === 'pending' || u.status === 'syncing' || u.status === 'failed') && !this.memoryQueue.has(u.mutationId)) {
          this.memoryQueue.set(u.mutationId, {
            id: u.mutationId,
            event: {
              metadata: {
                id: u.mutationId,
                txId: u.mutationId,
                updatedAt: u.updatedAt,
                updatedAtMs: u.updatedAtMs,
                timestamp: u.updatedAtMs,
                deviceId: u.deviceId,
                tabId: u.tabId,
                version: u.version,
              },
              payload: {
                slice: u.slice as any,
                entityId: u.recordId,
                action: 'PATCH',
                data: u.data,
                delta: u.delta,
              },
              source: 'local',
            },
            status: 'PENDING',
            priority: u.priority,
            retryCount: Math.min(u.retryCount || 0, 2),
            maxRetries: 6,
            createdAt: u.createdAt,
            scheduledAt: Date.now(),
          });
        }
      }
      this.notifyStatusListeners();
    } catch {}
  }

  private loadUserPreference(): void {
    if (typeof window === 'undefined') return;
    try {
      const saved = localStorage.getItem('smantri_data_saver_mode');
      if (saved === 'high_saver' || saved === 'ultra_saver') this.userPreference = 'ultra_saver';
      else if (saved === 'full_speed' || saved === 'high_speed') this.userPreference = 'high_speed';
      else if (saved === 'balanced') this.userPreference = 'balanced';
      else this.userPreference = 'auto';
    } catch {
      this.userPreference = 'auto';
    }
  }

  public setUserPreference(pref: 'auto' | 'high_speed' | 'balanced' | 'ultra_saver'): void {
    this.userPreference = pref;
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(
          'smantri_data_saver_mode',
          pref === 'ultra_saver' ? 'high_saver' : pref === 'high_speed' ? 'full_speed' : pref
        );
      } catch {}
    }
    this.notifyStatusListeners();
  }

  public getUserPreference(): 'auto' | 'high_speed' | 'balanced' | 'ultra_saver' {
    return this.userPreference;
  }

  private handleOnline = (): void => {
    if (this.isDestroyed) return;
    this.isOnline = true;
    this.refreshConnectionMetrics();
    this.notifyStatusListeners();

    // Anti-thundering herd jitter (150ms - 650ms) then immediately drain Offline Mutation Queue
    const jitter = Math.floor(Math.random() * 500) + 150;
    setTimeout(() => {
      if (!this.isDestroyed && navigator.onLine) {
        this.retryFailedMutations().then(() => this.drainQueue());
      }
    }, jitter);
  };

  private handleOffline = (): void => {
    if (this.isDestroyed) return;
    this.isOnline = false;
    this.notifyStatusListeners();
  };

  private handleVisibilityOrWake = (): void => {
    if (this.isDestroyed) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      this.isOnline = true;
      this.refreshConnectionMetrics();
      if (this.memoryQueue.size > 0) {
        this.drainQueue();
      }
    }
  };

  private handleConnectionChange = (): void => {
    if (this.isDestroyed) return;
    this.refreshConnectionMetrics();
    this.notifyStatusListeners();
  };

  private initNetworkListeners(): void {
    if (typeof window === 'undefined') return;

    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);
    window.addEventListener('pageshow', this.handleVisibilityOrWake);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityOrWake);
    }

    const conn = (navigator as any)?.connection || (navigator as any)?.mozConnection || (navigator as any)?.webkitConnection;
    if (conn && typeof conn.addEventListener === 'function') {
      conn.addEventListener('change', this.handleConnectionChange);
    }
  }

  private refreshConnectionMetrics(): void {
    if (typeof navigator === 'undefined') return;
    this.isOnline = navigator.onLine;

    const conn = (navigator as any)?.connection || (navigator as any)?.mozConnection || (navigator as any)?.webkitConnection;
    if (conn) {
      if (typeof conn.downlink === 'number' && conn.downlink > 0) {
        this.downlinkMbps = Math.max(0.05, conn.downlink);
      }
      if (typeof conn.rtt === 'number' && conn.rtt > 0) {
        this.rttMs = Math.max(10, conn.rtt);
      }
      if (conn.effectiveType) this.effectiveType = conn.effectiveType;
      this.saveData = Boolean(conn.saveData);
    }
  }

  /**
   * Active RTT & Jitter telemetry probe against Cloudflare Edge / Express API
   */
  public async probeNetworkLatency(): Promise<number> {
    if (typeof window === 'undefined' || !navigator.onLine || this.isDestroyed) {
      this.isOnline = false;
      return 9999;
    }

    const start = performance.now();
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);

      const res = await fetch(`/api/health?_t=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (res.ok) {
        const rawLatency = Math.max(5, Math.round(performance.now() - start));
        const delta = Math.abs(rawLatency - this.lastProbeLatency);
        this.jitterMs = Math.round(this.jitterMs * 0.7 + delta * 0.3);
        this.rttMs = Math.round(this.rttMs * 0.4 + rawLatency * 0.6);
        this.lastProbeLatency = rawLatency;
        this.lastProbeTimestamp = Date.now();
        this.isOnline = true;
      }
    } catch {
      if (navigator.onLine) {
        this.rttMs = Math.min(3000, this.rttMs + 200);
      }
    }

    this.notifyStatusListeners();
    return this.rttMs;
  }

  private startPeriodicTelemetryProbe(): void {
    if (typeof window === 'undefined') return;
    this.telemetryProbeTimer = setInterval(() => {
      if (
        !this.isDestroyed &&
        document.visibilityState === 'visible' &&
        navigator.onLine &&
        Date.now() - this.lastProbeTimestamp >= 60000
      ) {
        this.probeNetworkLatency();
      }
    }, 90000);
  }

  /**
   * Evaluates current Indonesian ISP network tier and adaptive parameters.
   */
  public getNetworkStatus(): NetworkStatus {
    let tier: NetworkAdaptiveTier = 'TIER_BALANCED';

    if (!this.isOnline) {
      tier = 'TIER_OFFLINE';
    } else if (this.userPreference === 'ultra_saver') {
      tier = 'TIER_CONSTRAINED';
    } else if (this.userPreference === 'high_speed') {
      tier = 'TIER_HIGH_SPEED';
    } else if (this.userPreference === 'balanced') {
      tier = 'TIER_BALANCED';
    } else {
      if (
        this.saveData ||
        this.effectiveType === 'slow-2g' ||
        this.effectiveType === '2g' ||
        this.downlinkMbps < 1.0 ||
        this.rttMs > 300
      ) {
        tier = 'TIER_CONSTRAINED';
      } else if (
        this.effectiveType === '3g' ||
        this.downlinkMbps < 4.0 ||
        this.rttMs > 120
      ) {
        tier = 'TIER_BALANCED';
      } else {
        tier = 'TIER_HIGH_SPEED';
      }
    }

    let recommendedDebounceMs = 180;
    let recommendedBatchWindowMs = 250;
    let maxBatchSize = 25;

    switch (tier) {
      case 'TIER_HIGH_SPEED':
        // Fast 4G/5G/Fiber: instantaneous dispatch
        recommendedDebounceMs = 0;
        recommendedBatchWindowMs = 50;
        maxBatchSize = 50;
        break;
      case 'TIER_BALANCED':
        // Congested 3G/4G: request coalescing 180ms prevents head-of-line blocking
        recommendedDebounceMs = 180;
        recommendedBatchWindowMs = 250;
        maxBatchSize = 25;
        break;
      case 'TIER_CONSTRAINED':
        // Weak cellular / Save-Data: request coalescing 280ms + compressed delta patch
        recommendedDebounceMs = 280;
        recommendedBatchWindowMs = 300;
        maxBatchSize = 15;
        break;
      case 'TIER_OFFLINE':
        recommendedDebounceMs = 5000;
        recommendedBatchWindowMs = 60000;
        maxBatchSize = 100;
        break;
    }

    let speedLabel = `${this.downlinkMbps.toFixed(1)} Mbps`;
    if (this.downlinkMbps < 1) {
      speedLabel = `${Math.round(this.downlinkMbps * 1000)} kb/s`;
    }

    return {
      tier,
      isOnline: this.isOnline,
      effectiveType: this.effectiveType,
      downlinkMbps: this.downlinkMbps,
      rttMs: this.rttMs,
      jitterMs: this.jitterMs,
      saveData: this.saveData,
      speedLabel,
      recommendedDebounceMs,
      recommendedBatchWindowMs,
      maxBatchSize,
      lastProbeTimestamp: this.lastProbeTimestamp,
    };
  }

  private initDatabase(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof window === 'undefined' || !window.indexedDB) {
      this.dbPromise = Promise.resolve(null);
      return this.dbPromise;
    }

    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = (e: any) => {
          const db: IDBDatabase = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            store.createIndex('by_priority', 'priority', { unique: false });
            store.createIndex('by_status', 'status', { unique: false });
            store.createIndex('by_createdAt', 'createdAt', { unique: false });
          }
        };
        req.onsuccess = (e: any) => resolve(e.target.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

    return this.dbPromise;
  }

  /**
   * Enqueues mutation to persistent Offline Mutation Queue with smart coalescing.
   * Identical pending slice mutations are merged using coalesceSyncEvents() to eliminate duplicate packets.
   */
  public async enqueueMutation(
    event: SyncEvent,
    priority: SyncPriority = 'NORMAL',
    options?: { immediate?: boolean }
  ): Promise<QueueItem> {
    // Check if there is an existing PENDING item for the same slice to coalesce
    let coalescedTarget: QueueItem | null = null;
    for (const existing of this.memoryQueue.values()) {
      if (
        existing.status === 'PENDING' &&
        existing.event.payload.slice === event.payload.slice &&
        existing.event.payload.entityId === event.payload.entityId
      ) {
        coalescedTarget = existing;
        break;
      }
    }

    const queueId = coalescedTarget?.id || `q_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const mergedEvent = coalescedTarget ? coalesceSyncEvents(coalescedTarget.event, event) : event;

    const queueItem: QueueItem = {
      id: queueId,
      event: mergedEvent,
      status: 'PENDING',
      priority: coalescedTarget && coalescedTarget.priority === 'CRITICAL' ? 'CRITICAL' : priority,
      retryCount: coalescedTarget?.retryCount || 0,
      maxRetries: 6,
      createdAt: coalescedTarget?.createdAt || Date.now(),
      scheduledAt: Date.now(),
    };

    this.memoryQueue.set(queueId, queueItem);

    // Mirror into Unified Outbox Store for persistent cross-reload outbox protection
    const outboxItem: OutboxMutationItem = {
      mutationId: queueId,
      entityPath: `${mergedEvent.payload.slice}${mergedEvent.payload.entityId ? '.' + mergedEvent.payload.entityId : ''}`,
      slice: mergedEvent.payload.slice,
      recordId: mergedEvent.payload.entityId,
      fieldChanges: mergedEvent.payload.delta?.changedFields,
      delta: mergedEvent.payload.delta,
      data: mergedEvent.payload.data,
      updatedAt: mergedEvent.metadata.updatedAt || new Date().toISOString(),
      updatedAtMs: mergedEvent.metadata.updatedAtMs || Date.now(),
      deviceId: mergedEvent.metadata.deviceId || 'local',
      tabId: mergedEvent.metadata.tabId || 'local',
      version: mergedEvent.metadata.version || 1,
      status: 'pending',
      retryCount: queueItem.retryCount,
      nextRetryAt: queueItem.scheduledAt,
      createdAt: queueItem.createdAt,
      priority: queueItem.priority,
    };
    putOutboxMutation(outboxItem).catch(() => {});

    // Persist immediately to IndexedDB & backup storage
    try {
      const db = await this.initDatabase();
      if (db) {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(queueItem);
      } else {
        this.saveBackupToLocalStorage();
      }
    } catch {
      this.saveBackupToLocalStorage();
    }
    this.saveBackupToLocalStorage();
    this.notifyStatusListeners();

    const status = this.getNetworkStatus();
    if (status.isOnline) {
      if (options?.immediate || priority === 'CRITICAL' || status.recommendedDebounceMs === 0) {
        this.scheduleDrain(0);
      } else {
        this.scheduleDrain(status.recommendedDebounceMs);
      }
    }

    return queueItem;
  }

  private saveBackupToLocalStorage(): void {
    if (typeof window === 'undefined') return;
    try {
      const arr = Array.from(this.memoryQueue.values()).slice(-30);
      localStorage.setItem(STORAGE_BACKUP_KEY, JSON.stringify(arr));
    } catch {}
  }

  private scheduleDrain(delayMs: number): void {
    if (this.isDestroyed) return;
    if (delayMs === 0 && !this.scheduledBatchTimer) {
      this.drainQueue();
      return;
    }
    if (this.scheduledBatchTimer) return;
    this.scheduledBatchTimer = setTimeout(() => {
      this.scheduledBatchTimer = null;
      if (!this.isDestroyed) {
        this.drainQueue();
      }
    }, delayMs);
  }

  /**
   * Flushes Offline Mutation Queue sequentially/batched via compressed /api/state/batch-patch.
   */
  public async drainQueue(): Promise<void> {
    if (this.isDestroyed || this.isProcessingQueue || !this.isOnline) return;
    this.isProcessingQueue = true;

    try {
      let pendingItems: QueueItem[] = [];
      const db = await this.initDatabase();

      if (db) {
        pendingItems = await new Promise<QueueItem[]>((resolve) => {
          try {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => resolve(Array.from(this.memoryQueue.values()));
          } catch {
            resolve(Array.from(this.memoryQueue.values()));
          }
        });
      } else {
        pendingItems = Array.from(this.memoryQueue.values());
      }

      const priorityWeights: Record<SyncPriority, number> = {
        CRITICAL: 1,
        HIGH: 2,
        NORMAL: 3,
        LOW: 4,
      };

      const now = Date.now();
      pendingItems = pendingItems
        .filter((item) => item.status === 'PENDING' && (!item.scheduledAt || item.scheduledAt <= now))
        .sort((a, b) => {
          const wDiff = priorityWeights[a.priority] - priorityWeights[b.priority];
          if (wDiff !== 0) return wDiff;
          return a.createdAt - b.createdAt;
        });

      if (pendingItems.length === 0) {
        this.isProcessingQueue = false;
        return;
      }

      const status = this.getNetworkStatus();
      const batch = pendingItems.slice(0, status.maxBatchSize);

      batch.forEach((item) => {
        item.status = 'IN_FLIGHT';
      });

      // Prepare delta-compressed payloads for batch-patch
      const preparedEvents = batch.map((item) => this.preparePayloadForTier(item.event, status.tier));

      // Dispatch entire batch in ONE compressed HTTP round-trip (/api/state/batch-patch)
      let batchCommitted = false;
      try {
        batchCommitted = await cloudRealtimeSyncEngine.publishBatch(preparedEvents);
      } catch {
        batchCommitted = false;
      }

      if (batchCommitted) {
        for (const item of batch) {
          item.status = 'COMMITTED';
          this.memoryQueue.delete(item.id);
          deleteOutboxMutation(item.id).catch(() => {});
          if (db) {
            try {
              const tx = db.transaction(STORE_NAME, 'readwrite');
              tx.objectStore(STORE_NAME).delete(item.id);
            } catch {}
          }
        }
      } else {
        // Fallback per-item publish & exponential backoff retry
        for (let idx = 0; idx < batch.length; idx++) {
          const item = batch[idx];
          const prepared = preparedEvents[idx];
          try {
            const ok = await cloudRealtimeSyncEngine.publish(prepared);
            if (ok) {
              item.status = 'COMMITTED';
              this.memoryQueue.delete(item.id);
              deleteOutboxMutation(item.id).catch(() => {});
              if (db) {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).delete(item.id);
              }
            } else {
              this.handleItemRetry(item, 'Server rejected write or offline');
              this.syncQueueItemToUnifiedOutbox(item);
              if (db) {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).put(item);
              }
            }
          } catch (err: any) {
            this.handleItemRetry(item, err?.message || String(err));
            this.syncQueueItemToUnifiedOutbox(item);
          }
        }
      }

      this.saveBackupToLocalStorage();
      this.notifyStatusListeners();
    } finally {
      this.isProcessingQueue = false;

      if (!this.isDestroyed && this.getPendingQueueCount() > 0 && this.isOnline) {
        this.scheduleDrain(600);
      }
    }
  }

  private syncQueueItemToUnifiedOutbox(item: QueueItem): void {
    putOutboxMutation({
      mutationId: item.id,
      entityPath: `${item.event.payload.slice}${item.event.payload.entityId ? '.' + item.event.payload.entityId : ''}`,
      slice: item.event.payload.slice,
      recordId: item.event.payload.entityId,
      fieldChanges: item.event.payload.delta?.changedFields,
      delta: item.event.payload.delta,
      data: item.event.payload.data,
      updatedAt: item.event.metadata.updatedAt || new Date().toISOString(),
      updatedAtMs: item.event.metadata.updatedAtMs || Date.now(),
      deviceId: item.event.metadata.deviceId || 'local',
      tabId: item.event.metadata.tabId || 'local',
      version: item.event.metadata.version || 1,
      status: item.status === 'FAILED' ? 'failed' : item.status === 'IN_FLIGHT' ? 'syncing' : 'pending',
      retryCount: item.retryCount,
      nextRetryAt: item.scheduledAt,
      createdAt: item.createdAt,
      lastError: item.lastError,
      priority: item.priority,
    }).catch(() => {});
  }

  private preparePayloadForTier(event: SyncEvent, tier: NetworkAdaptiveTier): SyncEvent {
    const hasCompactDelta =
      event.payload.delta?.mode === 'delta' &&
      (event.payload.delta.changedFields ||
        event.payload.delta.entityPatches ||
        event.payload.delta.upserts ||
        event.payload.delta.deletedIds);

    // Strip redundant full-slice copy across ALL tiers whenever compact delta is present (eliminates 2x/full-table payload bloat)
    if (hasCompactDelta) {
      const compactClone: SyncEvent = {
        ...event,
        payload: {
          slice: event.payload.slice,
          entityId: event.payload.entityId,
          action: event.payload.action,
          data: undefined as any,
          delta:
            tier === 'TIER_CONSTRAINED'
              ? JSON.parse(JSON.stringify(event.payload.delta))
              : event.payload.delta,
        },
      };

      if (tier === 'TIER_CONSTRAINED') {
        this.stripHeavyBase64(compactClone.payload.delta);
      }
      return compactClone;
    }

    if (tier !== 'TIER_CONSTRAINED') return event;

    const cloned: SyncEvent = JSON.parse(JSON.stringify(event));
    this.stripHeavyBase64(cloned.payload.data);
    this.stripHeavyBase64(cloned.payload.delta);
    return cloned;
  }

  private stripHeavyBase64(target: any): void {
    if (!target || typeof target !== 'object') return;
    for (const key of Object.keys(target)) {
      const val = target[key];
      if (typeof val === 'string' && val.startsWith('data:image') && val.length > 15000) {
        target[key] = '';
      } else if (typeof val === 'object') {
        this.stripHeavyBase64(val);
      }
    }
  }

  private handleItemRetry(item: QueueItem, errorMsg: string): void {
    item.retryCount += 1;
    item.lastError = errorMsg;

    if (item.retryCount >= item.maxRetries) {
      item.status = 'FAILED';
    } else {
      item.status = 'PENDING';
      const baseDelay = 1000;
      const exponential = Math.min(30000, baseDelay * Math.pow(2, item.retryCount));
      const jitter = Math.floor(Math.random() * 500);
      item.scheduledAt = Date.now() + exponential + jitter;
    }
  }

  /**
   * Field-Level Last-Write-Wins (LWW) Conflict Resolution
   */
  public resolveConflict<T extends Record<string, any>>(
    local: T,
    remote: T,
    localTime: string,
    remoteTime: string
  ): ConflictResolution<T> {
    const localMs = new Date(localTime).getTime() || 0;
    const remoteMs = new Date(remoteTime).getTime() || 0;

    if (Array.isArray(local) && Array.isArray(remote)) {
      const mergedMap = new Map<string, any>();
      local.forEach((item) => {
        if (item && item.id) mergedMap.set(String(item.id), item);
      });
      remote.forEach((item) => {
        if (item && item.id) {
          const existing = mergedMap.get(String(item.id));
          if (!existing) {
            mergedMap.set(String(item.id), item);
          } else {
            const itemRemoteMs = item.updatedAtMs || (item.updatedAt ? Date.parse(item.updatedAt) : remoteMs) || 0;
            mergedMap.set(
              String(item.id),
              mergeEntityFieldLevelLWW(existing, item, itemRemoteMs, item._lastTxId || '')
            );
          }
        }
      });

      return {
        winner: 'merged',
        resolvedData: Array.from(mergedMap.values()) as unknown as T,
        reason: 'Array items merged via Field-Level LWW by persistent ID and field timestamps',
        appliedAt: new Date().toISOString(),
      };
    }

    if (typeof local === 'object' && typeof remote === 'object' && local && remote) {
      const resolved = mergeEntityFieldLevelLWW(local, remote, remoteMs, (remote as any)._lastTxId || '');
      return {
        winner: 'merged',
        resolvedData: resolved,
        reason: `Field-level LWW resolved (Remote: ${remoteTime} vs Local: ${localTime})`,
        appliedAt: new Date().toISOString(),
      };
    }

    return {
      winner: remoteMs >= localMs ? 'remote' : 'local',
      resolvedData: remoteMs >= localMs ? remote : local,
      reason: 'Scalar LWW timestamp comparison',
      appliedAt: new Date().toISOString(),
    };
  }

  public getPendingQueueCount(): number {
    let count = 0;
    for (const item of this.memoryQueue.values()) {
      if (item.status === 'PENDING' || item.status === 'IN_FLIGHT') count++;
    }
    return count;
  }

  public getFailedQueueCount(): number {
    let count = 0;
    for (const item of this.memoryQueue.values()) {
      if (item.status === 'FAILED') count++;
    }
    return count;
  }

  public hasPendingForSlice(slice: string, recordId?: string): boolean {
    for (const item of this.memoryQueue.values()) {
      if (item.status === 'COMMITTED') continue;
      if (item.event.payload.slice === 'all') return true;
      if (item.event.payload.slice === slice) {
        if (!recordId || !item.event.payload.entityId || item.event.payload.entityId === recordId) {
          return true;
        }
      }
    }
    return false;
  }

  public async retryFailedMutations(): Promise<void> {
    let changed = false;
    const now = Date.now();
    for (const item of this.memoryQueue.values()) {
      if (item.status === 'FAILED' || (item.status === 'PENDING' && item.scheduledAt > now)) {
        item.status = 'PENDING';
        item.retryCount = 0;
        item.scheduledAt = now;
        changed = true;
        this.syncQueueItemToUnifiedOutbox(item);
      }
    }
    if (changed) {
      this.saveBackupToLocalStorage();
      this.notifyStatusListeners();
    }
  }

  public buildBeaconBatchPayload(): { items: any[] } | null {
    const pending = Array.from(this.memoryQueue.values())
      .filter((i) => i.status === 'PENDING' || i.status === 'IN_FLIGHT')
      .slice(0, 20);
    if (pending.length === 0) return null;

    const status = this.getNetworkStatus();
    return {
      items: pending.map((i) => {
        const prepared = this.preparePayloadForTier(i.event, status.tier);
        return {
          txId: prepared.metadata.txId || prepared.metadata.id,
          slice: prepared.payload.slice,
          entityId: prepared.payload.entityId,
          action: prepared.payload.action,
          data: prepared.payload.data,
          delta: prepared.payload.delta,
          updatedAtMs: prepared.metadata.updatedAtMs || prepared.metadata.timestamp,
          deviceId: prepared.metadata.deviceId,
          tabId: prepared.metadata.tabId,
          fieldTimestamps: prepared.metadata.fieldTimestamps,
        };
      }),
    };
  }

  public subscribe(listener: (status: NetworkStatus) => void): () => void {
    this.listeners.add(listener);
    listener(this.getNetworkStatus());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyStatusListeners(): void {
    const status = this.getNetworkStatus();
    this.listeners.forEach((fn) => {
      try {
        fn(status);
      } catch {}
    });
  }

  public destroy(): void {
    this.isDestroyed = true;
    if (this.scheduledBatchTimer) {
      clearTimeout(this.scheduledBatchTimer);
      this.scheduledBatchTimer = null;
    }
    if (this.telemetryProbeTimer) {
      clearInterval(this.telemetryProbeTimer);
      this.telemetryProbeTimer = null;
    }
    if (this.initialDrainTimer) {
      clearTimeout(this.initialDrainTimer);
      this.initialDrainTimer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline);
      window.removeEventListener('offline', this.handleOffline);
      window.removeEventListener('pageshow', this.handleVisibilityOrWake);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityOrWake);
    }
    const conn = (navigator as any)?.connection || (navigator as any)?.mozConnection || (navigator as any)?.webkitConnection;
    if (conn && typeof conn.removeEventListener === 'function') {
      conn.removeEventListener('change', this.handleConnectionChange);
    }
    this.listeners.clear();
  }
}

export const networkAdaptiveEngine = NetworkAdaptiveEngine.getInstance();
