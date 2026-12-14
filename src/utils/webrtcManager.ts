import QRCode from 'qrcode';
import {
  getStoreRecord,
  upsertStoreRecord,
  deleteStoreRecord,
  subscribeStoreRecord,
  subscribeStoreCollection,
} from './localRealtimeStore';

export type WebRtcStatus = 'idle' | 'initializing' | 'listening' | 'connected' | 'disconnected' | 'error';
export type ScannerMode = 'default' | 'ljk';
export type LjkScopeMode = 'bottom' | 'full';

export interface ScannerChannelStates {
  localBus: boolean;
  api: boolean;
  webrtc: boolean;
  deviceInfo: string;
  lastSeenAt: number;
}

export interface WebRtcListener {
  onStatusChange?: (status: WebRtcStatus, message?: string) => void;
  onChannelChange?: (channels: ScannerChannelStates) => void;
  onImageReceived?: (base64Image: string) => void;
  onImagesReceived?: (base64Images: string[]) => void;
  onMobileDisconnect?: (reason: string) => void;
}

const ACTIVE_SESSION_STORAGE_KEY = 'simantri_active_koreksi_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours reload-proof lifetime
const MOBILE_PING_FRESHNESS_MS = 120_000; // 2 minutes tolerance for live ping

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun4.l.google.com:19302' },
];

interface PersistedScannerSession {
  roomId: string;
  createdAt: number;
  expiresAt: number;
}

interface IncomingChunkBuffer {
  batchId: string;
  totalChunks: number;
  chunks: string[];
  receivedCount: number;
  createdAt: number;
}

/**
 * 100% Synchronous pure-JS SVG QR Code generator using QRCode.create().
 * Zero canvas dependency, zero async race conditions, renders in < 1ms.
 */
export function buildQrSvgDataUrl(text: string): string {
  if (!text) return '';
  try {
    const qrLib: any = (QRCode as any)?.create
      ? QRCode
      : (QRCode as any)?.default?.create
      ? (QRCode as any).default
      : null;

    if (!qrLib) return '';

    const qr = qrLib.create(text, { errorCorrectionLevel: 'M' });
    const size: number = qr.modules.size;
    const data: Uint8Array | number[] = qr.modules.data;
    const margin = 2;
    const viewBoxSize = size + margin * 2;

    const pathParts: string[] = [];
    for (let y = 0; y < size; y++) {
      let x = 0;
      while (x < size) {
        if (data[y * size + x]) {
          let run = 1;
          while (x + run < size && data[y * size + (x + run)]) {
            run++;
          }
          pathParts.push(`M${x + margin} ${y + margin}h${run}v1h-${run}z`);
          x += run;
        } else {
          x++;
        }
      }
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewBoxSize} ${viewBoxSize}" shape-rendering="crispEdges"><rect width="${viewBoxSize}" height="${viewBoxSize}" fill="#ffffff"/><path fill="#1e1b4b" d="${pathParts.join('')}"/></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  } catch (err) {
    console.error('[QR Sync SVG Error]:', err);
    return '';
  }
}

function readPersistedSession(): PersistedScannerSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedScannerSession;
    if (parsed && parsed.roomId && Number(parsed.expiresAt) > Date.now()) {
      return parsed;
    }
    localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  return null;
}

function writePersistedSession(session: PersistedScannerSession): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore storage errors
  }
}

function clearPersistedSession(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

async function fetchJsonSafe(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = 9000
): Promise<{ ok: boolean; status: number; data: any }> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller ? controller.signal : undefined,
    });
    const rawText = await res.text().catch(() => '');
    let data: any = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

class WebRtcSessionManager {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private pendingRemoteIce: RTCIceCandidateInit[] = [];
  private lastSignalId: number = 0;
  private signalPollTimer: any = null;
  private chunkBuffers: Map<string, IncomingChunkBuffer> = new Map();

  private peerId: string = '';
  private scanMode: ScannerMode = 'default';
  private ljkScope: LjkScopeMode = 'bottom';
  private qrCodeUrl: string = '';
  private mobileUploadUrl: string = '';
  private status: WebRtcStatus = 'idle';
  private errorMsg: string = '';
  private listeners: Set<WebRtcListener> = new Set();
  private receivedImagesHistory: string[] = [];
  private processedSignatures: Set<string> = new Set();
  private processedBatchIds: Set<string> = new Set();
  private isExplicitlyDisconnectedByLaptop: boolean = false;
  private hasNotifiedMobileDisconnect: boolean = false;
  private relayPollTimer: any = null;
  private localSessionUnsub: (() => void) | null = null;
  private localBatchUnsub: (() => void) | null = null;

  // Independent multi-transport connection tracking (Zero-Clobber State Machine)
  private hasLocalBusConnection: boolean = false;
  private lastMobileBusPing: number = 0;
  private hasApiConnection: boolean = false;
  private lastMobileApiPing: number = 0;
  private apiConsecutiveMissCount: number = 0;
  private hasWebRtcConnection: boolean = false;
  private mobileDeviceInfo: string = '';
  private lastSeenAt: number = 0;

  constructor() {
    const existing = readPersistedSession();
    if (existing?.roomId) {
      this.peerId = existing.roomId;
      this.refreshQrSync(existing.roomId);
      if (this.qrCodeUrl) {
        this.status = 'listening';
      }
    }
  }

  private getImageSig(img: string): string {
    if (!img) return '';
    return `${img.length}-${img.slice(0, 32)}-${img.slice(-32)}`;
  }

  private processIncomingImages(incoming: string[]) {
    if (!incoming || incoming.length === 0) return;
    const uniqueNew: string[] = [];
    for (const img of incoming) {
      if (!img) continue;
      const sig = this.getImageSig(img);
      if (!this.processedSignatures.has(sig)) {
        this.processedSignatures.add(sig);
        uniqueNew.push(img);
      }
    }

    if (uniqueNew.length === 0) return;

    this.receivedImagesHistory.push(...uniqueNew);
    this.listeners.forEach((l) => {
      if (l.onImagesReceived) {
        l.onImagesReceived(uniqueNew);
      } else if (l.onImageReceived) {
        uniqueNew.forEach((img) => l.onImageReceived?.(img));
      }
    });
  }

  public getStatus(): WebRtcStatus {
    return this.status;
  }

  public getChannelStates(): ScannerChannelStates {
    return {
      localBus: this.hasLocalBusConnection,
      api: this.hasApiConnection,
      webrtc: this.hasWebRtcConnection,
      deviceInfo: this.mobileDeviceInfo,
      lastSeenAt: this.lastSeenAt,
    };
  }

  public getPeerId(): string {
    return this.peerId;
  }

  public getScanMode(): ScannerMode {
    return this.scanMode;
  }

  public setScanMode(mode: ScannerMode): void {
    if (this.scanMode === mode && this.qrCodeUrl) return;
    this.scanMode = mode;
    if (this.peerId) {
      this.refreshQrSync(this.peerId);
      this.recomputeConnectionStatus(true);
    }
  }

  public getLjkScope(): LjkScopeMode {
    return this.ljkScope;
  }

  public setLjkScope(scope: LjkScopeMode): void {
    if (this.ljkScope === scope && this.qrCodeUrl) return;
    this.ljkScope = scope;
    if (this.peerId) {
      this.refreshQrSync(this.peerId);
      this.recomputeConnectionStatus(true);
    }
  }

  public getQrCodeUrl(): string {
    if (!this.qrCodeUrl && this.peerId) {
      this.refreshQrSync(this.peerId);
    }
    return this.qrCodeUrl;
  }

  public getMobileUploadUrl(): string {
    if (!this.mobileUploadUrl && this.peerId) {
      this.refreshQrSync(this.peerId);
    }
    return this.mobileUploadUrl;
  }

  public getErrorMessage(): string {
    return this.errorMsg;
  }

  public getReceivedImages(): string[] {
    return [...this.receivedImagesHistory];
  }

  public isConnected(): boolean {
    return this.status === 'connected';
  }

  private refreshQrSync(roomId: string): void {
    if (typeof window === 'undefined' || !roomId) return;
    // Always anchor QR scanner URL at origin root (/) so QR matrix stays minimal & bypasses staff route paths
    const basePath = `${window.location.origin}/`;
    const modeParam = this.scanMode === 'ljk' ? '&scanMode=ljk' : '';
    const scopeParam = this.scanMode === 'ljk' && this.ljkScope === 'full' ? '&ljkScope=full' : '';
    const url = `${basePath}?mode=scanner&sessionId=${encodeURIComponent(roomId)}${modeParam}${scopeParam}`;
    this.mobileUploadUrl = url;
    this.qrCodeUrl = buildQrSvgDataUrl(url);
  }

  private notifyChannels() {
    const snapshot = this.getChannelStates();
    this.listeners.forEach((l) => {
      l.onChannelChange?.(snapshot);
    });
  }

  private notifyStatus(status: WebRtcStatus, msg: string = '', forceNotify: boolean = false) {
    const changed = forceNotify || this.status !== status || this.errorMsg !== msg;
    this.status = status;
    this.errorMsg = msg;
    if (changed) {
      this.listeners.forEach((l) => {
        if (l.onStatusChange) {
          l.onStatusChange(status, msg);
        }
      });
    }
    this.notifyChannels();
  }

  private recomputeConnectionStatus(forceNotify: boolean = false) {
    if (this.isExplicitlyDisconnectedByLaptop) {
      this.notifyStatus('listening', '', forceNotify);
      return;
    }

    const anyTransportActive =
      this.hasWebRtcConnection || this.hasLocalBusConnection || this.hasApiConnection;

    if (anyTransportActive) {
      this.notifyStatus('connected', '', forceNotify);
    } else if (this.peerId && this.qrCodeUrl) {
      this.notifyStatus('listening', '', forceNotify);
    } else if (this.status === 'error') {
      this.notifyStatus('error', this.errorMsg, forceNotify);
    } else {
      this.notifyStatus('listening', '', forceNotify);
    }
  }

  private resetTransportFlags() {
    this.hasLocalBusConnection = false;
    this.lastMobileBusPing = 0;
    this.hasApiConnection = false;
    this.lastMobileApiPing = 0;
    this.apiConsecutiveMissCount = 0;
    this.hasWebRtcConnection = false;
    this.mobileDeviceInfo = '';
    this.lastSeenAt = 0;
  }

  public subscribe(listener: WebRtcListener): () => void {
    this.listeners.add(listener);
    if (listener.onStatusChange) {
      listener.onStatusChange(this.status, this.errorMsg);
    }
    if (listener.onChannelChange) {
      listener.onChannelChange(this.getChannelStates());
    }
    if (this.peerId) {
      if (!this.relayPollTimer) {
        this.startRelayPolling(this.peerId);
      }
      if (!this.signalPollTimer) {
        this.startSignalPolling(this.peerId);
      }
      if (!this.localBatchUnsub || !this.localSessionUnsub) {
        this.attachLocalBusSync(this.peerId);
      }
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.stopRelayPolling();
        this.stopSignalPolling();
        this.detachLocalBusSync();
      }
    };
  }

  public async resumeIfPersisted(): Promise<void> {
    const existing = readPersistedSession();
    if (!existing?.roomId) return;
    if (!this.peerId || !this.qrCodeUrl) {
      await this.initSession(false);
    } else {
      if (!this.relayPollTimer) this.startRelayPolling(this.peerId);
      if (!this.signalPollTimer) this.startSignalPolling(this.peerId);
      if (!this.localBatchUnsub || !this.localSessionUnsub) this.attachLocalBusSync(this.peerId);
      await this.forceCheckStatus();
      this.recomputeConnectionStatus(true);
    }
  }

  public async forceCheckStatus(): Promise<void> {
    const roomId = this.peerId;
    if (!roomId) return;

    try {
      const snap = await getStoreRecord('mobile_scanner_sessions', roomId);
      if (snap.exists && snap.data) {
        this.handleLocalSessionSnapshot(snap.data);
      }
    } catch {
      // Silent fallback
    }

    await Promise.all([this.pollRelayOnce(roomId), this.pollSignalsOnce(roomId)]);
  }

  public stopRelayPolling() {
    if (this.relayPollTimer) {
      clearTimeout(this.relayPollTimer);
      this.relayPollTimer = null;
    }
  }

  private stopSignalPolling() {
    if (this.signalPollTimer) {
      clearTimeout(this.signalPollTimer);
      this.signalPollTimer = null;
    }
  }

  private closeRtcPeer(preservePendingIce: boolean = false) {
    if (!preservePendingIce) {
      this.pendingRemoteIce = [];
    }
    this.chunkBuffers.clear();
    if (this.dc) {
      try {
        this.dc.onmessage = null;
        this.dc.onopen = null;
        this.dc.onclose = null;
        this.dc.onerror = null;
        this.dc.close();
      } catch {}
      this.dc = null;
    }
    if (this.pc) {
      try {
        this.pc.onicecandidate = null;
        this.pc.ondatachannel = null;
        this.pc.onconnectionstatechange = null;
        this.pc.oniceconnectionstatechange = null;
        this.pc.close();
      } catch {}
      this.pc = null;
    }
    this.hasWebRtcConnection = false;
  }

  private detachLocalBusSync() {
    if (this.localSessionUnsub) {
      try {
        this.localSessionUnsub();
      } catch {}
      this.localSessionUnsub = null;
    }
    if (this.localBatchUnsub) {
      try {
        this.localBatchUnsub();
      } catch {}
      this.localBatchUnsub = null;
    }
  }

  private handleLocalSessionSnapshot(data: Record<string, any>) {
    if (!data) return;

    if (data.status === 'disconnected-by-mobile') {
      this.closeRtcPeer();
      this.resetTransportFlags();
      this.isExplicitlyDisconnectedByLaptop = true;
      this.recomputeConnectionStatus();
      if (!this.hasNotifiedMobileDisconnect) {
        this.hasNotifiedMobileDisconnect = true;
        this.listeners.forEach((l) =>
          l.onMobileDisconnect?.(data.disconnectMessage || 'Koneksi diputuskan oleh perangkat HP Android / iOS.')
        );
      }
      return;
    }

    if (data.status === 'disconnected-by-laptop') {
      this.closeRtcPeer();
      this.resetTransportFlags();
      this.isExplicitlyDisconnectedByLaptop = true;
      this.recomputeConnectionStatus();
      return;
    }

    const lastMobilePing = Number(data.lastPingMobile || 0);
    const isFreshMobilePing =
      lastMobilePing > 0 &&
      Date.now() - lastMobilePing < MOBILE_PING_FRESHNESS_MS &&
      data.status !== 'closed';

    if (data.status === 'connected' || isFreshMobilePing) {
      this.hasLocalBusConnection = true;
      this.lastMobileBusPing = lastMobilePing || Date.now();
      this.lastSeenAt = Math.max(this.lastSeenAt, this.lastMobileBusPing);
      if (data.deviceInfo) {
        this.mobileDeviceInfo = String(data.deviceInfo);
      }
      this.hasNotifiedMobileDisconnect = false;
      this.isExplicitlyDisconnectedByLaptop = false;
      this.recomputeConnectionStatus();
    } else if (data.status === 'waiting' && !isFreshMobilePing) {
      this.hasLocalBusConnection = false;
      this.recomputeConnectionStatus();
    }
  }

  private attachLocalBusSync(roomId: string) {
    this.detachLocalBusSync();
    if (!roomId) return;

    try {
      this.localSessionUnsub = subscribeStoreRecord('mobile_scanner_sessions', roomId, (snap) => {
        if (!snap.exists || !snap.data) return;
        this.handleLocalSessionSnapshot(snap.data);
      });

      this.localBatchUnsub = subscribeStoreCollection(
        `mobile_scanner_sessions/${roomId}/batches`,
        (records) => {
          const imgs: string[] = [];
          records.forEach((rec) => {
            if (this.processedBatchIds.has(rec.id)) return;
            this.processedBatchIds.add(rec.id);
            const payload = rec.data || {};
            if (Array.isArray(payload.images)) {
              imgs.push(...payload.images);
            } else if (typeof payload.image === 'string') {
              imgs.push(payload.image);
            }
            deleteStoreRecord(`mobile_scanner_sessions/${roomId}/batches`, rec.id).catch(() => {});
          });
          if (imgs.length > 0) {
            this.hasLocalBusConnection = true;
            this.lastMobileBusPing = Date.now();
            this.lastSeenAt = Date.now();
            this.hasNotifiedMobileDisconnect = false;
            this.isExplicitlyDisconnectedByLaptop = false;
            this.recomputeConnectionStatus();
            this.processIncomingImages(imgs);
          }
        }
      );
    } catch {
      // Relay API + WebRTC continue seamlessly
    }
  }

  // --- Native WebRTC RTCPeerConnection + 16KB Chunked DataChannel Signaling ---
  private async postSignal(roomId: string, type: string, payload: any): Promise<void> {
    await fetchJsonSafe(`/api/mobile-sync/session/${encodeURIComponent(roomId)}/signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'laptop', type, payload }),
    });
  }

  private sendDataChannelJson(obj: Record<string, any>): void {
    if (this.dc && this.dc.readyState === 'open') {
      try {
        this.dc.send(JSON.stringify(obj));
      } catch {}
    }
  }

  private handleIncomingDataChannelMessage(rawData: any) {
    let data: any = null;
    if (typeof rawData === 'string') {
      try {
        data = JSON.parse(rawData);
      } catch {
        return;
      }
    } else if (rawData && typeof rawData === 'object') {
      data = rawData;
    }
    if (!data || !data.type) return;

    this.hasWebRtcConnection = true;
    this.lastSeenAt = Date.now();
    this.isExplicitlyDisconnectedByLaptop = false;

    if (data.type === 'PING') {
      this.sendDataChannelJson({ type: 'PONG', ts: Date.now() });
      return;
    }

    if (data.type === 'CHUNK_START' && data.batchId && Number(data.totalChunks) > 0) {
      this.chunkBuffers.set(String(data.batchId), {
        batchId: String(data.batchId),
        totalChunks: Number(data.totalChunks),
        chunks: new Array<string>(Number(data.totalChunks)).fill(''),
        receivedCount: 0,
        createdAt: Date.now(),
      });
      return;
    }

    if (data.type === 'CHUNK_DATA' && data.batchId && typeof data.chunk === 'string') {
      const buf = this.chunkBuffers.get(String(data.batchId));
      const idx = Number(data.index);
      if (buf && idx >= 0 && idx < buf.totalChunks) {
        if (!buf.chunks[idx]) {
          buf.receivedCount += 1;
        }
        buf.chunks[idx] = data.chunk;
      }
      return;
    }

    if (data.type === 'CHUNK_END' && data.batchId) {
      const batchId = String(data.batchId);
      const buf = this.chunkBuffers.get(batchId);
      this.chunkBuffers.delete(batchId);
      if (buf && buf.receivedCount === buf.totalChunks) {
        try {
          const parsed = JSON.parse(buf.chunks.join(''));
          const imgs: string[] = Array.isArray(parsed)
            ? parsed.filter((x) => typeof x === 'string' && x.length > 0)
            : typeof parsed === 'string'
            ? [parsed]
            : [];
          if (imgs.length > 0) {
            this.recomputeConnectionStatus();
            this.processIncomingImages(imgs);
          }
          this.sendDataChannelJson({ type: 'PHOTO_ACK', batchId });
        } catch {
          // Malformed payload; mobile will auto-fallback to HTTPS Relay API
        }
      }
      return;
    }

    if (data.type === 'BATCH_PHOTO_UPLOAD' && Array.isArray(data.payload)) {
      this.processIncomingImages(data.payload as string[]);
      if (data.batchId) {
        this.sendDataChannelJson({ type: 'PHOTO_ACK', batchId: data.batchId });
      }
      return;
    }

    if (data.type === 'PHOTO_UPLOAD' && data.payload) {
      this.processIncomingImages([String(data.payload)]);
      if (data.batchId) {
        this.sendDataChannelJson({ type: 'PHOTO_ACK', batchId: data.batchId });
      }
    }
  }

  private async handleRemoteOffer(roomId: string, sdpOffer: RTCSessionDescriptionInit) {
    if (typeof RTCPeerConnection === 'undefined') return;
    this.closeRtcPeer(true);

    try {
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      this.pc = pc;

      pc.onicecandidate = (ev) => {
        if (ev.candidate && this.peerId === roomId) {
          this.postSignal(roomId, 'ice', ev.candidate.toJSON()).catch(() => {});
        }
      };

      pc.onconnectionstatechange = () => {
        if (this.pc !== pc) return;
        const st = pc.connectionState;
        if (st === 'connected') {
          this.hasWebRtcConnection = true;
          this.lastSeenAt = Date.now();
          this.recomputeConnectionStatus();
        } else if (st === 'disconnected' || st === 'failed' || st === 'closed') {
          this.hasWebRtcConnection = false;
          this.recomputeConnectionStatus();
        }
      };

      pc.ondatachannel = (ev) => {
        if (this.pc !== pc) return;
        const dc = ev.channel;
        this.dc = dc;

        dc.onopen = () => {
          if (this.dc !== dc) return;
          this.hasWebRtcConnection = true;
          this.lastSeenAt = Date.now();
          this.isExplicitlyDisconnectedByLaptop = false;
          this.recomputeConnectionStatus();
          this.sendDataChannelJson({ type: 'CONNECTION_CONFIRMED' });
        };

        dc.onmessage = (msgEv) => {
          this.handleIncomingDataChannelMessage(msgEv.data);
        };

        dc.onclose = () => {
          if (this.dc === dc) {
            this.dc = null;
            this.hasWebRtcConnection = false;
            this.recomputeConnectionStatus();
          }
        };

        dc.onerror = () => {
          if (this.dc === dc) {
            this.hasWebRtcConnection = false;
            this.recomputeConnectionStatus();
          }
        };
      };

      await pc.setRemoteDescription(new RTCSessionDescription(sdpOffer));

      // Drain any ICE candidates that arrived before Offer completed
      for (const ice of this.pendingRemoteIce) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(ice));
        } catch {}
      }
      this.pendingRemoteIce = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await this.postSignal(roomId, 'answer', {
        type: answer.type,
        sdp: answer.sdp,
      });
    } catch {
      this.closeRtcPeer();
    }
  }

  private async pollSignalsOnce(roomId: string): Promise<void> {
    if (!roomId || this.peerId !== roomId || this.isExplicitlyDisconnectedByLaptop) return;
    if (typeof RTCPeerConnection === 'undefined') return;

    const res = await fetchJsonSafe(
      `/api/mobile-sync/session/${encodeURIComponent(roomId)}/signals?for=laptop&since=${this.lastSignalId}&_t=${Date.now()}`,
      { cache: 'no-store' },
      7000
    );

    if (!res.ok || !res.data?.success || !Array.isArray(res.data.signals)) return;
    const maxId = Number(res.data.maxId);
    if (!Number.isNaN(maxId) && maxId > 0 && maxId < this.lastSignalId) {
      this.lastSignalId = 0;
    }
    if (Number(res.data.lastId) > this.lastSignalId) {
      this.lastSignalId = Number(res.data.lastId);
    }

    for (const sig of res.data.signals) {
      if (this.peerId !== roomId) return;
      if (sig.type === 'offer' && sig.payload) {
        await this.handleRemoteOffer(roomId, sig.payload);
      } else if (sig.type === 'ice' && sig.payload) {
        if (this.pc && this.pc.remoteDescription) {
          try {
            await this.pc.addIceCandidate(new RTCIceCandidate(sig.payload));
          } catch {}
        } else {
          this.pendingRemoteIce.push(sig.payload);
        }
      }
    }
  }

  private startSignalPolling(roomId: string) {
    this.stopSignalPolling();
    const tick = async () => {
      if (!this.peerId || this.peerId !== roomId || this.listeners.size === 0) {
        this.stopSignalPolling();
        return;
      }

      const isVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
      if (isVisible && (typeof navigator === 'undefined' || navigator.onLine)) {
        await this.pollSignalsOnce(roomId);
      }

      if (this.peerId === roomId && this.listeners.size > 0) {
        // Fast 1s signaling while establishing P2P; slow 6s once WebRTC DataChannel is already open
        const nextDelay = !isVisible ? 8000 : this.hasWebRtcConnection ? 6000 : 1200;
        this.signalPollTimer = setTimeout(tick, nextDelay);
      }
    };
    tick();
  }

  private async pollRelayOnce(roomId: string): Promise<void> {
    if (!roomId || this.peerId !== roomId) return;

    try {
      let shouldPollImages = false;
      const statusRes = await fetchJsonSafe(
        `/api/mobile-sync/session/${encodeURIComponent(roomId)}/status?client=laptop&_t=${Date.now()}`,
        {
          cache: 'no-store',
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
            Pragma: 'no-cache',
            Expires: '0',
          },
        },
        5000
      );

      if (statusRes.ok && statusRes.data?.success) {
        const sJson = statusRes.data;
        if (Number(sJson.pendingImagesCount) > 0) {
          shouldPollImages = true;
        }
        if (sJson.status === 'disconnected-by-mobile') {
          this.closeRtcPeer();
          this.resetTransportFlags();
          this.isExplicitlyDisconnectedByLaptop = true;
          this.recomputeConnectionStatus();
          if (!this.hasNotifiedMobileDisconnect) {
            this.hasNotifiedMobileDisconnect = true;
            this.listeners.forEach((l) => {
              l.onMobileDisconnect?.(
                sJson.disconnectMessage || 'Koneksi diputuskan oleh perangkat HP Android / iOS.'
              );
            });
          }
        } else if (sJson.hpConnected) {
          this.apiConsecutiveMissCount = 0;
          this.hasApiConnection = true;
          this.lastMobileApiPing = Date.now();
          this.lastSeenAt = Math.max(this.lastSeenAt, this.lastMobileApiPing);
          if (sJson.deviceInfo) {
            this.mobileDeviceInfo = String(sJson.deviceInfo);
          }
          this.hasNotifiedMobileDisconnect = false;
          this.isExplicitlyDisconnectedByLaptop = false;
          this.recomputeConnectionStatus();
        } else {
          this.apiConsecutiveMissCount += 1;
          if (this.apiConsecutiveMissCount >= 2 && Date.now() - this.lastMobileApiPing > 18000) {
            this.hasApiConnection = false;
            this.recomputeConnectionStatus();
          }
        }
      }

      if (shouldPollImages) {
        const imagesRes = await fetchJsonSafe(
          `/api/mobile-sync/session/${encodeURIComponent(roomId)}/poll-images?_t=${Date.now()}`,
          { cache: 'no-store' },
          8000
        );
        if (imagesRes.ok && imagesRes.data?.success && Array.isArray(imagesRes.data.images) && imagesRes.data.images.length > 0) {
          this.hasApiConnection = true;
          this.lastMobileApiPing = Date.now();
          this.lastSeenAt = Date.now();
          this.isExplicitlyDisconnectedByLaptop = false;
          this.recomputeConnectionStatus();
          this.processIncomingImages(imagesRes.data.images);
        }
      }
    } catch {
      // Silent network retry
    }
  }

  private startRelayPolling(roomId: string) {
    this.stopRelayPolling();

    const runPoll = async () => {
      if (!this.peerId || this.peerId !== roomId || this.listeners.size === 0) {
        this.stopRelayPolling();
        return;
      }

      const isVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
      if (isVisible && (typeof navigator === 'undefined' || navigator.onLine)) {
        await this.pollRelayOnce(roomId);
      }

      if (this.peerId === roomId && this.listeners.size > 0) {
        const nextDelay = !isVisible
          ? 8000
          : this.hasWebRtcConnection && this.hasApiConnection
          ? 6000
          : 2000;
        this.relayPollTimer = setTimeout(runPoll, nextDelay);
      }
    };

    runPoll();
  }

  /**
   * Synchronously prepares roomId + QR Code SVG so the modal renders the QR immediately
   * with zero loading spinner, then activates background relay & WebRTC signaling.
   */
  public async initSession(forceNew: boolean = false): Promise<void> {
    if (!forceNew && this.peerId && this.qrCodeUrl) {
      // Clear any previous disconnect lock when modal is opened/re-initialized
      this.isExplicitlyDisconnectedByLaptop = false;
      this.hasNotifiedMobileDisconnect = false;
      this.refreshQrSync(this.peerId);
      fetchJsonSafe('/api/mobile-sync/session/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: this.peerId }),
      }).catch(() => {});
      if (!this.relayPollTimer) this.startRelayPolling(this.peerId);
      if (!this.signalPollTimer) this.startSignalPolling(this.peerId);
      if (!this.localBatchUnsub || !this.localSessionUnsub) this.attachLocalBusSync(this.peerId);
      this.recomputeConnectionStatus(true);
      await this.forceCheckStatus();
      return;
    }

    this.closeRtcPeer();
    this.stopRelayPolling();
    this.stopSignalPolling();
    this.detachLocalBusSync();
    this.lastSignalId = 0;
    this.isExplicitlyDisconnectedByLaptop = false;
    this.hasNotifiedMobileDisconnect = false;

    if (forceNew) {
      this.resetTransportFlags();
      this.processedBatchIds.clear();
    }

    const now = Date.now();
    const persisted = !forceNew ? readPersistedSession() : null;
    const roomId =
      persisted?.roomId ||
      `smantri-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    const createdAt = persisted?.createdAt || now;
    const expiresAt = now + SESSION_TTL_MS;

    this.peerId = roomId;
    writePersistedSession({ roomId, createdAt, expiresAt });

    // Generate pure SVG QR synchronously (< 1ms) — never hangs or spins!
    this.refreshQrSync(roomId);

    // Immediately transition to 'listening' (or 'connected') with valid QR ready
    this.recomputeConnectionStatus(true);

    // Register room proactively on Express / Cloudflare Edge relay (non-blocking)
    fetchJsonSafe('/api/mobile-sync/session/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId }),
    }).catch(() => {});

    // Start live relay polling + native WebRTC SDP/ICE signaling + local bus sync
    this.startRelayPolling(roomId);
    this.startSignalPolling(roomId);
    this.attachLocalBusSync(roomId);

    // Hydrate local bus state asynchronously without ever blocking UI
    Promise.race([
      getStoreRecord('mobile_scanner_sessions', roomId),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
    ])
      .then((existingSnap) => {
        if (this.peerId !== roomId) return;
        if (!forceNew && existingSnap && existingSnap.exists && existingSnap.data) {
          const existingData = existingSnap.data;
          const lastPing = Number(existingData.lastPingMobile || 0);
          const isActiveConnected =
            existingData.status === 'connected' ||
            (lastPing > 0 &&
              Date.now() - lastPing < MOBILE_PING_FRESHNESS_MS &&
              existingData.status !== 'disconnected-by-laptop' &&
              existingData.status !== 'disconnected-by-mobile');

          if (isActiveConnected) {
            this.handleLocalSessionSnapshot(existingData);
            upsertStoreRecord('mobile_scanner_sessions', roomId, { roomId, expiresAt }, { merge: true }).catch(() => {});
            return;
          }
        }
        upsertStoreRecord(
          'mobile_scanner_sessions',
          roomId,
          {
            roomId,
            status: 'waiting',
            createdAt,
            expiresAt,
            disconnectMessage: '',
          },
          { merge: true }
        ).catch(() => {});
      })
      .catch(() => {});
  }

  public disconnectMobile(): void {
    const oldRoomId = this.peerId;
    this.isExplicitlyDisconnectedByLaptop = true;
    const reasonMsg = 'Koneksi ke perangkat HP Android / Tablet telah diputuskan oleh Guru dari Laptop/PC.';

    if (this.dc && this.dc.readyState === 'open') {
      this.sendDataChannelJson({
        type: 'DISCONNECT_FROM_LAPTOP',
        message: reasonMsg,
        timestamp: new Date().toISOString(),
      });
    }

    setTimeout(() => {
      this.closeRtcPeer();
    }, 150);

    this.resetTransportFlags();
    clearPersistedSession();

    if (oldRoomId) {
      fetch(`/api/mobile-sync/session/${encodeURIComponent(oldRoomId)}/disconnect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: reasonMsg }),
      }).catch(() => {});

      upsertStoreRecord(
        'mobile_scanner_sessions',
        oldRoomId,
        {
          status: 'disconnected-by-laptop',
          disconnectMessage: reasonMsg,
          updatedAt: Date.now(),
        },
        { merge: true }
      ).catch(() => {});
    }

    this.notifyStatus('listening', '', true);

    this.listeners.forEach((l) => {
      if (l.onMobileDisconnect) {
        l.onMobileDisconnect('Diputuskan oleh Laptop');
      }
    });

    // After flushing disconnect to the old phone, rotate to a crisp new roomId so next scan never hits stale state
    setTimeout(() => {
      if (this.peerId === oldRoomId) {
        this.initSession(true);
      }
    }, 350);
  }

  public clearHistory(): void {
    this.receivedImagesHistory = [];
  }
}

export const webrtcSession = new WebRtcSessionManager();
