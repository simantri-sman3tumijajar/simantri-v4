// Domain types, WIB clock helpers, SMAN 3 Tumijajar default schedule template,
// live workload calculator (JM/TM/TB/JK), and real-time conflict detector.

export type DayOfWeek = 1 | 2 | 3 | 4 | 5;

export const DAY_LABELS: Record<DayOfWeek, string> = {
  1: 'Senin',
  2: 'Selasa',
  3: 'Rabu',
  4: 'Kamis',
  5: 'Jumat',
};

export const DAY_LIST: DayOfWeek[] = [1, 2, 3, 4, 5];

export type ScheduleSlotType =
  | 'PEMBIASAAN'
  | 'KBM'
  | 'ISTIRAHAT'
  | 'IBADAH'
  | 'EKSTRAKURIKULER'
  | 'PENDALAMAN';

export const SLOT_TYPE_LABELS: Record<ScheduleSlotType, string> = {
  PEMBIASAAN: 'Pembiasaan',
  KBM: 'KBM',
  ISTIRAHAT: 'Istirahat',
  IBADAH: 'Ibadah',
  EKSTRAKURIKULER: 'Ekstrakurikuler',
  PENDALAMAN: 'Pendalaman / TKA',
};

export interface PembudiPrograms {
  '1': string;
  '2': string;
  '3': string;
  '4': string;
  '5': string;
  daily: string;
}

export interface ScheduleConfig {
  id: string; // e.g. 2026_2027_Ganjil
  academicYear: string;
  semester: 'Ganjil' | 'Genap';
  isActive: boolean;
  timezone: 'Asia/Jakarta';
  scheduleVersion: number;
  targetJpPerClass: number;
  effectiveDate?: string;
  principalName?: string;
  principalNip?: string;
  schoolName?: string;
  pembudiPrograms: PembudiPrograms;
  lastPublishedAt?: any;
  lastPublishedBy?: string;
  updatedAt?: any;
  ownerId: string;
}

export interface ScheduleTimeSlot {
  id: string;
  configId: string;
  dayOfWeek: DayOfWeek;
  periodNumber: number | null;
  hasPeriodNumber?: boolean;
  sortOrder: number;
  startTime: string; // "HH:mm"
  endTime: string; // "HH:mm"
  slotType: ScheduleSlotType;
  label: string;
  ownerId: string;
  updatedAt?: any;
}

export interface ScheduleTeacherCode {
  id: string;
  configId: string;
  baseNumber: number;
  subCode: string; // "", "a", "b", "c"
  code: string; // e.g. "4a", "17c", "23"
  teacherId: string;
  teacherName: string;
  subjectId: string;
  subjectName: string;
  tmHours: number;
  tbHours: number;
  tmNote?: string;
  ownerId: string;
  updatedAt?: any;
}

export interface ScheduleAssignment {
  teacherCodeId: string;
  code: string;
  teacherId: string;
  teacherName: string;
  subjectId: string;
  subjectName: string;
}

export interface ScheduleEntry {
  id: string; // deterministic: `${configId}__d${day}__${slotId}__${sanitizeId(classId)}`
  configId: string;
  dayOfWeek: DayOfWeek;
  timeSlotId: string;
  classId: string;
  className: string;
  assignments: ScheduleAssignment[];
  teacherIds: string[];
  displayCode: string; // e.g. "23/17a"
  overrideConflict?: boolean;
  ownerId: string;
  updatedAt?: any;
}

export type SupportDutyType = 'GURU_PIKET' | 'PIKET_SAPA';

export interface SupportDutyMember {
  teacherId: string;
  teacherName: string;
}

export interface ScheduleSupportDuty {
  id: string; // `${configId}__${dutyType}__d${dayOfWeek}`
  configId: string;
  dayOfWeek: DayOfWeek;
  dutyType: SupportDutyType;
  members: SupportDutyMember[];
  memberIds: string[];
  ownerId: string;
  updatedAt?: any;
}

export interface ScheduleNotification {
  id: string;
  configId: string;
  scheduleVersion: number;
  title: string;
  message: string;
  targetTeacherIds: string[];
  createdBy: string;
  createdByName?: string;
  createdAt?: any;
}

export interface ScheduleConflict {
  key: string; // `${dayOfWeek}__${timeSlotId}__${teacherId}`
  dayOfWeek: DayOfWeek;
  timeSlotId: string;
  teacherId: string;
  teacherName: string;
  entries: ScheduleEntry[];
  classNames: string[];
  isOverridden: boolean;
}

export interface CodeWorkloadRow {
  codeItem: ScheduleTeacherCode;
  perClass: Record<string, number>;
  jm: number;
}

export interface TeacherWorkloadSummary {
  teacherId: string;
  teacherName: string;
  baseNumber: number;
  rows: CodeWorkloadRow[];
  totalJm: number;
  totalTm: number;
  totalTb: number;
  totalJk: number;
}

export const DEFAULT_PEMBUDI_PROGRAMS: PembudiPrograms = {
  '1': 'Upacara Bendera',
  '2': 'Literasi Membaca (SERASI)',
  '3': 'Numerasi',
  '4': 'Mengaji Pagi (SAJI) & Berbahasa Lampung',
  '5': "Jum'at Berbahasa Inggris & Jumat Sehat Ceria",
  daily: 'SAPA, Sholat Dzuhur Bersama, Korve/Asri, Makan Bekal Bersama',
};

export function sanitizeFirestoreId(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (cleaned || 'item').slice(0, 100);
}

export function buildConfigId(academicYear: string, semester: 'Ganjil' | 'Genap'): string {
  return sanitizeFirestoreId(`${academicYear}_${semester}`);
}

export function buildEntryId(
  configId: string,
  dayOfWeek: DayOfWeek,
  timeSlotId: string,
  classId: string
): string {
  return sanitizeFirestoreId(`${configId}_d${dayOfWeek}_${timeSlotId}_${classId}`).slice(0, 124);
}

export function buildDutyId(
  configId: string,
  dutyType: SupportDutyType,
  dayOfWeek: DayOfWeek
): string {
  return sanitizeFirestoreId(`${configId}_${dutyType}_d${dayOfWeek}`);
}

export function buildDisplayCode(assignments: ScheduleAssignment[]): string {
  return assignments
    .map((a) => a.code.trim())
    .filter(Boolean)
    .join('/');
}

/**
 * Generates the official default time slot template for SMA Negeri 3 Tumijajar (WIB).
 */
export function buildDefaultSman3TimeSlots(
  configId: string,
  ownerId: string
): ScheduleTimeSlot[] {
  const slots: Array<{
    dayOfWeek: DayOfWeek;
    periodNumber: number | null;
    startTime: string;
    endTime: string;
    slotType: ScheduleSlotType;
    label: string;
  }> = [
    // SENIN (1)
    { dayOfWeek: 1, periodNumber: 0, startTime: '07:00', endTime: '07:15', slotType: 'PEMBIASAAN', label: 'SAPA (Salam Pagi)' },
    { dayOfWeek: 1, periodNumber: 0, startTime: '07:15', endTime: '07:45', slotType: 'PEMBIASAAN', label: 'UPACARA' },
    { dayOfWeek: 1, periodNumber: 1, startTime: '07:45', endTime: '08:20', slotType: 'KBM', label: 'KBM Jam ke-1' },
    { dayOfWeek: 1, periodNumber: 2, startTime: '08:20', endTime: '08:55', slotType: 'KBM', label: 'KBM Jam ke-2' },
    { dayOfWeek: 1, periodNumber: 3, startTime: '08:55', endTime: '09:30', slotType: 'KBM', label: 'KBM Jam ke-3' },
    { dayOfWeek: 1, periodNumber: null, startTime: '09:30', endTime: '09:45', slotType: 'ISTIRAHAT', label: 'ISTIRAHAT' },
    { dayOfWeek: 1, periodNumber: 4, startTime: '09:45', endTime: '10:20', slotType: 'KBM', label: 'KBM Jam ke-4' },
    { dayOfWeek: 1, periodNumber: 5, startTime: '10:20', endTime: '10:55', slotType: 'KBM', label: 'KBM Jam ke-5' },
    { dayOfWeek: 1, periodNumber: 6, startTime: '10:55', endTime: '11:30', slotType: 'KBM', label: 'KBM Jam ke-6' },
    { dayOfWeek: 1, periodNumber: 7, startTime: '11:30', endTime: '12:05', slotType: 'KBM', label: 'KBM Jam ke-7' },
    { dayOfWeek: 1, periodNumber: null, startTime: '12:05', endTime: '12:30', slotType: 'ISTIRAHAT', label: 'ISTIRAHAT & SHOLAT' },
    { dayOfWeek: 1, periodNumber: 8, startTime: '12:30', endTime: '13:05', slotType: 'KBM', label: 'KBM Jam ke-8' },
    { dayOfWeek: 1, periodNumber: 9, startTime: '13:05', endTime: '13:40', slotType: 'KBM', label: 'KBM Jam ke-9' },
    { dayOfWeek: 1, periodNumber: 10, startTime: '13:40', endTime: '14:15', slotType: 'KBM', label: 'KBM Jam ke-10' },
    { dayOfWeek: 1, periodNumber: 11, startTime: '14:15', endTime: '16:00', slotType: 'EKSTRAKURIKULER', label: 'EKSTRAKURIKULER' },

    // SELASA (2)
    { dayOfWeek: 2, periodNumber: 0, startTime: '07:00', endTime: '07:25', slotType: 'PEMBIASAAN', label: 'SAPA (Salam Pagi)' },
    { dayOfWeek: 2, periodNumber: 0, startTime: '07:25', endTime: '07:45', slotType: 'PEMBIASAAN', label: 'SERASI (Selasa Literasi)' },
    { dayOfWeek: 2, periodNumber: 1, startTime: '07:45', endTime: '08:20', slotType: 'KBM', label: 'KBM Jam ke-1' },
    { dayOfWeek: 2, periodNumber: 2, startTime: '08:20', endTime: '08:55', slotType: 'KBM', label: 'KBM Jam ke-2' },
    { dayOfWeek: 2, periodNumber: 3, startTime: '08:55', endTime: '09:30', slotType: 'KBM', label: 'KBM Jam ke-3' },
    { dayOfWeek: 2, periodNumber: null, startTime: '09:30', endTime: '09:45', slotType: 'ISTIRAHAT', label: 'ISTIRAHAT' },
    { dayOfWeek: 2, periodNumber: 4, startTime: '09:45', endTime: '10:20', slotType: 'KBM', label: 'KBM Jam ke-4' },
    { dayOfWeek: 2, periodNumber: 5, startTime: '10:20', endTime: '10:55', slotType: 'KBM', label: 'KBM Jam ke-5' },
    { dayOfWeek: 2, periodNumber: 6, startTime: '10:55', endTime: '11:30', slotType: 'KBM', label: 'KBM Jam ke-6' },
    { dayOfWeek: 2, periodNumber: 7, startTime: '11:30', endTime: '12:05', slotType: 'KBM', label: 'KBM Jam ke-7' },
    { dayOfWeek: 2, periodNumber: null, startTime: '12:05', endTime: '12:30', slotType: 'ISTIRAHAT', label: 'ISTIRAHAT & SHOLAT' },
    { dayOfWeek: 2, periodNumber: 8, startTime: '12:30', endTime: '13:05', slotType: 'KBM', label: 'KBM Jam ke-8' },
    { dayOfWeek: 2, periodNumber: 9, startTime: '13:05', endTime: '13:40', slotType: 'KBM', label: 'KBM Jam ke-9' },
    { dayOfWeek: 2, periodNumber: 10, startTime: '13:40', endTime: '14:15', slotType: 'KBM', label: 'KBM Jam ke-10' },
    { dayOfWeek: 2, periodNumber: 11, startTime: '14:15', endTime: '16:00', slotType: 'EKSTRAKURIKULER', label: 'EKSTRAKURIKULER' },

    // RABU (3) — includes Jam 11 KBM (14.15–14.50) & Jam 12 Ekskul (14.50–16.00)
    { dayOfWeek: 3, periodNumber: 0, startTime: '07:00', endTime: '07:25', slotType: 'PEMBIASAAN', label: 'SAPA (Salam Pagi)' },
    { dayOfWeek: 3, periodNumber: 0, startTime: '07:25', endTime: '07:45', slotType: 'PEMBIASAAN', label: 'Numerasi' },
    { dayOfWeek: 3, periodNumber: 1, startTime: '07:45', endTime: '08:20', slotType: 'KBM', label: 'KBM Jam ke-1' },
    { dayOfWeek: 3, periodNumber: 2, startTime: '08:20', endTime: '08:55', slotType: 'KBM', label: 'KBM Jam ke-2' },
    { dayOfWeek: 3, periodNumber: 3, startTime: '08:55', endTime: '09:30', slotType: 'KBM', label: 'KBM Jam ke-3' },
    { dayOfWeek: 3, periodNumber: null, startTime: '09:30', endTime: '09:45', slotType: 'ISTIRAHAT', label: 'ISTIRAHAT' },
    { dayOfWeek: 3, periodNumber: 4, startTime: '09:45', endTime: '10:20', slotType: 'KBM', label: 'KBM Jam ke-4' },
    { dayOfWeek: 3, periodNumber: 5, startTime: '10:20', endTime: '10:55', slotType: 'KBM', label: 'KBM Jam ke-5' },
    { dayOfWeek: 3, periodNumber: 6, startTime: '10:55', endTime: '11:30', slotType: 'KBM', label: 'KBM Jam ke-6' },
    { dayOfWeek: 3, periodNumber: 7, startTime: '11:30', endTime: '12:05', slotType: 'KBM', label: 'KBM Jam ke-7' },
    { dayOfWeek: 3, periodNumber: null, startTime: '12:05', endTime: '12:30', slotType: 'ISTIRAHAT', label: 'ISTIRAHAT & SHOLAT' },
    { dayOfWeek: 3, periodNumber: 8, startTime: '12:30', endTime: '13:05', slotType: 'KBM', label: 'KBM Jam ke-8' },
    { dayOfWeek: 3, periodNumber: 9, startTime: '13:05', endTime: '13:40', slotType: 'KBM', label: 'KBM Jam ke-9' },
    { dayOfWeek: 3, periodNumber: 10, startTime: '13:40', endTime: '14:15', slotType: 'KBM', label: 'KBM Jam ke-10' },
    { dayOfWeek: 3, periodNumber: 11, startTime: '14:15', endTime: '14:50', slotType: 'KBM', label: 'KBM Jam ke-11' },
    { dayOfWeek: 3, periodNumber: 12, startTime: '14:50', endTime: '16:00', slotType: 'EKSTRAKURIKULER', label: 'EKSTRAKURIKULER' },

    // KAMIS (4)
    { dayOfWeek: 4, periodNumber: 0, startTime: '07:00', endTime: '07:25', slotType: 'PEMBIASAAN', label: 'SAPA (Salam Pagi)' },
    { dayOfWeek: 4, periodNumber: 0, startTime: '07:25', endTime: '07:45', slotType: 'PEMBIASAAN', label: 'SAJI (SMANTRI Ngaji Pagi)' },
    { dayOfWeek: 4, periodNumber: 1, startTime: '07:45', endTime: '08:20', slotType: 'KBM', label: 'KBM Jam ke-1' },
    { dayOfWeek: 4, periodNumber: 2, startTime: '08:20', endTime: '08:55', slotType: 'KBM', label: 'KBM Jam ke-2' },
    { dayOfWeek: 4, periodNumber: 3, startTime: '08:55', endTime: '09:30', slotType: 'KBM', label: 'KBM Jam ke-3' },
    { dayOfWeek: 4, periodNumber: null, startTime: '09:30', endTime: '09:45', slotType: 'ISTIRAHAT', label: 'ISTIRAHAT' },
    { dayOfWeek: 4, periodNumber: 4, startTime: '09:45', endTime: '10:20', slotType: 'KBM', label: 'KBM Jam ke-4' },
    { dayOfWeek: 4, periodNumber: 5, startTime: '10:20', endTime: '10:55', slotType: 'KBM', label: 'KBM Jam ke-5' },
    { dayOfWeek: 4, periodNumber: 6, startTime: '10:55', endTime: '11:30', slotType: 'KBM', label: 'KBM Jam ke-6' },
    { dayOfWeek: 4, periodNumber: 7, startTime: '11:30', endTime: '12:05', slotType: 'KBM', label: 'KBM Jam ke-7' },
    { dayOfWeek: 4, periodNumber: null, startTime: '12:05', endTime: '12:30', slotType: 'ISTIRAHAT', label: 'ISTIRAHAT & SHOLAT' },
    { dayOfWeek: 4, periodNumber: 8, startTime: '12:30', endTime: '13:05', slotType: 'KBM', label: 'KBM Jam ke-8' },
    { dayOfWeek: 4, periodNumber: 9, startTime: '13:05', endTime: '13:40', slotType: 'KBM', label: 'KBM Jam ke-9' },
    { dayOfWeek: 4, periodNumber: 10, startTime: '13:40', endTime: '14:15', slotType: 'KBM', label: 'KBM Jam ke-10' },
    { dayOfWeek: 4, periodNumber: 11, startTime: '14:15', endTime: '16:00', slotType: 'EKSTRAKURIKULER', label: 'EKSTRAKURIKULER' },

    // JUMAT (5)
    { dayOfWeek: 5, periodNumber: 0, startTime: '07:00', endTime: '07:15', slotType: 'PEMBIASAAN', label: 'SAPA Pagi' },
    { dayOfWeek: 5, periodNumber: 0, startTime: '07:15', endTime: '07:45', slotType: 'PEMBIASAAN', label: 'JUMAT SEHAT & CERIA' },
    { dayOfWeek: 5, periodNumber: 1, startTime: '07:45', endTime: '08:20', slotType: 'KBM', label: 'KBM Jam ke-1' },
    { dayOfWeek: 5, periodNumber: 2, startTime: '08:20', endTime: '08:55', slotType: 'KBM', label: 'KBM Jam ke-2' },
    { dayOfWeek: 5, periodNumber: 3, startTime: '08:55', endTime: '09:30', slotType: 'KBM', label: 'KBM Jam ke-3' },
    { dayOfWeek: 5, periodNumber: null, startTime: '09:30', endTime: '09:45', slotType: 'ISTIRAHAT', label: 'ISTIRAHAT' },
    { dayOfWeek: 5, periodNumber: 4, startTime: '09:45', endTime: '10:20', slotType: 'KBM', label: 'KBM Jam ke-4' },
    { dayOfWeek: 5, periodNumber: 5, startTime: '10:20', endTime: '10:55', slotType: 'KBM', label: 'KBM Jam ke-5' },
    { dayOfWeek: 5, periodNumber: 6, startTime: '10:55', endTime: '11:30', slotType: 'KBM', label: 'KBM Jam ke-6' },
    { dayOfWeek: 5, periodNumber: 7, startTime: '11:30', endTime: '13:00', slotType: 'IBADAH', label: "SHOLAT JUM'AT" },
    { dayOfWeek: 5, periodNumber: 8, startTime: '13:00', endTime: '13:45', slotType: 'PENDALAMAN', label: 'Pendalaman / TKA Jam ke-8' },
    { dayOfWeek: 5, periodNumber: 9, startTime: '13:45', endTime: '14:30', slotType: 'PENDALAMAN', label: 'Pendalaman / TKA Jam ke-9' },
    { dayOfWeek: 5, periodNumber: null, startTime: '14:30', endTime: '16:30', slotType: 'EKSTRAKURIKULER', label: 'EKSTRAKURIKULER' },
  ];

  const counters = new Map<number, number>();
  return slots.map((s) => {
    const order = (counters.get(s.dayOfWeek) || 0) + 1;
    counters.set(s.dayOfWeek, order);
    return {
      id: sanitizeFirestoreId(`${configId}_d${s.dayOfWeek}_s${order}`),
      configId,
      dayOfWeek: s.dayOfWeek,
      periodNumber: s.periodNumber,
      hasPeriodNumber: s.periodNumber !== null,
      sortOrder: order,
      startTime: s.startTime,
      endTime: s.endTime,
      slotType: s.slotType,
      label: s.label,
      ownerId,
    };
  });
}

// ============================================================================
// WIB (Asia/Jakarta, UTC+7) REAL-TIME CLOCK & LIVE SLOT STATUS
// ============================================================================

export function parseTimeToMinutes(hhmm: string): number {
  const [h, m] = String(hhmm || '00:00').split(':').map((x) => Number(x) || 0);
  return h * 60 + m;
}

export function getCurrentWibParts(now: Date = new Date()): {
  dayOfWeek: number; // 1=Senin..5=Jumat, 6=Sabtu, 7=Minggu
  minutesNow: number;
  timeStr: string;
  dateLabel: string;
} {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const pick = (t: string) => parts.find((p) => p.type === t)?.value || '';
  const wk = pick('weekday');
  const dayMap: Record<string, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };
  const h = Number(pick('hour')) || 0;
  const m = Number(pick('minute')) || 0;
  const s = Number(pick('second')) || 0;
  const timeStr = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  const dateLabel = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);
  return {
    dayOfWeek: dayMap[wk] || 1,
    minutesNow: h * 60 + m,
    timeStr,
    dateLabel,
  };
}

export type LiveSlotStatus = 'UPCOMING' | 'ONGOING' | 'DONE';

export function getSlotLiveStatus(
  slot: Pick<ScheduleTimeSlot, 'dayOfWeek' | 'startTime' | 'endTime'>,
  wib: { dayOfWeek: number; minutesNow: number }
): LiveSlotStatus {
  if (slot.dayOfWeek < wib.dayOfWeek) return 'DONE';
  if (slot.dayOfWeek > wib.dayOfWeek) return 'UPCOMING';
  const start = parseTimeToMinutes(slot.startTime);
  const end = parseTimeToMinutes(slot.endTime);
  if (wib.minutesNow < start) return 'UPCOMING';
  if (wib.minutesNow >= end) return 'DONE';
  return 'ONGOING';
}

// ============================================================================
// REAL-TIME CONFLICT DETECTION
// ============================================================================

export function detectScheduleConflicts(entries: ScheduleEntry[]): ScheduleConflict[] {
  const bucket = new Map<string, { dayOfWeek: DayOfWeek; timeSlotId: string; teacherId: string; teacherName: string; entries: ScheduleEntry[] }>();

  for (const entry of entries) {
    if (!entry.assignments || entry.assignments.length === 0) continue;
    for (const a of entry.assignments) {
      if (!a.teacherId) continue;
      const key = `${entry.dayOfWeek}__${entry.timeSlotId}__${a.teacherId}`;
      const existing = bucket.get(key);
      if (existing) {
        if (!existing.entries.some((e) => e.id === entry.id)) {
          existing.entries.push(entry);
        }
      } else {
        bucket.set(key, {
          key,
          dayOfWeek: entry.dayOfWeek,
          timeSlotId: entry.timeSlotId,
          teacherId: a.teacherId,
          teacherName: a.teacherName,
          entries: [entry],
        });
      }
    }
  }

  const conflicts: ScheduleConflict[] = [];
  bucket.forEach((group) => {
    const distinctClasses = Array.from(new Set(group.entries.map((e) => e.className)));
    if (distinctClasses.length > 1) {
      conflicts.push({
        key: group.key,
        dayOfWeek: group.dayOfWeek,
        timeSlotId: group.timeSlotId,
        teacherId: group.teacherId,
        teacherName: group.teacherName,
        entries: group.entries,
        classNames: distinctClasses,
        isOverridden: group.entries.every((e) => Boolean(e.overrideConflict)),
      });
    }
  });
  return conflicts;
}

// ============================================================================
// LIVE WORKLOAD CALCULATION (JM / TM / TB / JK & JP PER CLASS)
// ============================================================================

export function computeWorkloadSummary(
  teacherCodes: ScheduleTeacherCode[],
  entries: ScheduleEntry[],
  timeSlots: ScheduleTimeSlot[],
  classNames: string[]
): {
  teacherSummaries: TeacherWorkloadSummary[];
  classTotals: Record<string, number>;
  grandTotalJm: number;
} {
  const slotMap = new Map<string, ScheduleTimeSlot>();
  timeSlots.forEach((s) => slotMap.set(s.id, s));

  const countsByCode = new Map<string, Record<string, number>>();
  const classTotals: Record<string, number> = {};
  classNames.forEach((cn) => {
    classTotals[cn] = 0;
  });

  // Count KBM / PENDALAMAN teaching slots
  for (const entry of entries) {
    const slot = slotMap.get(entry.timeSlotId);
    if (!slot || (slot.slotType !== 'KBM' && slot.slotType !== 'PENDALAMAN')) continue;
    if (entry.assignments.length > 0) {
      classTotals[entry.className] = (classTotals[entry.className] || 0) + 1;
    }
    for (const a of entry.assignments) {
      const codeKey = a.teacherCodeId;
      let perCls = countsByCode.get(codeKey);
      if (!perCls) {
        perCls = {};
        countsByCode.set(codeKey, perCls);
      }
      perCls[entry.className] = (perCls[entry.className] || 0) + 1;
    }
  }

  const byTeacher = new Map<string, ScheduleTeacherCode[]>();
  const sortedCodes = [...teacherCodes].sort((a, b) => {
    if (a.baseNumber !== b.baseNumber) return a.baseNumber - b.baseNumber;
    return (a.subCode || '').localeCompare(b.subCode || '');
  });

  for (const tc of sortedCodes) {
    const list = byTeacher.get(tc.teacherId) || [];
    list.push(tc);
    byTeacher.set(tc.teacherId, list);
  }

  let grandTotalJm = 0;
  const teacherSummaries: TeacherWorkloadSummary[] = [];

  byTeacher.forEach((codes, teacherId) => {
    const rows: CodeWorkloadRow[] = codes.map((c) => {
      const perClass = countsByCode.get(c.id) || {};
      const jm = Object.values(perClass).reduce((sum, n) => sum + n, 0);
      grandTotalJm += jm;
      return { codeItem: c, perClass, jm };
    });
    const totalJm = rows.reduce((sum, r) => sum + r.jm, 0);
    // TM/TB stored per code entry; sum cleanly across teacher's codes
    const totalTm = codes.reduce((sum, c) => sum + (Number(c.tmHours) || 0), 0);
    const totalTb = codes.reduce((sum, c) => sum + (Number(c.tbHours) || 0), 0);
    teacherSummaries.push({
      teacherId,
      teacherName: codes[0].teacherName,
      baseNumber: codes[0].baseNumber,
      rows,
      totalJm,
      totalTm,
      totalTb,
      totalJk: totalJm + totalTm + totalTb,
    });
  });

  teacherSummaries.sort((a, b) => a.baseNumber - b.baseNumber);

  return { teacherSummaries, classTotals, grandTotalJm };
}
