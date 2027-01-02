import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import {
  DAY_LABELS,
  DEFAULT_NOTIFICATION_PREFS,
  DEFAULT_PEMBUDI_PROGRAMS,
  DayOfWeek,
  ScheduleConfig,
  ScheduleEntry,
  ScheduleNotification,
  ScheduleSupportDuty,
  ScheduleTeacherCode,
  ScheduleTimeSlot,
  TeacherCompiledSchedule,
  TeacherNotificationPrefs,
  buildConfigId,
  buildDefaultSman3TimeSlots,
  buildDisplayCode,
  buildDutyId,
  buildEntryId,
  compileTeacherTeachingBlocks,
  parseTimeToMinutes,
  sanitizeId,
} from '../types/schedule.ts';

// ============================================================================
// Self-Contained Central Schedule Storage & SSE Push Engine (NO Google / NO FCM)
// Persists atomically to data/schedule_db.json and serves both Web & Android.
// ============================================================================

const DATA_DIR = path.resolve(process.cwd(), 'data');
const SCHEDULE_FILE = path.resolve(DATA_DIR, 'schedule_db.json');

interface ScheduleDatabase {
  configs: Record<string, ScheduleConfig>;
  timeSlots: Record<string, ScheduleTimeSlot>;
  teacherCodes: Record<string, ScheduleTeacherCode>;
  entries: Record<string, ScheduleEntry>;
  duties: Record<string, ScheduleSupportDuty>;
  teachingBlocks: Record<string, TeacherCompiledSchedule>; // key: `${configId}__${teacherId}`
  notifications: ScheduleNotification[];
  notificationPrefs: Record<string, TeacherNotificationPrefs>;
  updatedAt: string;
}

const DEFAULT_EMPTY_DB = (): ScheduleDatabase => ({
  configs: {},
  timeSlots: {},
  teacherCodes: {},
  entries: {},
  duties: {},
  teachingBlocks: {},
  notifications: [],
  notificationPrefs: {},
  updatedAt: new Date().toISOString(),
});

function loadScheduleDb(): ScheduleDatabase {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(SCHEDULE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf8'));
      return {
        configs: parsed.configs || {},
        timeSlots: parsed.timeSlots || {},
        teacherCodes: parsed.teacherCodes || {},
        entries: parsed.entries || {},
        duties: parsed.duties || {},
        teachingBlocks: parsed.teachingBlocks || {},
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
        notificationPrefs: parsed.notificationPrefs || {},
        updatedAt: parsed.updatedAt || new Date().toISOString(),
      };
    }
  } catch (err) {
    console.error('[Schedule DB Load Error]:', err instanceof Error ? err.message : 'failed');
  }
  return DEFAULT_EMPTY_DB();
}

let dbCache: ScheduleDatabase = loadScheduleDb();

function saveScheduleDb(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    dbCache.updatedAt = new Date().toISOString();
    const tmp = `${SCHEDULE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(dbCache, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, SCHEDULE_FILE);
  } catch (err) {
    console.error('[Schedule DB Save Error]:', err instanceof Error ? err.message : 'failed');
  }
}

function ensureConfigExists(
  configId: string,
  defaults?: { academicYear?: string; semester?: 'Ganjil' | 'Genap'; schoolName?: string; principalName?: string; principalNip?: string }
): ScheduleConfig {
  const safeId = sanitizeId(configId);
  if (!dbCache.configs[safeId]) {
    const academicYear = defaults?.academicYear || '2026/2027';
    const semester: 'Ganjil' | 'Genap' = defaults?.semester === 'Genap' ? 'Genap' : 'Ganjil';
    dbCache.configs[safeId] = {
      id: safeId,
      configId: safeId,
      academicYear,
      semester,
      isActive: true,
      timezone: 'Asia/Jakarta',
      scheduleVersion: 1,
      targetJpPerClass: 47,
      effectiveDate: new Date().toISOString().slice(0, 10),
      schoolName: defaults?.schoolName || 'SMA Negeri 3 Tumijajar',
      principalName: defaults?.principalName || '',
      principalNip: defaults?.principalNip || '',
      pembudiPrograms: { ...DEFAULT_PEMBUDI_PROGRAMS },
      updatedAt: new Date().toISOString(),
    };
    saveScheduleDb();
  }
  return dbCache.configs[safeId];
}

// ============================================================================
// REAL-TIME SSE BROADCAST (Zero Google / Zero FCM)
// ============================================================================

const sseClients = new Set<Response>();

function broadcastScheduleEvent(event: string, payload: Record<string, any>) {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch {
      sseClients.delete(res);
    }
  }
}

function getFullSnapshotForConfig(configId: string) {
  const safeId = sanitizeId(configId);
  const config = dbCache.configs[safeId] || null;
  const timeSlots = Object.values(dbCache.timeSlots)
    .filter((s) => s.configId === safeId)
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.sortOrder - b.sortOrder || a.startMinutes - b.startMinutes);
  const teacherCodes = Object.values(dbCache.teacherCodes)
    .filter((c) => c.configId === safeId)
    .sort((a, b) => a.baseNumber - b.baseNumber || (a.subCode || '').localeCompare(b.subCode || ''));
  const entries = Object.values(dbCache.entries).filter((e) => e.configId === safeId);
  const duties = Object.values(dbCache.duties).filter((d) => d.configId === safeId);
  const teachingBlocks = Object.values(dbCache.teachingBlocks).filter((b) => b.configId === safeId);
  const notifications = dbCache.notifications
    .filter((n) => n.configId === safeId)
    .slice(0, 80);

  return {
    config,
    schedule_configs: config ? [config] : [],
    timeSlots,
    teacherCodes,
    entries,
    duties,
    teachingBlocks,
    notifications,
    notificationPrefs: dbCache.notificationPrefs,
    updatedAt: dbCache.updatedAt,
  };
}

function recompileTeachingBlocksForConfig(configId: string) {
  const safeId = sanitizeId(configId);
  const config = dbCache.configs[safeId];
  if (!config) return [];
  const timeSlots = Object.values(dbCache.timeSlots).filter((s) => s.configId === safeId);
  const entries = Object.values(dbCache.entries).filter((e) => e.configId === safeId);
  const duties = Object.values(dbCache.duties).filter((d) => d.configId === safeId);
  const compiled = compileTeacherTeachingBlocks({
    configId: safeId,
    scheduleVersion: config.scheduleVersion,
    timeSlots,
    entries,
    duties,
  });
  // Replace blocks for this configId
  for (const key of Object.keys(dbCache.teachingBlocks)) {
    if (dbCache.teachingBlocks[key].configId === safeId) {
      delete dbCache.teachingBlocks[key];
    }
  }
  for (const block of compiled) {
    dbCache.teachingBlocks[`${safeId}__${block.teacherId}`] = block;
  }
  return compiled;
}

function isValidTimeHHMM(val: unknown): val is string {
  return typeof val === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(val);
}

export function registerScheduleRoutes(app: Express): void {
  // 1. Live SSE stream for instant updates across Web & Android clients
  app.get('/api/schedule/stream', (req: Request, res: Response) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
    sseClients.add(res);
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 25_000);
    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  // 2. Lightweight version check (used by Android SiMantri to decide if sync is needed)
  app.get('/api/schedule/version', (req: Request, res: Response) => {
    const requested = String(req.query.configId || '');
    const config = requested
      ? dbCache.configs[sanitizeId(requested)]
      : Object.values(dbCache.configs).find((c) => c.isActive) || Object.values(dbCache.configs)[0] || null;
    res.json({
      success: true,
      configId: config?.configId || null,
      scheduleVersion: config?.scheduleVersion || 0,
      timezone: 'Asia/Jakarta',
      lastPublishedAt: config?.lastPublishedAt || null,
      updatedAt: dbCache.updatedAt,
    });
  });

  // 3. Full config snapshot (used by Web module & Admin)
  app.get('/api/schedule/full', (req: Request, res: Response) => {
    const academicYear = String(req.query.academicYear || '2026/2027');
    const semester: 'Ganjil' | 'Genap' = String(req.query.semester) === 'Genap' ? 'Genap' : 'Ganjil';
    const configId = String(req.query.configId || buildConfigId(academicYear, semester));
    ensureConfigExists(configId, { academicYear, semester });
    res.json({ success: true, ...getFullSnapshotForConfig(configId) });
  });

  // 4. Lightweight per-teacher Android sync endpoint (returns merged blocks + duties + prefs + notifs)
  app.get('/api/schedule/teacher/:teacherId', (req: Request, res: Response) => {
    const teacherId = String(req.params.teacherId || '').trim().slice(0, 128);
    if (!teacherId) {
      return res.status(400).json({ success: false, message: 'teacherId wajib diisi.' });
    }
    const requestedConfigId = String(req.query.configId || '');
    const activeConfig = requestedConfigId
      ? dbCache.configs[sanitizeId(requestedConfigId)]
      : Object.values(dbCache.configs).find((c) => c.isActive) || Object.values(dbCache.configs)[0] || null;

    if (!activeConfig) {
      return res.json({
        success: true,
        config: null,
        scheduleVersion: 0,
        teachingBlock: null,
        notificationPrefs: dbCache.notificationPrefs[teacherId] || DEFAULT_NOTIFICATION_PREFS(teacherId),
        notifications: [],
      });
    }

    const compiled = dbCache.teachingBlocks[`${activeConfig.id}__${teacherId}`] || null;
    const notifications = dbCache.notifications
      .filter(
        (n) =>
          n.configId === activeConfig.id &&
          (n.targetTeacherIds.length === 0 || n.targetTeacherIds.includes(teacherId))
      )
      .slice(0, 40);

    return res.json({
      success: true,
      config: activeConfig,
      scheduleVersion: activeConfig.scheduleVersion,
      timezone: 'Asia/Jakarta',
      teachingBlock: compiled,
      notificationPrefs: dbCache.notificationPrefs[teacherId] || DEFAULT_NOTIFICATION_PREFS(teacherId),
      notifications,
      updatedAt: dbCache.updatedAt,
    });
  });

  // 5. Save schedule config metadata & Pembudi programs
  app.post('/api/schedule/config', (req: Request, res: Response) => {
    const body = req.body || {};
    const configId = sanitizeId(body.configId || body.id || buildConfigId(body.academicYear || '2026/2027', body.semester === 'Genap' ? 'Genap' : 'Ganjil'));
    const existing = ensureConfigExists(configId, {
      academicYear: body.academicYear,
      semester: body.semester,
    });
    const updated: ScheduleConfig = {
      ...existing,
      id: configId,
      configId,
      academicYear: String(body.academicYear || existing.academicYear).slice(0, 20),
      semester: body.semester === 'Genap' ? 'Genap' : 'Ganjil',
      isActive: body.isActive !== undefined ? Boolean(body.isActive) : existing.isActive,
      timezone: 'Asia/Jakarta',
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
      updatedAt: new Date().toISOString(),
    };
    dbCache.configs[configId] = updated;
    saveScheduleDb();
    broadcastScheduleEvent('schedule_updated', { configId, reason: 'config', version: updated.scheduleVersion });
    res.json({ success: true, config: updated });
  });

  // 6. Apply default SMAN 3 Tumijajar time slot template
  app.post('/api/schedule/time-slots/apply-default', (req: Request, res: Response) => {
    const configId = sanitizeId(req.body?.configId || '2026-2027_Ganjil');
    ensureConfigExists(configId);
    for (const k of Object.keys(dbCache.timeSlots)) {
      if (dbCache.timeSlots[k].configId === configId) {
        delete dbCache.timeSlots[k];
      }
    }
    const defaults = buildDefaultSman3TimeSlots(configId);
    const nowIso = new Date().toISOString();
    for (const s of defaults) {
      dbCache.timeSlots[s.id] = { ...s, updatedAt: nowIso };
    }
    saveScheduleDb();
    broadcastScheduleEvent('schedule_updated', { configId, reason: 'time_slots_template' });
    res.json({ success: true, count: defaults.length, timeSlots: defaults });
  });

  // 7. Save single time slot
  app.post('/api/schedule/time-slots/save', (req: Request, res: Response) => {
    const b = req.body || {};
    const configId = sanitizeId(b.configId || '2026-2027_Ganjil');
    const dayOfWeek = Number(b.dayOfWeek) as DayOfWeek;
    if (![1, 2, 3, 4, 5].includes(dayOfWeek)) {
      return res.status(400).json({ success: false, message: 'dayOfWeek harus 1–5.' });
    }
    if (!isValidTimeHHMM(b.startTime) || !isValidTimeHHMM(b.endTime) || b.startTime >= b.endTime) {
      return res.status(400).json({ success: false, message: 'Rentang jam WIB tidak valid (HH:mm).' });
    }
    const id = sanitizeId(b.id || b.slotId || `${configId}_d${dayOfWeek}_s${Date.now().toString(36)}`);
    const slotType = b.slotType || 'KBM';
    const slot: ScheduleTimeSlot = {
      id,
      slotId: id,
      configId,
      dayOfWeek,
      dayName: DAY_LABELS[dayOfWeek],
      periodNumber: b.periodNumber === null || b.periodNumber === '' ? null : Number(b.periodNumber),
      hasPeriodNumber: b.periodNumber !== null && b.periodNumber !== '',
      sortOrder: Math.max(0, Math.round(Number(b.sortOrder) || 1)),
      orderIndex: Math.max(0, Math.round(Number(b.sortOrder) || 1)),
      startTime: b.startTime,
      endTime: b.endTime,
      startMinutes: parseTimeToMinutes(b.startTime),
      endMinutes: parseTimeToMinutes(b.endTime),
      slotType,
      label: String(b.label || '').trim().slice(0, 120) || 'Slot',
      isTeachingSlot: slotType === 'KBM' || slotType === 'PENDALAMAN',
      updatedAt: new Date().toISOString(),
    };
    dbCache.timeSlots[id] = slot;
    saveScheduleDb();
    broadcastScheduleEvent('schedule_updated', { configId, reason: 'time_slot_saved' });
    res.json({ success: true, slot });
  });

  // 8. Delete time slot
  app.delete('/api/schedule/time-slots/:slotId', (req: Request, res: Response) => {
    const slotId = sanitizeId(req.params.slotId || '');
    const existing = dbCache.timeSlots[slotId];
    if (!existing) return res.status(404).json({ success: false, message: 'Slot tidak ditemukan.' });
    delete dbCache.timeSlots[slotId];
    saveScheduleDb();
    broadcastScheduleEvent('schedule_updated', { configId: existing.configId, reason: 'time_slot_deleted' });
    res.json({ success: true });
  });

  // 9. Reorder time slots batch
  app.post('/api/schedule/time-slots/reorder', (req: Request, res: Response) => {
    const slots = Array.isArray(req.body?.slots) ? req.body.slots : [];
    let configId = '';
    const nowIso = new Date().toISOString();
    slots.forEach((item: any, idx: number) => {
      const id = sanitizeId(item?.id || item?.slotId || '');
      const existing = dbCache.timeSlots[id];
      if (existing) {
        configId = existing.configId;
        dbCache.timeSlots[id] = {
          ...existing,
          sortOrder: idx + 1,
          orderIndex: idx + 1,
          updatedAt: nowIso,
        };
      }
    });
    saveScheduleDb();
    if (configId) broadcastScheduleEvent('schedule_updated', { configId, reason: 'time_slots_reordered' });
    res.json({ success: true });
  });

  // 10. Save teacher code / sub-code
  app.post('/api/schedule/teacher-codes/save', (req: Request, res: Response) => {
    const b = req.body || {};
    const configId = sanitizeId(b.configId || '2026-2027_Ganjil');
    const baseNumber = Math.max(1, Math.min(999, Math.round(Number(b.baseNumber) || 1)));
    const subCode = String(b.subCode || b.subLetter || '').trim().toLowerCase().slice(0, 8);
    const code = String(b.code || `${baseNumber}${subCode}`).trim().slice(0, 16);
    const id = sanitizeId(b.id || b.codeId || `${configId}_code_${code}_${Date.now().toString(36)}`);
    const record: ScheduleTeacherCode = {
      id,
      codeId: id,
      configId,
      baseNumber,
      subCode,
      subLetter: subCode,
      code,
      teacherId: String(b.teacherId || '').slice(0, 128),
      teacherName: String(b.teacherName || '').trim().slice(0, 160),
      subjectId: String(b.subjectId || '').slice(0, 128),
      subjectName: String(b.subjectName || '').trim().slice(0, 160),
      tmHours: Math.max(0, Math.min(60, Number(b.tmHours) || 0)),
      tbHours: Math.max(0, Math.min(60, Number(b.tbHours) || 0)),
      tmNote: String(b.tmNote || '').trim().slice(0, 120),
      updatedAt: new Date().toISOString(),
    };
    if (!record.teacherId || !record.subjectName) {
      return res.status(400).json({ success: false, message: 'Guru dan mata pelajaran wajib diisi.' });
    }
    dbCache.teacherCodes[id] = record;
    saveScheduleDb();
    broadcastScheduleEvent('schedule_updated', { configId, reason: 'teacher_code_saved' });
    res.json({ success: true, item: record });
  });

  // 11. Delete teacher code
  app.delete('/api/schedule/teacher-codes/:codeId', (req: Request, res: Response) => {
    const codeId = sanitizeId(req.params.codeId || '');
    const existing = dbCache.teacherCodes[codeId];
    if (!existing) return res.status(404).json({ success: false, message: 'Kode guru tidak ditemukan.' });
    delete dbCache.teacherCodes[codeId];
    saveScheduleDb();
    broadcastScheduleEvent('schedule_updated', { configId: existing.configId, reason: 'teacher_code_deleted' });
    res.json({ success: true });
  });

  // 12. Save schedule entries batch (supports multi-teacher parallel cells)
  app.post('/api/schedule/entries/batch', (req: Request, res: Response) => {
    const list = Array.isArray(req.body?.entries) ? req.body.entries : [];
    const nowIso = new Date().toISOString();
    let configId = '';
    for (const e of list.slice(0, 500)) {
      const cfg = sanitizeId(e.configId || '2026-2027_Ganjil');
      configId = cfg;
      const dayOfWeek = Number(e.dayOfWeek) as DayOfWeek;
      const timeSlotId = sanitizeId(e.timeSlotId || '');
      const classId = String(e.classId || '').slice(0, 128);
      if (![1, 2, 3, 4, 5].includes(dayOfWeek) || !timeSlotId || !classId) continue;

      const entryId = buildEntryId(cfg, dayOfWeek, timeSlotId, classId);
      const assignments = Array.isArray(e.assignments) ? e.assignments.slice(0, 10) : [];
      if (assignments.length === 0) {
        delete dbCache.entries[entryId];
      } else {
        const slot = dbCache.timeSlots[timeSlotId];
        const cleanAssignments = assignments.map((a: any) => ({
          teacherCodeId: String(a.teacherCodeId || ''),
          code: String(a.code || '').slice(0, 16),
          teacherId: String(a.teacherId || '').slice(0, 128),
          teacherName: String(a.teacherName || '').slice(0, 160),
          subjectId: String(a.subjectId || '').slice(0, 128),
          subjectName: String(a.subjectName || '').slice(0, 160),
        }));
        const teacherIds = Array.from(new Set(cleanAssignments.map((a: any) => a.teacherId).filter(Boolean))) as string[];
        dbCache.entries[entryId] = {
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
          displayCode: buildDisplayCode(cleanAssignments).slice(0, 64),
          overrideConflict: Boolean(e.overrideConflict),
          updatedAt: nowIso,
        };
      }
    }
    saveScheduleDb();
    if (configId) broadcastScheduleEvent('schedule_updated', { configId, reason: 'entries_batch' });
    res.json({ success: true });
  });

  // 13. Save Guru Piket / Piket SAPA duty schedule
  app.post('/api/schedule/duties/save', (req: Request, res: Response) => {
    const b = req.body || {};
    const configId = sanitizeId(b.configId || '2026-2027_Ganjil');
    const dayOfWeek = Number(b.dayOfWeek) as DayOfWeek;
    const dutyType = b.dutyType === 'PIKET_SAPA' ? 'PIKET_SAPA' : 'GURU_PIKET';
    if (![1, 2, 3, 4, 5].includes(dayOfWeek)) {
      return res.status(400).json({ success: false, message: 'dayOfWeek harus 1–5.' });
    }
    const members = (Array.isArray(b.members) ? b.members : []).slice(0, 30).map((m: any) => ({
      teacherId: String(m.teacherId || '').slice(0, 128),
      teacherName: String(m.teacherName || '').slice(0, 160),
    }));
    const id = buildDutyId(configId, dutyType, dayOfWeek);
    dbCache.duties[id] = {
      id,
      configId,
      dayOfWeek,
      dayName: DAY_LABELS[dayOfWeek],
      dutyType,
      members,
      memberIds: Array.from(new Set(members.map((m: any) => m.teacherId).filter(Boolean))) as string[],
      updatedAt: new Date().toISOString(),
    };
    saveScheduleDb();
    broadcastScheduleEvent('schedule_updated', { configId, reason: 'duty_saved' });
    res.json({ success: true, duty: dbCache.duties[id] });
  });

  // 14. Publish Schedule: increment version, compile Smart Merged Teaching Blocks, notify teachers
  app.post('/api/schedule/publish', (req: Request, res: Response) => {
    const b = req.body || {};
    const configId = sanitizeId(b.configId || '2026-2027_Ganjil');
    const config = ensureConfigExists(configId);
    const nextVersion = (Number(config.scheduleVersion) || 0) + 1;
    const nowIso = new Date().toISOString();
    config.scheduleVersion = nextVersion;
    config.lastPublishedAt = nowIso;
    config.lastPublishedBy = String(b.publishedByName || 'Admin').slice(0, 120);
    config.updatedAt = nowIso;
    dbCache.configs[configId] = config;

    const compiledBlocks = recompileTeachingBlocksForConfig(configId);
    const affectedTeacherIds = Array.from(
      new Set(
        Array.isArray(b.targetTeacherIds) && b.targetTeacherIds.length > 0
          ? b.targetTeacherIds
          : compiledBlocks.map((c) => c.teacherId)
      )
    ) as string[];

    const notifId = `notif_${crypto.randomUUID()}`;
    const notification: ScheduleNotification = {
      id: notifId,
      notifId,
      configId,
      type: nextVersion === 2 ? 'SCHEDULE_PUBLISHED' : 'SCHEDULE_CHANGED',
      scheduleVersion: nextVersion,
      title: String(b.title || 'Pembaruan Jadwal Pelajaran').trim().slice(0, 160),
      message: String(b.message || 'Jadwal KBM terbaru telah diterbitkan. Silakan periksa jadwal mengajar Anda.').trim().slice(0, 600),
      targetTeacherIds: affectedTeacherIds,
      readByUserIds: [],
      createdBy: String(b.publishedById || 'admin').slice(0, 128),
      createdByName: String(b.publishedByName || 'Admin').slice(0, 160),
      createdAt: nowIso,
    };
    dbCache.notifications.unshift(notification);
    if (dbCache.notifications.length > 200) {
      dbCache.notifications = dbCache.notifications.slice(0, 200);
    }

    saveScheduleDb();
    broadcastScheduleEvent('schedule_published', {
      configId,
      scheduleVersion: nextVersion,
      notification,
      totalCompiledTeachers: compiledBlocks.length,
    });

    res.json({
      success: true,
      scheduleVersion: nextVersion,
      compiledTeachers: compiledBlocks.length,
      notification,
      teachingBlocks: compiledBlocks,
    });
  });

  // 15. Mark notification read
  app.post('/api/schedule/notifications/:notifId/read', (req: Request, res: Response) => {
    const notifId = String(req.params.notifId || '');
    const userId = String(req.body?.userId || '').trim().slice(0, 128);
    const target = dbCache.notifications.find((n) => n.id === notifId);
    if (!target) return res.status(404).json({ success: false, message: 'Notifikasi tidak ditemukan.' });
    if (userId && !target.readByUserIds.includes(userId)) {
      target.readByUserIds.push(userId);
      saveScheduleDb();
    }
    res.json({ success: true });
  });

  // 16. Mark all notifications read for user
  app.post('/api/schedule/notifications/read-all', (req: Request, res: Response) => {
    const userId = String(req.body?.userId || '').trim().slice(0, 128);
    if (!userId) return res.status(400).json({ success: false, message: 'userId wajib diisi.' });
    let changed = 0;
    for (const n of dbCache.notifications) {
      if (!n.readByUserIds.includes(userId)) {
        n.readByUserIds.push(userId);
        changed++;
      }
    }
    if (changed > 0) saveScheduleDb();
    res.json({ success: true, markedCount: changed });
  });

  // 17. Save per-teacher notification preferences (synced with Android SiMantri)
  app.post('/api/schedule/notification-prefs/:teacherId', (req: Request, res: Response) => {
    const teacherId = String(req.params.teacherId || '').trim().slice(0, 128);
    if (!teacherId) return res.status(400).json({ success: false, message: 'teacherId wajib diisi.' });
    const b = req.body || {};
    const leadRaw = Number(b.leadMinutes);
    const leadMinutes: 5 | 10 | 15 = leadRaw === 5 ? 5 : leadRaw === 15 ? 15 : 10;
    const morningRecapTime = isValidTimeHHMM(b.morningRecapTime) ? b.morningRecapTime : '06:30';
    const prefs: TeacherNotificationPrefs = {
      teacherId,
      morningRecapEnabled: b.morningRecapEnabled !== false,
      morningRecapTime,
      leadMinutes,
      piketReminderEnabled: b.piketReminderEnabled !== false,
      sapaReminderEnabled: b.sapaReminderEnabled !== false,
      updatedAt: new Date().toISOString(),
    };
    dbCache.notificationPrefs[teacherId] = prefs;
    saveScheduleDb();
    broadcastScheduleEvent('notification_prefs_updated', { teacherId, prefs });
    res.json({ success: true, prefs });
  });
}
