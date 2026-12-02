/**
 * SiMantri Adaptive Network & Smart Bitrate Synchronization Engine
 * 
 * Menangani sinkronisasi cerdas berkecepatan tinggi, hemat kuota (bitrate saver),
 * dan adaptif terhadap kondisi internet real-time (tethering hotspot 600 kb/s - 1.2 MB/s, 2G, 3G, 4G, Wi-Fi).
 */

export type NetworkAdaptiveTier = 'ULTRA_SAVER' | 'BALANCED_SAVER' | 'HIGH_SPEED';
export type SyncStatusState = 'synced' | 'syncing' | 'queued' | 'offline' | 'error';

export interface SyncEngineMetrics {
  tier: NetworkAdaptiveTier;
  effectiveType: string;
  downlinkMbps: number;
  rttMs: number;
  speedLabel: string;
  saveData: boolean;
  status: SyncStatusState;
  lastSyncDurationMs: number;
  lastSyncBytes: number;
  lastSyncTime: string;
  queueCount: number;
  isHotspotLikely: boolean;
  debounceMs: number;
  compressionRatio: number;
}

export type StateSliceName =
  | 'meta'
  | 'schoolInfo'
  | 'teachers'
  | 'classes'
  | 'subjects'
  | 'students'
  | 'assessments'
  | 'examManagement'
  | 'litnumScheduleConfig'
  | 'litnumRecords'
  | 'raportPendidikanDocs'
  | 'supervisiCatatanList'
  | 'beritaAcaraList'
  | 'feedbacks'
  | 'bkProfiles'
  | 'bkEmotionLogs'
  | 'bkReferrals'
  | 'bkCounselingLogs'
  | 'bkHabitLogs'
  | 'calendarEvents'
  | 'announcements'
  | 'aiStudioPrompts'
  | 'dailyAttendances'
  | 'jadwalMengajar'
  | 'jurnalMengajar'
  | 'absensiMapelDetails'
  | 'gradeRecapSheets'
  | 'historicalLegers'
  | 'notifications'
  | 'deletedIds'
  | 'grades'
  | 'competencies'
  | 'bkData'
  | 'archives'
  | 'aiPrompts'
  | 'academicCalendar'
  | 'extracurriculars'
  | 'attendance'
  | 'all';

interface QueuedSyncItem {
  id: string;
  slice: StateSliceName;
  timestamp: number;
  version?: number;
  payload: any;
  retryCount: number;
}

class AdaptiveSyncEngine {
  private currentTier: NetworkAdaptiveTier = 'BALANCED_SAVER';
  private status: SyncStatusState = 'synced';
  private downlinkMbps: number = 2.4;
  private rttMs: number = 65;
  private effectiveType: string = '4g';
  private saveData: boolean = false;
  private isHotspotLikely: boolean = false;
  private debounceMs: number = 1000;
  private lastSyncDurationMs: number = 45;
  private lastSyncBytes: number = 1200;
  private lastSyncTime: string = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  private queue: QueuedSyncItem[] = [];
  private debounceTimer: any = null;
  private isProcessingQueue: boolean = false;
  private listeners: Set<(metrics: SyncEngineMetrics) => void> = new Set();
  private userPreference: 'auto' | 'ultra_saver' | 'balanced' | 'full_speed' = 'auto';

  constructor() {
    this.loadUserPreference();
    this.evaluateNetworkConditions();
    this.initNetworkListeners();
    this.loadQueueFromStorage();
  }

  private loadUserPreference() {
    if (typeof window === 'undefined') return;
    try {
      const saved = localStorage.getItem('smantri_data_saver_mode');
      if (saved === 'high_saver' || saved === 'ultra_saver') this.userPreference = 'ultra_saver';
      else if (saved === 'balanced') this.userPreference = 'balanced';
      else if (saved === 'full_speed') this.userPreference = 'full_speed';
      else this.userPreference = 'auto';
    } catch (e) {}
  }

  public setUserPreference(pref: 'auto' | 'ultra_saver' | 'balanced' | 'full_speed') {
    this.userPreference = pref;
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(
          'smantri_data_saver_mode',
          pref === 'ultra_saver' ? 'high_saver' : pref
        );
      } catch (e) {}
    }
    this.evaluateNetworkConditions();
    this.notifySubscribers();
  }

  public getUserPreference() {
    return this.userPreference;
  }

  /**
   * Real-time network speed & latency evaluation
   */
  public evaluateNetworkConditions(): NetworkAdaptiveTier {
    if (typeof window === 'undefined') return 'BALANCED_SAVER';

    const conn =
      (navigator as any).connection ||
      (navigator as any).mozConnection ||
      (navigator as any).webkitConnection;

    if (conn) {
      if (typeof conn.downlink === 'number') this.downlinkMbps = conn.downlink;
      if (typeof conn.rtt === 'number') this.rttMs = conn.rtt;
      if (conn.effectiveType) this.effectiveType = conn.effectiveType;
      this.saveData = Boolean(conn.saveData);
    }

    if (!navigator.onLine) {
      this.status = 'offline';
      this.currentTier = 'ULTRA_SAVER';
      this.debounceMs = 3000;
      return this.currentTier;
    }

    // Heuristik Deteksi Hotspot Smartphone (downlink 0.3 - 2.0 Mbps, latency RTT > 80ms)
    this.isHotspotLikely =
      this.saveData ||
      (this.downlinkMbps >= 0.3 && this.downlinkMbps <= 2.2 && this.rttMs >= 75);

    if (this.userPreference === 'ultra_saver') {
      this.currentTier = 'ULTRA_SAVER';
      this.debounceMs = 800;
    } else if (this.userPreference === 'full_speed') {
      this.currentTier = 'HIGH_SPEED';
      this.debounceMs = 150;
    } else if (this.userPreference === 'balanced') {
      this.currentTier = 'BALANCED_SAVER';
      this.debounceMs = 400;
    } else {
      // Auto Mode
      if (
        this.saveData ||
        this.effectiveType === '2g' ||
        this.effectiveType === 'slow-2g' ||
        this.downlinkMbps < 0.8 ||
        this.rttMs >= 280
      ) {
        this.currentTier = 'ULTRA_SAVER';
        this.debounceMs = 800;
      } else if (
        this.effectiveType === '3g' ||
        this.downlinkMbps <= 2.5 ||
        this.isHotspotLikely ||
        this.rttMs >= 100
      ) {
        this.currentTier = 'BALANCED_SAVER';
        this.debounceMs = 400;
      } else {
        this.currentTier = 'HIGH_SPEED';
        this.debounceMs = 150;
      }
    }

    return this.currentTier;
  }

  private initNetworkListeners() {
    if (typeof window === 'undefined') return;

    const onOnline = () => {
      this.evaluateNetworkConditions();
      this.status = 'syncing';
      this.notifySubscribers();
      this.drainQueue();
    };

    const onOffline = () => {
      this.status = 'offline';
      this.notifySubscribers();
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const conn =
      (navigator as any).connection ||
      (navigator as any).mozConnection ||
      (navigator as any).webkitConnection;
    if (conn && conn.addEventListener) {
      conn.addEventListener('change', () => {
        this.evaluateNetworkConditions();
        this.notifySubscribers();
      });
    }
  }

  public async quickPingTest(): Promise<number> {
    if (typeof window === 'undefined' || !navigator.onLine) return 9999;
    const start = Date.now();
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(`/api/state/version?_t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0',
        },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (res.ok) {
        const duration = Math.max(12, Date.now() - start);
        this.rttMs = Math.round((this.rttMs * 0.4) + (duration * 0.6));
        this.evaluateNetworkConditions();
        this.notifySubscribers();
        return this.rttMs;
      }
    } catch (e) {}
    return this.rttMs;
  }

  public getMetrics(): SyncEngineMetrics {
    let speedLabel = `${this.downlinkMbps.toFixed(1)} Mbps`;
    if (this.downlinkMbps < 1) {
      speedLabel = `${Math.round(this.downlinkMbps * 1000)} kb/s`;
    }

    return {
      tier: this.currentTier,
      effectiveType: this.effectiveType,
      downlinkMbps: this.downlinkMbps,
      rttMs: this.rttMs,
      speedLabel,
      saveData: this.saveData,
      status: !navigator.onLine ? 'offline' : this.status,
      lastSyncDurationMs: this.lastSyncDurationMs,
      lastSyncBytes: this.lastSyncBytes,
      lastSyncTime: this.lastSyncTime,
      queueCount: this.queue.length,
      isHotspotLikely: this.isHotspotLikely,
      debounceMs: this.debounceMs,
      compressionRatio: this.currentTier === 'ULTRA_SAVER' ? 0.92 : this.currentTier === 'BALANCED_SAVER' ? 0.85 : 0.7,
    };
  }

  public subscribe(listener: (metrics: SyncEngineMetrics) => void): () => void {
    this.listeners.add(listener);
    listener(this.getMetrics());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifySubscribers() {
    const metrics = this.getMetrics();
    this.listeners.forEach((fn) => {
      try {
        fn(metrics);
      } catch (e) {}
    });
  }

  private loadQueueFromStorage() {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem('smantri_adaptive_sync_queue');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.queue = parsed;
        }
      }
    } catch (e) {}
  }

  private saveQueueToStorage() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem('smantri_adaptive_sync_queue', JSON.stringify(this.queue.slice(-20)));
    } catch (e) {}
  }

  /**
   * Compact & Strip heavyweight payload fields for Smart Bitrate Mode
   */
  private prepareCompactPayload(slice: StateSliceName, data: any): any {
    if (!data || typeof data !== 'object') return data;

    // Ultra Saver: strip base64 images, large history, redundant text
    if (slice === 'assessments' || slice === 'all') {
      const cleanAssessments = (Array.isArray(data.assessments) ? data.assessments : []).map((a: any) => ({
        ...a,
        submissions: (a.submissions || []).map((s: any) => {
          const { scannedImages, scannedImage, ...cleanSub } = s;
          return cleanSub;
        }),
      }));
      if (slice === 'assessments') return cleanAssessments;
      data = { ...data, assessments: cleanAssessments };
    }

    if (slice === 'teachers' || slice === 'all') {
      const cleanTeachers = (Array.isArray(data.teachers) ? data.teachers : []).map((t: any) => {
        if (t.fotoUrl && typeof t.fotoUrl === 'string' && t.fotoUrl.startsWith('data:image/') && t.fotoUrl.length > 300000) {
          return { ...t, fotoUrl: t.fotoUrl.slice(0, 300000) };
        }
        return t;
      });
      if (slice === 'teachers') return cleanTeachers;
      data = { ...data, teachers: cleanTeachers };
    }

    return data;
  }

  /**
   * Dispatch smart synchronization with adaptive debounce & delta patch support
   */
  public requestSync(params: {
    slice: StateSliceName;
    payload: any;
    version?: number;
    immediate?: boolean;
    onCompleted?: (success: boolean) => void;
  }): Promise<boolean> {
    const { slice, payload, version, immediate = false, onCompleted } = params;

    return new Promise((resolve) => {
      // Coalesce / deduplicate in queue
      const existingIdx = this.queue.findIndex((q) => q.slice === slice);
      const queueItem: QueuedSyncItem = {
        id: `sync_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        slice,
        payload,
        version,
        timestamp: Date.now(),
        retryCount: 0,
      };

      if (existingIdx !== -1) {
        this.queue[existingIdx] = queueItem;
      } else {
        this.queue.push(queueItem);
      }
      this.saveQueueToStorage();

      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
      }

      const runSync = async () => {
        const success = await this.drainQueue();
        onCompleted?.(success);
        resolve(success);
      };

      if (immediate || this.currentTier === 'HIGH_SPEED') {
        runSync();
      } else {
        this.status = 'queued';
        this.notifySubscribers();
        this.debounceTimer = setTimeout(runSync, this.debounceMs);
      }
    });
  }

  /**
   * Drains the sync queue by sending delta patches or full state updates
   */
  public async drainQueue(): Promise<boolean> {
    if (this.isProcessingQueue || this.queue.length === 0) {
      return true;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.status = 'offline';
      this.notifySubscribers();
      return false;
    }

    this.isProcessingQueue = true;
    this.status = 'syncing';
    this.notifySubscribers();

    let allSuccessful = true;
    const itemsToProcess = [...this.queue];

    for (const item of itemsToProcess) {
      const startTime = Date.now();
      try {
        const compact = this.prepareCompactPayload(item.slice, item.payload);
        const jsonStr = JSON.stringify(compact);
        const payloadBytes = jsonStr.length;

        // HTTP sync to Server API (Uses lightweight /api/state/patch for specific slices, or /api/state/sync for all)
        const controller = new AbortController();
        const timeoutMs = this.currentTier === 'ULTRA_SAVER' ? 14000 : 8000;
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        const targetUrl = item.slice === 'all' ? '/api/state/sync' : '/api/state/patch';
        const requestBody = item.slice === 'all'
          ? jsonStr
          : JSON.stringify({ slice: item.slice, data: compact, timestamp: item.timestamp });

        const res = await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
            'Pragma': 'no-cache',
            'Expires': '0',
          },
          signal: controller.signal,
          body: requestBody,
        });

        clearTimeout(timeoutId);

        if (res.ok) {
          const elapsed = Date.now() - startTime;
          this.lastSyncDurationMs = elapsed;
          this.lastSyncBytes = payloadBytes;
          this.lastSyncTime = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
          
          // Remove processed item from queue (succeeded in API server)
          this.queue = this.queue.filter((q) => q.id !== item.id);
          this.saveQueueToStorage();
        } else {
          item.retryCount += 1;
          allSuccessful = false;
        }
      } catch (err) {
        item.retryCount += 1;
        allSuccessful = false;
        console.warn(`[AdaptiveSyncEngine] Failed sync for slice "${item.slice}":`, err);
      }
    }

    this.isProcessingQueue = false;
    this.status = this.queue.length === 0 ? 'synced' : 'queued';
    this.notifySubscribers();

    return allSuccessful;
  }
}

export const adaptiveSyncEngine = new AdaptiveSyncEngine();
