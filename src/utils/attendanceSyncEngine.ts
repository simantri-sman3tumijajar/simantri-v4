import {
  AbsensiMapelDetailRecord,
  AttendanceStatusCode,
  AttendanceSyncConfig,
  AttendanceSyncSourceMode,
  DailyClassAttendance,
  JurnalMengajarRecord,
  Student,
  StudentAttendanceBreakdown,
  StudentGradeRecord,
} from '../types';
import { cleanCanonicalClass, isClassMatch } from './classHelper';

const SUBJECT_SYNONYMS: Record<string, string[]> = {
  'pendidikan agama islam': ['pai', 'agama islam', 'pabp islam', 'islam', 'pabp'],
  'pendidikan agama kristen': ['pak', 'pakr', 'agama kristen', 'kristen', 'protestan'],
  'pendidikan agama katolik': ['pkat', 'agama katolik', 'katolik'],
  'pendidikan pancasila': ['ppkn', 'pkn', 'pancasila', 'kewarganegaraan'],
  'bahasa indonesia': ['b. indonesia', 'b indonesia', 'bindo', 'bin', 'bahasa indonesia'],
  'bahasa inggris': ['b. inggris', 'b inggris', 'bing', 'bahasa inggris', 'english'],
  matematika: ['mtk', 'matematika umum', 'matematika wajib', 'math'],
  'matematika tingkat lanjut': ['mtk lanjut', 'matematika peminatan', 'mtk peminatan', 'matematika lanjut'],
  'pendidikan jasmani olahraga dan kesehatan': ['pjok', 'penjas', 'penjasorkes', 'olahraga'],
  sejarah: ['sej', 'sejarah indonesia', 'sejarah umum'],
  'sejarah tingkat lanjut': ['sejarah peminatan', 'sej lanjut'],
  'seni budaya': ['seni', 'sbk', 'seni rupa', 'seni musik', 'seni tari', 'seni teater'],
  'bimbingan konseling': ['bk', 'bimbingan dan konseling'],
  informatika: ['tik', 'komputer', 'informatika'],
  'prakarya dan kewirausahaan': ['pkwu', 'prakarya', 'kewirausahaan'],
  biologi: ['bio', 'biologi tingkat lanjut'],
  fisika: ['fis', 'fisika tingkat lanjut'],
  kimia: ['kim', 'kimia tingkat lanjut'],
  ekonomi: ['eko', 'ekonomi tingkat lanjut'],
  geografi: ['geo', 'geografi tingkat lanjut'],
  sosiologi: ['sos', 'sosiologi tingkat lanjut'],
  antropologi: ['antropologi'],
};

const cleanCanonical = (str?: string): string =>
  String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const cleanDigits = (str?: string): string => String(str || '').replace(/\D/g, '');

const normalizeTahunAjaran = (val?: string): string =>
  String(val || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/-/g, '/');

const normalizeSemester = (val?: string): string => String(val || '').trim().toLowerCase();

const normalizeDateKey = (val?: string): string => {
  const raw = String(val || '').trim();
  if (!raw) return '';
  // Normalize YYYY-MM-DD prefix if ISO timestamp was provided
  const isoMatch = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return isoMatch ? isoMatch[1] : raw;
};

export const isAttendanceSubjectMatch = (recordSubject?: string, targetSubject?: string): boolean => {
  if (!recordSubject || !targetSubject) return false;
  const cTarget = cleanCanonical(targetSubject);
  const cRec = cleanCanonical(recordSubject);
  if (!cTarget || !cRec) return false;

  if (cRec === cTarget || cRec.includes(cTarget) || cTarget.includes(cRec)) return true;

  for (const [canonicalKey, synonyms] of Object.entries(SUBJECT_SYNONYMS)) {
    const cKey = cleanCanonical(canonicalKey);
    const isTargetThisKey = cTarget === cKey || cTarget.includes(cKey) || cKey.includes(cTarget);
    if (isTargetThisKey) {
      if (
        synonyms.some((syn) => {
          const cSyn = cleanCanonical(syn);
          return cRec === cSyn || cRec.includes(cSyn);
        })
      ) {
        return true;
      }
    }
  }
  return false;
};

export interface NormalizedAttendanceWeights {
  dispensasiWeight: number;
  terlambatWeight: number;
  sakitWeight: number;
  izinWeight: number;
}

export const resolveAttendanceWeights = (config?: AttendanceSyncConfig): NormalizedAttendanceWeights => ({
  dispensasiWeight:
    typeof config?.dispensasiWeight === 'number' && !isNaN(config.dispensasiWeight)
      ? Math.max(0, Math.min(1, config.dispensasiWeight))
      : 1,
  terlambatWeight:
    typeof config?.terlambatWeight === 'number' && !isNaN(config.terlambatWeight)
      ? Math.max(0, Math.min(1, config.terlambatWeight))
      : 1,
  sakitWeight:
    typeof config?.sakitWeight === 'number' && !isNaN(config.sakitWeight)
      ? Math.max(0, Math.min(1, config.sakitWeight))
      : 0,
  izinWeight:
    typeof config?.izinWeight === 'number' && !isNaN(config.izinWeight)
      ? Math.max(0, Math.min(1, config.izinWeight))
      : 0,
});

type CanonicalAttendanceCategory = 'H' | 'D' | 'T' | 'S' | 'I' | 'A';

export const classifyAttendanceEntry = (
  status?: AttendanceStatusCode | string,
  keterangan?: string
): CanonicalAttendanceCategory => {
  const s = String(status || '')
    .trim()
    .toUpperCase();
  const note = String(keterangan || '').toLowerCase();

  // Deteksi eksplisit status Dispensasi ('D') atau keterangan Dispensasi / Tugas Sekolah
  if (
    s === 'D' ||
    /dispen|tugas\s*sekolah|surat\s*tugas|delegasi|lomba\s*resmi|mewakili\s*sekolah/.test(note)
  ) {
    return 'D';
  }
  if (s === 'H') return 'H';
  if (s === 'T') return 'T';
  if (s === 'S') return 'S';
  if (s === 'I') return 'I';
  if (s === 'A') return 'A';
  return 'A';
};

export interface PortalStudentAuditItem {
  portalStudentId: string;
  portalName: string;
  nisn?: string;
  occurrences: number;
}

export interface ClassSubjectAttendanceSyncResult {
  sourceModeRequested: AttendanceSyncSourceMode;
  resolvedSourceUsed: 'jurnal_mapel' | 'daily_class' | 'none';
  jurnalSessionCount: number;
  dailySessionCount: number;
  totalSessions: number;
  effectiveTotalForCalc: number;
  byStudentId: Map<string, StudentAttendanceBreakdown>;
  unmatchedPortalStudents: PortalStudentAuditItem[];
  studentsWithoutPortalHistoryCount: number;
  matchedStudentsCount: number;
  syncedAt: string;
}

interface RosterStudentLookupItem {
  studentId: string;
  nama: string;
  nisnDigits: string;
  nisDigits: string;
  namaCanonical: string;
}

function buildRosterMatcher(
  roster: Array<{ studentId: string; studentName: string; nisn?: string; nis?: string }>
) {
  const items: RosterStudentLookupItem[] = roster.map((r) => ({
    studentId: r.studentId,
    nama: r.studentName,
    nisnDigits: cleanDigits(r.nisn),
    nisDigits: cleanDigits(r.nis),
    namaCanonical: cleanCanonical(r.studentName),
  }));

  const byId = new Map<string, RosterStudentLookupItem>();
  const byNisn = new Map<string, RosterStudentLookupItem>();
  const byNis = new Map<string, RosterStudentLookupItem>();
  const byName = new Map<string, RosterStudentLookupItem>();

  items.forEach((item) => {
    if (item.studentId) byId.set(item.studentId, item);
    if (item.nisnDigits.length >= 4 && !byNisn.has(item.nisnDigits)) byNisn.set(item.nisnDigits, item);
    if (item.nisDigits.length >= 3 && !byNis.has(item.nisDigits)) byNis.set(item.nisDigits, item);
    if (item.namaCanonical && !byName.has(item.namaCanonical)) byName.set(item.namaCanonical, item);
  });

  const matchPortalStudent = (candidate: {
    studentId?: string;
    nisn?: string;
    nis?: string;
    nama?: string;
  }): { item: RosterStudentLookupItem | null; matchedBy: 'student_id' | 'nisn' | 'nis' | 'nama' | 'none' } => {
    if (candidate.studentId && byId.has(candidate.studentId)) {
      return { item: byId.get(candidate.studentId)!, matchedBy: 'student_id' };
    }
    const cNisn = cleanDigits(candidate.nisn);
    if (cNisn.length >= 4 && byNisn.has(cNisn)) {
      return { item: byNisn.get(cNisn)!, matchedBy: 'nisn' };
    }
    const cNis = cleanDigits(candidate.nis);
    if (cNis.length >= 3 && byNis.has(cNis)) {
      return { item: byNis.get(cNis)!, matchedBy: 'nis' };
    }
    const cName = cleanCanonical(candidate.nama);
    if (cName && byName.has(cName)) {
      return { item: byName.get(cName)!, matchedBy: 'nama' };
    }
    return { item: null, matchedBy: 'none' };
  };

  return { items, matchPortalStudent };
}

interface NormalizedSessionRecord {
  studentId?: string;
  nisn?: string;
  nis?: string;
  nama?: string;
  status: AttendanceStatusCode | string;
  keterangan?: string;
  updatedAt?: string;
}

interface NormalizedUniqueSession {
  sessionKey: string;
  tanggal: string;
  updatedAt: string;
  entries: NormalizedAttendanceEntry[];
}

interface NormalizedAttendanceEntry {
  studentId?: string;
  nisn?: string;
  nis?: string;
  nama?: string;
  category: CanonicalAttendanceCategory;
  updatedAtMs: number;
}

/**
 * Deduplicates Jurnal Mengajar & Absensi Mapel Details for (Tahun Pelajaran, Semester, Kelas, Mapel).
 */
function buildUniqueJurnalSessions(params: {
  tahunAjaran: string;
  semester: 'Ganjil' | 'Genap';
  kelas: string;
  mataPelajaran: string;
  jurnalMengajar: JurnalMengajarRecord[];
  absensiMapelDetails: AbsensiMapelDetailRecord[];
}): NormalizedUniqueSession[] {
  const { tahunAjaran, semester, kelas, mataPelajaran, jurnalMengajar, absensiMapelDetails } = params;
  const targetTa = normalizeTahunAjaran(tahunAjaran);
  const targetSem = normalizeSemester(semester);

  const matchingJurnals = (jurnalMengajar || []).filter((j) => {
    if (!j) return false;
    if (targetTa && j.tahunAjaran && normalizeTahunAjaran(j.tahunAjaran) !== targetTa) return false;
    if (targetSem && j.semester && normalizeSemester(j.semester) !== targetSem) return false;
    if (!isClassMatch(j.kelasName, kelas)) return false;
    return isAttendanceSubjectMatch(j.mapelName, mataPelajaran);
  });

  // Group details by jurnalId
  const detailsByJurnalId = new Map<string, AbsensiMapelDetailRecord[]>();
  (absensiMapelDetails || []).forEach((d) => {
    if (!d || !d.jurnalId) return;
    const arr = detailsByJurnalId.get(d.jurnalId) || [];
    arr.push(d);
    detailsByJurnalId.set(d.jurnalId, arr);
  });

  // Deduplicate sessions by (tanggal, kelas, mapel, jamKe)
  const sessionMap = new Map<string, { jurnal: JurnalMengajarRecord; records: AbsensiMapelDetailRecord[] }>();

  matchingJurnals.forEach((j) => {
    const dateKey = normalizeDateKey(j.tanggal) || j.id;
    const classKey = cleanCanonicalClass(j.kelasName) || cleanCanonical(j.kelasName);
    const subjKey = cleanCanonical(j.mapelName);
    const jamKey = cleanCanonical(j.jamKe || String(j.pertemuanKe || '1'));
    const sessionKey = `${dateKey}__${classKey}__${subjKey}__${jamKey}`;

    const existing = sessionMap.get(sessionKey);
    const jUpdated = Date.parse(j.updatedAt || j.createdAt || '') || 0;
    const eUpdated = existing ? Date.parse(existing.jurnal.updatedAt || existing.jurnal.createdAt || '') || 0 : -1;

    const jDetails = detailsByJurnalId.get(j.id) || [];
    if (!existing) {
      sessionMap.set(sessionKey, { jurnal: j, records: jDetails });
    } else if (jUpdated >= eUpdated) {
      // Keep newer jurnal, fallback to existing details if newer has none yet
      sessionMap.set(sessionKey, {
        jurnal: j,
        records: jDetails.length > 0 ? jDetails : existing.records,
      });
    }
  });

  const sessions: NormalizedUniqueSession[] = [];
  sessionMap.forEach(({ jurnal, records }, sessionKey) => {
    const entries: NormalizedAttendanceEntry[] = records.map((r) => ({
      studentId: r.siswaId,
      nisn: r.nisn,
      nama: r.siswaNama,
      category: classifyAttendanceEntry(r.status, r.keterangan),
      updatedAtMs: Date.parse(r.updatedAt || jurnal.updatedAt || '') || 0,
    }));
    sessions.push({
      sessionKey,
      tanggal: normalizeDateKey(jurnal.tanggal),
      updatedAt: jurnal.updatedAt || jurnal.createdAt || '',
      entries,
    });
  });

  return sessions;
}

/**
 * Deduplicates Daily Class Attendances for (Tahun Pelajaran, Semester, Kelas).
 */
function buildUniqueDailySessions(params: {
  tahunAjaran: string;
  semester: 'Ganjil' | 'Genap';
  kelas: string;
  dailyAttendances: DailyClassAttendance[];
}): NormalizedUniqueSession[] {
  const { tahunAjaran, semester, kelas, dailyAttendances } = params;
  const targetTa = normalizeTahunAjaran(tahunAjaran);
  const targetSem = normalizeSemester(semester);

  const matchingDaily = (dailyAttendances || []).filter((d) => {
    if (!d || !Array.isArray(d.records)) return false;
    if (targetTa && d.tahunAjaran && normalizeTahunAjaran(d.tahunAjaran) !== targetTa) return false;
    if (targetSem && d.semester && normalizeSemester(d.semester) !== targetSem) return false;
    return isClassMatch(d.kelas, kelas);
  });

  // Deduplicate by (tanggal, kelas)
  const sessionMap = new Map<string, DailyClassAttendance>();
  matchingDaily.forEach((d) => {
    const dateKey = normalizeDateKey(d.tanggal) || d.id;
    const classKey = cleanCanonicalClass(d.kelas) || cleanCanonical(d.kelas);
    const sessionKey = `${dateKey}__${classKey}`;

    const existing = sessionMap.get(sessionKey);
    if (!existing) {
      sessionMap.set(sessionKey, d);
    } else {
      const curMs = Date.parse(d.updatedAt || '') || 0;
      const oldMs = Date.parse(existing.updatedAt || '') || 0;
      if (curMs >= oldMs) {
        sessionMap.set(sessionKey, d);
      }
    }
  });

  const sessions: NormalizedUniqueSession[] = [];
  sessionMap.forEach((doc, sessionKey) => {
    const entries: NormalizedAttendanceEntry[] = (doc.records || []).map((r: NormalizedSessionRecord | any) => ({
      studentId: r.studentId,
      nisn: r.nisn,
      nis: r.nis,
      nama: r.nama,
      category: classifyAttendanceEntry(r.status, r.keterangan),
      updatedAtMs: Date.parse(r.updatedAt || doc.updatedAt || '') || 0,
    }));
    sessions.push({
      sessionKey,
      tanggal: normalizeDateKey(doc.tanggal),
      updatedAt: doc.updatedAt || '',
      entries,
    });
  });

  return sessions;
}

/**
 * Computes full real-time attendance sync mapping from Portal Absensi to Rekap Nilai students.
 * Single Source of Truth for W9 (Total Pertemuan Efektif), Kolom O (Jumlah Kehadiran), and Tooltip Breakdown.
 */
export function computeClassSubjectAttendanceSync(params: {
  tahunAjaran: string;
  semester: 'Ganjil' | 'Genap';
  kelas: string;
  mataPelajaran: string;
  roster: Array<{ studentId: string; studentName: string; nisn?: string; nis?: string }>;
  jurnalMengajar?: JurnalMengajarRecord[];
  absensiMapelDetails?: AbsensiMapelDetailRecord[];
  dailyAttendances?: DailyClassAttendance[];
  syncConfig?: AttendanceSyncConfig;
  manualTotalPertemuanOverride?: number;
}): ClassSubjectAttendanceSyncResult {
  const {
    tahunAjaran,
    semester,
    kelas,
    mataPelajaran,
    roster,
    jurnalMengajar = [],
    absensiMapelDetails = [],
    dailyAttendances = [],
    syncConfig,
    manualTotalPertemuanOverride,
  } = params;

  const sourceModeRequested: AttendanceSyncSourceMode = syncConfig?.sourceMode || 'auto';
  const weights = resolveAttendanceWeights(syncConfig);

  const jurnalSessions = buildUniqueJurnalSessions({
    tahunAjaran,
    semester,
    kelas,
    mataPelajaran,
    jurnalMengajar,
    absensiMapelDetails,
  });

  const dailySessions = buildUniqueDailySessions({
    tahunAjaran,
    semester,
    kelas,
    dailyAttendances,
  });

  let resolvedSourceUsed: 'jurnal_mapel' | 'daily_class' | 'none' = 'none';
  let activeSessions: NormalizedUniqueSession[] = [];

  if (sourceModeRequested === 'jurnal_mapel') {
    activeSessions = jurnalSessions;
    resolvedSourceUsed = jurnalSessions.length > 0 ? 'jurnal_mapel' : 'none';
  } else if (sourceModeRequested === 'daily_class') {
    activeSessions = dailySessions;
    resolvedSourceUsed = dailySessions.length > 0 ? 'daily_class' : 'none';
  } else {
    // 'auto': Prioritas Jurnal Mengajar per Mapel jika tersedia, fallback ke Absensi Harian Kelas
    if (jurnalSessions.length > 0) {
      activeSessions = jurnalSessions;
      resolvedSourceUsed = 'jurnal_mapel';
    } else if (dailySessions.length > 0) {
      activeSessions = dailySessions;
      resolvedSourceUsed = 'daily_class';
    }
  }

  const totalSessions = activeSessions.length;
  const effectiveTotalForCalc =
    syncConfig?.isTotalAbsenManual && typeof manualTotalPertemuanOverride === 'number' && manualTotalPertemuanOverride >= 0
      ? manualTotalPertemuanOverride
      : totalSessions;

  const { items: rosterItems, matchPortalStudent } = buildRosterMatcher(roster);

  // Per roster student, map sessionKey -> winning entry (deduplicated per session)
  const studentSessionMap = new Map<
    string,
    {
      matchedBy: 'student_id' | 'nisn' | 'nis' | 'nama' | 'none';
      perSession: Map<string, NormalizedAttendanceEntry>;
    }
  >();

  rosterItems.forEach((ri) => {
    studentSessionMap.set(ri.studentId, { matchedBy: 'none', perSession: new Map() });
  });

  const unmatchedMap = new Map<string, PortalStudentAuditItem>();

  activeSessions.forEach((session) => {
    session.entries.forEach((entry) => {
      const { item, matchedBy } = matchPortalStudent({
        studentId: entry.studentId,
        nisn: entry.nisn,
        nis: entry.nis,
        nama: entry.nama,
      });

      if (!item) {
        const auditKey = `${entry.studentId || ''}__${cleanCanonical(entry.nama)}`;
        const prev = unmatchedMap.get(auditKey);
        if (prev) {
          prev.occurrences += 1;
        } else {
          unmatchedMap.set(auditKey, {
            portalStudentId: entry.studentId || '-',
            portalName: entry.nama || 'Tanpa Nama',
            nisn: entry.nisn || undefined,
            occurrences: 1,
          });
        }
        return;
      }

      const bucket = studentSessionMap.get(item.studentId)!;
      if (bucket.matchedBy === 'none' && matchedBy !== 'none') {
        bucket.matchedBy = matchedBy;
      }

      const existingSessionEntry = bucket.perSession.get(session.sessionKey);
      if (!existingSessionEntry || entry.updatedAtMs >= existingSessionEntry.updatedAtMs) {
        bucket.perSession.set(session.sessionKey, entry);
      }
    });
  });

  const byStudentId = new Map<string, StudentAttendanceBreakdown>();
  let studentsWithoutPortalHistoryCount = 0;
  let matchedStudentsCount = 0;

  rosterItems.forEach((ri) => {
    const bucket = studentSessionMap.get(ri.studentId)!;
    let hadir = 0;
    let dispensasi = 0;
    let terlambat = 0;
    let sakit = 0;
    let izin = 0;
    let alpha = 0;

    bucket.perSession.forEach((entry) => {
      if (entry.category === 'H') hadir += 1;
      else if (entry.category === 'D') dispensasi += 1;
      else if (entry.category === 'T') terlambat += 1;
      else if (entry.category === 'S') sakit += 1;
      else if (entry.category === 'I') izin += 1;
      else alpha += 1;
    });

    const recordedSessions = bucket.perSession.size;
    const hasPortalHistory = recordedSessions > 0;
    if (!hasPortalHistory) studentsWithoutPortalHistoryCount += 1;
    else matchedStudentsCount += 1;

    const rawWeighted =
      hadir * 1 +
      dispensasi * weights.dispensasiWeight +
      terlambat * weights.terlambatWeight +
      sakit * weights.sakitWeight +
      izin * weights.izinWeight;

    const clampedPresence =
      effectiveTotalForCalc > 0
        ? Math.max(0, Math.min(effectiveTotalForCalc, rawWeighted))
        : Math.max(0, rawWeighted);

    const roundedPresence = Math.round(clampedPresence * 100) / 100;

    byStudentId.set(ri.studentId, {
      hadir,
      dispensasi,
      terlambat,
      sakit,
      izin,
      alpha,
      recordedSessions,
      totalSessions: effectiveTotalForCalc,
      weightedPresence: roundedPresence,
      hasPortalHistory,
      sourceUsed: resolvedSourceUsed,
      matchedBy: bucket.matchedBy,
    });
  });

  return {
    sourceModeRequested,
    resolvedSourceUsed,
    jurnalSessionCount: jurnalSessions.length,
    dailySessionCount: dailySessions.length,
    totalSessions,
    effectiveTotalForCalc,
    byStudentId,
    unmatchedPortalStudents: Array.from(unmatchedMap.values()),
    studentsWithoutPortalHistoryCount,
    matchedStudentsCount,
    syncedAt: new Date().toISOString(),
  };
}

/**
 * Applies Portal Attendance Sync result to studentRecords immutably.
 * Preserves any student row where manualFlags['ABSEN'] === true.
 */
export function applyPortalAttendanceSyncToRecords(params: {
  records: StudentGradeRecord[];
  syncResult: ClassSubjectAttendanceSyncResult;
  forceOverrideManual?: boolean;
}): {
  updatedRecords: StudentGradeRecord[];
  updatedCount: number;
  changed: boolean;
} {
  const { records, syncResult, forceOverrideManual = false } = params;
  let updatedCount = 0;
  let changed = false;

  const sourceTag =
    syncResult.resolvedSourceUsed === 'jurnal_mapel'
      ? `Portal Jurnal Mapel (${syncResult.totalSessions} sesi)`
      : syncResult.resolvedSourceUsed === 'daily_class'
      ? `Portal Absensi Harian (${syncResult.totalSessions} hari)`
      : 'Portal Absensi (Belum Ada Sesi)';

  const updatedRecords = records.map((rec) => {
    const breakdown = syncResult.byStudentId.get(rec.studentId);
    if (!breakdown) return rec;

    const isManual = Boolean(rec.manualFlags?.['ABSEN']) && !forceOverrideManual;
    const prevBreakdown = rec.attendanceBreakdown;
    const breakdownChanged =
      !prevBreakdown ||
      prevBreakdown.hadir !== breakdown.hadir ||
      prevBreakdown.dispensasi !== breakdown.dispensasi ||
      prevBreakdown.terlambat !== breakdown.terlambat ||
      prevBreakdown.sakit !== breakdown.sakit ||
      prevBreakdown.izin !== breakdown.izin ||
      prevBreakdown.alpha !== breakdown.alpha ||
      prevBreakdown.totalSessions !== breakdown.totalSessions ||
      prevBreakdown.weightedPresence !== breakdown.weightedPresence ||
      prevBreakdown.sourceUsed !== breakdown.sourceUsed;

    if (isManual) {
      if (breakdownChanged) {
        changed = true;
        return {
          ...rec,
          attendanceBreakdown: breakdown,
        };
      }
      return rec;
    }

    const nextAbsenCount = breakdown.weightedPresence;
    const nextManualFlags = forceOverrideManual && rec.manualFlags?.['ABSEN']
      ? { ...(rec.manualFlags || {}), ABSEN: false }
      : rec.manualFlags;

    const absenChanged = rec.absenCount !== nextAbsenCount || rec.syncSources?.['ABSEN'] !== sourceTag;
    const manualCleared = Boolean(forceOverrideManual && rec.manualFlags?.['ABSEN']);

    if (absenChanged || breakdownChanged || manualCleared) {
      changed = true;
      updatedCount += 1;
      return {
        ...rec,
        absenCount: nextAbsenCount,
        attendanceBreakdown: breakdown,
        syncSources: {
          ...(rec.syncSources || {}),
          ABSEN: sourceTag,
        },
        ...(nextManualFlags ? { manualFlags: nextManualFlags } : {}),
      };
    }

    return rec;
  });

  return { updatedRecords, updatedCount, changed };
}

/**
 * Parallel Leger Absence Summary (Sakit / Izin / Alpha) synchronized from Portal Absensi.
 * Prioritizes Daily Class Attendance (deduplicated by date+class) and falls back cleanly
 * to Subject Journals (deduplicated by date) if no Daily Attendance logs exist for the class.
 */
export function computeLegerAttendanceAbsenceSummary(params: {
  student: Student;
  dailyAttendances?: DailyClassAttendance[];
  jurnalMengajar?: JurnalMengajarRecord[];
  absensiMapelDetails?: AbsensiMapelDetailRecord[];
  tahunAjaran?: string;
  semester?: 'Ganjil' | 'Genap';
}): {
  hadir: number;
  dispensasi: number;
  terlambat: number;
  sakit: number;
  izin: number;
  alpha: number;
  totalDays: number;
  source: 'daily_class' | 'jurnal_mapel' | 'none';
} {
  const {
    student,
    dailyAttendances = [],
    jurnalMengajar = [],
    absensiMapelDetails = [],
    tahunAjaran = '',
    semester = 'Ganjil',
  } = params;

  const targetTa = normalizeTahunAjaran(tahunAjaran);
  const targetSem = normalizeSemester(semester);
  const sNisn = cleanDigits(student.nisn);
  const sNis = cleanDigits(student.nis);
  const sNameClean = cleanCanonical(student.nama);

  const isStudentMatch = (cand: { studentId?: string; nisn?: string; nis?: string; nama?: string }) => {
    if (cand.studentId && cand.studentId === student.id) return true;
    const cNisn = cleanDigits(cand.nisn);
    if (sNisn.length >= 4 && cNisn === sNisn) return true;
    const cNis = cleanDigits(cand.nis);
    if (sNis.length >= 3 && cNis === sNis) return true;
    const cName = cleanCanonical(cand.nama);
    return Boolean(sNameClean && cName === sNameClean);
  };

  // 1. Check Daily Class Attendance deduplicated by date
  const dailyByDate = new Map<string, DailyClassAttendance>();
  (dailyAttendances || []).forEach((d) => {
    if (!d || !Array.isArray(d.records)) return;
    if (targetTa && d.tahunAjaran && normalizeTahunAjaran(d.tahunAjaran) !== targetTa) return;
    if (targetSem && d.semester && normalizeSemester(d.semester) !== targetSem) return;
    if (!isClassMatch(d.kelas, student.kelas)) return;

    const dateKey = normalizeDateKey(d.tanggal) || d.id;
    const prev = dailyByDate.get(dateKey);
    if (!prev || (Date.parse(d.updatedAt || '') || 0) >= (Date.parse(prev.updatedAt || '') || 0)) {
      dailyByDate.set(dateKey, d);
    }
  });

  let hadir = 0;
  let dispensasi = 0;
  let terlambat = 0;
  let sakit = 0;
  let izin = 0;
  let alpha = 0;
  let totalDays = 0;

  if (dailyByDate.size > 0) {
    dailyByDate.forEach((dayLog) => {
      const rec = dayLog.records.find((r: any) =>
        isStudentMatch({ studentId: r.studentId, nisn: r.nisn, nis: r.nis, nama: r.nama })
      );
      if (!rec) return;
      totalDays += 1;
      const cat = classifyAttendanceEntry(rec.status, rec.keterangan);
      if (cat === 'H') hadir += 1;
      else if (cat === 'D') dispensasi += 1;
      else if (cat === 'T') terlambat += 1;
      else if (cat === 'S') sakit += 1;
      else if (cat === 'I') izin += 1;
      else alpha += 1;
    });
    return { hadir, dispensasi, terlambat, sakit, izin, alpha, totalDays, source: 'daily_class' };
  }

  // 2. Fallback to Jurnal Mapel details if Daily Class Attendance has 0 records for this class
  const matchingJurnals = (jurnalMengajar || []).filter((j) => {
    if (!j) return false;
    if (targetTa && j.tahunAjaran && normalizeTahunAjaran(j.tahunAjaran) !== targetTa) return false;
    if (targetSem && j.semester && normalizeSemester(j.semester) !== targetSem) return false;
    return isClassMatch(j.kelasName, student.kelas);
  });

  if (matchingJurnals.length === 0) {
    return { hadir: 0, dispensasi: 0, terlambat: 0, sakit: 0, izin: 0, alpha: 0, totalDays: 0, source: 'none' };
  }

  const jurnalIds = new Set(matchingJurnals.map((j) => j.id));
  // Deduplicate by date for day-equivalent S/I/A count (prioritizing S/I/A over H if absent during part/all of day)
  const categoryByDate = new Map<string, CanonicalAttendanceCategory>();

  (absensiMapelDetails || []).forEach((d) => {
    if (!d || !jurnalIds.has(d.jurnalId)) return;
    if (!isStudentMatch({ studentId: d.siswaId, nisn: d.nisn, nama: d.siswaNama })) return;
    const dateKey = normalizeDateKey(d.tanggal) || d.jurnalId;
    const cat = classifyAttendanceEntry(d.status, d.keterangan);
    const existing = categoryByDate.get(dateKey);
    // Priority: S / I / A overwrite H if student missed a session on that date; D/H/T stay if no absence
    if (!existing || existing === 'H') {
      categoryByDate.set(dateKey, cat);
    }
  });

  categoryByDate.forEach((cat) => {
    totalDays += 1;
    if (cat === 'H') hadir += 1;
    else if (cat === 'D') dispensasi += 1;
    else if (cat === 'T') terlambat += 1;
    else if (cat === 'S') sakit += 1;
    else if (cat === 'I') izin += 1;
    else alpha += 1;
  });

  return {
    hadir,
    dispensasi,
    terlambat,
    sakit,
    izin,
    alpha,
    totalDays,
    source: categoryByDate.size > 0 ? 'jurnal_mapel' : 'none',
  };
}
