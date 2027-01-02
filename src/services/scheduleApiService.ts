// Self-contained HTTP + SSE client for SiMantri Schedule Management.
// 100% independent — ZERO Google Sign-In, OAuth, Firestore, or FCM dependencies.

import {
  DAY_LABELS,
  DayOfWeek,
  PembudiPrograms,
  ScheduleAssignment,
  ScheduleConfig,
  ScheduleEntry,
  ScheduleNotification,
  ScheduleSupportDuty,
  ScheduleTeacherCode,
  ScheduleTimeSlot,
  SupportDutyMember,
  SupportDutyType,
  TeacherCompiledSchedule,
  TeacherNotificationPrefs,
  sanitizeId,
} from '../types/schedule';
import { HariMengajar, JadwalMengajarItem } from '../types';

export interface ScheduleSnapshot {
  config: ScheduleConfig | null;
  timeSlots: ScheduleTimeSlot[];
  teacherCodes: ScheduleTeacherCode[];
  entries: ScheduleEntry[];
  duties: ScheduleSupportDuty[];
  teachingBlocks: TeacherCompiledSchedule[];
  notifications: ScheduleNotification[];
  notificationPrefs: Record<string, TeacherNotificationPrefs>;
  updatedAt: string;
}

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(init?.headers || {}),
      },
    });
  } catch {
    throw new Error('Tidak dapat menjangkau server pusat SiMantri. Periksa koneksi internet Anda lalu coba lagi.');
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();
  let data: any = null;

  if (contentType.includes('application/json')) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }
  } else {
    try {
      data = JSON.parse(rawText);
    } catch {
      // Returned HTML (e.g., SPA fallback index.html or edge error page)
      if (/<!doctype html|<html/i.test(rawText)) {
        throw new Error(
          `Endpoint ${url.split('?')[0]} mengembalikan halaman HTML (${res.status}), bukan JSON API. Pastikan deployment Cloudflare Pages Functions terbaru sudah aktif.`
        );
      }
      data = null;
    }
  }

  if (!res.ok || data?.success === false) {
    if (data?.message) {
      throw new Error(data.message);
    }
    if (res.status === 404) {
      throw new Error(`Endpoint ${url.split('?')[0]} tidak ditemukan (HTTP 404).`);
    }
    if (res.status >= 500) {
      throw new Error(`Terjadi kesalahan server/database SiMantri (HTTP ${res.status}). Silakan coba beberapa saat lagi.`);
    }
    throw new Error(`Permintaan jadwal gagal (HTTP ${res.status}).`);
  }

  return data as T;
}

export async function fetchScheduleFull(params: {
  configId?: string;
  academicYear?: string;
  semester?: 'Ganjil' | 'Genap';
}): Promise<ScheduleSnapshot> {
  const qs = new URLSearchParams();
  if (params.configId) qs.set('configId', params.configId);
  if (params.academicYear) qs.set('academicYear', params.academicYear);
  if (params.semester) qs.set('semester', params.semester);
  return await apiRequest<ScheduleSnapshot>(`/api/schedule/full?${qs.toString()}`);
}

export async function fetchScheduleVersion(configId?: string): Promise<{
  configId: string | null;
  scheduleVersion: number;
  lastPublishedAt: string | null;
  updatedAt: string;
}> {
  const qs = configId ? `?configId=${encodeURIComponent(configId)}` : '';
  return await apiRequest(`/api/schedule/version${qs}`);
}

export async function fetchTeacherSchedule(
  teacherId: string,
  configId?: string
): Promise<{
  config: ScheduleConfig | null;
  scheduleVersion: number;
  teachingBlock: TeacherCompiledSchedule | null;
  notificationPrefs: TeacherNotificationPrefs;
  notifications: ScheduleNotification[];
  updatedAt: string;
}> {
  const qs = configId ? `?configId=${encodeURIComponent(configId)}` : '';
  return await apiRequest(`/api/schedule/teacher/${encodeURIComponent(teacherId)}${qs}`);
}

export async function saveScheduleConfigMeta(
  configId: string,
  meta: {
    academicYear: string;
    semester: 'Ganjil' | 'Genap';
    isActive: boolean;
    targetJpPerClass: number;
    effectiveDate: string;
    principalName: string;
    principalNip: string;
    schoolName: string;
    pembudiPrograms: PembudiPrograms;
    scheduleVersion?: number;
  }
): Promise<ScheduleConfig> {
  const res = await apiRequest<{ success: boolean; config: ScheduleConfig }>('/api/schedule/config', {
    method: 'POST',
    body: JSON.stringify({ configId, ...meta }),
  });
  return res.config;
}

export async function applyDefaultSman3Template(configId: string): Promise<ScheduleTimeSlot[]> {
  const res = await apiRequest<{ success: boolean; timeSlots: ScheduleTimeSlot[] }>(
    '/api/schedule/time-slots/apply-default',
    {
      method: 'POST',
      body: JSON.stringify({ configId }),
    }
  );
  return res.timeSlots;
}

export async function saveTimeSlot(
  slot: Partial<ScheduleTimeSlot> & {
    configId: string;
    dayOfWeek: DayOfWeek;
    periodNumber: number | null;
    sortOrder: number;
    startTime: string;
    endTime: string;
    slotType: ScheduleTimeSlot['slotType'];
    label: string;
  }
): Promise<ScheduleTimeSlot> {
  const res = await apiRequest<{ success: boolean; slot: ScheduleTimeSlot }>(
    '/api/schedule/time-slots/save',
    {
      method: 'POST',
      body: JSON.stringify(slot),
    }
  );
  return res.slot;
}

export async function deleteTimeSlot(slotId: string): Promise<void> {
  await apiRequest(`/api/schedule/time-slots/${encodeURIComponent(slotId)}`, {
    method: 'DELETE',
  });
}

export async function reorderTimeSlotsBatch(slots: ScheduleTimeSlot[]): Promise<void> {
  await apiRequest('/api/schedule/time-slots/reorder', {
    method: 'POST',
    body: JSON.stringify({ slots: slots.map((s) => ({ id: s.id })) }),
  });
}

export async function saveTeacherCode(
  item: Omit<ScheduleTeacherCode, 'id' | 'updatedAt'> & { id?: string }
): Promise<ScheduleTeacherCode> {
  const res = await apiRequest<{ success: boolean; item: ScheduleTeacherCode }>(
    '/api/schedule/teacher-codes/save',
    {
      method: 'POST',
      body: JSON.stringify(item),
    }
  );
  return res.item;
}

export async function deleteTeacherCode(codeId: string): Promise<void> {
  await apiRequest(`/api/schedule/teacher-codes/${encodeURIComponent(codeId)}`, {
    method: 'DELETE',
  });
}

export interface ScheduleEntryBatchItem {
  configId: string;
  dayOfWeek: DayOfWeek;
  timeSlotId: string;
  classId: string;
  className: string;
  assignments: ScheduleAssignment[];
  overrideConflict?: boolean;
}

export async function saveScheduleEntriesBatch(entries: ScheduleEntryBatchItem[]): Promise<void> {
  await apiRequest('/api/schedule/entries/batch', {
    method: 'POST',
    body: JSON.stringify({ entries }),
  });
}

export async function saveSupportDuty(
  configId: string,
  dayOfWeek: DayOfWeek,
  dutyType: SupportDutyType,
  members: SupportDutyMember[]
): Promise<ScheduleSupportDuty> {
  const res = await apiRequest<{ success: boolean; duty: ScheduleSupportDuty }>(
    '/api/schedule/duties/save',
    {
      method: 'POST',
      body: JSON.stringify({ configId, dayOfWeek, dutyType, members }),
    }
  );
  return res.duty;
}

export async function publishScheduleAndNotify(params: {
  configId: string;
  title: string;
  message: string;
  targetTeacherIds?: string[];
  publishedById?: string;
  publishedByName: string;
}): Promise<{
  scheduleVersion: number;
  compiledTeachers: number;
  notification: ScheduleNotification;
  teachingBlocks: TeacherCompiledSchedule[];
}> {
  return await apiRequest('/api/schedule/publish', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function markNotificationRead(notifId: string, userId: string): Promise<void> {
  await apiRequest(`/api/schedule/notifications/${encodeURIComponent(notifId)}/read`, {
    method: 'POST',
    body: JSON.stringify({ userId }),
  });
}

export async function markAllNotificationsRead(userId: string): Promise<number> {
  const res = await apiRequest<{ success: boolean; markedCount: number }>(
    '/api/schedule/notifications/read-all',
    {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }
  );
  return res.markedCount;
}

export async function saveTeacherNotificationPrefs(
  teacherId: string,
  prefs: Pick<
    TeacherNotificationPrefs,
    'morningRecapEnabled' | 'morningRecapTime' | 'leadMinutes' | 'piketReminderEnabled' | 'sapaReminderEnabled'
  >
): Promise<TeacherNotificationPrefs> {
  const res = await apiRequest<{ success: boolean; prefs: TeacherNotificationPrefs }>(
    `/api/schedule/notification-prefs/${encodeURIComponent(teacherId)}`,
    {
      method: 'POST',
      body: JSON.stringify(prefs),
    }
  );
  return res.prefs;
}

/**
 * Subscribe to real-time schedule updates via native SSE (/api/schedule/stream)
 * with resilient lightweight polling fallback. Zero Google/FCM dependencies.
 */
export function subscribeScheduleEvents(callbacks: {
  onUpdated: (payload: { configId?: string; reason?: string; version?: number }) => void;
  onPublished: (payload: {
    configId?: string;
    scheduleVersion?: number;
    notification?: ScheduleNotification;
    totalCompiledTeachers?: number;
  }) => void;
  onPrefsUpdated?: (payload: { teacherId: string; prefs: TeacherNotificationPrefs }) => void;
  onConnectionChange?: (connected: boolean) => void;
}): () => void {
  let closed = false;
  let es: EventSource | null = null;
  let pollTimer: number | null = null;
  let lastUpdatedAt = '';

  const startPollingFallback = () => {
    if (pollTimer !== null || closed) return;
    pollTimer = window.setInterval(async () => {
      try {
        const ver = await fetchScheduleVersion();
        if (ver.updatedAt && lastUpdatedAt && ver.updatedAt !== lastUpdatedAt) {
          callbacks.onUpdated({ configId: ver.configId || undefined, version: ver.scheduleVersion });
        }
        lastUpdatedAt = ver.updatedAt || lastUpdatedAt;
      } catch {
        // silent retry
      }
    }, 15_000);
  };

  if (typeof EventSource !== 'undefined') {
    try {
      es = new EventSource('/api/schedule/stream');
      es.addEventListener('connected', () => {
        callbacks.onConnectionChange?.(true);
      });
      es.addEventListener('schedule_updated', (ev) => {
        try {
          callbacks.onUpdated(JSON.parse((ev as MessageEvent).data));
        } catch {
          callbacks.onUpdated({});
        }
      });
      es.addEventListener('schedule_published', (ev) => {
        try {
          callbacks.onPublished(JSON.parse((ev as MessageEvent).data));
        } catch {
          callbacks.onPublished({});
        }
      });
      es.addEventListener('notification_prefs_updated', (ev) => {
        try {
          callbacks.onPrefsUpdated?.(JSON.parse((ev as MessageEvent).data));
        } catch {}
      });
      es.onerror = () => {
        callbacks.onConnectionChange?.(false);
        startPollingFallback();
      };
    } catch {
      callbacks.onConnectionChange?.(false);
      startPollingFallback();
    }
  } else {
    startPollingFallback();
  }

  return () => {
    closed = true;
    if (es) {
      try {
        es.close();
      } catch {}
    }
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
    }
  };
}

/**
 * Converts central schedule entries into simplified JadwalMengajarItem[]
 * so SiMantri's Absensi Mata Pelajaran module stays synced effortlessly.
 */
export function mapEntriesToJadwalMengajar(
  config: ScheduleConfig,
  timeSlots: ScheduleTimeSlot[],
  entries: ScheduleEntry[]
): JadwalMengajarItem[] {
  const slotMap = new Map<string, ScheduleTimeSlot>();
  timeSlots.forEach((s) => slotMap.set(s.id, s));

  const out: JadwalMengajarItem[] = [];
  for (const e of entries) {
    const slot = slotMap.get(e.timeSlotId);
    if (!slot || (slot.slotType !== 'KBM' && slot.slotType !== 'PENDALAMAN')) continue;
    const hari = (DAY_LABELS[e.dayOfWeek] || 'Senin') as HariMengajar;
    const jamKe = slot.periodNumber !== null ? String(slot.periodNumber) : slot.label;
    for (const a of e.assignments) {
      out.push({
        id: sanitizeId(`jwl_${e.id}_${a.teacherId}`).slice(0, 120),
        tahunAjaran: config.academicYear,
        semester: config.semester,
        guruId: a.teacherId,
        guruName: a.teacherName,
        mapelId: a.subjectId || a.subjectName,
        mapelName: a.subjectName,
        kelasId: e.classId,
        kelasName: e.className,
        hari,
        jamKe,
        jamMulai: slot.startTime,
        jamSelesai: slot.endTime,
        updatedAt: new Date().toISOString(),
      });
    }
  }
  return out;
}

/**
 * Native Browser Notification API helper (zero FCM / zero Google).
 */
export async function requestBrowserNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  return await Notification.requestPermission();
}

export function showBrowserTeachingNotification(title: string, body: string) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    new Notification(title, {
      body,
      icon: 'https://iili.io/onSzezG.png',
    });
  } catch {}
}
