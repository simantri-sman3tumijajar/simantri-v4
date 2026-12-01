/**
 * Adaptive Network Monitor
 * 
 * Mendeteksi kualitas & kecepatan jaringan secara real-time melalui kombinasi:
 * 1. Network Information API (navigator.connection)
 * 2. Active Latency & Jitter Probe (Exponential Moving Average / EMA)
 * 3. Heuristik Hotspot Seluler & Deteksi Fluktuasi Bandwidth
 */

export type NetworkAdaptiveTier = 'TIER_HIGH_SPEED' | 'TIER_BALANCED' | 'TIER_CONSTRAINED' | 'TIER_OFFLINE';

export interface NetworkTelemetry {
  tier: NetworkAdaptiveTier;
  isOnline: boolean;
  effectiveType: 'slow-2g' | '2g' | '3g' | '4g' | 'wifi' | 'unknown';
  downlinkMbps: number;
  rttMs: number;
  jitterMs: number;
  saveData: boolean;
  isHotspotLikely: boolean;
  speedLabel: string;
  recommendedDebounceMs: number;
  recommendedBatchWindowMs: number;
  maxBatchSize: number;
  lastProbeTimestamp: number;
}

export type NetworkTelemetryListener = (telemetry: NetworkTelemetry) => void;

export class AdaptiveNetworkMonitor {
  private static instance: AdaptiveNetworkMonitor;
  private listeners: Set<NetworkTelemetryListener> = new Set();

  private isOnline: boolean = typeof navigator !== 'undefined' ? navigator.onLine : true;
  private effectiveType: 'slow-2g' | '2g' | '3g' | '4g' | 'wifi' | 'unknown' = '4g';
  private downlinkMbps: number = 5.0;
  private rttMs: number = 45;
  private jitterMs: number = 8;
  private saveData: boolean = false;
  private lastProbeLatency: number = 45;
  private lastProbeTimestamp: number = Date.now();
  private userOverride: 'auto' | 'high_speed' | 'balanced' | 'ultra_saver' = 'auto';
  private probeTimer: any = null;

  private constructor() {
    this.loadUserPreference();
    this.initEventListeners();
    this.refreshMetrics();
    this.startPeriodicProbes();
  }

  public static getInstance(): AdaptiveNetworkMonitor {
    if (!AdaptiveNetworkMonitor.instance) {
      AdaptiveNetworkMonitor.instance = new AdaptiveNetworkMonitor();
    }
    return AdaptiveNetworkMonitor.instance;
  }

  private loadUserPreference() {
    if (typeof window === 'undefined') return;
    try {
      const saved = localStorage.getItem('smantri_data_saver_mode');
      if (saved === 'high_saver' || saved === 'ultra_saver') this.userOverride = 'ultra_saver';
      else if (saved === 'balanced') this.userOverride = 'balanced';
      else if (saved === 'full_speed') this.userOverride = 'high_speed';
      else this.userOverride = 'auto';
    } catch {}
  }

  public setUserPreference(pref: 'auto' | 'high_speed' | 'balanced' | 'ultra_saver') {
    this.userOverride = pref;
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(
          'smantri_data_saver_mode',
          pref === 'ultra_saver' ? 'high_saver' : pref === 'high_speed' ? 'full_speed' : pref
        );
      } catch {}
    }
    this.notifySubscribers();
  }

  public getUserPreference() {
    return this.userOverride;
  }

  private initEventListeners() {
    if (typeof window === 'undefined') return;

    window.addEventListener('online', () => {
      this.isOnline = true;
      this.refreshMetrics();
      this.executeQuickProbe().then(() => this.notifySubscribers());
    });

    window.addEventListener('offline', () => {
      this.isOnline = false;
      this.notifySubscribers();
    });

    const conn = (navigator as any)?.connection || (navigator as any)?.mozConnection || (navigator as any)?.webkitConnection;
    if (conn && typeof conn.addEventListener === 'function') {
      conn.addEventListener('change', () => {
        this.refreshMetrics();
        this.notifySubscribers();
      });
    }
  }

  private refreshMetrics() {
    if (typeof navigator === 'undefined') return;
    this.isOnline = navigator.onLine;

    const conn = (navigator as any)?.connection || (navigator as any)?.mozConnection || (navigator as any)?.webkitConnection;
    if (conn) {
      if (typeof conn.downlink === 'number') this.downlinkMbps = Math.max(0.05, conn.downlink);
      if (typeof conn.rtt === 'number') this.rttMs = Math.max(10, conn.rtt);
      if (conn.effectiveType) this.effectiveType = conn.effectiveType;
      this.saveData = Boolean(conn.saveData);
    }
  }

  /**
   * Mengukur latensi aktual dan jitter menggunakan Exponential Moving Average (EMA)
   */
  public async executeQuickProbe(): Promise<number> {
    if (typeof window === 'undefined' || !navigator.onLine) {
      this.isOnline = false;
      return 9999;
    }

    const start = performance.now();
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);

      // Probe endpoint ringan berukuran < 100 bytes dengan no-cache
      const res = await fetch(`/api/health?_probe=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (res.ok) {
        const rawLatency = Math.max(5, Math.round(performance.now() - start));
        // Hitung jitter = |latency saat ini - latency sebelumnya|
        const currentJitter = Math.abs(rawLatency - this.lastProbeLatency);
        this.jitterMs = Math.round(this.jitterMs * 0.7 + currentJitter * 0.3);
        // Exponential Moving Average (EMA) untuk stabilisasi RTT
        this.rttMs = Math.round(this.rttMs * 0.4 + rawLatency * 0.6);
        this.lastProbeLatency = rawLatency;
        this.lastProbeTimestamp = Date.now();
        this.isOnline = true;
      }
    } catch {
      // Jaringan mengalami drop atau timeout
      if (navigator.onLine) {
        this.rttMs = Math.min(5000, this.rttMs + 300);
      }
    }

    this.notifySubscribers();
    return this.rttMs;
  }

  private startPeriodicProbes() {
    if (typeof window === 'undefined') return;
    // Probe berkala setiap 60 detik hanya saat tab aktif
    this.probeTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        this.executeQuickProbe();
      }
    }, 60000);
  }

  public getTelemetry(): NetworkTelemetry {
    let tier: NetworkAdaptiveTier = 'TIER_BALANCED';
    const isHotspot =
      this.saveData ||
      (this.downlinkMbps >= 0.3 && this.downlinkMbps <= 2.2 && (this.rttMs >= 80 || this.jitterMs > 35));

    if (!this.isOnline) {
      tier = 'TIER_OFFLINE';
    } else if (this.userOverride === 'ultra_saver') {
      tier = 'TIER_CONSTRAINED';
    } else if (this.userOverride === 'high_speed') {
      tier = 'TIER_HIGH_SPEED';
    } else if (this.userOverride === 'balanced') {
      tier = 'TIER_BALANCED';
    } else {
      // Automatic Detection Logic
      if (
        this.saveData ||
        this.effectiveType === 'slow-2g' ||
        this.effectiveType === '2g' ||
        this.downlinkMbps < 1.0 ||
        this.rttMs > 250
      ) {
        tier = 'TIER_CONSTRAINED';
      } else if (
        this.effectiveType === '3g' ||
        this.downlinkMbps < 3.5 ||
        isHotspot ||
        this.rttMs > 100
      ) {
        tier = 'TIER_BALANCED';
      } else {
        tier = 'TIER_HIGH_SPEED';
      }
    }

    // Dynamic strategy settings based on evaluated tier
    let recommendedDebounceMs = 250;
    let recommendedBatchWindowMs = 300;
    let maxBatchSize = 25;

    switch (tier) {
      case 'TIER_HIGH_SPEED':
        recommendedDebounceMs = 50;
        recommendedBatchWindowMs = 100;
        maxBatchSize = 50;
        break;
      case 'TIER_BALANCED':
        recommendedDebounceMs = 250;
        recommendedBatchWindowMs = 350;
        maxBatchSize = 20;
        break;
      case 'TIER_CONSTRAINED':
        recommendedDebounceMs = 700;
        recommendedBatchWindowMs = 1200;
        maxBatchSize = 10;
        break;
      case 'TIER_OFFLINE':
        recommendedDebounceMs = 10000;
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
      isHotspotLikely: isHotspot,
      speedLabel,
      recommendedDebounceMs,
      recommendedBatchWindowMs,
      maxBatchSize,
      lastProbeTimestamp: this.lastProbeTimestamp,
    };
  }

  public subscribe(listener: NetworkTelemetryListener): () => void {
    this.listeners.add(listener);
    listener(this.getTelemetry());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifySubscribers() {
    const telemetry = this.getTelemetry();
    this.listeners.forEach((fn) => {
      try {
        fn(telemetry);
      } catch {}
    });
  }
}

export const adaptiveNetworkMonitor = AdaptiveNetworkMonitor.getInstance();
