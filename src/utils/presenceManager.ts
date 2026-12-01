import { upsertStoreRecord, subscribeStoreCollection } from './localRealtimeStore';
import {
  TeacherPresenceRecord,
  PRESENCE_STALE_MS,
} from './teacherActivityHelper';

const COLLECTION_NAME = 'teacher_presence';
const TAB_LEASE_PREFIX = 'simantri_active_tabs_';
const PRESENCE_CHANNEL_NAME = 'simantri_realtime_presence_v2';

function getSessionTabId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    let tabId = sessionStorage.getItem('simantri_presence_tab_id');
    if (!tabId) {
      tabId = `tab_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 8)}`;
      sessionStorage.setItem('simantri_presence_tab_id', tabId);
    }
    return tabId;
  } catch {
    return `tab_${Math.random().toString(36).substring(2, 8)}`;
  }
}

function getDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'HP/Tablet Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iPhone/iPad';
  if (/CrOS/i.test(ua)) return 'Chromebook';
  if (/Windows/i.test(ua)) return 'Laptop/PC Windows';
  if (/Macintosh/i.test(ua)) return 'Mac';
  return 'Web Browser';
}

/**
 * Multi-tab lease manager in localStorage:
 * Ensures closing 1 of 2 open browser tabs does NOT mark the teacher offline,
 * while closing the LAST open tab immediately triggers offline detection.
 */
export function touchTabLease(teacherId: string): void {
  if (typeof window === 'undefined' || !teacherId) return;
  try {
    const key = `${TAB_LEASE_PREFIX}${teacherId}`;
    const raw = localStorage.getItem(key);
    const now = Date.now();
    const map: Record<string, number> = raw ? JSON.parse(raw) : {};
    // Prune stale leases (> 35s)
    Object.keys(map).forEach((k) => {
      if (typeof map[k] !== 'number' || now - map[k] > PRESENCE_STALE_MS) {
        delete map[k];
      }
    });
    map[getSessionTabId()] = now;
    localStorage.setItem(key, JSON.stringify(map));
  } catch {}
}

export function releaseTabLease(teacherId: string, clearAll: boolean = false): number {
  if (typeof window === 'undefined' || !teacherId) return 0;
  try {
    const key = `${TAB_LEASE_PREFIX}${teacherId}`;
    if (clearAll) {
      localStorage.removeItem(key);
      return 0;
    }
    const raw = localStorage.getItem(key);
    const now = Date.now();
    const map: Record<string, number> = raw ? JSON.parse(raw) : {};
    delete map[getSessionTabId()];
    Object.keys(map).forEach((k) => {
      if (typeof map[k] !== 'number' || now - map[k] > PRESENCE_STALE_MS) {
        delete map[k];
      }
    });
    const remainingCount = Object.keys(map).length;
    if (remainingCount === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(map));
    }
    return remainingCount;
  } catch {
    return 0;
  }
}

export interface PublishPresenceInput {
  teacherId: string;
  status: 'online' | 'offline';
  activeModule?: string;
  currentView?: string;
  currentActivity?: string;
  activeAssessmentId?: string;
  activeAssessmentInfo?: string;
  manualOverride?: boolean;
}

let presenceChannel: BroadcastChannel | null = null;
function getPresenceChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!presenceChannel) {
    try {
      presenceChannel = new BroadcastChannel(PRESENCE_CHANNEL_NAME);
    } catch {
      presenceChannel = null;
    }
  }
  return presenceChannel;
}

/**
 * Strip undefined keys cleanly for serialized payload persistence.
 */
function buildCleanPresencePayload(input: PublishPresenceInput): TeacherPresenceRecord {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const payload: TeacherPresenceRecord = {
    teacherId: input.teacherId,
    status: input.status,
    lastHeartbeatAt: nowMs,
    lastActive: nowIso,
    updatedAt: nowMs,
    sessionId: getSessionTabId(),
    deviceLabel: getDeviceLabel(),
    manualOverride: Boolean(input.manualOverride),
  };

  if (input.status === 'online') {
    if (input.activeModule) payload.activeModule = input.activeModule;
    if (input.currentView) payload.currentView = input.currentView;
    if (input.currentActivity) payload.currentActivity = input.currentActivity;
    if (input.activeAssessmentId) payload.activeAssessmentId = input.activeAssessmentId;
    if (input.activeAssessmentInfo) payload.activeAssessmentInfo = input.activeAssessmentInfo;
  }

  return payload;
}

/**
 * Zero-delay real-time presence publisher:
 * 1. Broadcasts instantly via BroadcastChannel (<1ms across local tabs)
 * 2. Persists locally via localRealtimeStore
 * 3. Sends lightweight keepalive POST to `/api/teachers/presence` for Node/Cloudflare SSE peers
 */
export async function publishTeacherPresence(
  input: PublishPresenceInput,
  options?: { skipServerHttp?: boolean; useBeaconOnly?: boolean }
): Promise<void> {
  if (!input.teacherId) return;

  const payload = buildCleanPresencePayload(input);

  // Manage tab leases for genuine sessions
  if (!input.manualOverride) {
    if (input.status === 'online') {
      touchTabLease(input.teacherId);
    } else {
      releaseTabLease(input.teacherId, true);
    }
  }

  // 1. Instant local BroadcastChannel
  try {
    getPresenceChannel()?.postMessage({
      type: 'PRESENCE_RECORD_UPDATED',
      record: payload,
    });
  } catch {}

  // 2. Local persistent store write
  try {
    upsertStoreRecord(COLLECTION_NAME, input.teacherId, payload, { merge: false }).catch(() => {});
  } catch {}

  // 3. Backend /api/teachers/presence (Node SSE + Cloudflare D1 fallback)
  if (!options?.skipServerHttp && typeof window !== 'undefined') {
    const bodyStr = JSON.stringify({
      teacherId: payload.teacherId,
      status: payload.status,
      activeModule: payload.activeModule,
      currentView: payload.currentView,
      currentActivity: payload.currentActivity,
      activeAssessmentId: payload.activeAssessmentId,
      activeAssessmentInfo: payload.activeAssessmentInfo,
      lastHeartbeatAt: payload.lastHeartbeatAt,
      lastActive: payload.lastActive,
      manualOverride: payload.manualOverride,
      sessionId: payload.sessionId,
      deviceLabel: payload.deviceLabel,
    });

    if (options?.useBeaconOnly && typeof navigator !== 'undefined' && navigator.sendBeacon) {
      try {
        const blob = new Blob([bodyStr], { type: 'application/json' });
        navigator.sendBeacon('/api/teachers/presence', blob);
      } catch {}
      return;
    }

    if (typeof navigator === 'undefined' || navigator.onLine) {
      try {
        fetch('/api/teachers/presence', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: bodyStr,
          keepalive: true,
        }).catch(() => {});
      } catch {}
    }
  }
}

/**
 * Subscribe to real-time updates for ALL teacher accounts across localRealtimeStore
 * and local `BroadcastChannel`. Returns an unsubscribe cleanup function.
 */
export function subscribeAllTeacherPresence(
  onPresenceUpdate: (records: Record<string, TeacherPresenceRecord>) => void
): () => void {
  const localMap: Record<string, TeacherPresenceRecord> = {};

  const emit = () => {
    onPresenceUpdate({ ...localMap });
  };

  // 1. BroadcastChannel instant local listener
  let channel: BroadcastChannel | null = null;
  const handleChannelMsg = (event: MessageEvent) => {
    if (event?.data?.type === 'PRESENCE_RECORD_UPDATED' && event.data.record?.teacherId) {
      const rec = event.data.record as TeacherPresenceRecord;
      const prev = localMap[rec.teacherId];
      if (!prev || (rec.updatedAt || 0) >= (prev.updatedAt || 0)) {
        localMap[rec.teacherId] = rec;
        emit();
      }
    }
  };
  try {
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(PRESENCE_CHANNEL_NAME);
      channel.onmessage = handleChannelMsg;
    }
  } catch {}

  // 2. Local realtime store collection subscription
  let unsubStore: (() => void) | null = null;
  try {
    unsubStore = subscribeStoreCollection<TeacherPresenceRecord>(COLLECTION_NAME, (records) => {
      let changed = false;
      records.forEach((rec) => {
        const data = rec.data;
        if (!data) return;
        const id = data.teacherId || rec.id;
        const prev = localMap[id];
        if (!prev || (data.updatedAt || 0) >= (prev.updatedAt || 0) || data.status !== prev.status) {
          localMap[id] = {
            ...data,
            teacherId: id,
          };
          changed = true;
        }
      });
      if (changed) {
        emit();
      }
    });
  } catch {}

  return () => {
    try {
      channel?.close();
    } catch {}
    try {
      unsubStore?.();
    } catch {}
  };
}
