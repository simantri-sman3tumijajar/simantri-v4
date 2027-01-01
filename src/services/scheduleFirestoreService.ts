import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  where,
  limit,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp,
  increment,
  Unsubscribe,
} from 'firebase/firestore';
import {
  scheduleDb,
  scheduleAuth,
  OperationType,
  handleFirestoreError,
} from './firebaseScheduleClient';
import {
  ScheduleConfig,
  ScheduleTimeSlot,
  ScheduleTeacherCode,
  ScheduleEntry,
  ScheduleSupportDuty,
  ScheduleNotification,
  PembudiPrograms,
  DayOfWeek,
  SupportDutyType,
  SupportDutyMember,
  DAY_LABELS,
  buildConfigId,
  buildDutyId,
  buildEntryId,
  buildDisplayCode,
  buildDefaultSman3TimeSlots,
  DEFAULT_PEMBUDI_PROGRAMS,
  sanitizeFirestoreId,
} from '../types/schedule';
import { JadwalMengajarItem, HariMengajar } from '../types';

function requireUid(): string {
  const uid = scheduleAuth.currentUser?.uid;
  if (!uid) {
    throw new Error('Silakan hubungkan akun Google terlebih dahulu untuk menyimpan ke Cloud Firestore.');
  }
  return uid;
}

const CHUNK_LIMIT = 400; // stay safely under Firestore's 500-op writeBatch limit

// ============================================================================
// REAL-TIME LISTENERS (All scoped with where('configId','==',...) + limit)
// ============================================================================

export function subscribeScheduleConfig(
  configId: string,
  onData: (config: ScheduleConfig | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = `schedule_configs/${configId}`;
  return onSnapshot(
    doc(scheduleDb, 'schedule_configs', configId),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData({ id: snap.id, ...(snap.data() as Omit<ScheduleConfig, 'id'>) });
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export function subscribeScheduleTimeSlots(
  configId: string,
  onData: (slots: ScheduleTimeSlot[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const col = 'schedule_time_slots';
  const q = query(collection(scheduleDb, col), where('configId', '==', configId), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ScheduleTimeSlot, 'id'>) }))
        .sort((a, b) => {
          if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
          if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
          return a.startTime.localeCompare(b.startTime);
        });
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, col);
    }
  );
}

export function subscribeScheduleTeacherCodes(
  configId: string,
  onData: (codes: ScheduleTeacherCode[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const col = 'schedule_teacher_codes';
  const q = query(collection(scheduleDb, col), where('configId', '==', configId), limit(250));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ScheduleTeacherCode, 'id'>) }))
        .sort((a, b) => {
          if (a.baseNumber !== b.baseNumber) return a.baseNumber - b.baseNumber;
          return (a.subCode || '').localeCompare(b.subCode || '');
        });
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, col);
    }
  );
}

export function subscribeScheduleEntries(
  configId: string,
  onData: (entries: ScheduleEntry[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const col = 'schedule_entries';
  const q = query(collection(scheduleDb, col), where('configId', '==', configId), limit(1500));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ScheduleEntry, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, col);
    }
  );
}

export function subscribeScheduleSupportDuties(
  configId: string,
  onData: (duties: ScheduleSupportDuty[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const col = 'schedule_support_duties';
  const q = query(collection(scheduleDb, col), where('configId', '==', configId), limit(40));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ScheduleSupportDuty, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, col);
    }
  );
}

export function subscribeScheduleNotifications(
  configId: string,
  onData: (notifications: ScheduleNotification[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const col = 'schedule_notifications';
  const q = query(collection(scheduleDb, col), where('configId', '==', configId), limit(40));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ScheduleNotification, 'id'>) }))
        .sort((a, b) => {
          const ta = a.createdAt?.toMillis?.() || 0;
          const tb = b.createdAt?.toMillis?.() || 0;
          return tb - ta;
        });
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, col);
    }
  );
}

// ============================================================================
// WRITES (All using serverTimestamp() + strict allowed keys matching rules)
// ============================================================================

export async function ensureActiveScheduleConfig(params: {
  academicYear: string;
  semester: 'Ganjil' | 'Genap';
  schoolName?: string;
  principalName?: string;
  principalNip?: string;
  targetJpPerClass?: number;
}): Promise<string> {
  const uid = requireUid();
  const configId = buildConfigId(params.academicYear, params.semester);
  const path = `schedule_configs/${configId}`;
  try {
    const ref = doc(scheduleDb, 'schedule_configs', configId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        academicYear: params.academicYear.slice(0, 20),
        semester: params.semester,
        isActive: true,
        timezone: 'Asia/Jakarta',
        scheduleVersion: 1,
        targetJpPerClass: Math.max(1, Math.min(80, Math.round(params.targetJpPerClass || 47))),
        effectiveDate: new Date().toISOString().slice(0, 10),
        principalName: (params.principalName || '').slice(0, 160),
        principalNip: (params.principalNip || '').slice(0, 60),
        schoolName: (params.schoolName || 'SMA Negeri 3 Tumijajar').slice(0, 160),
        pembudiPrograms: DEFAULT_PEMBUDI_PROGRAMS,
        ownerId: uid,
        updatedAt: serverTimestamp(),
      });
    }
    return configId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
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
    scheduleVersion: number;
  }
): Promise<void> {
  const uid = requireUid();
  const path = `schedule_configs/${configId}`;
  try {
    await setDoc(
      doc(scheduleDb, 'schedule_configs', configId),
      {
        academicYear: meta.academicYear.slice(0, 20),
        semester: meta.semester,
        isActive: meta.isActive,
        timezone: 'Asia/Jakarta',
        scheduleVersion: Math.max(0, Math.round(meta.scheduleVersion || 1)),
        targetJpPerClass: Math.max(1, Math.min(80, Math.round(meta.targetJpPerClass || 47))),
        effectiveDate: (meta.effectiveDate || '').slice(0, 40),
        principalName: (meta.principalName || '').slice(0, 160),
        principalNip: (meta.principalNip || '').slice(0, 60),
        schoolName: (meta.schoolName || 'SMA Negeri 3 Tumijajar').slice(0, 160),
        pembudiPrograms: {
          '1': String(meta.pembudiPrograms['1'] || '').slice(0, 200),
          '2': String(meta.pembudiPrograms['2'] || '').slice(0, 200),
          '3': String(meta.pembudiPrograms['3'] || '').slice(0, 200),
          '4': String(meta.pembudiPrograms['4'] || '').slice(0, 200),
          '5': String(meta.pembudiPrograms['5'] || '').slice(0, 200),
          daily: String(meta.pembudiPrograms.daily || '').slice(0, 300),
        },
        ownerId: uid,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function applyDefaultSman3Template(
  configId: string,
  existingSlots: ScheduleTimeSlot[]
): Promise<void> {
  const uid = requireUid();
  const path = 'schedule_time_slots';
  try {
    const defaults = buildDefaultSman3TimeSlots(configId, uid);
    const ops: Array<{ type: 'delete' | 'set'; id: string; data?: any }> = [];
    for (const old of existingSlots) {
      if (!defaults.some((d) => d.id === old.id)) {
        ops.push({ type: 'delete', id: old.id });
      }
    }
    for (const s of defaults) {
      ops.push({
        type: 'set',
        id: s.id,
        data: {
          configId: s.configId,
          dayOfWeek: s.dayOfWeek,
          periodNumber: s.periodNumber,
          hasPeriodNumber: s.periodNumber !== null,
          sortOrder: s.sortOrder,
          startTime: s.startTime,
          endTime: s.endTime,
          slotType: s.slotType,
          label: s.label.slice(0, 120),
          ownerId: uid,
          updatedAt: serverTimestamp(),
        },
      });
    }
    for (let i = 0; i < ops.length; i += CHUNK_LIMIT) {
      const batch = writeBatch(scheduleDb);
      const slice = ops.slice(i, i + CHUNK_LIMIT);
      for (const op of slice) {
        const ref = doc(scheduleDb, path, op.id);
        if (op.type === 'delete') batch.delete(ref);
        else batch.set(ref, op.data);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveTimeSlot(
  slot: Omit<ScheduleTimeSlot, 'ownerId' | 'updatedAt'>
): Promise<void> {
  const uid = requireUid();
  const slotId = sanitizeFirestoreId(slot.id);
  const path = `schedule_time_slots/${slotId}`;
  try {
    await setDoc(doc(scheduleDb, 'schedule_time_slots', slotId), {
      configId: slot.configId,
      dayOfWeek: slot.dayOfWeek,
      periodNumber: slot.periodNumber === null ? null : Math.max(0, Math.min(20, Math.round(slot.periodNumber))),
      hasPeriodNumber: slot.periodNumber !== null,
      sortOrder: Math.max(0, Math.min(100, Math.round(slot.sortOrder))),
      startTime: slot.startTime,
      endTime: slot.endTime,
      slotType: slot.slotType,
      label: slot.label.trim().slice(0, 120),
      ownerId: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteTimeSlot(slotId: string): Promise<void> {
  requireUid();
  const path = `schedule_time_slots/${slotId}`;
  try {
    await deleteDoc(doc(scheduleDb, 'schedule_time_slots', slotId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function reorderTimeSlotsBatch(slots: ScheduleTimeSlot[]): Promise<void> {
  const uid = requireUid();
  const path = 'schedule_time_slots';
  try {
    const batch = writeBatch(scheduleDb);
    slots.forEach((s, idx) => {
      batch.set(doc(scheduleDb, path, s.id), {
        configId: s.configId,
        dayOfWeek: s.dayOfWeek,
        periodNumber: s.periodNumber,
        hasPeriodNumber: s.periodNumber !== null,
        sortOrder: idx + 1,
        startTime: s.startTime,
        endTime: s.endTime,
        slotType: s.slotType,
        label: s.label.slice(0, 120),
        ownerId: uid,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveTeacherCode(
  item: Omit<ScheduleTeacherCode, 'ownerId' | 'updatedAt'>
): Promise<void> {
  const uid = requireUid();
  const codeId = sanitizeFirestoreId(item.id);
  const path = `schedule_teacher_codes/${codeId}`;
  try {
    await setDoc(doc(scheduleDb, 'schedule_teacher_codes', codeId), {
      configId: item.configId,
      baseNumber: Math.max(1, Math.min(999, Math.round(item.baseNumber))),
      subCode: (item.subCode || '').trim().toLowerCase().slice(0, 8),
      code: item.code.trim().slice(0, 16),
      teacherId: item.teacherId.slice(0, 128),
      teacherName: item.teacherName.trim().slice(0, 160),
      subjectId: (item.subjectId || '').slice(0, 128),
      subjectName: item.subjectName.trim().slice(0, 160),
      tmHours: Math.max(0, Math.min(60, Number(item.tmHours) || 0)),
      tbHours: Math.max(0, Math.min(60, Number(item.tbHours) || 0)),
      tmNote: (item.tmNote || '').trim().slice(0, 120),
      ownerId: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteTeacherCode(codeId: string): Promise<void> {
  requireUid();
  const path = `schedule_teacher_codes/${codeId}`;
  try {
    await deleteDoc(doc(scheduleDb, 'schedule_teacher_codes', codeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveScheduleEntriesBatch(
  entries: Array<{
    configId: string;
    dayOfWeek: DayOfWeek;
    timeSlotId: string;
    classId: string;
    className: string;
    assignments: ScheduleEntry['assignments'];
    overrideConflict?: boolean;
  }>
): Promise<void> {
  const uid = requireUid();
  const path = 'schedule_entries';
  try {
    for (let i = 0; i < entries.length; i += CHUNK_LIMIT) {
      const batch = writeBatch(scheduleDb);
      const slice = entries.slice(i, i + CHUNK_LIMIT);
      for (const e of slice) {
        const entryId = buildEntryId(e.configId, e.dayOfWeek, e.timeSlotId, e.classId);
        const ref = doc(scheduleDb, path, entryId);
        if (!e.assignments || e.assignments.length === 0) {
          batch.delete(ref);
        } else {
          const cleanAssignments = e.assignments.slice(0, 10).map((a) => ({
            teacherCodeId: a.teacherCodeId,
            code: a.code.slice(0, 16),
            teacherId: a.teacherId.slice(0, 128),
            teacherName: a.teacherName.slice(0, 160),
            subjectId: (a.subjectId || '').slice(0, 128),
            subjectName: a.subjectName.slice(0, 160),
          }));
          const teacherIds = Array.from(new Set(cleanAssignments.map((a) => a.teacherId))).slice(0, 10);
          batch.set(ref, {
            configId: e.configId,
            dayOfWeek: e.dayOfWeek,
            timeSlotId: e.timeSlotId,
            classId: e.classId.slice(0, 128),
            className: e.className.slice(0, 80),
            assignments: cleanAssignments,
            teacherIds,
            displayCode: buildDisplayCode(cleanAssignments).slice(0, 64),
            overrideConflict: Boolean(e.overrideConflict),
            ownerId: uid,
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveSupportDuty(
  configId: string,
  dayOfWeek: DayOfWeek,
  dutyType: SupportDutyType,
  members: SupportDutyMember[]
): Promise<void> {
  const uid = requireUid();
  const dutyId = buildDutyId(configId, dutyType, dayOfWeek);
  const path = `schedule_support_duties/${dutyId}`;
  try {
    const cleanMembers = members.slice(0, 30).map((m) => ({
      teacherId: m.teacherId.slice(0, 128),
      teacherName: m.teacherName.slice(0, 160),
    }));
    const memberIds = Array.from(new Set(cleanMembers.map((m) => m.teacherId))).slice(0, 30);
    await setDoc(doc(scheduleDb, 'schedule_support_duties', dutyId), {
      configId,
      dayOfWeek,
      dutyType,
      members: cleanMembers,
      memberIds,
      ownerId: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Publishes the schedule: atomically increments scheduleVersion and writes
 * a notification document consumed in real-time by Web & Android SiMantri.
 */
export async function publishScheduleAndNotify(params: {
  configId: string;
  currentVersion: number;
  title: string;
  message: string;
  targetTeacherIds: string[];
  publishedByName: string;
}): Promise<number> {
  const uid = requireUid();
  const nextVersion = Math.max(1, (Number(params.currentVersion) || 0) + 1);
  const notifId = sanitizeFirestoreId(`notif_${params.configId}_v${nextVersion}_${Date.now()}`);

  try {
    const batch = writeBatch(scheduleDb);
    batch.update(doc(scheduleDb, 'schedule_configs', params.configId), {
      scheduleVersion: increment(1),
      lastPublishedAt: serverTimestamp(),
      lastPublishedBy: uid,
      updatedAt: serverTimestamp(),
      ownerId: uid,
    });
    batch.set(doc(scheduleDb, 'schedule_notifications', notifId), {
      configId: params.configId,
      scheduleVersion: nextVersion,
      title: params.title.trim().slice(0, 160),
      message: params.message.trim().slice(0, 600),
      targetTeacherIds: Array.from(new Set(params.targetTeacherIds)).slice(0, 200),
      createdBy: uid,
      createdByName: (params.publishedByName || 'Admin').slice(0, 160),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return nextVersion;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `schedule_configs/${params.configId}`);
  }
}

/**
 * Converts Firestore schedule entries into simplified JadwalMengajarItem[]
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
        id: sanitizeFirestoreId(`jwl_${e.id}_${a.teacherId}`).slice(0, 120),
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
 * Browser notification helper (with permission guard).
 */
export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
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

export async function fetchScheduleSnapshotOnce(configId: string) {
  const path = `schedule_configs/${configId}`;
  try {
    const [cfgSnap, slotsSnap, codesSnap, entriesSnap, dutiesSnap] = await Promise.all([
      getDoc(doc(scheduleDb, 'schedule_configs', configId)),
      getDocs(query(collection(scheduleDb, 'schedule_time_slots'), where('configId', '==', configId), limit(200))),
      getDocs(query(collection(scheduleDb, 'schedule_teacher_codes'), where('configId', '==', configId), limit(250))),
      getDocs(query(collection(scheduleDb, 'schedule_entries'), where('configId', '==', configId), limit(1500))),
      getDocs(query(collection(scheduleDb, 'schedule_support_duties'), where('configId', '==', configId), limit(40))),
    ]);
    return {
      config: cfgSnap.exists() ? ({ id: cfgSnap.id, ...cfgSnap.data() } as ScheduleConfig) : null,
      timeSlots: slotsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as ScheduleTimeSlot)),
      teacherCodes: codesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as ScheduleTeacherCode)),
      entries: entriesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as ScheduleEntry)),
      duties: dutiesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as ScheduleSupportDuty)),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveConfigAsInactive(configId: string) {
  const uid = requireUid();
  try {
    await updateDoc(doc(scheduleDb, 'schedule_configs', configId), {
      isActive: false,
      ownerId: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `schedule_configs/${configId}`);
  }
}
