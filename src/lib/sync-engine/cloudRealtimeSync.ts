/**
 * Universal Real-Time Data Synchronization - Layer 2: Hybrid Real-Time Transport
 *
 * Combines:
 * 1. Primary Edge SSE Stream (`/api/state/stream?since_ms=...&since_version=...&device_id=...`)
 *    receiving compact DELTA_PATCH events in real time without full-table refetch.
 * 2. Smart Delta Polling (`/api/state/delta?since_ms=...&since_version=...`) with ETag / If-None-Match
 *    returning HTTP 304 Not Modified (0 payload bytes) when idle, automatically acting as carrier-block fallback.
 * 3. Local IndexedDB Reactive Bus mirror (`localRealtimeStore`) for multi-channel resilience.
 * 4. Persistent sync cursor (`lastSyncedAtMs`, `version`, `etag`) & `txId` deduplication ring-buffer.
 */

import { SyncEvent, SyncEventListener, RealtimeProviderType, SyncCursor, DeltaPatchPayload } from './types';
import { crossTabSyncEngine } from './crossTabSync';
import { subscribeStoreRecord, upsertStoreRecord, StoreUnsubscribe } from '../../utils/localRealtimeStore';
import { safeParseJsonResponse } from '../../utils/safeJson';

const CURSOR_STORAGE_KEY = 'simantri_sync_cursor_v1';

export type PresenceEventListener = (payload: {
  teacherId: string;
  status: string;
  teacher?: any;
}) => void;

export interface DeltaPullResult {
  notModified: boolean;
  requiresBootstrap: boolean;
  version: number;
  updatedAtMs: number;
  etag?: string;
  events: SyncEvent[];
}

export class CloudRealtimeSyncEngine {
  private static instance: CloudRealtimeSyncEngine;

  private listeners: Set<SyncEventListener> = new Set();
  private presenceListeners: Set<PresenceEventListener> = new Set();
  private seenTxIds: Set<string> = new Set();
  private isConnected: boolean = true;
  private sseHealthy: boolean = false;
  private activeProviderName: RealtimeProviderType = 'sse';

  // Transports & Timers
  private eventSource: EventSource | null = null;
  private localBusUnsubscribe: StoreUnsubscribe | null = null;
  private sseRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private hiddenPauseTimer: ReturnType<typeof setTimeout> | null = null;
  private sseFailures: number = 0;
  private lastSseOpenAt: number = 0;
  private gracefulCyclePending: boolean = false;
  private isDestroyed: boolean = false;
  private syncCursor: SyncCursor = { lastSyncedAtMs: 0, version: 0, etag: undefined };

  private constructor() {
    this.loadSyncCursor();
    this.initTransport();
    this.initLifecycleListeners();
  }

  public static getInstance(): CloudRealtimeSyncEngine {
    if (!CloudRealtimeSyncEngine.instance) {
      CloudRealtimeSyncEngine.instance = new CloudRealtimeSyncEngine();
    }
    return CloudRealtimeSyncEngine.instance;
  }

  private loadSyncCursor(): void {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(CURSOR_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          this.syncCursor = {
            lastSyncedAtMs: Number(parsed.lastSyncedAtMs) || 0,
            version: Number(parsed.version) || 0,
            etag: typeof parsed.etag === 'string' ? parsed.etag : undefined,
          };
        }
      }
    } catch {}
  }

  public getSyncCursor(): SyncCursor {
    return { ...this.syncCursor };
  }

  public updateSyncCursor(updatedAtMs: number, version: number, etag?: string): void {
    const nextMs = Math.max(this.syncCursor.lastSyncedAtMs, Number(updatedAtMs) || 0);
    const nextVer = Math.max(this.syncCursor.version, Number(version) || 0);
    this.syncCursor = {
      lastSyncedAtMs: nextMs,
      version: nextVer,
      etag: etag || this.syncCursor.etag,
    };
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(CURSOR_STORAGE_KEY, JSON.stringify(this.syncCursor));
      } catch {}
    }
  }

  private markTxSeen(txId?: string): boolean {
    if (!txId) return false;
    if (this.seenTxIds.has(txId)) return true;
    this.seenTxIds.add(txId);
    if (this.seenTxIds.size > 500) {
      const first = this.seenTxIds.values().next().value;
      if (first) this.seenTxIds.delete(first);
    }
    return false;
  }

  private handleWakeUp = (): void => {
    if (this.isDestroyed || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      // Gracefully pause idle SSE after 8s when tab is hidden to save mobile battery & quota
      if (!this.hiddenPauseTimer) {
        this.hiddenPauseTimer = setTimeout(() => {
          this.hiddenPauseTimer = null;
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && this.eventSource) {
            try {
              this.eventSource.close();
            } catch {}
            this.eventSource = null;
          }
        }, 8000);
      }
      return;
    }

    if (this.hiddenPauseTimer) {
      clearTimeout(this.hiddenPauseTimer);
      this.hiddenPauseTimer = null;
    }

    if (!this.eventSource || this.eventSource.readyState === 2) {
      this.initSSETransport();
    }
    if (!this.localBusUnsubscribe) {
      this.initLocalBusTransport();
    }
    // Pull only missed deltas immediately upon waking screen / returning online
    this.pullDeltasAndDispatch();
  };

  private initLifecycleListeners(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('online', this.handleWakeUp);
    window.addEventListener('pageshow', this.handleWakeUp);
    window.addEventListener('focus', this.handleWakeUp);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleWakeUp);
    }
  }

  private initTransport(): void {
    if (typeof window === 'undefined' || this.isDestroyed) return;
    this.cleanupTransports();
    this.initLocalBusTransport();
    this.initSSETransport();
  }

  private initLocalBusTransport(): void {
    if (typeof window === 'undefined') return;
    try {
      this.localBusUnsubscribe = subscribeStoreRecord('system', 'realtime_delta', (snapshot) => {
        if (!snapshot.exists) return;
        const data = snapshot.data;
        if (data && data.event) {
          this.isConnected = true;
          this.handleIncomingRawDelta(data.event, 'local');
        }
      });
    } catch {}
  }

  private initSSETransport(): void {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined' || this.isDestroyed) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    try {
      if (this.eventSource) {
        try {
          this.eventSource.close();
        } catch {}
        this.eventSource = null;
      }

      const myDeviceId = encodeURIComponent(crossTabSyncEngine.getDeviceId());
      const sinceMs = this.syncCursor.lastSyncedAtMs > 0 ? this.syncCursor.lastSyncedAtMs : 0;
      const sinceVer = this.syncCursor.version || 0;
      const sseUrl = `/api/state/stream?since_ms=${sinceMs}&since_version=${sinceVer}&device_id=${myDeviceId}`;

      this.gracefulCyclePending = false;
      this.eventSource = new EventSource(sseUrl);

      this.eventSource.onopen = () => {
        this.isConnected = true;
        this.sseHealthy = true;
        this.sseFailures = 0;
        this.lastSseOpenAt = Date.now();
        this.gracefulCyclePending = false;
        this.activeProviderName = 'sse';
      };

      this.eventSource.onmessage = (messageEvent) => {
        try {
          if (!messageEvent.data || messageEvent.data.trim().startsWith(':')) return;
          const raw = JSON.parse(messageEvent.data);

          if (raw.type === 'STREAM_CYCLE') {
            // Expected ~22s Cloudflare Edge Worker wall-time cycle; reconnect calmly without marking SSE unhealthy
            this.gracefulCyclePending = true;
            if (this.eventSource) {
              try {
                this.eventSource.close();
              } catch {}
              this.eventSource = null;
            }
            if (!this.isDestroyed && navigator.onLine) {
              if (this.sseRetryTimer) clearTimeout(this.sseRetryTimer);
              this.sseRetryTimer = setTimeout(() => {
                if (!this.isDestroyed && navigator.onLine) {
                  this.initSSETransport();
                }
              }, 2000);
            }
            return;
          }

          if (raw.type === 'TEACHER_PRESENCE_UPDATED') {
            this.presenceListeners.forEach((fn) => {
              try {
                fn(raw);
              } catch {}
            });
            return;
          }

          if (raw.type === 'CONNECTED') {
            this.sseHealthy = true;
            this.lastSseOpenAt = Date.now();
            if (raw.version && raw.version > this.syncCursor.version) {
              // Server ahead on connect -> pull missed deltas cleanly
              this.pullDeltasAndDispatch();
            }
            return;
          }

          this.handleIncomingRawDelta(raw, 'sse');
        } catch {}
      };

      this.eventSource.onerror = () => {
        const openDuration = this.lastSseOpenAt > 0 ? Date.now() - this.lastSseOpenAt : 0;
        const wasGracefulEdgeCycle = this.gracefulCyclePending || openDuration >= 18000;
        this.gracefulCyclePending = false;

        if (this.eventSource) {
          try {
            this.eventSource.close();
          } catch {}
          this.eventSource = null;
        }

        if (wasGracefulEdgeCycle) {
          // Normal Cloudflare Worker cycle end -> keep sseHealthy true and reconnect calmly
          this.sseFailures = 0;
          if (!this.isDestroyed && navigator.onLine) {
            if (this.sseRetryTimer) clearTimeout(this.sseRetryTimer);
            this.sseRetryTimer = setTimeout(() => {
              if (!this.isDestroyed && navigator.onLine) {
                this.initSSETransport();
              }
            }, 2200);
          }
          return;
        }

        this.sseHealthy = false;
        this.activeProviderName = 'local';
        this.sseFailures += 1;
        if (!this.isDestroyed) {
          if (this.sseRetryTimer) clearTimeout(this.sseRetryTimer);
          const delay = Math.min(2500 * Math.pow(1.6, Math.min(this.sseFailures, 5)), 35000);
          this.sseRetryTimer = setTimeout(() => {
            if (!this.isDestroyed && navigator.onLine) {
              this.initSSETransport();
            }
          }, delay);
        }
      };
    } catch {}
  }

  private normalizeRawToSyncEvent(data: any): SyncEvent | null {
    if (!data || typeof data !== 'object') return null;

    if (data.metadata && data.payload) {
      return data as SyncEvent;
    }

    if (data.type === 'DELTA_PATCH' || (data.txId && data.slice)) {
      const patchObj = data.patch && typeof data.patch === 'object' ? data.patch : undefined;
      const isDeltaMode = patchObj?.mode === 'delta';
      return {
        metadata: {
          id: data.txId || `evt_${Date.now()}`,
          txId: data.txId,
          updatedAt: data.updatedAt || data.lastUpdated || new Date().toISOString(),
          updatedAtMs: Number(data.updatedAtMs) || Date.now(),
          timestamp: Number(data.updatedAtMs) || Date.now(),
          deviceId: data.deviceId || 'remote_server',
          tabId: data.tabId || 'remote_tab',
          version: Number(data.version) || 1,
          fieldTimestamps: data.fieldTimestamps,
        },
        payload: {
          slice: data.slice,
          entityId: data.entityId,
          action: (data.action as any) || 'PATCH',
          data: isDeltaMode ? patchObj : patchObj?.data ?? data.data ?? patchObj,
          delta: isDeltaMode ? (patchObj as DeltaPatchPayload) : undefined,
        },
        source: 'cloud',
      };
    }

    if (data.type === 'STATE_UPDATED' || data.type === 'PATCH_COMMITTED' || data.type === 'STATE_CHANGED' || data.type === 'STATE_IMPORTED') {
      return {
        metadata: {
          id: data.id || `evt_${Date.now()}`,
          txId: data.txId || data.id,
          updatedAt: data.lastUpdated || new Date().toISOString(),
          updatedAtMs: Number(data.updatedAtMs) || Number(data.timestamp) || Date.now(),
          timestamp: Number(data.timestamp) || Date.now(),
          deviceId: data.deviceId || 'remote_server',
          tabId: data.tabId || 'remote_tab',
          version: Number(data.version) || 1,
        },
        payload: {
          slice: data.slice || 'all',
          entityId: data.entityId,
          action: (data.action as any) || 'PATCH',
          data: data.data || data.payload || { signalOnly: true },
        },
        source: 'cloud',
      };
    }

    return null;
  }

  private handleIncomingRawDelta(data: any, _provider: RealtimeProviderType): void {
    const event = this.normalizeRawToSyncEvent(data);
    if (!event) return;

    const myDeviceId = crossTabSyncEngine.getDeviceId();
    if (event.metadata.deviceId === myDeviceId) {
      this.updateSyncCursor(event.metadata.updatedAtMs || event.metadata.timestamp, event.metadata.version);
      return;
    }

    const txId = event.metadata.txId || event.metadata.id;
    if (this.markTxSeen(txId)) {
      return;
    }

    // If SSE signaled generic STATE_CHANGED without concrete delta payload, pull deltas instead of full fetch!
    if (
      event.payload.data &&
      typeof event.payload.data === 'object' &&
      (event.payload.data as any).signalOnly
    ) {
      if (event.metadata.version > this.syncCursor.version) {
        this.pullDeltasAndDispatch();
      }
      return;
    }

    event.source = 'cloud';
    this.updateSyncCursor(
      event.metadata.updatedAtMs || event.metadata.timestamp,
      event.metadata.version
    );
    this.notifyListeners(event);
  }

  /**
   * Smart Delta Polling (GET /api/state/delta) with ETag / If-None-Match (HTTP 304).
   * Strictly fetches ONLY changed delta rows since `lastSyncedAtMs` / `version` (NO full table fetch).
   */
  public async pullDeltas(): Promise<DeltaPullResult> {
    if (typeof window === 'undefined' || !navigator.onLine || this.isDestroyed) {
      return {
        notModified: true,
        requiresBootstrap: false,
        version: this.syncCursor.version,
        updatedAtMs: this.syncCursor.lastSyncedAtMs,
        events: [],
      };
    }

    const myDeviceId = encodeURIComponent(crossTabSyncEngine.getDeviceId());
    const url = `/api/state/delta?since_ms=${this.syncCursor.lastSyncedAtMs}&since_version=${this.syncCursor.version}&device_id=${myDeviceId}`;

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    };
    if (this.syncCursor.etag) {
      headers['If-None-Match'] = this.syncCursor.etag;
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        headers,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.status === 304) {
        this.isConnected = true;
        return {
          notModified: true,
          requiresBootstrap: false,
          version: this.syncCursor.version,
          updatedAtMs: this.syncCursor.lastSyncedAtMs,
          etag: res.headers.get('ETag') || this.syncCursor.etag,
          events: [],
        };
      }

      if (!res.ok) {
        return {
          notModified: true,
          requiresBootstrap: false,
          version: this.syncCursor.version,
          updatedAtMs: this.syncCursor.lastSyncedAtMs,
          events: [],
        };
      }

      const parsed = await safeParseJsonResponse(res, 'sync delta');
      const json = parsed.data;
      if (!parsed.ok || !json) {
        return {
          notModified: true,
          requiresBootstrap: false,
          version: this.syncCursor.version,
          updatedAtMs: this.syncCursor.lastSyncedAtMs,
          events: [],
        };
      }
      const respEtag = res.headers.get('ETag') || json.etag;
      const respVer = Number(json.version) || this.syncCursor.version;
      const respMs = Number(json.updatedAtMs) || Date.now();
      this.isConnected = true;

      const events: SyncEvent[] = [];
      if (Array.isArray(json.deltas)) {
        for (const d of json.deltas) {
          const evt = this.normalizeRawToSyncEvent({ type: 'DELTA_PATCH', ...d });
          if (!evt) continue;
          const txId = evt.metadata.txId || evt.metadata.id;
          if (evt.metadata.deviceId === crossTabSyncEngine.getDeviceId()) continue;
          if (this.markTxSeen(txId)) continue;
          evt.source = 'cloud';
          events.push(evt);
        }
      }

      if (respVer > this.syncCursor.version || respMs > this.syncCursor.lastSyncedAtMs) {
        this.updateSyncCursor(respMs, respVer, respEtag);
      }

      return {
        notModified: false,
        requiresBootstrap: Boolean(json.requiresBootstrap),
        version: respVer,
        updatedAtMs: respMs,
        etag: respEtag,
        events,
      };
    } catch {
      return {
        notModified: true,
        requiresBootstrap: false,
        version: this.syncCursor.version,
        updatedAtMs: this.syncCursor.lastSyncedAtMs,
        events: [],
      };
    }
  }

  public async pullDeltasAndDispatch(): Promise<DeltaPullResult> {
    const result = await this.pullDeltas();
    if (result.events.length > 0) {
      result.events.forEach((evt) => this.notifyListeners(evt));
    }
    return result;
  }

  /**
   * Publishes a single mutation delta to Cloudflare Edge / Express API + LocalDb mirror.
   */
  public async publish(event: SyncEvent): Promise<boolean> {
    if (typeof window === 'undefined') return false;

    const txId = event.metadata.txId || event.metadata.id;
    this.markTxSeen(txId);

    // 1. Local/IndexedDB reactive mirror
    try {
      let safeEvent = event;
      try {
        if (JSON.stringify(event).length > 650_000) {
          safeEvent = {
            ...event,
            payload: { ...event.payload, data: { signalOnly: true } },
          };
        }
      } catch {}
      await upsertStoreRecord(
        'system',
        'realtime_delta',
        { event: { ...safeEvent, publishedAt: new Date().toISOString() } },
        { merge: false }
      );
    } catch {}

    // 2. Primary Edge / Server Delta Patch POST
    try {
      const response = await fetch('/api/state/patch', {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          Pragma: 'no-cache',
        },
        body: JSON.stringify({
          slice: event.payload.slice,
          entityId: event.payload.entityId,
          action: event.payload.action,
          data: event.payload.data,
          delta: event.payload.delta,
          txId,
          deviceId: event.metadata.deviceId,
          tabId: event.metadata.tabId,
          fieldTimestamps: event.metadata.fieldTimestamps,
          metadata: event.metadata,
        }),
      });

      if (response.ok) {
        const json = await response.json().catch(() => null);
        if (json) {
          this.updateSyncCursor(
            Number(json.updatedAtMs) || Date.now(),
            Number(json.version) || event.metadata.version,
            response.headers.get('ETag') || json.etag
          );
        }
        return true;
      }
    } catch {}

    return false;
  }

  /**
   * Publishes coalesced batch of mutations in ONE compressed round-trip (/api/state/batch-patch).
   */
  public async publishBatch(events: SyncEvent[]): Promise<boolean> {
    if (typeof window === 'undefined' || events.length === 0) return true;
    if (events.length === 1) {
      return this.publish(events[0]);
    }

    const items = events.map((evt) => {
      const txId = evt.metadata.txId || evt.metadata.id;
      this.markTxSeen(txId);
      return {
        id: txId,
        txId,
        slice: evt.payload.slice,
        entityId: evt.payload.entityId,
        action: evt.payload.action,
        data: evt.payload.data,
        delta: evt.payload.delta,
        deviceId: evt.metadata.deviceId,
        tabId: evt.metadata.tabId,
        fieldTimestamps: evt.metadata.fieldTimestamps,
        updatedAtMs: evt.metadata.updatedAtMs || evt.metadata.timestamp,
        timestamp: evt.metadata.timestamp,
        clientVersion: evt.metadata.version,
      };
    });

    try {
      const res = await fetch('/api/state/batch-patch', {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          Pragma: 'no-cache',
        },
        body: JSON.stringify({ items }),
      });

      if (res.ok) {
        const json = await res.json().catch(() => null);
        if (json) {
          this.updateSyncCursor(
            Number(json.updatedAtMs) || Date.now(),
            Number(json.version) || this.syncCursor.version,
            res.headers.get('ETag') || json.etag
          );
        }
        return true;
      }
    } catch {}

    return false;
  }

  public subscribe(listener: SyncEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public subscribePresence(listener: PresenceEventListener): () => void {
    this.presenceListeners.add(listener);
    return () => {
      this.presenceListeners.delete(listener);
    };
  }

  private notifyListeners(event: SyncEvent): void {
    this.listeners.forEach((listener) => {
      try {
        listener(event);
      } catch (err) {
        console.error('[CloudRealtimeSync] Listener error:', err);
      }
    });
  }

  public getActiveProvider(): RealtimeProviderType {
    return this.sseHealthy ? 'sse' : this.activeProviderName;
  }

  public isSseHealthy(): boolean {
    return this.sseHealthy;
  }

  public getIsConnected(): boolean {
    return this.isConnected;
  }

  private cleanupTransports(): void {
    if (this.hiddenPauseTimer) {
      clearTimeout(this.hiddenPauseTimer);
      this.hiddenPauseTimer = null;
    }
    if (this.sseRetryTimer) {
      clearTimeout(this.sseRetryTimer);
      this.sseRetryTimer = null;
    }
    if (this.eventSource) {
      try {
        this.eventSource.close();
      } catch {}
      this.eventSource = null;
    }
    if (this.localBusUnsubscribe) {
      try {
        this.localBusUnsubscribe();
      } catch {}
      this.localBusUnsubscribe = null;
    }
  }

  public destroy(): void {
    this.isDestroyed = true;
    this.cleanupTransports();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleWakeUp);
      window.removeEventListener('pageshow', this.handleWakeUp);
      window.removeEventListener('focus', this.handleWakeUp);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleWakeUp);
    }
    this.listeners.clear();
    this.presenceListeners.clear();
    this.seenTxIds.clear();
  }
}

export const cloudRealtimeSyncEngine = CloudRealtimeSyncEngine.getInstance();
