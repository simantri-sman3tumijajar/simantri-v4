import {
  AttendanceStatusCode,
  DailyClassAttendance,
  HariMengajar,
  JadwalMengajarItem,
  JurnalMengajarRecord,
  AbsensiMapelDetailRecord,
  Student,
  ClassItem,
  SubjectItem,
  Teacher,
} from '../types';
import { cleanCanonicalClass, isClassMatch } from './classHelper';

const INDONESIAN_DAYS: Array<'Minggu' | HariMengajar> = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
];

const cleanKeyPart = (val: string): string =>
  (val || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'none';

/**
 * Returns Indonesian weekday name for a YYYY-MM-DD date string.
 */
export function getIndonesianDayName(dateStr: string): string {
  if (!dateStr) return 'Senin';
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return 'Senin';
  const dt = new Date(y, m - 1, d);
  return INDONESIAN_DAYS[dt.getDay()] || 'Senin';
}

/**
 * Deterministic ID for Daily Class Attendance (compatible with legacy YYYY-MM-DD_KELAS docs).
 */
export function buildDailyAttendanceId(tanggal: string, kelasName: string): string {
  return `${tanggal}_${kelasName.replace(/\s+/g, '_')}`;
}

/**
 * Finds existing DailyClassAttendance document for a given date + class (handles legacy & canonical formats).
 */
export function findDailyAttendanceDoc(
  dailyAttendances: DailyClassAttendance[] | undefined,
  tanggal: string,
  kelasNameOrId: string,
  classes: ClassItem[] = []
): DailyClassAttendance | undefined {
  if (!dailyAttendances || !tanggal || !kelasNameOrId) return undefined;
  const resolved = classes.find((c) => c.id === kelasNameOrId);
  const targetName = resolved ? resolved.nama : kelasNameOrId;
  const targetClean = cleanCanonicalClass(targetName);

  return dailyAttendances.find(
    (doc) =>
      doc.tanggal === tanggal &&
      (doc.kelasId === kelasNameOrId || cleanCanonicalClass(doc.kelas) === targetClean)
  );
}

/**
 * Deterministic composite ID for a Subject Teaching Journal session (prevents duplicate submissions).
 */
export function buildJurnalCompositeId(params: {
  tahunAjaran: string;
  semester: 'Ganjil' | 'Genap';
  tanggal: string;
  kelas: string;
  mapel: string;
  jamKe: string;
}): string {
  return [
    cleanKeyPart(params.tahunAjaran),
    cleanKeyPart(params.semester),
    params.tanggal,
    cleanCanonicalClass(params.kelas) || cleanKeyPart(params.kelas),
    cleanKeyPart(params.mapel),
    cleanKeyPart(params.jamKe),
  ].join('_');
}

/**
 * Finds an existing JurnalMengajarRecord matching the selected session context.
 */
export function findExistingJurnal(
  journals: JurnalMengajarRecord[] | undefined,
  params: {
    tahunAjaran: string;
    semester: 'Ganjil' | 'Genap';
    tanggal: string;
    kelasName: string;
    mapelName: string;
    jamKe: string;
  }
): JurnalMengajarRecord | undefined {
  if (!journals || journals.length === 0) return undefined;
  const compositeId = buildJurnalCompositeId({
    tahunAjaran: params.tahunAjaran,
    semester: params.semester,
    tanggal: params.tanggal,
    kelas: params.kelasName,
    mapel: params.mapelName,
    jamKe: params.jamKe,
  });

  const direct = journals.find((j) => j.id === compositeId);
  if (direct) return direct;

  const targetClass = cleanCanonicalClass(params.kelasName);
  const targetMapel = cleanKeyPart(params.mapelName);
  const targetJam = cleanKeyPart(params.jamKe);

  return journals.find(
    (j) =>
      j.tahunAjaran === params.tahunAjaran &&
      j.semester === params.semester &&
      j.tanggal === params.tanggal &&
      cleanCanonicalClass(j.kelasName) === targetClass &&
      cleanKeyPart(j.mapelName) === targetMapel &&
      cleanKeyPart(j.jamKe) === targetJam
  );
}

/**
 * Auto-calculates next pertemuanKe for a class + subject in the active semester.
 */
export function getNextPertemuanKe(
  journals: JurnalMengajarRecord[] | undefined,
  tahunAjaran: string,
  semester: 'Ganjil' | 'Genap',
  kelasName: string,
  mapelName: string
): number {
  if (!journals || journals.length === 0) return 1;
  const targetClass = cleanCanonicalClass(kelasName);
  const targetMapel = cleanKeyPart(mapelName);
  const relevant = journals.filter(
    (j) =>
      j.tahunAjaran === tahunAjaran &&
      j.semester === semester &&
      cleanCanonicalClass(j.kelasName) === targetClass &&
      cleanKeyPart(j.mapelName) === targetMapel
  );
  if (relevant.length === 0) return 1;
  const maxP = Math.max(...relevant.map((j) => Number(j.pertemuanKe) || 0));
  return maxP + 1;
}

export interface DailyCrossCheckInfo {
  status: AttendanceStatusCode;
  label: string;
  keterangan?: string;
  recordedBy: string;
  peranPenginput?: string;
}

const STATUS_LABELS: Record<AttendanceStatusCode, string> = {
  H: 'Hadir',
  S: 'Sakit',
  I: 'Izin',
  A: 'Alpha',
  T: 'Terlambat',
  D: 'Dispensasi',
};

/**
 * Smart Cross-Check: reads dailyAttendances for the same date + class to inform Subject Teachers
 * if a student was already reported Sick/Excused/Alpha/Late by Wali Kelas or Guru BK.
 */
export function getDailyCrossCheckForStudent(
  dailyDoc: DailyClassAttendance | undefined,
  studentId: string
): DailyCrossCheckInfo | null {
  if (!dailyDoc || !dailyDoc.records) return null;
  const rec = dailyDoc.records.find((r) => r.studentId === studentId);
  if (!rec) return null;
  return {
    status: rec.status,
    label: STATUS_LABELS[rec.status] || rec.status,
    keterangan: rec.keterangan,
    recordedBy: dailyDoc.recordedBy,
    peranPenginput: dailyDoc.peranPenginput,
  };
}

export interface StudentSemesterRecapRow {
  student: Student;
  totalPertemuan: number;
  ada: number; // ✓ Ada di kelas (H / legacy T)
  tidakAda: number; // ✗ Tidak ada di kelas (A / legacy S, I)
  h: number;
  s: number;
  i: number;
  a: number;
  t: number;
  persentase: number; // ada / TotalPertemuan * 100
  statusKategori: 'baik' | 'peringatan' | 'kritis';
}

/**
 * Computes 1-semester attendance recap per student for a specific Subject + Class.
 */
export function computeSubjectSemesterRecap(params: {
  students: Student[];
  journals: JurnalMengajarRecord[];
  details: AbsensiMapelDetailRecord[];
  tahunAjaran: string;
  semester: 'Ganjil' | 'Genap';
  kelasName: string;
  mapelName: string;
  ownerGuruId?: string;
  ownerGuruName?: string;
}): {
  rows: StudentSemesterRecapRow[];
  totalPertemuan: number;
  rataRataKehadiran: number;
} {
  const targetClass = cleanCanonicalClass(params.kelasName);
  const targetMapel = cleanKeyPart(params.mapelName);

  const matchingJournals = (params.journals || []).filter((j) => {
    const baseMatch =
      j.tahunAjaran === params.tahunAjaran &&
      j.semester === params.semester &&
      cleanCanonicalClass(j.kelasName) === targetClass &&
      cleanKeyPart(j.mapelName) === targetMapel;
    if (!baseMatch) return false;
    if (!params.ownerGuruId && !params.ownerGuruName) return true;
    if (params.ownerGuruId && j.guruId === params.ownerGuruId) return true;
    if (
      (!j.guruId || j.guruId === 'guru') &&
      params.ownerGuruName &&
      cleanKeyPart(j.guruName) === cleanKeyPart(params.ownerGuruName)
    ) {
      return true;
    }
    return false;
  });

  const journalIds = new Set(matchingJournals.map((j) => j.id));
  const totalPertemuan = matchingJournals.length;

  const classStudents = [...(params.students || [])]
    .filter((s) => isClassMatch(s.kelas, params.kelasName))
    .sort((a, b) => (a.noUrut || 999) - (b.noUrut || 999) || a.nama.localeCompare(b.nama, 'id'));

  const countsMap = new Map<string, { h: number; s: number; i: number; a: number; t: number; count: number }>();
  classStudents.forEach((st) => {
    countsMap.set(st.id, { h: 0, s: 0, i: 0, a: 0, t: 0, count: 0 });
  });

  (params.details || []).forEach((d) => {
    if (!journalIds.has(d.jurnalId)) return;
    const bucket = countsMap.get(d.siswaId);
    if (!bucket) return;
    bucket.count += 1;
    if (d.status === 'H') bucket.h += 1;
    else if (d.status === 'S') bucket.s += 1;
    else if (d.status === 'I') bucket.i += 1;
    else if (d.status === 'A') bucket.a += 1;
    else if (d.status === 'T') bucket.t += 1;
  });

  const rows: StudentSemesterRecapRow[] = classStudents.map((student) => {
    const c = countsMap.get(student.id) || { h: 0, s: 0, i: 0, a: 0, t: 0, count: 0 };
    const denom = c.count > 0 ? c.count : totalPertemuan;
    const ada = c.h + c.t;
    const tidakAda = c.a + c.s + c.i;
    const persentase = denom > 0 ? Math.round((ada / denom) * 1000) / 10 : 100;
    const statusKategori: 'baik' | 'peringatan' | 'kritis' =
      persentase >= 85 ? 'baik' : persentase >= 75 ? 'peringatan' : 'kritis';

    return {
      student,
      totalPertemuan: denom,
      ada,
      tidakAda,
      h: c.h,
      s: c.s,
      i: c.i,
      a: c.a,
      t: c.t,
      persentase,
      statusKategori,
    };
  });

  const rataRataKehadiran =
    rows.length > 0 && totalPertemuan > 0
      ? Math.round((rows.reduce((acc, r) => acc + r.persentase, 0) / rows.length) * 10) / 10
      : 0;

  return {
    rows,
    totalPertemuan,
    rataRataKehadiran,
  };
}

/**
 * Generates an initial teaching schedule template item safely from current teacher/subject/class.
 */
export function buildScheduleId(params: {
  guruId: string;
  mapelId: string;
  kelasId: string;
  hari: HariMengajar;
  jamKe: string;
}): string {
  return [
    'jdw',
    cleanKeyPart(params.guruId),
    cleanKeyPart(params.mapelId),
    cleanKeyPart(params.kelasId),
    cleanKeyPart(params.hari),
    cleanKeyPart(params.jamKe),
  ].join('_');
}

export function filterSchedulesForTeacherAndDay(
  schedules: JadwalMengajarItem[] | undefined,
  user: Teacher | null | undefined,
  dayName: string,
  subjects: SubjectItem[] = [],
  classes: ClassItem[] = []
): JadwalMengajarItem[] {
  if (!schedules || schedules.length === 0 || !user) return [];
  const isAdminOrKepsek =
    user.role === 'admin' ||
    user.role === 'operator' ||
    user.role === 'kepala_sekolah' ||
    user.isAdmin ||
    user.isOperator ||
    user.isKepalaSekolah;

  return schedules
    .filter((j) => {
      const sameDay = j.hari.toLowerCase() === dayName.toLowerCase();
      if (!sameDay) return false;
      if (isAdminOrKepsek) return true;
      return j.guruId === user.id || cleanKeyPart(j.guruName) === cleanKeyPart(user.nama);
    })
    .map((j) => {
      const sbj = subjects.find((s) => s.id === j.mapelId);
      const cls = classes.find((c) => c.id === j.kelasId);
      return {
        ...j,
        mapelName: sbj?.nama || j.mapelName,
        kelasName: cls?.nama || j.kelasName,
      };
    })
    .sort((a, b) => a.jamKe.localeCompare(b.jamKe, 'id', { numeric: true }));
}

// ============================================================================
// DETAILED DAILY & SUBJECT ATTENDANCE REPORTS ("HARI INI & JAM INI")
// ============================================================================

export interface DailyAbsentStudentEntry {
  studentId: string;
  nama: string;
  nisn: string;
  kelas: string;
  status: AttendanceStatusCode;
  statusLabel: string;
  alasan: string;
}

export interface DailyDetailedClassReport {
  kelasId: string;
  kelasNama: string;
  waliKelas: string;
  hasRecorded: boolean;
  recordedBy: string;
  peranPenginput: string;
  updatedAt: string;
  totalSiswa: number;
  hadirCount: number;
  terlambatCount: number;
  sakitCount: number;
  izinCount: number;
  alphaCount: number;
  tidakHadirCount: number;
  absentStudents: DailyAbsentStudentEntry[];
}

export interface DailyDetailedReportSummary {
  classReports: DailyDetailedClassReport[];
  flatAbsentStudents: Array<DailyAbsentStudentEntry & { recordedBy: string }>;
  totalSiswa: number;
  totalHadir: number;
  totalSakit: number;
  totalIzin: number;
  totalAlpha: number;
  totalTerlambat: number;
  totalTidakHadir: number;
  recordedClassesCount: number;
  totalClassesCount: number;
}

const ABSENCE_SORT_ORDER: Record<string, number> = {
  A: 1,
  S: 2,
  I: 3,
  D: 4,
  T: 5,
  H: 6,
};

export function buildDailyDetailedAbsenceReports(params: {
  dailyAttendances: DailyClassAttendance[] | undefined;
  classes: ClassItem[];
  students: Student[];
  tanggal: string;
}): DailyDetailedReportSummary {
  const { dailyAttendances, classes, students, tanggal } = params;
  const sortedClasses = [...(classes || [])].sort((a, b) =>
    a.nama.localeCompare(b.nama, 'id', { numeric: true })
  );

  let totalSiswa = 0;
  let totalHadir = 0;
  let totalSakit = 0;
  let totalIzin = 0;
  let totalAlpha = 0;
  let totalTerlambat = 0;
  let totalTidakHadir = 0;
  let recordedClassesCount = 0;

  const flatAbsentStudents: Array<DailyAbsentStudentEntry & { recordedBy: string }> = [];

  const classReports: DailyDetailedClassReport[] = sortedClasses.map((cls) => {
    const classStudents = (students || []).filter((s) => isClassMatch(s.kelas, cls.nama));
    const doc = findDailyAttendanceDoc(dailyAttendances, tanggal, cls.nama, sortedClasses);

    let h = 0;
    let s = 0;
    let i = 0;
    let a = 0;
    let t = 0;
    const absentStudents: DailyAbsentStudentEntry[] = [];

    if (doc && Array.isArray(doc.records)) {
      recordedClassesCount += 1;
      doc.records.forEach((rec) => {
        if (rec.status === 'H') {
          h += 1;
        } else {
          if (rec.status === 'S') s += 1;
          else if (rec.status === 'I') i += 1;
          else if (rec.status === 'A') a += 1;
          else if (rec.status === 'T') t += 1;

          const matchedSt = classStudents.find((st) => st.id === rec.studentId);
          const statusLabel = STATUS_LABELS[rec.status] || rec.status;
          const entry: DailyAbsentStudentEntry = {
            studentId: rec.studentId,
            nama: matchedSt?.nama || rec.nama || 'Siswa',
            nisn: matchedSt?.nisn || rec.nisn || '-',
            kelas: cls.nama,
            status: rec.status,
            statusLabel,
            alasan: rec.keterangan?.trim() || `${statusLabel} (${rec.status === 'A' ? 'Tanpa keterangan tertulis' : 'Tercatat harian'})`,
          };
          absentStudents.push(entry);
          flatAbsentStudents.push({
            ...entry,
            recordedBy: doc.updatedBy || doc.recordedBy || 'Petugas',
          });
        }
      });
    }

    absentStudents.sort(
      (x, y) =>
        (ABSENCE_SORT_ORDER[x.status] || 9) - (ABSENCE_SORT_ORDER[y.status] || 9) ||
        x.nama.localeCompare(y.nama, 'id')
    );

    const tidakHadir = s + i + a;
    const classTotal = classStudents.length || (doc?.records?.length ?? 0);

    totalSiswa += classTotal;
    totalHadir += h;
    totalSakit += s;
    totalIzin += i;
    totalAlpha += a;
    totalTerlambat += t;
    totalTidakHadir += tidakHadir;

    return {
      kelasId: cls.id,
      kelasNama: cls.nama,
      waliKelas: cls.waliKelas || '-',
      hasRecorded: Boolean(doc),
      recordedBy: doc?.updatedBy || doc?.recordedBy || '-',
      peranPenginput: doc?.peranPenginput || '-',
      updatedAt: doc?.updatedAt || '',
      totalSiswa: classTotal,
      hadirCount: h,
      terlambatCount: t,
      sakitCount: s,
      izinCount: i,
      alphaCount: a,
      tidakHadirCount: tidakHadir,
      absentStudents,
    };
  });

  flatAbsentStudents.sort(
    (x, y) =>
      x.kelas.localeCompare(y.kelas, 'id', { numeric: true }) ||
      (ABSENCE_SORT_ORDER[x.status] || 9) - (ABSENCE_SORT_ORDER[y.status] || 9) ||
      x.nama.localeCompare(y.nama, 'id')
  );

  return {
    classReports,
    flatAbsentStudents,
    totalSiswa,
    totalHadir,
    totalSakit,
    totalIzin,
    totalAlpha,
    totalTerlambat,
    totalTidakHadir,
    recordedClassesCount,
    totalClassesCount: sortedClasses.length,
  };
}

export interface SubjectAbsentStudentEntry {
  studentId: string;
  nama: string;
  nisn: string;
  status: AttendanceStatusCode;
  statusLabel: string;
  alasanSubject?: string;
  dailyCrossCheckStatus?: AttendanceStatusCode;
  dailyCrossCheckReason?: string;
  resolvedReason: string;
}

export interface SubjectSessionDetailedReport {
  jurnalId: string;
  tanggal: string;
  hari: string;
  jamKe: string;
  pertemuanKe: number;
  kelasName: string;
  mapelName: string;
  guruId: string;
  guruName: string;
  materiPokok: string;
  catatanKhusus?: string;
  statusValidasiGuru: string;
  totalSiswa: number;
  hadirCount: number;
  tidakHadirCount: number;
  absentStudents: SubjectAbsentStudentEntry[];
  updatedAt: string;
}

function parseJamNumbers(jamKe: string): number[] {
  const matches = (jamKe || '').match(/\d+/g);
  if (!matches) return [];
  const nums = matches.map((n) => parseInt(n, 10)).filter((n) => !isNaN(n));
  if (nums.length === 2 && nums[1] >= nums[0] && nums[1] - nums[0] <= 10) {
    const expanded: number[] = [];
    for (let k = nums[0]; k <= nums[1]; k++) expanded.push(k);
    return expanded;
  }
  return nums;
}

export function doesJamKeMatch(sessionJamKe: string, filterJamKe: string): boolean {
  if (!filterJamKe || filterJamKe === 'ALL') return true;
  if (cleanKeyPart(sessionJamKe) === cleanKeyPart(filterJamKe)) return true;
  const sessionNums = parseJamNumbers(sessionJamKe);
  const filterNums = parseJamNumbers(filterJamKe);
  if (sessionNums.length === 0 || filterNums.length === 0) return false;
  return filterNums.some((fn) => sessionNums.includes(fn));
}

export function detectCurrentSchoolHourSlot(now: Date = new Date()): number | null {
  const mins = now.getHours() * 60 + now.getMinutes();
  // Standar jam pelajaran SMA Indonesia (07:00 - 15:45)
  if (mins >= 420 && mins < 465) return 1;
  if (mins >= 465 && mins < 510) return 2;
  if (mins >= 510 && mins < 555) return 3;
  if (mins >= 555 && mins < 615) return 4;
  if (mins >= 615 && mins < 660) return 5;
  if (mins >= 660 && mins < 705) return 6;
  if (mins >= 705 && mins < 765) return 7;
  if (mins >= 765 && mins < 810) return 8;
  if (mins >= 810 && mins < 855) return 9;
  if (mins >= 855 && mins <= 945) return 10;
  return null;
}

export function buildSubjectJournalDetailedReports(params: {
  journals: JurnalMengajarRecord[] | undefined;
  details: AbsensiMapelDetailRecord[] | undefined;
  dailyAttendances: DailyClassAttendance[] | undefined;
  students: Student[];
  classes: ClassItem[];
  tanggal: string;
  jamKeFilter?: string;
  kelasFilter?: string;
  mapelFilter?: string;
  ownerGuruId?: string;
  ownerGuruName?: string;
  includeAllTeachers?: boolean;
  allowedClassNamesSet?: Set<string>;
}): SubjectSessionDetailedReport[] {
  const {
    journals,
    details,
    dailyAttendances,
    students,
    classes,
    tanggal,
    jamKeFilter = 'ALL',
    kelasFilter = 'ALL',
    mapelFilter = 'ALL',
    ownerGuruId,
    ownerGuruName,
    includeAllTeachers = false,
    allowedClassNamesSet,
  } = params;

  const filtered = (journals || []).filter((j) => {
    if (j.tanggal !== tanggal) return false;
    if (!includeAllTeachers) {
      const idMatch = ownerGuruId && j.guruId === ownerGuruId;
      const nameMatch =
        (!j.guruId || j.guruId === 'guru') &&
        ownerGuruName &&
        cleanKeyPart(j.guruName) === cleanKeyPart(ownerGuruName);
      if (!idMatch && !nameMatch) return false;
    }
    if (allowedClassNamesSet && !allowedClassNamesSet.has(cleanCanonicalClass(j.kelasName))) {
      return false;
    }
    if (kelasFilter !== 'ALL' && !isClassMatch(j.kelasName, kelasFilter)) {
      return false;
    }
    if (mapelFilter !== 'ALL' && j.mapelName.toLowerCase() !== mapelFilter.toLowerCase()) {
      return false;
    }
    if (jamKeFilter !== 'ALL' && !doesJamKeMatch(j.jamKe, jamKeFilter)) {
      return false;
    }
    return true;
  });

  return filtered
    .map((j) => {
      const sessionDetails = (details || []).filter((d) => d.jurnalId === j.id);
      const dailyDoc = findDailyAttendanceDoc(dailyAttendances, tanggal, j.kelasName, classes);
      const classRoster = (students || []).filter((st) => isClassMatch(st.kelas, j.kelasName));

      let hadirCount = 0;
      let tidakHadirCount = 0;
      const absentStudents: SubjectAbsentStudentEntry[] = [];

      if (sessionDetails.length > 0) {
        sessionDetails.forEach((d) => {
          if (d.status === 'H' || d.status === 'T') {
            hadirCount += 1;
          } else {
            tidakHadirCount += 1;
            const st = classRoster.find((s) => s.id === d.siswaId);
            const crossCheck = getDailyCrossCheckForStudent(dailyDoc, d.siswaId);
            const effectiveStatus: AttendanceStatusCode =
              d.status === 'A' && crossCheck && (crossCheck.status === 'S' || crossCheck.status === 'I')
                ? crossCheck.status
                : d.status;
            const effectiveLabel = STATUS_LABELS[effectiveStatus] || effectiveStatus;
            const alasanSubject = d.keterangan?.trim() || undefined;
            const dailyReasonText = crossCheck && crossCheck.status !== 'H'
              ? `Harian: ${crossCheck.label}${crossCheck.keterangan ? ` (${crossCheck.keterangan})` : ''}`
              : undefined;

            const resolvedReason =
              alasanSubject ||
              dailyReasonText ||
              'Tidak ada di kelas / Tanpa Keterangan';

            absentStudents.push({
              studentId: d.siswaId,
              nama: st?.nama || d.siswaNama || 'Siswa',
              nisn: st?.nisn || d.nisn || '-',
              status: effectiveStatus,
              statusLabel: effectiveLabel,
              alasanSubject,
              dailyCrossCheckStatus: crossCheck?.status,
              dailyCrossCheckReason: crossCheck?.keterangan,
              resolvedReason,
            });
          }
        });
      } else {
        hadirCount = (j.jumlahHadir ?? 0) + (j.jumlahTerlambat ?? 0);
        tidakHadirCount = (j.jumlahAlpha ?? 0) + (j.jumlahSakit ?? 0) + (j.jumlahIzin ?? 0);
      }

      absentStudents.sort((a, b) => a.nama.localeCompare(b.nama, 'id'));

      return {
        jurnalId: j.id,
        tanggal: j.tanggal,
        hari: j.hari,
        jamKe: j.jamKe,
        pertemuanKe: j.pertemuanKe,
        kelasName: j.kelasName,
        mapelName: j.mapelName,
        guruId: j.guruId,
        guruName: j.guruName,
        materiPokok: j.materiPokok,
        catatanKhusus: j.catatanKhusus,
        statusValidasiGuru: j.statusValidasiGuru,
        totalSiswa: j.totalSiswa || classRoster.length || hadirCount + tidakHadirCount,
        hadirCount,
        tidakHadirCount,
        absentStudents,
        updatedAt: j.updatedAt,
      };
    })
    .sort((a, b) => {
      const aNums = parseJamNumbers(a.jamKe);
      const bNums = parseJamNumbers(b.jamKe);
      const aStart = aNums[0] ?? 999;
      const bStart = bNums[0] ?? 999;
      if (aStart !== bStart) return aStart - bStart;
      return a.kelasName.localeCompare(b.kelasName, 'id', { numeric: true });
    });
}
