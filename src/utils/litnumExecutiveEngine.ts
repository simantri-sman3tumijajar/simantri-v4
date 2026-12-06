import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { LitNumRecord, Assessment, Student, SchoolInfo, ClassItem, Teacher } from '../types';
import { getScoreDiagnosis } from './litnumRealtimeHelper';
import { F4_PAPER_WIDTH_MM, F4_PAPER_HEIGHT_MM, MARGIN_LEFT_MM, MARGIN_RIGHT_MM, MARGIN_TOP_MM, drawOfficialKop } from './pdfExport';
import {
  createMasterStudentMatcher,
  detectGradeLevel,
  resolveCanonicalClassName,
  allocateExactPercentages,
  allocateAccuratePercentages,
  roundAccuratePercent,
  extractNisnToken,
} from './masterDataMatcher';

export type LitNumCategory = 'Mahir' | 'Cakap' | 'Dasar' | 'Perlu Intervensi Khusus';
export type LitNumDomainFilter = 'all' | 'literasi' | 'numerasi';

const OFFICIAL_PROVINSI_LOGO_URL = 'https://iili.io/onSxUHF.png';
const OFFICIAL_SEKOLAH_LOGO_URL = 'https://iili.io/onSzezG.png';
const LEGACY_LOGO_REGEX = /(n1vlpFS|n1vlf2t|nl0FZGe|nl02Et1)/i;

function resolveOfficialSchoolInfo(school?: SchoolInfo): SchoolInfo {
  const rawProv = school?.logoProvinsiUrl || '';
  const rawSek = school?.logoSekolahUrl || '';
  return {
    ...(school || {}),
    namaSekolah: school?.namaSekolah || 'SMA NEGERI 3 TUMIJAJAR',
    nss: school?.nss || '30.1.1812.02.021',
    npsn: school?.npsn || '69955116',
    akreditasi: school?.akreditasi || 'B',
    alamat: school?.alamat || 'Tiyuh Makarti Suku 3, Kec. Tumijajar, Kab. Tulang Bawang Barat, Lampung Kode Pos 34794',
    email: school?.email || 'smantitumijajar@gmail.com',
    website: school?.website || 'https://sman3tumijajar.sch.id',
    kepalaSekolah: school?.kepalaSekolah || 'Drs. H. KEPALA SEKOLAH, M.Pd.',
    nipKepalaSekolah: school?.nipKepalaSekolah || '19700101 199503 1 001',
    tahunAjaranAktif: school?.tahunAjaranAktif || '2026/2027',
    semesterAktif: school?.semesterAktif || 'Ganjil',
    provinsiText: school?.provinsiText || 'PEMERINTAH PROVINSI LAMPUNG',
    logoProvinsiUrl: !rawProv || LEGACY_LOGO_REGEX.test(rawProv) ? OFFICIAL_PROVINSI_LOGO_URL : rawProv,
    logoSekolahUrl: !rawSek || LEGACY_LOGO_REGEX.test(rawSek) ? OFFICIAL_SEKOLAH_LOGO_URL : rawSek,
    logoSekolahScale: school?.logoSekolahScale ?? 100,
    tandaTanganKepsekUrl: school?.tandaTanganKepsekUrl,
  };
}

export interface LitNumCoordinatorSignerInfo {
  nama: string;
  nip: string;
}

function isTeacherKoordinatorLitNum(t?: Partial<Teacher> | null): boolean {
  if (!t) return false;
  return Boolean(
    t.isKoordinatorLitnum ||
    (t.role as string) === 'koordinator_litnum' ||
    (t.role as string) === 'koordinator' ||
    (Array.isArray(t.roles) && (t.roles as string[]).includes('koordinator_litnum'))
  );
}

/**
 * Resolves the Coordinator signer name & NIP dynamically:
 * Prioritizes the currently logged-in account if designated as Koordinator LitNum,
 * then falls back to designated Koordinator LitNum teachers in Master Data.
 */
export function resolveLitNumCoordinatorSigner(
  currentUser?: Teacher | null,
  teachers: Teacher[] = []
): LitNumCoordinatorSignerInfo {
  const formatNip = (raw?: string) => {
    const cleaned = (raw || '').trim();
    return cleaned && cleaned !== '-' ? cleaned : '-';
  };

  const liveCurrentUser =
    currentUser && teachers.length > 0
      ? teachers.find(
          (t) =>
            (currentUser.id && t.id === currentUser.id) ||
            (currentUser.username && t.username?.toLowerCase() === currentUser.username.toLowerCase())
        ) || currentUser
      : currentUser;

  if (liveCurrentUser && isTeacherKoordinatorLitNum(liveCurrentUser) && liveCurrentUser.nama?.trim()) {
    return {
      nama: liveCurrentUser.nama.trim(),
      nip: formatNip(liveCurrentUser.nip),
    };
  }

  const nonAdminKoordinator = teachers.find(
    (t) => isTeacherKoordinatorLitNum(t) && t.role !== 'admin' && !t.isAdmin && t.nama?.trim()
  );
  if (nonAdminKoordinator) {
    return {
      nama: nonAdminKoordinator.nama.trim(),
      nip: formatNip(nonAdminKoordinator.nip),
    };
  }

  const anyKoordinator = teachers.find((t) => isTeacherKoordinatorLitNum(t) && t.nama?.trim());
  if (anyKoordinator) {
    return {
      nama: anyKoordinator.nama.trim(),
      nip: formatNip(anyKoordinator.nip),
    };
  }

  if (liveCurrentUser?.nama?.trim()) {
    return {
      nama: liveCurrentUser.nama.trim(),
      nip: formatNip(liveCurrentUser.nip),
    };
  }

  return {
    nama: 'Koordinator Literasi & Numerasi',
    nip: '-',
  };
}

export interface UnifiedLitNumStudentProfile {
  studentId: string;
  nis: string;
  nisn: string;
  nama: string;
  kelas: string;
  tingkat: 'X' | 'XI' | 'XII' | 'Lainnya';
  jurusan: string; // e.g., 'Fase E', 'Fase F MIPA', 'Fase F IPS'
  literasiScore: number | null;
  numerasiScore: number | null;
  combinedAverage: number | null;
  capaianLiterasi: LitNumCategory | 'Belum Mengikuti';
  capaianNumerasi: LitNumCategory | 'Belum Mengikuti';
  overallCapaian: LitNumCategory | 'Belum Mengikuti';
  meetsMinCompetence: boolean; // combinedAverage >= 70 (Mahir / Cakap Kemendikdasmen)
  primarySource: 'cbt_system' | 'google_form_excel' | 'multi_source_synced';
  sourceLabel: string;
  lastTestDate: string | null;
  totalTestsCompleted: number;
}

export interface LitNumExecutiveStats {
  totalRegisteredStudents: number;
  totalTestedStudents: number;
  participationRate: number; // percentage (0 - 100)
  avgLiterasiScore: number;
  avgNumerasiScore: number;
  overallAverageScore: number;
  minCompetenceRate: number; // % siswa mencapai kompetensi minimum (Mahir + Cakap >= 70)
  unmatchedRecordsCount: number;
  unmatchedSampleNames: string[];
  categoryDistribution: {
    mahirCount: number;
    mahirPercent: number;
    cakapCount: number;
    cakapPercent: number;
    dasarCount: number;
    dasarPercent: number;
    intervensiCount: number;
    intervensiPercent: number;
  };
  literasiCategories: {
    mahir: number;
    cakap: number;
    dasar: number;
    intervensi: number;
  };
  numerasiCategories: {
    mahir: number;
    cakap: number;
    dasar: number;
    intervensi: number;
  };
  sourceMetrics: {
    cbtOnlyCount: number;
    excelOnlyCount: number;
    dualSyncedCount: number;
  };
  classBreakdown: Array<{
    kelas: string;
    totalStudents: number;
    testedStudents: number;
    avgLiterasi: number;
    avgNumerasi: number;
    avgCombined: number;
    minCompetenceRate: number;
  }>;
}

/**
 * Normalizes text for reliable cross-dataset matching
 */
function normalizeKey(str: string): string {
  return (str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

/**
 * Categorizes class into Phase and Track for SMAN 3 Tumijajar
 * Checks XII BEFORE XI BEFORE X so "XII.IPA" / "XII.IPS 1" are never misclassified as XI.
 */
export function detectClassTrack(className: string): { tingkat: 'X' | 'XI' | 'XII' | 'Lainnya'; jurusan: string } {
  const upper = (className || '').toUpperCase().trim();
  const tingkat = detectGradeLevel(upper);
  if (tingkat === 'X') {
    return { tingkat: 'X', jurusan: 'Fase E (Umum)' };
  }
  if (tingkat === 'XI' || tingkat === 'XII') {
    if (upper.includes('MIPA') || upper.includes('IPA')) return { tingkat, jurusan: 'Fase F (MIPA)' };
    if (upper.includes('IPS') || upper.includes('SOS')) return { tingkat, jurusan: 'Fase F (IPS)' };
    return { tingkat, jurusan: 'Fase F' };
  }
  return { tingkat: 'Lainnya', jurusan: 'Umum' };
}

/**
 * Maps numeric score to official Kemendikdasmen Rapor Pendidikan 4-tier spectrum
 */
export function getLitNumCategory(score: number | null): LitNumCategory | 'Belum Mengikuti' {
  if (score === null || isNaN(score)) return 'Belum Mengikuti';
  if (score >= 85) return 'Mahir';
  if (score >= 70) return 'Cakap';
  if (score >= 40) return 'Dasar';
  return 'Perlu Intervensi Khusus';
}

function normalizeDateStr(raw?: string): string {
  if (!raw) return '1970-01-01';
  const s = String(raw).trim();
  const isoMatch = s.match(/(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const parsed = Date.parse(s);
  if (!isNaN(parsed)) return new Date(parsed).toISOString().split('T')[0];
  return '1970-01-01';
}

function parseTsMs(dateStr?: string, rawIso?: string): number {
  if (rawIso) {
    const t = Date.parse(String(rawIso));
    if (!isNaN(t)) return t;
  }
  if (dateStr) {
    const t = Date.parse(normalizeDateStr(dateStr));
    if (!isNaN(t)) return t;
  }
  return 0;
}

function isCandidateFresher(
  curDate: string,
  curTs: number,
  curScore: number | null,
  candDate: string,
  candTs: number,
  candScore: number
): boolean {
  if (curScore === null) return true;
  if (candDate !== curDate) return candDate > curDate;
  if (candTs !== curTs) return candTs > curTs;
  return candScore >= curScore;
}

/**
 * Core Synchronization Engine: Unifies real-time CBT submissions and uploaded spreadsheet records
 * without duplicates into clean, auditable student profiles.
 */
export function buildUnifiedLitNumDataset(
  litnumRecords: LitNumRecord[] = [],
  assessments: Assessment[] = [],
  masterStudents: Student[] = [],
  masterClasses: ClassItem[] = []
): {
  profiles: UnifiedLitNumStudentProfile[];
  stats: LitNumExecutiveStats;
} {
  const matcher = createMasterStudentMatcher(masterStudents, masterClasses);
  const hasMasterRoster = matcher.masterStudents.length > 0;

  const studentMap = new Map<string, {
    student: Student | null;
    nis: string;
    nisn: string;
    nama: string;
    kelas: string;
    literasiScore: number | null;
    litDate: string;
    litTs: number;
    numerasiScore: number | null;
    numDate: string;
    numTs: number;
    litSource: 'cbt_system' | 'google_form_excel' | null;
    numSource: 'cbt_system' | 'google_form_excel' | null;
    hasCbt: boolean;
    hasExcel: boolean;
    dates: string[];
    testCount: number;
  }>();

  // 1. Seed strictly from deduplicated Master Data Students
  matcher.masterStudents.forEach((s) => {
    const cleanNisn = extractNisnToken(s.nisn) || s.nisn || '-';
    studentMap.set(s.id, {
      student: s,
      nis: s.examUsername || (s as any).nis || (cleanNisn !== '-' ? cleanNisn.substring(0, 6) : '-'),
      nisn: s.nisn || '-',
      nama: s.nama,
      kelas: s.kelas,
      literasiScore: null,
      litDate: '1970-01-01',
      litTs: 0,
      numerasiScore: null,
      numDate: '1970-01-01',
      numTs: 0,
      litSource: null,
      numSource: null,
      hasCbt: false,
      hasExcel: false,
      dates: [],
      testCount: 0,
    });
  });

  let unmatchedRecordsCount = 0;
  const unmatchedNamesSet = new Set<string>();

  // 2. Ingest CBT Real-time Submissions from SiMantri Assessments
  assessments.forEach((asm) => {
    const isLitNum =
      asm.jenis === 'DSMART' ||
      (asm.mataPelajaran && (asm.mataPelajaran.toLowerCase().includes('literasi') || asm.mataPelajaran.toLowerCase().includes('numerasi'))) ||
      (asm.judul && (asm.judul.toLowerCase().includes('literasi') || asm.judul.toLowerCase().includes('numerasi')));

    if (!isLitNum || !asm.submissions) return;

    const domain: 'literasi' | 'numerasi' =
      asm.mataPelajaran?.toLowerCase().includes('numerasi') || asm.judul?.toLowerCase().includes('numerasi')
        ? 'numerasi'
        : 'literasi';

    asm.submissions.forEach((sub) => {
      const match = matcher.matchStudent({
        studentId: sub.studentId,
        studentName: sub.studentName || (sub as any).namaSiswa,
        kelas: sub.kelas || asm.kelas || '',
      });

      const rawScore = typeof sub.nilaiAkhir === 'number' ? sub.nilaiAkhir : (sub as any).nilai;
      const score = typeof rawScore === 'number' && !isNaN(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 0;
      const rawDate = sub.waktuKoreksi || (sub as any).submittedAt;
      const subDate = normalizeDateStr(rawDate ? String(rawDate) : asm.hariTanggal || new Date().toISOString().split('T')[0]);
      const subTs = parseTsMs(subDate, rawDate ? String(rawDate) : undefined);

      if (match.matched && match.student && studentMap.has(match.student.id)) {
        const entry = studentMap.get(match.student.id)!;
        entry.hasCbt = true;
        if (domain === 'literasi') {
          if (isCandidateFresher(entry.litDate, entry.litTs, entry.literasiScore, subDate, subTs, score)) {
            entry.literasiScore = score;
            entry.litDate = subDate;
            entry.litTs = subTs;
            entry.litSource = 'cbt_system';
          }
        } else {
          if (isCandidateFresher(entry.numDate, entry.numTs, entry.numerasiScore, subDate, subTs, score)) {
            entry.numerasiScore = score;
            entry.numDate = subDate;
            entry.numTs = subTs;
            entry.numSource = 'cbt_system';
          }
        }
        entry.dates.push(subDate);
        entry.testCount += 1;
      } else if (hasMasterRoster) {
        unmatchedRecordsCount += 1;
        if (sub.studentName) unmatchedNamesSet.add(`${sub.studentName} (${sub.kelas || asm.kelas || '-'})`);
      } else {
        const fallbackKey = `cbt_${sub.studentId || normalizeKey(sub.studentName || '')}`;
        const existing = studentMap.get(fallbackKey);
        if (existing) {
          existing.hasCbt = true;
          if (domain === 'literasi' && isCandidateFresher(existing.litDate, existing.litTs, existing.literasiScore, subDate, subTs, score)) {
            existing.literasiScore = score;
            existing.litDate = subDate;
            existing.litTs = subTs;
            existing.litSource = 'cbt_system';
          } else if (domain === 'numerasi' && isCandidateFresher(existing.numDate, existing.numTs, existing.numerasiScore, subDate, subTs, score)) {
            existing.numerasiScore = score;
            existing.numDate = subDate;
            existing.numTs = subTs;
            existing.numSource = 'cbt_system';
          }
          existing.dates.push(subDate);
          existing.testCount += 1;
        } else {
          studentMap.set(fallbackKey, {
            student: null,
            nis: '-',
            nisn: '-',
            nama: sub.studentName || 'Siswa',
            kelas: resolveCanonicalClassName(sub.kelas || asm.kelas, masterClasses, false) || sub.kelas || asm.kelas || 'X.1',
            literasiScore: domain === 'literasi' ? score : null,
            litDate: domain === 'literasi' ? subDate : '1970-01-01',
            litTs: domain === 'literasi' ? subTs : 0,
            numerasiScore: domain === 'numerasi' ? score : null,
            numDate: domain === 'numerasi' ? subDate : '1970-01-01',
            numTs: domain === 'numerasi' ? subTs : 0,
            litSource: domain === 'literasi' ? 'cbt_system' : null,
            numSource: domain === 'numerasi' ? 'cbt_system' : null,
            hasCbt: true,
            hasExcel: false,
            dates: [subDate],
            testCount: 1,
          });
        }
      }
    });
  });

  // 3. Ingest Uploaded Spreadsheet Records (Google Form Excel / Imported files) & live_test records
  litnumRecords.forEach((rec) => {
    const match = matcher.matchStudent({
      studentId: rec.studentId,
      studentName: rec.studentName,
      kelas: rec.kelas,
    });

    const score = typeof rec.score === 'number' && !isNaN(rec.score) ? Math.max(0, Math.min(100, Math.round(rec.score))) : 0;
    const testDate = normalizeDateStr(rec.date || new Date().toISOString().split('T')[0]);
    const testTs = parseTsMs(testDate, rec.finalizedAt || rec.createdAt);
    const source: 'cbt_system' | 'google_form_excel' = rec.source === 'google_form_excel' ? 'google_form_excel' : 'cbt_system';

    if (match.matched && match.student && studentMap.has(match.student.id)) {
      const entry = studentMap.get(match.student.id)!;
      if (source === 'cbt_system') entry.hasCbt = true;
      else entry.hasExcel = true;

      if (rec.type === 'literasi') {
        if (isCandidateFresher(entry.litDate, entry.litTs, entry.literasiScore, testDate, testTs, score)) {
          entry.literasiScore = score;
          entry.litDate = testDate;
          entry.litTs = testTs;
          entry.litSource = source;
        }
      } else {
        if (isCandidateFresher(entry.numDate, entry.numTs, entry.numerasiScore, testDate, testTs, score)) {
          entry.numerasiScore = score;
          entry.numDate = testDate;
          entry.numTs = testTs;
          entry.numSource = source;
        }
      }
      entry.dates.push(testDate);
      entry.testCount += 1;
    } else if (hasMasterRoster) {
      unmatchedRecordsCount += 1;
      if (rec.studentName) unmatchedNamesSet.add(`${rec.studentName} (${rec.kelas || '-'})`);
    } else {
      const fallbackKey = `rec_${normalizeKey(rec.studentName)}_${normalizeKey(rec.kelas)}`;
      const existing = studentMap.get(fallbackKey);
      if (existing) {
        if (source === 'cbt_system') existing.hasCbt = true;
        else existing.hasExcel = true;
        if (rec.type === 'literasi' && isCandidateFresher(existing.litDate, existing.litTs, existing.literasiScore, testDate, testTs, score)) {
          existing.literasiScore = score;
          existing.litDate = testDate;
          existing.litTs = testTs;
          existing.litSource = source;
        } else if (rec.type === 'numerasi' && isCandidateFresher(existing.numDate, existing.numTs, existing.numerasiScore, testDate, testTs, score)) {
          existing.numerasiScore = score;
          existing.numDate = testDate;
          existing.numTs = testTs;
          existing.numSource = source;
        }
        existing.dates.push(testDate);
        existing.testCount += 1;
      } else {
        studentMap.set(fallbackKey, {
          student: null,
          nis: '-',
          nisn: '-',
          nama: rec.studentName,
          kelas: resolveCanonicalClassName(rec.kelas, masterClasses, false) || rec.kelas || 'X.1',
          literasiScore: rec.type === 'literasi' ? score : null,
          litDate: rec.type === 'literasi' ? testDate : '1970-01-01',
          litTs: rec.type === 'literasi' ? testTs : 0,
          numerasiScore: rec.type === 'numerasi' ? score : null,
          numDate: rec.type === 'numerasi' ? testDate : '1970-01-01',
          numTs: rec.type === 'numerasi' ? testTs : 0,
          litSource: rec.type === 'literasi' ? source : null,
          numSource: rec.type === 'numerasi' ? source : null,
          hasCbt: source === 'cbt_system',
          hasExcel: source === 'google_form_excel',
          dates: [testDate],
          testCount: 1,
        });
      }
    }
  });

  // 4. Transform Map into Unified Profiles
  const profiles: UnifiedLitNumStudentProfile[] = [];
  studentMap.forEach((entry, key) => {
    const { tingkat, jurusan } = detectClassTrack(entry.kelas);

    const hasLit = entry.literasiScore !== null;
    const hasNum = entry.numerasiScore !== null;

    let combinedAverage: number | null = null;
    if (hasLit && hasNum) {
      combinedAverage = roundAccuratePercent((entry.literasiScore! + entry.numerasiScore!) / 2, 1);
    } else if (hasLit) {
      combinedAverage = roundAccuratePercent(entry.literasiScore!, 1);
    } else if (hasNum) {
      combinedAverage = roundAccuratePercent(entry.numerasiScore!, 1);
    }

    const capaianLiterasi = getLitNumCategory(entry.literasiScore);
    const capaianNumerasi = getLitNumCategory(entry.numerasiScore);
    const overallCapaian = getLitNumCategory(combinedAverage);

    const meetsMinCompetence = combinedAverage !== null ? combinedAverage >= 70 : false;

    let primarySource: 'cbt_system' | 'google_form_excel' | 'multi_source_synced' = 'cbt_system';
    let sourceLabel = 'CBT SiMantri';

    if (entry.hasCbt && entry.hasExcel) {
      primarySource = 'multi_source_synced';
      sourceLabel = 'Sinkronisasi Ganda (CBT + Excel)';
    } else if (entry.hasExcel) {
      primarySource = 'google_form_excel';
      sourceLabel = 'Upload G-Form Excel';
    } else if (entry.hasCbt) {
      primarySource = 'cbt_system';
      sourceLabel = 'CBT SiMantri Live';
    } else {
      sourceLabel = 'Belum Ada Skor';
    }

    const sortedDates = entry.dates.sort().reverse();
    const lastTestDate = sortedDates.length > 0 ? sortedDates[0] : null;

    profiles.push({
      studentId: key,
      nis: entry.nis,
      nisn: entry.nisn,
      nama: entry.nama,
      kelas: entry.kelas,
      tingkat,
      jurusan,
      literasiScore: entry.literasiScore,
      numerasiScore: entry.numerasiScore,
      combinedAverage,
      capaianLiterasi,
      capaianNumerasi,
      overallCapaian,
      meetsMinCompetence,
      primarySource,
      sourceLabel,
      lastTestDate,
      totalTestsCompleted: entry.testCount,
    });
  });

  // Sort default by Master Class Order (if available) then Student Name
  const classOrderMap = new Map<string, number>();
  (masterClasses || []).forEach((cls, idx) => {
    classOrderMap.set(cls.nama, idx);
  });

  profiles.sort((a, b) => {
    if (a.kelas !== b.kelas) {
      const idxA = classOrderMap.get(a.kelas);
      const idxB = classOrderMap.get(b.kelas);
      if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
      return a.kelas.localeCompare(b.kelas);
    }
    return a.nama.localeCompare(b.nama);
  });

  // 5. Aggregate Analytics & Executive Statistics
  const totalRegisteredStudents = profiles.length;
  const testedProfiles = profiles.filter((p) => p.combinedAverage !== null);
  const totalTestedStudents = testedProfiles.length;
  const participationRate = totalRegisteredStudents > 0
    ? roundAccuratePercent((totalTestedStudents / totalRegisteredStudents) * 100, 1)
    : 0;

  const litScores = profiles.map((p) => p.literasiScore).filter((s): s is number => s !== null);
  const numScores = profiles.map((p) => p.numerasiScore).filter((s): s is number => s !== null);
  const combinedScores = testedProfiles.map((p) => p.combinedAverage!).filter((s) => !isNaN(s));

  const avgLiterasiScore = litScores.length > 0
    ? roundAccuratePercent(litScores.reduce((a, b) => a + b, 0) / litScores.length, 1)
    : 0;

  const avgNumerasiScore = numScores.length > 0
    ? roundAccuratePercent(numScores.reduce((a, b) => a + b, 0) / numScores.length, 1)
    : 0;

  const overallAverageScore = combinedScores.length > 0
    ? roundAccuratePercent(combinedScores.reduce((a, b) => a + b, 0) / combinedScores.length, 1)
    : 0;

  // 4 Categories breakdown for Overall (accurate 1-decimal sum = 100%)
  let mahirCount = 0;
  let cakapCount = 0;
  let dasarCount = 0;
  let intervensiCount = 0;

  testedProfiles.forEach((p) => {
    if (p.overallCapaian === 'Mahir') mahirCount++;
    else if (p.overallCapaian === 'Cakap') cakapCount++;
    else if (p.overallCapaian === 'Dasar') dasarCount++;
    else if (p.overallCapaian === 'Perlu Intervensi Khusus') intervensiCount++;
  });

  const [mahirPercent, cakapPercent, dasarPercent, intervensiPercent] = allocateAccuratePercentages([
    mahirCount,
    cakapCount,
    dasarCount,
    intervensiCount,
  ], 1);

  const minCompetenceCount = mahirCount + cakapCount;
  const minCompetenceRate = totalTestedStudents > 0
    ? roundAccuratePercent((minCompetenceCount / totalTestedStudents) * 100, 1)
    : 0;

  const categoryDistribution = {
    mahirCount,
    mahirPercent,
    cakapCount,
    cakapPercent,
    dasarCount,
    dasarPercent,
    intervensiCount,
    intervensiPercent,
  };

  // Literasi domain breakdown
  const literasiCategories = {
    mahir: profiles.filter((p) => p.capaianLiterasi === 'Mahir').length,
    cakap: profiles.filter((p) => p.capaianLiterasi === 'Cakap').length,
    dasar: profiles.filter((p) => p.capaianLiterasi === 'Dasar').length,
    intervensi: profiles.filter((p) => p.capaianLiterasi === 'Perlu Intervensi Khusus').length,
  };

  // Numerasi domain breakdown
  const numerasiCategories = {
    mahir: profiles.filter((p) => p.capaianNumerasi === 'Mahir').length,
    cakap: profiles.filter((p) => p.capaianNumerasi === 'Cakap').length,
    dasar: profiles.filter((p) => p.capaianNumerasi === 'Dasar').length,
    intervensi: profiles.filter((p) => p.capaianNumerasi === 'Perlu Intervensi Khusus').length,
  };

  // Source metrics
  let cbtOnlyCount = 0;
  let excelOnlyCount = 0;
  let dualSyncedCount = 0;

  testedProfiles.forEach((p) => {
    if (p.primarySource === 'multi_source_synced') dualSyncedCount++;
    else if (p.primarySource === 'google_form_excel') excelOnlyCount++;
    else cbtOnlyCount++;
  });

  // Per-Class Breakdown anchored strictly to Master Classes
  const classMap = new Map<string, UnifiedLitNumStudentProfile[]>();
  (masterClasses || []).forEach((cls) => {
    if (cls.nama) classMap.set(cls.nama, []);
  });
  profiles.forEach((p) => {
    const list = classMap.get(p.kelas) || [];
    list.push(p);
    classMap.set(p.kelas, list);
  });

  const classBreakdown = Array.from(classMap.entries()).map(([kelas, members]) => {
    const testedMembers = members.filter((m) => m.combinedAverage !== null);
    const lit = members.map((m) => m.literasiScore).filter((s): s is number => s !== null);
    const num = members.map((m) => m.numerasiScore).filter((s): s is number => s !== null);
    const comb = testedMembers.map((m) => m.combinedAverage!).filter((s) => !isNaN(s));

    const avgLit = lit.length > 0 ? roundAccuratePercent(lit.reduce((a, b) => a + b, 0) / lit.length, 1) : 0;
    const avgNum = num.length > 0 ? roundAccuratePercent(num.reduce((a, b) => a + b, 0) / num.length, 1) : 0;
    const avgComb = comb.length > 0 ? roundAccuratePercent(comb.reduce((a, b) => a + b, 0) / comb.length, 1) : 0;
    const minCompCount = testedMembers.filter((m) => m.meetsMinCompetence).length;

    return {
      kelas,
      totalStudents: members.length,
      testedStudents: testedMembers.length,
      avgLiterasi: avgLit,
      avgNumerasi: avgNum,
      avgCombined: avgComb,
      minCompetenceRate: testedMembers.length > 0 ? roundAccuratePercent((minCompCount / testedMembers.length) * 100, 1) : 0,
    };
  });

  return {
    profiles,
    stats: {
      totalRegisteredStudents,
      totalTestedStudents,
      participationRate,
      avgLiterasiScore,
      avgNumerasiScore,
      overallAverageScore,
      minCompetenceRate,
      unmatchedRecordsCount,
      unmatchedSampleNames: Array.from(unmatchedNamesSet).slice(0, 10),
      categoryDistribution,
      literasiCategories,
      numerasiCategories,
      sourceMetrics: {
        cbtOnlyCount,
        excelOnlyCount,
        dualSyncedCount,
      },
      classBreakdown,
    },
  };
}

/**
 * Generates an F4 PDF report formatted with Official Kop Surat (Provinsi left, Sekolah right)
 * Supporting separated Literasi, Numerasi, or Combined output.
 */
export async function exportExecutiveLitNumPdfReport(
  profiles: UnifiedLitNumStudentProfile[],
  stats: LitNumExecutiveStats,
  school: SchoolInfo | undefined,
  filterDescription: string = 'Seluruh Rombel',
  domainFilter: LitNumDomainFilter = 'all',
  coordinatorContext?: { currentUser?: Teacher | null; teachers?: Teacher[] }
): Promise<void> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [F4_PAPER_WIDTH_MM, F4_PAPER_HEIGHT_MM],
  });

  const resolvedSchool = resolveOfficialSchoolInfo(school);
  const pageWidth = F4_PAPER_WIDTH_MM;
  const contentWidth = pageWidth - MARGIN_LEFT_MM - MARGIN_RIGHT_MM;

  // 1. Official Kop Surat with Left Provinsi Logo & Right Sekolah Logo
  let currentY = await drawOfficialKop(doc, resolvedSchool, MARGIN_TOP_MM, { fontFamily: 'times' });
  currentY += 5;

  const domainTitle =
    domainFilter === 'literasi'
      ? 'LAPORAN HASIL ASESMEN LITERASI'
      : domainFilter === 'numerasi'
      ? 'LAPORAN HASIL ASESMEN NUMERASI'
      : 'LAPORAN HASIL ASESMEN LITERASI & NUMERASI';

  // 2. Report Title & Meta
  doc.setFont('times', 'bold');
  doc.setFontSize(12);
  doc.text(domainTitle, pageWidth / 2, currentY, { align: 'center' });
  currentY += 4.5;
  doc.setFontSize(9.5);
  doc.setFont('times', 'normal');
  doc.text(
    `Tahun Pelajaran: ${resolvedSchool.tahunAjaranAktif} • Semester: ${resolvedSchool.semesterAktif} • Filter: ${filterDescription}`,
    pageWidth / 2,
    currentY,
    { align: 'center' }
  );
  currentY += 6;

  // Domain-scoped profiles & KPI numbers
  const domainProfiles =
    domainFilter === 'literasi'
      ? profiles.filter((p) => p.literasiScore !== null)
      : domainFilter === 'numerasi'
      ? profiles.filter((p) => p.numerasiScore !== null)
      : profiles;

  const reportProfiles = domainProfiles.length > 0 ? domainProfiles : profiles;

  // 3. KPI Summary Box
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(MARGIN_LEFT_MM, currentY, contentWidth, 24, 2, 2, 'FD');

  const colW = contentWidth / 4;
  const boxTop = currentY + 6;

  if (domainFilter === 'literasi' || domainFilter === 'numerasi') {
    const isLit = domainFilter === 'literasi';
    const domainLabel = isLit ? 'LITERASI' : 'NUMERASI';
    const testedList = reportProfiles.filter((p) => (isLit ? p.literasiScore !== null : p.numerasiScore !== null));
    const testedCount = testedList.length;
    const partRate = profiles.length > 0 ? roundAccuratePercent((testedCount / profiles.length) * 100, 1) : 0;
    const avgScore = isLit ? stats.avgLiterasiScore : stats.avgNumerasiScore;
    const cats = isLit ? stats.literasiCategories : stats.numerasiCategories;
    const mahirCakap = cats.mahir + cats.cakap;
    const dasarIntervensi = cats.dasar + cats.intervensi;
    const minCompRate = testedCount > 0 ? roundAccuratePercent((mahirCakap / testedCount) * 100, 1) : 0;

    // KPI 1
    doc.setFont('times', 'normal');
    doc.setFontSize(8);
    doc.text(`PESERTA ${domainLabel}`, MARGIN_LEFT_MM + colW * 0.5, boxTop, { align: 'center' });
    doc.setFont('times', 'bold');
    doc.setFontSize(14);
    doc.text(`${testedCount} Siswa`, MARGIN_LEFT_MM + colW * 0.5, boxTop + 7, { align: 'center' });
    doc.setFontSize(7.5);
    doc.setFont('times', 'normal');
    doc.text(`Partisipasi: ${partRate}%`, MARGIN_LEFT_MM + colW * 0.5, boxTop + 12, { align: 'center' });

    // KPI 2
    doc.text(`RATA-RATA ${domainLabel}`, MARGIN_LEFT_MM + colW * 1.5, boxTop, { align: 'center' });
    doc.setFont('times', 'bold');
    doc.setFontSize(14);
    doc.text(`${avgScore}%`, MARGIN_LEFT_MM + colW * 1.5, boxTop + 7, { align: 'center' });
    doc.setFontSize(7.5);
    doc.setFont('times', 'normal');
    doc.text(`Kategori: ${getLitNumCategory(avgScore)}`, MARGIN_LEFT_MM + colW * 1.5, boxTop + 12, { align: 'center' });

    // KPI 3
    doc.text('KOMPETENSI MINIMUM (>= 70%)', MARGIN_LEFT_MM + colW * 2.5, boxTop, { align: 'center' });
    doc.setFont('times', 'bold');
    doc.setFontSize(14);
    doc.text(`${minCompRate}%`, MARGIN_LEFT_MM + colW * 2.5, boxTop + 7, { align: 'center' });
    doc.setFontSize(7.5);
    doc.setFont('times', 'normal');
    doc.text(`${mahirCakap} dari ${testedCount} siswa`, MARGIN_LEFT_MM + colW * 2.5, boxTop + 12, { align: 'center' });

    // KPI 4
    doc.text('PERLU PENDAMPINGAN (< 70%)', MARGIN_LEFT_MM + colW * 3.5, boxTop, { align: 'center' });
    doc.setFont('times', 'bold');
    doc.setFontSize(14);
    doc.text(`${dasarIntervensi} Siswa`, MARGIN_LEFT_MM + colW * 3.5, boxTop + 7, { align: 'center' });
    doc.setFontSize(7.5);
    doc.setFont('times', 'normal');
    doc.text(`Dasar: ${cats.dasar} • Intv: ${cats.intervensi}`, MARGIN_LEFT_MM + colW * 3.5, boxTop + 12, { align: 'center' });
  } else {
    // Combined KPI 1: Peserta
    doc.setFont('times', 'normal');
    doc.setFontSize(8);
    doc.text('TOTAL PESERTA TERDATA', MARGIN_LEFT_MM + colW * 0.5, boxTop, { align: 'center' });
    doc.setFont('times', 'bold');
    doc.setFontSize(14);
    doc.text(`${stats.totalTestedStudents} Siswa`, MARGIN_LEFT_MM + colW * 0.5, boxTop + 7, { align: 'center' });
    doc.setFontSize(7.5);
    doc.setFont('times', 'normal');
    doc.text(`Partisipasi: ${stats.participationRate}% (${stats.totalRegisteredStudents})`, MARGIN_LEFT_MM + colW * 0.5, boxTop + 12, { align: 'center' });

    // Combined KPI 2: Rata-rata Literasi
    doc.text('RATA-RATA LITERASI', MARGIN_LEFT_MM + colW * 1.5, boxTop, { align: 'center' });
    doc.setFont('times', 'bold');
    doc.setFontSize(14);
    doc.text(`${stats.avgLiterasiScore}%`, MARGIN_LEFT_MM + colW * 1.5, boxTop + 7, { align: 'center' });
    doc.setFontSize(7.5);
    doc.setFont('times', 'normal');
    doc.text(`Kategori: ${getLitNumCategory(stats.avgLiterasiScore)}`, MARGIN_LEFT_MM + colW * 1.5, boxTop + 12, { align: 'center' });

    // Combined KPI 3: Rata-rata Numerasi
    doc.text('RATA-RATA NUMERASI', MARGIN_LEFT_MM + colW * 2.5, boxTop, { align: 'center' });
    doc.setFont('times', 'bold');
    doc.setFontSize(14);
    doc.text(`${stats.avgNumerasiScore}%`, MARGIN_LEFT_MM + colW * 2.5, boxTop + 7, { align: 'center' });
    doc.setFontSize(7.5);
    doc.setFont('times', 'normal');
    doc.text(`Kategori: ${getLitNumCategory(stats.avgNumerasiScore)}`, MARGIN_LEFT_MM + colW * 2.5, boxTop + 12, { align: 'center' });

    // Combined KPI 4: Rata-rata Gabungan & Kompetensi Minimum
    doc.text('RATA-RATA GABUNGAN', MARGIN_LEFT_MM + colW * 3.5, boxTop, { align: 'center' });
    doc.setFont('times', 'bold');
    doc.setFontSize(14);
    doc.text(`${stats.overallAverageScore}%`, MARGIN_LEFT_MM + colW * 3.5, boxTop + 7, { align: 'center' });
    doc.setFontSize(7.5);
    doc.setFont('times', 'normal');
    doc.text(`Komp. Min (>=70%): ${stats.minCompetenceRate}%`, MARGIN_LEFT_MM + colW * 3.5, boxTop + 12, { align: 'center' });
  }

  currentY += 28;

  // 4. Ringkasan Capaian Kemampuan
  doc.setFont('times', 'bold');
  doc.setFontSize(9);
  const spectrumHeading =
    domainFilter === 'literasi'
      ? 'A. Ringkasan Kategori Capaian Literasi (Standar Rapor Pendidikan)'
      : domainFilter === 'numerasi'
      ? 'A. Ringkasan Kategori Capaian Numerasi (Standar Rapor Pendidikan)'
      : 'A. Ringkasan Kategori Capaian Standar ANBK & Rapor Pendidikan';
  doc.text(spectrumHeading, MARGIN_LEFT_MM, currentY);
  currentY += 3;

  if (domainFilter === 'literasi' || domainFilter === 'numerasi') {
    const isLit = domainFilter === 'literasi';
    const cats = isLit ? stats.literasiCategories : stats.numerasiCategories;
    const [pctM, pctC, pctD, pctI] = allocateAccuratePercentages([cats.mahir, cats.cakap, cats.dasar, cats.intervensi], 1);

    autoTable(doc, {
      startY: currentY,
      margin: { left: MARGIN_LEFT_MM, right: MARGIN_RIGHT_MM },
      head: [['Kategori Capaian', 'Rentang Persentase', `Jumlah Siswa (${isLit ? 'Literasi' : 'Numerasi'})`, 'Persentase']],
      body: [
        ['Mahir', '85% - 100%', `${cats.mahir} siswa`, `${pctM}%`],
        ['Cakap', '70% - 84.9%', `${cats.cakap} siswa`, `${pctC}%`],
        ['Dasar', '40% - 69.9%', `${cats.dasar} siswa`, `${pctD}%`],
        ['Perlu Intervensi Khusus', '0% - 39.9%', `${cats.intervensi} siswa`, `${pctI}%`],
      ],
      theme: 'grid',
      headStyles: {
        fillColor: isLit ? [67, 56, 202] : [13, 148, 136],
        textColor: [255, 255, 255],
        fontSize: 8,
        halign: 'center',
        font: 'times',
      },
      bodyStyles: { fontSize: 8, font: 'times' },
      columnStyles: {
        0: { fontStyle: 'bold' },
        1: { halign: 'center' },
        2: { halign: 'center', fontStyle: 'bold' },
        3: { halign: 'center', fontStyle: 'bold' },
      },
    });
  } else {
    autoTable(doc, {
      startY: currentY,
      margin: { left: MARGIN_LEFT_MM, right: MARGIN_RIGHT_MM },
      head: [['Kategori Capaian', 'Rentang Skor', 'Literasi (Siswa)', 'Numerasi (Siswa)', 'Total Gabungan', 'Persentase']],
      body: [
        ['Mahir', '85 - 100', `${stats.literasiCategories.mahir} org`, `${stats.numerasiCategories.mahir} org`, `${stats.categoryDistribution.mahirCount} org`, `${stats.categoryDistribution.mahirPercent}%`],
        ['Cakap', '70 - 84', `${stats.literasiCategories.cakap} org`, `${stats.numerasiCategories.cakap} org`, `${stats.categoryDistribution.cakapCount} org`, `${stats.categoryDistribution.cakapPercent}%`],
        ['Dasar', '40 - 69', `${stats.literasiCategories.dasar} org`, `${stats.numerasiCategories.dasar} org`, `${stats.categoryDistribution.dasarCount} org`, `${stats.categoryDistribution.dasarPercent}%`],
        ['Perlu Intervensi Khusus', '0 - 39', `${stats.literasiCategories.intervensi} org`, `${stats.numerasiCategories.intervensi} org`, `${stats.categoryDistribution.intervensiCount} org`, `${stats.categoryDistribution.intervensiPercent}%`],
      ],
      theme: 'grid',
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontSize: 8,
        halign: 'center',
        font: 'times',
      },
      bodyStyles: { fontSize: 8, font: 'times' },
      columnStyles: {
        0: { fontStyle: 'bold' },
        1: { halign: 'center' },
        2: { halign: 'center' },
        3: { halign: 'center' },
        4: { halign: 'center', fontStyle: 'bold' },
        5: { halign: 'center', fontStyle: 'bold' },
      },
    });
  }

  currentY = (doc as any).lastAutoTable.finalY + 7;

  // 5. Tabel Daftar Nilai Siswa
  doc.setFont('times', 'bold');
  doc.setFontSize(9);
  const tableHeading =
    domainFilter === 'literasi'
      ? 'B. Daftar Nilai & Capaian Literasi Siswa'
      : domainFilter === 'numerasi'
      ? 'B. Daftar Nilai & Capaian Numerasi Siswa'
      : 'B. Daftar Nilai dan Rekapitulasi Hasil Asesmen Siswa';
  doc.text(tableHeading, MARGIN_LEFT_MM, currentY);
  currentY += 3;

  if (domainFilter === 'literasi' || domainFilter === 'numerasi') {
    const isLit = domainFilter === 'literasi';
    const tableRows = reportProfiles.map((p, idx) => {
      const score = isLit ? p.literasiScore : p.numerasiScore;
      const cap = isLit ? p.capaianLiterasi : p.capaianNumerasi;
      const statusComp = score === null ? 'Belum Tes' : score >= 70 ? 'Mencapai Min.' : 'Perlu Pendampingan';
      return [
        idx + 1,
        p.nis,
        p.nama,
        p.kelas,
        score !== null ? score : '-',
        cap,
        statusComp,
        p.sourceLabel,
      ];
    });

    autoTable(doc, {
      startY: currentY,
      margin: { left: MARGIN_LEFT_MM, right: MARGIN_RIGHT_MM },
      head: [['No', 'NIS', 'Nama Siswa', 'Kelas', isLit ? 'Skor Literasi' : 'Skor Numerasi', 'Kategori Capaian', 'Kompetensi Min.', 'Sumber Data']],
      body: tableRows,
      theme: 'grid',
      headStyles: {
        fillColor: isLit ? [67, 56, 202] : [13, 148, 136],
        textColor: [255, 255, 255],
        fontSize: 7.5,
        halign: 'center',
        font: 'times',
      },
      bodyStyles: { fontSize: 7.5, font: 'times' },
      columnStyles: {
        0: { halign: 'center', cellWidth: 8 },
        1: { halign: 'center', cellWidth: 18 },
        2: { cellWidth: 48 },
        3: { halign: 'center', cellWidth: 16 },
        4: { halign: 'center', cellWidth: 18, fontStyle: 'bold' },
        5: { halign: 'center', cellWidth: 28 },
        6: { halign: 'center', cellWidth: 22 },
        7: { cellWidth: 24 },
      },
      didDrawPage: () => {
        const str = `Halaman ${doc.getNumberOfPages()} • Sistem Informasi SiMantri ${resolvedSchool.namaSekolah}`;
        doc.setFontSize(7.5);
        doc.setFont('times', 'italic');
        doc.text(str, pageWidth / 2, F4_PAPER_HEIGHT_MM - 8, { align: 'center' });
      },
    });
  } else {
    const tableRows = reportProfiles.map((p, idx) => [
      idx + 1,
      p.nis,
      p.nama,
      p.kelas,
      p.literasiScore !== null ? p.literasiScore : '-',
      p.numerasiScore !== null ? p.numerasiScore : '-',
      p.combinedAverage !== null ? p.combinedAverage : '-',
      p.overallCapaian,
      p.sourceLabel,
    ]);

    autoTable(doc, {
      startY: currentY,
      margin: { left: MARGIN_LEFT_MM, right: MARGIN_RIGHT_MM },
      head: [['No', 'NIS', 'Nama Siswa', 'Kelas', 'Skor Lit', 'Skor Num', 'Rata2', 'Capaian', 'Sumber Data']],
      body: tableRows,
      theme: 'grid',
      headStyles: {
        fillColor: [67, 56, 202],
        textColor: [255, 255, 255],
        fontSize: 7.5,
        halign: 'center',
        font: 'times',
      },
      bodyStyles: { fontSize: 7.5, font: 'times' },
      columnStyles: {
        0: { halign: 'center', cellWidth: 8 },
        1: { halign: 'center', cellWidth: 16 },
        2: { cellWidth: 46 },
        3: { halign: 'center', cellWidth: 14 },
        4: { halign: 'center', cellWidth: 15 },
        5: { halign: 'center', cellWidth: 15 },
        6: { halign: 'center', cellWidth: 15, fontStyle: 'bold' },
        7: { halign: 'center', cellWidth: 28 },
        8: { cellWidth: 25 },
      },
      didDrawPage: () => {
        const str = `Halaman ${doc.getNumberOfPages()} • Sistem Informasi SiMantri ${resolvedSchool.namaSekolah}`;
        doc.setFontSize(7.5);
        doc.setFont('times', 'italic');
        doc.text(str, pageWidth / 2, F4_PAPER_HEIGHT_MM - 8, { align: 'center' });
      },
    });
  }

  // 6. Signature Block
  const finalY = (doc as any).lastAutoTable.finalY + 10;
  let sigY = finalY;
  if (sigY + 38 > F4_PAPER_HEIGHT_MM - 15) {
    doc.addPage();
    sigY = 25;
  }

  const today = new Date().toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  doc.setFont('times', 'normal');
  doc.setFontSize(8.5);

  const coordLabel =
    domainFilter === 'literasi'
      ? 'Koordinator Literasi Sekolah,'
      : domainFilter === 'numerasi'
      ? 'Koordinator Numerasi Sekolah,'
      : 'Koordinator Literasi & Numerasi,';

  doc.text('Mengetahui / Mengesahkan,', MARGIN_LEFT_MM + 8, sigY);
  doc.text(coordLabel, MARGIN_LEFT_MM + 8, sigY + 4.5);
  doc.text(resolvedSchool.namaSekolah, MARGIN_LEFT_MM + 8, sigY + 9);

  const rightSigX = pageWidth - MARGIN_RIGHT_MM - 60;
  doc.text(`Tumijajar, ${today}`, rightSigX, sigY);
  doc.text(`Kepala ${resolvedSchool.namaSekolah},`, rightSigX, sigY + 4.5);

  sigY += 26;

  const coordSigner = resolveLitNumCoordinatorSigner(
    coordinatorContext?.currentUser,
    coordinatorContext?.teachers || []
  );

  doc.setFont('times', 'bold');
  doc.text(coordSigner.nama, MARGIN_LEFT_MM + 8, sigY);
  doc.setFont('times', 'normal');
  doc.text(`NIP. ${coordSigner.nip}`, MARGIN_LEFT_MM + 8, sigY + 4);

  doc.setFont('times', 'bold');
  doc.text(resolvedSchool.kepalaSekolah, rightSigX, sigY);
  doc.setFont('times', 'normal');
  doc.text(`NIP. ${resolvedSchool.nipKepalaSekolah}`, rightSigX, sigY + 4);

  const dateTag = new Date().toISOString().split('T')[0];
  const filePrefix =
    domainFilter === 'literasi'
      ? 'Laporan_Literasi'
      : domainFilter === 'numerasi'
      ? 'Laporan_Numerasi'
      : 'Laporan_LitNum_Gabungan';
  doc.save(`${filePrefix}_SMANTRI_${dateTag}.pdf`);
}

/**
 * Generates an Excel report supporting separated Literasi, Numerasi, or Combined exports.
 */
export function exportExecutiveLitNumExcelReport(
  profiles: UnifiedLitNumStudentProfile[],
  stats: LitNumExecutiveStats,
  school: SchoolInfo | undefined,
  domainFilter: LitNumDomainFilter = 'all'
): void {
  const wb = XLSX.utils.book_new();
  const resolvedSchool = resolveOfficialSchoolInfo(school);
  const dateTag = new Date().toISOString().split('T')[0];

  if (domainFilter === 'literasi' || domainFilter === 'numerasi') {
    const isLit = domainFilter === 'literasi';
    const domLabel = isLit ? 'Literasi' : 'Numerasi';
    const domainProfiles = profiles.filter((p) => (isLit ? p.literasiScore !== null : p.numerasiScore !== null));
    const exportList = domainProfiles.length > 0 ? domainProfiles : profiles;

    const studentData = exportList.map((p, idx) => {
      const score = isLit ? p.literasiScore : p.numerasiScore;
      const cap = isLit ? p.capaianLiterasi : p.capaianNumerasi;
      return {
        'No': idx + 1,
        'NIS': p.nis,
        'NISN': p.nisn,
        'Nama Siswa': p.nama,
        'Kelas': p.kelas,
        'Tingkat': p.tingkat,
        'Jurusan / Fase': p.jurusan,
        [`Skor ${domLabel}`]: score !== null ? score : '',
        [`Kategori ${domLabel}`]: cap,
        'Kompetensi Minimum (>= 70)': score === null ? 'BELUM TES' : score >= 70 ? 'MENCAPAI' : 'PERLU PENDAMPINGAN',
        'Sumber Data': p.sourceLabel,
        'Tanggal Terakhir Tes': p.lastTestDate || '-',
      };
    });
    const wsStudents = XLSX.utils.json_to_sheet(studentData);
    XLSX.utils.book_append_sheet(wb, wsStudents, `Nilai ${domLabel}`);

    const cats = isLit ? stats.literasiCategories : stats.numerasiCategories;
    const testedCount = exportList.filter((p) => (isLit ? p.literasiScore !== null : p.numerasiScore !== null)).length;
    const minCompCount = cats.mahir + cats.cakap;
    const summaryData = [
      { 'Parameter Evaluasi': 'Satuan Pendidikan', 'Nilai / Statistik': resolvedSchool.namaSekolah },
      { 'Parameter Evaluasi': 'Jenis Laporan', 'Nilai / Statistik': `Khusus ${domLabel}` },
      { 'Parameter Evaluasi': 'Tahun Pelajaran', 'Nilai / Statistik': resolvedSchool.tahunAjaranAktif },
      { 'Parameter Evaluasi': 'Semester', 'Nilai / Statistik': resolvedSchool.semesterAktif },
      { 'Parameter Evaluasi': `Peserta ${domLabel}`, 'Nilai / Statistik': testedCount },
      { 'Parameter Evaluasi': `Rata-rata ${domLabel} (%)`, 'Nilai / Statistik': `${isLit ? stats.avgLiterasiScore : stats.avgNumerasiScore}%` },
      { 'Parameter Evaluasi': `Mencapai Kompetensi Minimum ${domLabel} (>= 70%)`, 'Nilai / Statistik': `${testedCount > 0 ? roundAccuratePercent((minCompCount / testedCount) * 100, 1) : 0}%` },
      { 'Parameter Evaluasi': 'Siswa Mahir (85%-100%)', 'Nilai / Statistik': cats.mahir },
      { 'Parameter Evaluasi': 'Siswa Cakap (70%-84.9%)', 'Nilai / Statistik': cats.cakap },
      { 'Parameter Evaluasi': 'Siswa Dasar (40%-69.9%)', 'Nilai / Statistik': cats.dasar },
      { 'Parameter Evaluasi': 'Siswa Perlu Intervensi (<40%)', 'Nilai / Statistik': cats.intervensi },
    ];
    const wsSummary = XLSX.utils.json_to_sheet(summaryData);
    XLSX.utils.book_append_sheet(wb, wsSummary, `Ringkasan ${domLabel}`);

    const classData = stats.classBreakdown.map((c, idx) => ({
      'No': idx + 1,
      'Kelas': c.kelas,
      'Total Siswa': c.totalStudents,
      [`Rata-rata ${domLabel} (%)`]: `${isLit ? c.avgLiterasi : c.avgNumerasi}%`,
    }));
    const wsClass = XLSX.utils.json_to_sheet(classData);
    XLSX.utils.book_append_sheet(wb, wsClass, `${domLabel} per Kelas`);

    XLSX.writeFile(wb, `Laporan_${domLabel}_SMANTRI_${dateTag}.xlsx`);
    return;
  }

  // Combined Sheet 1: Rekapitulasi Siswa
  const studentData = profiles.map((p, idx) => ({
    'No': idx + 1,
    'NIS': p.nis,
    'NISN': p.nisn,
    'Nama Siswa': p.nama,
    'Kelas': p.kelas,
    'Tingkat': p.tingkat,
    'Jurusan / Fase': p.jurusan,
    'Capaian Literasi (%)': p.literasiScore !== null ? `${p.literasiScore}%` : '',
    'Kategori Literasi': p.capaianLiterasi,
    'Capaian Numerasi (%)': p.numerasiScore !== null ? `${p.numerasiScore}%` : '',
    'Kategori Numerasi': p.capaianNumerasi,
    'Rata-rata Gabungan (%)': p.combinedAverage !== null ? `${p.combinedAverage}%` : '',
    'Status Capaian Mutu': p.overallCapaian,
    'Kompetensi Minimum (>= 70%)': p.combinedAverage === null ? 'BELUM TES' : p.meetsMinCompetence ? 'MENCAPAI' : 'PERLU PENDAMPINGAN',
    'Sumber Data': p.sourceLabel,
    'Tanggal Terakhir Tes': p.lastTestDate || '-',
    'Jumlah Sesi Dikerjakan': p.totalTestsCompleted,
  }));
  const wsStudents = XLSX.utils.json_to_sheet(studentData);
  XLSX.utils.book_append_sheet(wb, wsStudents, 'Rekap Siswa Terpadu');

  // Combined Sheet 2: Ringkasan Statistik
  const summaryData = [
    { 'Parameter Evaluasi': 'Nama Satuan Pendidikan', 'Nilai / Statistik': resolvedSchool.namaSekolah },
    { 'Parameter Evaluasi': 'Tahun Pelajaran', 'Nilai / Statistik': resolvedSchool.tahunAjaranAktif },
    { 'Parameter Evaluasi': 'Semester', 'Nilai / Statistik': resolvedSchool.semesterAktif },
    { 'Parameter Evaluasi': 'Total Siswa Terdaftar', 'Nilai / Statistik': stats.totalRegisteredStudents },
    { 'Parameter Evaluasi': 'Total Siswa Mengikuti Asesmen', 'Nilai / Statistik': stats.totalTestedStudents },
    { 'Parameter Evaluasi': 'Tingkat Partisipasi (%)', 'Nilai / Statistik': `${stats.participationRate}%` },
    { 'Parameter Evaluasi': 'Rata-rata Literasi (%)', 'Nilai / Statistik': `${stats.avgLiterasiScore}%` },
    { 'Parameter Evaluasi': 'Rata-rata Numerasi (%)', 'Nilai / Statistik': `${stats.avgNumerasiScore}%` },
    { 'Parameter Evaluasi': 'Rata-rata Gabungan LitNum (%)', 'Nilai / Statistik': `${stats.overallAverageScore}%` },
    { 'Parameter Evaluasi': 'Mencapai Kompetensi Minimum (>= 70%)', 'Nilai / Statistik': `${stats.minCompetenceRate}%` },
    { 'Parameter Evaluasi': 'Jumlah Siswa Mahir (85%-100%)', 'Nilai / Statistik': `${stats.categoryDistribution.mahirCount} (${stats.categoryDistribution.mahirPercent}%)` },
    { 'Parameter Evaluasi': 'Jumlah Siswa Cakap (70%-84.9%)', 'Nilai / Statistik': `${stats.categoryDistribution.cakapCount} (${stats.categoryDistribution.cakapPercent}%)` },
    { 'Parameter Evaluasi': 'Jumlah Siswa Dasar (40%-69.9%)', 'Nilai / Statistik': `${stats.categoryDistribution.dasarCount} (${stats.categoryDistribution.dasarPercent}%)` },
    { 'Parameter Evaluasi': 'Jumlah Siswa Perlu Intervensi (<40%)', 'Nilai / Statistik': `${stats.categoryDistribution.intervensiCount} (${stats.categoryDistribution.intervensiPercent}%)` },
    { 'Parameter Evaluasi': 'Data CBT SiMantri', 'Nilai / Statistik': `${stats.sourceMetrics.cbtOnlyCount} siswa` },
    { 'Parameter Evaluasi': 'Data Upload Excel', 'Nilai / Statistik': `${stats.sourceMetrics.excelOnlyCount} siswa` },
    { 'Parameter Evaluasi': 'Data CBT & Excel', 'Nilai / Statistik': `${stats.sourceMetrics.dualSyncedCount} siswa` },
  ];
  const wsSummary = XLSX.utils.json_to_sheet(summaryData);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Ringkasan Statistik');

  // Combined Sheet 3: Analisis per Kelas
  const classData = stats.classBreakdown.map((c, idx) => ({
    'No': idx + 1,
    'Kelas': c.kelas,
    'Total Siswa Terdaftar': c.totalStudents,
    'Siswa Telah Mengikuti': c.testedStudents,
    'Rata-rata Literasi (%)': `${c.avgLiterasi}%`,
    'Rata-rata Numerasi (%)': `${c.avgNumerasi}%`,
    'Rata-rata Gabungan (%)': `${c.avgCombined}%`,
    'Kompetensi Minimum (%)': `${c.minCompetenceRate}%`,
  }));
  const wsClass = XLSX.utils.json_to_sheet(classData);
  XLSX.utils.book_append_sheet(wb, wsClass, 'Analisis per Kelas');

  XLSX.writeFile(wb, `Laporan_LitNum_Gabungan_SMANTRI_${dateTag}.xlsx`);
}

/**
 * Generates an official F4 PDF report for the Rekap tab (separated Literasi, Numerasi, or Gabungan).
 */
export async function exportLitNumRekapPdfReport(
  records: LitNumRecord[],
  domainFilter: 'SEMUA' | 'literasi' | 'numerasi',
  school: SchoolInfo | undefined,
  classFilter: string = 'SEMUA',
  coordinatorContext?: { currentUser?: Teacher | null; teachers?: Teacher[] }
): Promise<void> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [F4_PAPER_WIDTH_MM, F4_PAPER_HEIGHT_MM],
  });

  const resolvedSchool = resolveOfficialSchoolInfo(school);
  const pageWidth = F4_PAPER_WIDTH_MM;
  const contentWidth = pageWidth - MARGIN_LEFT_MM - MARGIN_RIGHT_MM;

  let currentY = await drawOfficialKop(doc, resolvedSchool, MARGIN_TOP_MM, { fontFamily: 'times' });
  currentY += 5;

  const title =
    domainFilter === 'literasi'
      ? 'REKAPITULASI NILAI ASESMEN LITERASI SISWA'
      : domainFilter === 'numerasi'
      ? 'REKAPITULASI NILAI ASESMEN NUMERASI SISWA'
      : 'REKAPITULASI NILAI LITERASI & NUMERASI SISWA';

  doc.setFont('times', 'bold');
  doc.setFontSize(12);
  doc.text(title, pageWidth / 2, currentY, { align: 'center' });
  currentY += 4.5;

  doc.setFont('times', 'normal');
  doc.setFontSize(9.5);
  const classLabel = classFilter === 'SEMUA' ? 'Semua Kelas' : `Kelas ${classFilter}`;
  doc.text(
    `Tahun Pelajaran: ${resolvedSchool.tahunAjaranAktif} • Semester: ${resolvedSchool.semesterAktif} • ${classLabel}`,
    pageWidth / 2,
    currentY,
    { align: 'center' }
  );
  currentY += 5;

  const scoped = domainFilter === 'SEMUA' ? records : records.filter((r) => r.type === domainFilter);
  const avg = scoped.length > 0 ? roundAccuratePercent(scoped.reduce((acc, r) => acc + r.score, 0) / scoped.length, 1) : 0;
  const passCount = scoped.filter((r) => r.score >= 70).length;
  const passRate = scoped.length > 0 ? roundAccuratePercent((passCount / scoped.length) * 100, 1) : 0;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(MARGIN_LEFT_MM, currentY, contentWidth, 12, 2, 2, 'FD');
  doc.setFont('times', 'bold');
  doc.setFontSize(8.5);
  doc.text(
    `Jumlah Data: ${scoped.length}   |   Rata-rata Capaian: ${avg}%   |   Mencapai Kompetensi (>= 70%): ${passCount} (${passRate}%)`,
    pageWidth / 2,
    currentY + 7.5,
    { align: 'center' }
  );
  currentY += 16;

  const showTypeCol = domainFilter === 'SEMUA';
  const head = showTypeCol
    ? [['No', 'Nama Siswa', 'Kelas', 'Jenis', 'Skor', 'Kategori', 'Sumber', 'Tanggal']]
    : [['No', 'Nama Siswa', 'Kelas', 'Skor', 'Kategori', 'Sumber Data', 'Tanggal']];

  const body = scoped.map((r, idx) => {
    const cap = getLitNumCategory(r.score);
    const src = r.source === 'google_form_excel' ? 'Upload Excel' : 'CBT SiMantri';
    if (showTypeCol) {
      return [idx + 1, r.studentName, r.kelas, r.type === 'literasi' ? 'Literasi' : 'Numerasi', r.score, cap, src, r.date];
    }
    return [idx + 1, r.studentName, r.kelas, r.score, cap, src, r.date];
  });

  autoTable(doc, {
    startY: currentY,
    margin: { left: MARGIN_LEFT_MM, right: MARGIN_RIGHT_MM },
    head,
    body,
    theme: 'grid',
    headStyles: {
      fillColor: domainFilter === 'numerasi' ? [13, 148, 136] : [67, 56, 202],
      textColor: [255, 255, 255],
      fontSize: 8,
      halign: 'center',
      font: 'times',
    },
    bodyStyles: { fontSize: 7.5, font: 'times' },
    columnStyles: showTypeCol
      ? {
          0: { halign: 'center', cellWidth: 8 },
          1: { cellWidth: 48 },
          2: { halign: 'center', cellWidth: 16 },
          3: { halign: 'center', cellWidth: 18 },
          4: { halign: 'center', cellWidth: 14, fontStyle: 'bold' },
          5: { halign: 'center', cellWidth: 28 },
          6: { cellWidth: 26 },
          7: { halign: 'center', cellWidth: 24 },
        }
      : {
          0: { halign: 'center', cellWidth: 8 },
          1: { cellWidth: 56 },
          2: { halign: 'center', cellWidth: 18 },
          3: { halign: 'center', cellWidth: 16, fontStyle: 'bold' },
          4: { halign: 'center', cellWidth: 32 },
          5: { cellWidth: 28 },
          6: { halign: 'center', cellWidth: 24 },
        },
    didDrawPage: () => {
      const str = `Halaman ${doc.getNumberOfPages()} • Sistem Informasi SiMantri ${resolvedSchool.namaSekolah}`;
      doc.setFontSize(7.5);
      doc.setFont('times', 'italic');
      doc.text(str, pageWidth / 2, F4_PAPER_HEIGHT_MM - 8, { align: 'center' });
    },
  });

  const finalY = (doc as any).lastAutoTable.finalY + 10;
  let sigY = finalY;
  if (sigY + 38 > F4_PAPER_HEIGHT_MM - 15) {
    doc.addPage();
    sigY = 25;
  }

  const today = new Date().toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  doc.setFont('times', 'normal');
  doc.setFontSize(8.5);
  const coordTitle =
    domainFilter === 'literasi'
      ? 'Koordinator Literasi,'
      : domainFilter === 'numerasi'
      ? 'Koordinator Numerasi,'
      : 'Koordinator Literasi & Numerasi,';

  doc.text('Mengetahui,', MARGIN_LEFT_MM + 8, sigY);
  doc.text(coordTitle, MARGIN_LEFT_MM + 8, sigY + 4.5);

  const rightSigX = pageWidth - MARGIN_RIGHT_MM - 60;
  doc.text(`Tumijajar, ${today}`, rightSigX, sigY);
  doc.text(`Kepala ${resolvedSchool.namaSekolah},`, rightSigX, sigY + 4.5);

  const coordSigner = resolveLitNumCoordinatorSigner(
    coordinatorContext?.currentUser,
    coordinatorContext?.teachers || []
  );

  sigY += 25;
  doc.setFont('times', 'bold');
  doc.text(coordSigner.nama, MARGIN_LEFT_MM + 8, sigY);
  doc.text(resolvedSchool.kepalaSekolah, rightSigX, sigY);
  doc.setFont('times', 'normal');
  doc.text(`NIP. ${coordSigner.nip}`, MARGIN_LEFT_MM + 8, sigY + 4);
  doc.text(`NIP. ${resolvedSchool.nipKepalaSekolah}`, rightSigX, sigY + 4);

  const dateTag = new Date().toISOString().split('T')[0];
  const fileTag = domainFilter === 'literasi' ? 'Literasi' : domainFilter === 'numerasi' ? 'Numerasi' : 'LitNum';
  doc.save(`Rekap_${fileTag}_SMANTRI_${dateTag}.pdf`);
}
