import {
  Teacher,
  ClassItem,
  SubjectItem,
  JadwalMengajarItem,
  Student,
} from '../types';
import { cleanCanonicalClass, isClassMatch } from './classHelper';
import { normalizeTeacherSubjectList } from './subjectNormalization';

export interface UserAttendanceCapabilities {
  isAdminOrOperator: boolean;
  isKepalaSekolah: boolean;
  isTimKesiswaan: boolean;
  isGuruBK: boolean;
  isWaliKelas: boolean;
  isGuruMapel: boolean;
  canAccessDailyAttendance: boolean;
  canEditDailyAttendance: boolean;
  canAccessSubjectJournal: boolean;
  canViewAllClassesDaily: boolean;
  canViewAllDailyReports: boolean;
  waliKelasResolved: ClassItem | null;
  kelasBinaanResolved: ClassItem[];
  activeRoleBadges: string[];
  primaryDailyRole: 'admin' | 'kepala_sekolah' | 'kesiswaan' | 'guru_bk' | 'wali_kelas';
}

const cleanCanonicalStr = (val?: string | null): string =>
  (val || '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function resolveClassItem(
  ref: string | null | undefined,
  classes: ClassItem[]
): ClassItem | null {
  if (!ref || !classes || classes.length === 0) return null;
  const byId = classes.find((c) => c.id === ref);
  if (byId) return byId;
  const targetClean = cleanCanonicalClass(ref);
  if (!targetClean) return null;
  return classes.find((c) => cleanCanonicalClass(c.nama) === targetClean) || null;
}

export function resolveSubjectItem(
  ref: string | null | undefined,
  subjects: SubjectItem[]
): SubjectItem | null {
  if (!ref || !subjects || subjects.length === 0) return null;
  const byId = subjects.find((s) => s.id === ref);
  if (byId) return byId;
  const targetClean = cleanCanonicalStr(ref);
  if (!targetClean) return null;
  return (
    subjects.find(
      (s) =>
        cleanCanonicalStr(s.nama) === targetClean ||
        cleanCanonicalStr(s.kode) === targetClean
    ) || null
  );
}

/**
 * Evaluates full multi-role attendance & teaching journal capabilities for any teacher/user.
 * Fully backward-compatible with legacy SiMantri accounts (using flags, roles[], and ClassItem.waliKelas).
 */
export function getUserAttendanceCapabilities(
  user: Teacher | null | undefined,
  classes: ClassItem[] = [],
  subjects: SubjectItem[] = [],
  jadwalMengajar: JadwalMengajarItem[] = []
): UserAttendanceCapabilities {
  if (!user) {
    return {
      isAdminOrOperator: false,
      isKepalaSekolah: false,
      isTimKesiswaan: false,
      isGuruBK: false,
      isWaliKelas: false,
      isGuruMapel: false,
      canAccessDailyAttendance: false,
      canEditDailyAttendance: false,
      canAccessSubjectJournal: false,
      canViewAllClassesDaily: false,
      canViewAllDailyReports: false,
      waliKelasResolved: null,
      kelasBinaanResolved: [],
      activeRoleBadges: [],
      primaryDailyRole: 'wali_kelas',
    };
  }

  const rolesArr = Array.isArray(user.roles) ? user.roles : [];

  const isAdminOrOperator = Boolean(
    user.role === 'admin' ||
      user.role === 'operator' ||
      user.isAdmin ||
      user.isOperator ||
      rolesArr.includes('admin') ||
      rolesArr.includes('operator')
  );

  const isKepalaSekolah = Boolean(
    user.role === 'kepala_sekolah' ||
      user.isKepalaSekolah ||
      rolesArr.includes('kepala_sekolah')
  );

  const isTimKesiswaan = Boolean(
    user.role === 'kesiswaan' ||
      user.isTimKesiswaan ||
      rolesArr.includes('kesiswaan')
  );

  const isGuruBK = Boolean(
    user.isGuruBK ||
      rolesArr.includes('bk') ||
      rolesArr.includes('guru_bk')
  );

  // Resolve Wali Kelas either from user.waliKelasId, user.waliKelasName, or ClassItem.waliKelas matching user.nama
  let waliKelasResolved: ClassItem | null =
    resolveClassItem(user.waliKelasId, classes) ||
    resolveClassItem(user.waliKelasName, classes);

  if (!waliKelasResolved && user.nama) {
    const teacherNameLower = user.nama.trim().toLowerCase();
    waliKelasResolved =
      classes.find(
        (c) => (c.waliKelas || '').trim().toLowerCase() === teacherNameLower
      ) || null;
  }

  const isWaliKelas = Boolean(
    user.isWaliKelas ||
      rolesArr.includes('wali_kelas') ||
      waliKelasResolved !== null
  );

  // Resolve Kelas Binaan BK
  const binaanSet = new Map<string, ClassItem>();
  if (Array.isArray(user.kelasBinaanIds)) {
    user.kelasBinaanIds.forEach((ref) => {
      const cls = resolveClassItem(ref, classes);
      if (cls) binaanSet.set(cls.id, cls);
    });
  }
  const kelasBinaanResolved = Array.from(binaanSet.values());

  // Determine if Guru Mapel (explicit flag, role, subjects assigned, mataPelajaran list, or jadwalMengajar)
  const hasExplicitMapel =
    (Array.isArray(user.mataPelajaran) && user.mataPelajaran.length > 0) ||
    (Array.isArray(user.mapelIds) && user.mapelIds.length > 0);
  const hasSubjectAssignments = subjects.some(
    (s) =>
      s.guruPengampu?.some(
        (g) => g === user.id || g.toLowerCase() === user.nama?.toLowerCase()
      ) ||
      s.guruAssignments?.some((ga) => ga.teacherId === user.id)
  );
  const hasJadwal = jadwalMengajar.some((j) => j.guruId === user.id);

  const isGuruMapel = Boolean(
    user.isGuruMapel ||
      rolesArr.includes('guru') ||
      rolesArr.includes('guru_mapel') ||
      user.role === 'guru' ||
      hasExplicitMapel ||
      hasSubjectAssignments ||
      hasJadwal
  );

  const canViewAllClassesDaily = Boolean(
    isAdminOrOperator || isKepalaSekolah || isTimKesiswaan
  );

  // Seluruh laporan absensi harian mengalir penuh ke Guru BK, Tim Kesiswaan, Admin/Operator, dan Kepala Sekolah.
  const canViewAllDailyReports = Boolean(
    canViewAllClassesDaily || isGuruBK
  );

  // Guru BK with no specific kelasBinaanIds assigned still gets fallback to all classes in BK mode so they are never locked out, unless specific classes were configured.
  const canAccessDailyAttendance = Boolean(
    canViewAllClassesDaily || isWaliKelas || isGuruBK
  );

  const canEditDailyAttendance = Boolean(
    isAdminOrOperator || isTimKesiswaan || isWaliKelas || isGuruBK
  );

  const canAccessSubjectJournal = Boolean(
    isAdminOrOperator || isKepalaSekolah || isGuruMapel
  );

  const activeRoleBadges: string[] = [];
  if (isAdminOrOperator) activeRoleBadges.push(user.role === 'operator' ? 'Operator' : 'Admin');
  if (isKepalaSekolah) activeRoleBadges.push('Kepala Sekolah');
  if (isTimKesiswaan) activeRoleBadges.push('Tim Kesiswaan');
  if (isGuruBK) activeRoleBadges.push('Guru BK');
  if (isWaliKelas) {
    activeRoleBadges.push(
      waliKelasResolved ? `Wali Kelas ${waliKelasResolved.nama}` : 'Wali Kelas'
    );
  }
  if (isGuruMapel && !isAdminOrOperator && !isKepalaSekolah) {
    activeRoleBadges.push('Guru Mata Pelajaran');
  }

  const primaryDailyRole: UserAttendanceCapabilities['primaryDailyRole'] =
    isAdminOrOperator
      ? 'admin'
      : isKepalaSekolah
      ? 'kepala_sekolah'
      : isTimKesiswaan
      ? 'kesiswaan'
      : isGuruBK && !isWaliKelas
      ? 'guru_bk'
      : isWaliKelas
      ? 'wali_kelas'
      : 'guru_bk';

  return {
    isAdminOrOperator,
    isKepalaSekolah,
    isTimKesiswaan,
    isGuruBK,
    isWaliKelas,
    isGuruMapel,
    canAccessDailyAttendance,
    canEditDailyAttendance,
    canAccessSubjectJournal,
    canViewAllClassesDaily,
    canViewAllDailyReports,
    waliKelasResolved,
    kelasBinaanResolved,
    activeRoleBadges,
    primaryDailyRole,
  };
}

/**
 * Returns the exact list of ClassItems accessible for Daily Attendance (Absensi Harian & Pantauan BK).
 */
export function getAccessibleDailyClasses(
  user: Teacher | null | undefined,
  classes: ClassItem[],
  students: Student[] = []
): ClassItem[] {
  const allClasses: ClassItem[] = [...(classes || [])];
  // Include any class names present on students if classes master list is missing one
  const existingCanonical = new Set(allClasses.map((c) => cleanCanonicalClass(c.nama)));
  students.forEach((st) => {
    if (st.kelas) {
      const cClean = cleanCanonicalClass(st.kelas);
      if (cClean && !existingCanonical.has(cClean)) {
        existingCanonical.add(cClean);
        allClasses.push({
          id: `cls-auto-${cClean}`,
          nama: st.kelas,
          fase: st.kelas.startsWith('X.') || st.kelas.startsWith('X-') || st.kelas === 'X' ? 'Fase E' : 'Fase F',
          waliKelas: '-',
          totalSiswa: 0,
        });
      }
    }
  });

  const sortedAll = [...allClasses].sort((a, b) =>
    a.nama.localeCompare(b.nama, 'id', { numeric: true })
  );

  if (!user) return [];
  const caps = getUserAttendanceCapabilities(user, sortedAll);

  if (caps.canViewAllClassesDaily) {
    return sortedAll;
  }

  const allowedMap = new Map<string, ClassItem>();
  if (caps.waliKelasResolved) {
    allowedMap.set(caps.waliKelasResolved.id, caps.waliKelasResolved);
  }
  if (caps.isGuruBK) {
    if (caps.kelasBinaanResolved.length > 0) {
      caps.kelasBinaanResolved.forEach((cls) => allowedMap.set(cls.id, cls));
    } else if (allowedMap.size === 0) {
      // Fallback for legacy Guru BK account before kelasBinaanIds are assigned
      return sortedAll;
    }
  }

  return Array.from(allowedMap.values()).sort((a, b) =>
    a.nama.localeCompare(b.nama, 'id', { numeric: true })
  );
}

/**
 * Returns classes whose Daily Attendance Reports are visible to the user:
 * - Admin/Operator, Kepala Sekolah, Tim Kesiswaan, & Guru BK -> ALL school classes
 * - Wali Kelas (merangkap guru mapel) -> strictly their own homeroom class
 */
export function getAccessibleDailyReportClasses(
  user: Teacher | null | undefined,
  classes: ClassItem[],
  students: Student[] = []
): ClassItem[] {
  if (!user) return [];
  const allClasses: ClassItem[] = [...(classes || [])];
  const existingCanonical = new Set(allClasses.map((c) => cleanCanonicalClass(c.nama)));
  students.forEach((st) => {
    if (st.kelas) {
      const cClean = cleanCanonicalClass(st.kelas);
      if (cClean && !existingCanonical.has(cClean)) {
        existingCanonical.add(cClean);
        allClasses.push({
          id: `cls-auto-${cClean}`,
          nama: st.kelas,
          fase: st.kelas.startsWith('X.') || st.kelas.startsWith('X-') || st.kelas === 'X' ? 'Fase E' : 'Fase F',
          waliKelas: '-',
          totalSiswa: 0,
        });
      }
    }
  });

  const sortedAll = [...allClasses].sort((a, b) =>
    a.nama.localeCompare(b.nama, 'id', { numeric: true })
  );

  const caps = getUserAttendanceCapabilities(user, sortedAll);
  if (caps.canViewAllDailyReports) {
    return sortedAll;
  }
  if (caps.isWaliKelas && caps.waliKelasResolved) {
    return [caps.waliKelasResolved];
  }
  return [];
}

/**
 * Strict ownership check for Guru Mapel journals/reports:
 * Ensures subject attendance reports & recaps are strictly isolated per teacher unless Admin/Kepsek.
 */
export function isJournalOwnedByTeacher(
  jurnal: { guruId?: string; guruName?: string } | null | undefined,
  user: Teacher | null | undefined
): boolean {
  if (!jurnal || !user) return false;
  if (jurnal.guruId && user.id && jurnal.guruId === user.id) {
    return true;
  }
  if (
    (!jurnal.guruId || jurnal.guruId === 'guru') &&
    jurnal.guruName &&
    user.nama &&
    cleanCanonicalStr(jurnal.guruName) === cleanCanonicalStr(user.nama)
  ) {
    return true;
  }
  return false;
}

/**
 * Checks if user is authorized to save/edit daily attendance for a specific class.
 */
export function canEditDailyClassAttendance(
  user: Teacher | null | undefined,
  targetClassNameOrId: string,
  classes: ClassItem[]
): boolean {
  if (!user || !targetClassNameOrId) return false;
  const caps = getUserAttendanceCapabilities(user, classes);
  if (!caps.canEditDailyAttendance) return false;
  if (caps.canViewAllClassesDaily) return true;

  const accessible = getAccessibleDailyClasses(user, classes);
  return accessible.some(
    (c) => c.id === targetClassNameOrId || isClassMatch(c.nama, targetClassNameOrId)
  );
}

/**
 * Resolves the subjects and teaching classes a teacher can pick in Subject Attendance & Teaching Journal.
 */
export function getAccessibleSubjectsForTeacher(
  user: Teacher | null | undefined,
  subjects: SubjectItem[],
  jadwalMengajar: JadwalMengajarItem[] = []
): SubjectItem[] {
  if (!user) return [];
  const caps = getUserAttendanceCapabilities(user, [], subjects, jadwalMengajar);
  if (caps.isAdminOrOperator || caps.isKepalaSekolah) {
    return [...subjects].sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
  }

  const normalizedNames = normalizeTeacherSubjectList(user.mataPelajaran || [], subjects).map(cleanCanonicalStr);
  const mapelIdSet = new Set(user.mapelIds || []);
  const jadwalMapelIds = new Set(
    jadwalMengajar.filter((j) => j.guruId === user.id).map((j) => j.mapelId)
  );
  const jadwalMapelNames = new Set(
    jadwalMengajar.filter((j) => j.guruId === user.id).map((j) => cleanCanonicalStr(j.mapelName))
  );

  const matched = subjects.filter((sbj) => {
    if (mapelIdSet.has(sbj.id) || jadwalMapelIds.has(sbj.id)) return true;
    const sClean = cleanCanonicalStr(sbj.nama);
    if (normalizedNames.includes(sClean) || jadwalMapelNames.has(sClean)) return true;
    if (sbj.guruAssignments?.some((ga) => ga.teacherId === user.id)) return true;
    if (
      sbj.guruPengampu?.some(
        (g) => g === user.id || cleanCanonicalStr(g) === cleanCanonicalStr(user.nama)
      )
    ) {
      return true;
    }
    return false;
  });

  // Fallback if guru has subject names in user.mataPelajaran not yet registered in subjects master
  const result = [...matched];
  (user.mataPelajaran || []).forEach((name, idx) => {
    const clean = cleanCanonicalStr(name);
    if (clean && !result.some((s) => cleanCanonicalStr(s.nama) === clean)) {
      result.push({
        id: user.mapelIds?.[idx] || `sbj-user-${clean}`,
        kode: name.slice(0, 4).toUpperCase(),
        nama: name,
        kktp: 75,
      });
    }
  });

  return result.sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
}

export function getAccessibleClassesForSubject(
  user: Teacher | null | undefined,
  subject: SubjectItem | null | undefined,
  allClasses: ClassItem[],
  jadwalMengajar: JadwalMengajarItem[] = []
): ClassItem[] {
  const sortedClasses = [...(allClasses || [])].sort((a, b) =>
    a.nama.localeCompare(b.nama, 'id', { numeric: true })
  );
  if (!user) return [];
  const caps = getUserAttendanceCapabilities(user, sortedClasses, [], jadwalMengajar);
  if (caps.isAdminOrOperator || caps.isKepalaSekolah) {
    return sortedClasses;
  }

  if (!subject) return sortedClasses;

  const allowedNames = new Set<string>();
  // 1. From TeacherSubjectAssignment inside SubjectItem
  const teacherAssign = subject.guruAssignments?.find(
    (ga) =>
      ga.teacherId === user.id ||
      cleanCanonicalStr(ga.teacherName) === cleanCanonicalStr(user.nama)
  );
  if (teacherAssign?.kelasAjar && teacherAssign.kelasAjar.length > 0) {
    teacherAssign.kelasAjar.forEach((k) => allowedNames.add(cleanCanonicalClass(k)));
  }

  // 2. From JadwalMengajar
  jadwalMengajar
    .filter(
      (j) =>
        j.guruId === user.id &&
        (j.mapelId === subject.id ||
          cleanCanonicalStr(j.mapelName) === cleanCanonicalStr(subject.nama))
    )
    .forEach((j) => allowedNames.add(cleanCanonicalClass(j.kelasName)));

  // 3. Fallback to SubjectItem.kelasAjar if no teacher-specific assignment exists
  if (allowedNames.size === 0 && subject.kelasAjar && subject.kelasAjar.length > 0) {
    subject.kelasAjar.forEach((k) => allowedNames.add(cleanCanonicalClass(k)));
  }

  if (allowedNames.size === 0) {
    return sortedClasses;
  }

  const filtered = sortedClasses.filter((c) =>
    allowedNames.has(cleanCanonicalClass(c.nama))
  );
  return filtered.length > 0 ? filtered : sortedClasses;
}

export function canEditSubjectJournal(
  user: Teacher | null | undefined,
  subjectNameOrId: string,
  subjects: SubjectItem[],
  jadwalMengajar: JadwalMengajarItem[] = []
): boolean {
  if (!user || !subjectNameOrId) return false;
  const caps = getUserAttendanceCapabilities(user, [], subjects, jadwalMengajar);
  if (caps.isAdminOrOperator) return true;
  if (!caps.canAccessSubjectJournal) return false;
  const accessibleSubjects = getAccessibleSubjectsForTeacher(user, subjects, jadwalMengajar);
  const targetClean = cleanCanonicalStr(subjectNameOrId);
  return accessibleSubjects.some(
    (s) => s.id === subjectNameOrId || cleanCanonicalStr(s.nama) === targetClean
  );
}
