// Cloudflare Pages Functions: /api/schedule/*
// 100% self-contained central Schedule Management & Live SSE API backed by Cloudflare D1 (env.DB).
// ZERO Google Sign-In, OAuth, Firestore, or FCM dependencies.

interface ScheduleEnv {
  DB?: any;
}

type DayOfWeek = 1 | 2 | 3 | 4 | 5;
type ScheduleSlotType =
  | 'PEMBIASAAN'
  | 'KBM'
  | 'ISTIRAHAT'
  | 'IBADAH'
  | 'EKSTRAKURIKULER'
  | 'PENDALAMAN';

const DAY_LABELS: Record<DayOfWeek, string> = {
  1: 'Senin',
  2: 'Selasa',
  3: 'Rabu',
  4: 'Kamis',
  5: 'Jumat',
};

const DAY_LIST: DayOfWeek[] = [1, 2, 3, 4, 5];

const DEFAULT_PEMBUDI_PROGRAMS = {
  '1': 'Upacara Bendera',
  '2': 'Literasi Membaca (SERASI)',
  '3': 'Numerasi',
  '4': 'Mengaji Pagi (SAJI) & Berbahasa Lampung',
  '5': "Jum'at Berbahasa Inggris & Jumat Sehat Ceria",
  daily: 'SAPA, Sholat Dzuhur Bersama, Korve/Asri, Makan Bekal Bersama',
};

const API_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, Accept, Cache-Control, Pragma, X-Requested-With, Last-Event-ID',
};

function jsonResponse(payload: Record<string, any>, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: API_HEADERS,
  });
}

function sanitizeId(raw: unknown): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (cleaned || 'item').slice(0, 100);
}

function buildConfigId(academicYear: string, semester: 'Ganjil' | 'Genap'): string {
  return sanitizeId(`${academicYear.replace(/\//g, '-')}_${semester}`);
}

function buildEntryId(configId: string, dayOfWeek: DayOfWeek, timeSlotId: string, classId: string): string {
  return sanitizeId(`${configId}_d${dayOfWeek}_${timeSlotId}_${classId}`).slice(0, 124);
}

function buildDutyId(configId: string, dutyType: 'GURU_PIKET' | 'PIKET_SAPA', dayOfWeek: DayOfWeek): string {
  return sanitizeId(`${configId}_${dutyType}_d${dayOfWeek}`);
}

function parseTimeToMinutes(hhmm: string): number {
  const [h, m] = String(hhmm || '00:00')
    .split(':')
    .map((x) => Number(x) || 0);
  return h * 60 + m;
}

function isValidTimeHHMM(val: unknown): val is string {
  return typeof val === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(val);
}

function defaultNotificationPrefs(teacherId: string) {
  return {
    teacherId,
    morningRecapEnabled: true,
    morningRecapTime: '06:30',
    leadMinutes: 10 as 5 | 10 | 15,
    piketReminderEnabled: true,
    sapaReminderEnabled: true,
    updatedAt: new Date().toISOString(),
  };
}

function buildDefaultConfig(
  configId: string,
  defaults?: {
    academicYear?: string;
    semester?: 'Ganjil' | 'Genap';
    schoolName?: string;
    principalName?: string;
    principalNip?: string;
  }
) {
  const safeId = sanitizeId(configId);
  const academicYear = defaults?.academicYear || '2026/2027';
  const semester: 'Ganjil' | 'Genap' = defaults?.semester === 'Genap' ? 'Genap' : 'Ganjil';
  return {
    id: safeId,
    configId: safeId,
    academicYear,
    semester,
    isActive: true,
    timezone: 'Asia/Jakarta' as const,
    scheduleVersion: 1,
    targetJpPerClass: 47,
    effectiveDate: new Date().toISOString().slice(0, 10),
    schoolName: defaults?.schoolName || 'SMA Negeri 3 Tumijajar',
    principalName: defaults?.principalName || '',
    principalNip: defaults?.principalNip || '',
    pembudiPrograms: { ...DEFAULT_PEMBUDI_PROGRAMS },
    updatedAt: new Date().toISOString(),
  };
}

function buildDefaultSman3TimeSlots(configId: string) {
  const rawSlots: Array<{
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

    // RABU (3) — Jam 11 KBM (14:15–14:50) & Jam 12 Ekskul (14:50–16:00)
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
  const nowIso = new Date().toISOString();
  return rawSlots.map((s) => {
    const order = (counters.get(s.dayOfWeek) || 0) + 1;
    counters.set(s.dayOfWeek, order);
    const id = sanitizeId(`${configId}_d${s.dayOfWeek}_s${order}`);
    return {
      id,
      slotId: id,
      configId,
      dayOfWeek: s.dayOfWeek,
      dayName: DAY_LABELS[s.dayOfWeek],
      periodNumber: s.periodNumber,
      hasPeriodNumber: s.periodNumber !== null,
      sortOrder: order,
      orderIndex: order,
      startTime: s.startTime,
      endTime: s.endTime,
      startMinutes: parseTimeToMinutes(s.startTime),
      endMinutes: parseTimeToMinutes(s.endTime),
      slotType: s.slotType,
      label: s.label,
      isTeachingSlot: s.slotType === 'KBM' || s.slotType === 'PENDALAMAN',
      updatedAt: nowIso,
    };
  });
}

function compileTeacherTeachingBlocks(params: {
  configId: string;
  scheduleVersion: number;
  timeSlots: any[];
  entries: any[];
  duties: any[];
}) {
  const { configId, scheduleVersion, timeSlots, entries, duties } = params;
  const slotMap = new Map<string, any>();
  timeSlots.forEach((s) => slotMap.set(s.id, s));

  const perTeacherRaw = new Map<string, { teacherName: string; items: any[] }>();

  for (const entry of entries) {
    const slot = slotMap.get(entry.timeSlotId);
    if (!slot || (slot.slotType !== 'KBM' && slot.slotType !== 'PENDALAMAN')) continue;
    const startMin = parseTimeToMinutes(slot.startTime);
    const endMin = parseTimeToMinutes(slot.endTime);
    for (const a of entry.assignments || []) {
      if (!a.teacherId) continue;
      let bucket = perTeacherRaw.get(a.teacherId);
      if (!bucket) {
        bucket = { teacherName: a.teacherName || 'Guru', items: [] };
        perTeacherRaw.set(a.teacherId, bucket);
      }
      bucket.items.push({
        dayOfWeek: entry.dayOfWeek as DayOfWeek,
        periodNumber: slot.periodNumber ?? null,
        startTime: slot.startTime,
        endTime: slot.endTime,
        startMinutes: startMin,
        endMinutes: endMin,
        classId: entry.classId,
        className: entry.className,
        subjectId: a.subjectId || '',
        subjectName: a.subjectName || '',
        code: a.code || '',
      });
    }
  }

  for (const d of duties) {
    for (const m of d.members || []) {
      if (m.teacherId && !perTeacherRaw.has(m.teacherId)) {
        perTeacherRaw.set(m.teacherId, { teacherName: m.teacherName || 'Guru', items: [] });
      }
    }
  }

  const nowIso = new Date().toISOString();
  const compiled: any[] = [];

  perTeacherRaw.forEach((data, teacherId) => {
    const sorted = [...data.items].sort((a, b) => {
      if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
      if (a.startMinutes !== b.startMinutes) return a.startMinutes - b.startMinutes;
      return String(a.className).localeCompare(String(b.className));
    });

    const blocks: any[] = [];
    for (const item of sorted) {
      const prev = blocks[blocks.length - 1];
      const canMerge =
        prev &&
        prev.dayOfWeek === item.dayOfWeek &&
        prev.classId === item.classId &&
        String(prev.subjectName).toLowerCase() === String(item.subjectName).toLowerCase() &&
        prev.endMinutes === item.startMinutes;

      if (canMerge) {
        prev.endTime = item.endTime;
        prev.endMinutes = item.endMinutes;
        prev.periodEnd = item.periodNumber;
        prev.periodLabel =
          prev.periodStart !== null && prev.periodEnd !== null
            ? prev.periodStart === prev.periodEnd
              ? `Jam ke-${prev.periodStart}`
              : `Jam ke ${prev.periodStart}–${prev.periodEnd}`
            : prev.periodLabel;
      } else {
        const pLabel = item.periodNumber !== null ? `Jam ke-${item.periodNumber}` : 'Sesi';
        blocks.push({
          blockId: sanitizeId(`${configId}_${teacherId}_d${item.dayOfWeek}_${item.startMinutes}_${item.classId}`),
          dayOfWeek: item.dayOfWeek,
          dayName: DAY_LABELS[item.dayOfWeek as DayOfWeek] || 'Senin',
          periodStart: item.periodNumber,
          periodEnd: item.periodNumber,
          periodLabel: pLabel,
          startTime: item.startTime,
          endTime: item.endTime,
          startMinutes: item.startMinutes,
          endMinutes: item.endMinutes,
          classId: item.classId,
          className: item.className,
          subjectId: item.subjectId,
          subjectName: item.subjectName,
          code: item.code,
        });
      }
    }

    const piketDays = DAY_LIST.filter((d) =>
      duties.some(
        (du) =>
          du.dayOfWeek === d &&
          du.dutyType === 'GURU_PIKET' &&
          Array.isArray(du.memberIds) &&
          du.memberIds.includes(teacherId)
      )
    ).map((d) => ({ dayOfWeek: d, dayName: DAY_LABELS[d] }));

    const sapaDays = DAY_LIST.filter((d) =>
      duties.some(
        (du) =>
          du.dayOfWeek === d &&
          du.dutyType === 'PIKET_SAPA' &&
          Array.isArray(du.memberIds) &&
          du.memberIds.includes(teacherId)
      )
    ).map((d) => ({ dayOfWeek: d, dayName: DAY_LABELS[d] }));

    compiled.push({
      teacherId,
      teacherName: data.teacherName,
      configId,
      scheduleVersion,
      blocks,
      piketDays,
      sapaDays,
      totalWeeklyJp: sorted.length,
      updatedAt: nowIso,
    });
  });

  return compiled;
}

// ============================================================================
// D1 Schema Auto-Initialization (Safe across cold isolates, zero manual step required)
// ============================================================================

let scheduleSchemaReady = false;

async function ensureScheduleSchema(db: any): Promise<void> {
  if (!db || scheduleSchemaReady) return;
  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS schedule_configs (
        config_id TEXT PRIMARY KEY,
        academic_year TEXT NOT NULL,
        semester TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        schedule_version INTEGER NOT NULL DEFAULT 1,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS schedule_time_slots (
        id TEXT PRIMARY KEY,
        config_id TEXT NOT NULL,
        day_of_week INTEGER NOT NULL,
        sort_order INTEGER NOT NULL,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_sched_slots_cfg ON schedule_time_slots (config_id, day_of_week, sort_order)`),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS schedule_teacher_codes (
        id TEXT PRIMARY KEY,
        config_id TEXT NOT NULL,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_sched_codes_cfg ON schedule_teacher_codes (config_id)`),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS schedule_entries (
        id TEXT PRIMARY KEY,
        config_id TEXT NOT NULL,
        day_of_week INTEGER NOT NULL,
        time_slot_id TEXT NOT NULL,
        class_id TEXT NOT NULL,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_sched_entries_cfg ON schedule_entries (config_id)`),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS schedule_duties (
        id TEXT PRIMARY KEY,
        config_id TEXT NOT NULL,
        day_of_week INTEGER NOT NULL,
        duty_type TEXT NOT NULL,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_sched_duties_cfg ON schedule_duties (config_id)`),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS schedule_teaching_blocks (
        id TEXT PRIMARY KEY,
        config_id TEXT NOT NULL,
        teacher_id TEXT NOT NULL,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_sched_blocks_cfg ON schedule_teaching_blocks (config_id, teacher_id)`),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS schedule_notifications (
        id TEXT PRIMARY KEY,
        config_id TEXT NOT NULL,
        schedule_version INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        data TEXT NOT NULL
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_sched_notif_cfg ON schedule_notifications (config_id, created_at DESC)`),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS schedule_notification_prefs (
        teacher_id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS schedule_sync_meta (
        key TEXT PRIMARY KEY,
        seq INTEGER NOT NULL DEFAULT 1,
        event_name TEXT NOT NULL,
        payload TEXT,
        updated_at TEXT NOT NULL
      )
    `),
  ]);
  scheduleSchemaReady = true;
}

function safeParseJson<T>(raw: any, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function emitScheduleEvent(db: any, eventName: string, payload: Record<string, any>) {
  const nowIso = new Date().toISOString();
  try {
    const meta = await db.prepare('SELECT seq FROM schedule_sync_meta WHERE key = ?').bind('global').first();
    const nextSeq = (Number(meta?.seq) || 0) + 1;
    await db
      .prepare(`
        INSERT INTO schedule_sync_meta (key, seq, event_name, payload, updated_at)
        VALUES ('global', ?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          seq = excluded.seq,
          event_name = excluded.event_name,
          payload = excluded.payload,
          updated_at = excluded.updated_at
      `)
      .bind(nextSeq, eventName, JSON.stringify(payload), nowIso)
      .run();
  } catch {}
}

async function ensureConfigInD1(
  db: any,
  configId: string,
  defaults?: { academicYear?: string; semester?: 'Ganjil' | 'Genap'; schoolName?: string }
) {
  const safeId = sanitizeId(configId);
  const row = await db.prepare('SELECT data FROM schedule_configs WHERE config_id = ?').bind(safeId).first();
  if (row?.data) {
    return safeParseJson<any>(row.data, buildDefaultConfig(safeId, defaults));
  }
  const cfg = buildDefaultConfig(safeId, defaults);
  await db
    .prepare(`
      INSERT OR IGNORE INTO schedule_configs (config_id, academic_year, semester, is_active, schedule_version, data, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .bind(safeId, cfg.academicYear, cfg.semester, cfg.isActive ? 1 : 0, cfg.scheduleVersion, JSON.stringify(cfg), cfg.updatedAt)
    .run();
  return cfg;
}

async function getActiveConfigInD1(db: any, requestedConfigId?: string) {
  if (requestedConfigId) {
    const safeId = sanitizeId(requestedConfigId);
    const row = await db.prepare('SELECT data FROM schedule_configs WHERE config_id = ?').bind(safeId).first();
    return row?.data ? safeParseJson<any>(row.data, null) : null;
  }
  const active = await db
    .prepare('SELECT data FROM schedule_configs WHERE is_active = 1 ORDER BY updated_at DESC LIMIT 1')
    .first();
  if (active?.data) return safeParseJson<any>(active.data, null);
  const first = await db.prepare('SELECT data FROM schedule_configs ORDER BY updated_at DESC LIMIT 1').first();
  return first?.data ? safeParseJson<any>(first.data, null) : null;
}

async function loadFullSnapshot(db: any, configId: string, academicYear: string, semester: 'Ganjil' | 'Genap') {
  const safeId = sanitizeId(configId);
  const config = await ensureConfigInD1(db, safeId, { academicYear, semester });

  const [slotsRes, codesRes, entriesRes, dutiesRes, blocksRes, notifRes, prefsRes, metaRow] = await Promise.all([
    db.prepare('SELECT data FROM schedule_time_slots WHERE config_id = ? ORDER BY day_of_week ASC, sort_order ASC').bind(safeId).all(),
    db.prepare('SELECT data FROM schedule_teacher_codes WHERE config_id = ?').bind(safeId).all(),
    db.prepare('SELECT data FROM schedule_entries WHERE config_id = ?').bind(safeId).all(),
    db.prepare('SELECT data FROM schedule_duties WHERE config_id = ?').bind(safeId).all(),
    db.prepare('SELECT data FROM schedule_teaching_blocks WHERE config_id = ?').bind(safeId).all(),
    db.prepare('SELECT data FROM schedule_notifications WHERE config_id = ? ORDER BY created_at DESC LIMIT 80').bind(safeId).all(),
    db.prepare('SELECT teacher_id, data FROM schedule_notification_prefs').all(),
    db.prepare('SELECT updated_at FROM schedule_sync_meta WHERE key = ?').bind('global').first(),
  ]);

  const timeSlots = (slotsRes?.results || [])
    .map((r: any) => safeParseJson<any>(r.data, null))
    .filter(Boolean)
    .sort((a: any, b: any) => a.dayOfWeek - b.dayOfWeek || a.sortOrder - b.sortOrder || (a.startMinutes || 0) - (b.startMinutes || 0));

  const teacherCodes = (codesRes?.results || [])
    .map((r: any) => safeParseJson<any>(r.data, null))
    .filter(Boolean)
    .sort((a: any, b: any) => (a.baseNumber || 0) - (b.baseNumber || 0) || String(a.subCode || '').localeCompare(String(b.subCode || '')));

  const entries = (entriesRes?.results || []).map((r: any) => safeParseJson<any>(r.data, null)).filter(Boolean);
  const duties = (dutiesRes?.results || []).map((r: any) => safeParseJson<any>(r.data, null)).filter(Boolean);
  const teachingBlocks = (blocksRes?.results || []).map((r: any) => safeParseJson<any>(r.data, null)).filter(Boolean);
  const notifications = (notifRes?.results || []).map((r: any) => safeParseJson<any>(r.data, null)).filter(Boolean);

  const notificationPrefs: Record<string, any> = {};
  for (const r of prefsRes?.results || []) {
    const p = safeParseJson<any>(r.data, null);
    if (p && r.teacher_id) notificationPrefs[r.teacher_id] = p;
  }

  return {
    config,
    schedule_configs: config ? [config] : [],
    timeSlots,
    teacherCodes,
    entries,
    duties,
    teachingBlocks,
    notifications,
    notificationPrefs,
    updatedAt: metaRow?.updated_at || config?.updatedAt || new Date().toISOString(),
  };
}

// ============================================================================
// Main Request Handler
// ============================================================================

export async function onRequest(context: {
  request: Request;
  env: ScheduleEnv;
  params: { path?: string[] | string };
}) {
  const { request, env, params } = context;
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: API_HEADERS });
  }

  const rawPath = Array.isArray(params?.path) ? params.path.join('/') : String(params?.path || '');
  const segments = rawPath.split('/').filter(Boolean);
  const pathKey = segments.join('/');
  const url = new URL(request.url);

  if (!env?.DB) {
    return jsonResponse(
      {
        success: false,
        message: 'Binding database Cloudflare D1 (env.DB) belum aktif pada proyek Cloudflare Pages ini.',
      },
      500
    );
  }

  try {
    await ensureScheduleSchema(env.DB);
  } catch (err: any) {
    return jsonResponse(
      {
        success: false,
        message: `Gagal menyiapkan tabel jadwal di D1: ${err?.message || 'Database Error'}`,
      },
      500
    );
  }

  try {
    // 1. GET /api/schedule/stream (Edge-native SSE watching schedule_sync_meta)
    if (method === 'GET' && pathKey === 'stream') {
      const encoder = new TextEncoder();
      let closed = false;

      const stream = new ReadableStream({
        async start(controller) {
          const safeEnqueue = (chunk: string) => {
            if (closed) return;
            try {
              controller.enqueue(encoder.encode(chunk));
            } catch {
              closed = true;
            }
          };
          const closeStream = () => {
            if (closed) return;
            closed = true;
            try {
              controller.close();
            } catch {}
          };
          request.signal?.addEventListener('abort', closeStream);

          let lastSeq = 0;
          try {
            const initMeta = await env.DB.prepare('SELECT seq FROM schedule_sync_meta WHERE key = ?')
              .bind('global')
              .first();
            lastSeq = Number(initMeta?.seq) || 0;
          } catch {}

          safeEnqueue('retry: 3000\n');
          safeEnqueue(`event: connected\ndata: ${JSON.stringify({ ok: true, seq: lastSeq, ts: Date.now() })}\n\n`);

          const startedAt = Date.now();
          const MAX_MS = 22000;
          let lastPing = Date.now();

          while (!closed && Date.now() - startedAt < MAX_MS) {
            try {
              const row = await env.DB.prepare(
                'SELECT seq, event_name, payload FROM schedule_sync_meta WHERE key = ?'
              )
                .bind('global')
                .first();
              const curSeq = Number(row?.seq) || 0;
              if (curSeq > lastSeq && row?.event_name) {
                lastSeq = curSeq;
                safeEnqueue(`event: ${row.event_name}\ndata: ${row.payload || '{}'}\n\n`);
              }
            } catch {}

            if (Date.now() - lastPing >= 12000) {
              safeEnqueue(': ping\n\n');
              lastPing = Date.now();
            }
            await new Promise((r) => setTimeout(r, 2000));
          }

          closeStream();
        },
        cancel() {
          closed = true;
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          Pragma: 'no-cache',
          Expires: '0',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    // 2. GET /api/schedule/version
    if (method === 'GET' && pathKey === 'version') {
      const requested = url.searchParams.get('configId') || '';
      const config = await getActiveConfigInD1(env.DB, requested || undefined);
      const meta = await env.DB.prepare('SELECT updated_at FROM schedule_sync_meta WHERE key = ?')
        .bind('global')
        .first();
      return jsonResponse({
        success: true,
        configId: config?.configId || null,
        scheduleVersion: config?.scheduleVersion || 0,
        timezone: 'Asia/Jakarta',
        lastPublishedAt: config?.lastPublishedAt || null,
        updatedAt: meta?.updated_at || config?.updatedAt || new Date().toISOString(),
      });
    }

    // 3. GET /api/schedule/full (Always returns 200 OK even on fresh empty DB)
    if (method === 'GET' && pathKey === 'full') {
      const academicYear = String(url.searchParams.get('academicYear') || '2026/2027');
      const semester: 'Ganjil' | 'Genap' = url.searchParams.get('semester') === 'Genap' ? 'Genap' : 'Ganjil';
      const configId = String(url.searchParams.get('configId') || buildConfigId(academicYear, semester));
      const snap = await loadFullSnapshot(env.DB, configId, academicYear, semester);
      return jsonResponse({ success: true, ...snap });
    }

    // 4. GET /api/schedule/teacher/:teacherId
    if (method === 'GET' && segments.length === 2 && segments[0] === 'teacher') {
      const teacherId = decodeURIComponent(segments[1] || '').trim().slice(0, 128);
      if (!teacherId) {
        return jsonResponse({ success: false, message: 'teacherId wajib diisi.' }, 400);
      }
      const requestedConfigId = url.searchParams.get('configId') || '';
      const activeConfig = await getActiveConfigInD1(env.DB, requestedConfigId || undefined);
      const prefRow = await env.DB.prepare('SELECT data FROM schedule_notification_prefs WHERE teacher_id = ?')
        .bind(teacherId)
        .first();
      const prefs = prefRow?.data ? safeParseJson<any>(prefRow.data, defaultNotificationPrefs(teacherId)) : defaultNotificationPrefs(teacherId);

      if (!activeConfig) {
        return jsonResponse({
          success: true,
          config: null,
          scheduleVersion: 0,
          timezone: 'Asia/Jakarta',
          teachingBlock: null,
          notificationPrefs: prefs,
          notifications: [],
          updatedAt: new Date().toISOString(),
        });
      }

      const [blockRow, notifRes, metaRow] = await Promise.all([
        env.DB.prepare('SELECT data FROM schedule_teaching_blocks WHERE config_id = ? AND teacher_id = ?')
          .bind(activeConfig.id, teacherId)
          .first(),
        env.DB.prepare('SELECT data FROM schedule_notifications WHERE config_id = ? ORDER BY created_at DESC LIMIT 60')
          .bind(activeConfig.id)
          .all(),
        env.DB.prepare('SELECT updated_at FROM schedule_sync_meta WHERE key = ?').bind('global').first(),
      ]);

      const teachingBlock = blockRow?.data ? safeParseJson<any>(blockRow.data, null) : null;
      const notifications = (notifRes?.results || [])
        .map((r: any) => safeParseJson<any>(r.data, null))
        .filter((n: any) => n && (!Array.isArray(n.targetTeacherIds) || n.targetTeacherIds.length === 0 || n.targetTeacherIds.includes(teacherId)))
        .slice(0, 40);

      return jsonResponse({
        success: true,
        config: activeConfig,
        scheduleVersion: activeConfig.scheduleVersion || 1,
        timezone: 'Asia/Jakarta',
        teachingBlock,
        notificationPrefs: prefs,
        notifications,
        updatedAt: metaRow?.updated_at || activeConfig.updatedAt || new Date().toISOString(),
      });
    }

    // 5. POST /api/schedule/config
    if (method === 'POST' && pathKey === 'config') {
      const body = (await request.json().catch(() => ({}))) as Record<string, any>;
      const semester: 'Ganjil' | 'Genap' = body.semester === 'Genap' ? 'Genap' : 'Ganjil';
      const configId = sanitizeId(body.configId || body.id || buildConfigId(body.academicYear || '2026/2027', semester));
      const existing = await ensureConfigInD1(env.DB, configId, { academicYear: body.academicYear, semester });
      const nowIso = new Date().toISOString();
      const updated = {
        ...existing,
        id: configId,
        configId,
        academicYear: String(body.academicYear || existing.academicYear).slice(0, 20),
        semester,
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : existing.isActive,
        timezone: 'Asia/Jakarta' as const,
        targetJpPerClass: Math.max(1, Math.min(80, Math.round(Number(body.targetJpPerClass) || existing.targetJpPerClass || 47))),
        effectiveDate: String(body.effectiveDate ?? existing.effectiveDate ?? '').slice(0, 40),
        principalName: String(body.principalName ?? existing.principalName ?? '').slice(0, 160),
        principalNip: String(body.principalNip ?? existing.principalNip ?? '').slice(0, 60),
        schoolName: String(body.schoolName ?? existing.schoolName ?? 'SMA Negeri 3 Tumijajar').slice(0, 160),
        pembudiPrograms: body.pembudiPrograms
          ? {
              '1': String(body.pembudiPrograms['1'] || '').slice(0, 200),
              '2': String(body.pembudiPrograms['2'] || '').slice(0, 200),
              '3': String(body.pembudiPrograms['3'] || '').slice(0, 200),
              '4': String(body.pembudiPrograms['4'] || '').slice(0, 200),
              '5': String(body.pembudiPrograms['5'] || '').slice(0, 200),
              daily: String(body.pembudiPrograms.daily || '').slice(0, 300),
            }
          : existing.pembudiPrograms,
        updatedAt: nowIso,
      };
      await env.DB.prepare(`
        INSERT INTO schedule_configs (config_id, academic_year, semester, is_active, schedule_version, data, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(config_id) DO UPDATE SET
          academic_year = excluded.academic_year,
          semester = excluded.semester,
          is_active = excluded.is_active,
          schedule_version = excluded.schedule_version,
          data = excluded.data,
          updated_at = excluded.updated_at
      `)
        .bind(configId, updated.academicYear, updated.semester, updated.isActive ? 1 : 0, updated.scheduleVersion, JSON.stringify(updated), nowIso)
        .run();
      await emitScheduleEvent(env.DB, 'schedule_updated', { configId, reason: 'config', version: updated.scheduleVersion });
      return jsonResponse({ success: true, config: updated });
    }

    // 6. POST /api/schedule/time-slots/apply-default
    if (method === 'POST' && pathKey === 'time-slots/apply-default') {
      const body = (await request.json().catch(() => ({}))) as Record<string, any>;
      const configId = sanitizeId(body.configId || '2026-2027_Ganjil');
      await ensureConfigInD1(env.DB, configId);
      const defaults = buildDefaultSman3TimeSlots(configId);
      const stmts = [
        env.DB.prepare('DELETE FROM schedule_time_slots WHERE config_id = ?').bind(configId),
        ...defaults.map((s) =>
          env.DB.prepare(`
            INSERT INTO schedule_time_slots (id, config_id, day_of_week, sort_order, data, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
          `).bind(s.id, configId, s.dayOfWeek, s.sortOrder, JSON.stringify(s), s.updatedAt)
        ),
      ];
      await env.DB.batch(stmts);
      await emitScheduleEvent(env.DB, 'schedule_updated', { configId, reason: 'time_slots_template' });
      return jsonResponse({ success: true, count: defaults.length, timeSlots: defaults });
    }

    // 7. POST /api/schedule/time-slots/save
    if (method === 'POST' && pathKey === 'time-slots/save') {
      const b = (await request.json().catch(() => ({}))) as Record<string, any>;
      const configId = sanitizeId(b.configId || '2026-2027_Ganjil');
      const dayOfWeek = Number(b.dayOfWeek) as DayOfWeek;
      if (![1, 2, 3, 4, 5].includes(dayOfWeek)) {
        return jsonResponse({ success: false, message: 'dayOfWeek harus 1–5.' }, 400);
      }
      if (!isValidTimeHHMM(b.startTime) || !isValidTimeHHMM(b.endTime) || b.startTime >= b.endTime) {
        return jsonResponse({ success: false, message: 'Rentang jam WIB tidak valid (HH:mm).' }, 400);
      }
      await ensureConfigInD1(env.DB, configId);
      const id = sanitizeId(b.id || b.slotId || `${configId}_d${dayOfWeek}_s${Date.now().toString(36)}`);
      const slotType = (b.slotType || 'KBM') as ScheduleSlotType;
      const sortOrder = Math.max(0, Math.round(Number(b.sortOrder) || 1));
      const nowIso = new Date().toISOString();
      const slot = {
        id,
        slotId: id,
        configId,
        dayOfWeek,
        dayName: DAY_LABELS[dayOfWeek],
        periodNumber: b.periodNumber === null || b.periodNumber === '' ? null : Number(b.periodNumber),
        hasPeriodNumber: b.periodNumber !== null && b.periodNumber !== '',
        sortOrder,
        orderIndex: sortOrder,
        startTime: b.startTime,
        endTime: b.endTime,
        startMinutes: parseTimeToMinutes(b.startTime),
        endMinutes: parseTimeToMinutes(b.endTime),
        slotType,
        label: String(b.label || '').trim().slice(0, 120) || 'Slot',
        isTeachingSlot: slotType === 'KBM' || slotType === 'PENDALAMAN',
        updatedAt: nowIso,
      };
      await env.DB.prepare(`
        INSERT INTO schedule_time_slots (id, config_id, day_of_week, sort_order, data, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          day_of_week = excluded.day_of_week,
          sort_order = excluded.sort_order,
          data = excluded.data,
          updated_at = excluded.updated_at
      `)
        .bind(id, configId, dayOfWeek, sortOrder, JSON.stringify(slot), nowIso)
        .run();
      await emitScheduleEvent(env.DB, 'schedule_updated', { configId, reason: 'time_slot_saved' });
      return jsonResponse({ success: true, slot });
    }

    // 8. DELETE /api/schedule/time-slots/:slotId
    if (method === 'DELETE' && segments.length === 2 && segments[0] === 'time-slots') {
      const slotId = sanitizeId(segments[1]);
      const existing = await env.DB.prepare('SELECT config_id FROM schedule_time_slots WHERE id = ?').bind(slotId).first();
      if (!existing) return jsonResponse({ success: false, message: 'Slot tidak ditemukan.' }, 404);
      await env.DB.prepare('DELETE FROM schedule_time_slots WHERE id = ?').bind(slotId).run();
      await emitScheduleEvent(env.DB, 'schedule_updated', { configId: existing.config_id, reason: 'time_slot_deleted' });
      return jsonResponse({ success: true });
    }

    // 9. POST /api/schedule/time-slots/reorder
    if (method === 'POST' && pathKey === 'time-slots/reorder') {
      const body = (await request.json().catch(() => ({}))) as Record<string, any>;
      const slots = Array.isArray(body.slots) ? body.slots : [];
      const nowIso = new Date().toISOString();
      let configId = '';
      const stmts: any[] = [];
      for (let idx = 0; idx < slots.length; idx++) {
        const id = sanitizeId(slots[idx]?.id || slots[idx]?.slotId || '');
        if (!id) continue;
        const row = await env.DB.prepare('SELECT config_id, data FROM schedule_time_slots WHERE id = ?').bind(id).first();
        if (!row?.data) continue;
        configId = row.config_id;
        const parsed = safeParseJson<any>(row.data, null);
        if (!parsed) continue;
        parsed.sortOrder = idx + 1;
        parsed.orderIndex = idx + 1;
        parsed.updatedAt = nowIso;
        stmts.push(
          env.DB.prepare('UPDATE schedule_time_slots SET sort_order = ?, data = ?, updated_at = ? WHERE id = ?').bind(
            idx + 1,
            JSON.stringify(parsed),
            nowIso,
            id
          )
        );
      }
      if (stmts.length > 0) await env.DB.batch(stmts);
      if (configId) await emitScheduleEvent(env.DB, 'schedule_updated', { configId, reason: 'time_slots_reordered' });
      return jsonResponse({ success: true });
    }

    // 10. POST /api/schedule/teacher-codes/save
    if (method === 'POST' && pathKey === 'teacher-codes/save') {
      const b = (await request.json().catch(() => ({}))) as Record<string, any>;
      const configId = sanitizeId(b.configId || '2026-2027_Ganjil');
      const baseNumber = Math.max(1, Math.min(999, Math.round(Number(b.baseNumber) || 1)));
      const subCode = String(b.subCode || b.subLetter || '').trim().toLowerCase().slice(0, 8);
      const code = String(b.code || `${baseNumber}${subCode}`).trim().slice(0, 16);
      const teacherId = String(b.teacherId || '').slice(0, 128);
      const subjectName = String(b.subjectName || '').trim().slice(0, 160);
      if (!teacherId || !subjectName) {
        return jsonResponse({ success: false, message: 'Guru dan mata pelajaran wajib diisi.' }, 400);
      }
      await ensureConfigInD1(env.DB, configId);
      const id = sanitizeId(b.id || b.codeId || `${configId}_code_${code}_${Date.now().toString(36)}`);
      const nowIso = new Date().toISOString();
      const record = {
        id,
        codeId: id,
        configId,
        baseNumber,
        subCode,
        subLetter: subCode,
        code,
        teacherId,
        teacherName: String(b.teacherName || '').trim().slice(0, 160),
        subjectId: String(b.subjectId || '').slice(0, 128),
        subjectName,
        tmHours: Math.max(0, Math.min(60, Number(b.tmHours) || 0)),
        tbHours: Math.max(0, Math.min(60, Number(b.tbHours) || 0)),
        tmNote: String(b.tmNote || '').trim().slice(0, 120),
        updatedAt: nowIso,
      };
      await env.DB.prepare(`
        INSERT INTO schedule_teacher_codes (id, config_id, data, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          data = excluded.data,
          updated_at = excluded.updated_at
      `)
        .bind(id, configId, JSON.stringify(record), nowIso)
        .run();
      await emitScheduleEvent(env.DB, 'schedule_updated', { configId, reason: 'teacher_code_saved' });
      return jsonResponse({ success: true, item: record });
    }

    // 11. DELETE /api/schedule/teacher-codes/:codeId
    if (method === 'DELETE' && segments.length === 2 && segments[0] === 'teacher-codes') {
      const codeId = sanitizeId(segments[1]);
      const existing = await env.DB.prepare('SELECT config_id FROM schedule_teacher_codes WHERE id = ?').bind(codeId).first();
      if (!existing) return jsonResponse({ success: false, message: 'Kode guru tidak ditemukan.' }, 404);
      await env.DB.prepare('DELETE FROM schedule_teacher_codes WHERE id = ?').bind(codeId).run();
      await emitScheduleEvent(env.DB, 'schedule_updated', { configId: existing.config_id, reason: 'teacher_code_deleted' });
      return jsonResponse({ success: true });
    }

    // 12. POST /api/schedule/entries/batch
    if (method === 'POST' && pathKey === 'entries/batch') {
      const body = (await request.json().catch(() => ({}))) as Record<string, any>;
      const list = Array.isArray(body.entries) ? body.entries.slice(0, 500) : [];
      const nowIso = new Date().toISOString();
      const stmts: any[] = [];
      let configId = '';

      // Cache slot metadata lookups for this batch
      const slotCache = new Map<string, any>();

      for (const e of list) {
        const cfg = sanitizeId(e?.configId || '2026-2027_Ganjil');
        configId = cfg;
        const dayOfWeek = Number(e?.dayOfWeek) as DayOfWeek;
        const timeSlotId = sanitizeId(e?.timeSlotId || '');
        const classId = String(e?.classId || '').slice(0, 128);
        if (![1, 2, 3, 4, 5].includes(dayOfWeek) || !timeSlotId || !classId) continue;

        const entryId = buildEntryId(cfg, dayOfWeek, timeSlotId, classId);
        const assignments = Array.isArray(e?.assignments) ? e.assignments.slice(0, 10) : [];
        if (assignments.length === 0) {
          stmts.push(env.DB.prepare('DELETE FROM schedule_entries WHERE id = ?').bind(entryId));
          continue;
        }

        let slot = slotCache.get(timeSlotId);
        if (slot === undefined) {
          const sRow = await env.DB.prepare('SELECT data FROM schedule_time_slots WHERE id = ?').bind(timeSlotId).first();
          slot = sRow?.data ? safeParseJson<any>(sRow.data, null) : null;
          slotCache.set(timeSlotId, slot);
        }

        const cleanAssignments = assignments.map((a: any) => ({
          teacherCodeId: String(a.teacherCodeId || ''),
          code: String(a.code || '').slice(0, 16),
          teacherId: String(a.teacherId || '').slice(0, 128),
          teacherName: String(a.teacherName || '').slice(0, 160),
          subjectId: String(a.subjectId || '').slice(0, 128),
          subjectName: String(a.subjectName || '').slice(0, 160),
        }));
        const teacherIds = Array.from(new Set(cleanAssignments.map((a: any) => a.teacherId).filter(Boolean))) as string[];
        const displayCode = cleanAssignments
          .map((a: any) => a.code.trim())
          .filter(Boolean)
          .join('/')
          .slice(0, 64);

        const entryDoc = {
          id: entryId,
          entryId,
          configId: cfg,
          dayOfWeek,
          dayName: DAY_LABELS[dayOfWeek],
          timeSlotId,
          periodNumber: slot?.periodNumber ?? null,
          startTime: slot?.startTime || '',
          endTime: slot?.endTime || '',
          startMinutes: slot?.startMinutes ?? 0,
          endMinutes: slot?.endMinutes ?? 0,
          classId,
          className: String(e.className || '').slice(0, 80),
          isParallel: cleanAssignments.length > 1,
          assignments: cleanAssignments,
          teacherIds,
          displayCode,
          overrideConflict: Boolean(e.overrideConflict),
          updatedAt: nowIso,
        };

        stmts.push(
          env.DB.prepare(`
            INSERT INTO schedule_entries (id, config_id, day_of_week, time_slot_id, class_id, data, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              day_of_week = excluded.day_of_week,
              time_slot_id = excluded.time_slot_id,
              class_id = excluded.class_id,
              data = excluded.data,
              updated_at = excluded.updated_at
          `).bind(entryId, cfg, dayOfWeek, timeSlotId, classId, JSON.stringify(entryDoc), nowIso)
        );
      }

      if (stmts.length > 0) await env.DB.batch(stmts);
      if (configId) await emitScheduleEvent(env.DB, 'schedule_updated', { configId, reason: 'entries_batch' });
      return jsonResponse({ success: true });
    }

    // 13. POST /api/schedule/duties/save
    if (method === 'POST' && pathKey === 'duties/save') {
      const b = (await request.json().catch(() => ({}))) as Record<string, any>;
      const configId = sanitizeId(b.configId || '2026-2027_Ganjil');
      const dayOfWeek = Number(b.dayOfWeek) as DayOfWeek;
      const dutyType: 'GURU_PIKET' | 'PIKET_SAPA' = b.dutyType === 'PIKET_SAPA' ? 'PIKET_SAPA' : 'GURU_PIKET';
      if (![1, 2, 3, 4, 5].includes(dayOfWeek)) {
        return jsonResponse({ success: false, message: 'dayOfWeek harus 1–5.' }, 400);
      }
      await ensureConfigInD1(env.DB, configId);
      const members = (Array.isArray(b.members) ? b.members : []).slice(0, 30).map((m: any) => ({
        teacherId: String(m.teacherId || '').slice(0, 128),
        teacherName: String(m.teacherName || '').slice(0, 160),
      }));
      const id = buildDutyId(configId, dutyType, dayOfWeek);
      const nowIso = new Date().toISOString();
      const duty = {
        id,
        configId,
        dayOfWeek,
        dayName: DAY_LABELS[dayOfWeek],
        dutyType,
        members,
        memberIds: Array.from(new Set(members.map((m: any) => m.teacherId).filter(Boolean))) as string[],
        updatedAt: nowIso,
      };
      await env.DB.prepare(`
        INSERT INTO schedule_duties (id, config_id, day_of_week, duty_type, data, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          data = excluded.data,
          updated_at = excluded.updated_at
      `)
        .bind(id, configId, dayOfWeek, dutyType, JSON.stringify(duty), nowIso)
        .run();
      await emitScheduleEvent(env.DB, 'schedule_updated', { configId, reason: 'duty_saved' });
      return jsonResponse({ success: true, duty });
    }

    // 14. POST /api/schedule/publish (Atomic version bump + Smart Block Merging + Notifications)
    if (method === 'POST' && pathKey === 'publish') {
      const b = (await request.json().catch(() => ({}))) as Record<string, any>;
      const configId = sanitizeId(b.configId || '2026-2027_Ganjil');
      const config = await ensureConfigInD1(env.DB, configId);
      const nextVersion = (Number(config.scheduleVersion) || 0) + 1;
      const nowIso = new Date().toISOString();
      config.scheduleVersion = nextVersion;
      config.lastPublishedAt = nowIso;
      config.lastPublishedBy = String(b.publishedByName || 'Admin').slice(0, 120);
      config.updatedAt = nowIso;

      const [slotsRes, entriesRes, dutiesRes] = await Promise.all([
        env.DB.prepare('SELECT data FROM schedule_time_slots WHERE config_id = ?').bind(configId).all(),
        env.DB.prepare('SELECT data FROM schedule_entries WHERE config_id = ?').bind(configId).all(),
        env.DB.prepare('SELECT data FROM schedule_duties WHERE config_id = ?').bind(configId).all(),
      ]);

      const timeSlots = (slotsRes?.results || []).map((r: any) => safeParseJson<any>(r.data, null)).filter(Boolean);
      const entries = (entriesRes?.results || []).map((r: any) => safeParseJson<any>(r.data, null)).filter(Boolean);
      const duties = (dutiesRes?.results || []).map((r: any) => safeParseJson<any>(r.data, null)).filter(Boolean);

      const compiledBlocks = compileTeacherTeachingBlocks({
        configId,
        scheduleVersion: nextVersion,
        timeSlots,
        entries,
        duties,
      });

      const affectedTeacherIds = Array.from(
        new Set(
          Array.isArray(b.targetTeacherIds) && b.targetTeacherIds.length > 0
            ? b.targetTeacherIds
            : compiledBlocks.map((c) => c.teacherId)
        )
      ) as string[];

      const notifId = `notif_${crypto.randomUUID()}`;
      const notification = {
        id: notifId,
        notifId,
        configId,
        type: nextVersion === 2 ? 'SCHEDULE_PUBLISHED' : 'SCHEDULE_CHANGED',
        scheduleVersion: nextVersion,
        title: String(b.title || 'Pembaruan Jadwal Pelajaran').trim().slice(0, 160),
        message: String(b.message || 'Jadwal KBM terbaru telah diterbitkan. Silakan periksa jadwal mengajar Anda.')
          .trim()
          .slice(0, 600),
        targetTeacherIds: affectedTeacherIds,
        readByUserIds: [],
        createdBy: String(b.publishedById || 'admin').slice(0, 128),
        createdByName: String(b.publishedByName || 'Admin').slice(0, 160),
        createdAt: nowIso,
      };

      const stmts: any[] = [
        env.DB.prepare(`
          INSERT INTO schedule_configs (config_id, academic_year, semester, is_active, schedule_version, data, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(config_id) DO UPDATE SET
            schedule_version = excluded.schedule_version,
            data = excluded.data,
            updated_at = excluded.updated_at
        `).bind(configId, config.academicYear, config.semester, config.isActive ? 1 : 0, nextVersion, JSON.stringify(config), nowIso),
        env.DB.prepare('DELETE FROM schedule_teaching_blocks WHERE config_id = ?').bind(configId),
        ...compiledBlocks.map((blk) =>
          env.DB.prepare(`
            INSERT INTO schedule_teaching_blocks (id, config_id, teacher_id, data, updated_at)
            VALUES (?, ?, ?, ?, ?)
          `).bind(sanitizeId(`${configId}__${blk.teacherId}`), configId, blk.teacherId, JSON.stringify(blk), nowIso)
        ),
        env.DB.prepare(`
          INSERT INTO schedule_notifications (id, config_id, schedule_version, created_at, data)
          VALUES (?, ?, ?, ?, ?)
        `).bind(notifId, configId, nextVersion, nowIso, JSON.stringify(notification)),
      ];

      await env.DB.batch(stmts);
      await emitScheduleEvent(env.DB, 'schedule_published', {
        configId,
        scheduleVersion: nextVersion,
        notification,
        totalCompiledTeachers: compiledBlocks.length,
      });

      return jsonResponse({
        success: true,
        scheduleVersion: nextVersion,
        compiledTeachers: compiledBlocks.length,
        notification,
        teachingBlocks: compiledBlocks,
      });
    }

    // 15. POST /api/schedule/notifications/:notifId/read
    if (method === 'POST' && segments.length === 3 && segments[0] === 'notifications' && segments[2] === 'read') {
      const notifId = decodeURIComponent(segments[1] || '');
      const body = (await request.json().catch(() => ({}))) as Record<string, any>;
      const userId = String(body.userId || '').trim().slice(0, 128);
      const row = await env.DB.prepare('SELECT data FROM schedule_notifications WHERE id = ?').bind(notifId).first();
      if (!row?.data) return jsonResponse({ success: false, message: 'Notifikasi tidak ditemukan.' }, 404);
      const notif = safeParseJson<any>(row.data, null);
      if (notif && userId) {
        if (!Array.isArray(notif.readByUserIds)) notif.readByUserIds = [];
        if (!notif.readByUserIds.includes(userId)) {
          notif.readByUserIds.push(userId);
          await env.DB.prepare('UPDATE schedule_notifications SET data = ? WHERE id = ?')
            .bind(JSON.stringify(notif), notifId)
            .run();
        }
      }
      return jsonResponse({ success: true });
    }

    // 16. POST /api/schedule/notifications/read-all
    if (method === 'POST' && pathKey === 'notifications/read-all') {
      const body = (await request.json().catch(() => ({}))) as Record<string, any>;
      const userId = String(body.userId || '').trim().slice(0, 128);
      if (!userId) return jsonResponse({ success: false, message: 'userId wajib diisi.' }, 400);
      const res = await env.DB.prepare('SELECT id, data FROM schedule_notifications').all();
      const stmts: any[] = [];
      for (const r of res?.results || []) {
        const notif = safeParseJson<any>(r.data, null);
        if (!notif) continue;
        if (!Array.isArray(notif.readByUserIds)) notif.readByUserIds = [];
        if (!notif.readByUserIds.includes(userId)) {
          notif.readByUserIds.push(userId);
          stmts.push(
            env.DB.prepare('UPDATE schedule_notifications SET data = ? WHERE id = ?').bind(JSON.stringify(notif), r.id)
          );
        }
      }
      if (stmts.length > 0) await env.DB.batch(stmts);
      return jsonResponse({ success: true, markedCount: stmts.length });
    }

    // 17. POST /api/schedule/notification-prefs/:teacherId
    if (method === 'POST' && segments.length === 2 && segments[0] === 'notification-prefs') {
      const teacherId = decodeURIComponent(segments[1] || '').trim().slice(0, 128);
      if (!teacherId) return jsonResponse({ success: false, message: 'teacherId wajib diisi.' }, 400);
      const b = (await request.json().catch(() => ({}))) as Record<string, any>;
      const leadRaw = Number(b.leadMinutes);
      const leadMinutes: 5 | 10 | 15 = leadRaw === 5 ? 5 : leadRaw === 15 ? 15 : 10;
      const morningRecapTime = isValidTimeHHMM(b.morningRecapTime) ? b.morningRecapTime : '06:30';
      const nowIso = new Date().toISOString();
      const prefs = {
        teacherId,
        morningRecapEnabled: b.morningRecapEnabled !== false,
        morningRecapTime,
        leadMinutes,
        piketReminderEnabled: b.piketReminderEnabled !== false,
        sapaReminderEnabled: b.sapaReminderEnabled !== false,
        updatedAt: nowIso,
      };
      await env.DB.prepare(`
        INSERT INTO schedule_notification_prefs (teacher_id, data, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(teacher_id) DO UPDATE SET
          data = excluded.data,
          updated_at = excluded.updated_at
      `)
        .bind(teacherId, JSON.stringify(prefs), nowIso)
        .run();
      await emitScheduleEvent(env.DB, 'notification_prefs_updated', { teacherId, prefs });
      return jsonResponse({ success: true, prefs });
    }

    return jsonResponse(
      {
        success: false,
        message: `Endpoint /api/schedule/${pathKey} (${method}) tidak tersedia pada Cloudflare Pages Functions.`,
      },
      404
    );
  } catch (err: any) {
    return jsonResponse(
      {
        success: false,
        message: `Kesalahan server jadwal D1 pada /api/schedule/${pathKey}: ${err?.message || 'Database Error'}`,
      },
      500
    );
  }
}
