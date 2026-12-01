/**
 * Universal Real-Time Data Synchronization - Layer 1: Cross-Tab & Window Sync
 * 
 * Provides instantaneous 0ms latency communication between all tabs and windows
 * running SiMantri in the same browser.
 * 
 * Key Architecture Guarantees:
 * 1. Zero-latency inter-tab messaging via BroadcastChannel ('simantri_realtime_sync' & 'simantri_realtime_channel').
 * 2. Automated fallback to Window StorageEvent for older browsers or restricted WebViews.
 * 3. Echo & Loop Prevention: Strict check on `tabId` + `txId` deduplication ring-buffer.
 * 4. Memory-leak safe destroy() cleaning up all channels, timers, and listeners.
 */

import { SyncEvent, SyncEventListener } from './types';

const PRIMARY_CHANNEL_NAME = 'simantri_realtime_sync';
const LEGACY_CHANNEL_NAME = 'simantri_realtime_channel';
const STORAGE_FALLBACK_KEY = 'simantri_crosstab_fallback_bus';

export class CrossTabSyncEngine {
  private static instance: CrossTabSyncEngine;

  private primaryChannel: BroadcastChannel | null = null;
  private legacyChannel: BroadcastChannel | null = null;
  private listeners: Set<SyncEventListener> = new Set();
  private seenTxIds: Set<string> = new Set();
  private deviceId: string;
  private tabId: string;
  private isDestroyed: boolean = false;
  private cleanupTimer: ReturnType<typeof setTimeout> | null = null;

  private constructor() {
    this.deviceId = this.resolveDeviceId();
    this.tabId = this.generateTabId();
    this.initTransport();
  }

  public static getInstance(): CrossTabSyncEngine {
    if (!CrossTabSyncEngine.instance) {
      CrossTabSyncEngine.instance = new CrossTabSyncEngine();
    }
    return CrossTabSyncEngine.instance;
  }

  private resolveDeviceId(): string {
    if (typeof window === 'undefined') return 'server_side_runtime';

    try {
      const stored = localStorage.getItem('simantri_device_id');
      if (stored && stored.length >= 12) {
        return stored;
      }
      const newId = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 10);
      localStorage.setItem('simantri_device_id', newId);
      return newId;
    } catch {
      return 'dev_fallback_' + Math.random().toString(36).substring(2, 8);
    }
  }

  private generateTabId(): string {
    if (typeof window !== 'undefined' && window.name && window.name.startsWith('smantri_tab_')) {
      return window.name;
    }
    const id = 'smantri_tab_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 9);
    if (typeof window !== 'undefined') {
      try {
        window.name = id;
      } catch {}
    }
    return id;
  }

  private initTransport(): void {
    if (typeof window === 'undefined') return;

    if ('BroadcastChannel' in window) {
      try {
        this.primaryChannel = new BroadcastChannel(PRIMARY_CHANNEL_NAME);
        this.primaryChannel.onmessage = (messageEvent: MessageEvent) => {
          this.handleIncomingRawEvent(messageEvent.data);
        };
      } catch {
        this.primaryChannel = null;
      }

      try {
        this.legacyChannel = new BroadcastChannel(LEGACY_CHANNEL_NAME);
        this.legacyChannel.onmessage = (messageEvent: MessageEvent) => {
          this.handleIncomingRawEvent(messageEvent.data);
        };
      } catch {
        this.legacyChannel = null;
      }
    }

    // Always attach storage listener as universal fallback and cross-webview bridge
    window.addEventListener('storage', this.handleStorageEvent);
  }

  private handleStorageEvent = (event: StorageEvent): void => {
    if (this.isDestroyed || event.key !== STORAGE_FALLBACK_KEY || !event.newValue) return;

    try {
      const parsed = JSON.parse(event.newValue);
      this.handleIncomingRawEvent(parsed);
    } catch {}
  };

  private markTxSeen(txId?: string): boolean {
    if (!txId) return false;
    if (this.seenTxIds.has(txId)) return true;
    this.seenTxIds.add(txId);
    if (this.seenTxIds.size > 400) {
      const first = this.seenTxIds.values().next().value;
      if (first) this.seenTxIds.delete(first);
    }
    return false;
  }

  private handleIncomingRawEvent(data: any): void {
    if (this.isDestroyed || !data || typeof data !== 'object' || !data.payload) return;
    const event = data as SyncEvent;

    // Strict Loop Prevention Guard: ignore messages originating from this tab
    if (event.metadata?.tabId === this.tabId) {
      return;
    }

    // Deduplicate identical txId arriving over both BroadcastChannel & storage fallback
    const txId = event.metadata?.txId || event.metadata?.id;
    if (this.markTxSeen(txId)) {
      return;
    }

    const normalizedEvent: SyncEvent = {
      ...event,
      source: 'tab',
    };

    this.notifyListeners(normalizedEvent);
  }

  public broadcast(event: SyncEvent): void {
    if (typeof window === 'undefined' || this.isDestroyed) return;

    const txId = event.metadata.txId || event.metadata.id;
    this.markTxSeen(txId);

    const stampedEvent: SyncEvent = {
      ...event,
      metadata: {
        ...event.metadata,
        txId,
        deviceId: this.deviceId,
        tabId: this.tabId,
      },
    };

    // 1. Primary: BroadcastChannel ('simantri_realtime_sync')
    if (this.primaryChannel) {
      try {
        this.primaryChannel.postMessage(stampedEvent);
      } catch {}
    }

    // 2. Secondary Compatibility BroadcastChannel ('simantri_realtime_channel')
    if (this.legacyChannel) {
      try {
        this.legacyChannel.postMessage(stampedEvent);
      } catch {}
    }

    // 3. Universal Fallback: localStorage storage event bridge
    try {
      const serialized = JSON.stringify(stampedEvent);
      localStorage.setItem(STORAGE_FALLBACK_KEY, serialized);
      if (this.cleanupTimer) clearTimeout(this.cleanupTimer);
      this.cleanupTimer = setTimeout(() => {
        try {
          if (localStorage.getItem(STORAGE_FALLBACK_KEY) === serialized) {
            localStorage.removeItem(STORAGE_FALLBACK_KEY);
          }
        } catch {}
      }, 400);
    } catch {}
  }

  public subscribe(listener: SyncEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners(event: SyncEvent): void {
    this.listeners.forEach((listener) => {
      try {
        listener(event);
      } catch (err) {
        console.error('[CrossTabSync] Listener error:', err);
      }
    });
  }

  public getDeviceId(): string {
    return this.deviceId;
  }

  public getTabId(): string {
    return this.tabId;
  }

  public destroy(): void {
    this.isDestroyed = true;
    if (this.cleanupTimer) {
      clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    if (this.primaryChannel) {
      try {
        this.primaryChannel.close();
      } catch {}
      this.primaryChannel = null;
    }
    if (this.legacyChannel) {
      try {
        this.legacyChannel.close();
      } catch {}
      this.legacyChannel = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', this.handleStorageEvent);
    }
    this.listeners.clear();
    this.seenTxIds.clear();
  }
}

export const crossTabSyncEngine = CrossTabSyncEngine.getInstance();
