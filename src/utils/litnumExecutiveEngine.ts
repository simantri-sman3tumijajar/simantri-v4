import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { LitNumRecord, Assessment, Student, SchoolInfo } from '../types';
import { getScoreDiagnosis } from './litnumRealtimeHelper';
import { F4_PAPER_WIDTH_MM, F4_PAPER_HEIGHT_MM, MARGIN_LEFT_MM, MARGIN_RIGHT_MM } from './pdfExport';

export type LitNumCategory = 'Mahir' | 'Cakap' | 'Dasar' | 'Perlu Intervensi Khusus';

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
  isTuntas: boolean; // combinedAverage >= kktp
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
  passingRate: number; // percentage of students meeting KKTP
  kktpThreshold: number;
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
    passingRate: number;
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
 */
export function detectClassTrack(className: string): { tingkat: 'X' | 'XI' | 'XII' | 'Lainnya'; jurusan: string } {
  const upper = (className || '').toUpperCase().trim();
  if (upper.startsWith('X-') || upper.startsWith('X ') || upper === 'X') {
    return { tingkat: 'X', jurusan: 'Fase E (Umum)' };
  }
  if (upper.startsWith('XI-') || upper.startsWith('XI ') || upper.includes('XI')) {
    if (upper.includes('MIPA') || upper.includes('IPA')) return { tingkat: 'XI', jurusan: 'Fase F (MIPA)' };
    if (upper.includes('IPS') || upper.includes('SOS')) return { tingkat: 'XI', jurusan: 'Fase F (IPS)' };
    return { tingkat: 'XI', jurusan: 'Fase F' };
  }
  if (upper.startsWith('XII-') || upper.startsWith('XII ') || upper.includes('XII')) {
    if (upper.includes('MIPA') || upper.includes('IPA')) return { tingkat: 'XII', jurusan: 'Fase F (MIPA)' };
    if (upper.includes('IPS') || upper.includes('SOS')) return { tingkat: 'XII', jurusan: 'Fase F (IPS)' };
    return { tingkat: 'XII', jurusan: 'Fase F' };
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
  kktpThreshold: number = 75
): {
  profiles: UnifiedLitNumStudentProfile[];
  stats: LitNumExecutiveStats;
} {
  // Map keyed by student primary identifier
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

  // 1. Initialize with Master Students from SiMantri
  masterStudents.forEach((s) => {
    const key = s.id;
    studentMap.set(key, {
      student: s,
      nis: s.examUsername || (s as any).nis || s.nisn?.substring(0, 6) || '-',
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

  // Helper lookup by normalized name + class & NISN
  const nameClassLookup = new Map<string, string>();
  masterStudents.forEach((s) => {
    const compositeKey = `${normalizeKey(s.nama)}_${normalizeKey(s.kelas)}`;
    nameClassLookup.set(compositeKey, s.id);
    if (s.nisn) nameClassLookup.set(`nisn_${s.nisn}`, s.id);
  });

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
      // Find matching student
      let matchedStudentId = sub.studentId;
      if (!studentMap.has(matchedStudentId)) {
        const compositeKey = `${normalizeKey(sub.studentName)}_${normalizeKey(sub.kelas || asm.kelas || '')}`;
        const foundId = nameClassLookup.get(compositeKey);
        if (foundId) matchedStudentId = foundId;
      }

      const rawScore = typeof sub.nilaiAkhir === 'number' ? sub.nilaiAkhir : (sub as any).nilai;
      const score = typeof rawScore === 'number' && !isNaN(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 0;
      const rawDate = sub.waktuKoreksi || (sub as any).submittedAt;
      const subDate = normalizeDateStr(rawDate ? String(rawDate) : asm.hariTanggal || new Date().toISOString().split('T')[0]);
      const subTs = parseTsMs(subDate, rawDate ? String(rawDate) : undefined);

      if (studentMap.has(matchedStudentId)) {
        const entry = studentMap.get(matchedStudentId)!;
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
      } else {
        // Create new student entry if not present in master
        const newKey = `cbt_${matchedStudentId}`;
        studentMap.set(newKey, {
          student: null,
          nis: '-',
          nisn: '-',
          nama: sub.studentName,
          kelas: sub.kelas || asm.kelas || 'X',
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
    });
  });

  // 3. Ingest Uploaded Spreadsheet Records (Google Form Excel / Imported files) & live_test records
  litnumRecords.forEach((rec) => {
    let matchedStudentId = rec.studentId;
    if (!studentMap.has(matchedStudentId)) {
      const compositeKey = `${normalizeKey(rec.studentName)}_${normalizeKey(rec.kelas || '')}`;
      const foundId = nameClassLookup.get(compositeKey);
      if (foundId) matchedStudentId = foundId;
    }

    const score = typeof rec.score === 'number' && !isNaN(rec.score) ? Math.max(0, Math.min(100, Math.round(rec.score))) : 0;
    const testDate = normalizeDateStr(rec.date || new Date().toISOString().split('T')[0]);
    const testTs = parseTsMs(testDate);
    const source: 'cbt_system' | 'google_form_excel' = rec.source === 'google_form_excel' ? 'google_form_excel' : 'cbt_system';

    if (studentMap.has(matchedStudentId)) {
      const entry = studentMap.get(matchedStudentId)!;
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
    } else {
      const newKey = `rec_${rec.id || rec.studentName}`;
      studentMap.set(newKey, {
        student: null,
        nis: '-',
        nisn: '-',
        nama: rec.studentName,
        kelas: rec.kelas || 'X',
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
  });

  // 4. Transform Map into Unified Profiles
  const profiles: UnifiedLitNumStudentProfile[] = [];
  studentMap.forEach((entry, key) => {
    const { tingkat, jurusan } = detectClassTrack(entry.kelas);

    const hasLit = entry.literasiScore !== null;
    const hasNum = entry.numerasiScore !== null;

    let combinedAverage: number | null = null;
    if (hasLit && hasNum) {
      combinedAverage = Math.round((entry.literasiScore! + entry.numerasiScore!) / 2);
    } else if (hasLit) {
      combinedAverage = entry.literasiScore;
    } else if (hasNum) {
      combinedAverage = entry.numerasiScore;
    }

    const capaianLiterasi = getLitNumCategory(entry.literasiScore);
    const capaianNumerasi = getLitNumCategory(entry.numerasiScore);
    const overallCapaian = getLitNumCategory(combinedAverage);

    const isTuntas = combinedAverage !== null ? combinedAverage >= kktpThreshold : false;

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
      isTuntas,
      primarySource,
      sourceLabel,
      lastTestDate,
      totalTestsCompleted: entry.testCount,
    });
  });

  // Sort default by Class then Student Name
  profiles.sort((a, b) => {
    if (a.kelas !== b.kelas) return a.kelas.localeCompare(b.kelas);
    return a.nama.localeCompare(b.nama);
  });

  // 5. Aggregate Analytics & Executive Statistics
  const totalRegisteredStudents = profiles.length;
  const testedProfiles = profiles.filter((p) => p.combinedAverage !== null);
  const totalTestedStudents = testedProfiles.length;
  const participationRate = totalRegisteredStudents > 0
    ? Math.round((totalTestedStudents / totalRegisteredStudents) * 100)
    : 0;

  const litScores = profiles.map((p) => p.literasiScore).filter((s): s is number => s !== null);
  const numScores = profiles.map((p) => p.numerasiScore).filter((s): s is number => s !== null);
  const combinedScores = testedProfiles.map((p) => p.combinedAverage!).filter((s) => !isNaN(s));

  const avgLiterasiScore = litScores.length > 0
    ? Math.round(litScores.reduce((a, b) => a + b, 0) / litScores.length)
    : 0;

  const avgNumerasiScore = numScores.length > 0
    ? Math.round(numScores.reduce((a, b) => a + b, 0) / numScores.length)
    : 0;

  const overallAverageScore = combinedScores.length > 0
    ? Math.round(combinedScores.reduce((a, b) => a + b, 0) / combinedScores.length)
    : 0;

  const tuntasCount = testedProfiles.filter((p) => p.isTuntas).length;
  const passingRate = totalTestedStudents > 0
    ? Math.round((tuntasCount / totalTestedStudents) * 100)
    : 0;

  // 4 Categories breakdown for Overall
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

  const categoryDistribution = {
    mahirCount,
    mahirPercent: totalTestedStudents > 0 ? Math.round((mahirCount / totalTestedStudents) * 100) : 0,
    cakapCount,
    cakapPercent: totalTestedStudents > 0 ? Math.round((cakapCount / totalTestedStudents) * 100) : 0,
    dasarCount,
    dasarPercent: totalTestedStudents > 0 ? Math.round((dasarCount / totalTestedStudents) * 100) : 0,
    intervensiCount,
    intervensiPercent: totalTestedStudents > 0 ? Math.round((intervensiCount / totalTestedStudents) * 100) : 0,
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

  // Per-Class Breakdown
  const classMap = new Map<string, UnifiedLitNumStudentProfile[]>();
  profiles.forEach((p) => {
    const list = classMap.get(p.kelas) || [];
    list.push(p);
    classMap.set(p.kelas, list);
  });

  const classBreakdown = Array.from(classMap.entries()).map(([kelas, members]) => {
    const testedMembers = members.filter((m) => m.combinedAverage !== null);
    const lit = testedMembers.map((m) => m.literasiScore).filter((s): s is number => s !== null);
    const num = testedMembers.map((m) => m.numerasiScore).filter((s): s is number => s !== null);
    const comb = testedMembers.map((m) => m.combinedAverage!).filter((s) => !isNaN(s));

    const avgLit = lit.length > 0 ? Math.round(lit.reduce((a, b) => a + b, 0) / lit.length) : 0;
    const avgNum = num.length > 0 ? Math.round(num.reduce((a, b) => a + b, 0) / num.length) : 0;
    const avgComb = comb.length > 0 ? Math.round(comb.reduce((a, b) => a + b, 0) / comb.length) : 0;
    const tuntas = testedMembers.filter((m) => m.isTuntas).length;

    return {
      kelas,
      totalStudents: members.length,
      testedStudents: testedMembers.length,
      avgLiterasi: avgLit,
      avgNumerasi: avgNum,
      avgCombined: avgComb,
      passingRate: testedMembers.length > 0 ? Math.round((tuntas / testedMembers.length) * 100) : 0,
    };
  });

  classBreakdown.sort((a, b) => a.kelas.localeCompare(b.kelas));

  return {
    profiles,
    stats: {
      totalRegisteredStudents,
      totalTestedStudents,
      participationRate,
      avgLiterasiScore,
      avgNumerasiScore,
      overallAverageScore,
      passingRate,
      kktpThreshold,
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
 * Generates an executive PDF report formatted for F4 Paper for official accountability to the Principal.
 */
export async function exportExecutiveLitNumPdfReport(
  profiles: UnifiedLitNumStudentProfile[],
  stats: LitNumExecutiveStats,
  school: SchoolInfo | undefined,
  filterDescription: string = 'Seluruh Rombel'
): Promise<void> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [F4_PAPER_WIDTH_MM, F4_PAPER_HEIGHT_MM],
  });

  const pageWidth = F4_PAPER_WIDTH_MM;
  const contentWidth = pageWidth - MARGIN_LEFT_MM - MARGIN_RIGHT_MM;
  let currentY = 14;

  // 1. Official Kop Surat SMAN 3 Tumijajar
  doc.setFont('times', 'bold');
  doc.setFontSize(10);
  doc.text('PEMERINTAH PROVINSI LAMPUNG', pageWidth / 2, currentY, { align: 'center' });
  currentY += 4.5;
  doc.text('DINAS PENDIDIKAN DAN KEBUDAYAAN', pageWidth / 2, currentY, { align: 'center' });
  currentY += 4.5;
  doc.setFontSize(12);
  doc.text(school?.namaSekolah || 'SMA NEGERI 3 TUMIJAJAR', pageWidth / 2, currentY, { align: 'center' });
  currentY += 4.5;
  doc.setFont('times', 'normal');
  doc.setFontSize(8.5);
  doc.text('NPSN: 10804474 • NSS: 301120408003 • Status Akreditasi: A (Amat Baik)', pageWidth / 2, currentY, { align: 'center' });
  currentY += 3.8;
  doc.text(school?.alamat || 'Jl. Raya Daya Sakti, Kec. Tumijajar, Kab. Tulang Bawang Barat, Lampung 34692', pageWidth / 2, currentY, { align: 'center' });
  currentY += 4;

  // Double border line
  doc.setLineWidth(0.8);
  doc.line(MARGIN_LEFT_MM, currentY, pageWidth - MARGIN_RIGHT_MM, currentY);
  currentY += 1;
  doc.setLineWidth(0.2);
  doc.line(MARGIN_LEFT_MM, currentY, pageWidth - MARGIN_RIGHT_MM, currentY);
  currentY += 7;

  // 2. Report Title & Meta
  doc.setFont('times', 'bold');
  doc.setFontSize(12);
  doc.text('LAPORAN HASIL ASESMEN LITERASI & NUMERASI (LITNUM)', pageWidth / 2, currentY, { align: 'center' });
  currentY += 4.5;
  doc.setFontSize(9.5);
  doc.setFont('times', 'normal');
  doc.text(`Tahun Pelajaran: ${school?.tahunAjaranAktif || '2026/2027'} • Semester: ${school?.semesterAktif || 'Ganjil'} • Filter: ${filterDescription}`, pageWidth / 2, currentY, { align: 'center' });
  currentY += 6;

  // 3. Executive KPI Summary Box
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(MARGIN_LEFT_MM, currentY, contentWidth, 24, 2, 2, 'FD');

  const colW = contentWidth / 4;
  const boxTop = currentY + 6;

  // KPI 1: Peserta
  doc.setFont('times', 'normal');
  doc.setFontSize(8);
  doc.text('TOTAL PESERTA TERDATA', MARGIN_LEFT_MM + colW * 0.5, boxTop, { align: 'center' });
  doc.setFont('times', 'bold');
  doc.setFontSize(14);
  doc.text(`${stats.totalTestedStudents} Siswa`, MARGIN_LEFT_MM + colW * 0.5, boxTop + 7, { align: 'center' });
  doc.setFontSize(7.5);
  doc.setFont('times', 'normal');
  doc.text(`Partisipasi: ${stats.participationRate}%`, MARGIN_LEFT_MM + colW * 0.5, boxTop + 12, { align: 'center' });

  // KPI 2: Rata-rata Literasi
  doc.text('RATA-RATA LITERASI', MARGIN_LEFT_MM + colW * 1.5, boxTop, { align: 'center' });
  doc.setFont('times', 'bold');
  doc.setFontSize(14);
  doc.text(`${stats.avgLiterasiScore}`, MARGIN_LEFT_MM + colW * 1.5, boxTop + 7, { align: 'center' });
  doc.setFontSize(7.5);
  doc.setFont('times', 'normal');
  doc.text(`Kategori: ${getLitNumCategory(stats.avgLiterasiScore)}`, MARGIN_LEFT_MM + colW * 1.5, boxTop + 12, { align: 'center' });

  // KPI 3: Rata-rata Numerasi
  doc.text('RATA-RATA NUMERASI', MARGIN_LEFT_MM + colW * 2.5, boxTop, { align: 'center' });
  doc.setFont('times', 'bold');
  doc.setFontSize(14);
  doc.text(`${stats.avgNumerasiScore}`, MARGIN_LEFT_MM + colW * 2.5, boxTop + 7, { align: 'center' });
  doc.setFontSize(7.5);
  doc.setFont('times', 'normal');
  doc.text(`Kategori: ${getLitNumCategory(stats.avgNumerasiScore)}`, MARGIN_LEFT_MM + colW * 2.5, boxTop + 12, { align: 'center' });

  // KPI 4: Ketuntasan KKTP
  doc.text('KETUNTASAN (KKTP >= 75)', MARGIN_LEFT_MM + colW * 3.5, boxTop, { align: 'center' });
  doc.setFont('times', 'bold');
  doc.setFontSize(14);
  doc.text(`${stats.passingRate}%`, MARGIN_LEFT_MM + colW * 3.5, boxTop + 7, { align: 'center' });
  doc.setFontSize(7.5);
  doc.setFont('times', 'normal');
  doc.text(`Rata2 Gabungan: ${stats.overallAverageScore}`, MARGIN_LEFT_MM + colW * 3.5, boxTop + 12, { align: 'center' });

  currentY += 28;

  // 4. Sebaran Spektrum Kemampuan Kemendikbudristek
  doc.setFont('times', 'bold');
  doc.setFontSize(9);
  doc.text('A. Ringkasan Spektrum Kemampuan Standar ANBK & Rapor Pendidikan', MARGIN_LEFT_MM, currentY);
  currentY += 3;

  autoTable(doc, {
    startY: currentY,
    margin: { left: MARGIN_LEFT_MM, right: MARGIN_RIGHT_MM },
    head: [['Spektrum Kemahiran', 'Rentang Skor', 'Literasi (Siswa)', 'Numerasi (Siswa)', 'Total Gabungan', 'Persentase']],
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
    bodyStyles: {
      fontSize: 8,
      font: 'times',
    },
    columnStyles: {
      0: { fontStyle: 'bold' },
      1: { halign: 'center' },
      2: { halign: 'center' },
      3: { halign: 'center' },
      4: { halign: 'center', fontStyle: 'bold' },
      5: { halign: 'center', fontStyle: 'bold' },
    },
  });

  currentY = (doc as any).lastAutoTable.finalY + 7;

  // 5. Tabel Rekapitulasi Nilai Siswa
  doc.setFont('times', 'bold');
  doc.setFontSize(9);
  doc.text('B. Daftar Nilai dan Rekapitulasi Hasil Asesmen Siswa', MARGIN_LEFT_MM, currentY);
  currentY += 3;

  const tableRows = profiles.map((p, idx) => [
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
    head: [['No', 'NIS', 'Nama Siswa', 'Kelas', 'Skor Lit', 'Skor Num', 'Rata2', 'Capaian Mutu', 'Sumber Data']],
    body: tableRows,
    theme: 'grid',
    headStyles: {
      fillColor: [67, 56, 202],
      textColor: [255, 255, 255],
      fontSize: 7.5,
      halign: 'center',
      font: 'times',
    },
    bodyStyles: {
      fontSize: 7.5,
      font: 'times',
    },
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
    didDrawPage: (data) => {
      // Footer page numbering
      const str = `Halaman ${doc.getNumberOfPages()} • Sistem Informasi SiMantri SMAN 3 Tumijajar`;
      doc.setFontSize(7.5);
      doc.setFont('times', 'italic');
      doc.text(str, pageWidth / 2, F4_PAPER_HEIGHT_MM - 8, { align: 'center' });
    },
  });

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

  // Left Signature: Koordinator LitNum
  doc.text('Mengetahui / Mengesahkan,', MARGIN_LEFT_MM + 8, sigY);
  doc.text('Koordinator Literasi & Numerasi,', MARGIN_LEFT_MM + 8, sigY + 4.5);
  doc.text('SMAN 3 Tumijajar', MARGIN_LEFT_MM + 8, sigY + 9);

  // Right Signature: Kepala Sekolah
  const rightSigX = pageWidth - MARGIN_RIGHT_MM - 60;
  doc.text(`Tumijajar, ${today}`, rightSigX, sigY);
  doc.text('Kepala SMAN 3 Tumijajar,', rightSigX, sigY + 4.5);

  sigY += 26;

  // Name Left
  doc.setFont('times', 'bold');
  doc.text('TIM KOORDINATOR LITNUM', MARGIN_LEFT_MM + 8, sigY);
  doc.setFont('times', 'normal');
  doc.text('NIP. -', MARGIN_LEFT_MM + 8, sigY + 4);

  // Name Right
  doc.setFont('times', 'bold');
  doc.text(school?.kepalaSekolah || 'Drs. H. KEPALA SEKOLAH, M.Pd.', rightSigX, sigY);
  doc.setFont('times', 'normal');
  doc.text(`NIP. ${school?.nipKepalaSekolah || '19700101 199503 1 001'}`, rightSigX, sigY + 4);

  // Save PDF
  const filename = `Laporan_Eksekutif_LitNum_SMANTRI_${new Date().toISOString().split('T')[0]}.pdf`;
  doc.save(filename);
}

/**
 * Generates an executive Excel spreadsheet file with 3 structured sheets:
 * 1. Rekapitulasi Siswa (Complete Student Scores & Lineage)
 * 2. Ringkasan Statistik (Executive KPI & Spectrum Metrics)
 * 3. Analisis per Rombel (Class-level Breakdown)
 */
export function exportExecutiveLitNumExcelReport(
  profiles: UnifiedLitNumStudentProfile[],
  stats: LitNumExecutiveStats,
  school: SchoolInfo | undefined
): void {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Rekapitulasi Siswa
  const studentData = profiles.map((p, idx) => ({
    'No': idx + 1,
    'NIS': p.nis,
    'NISN': p.nisn,
    'Nama Siswa': p.nama,
    'Kelas': p.kelas,
    'Tingkat': p.tingkat,
    'Jurusan / Fase': p.jurusan,
    'Skor Literasi': p.literasiScore !== null ? p.literasiScore : '',
    'Kategori Literasi': p.capaianLiterasi,
    'Skor Numerasi': p.numerasiScore !== null ? p.numerasiScore : '',
    'Kategori Numerasi': p.capaianNumerasi,
    'Nilai Rata-rata Gabungan': p.combinedAverage !== null ? p.combinedAverage : '',
    'Status Capaian Mutu': p.overallCapaian,
    'Status Ketuntasan (KKTP 75)': p.isTuntas ? 'TUNTAS' : 'BELUM TUNTAS',
    'Sumber Data': p.sourceLabel,
    'Tanggal Terakhir Tes': p.lastTestDate || '-',
    'Jumlah Sesi Dikerjakan': p.totalTestsCompleted,
  }));
  const wsStudents = XLSX.utils.json_to_sheet(studentData);
  XLSX.utils.book_append_sheet(wb, wsStudents, 'Rekap Siswa Terpadu');

  // Sheet 2: Ringkasan Eksekutif & Statistik
  const summaryData = [
    { 'Parameter Evaluasi': 'Nama Satuan Pendidikan', 'Nilai / Statistik': school?.namaSekolah || 'SMAN 3 Tumijajar' },
    { 'Parameter Evaluasi': 'Tahun Pelajaran', 'Nilai / Statistik': school?.tahunAjaranAktif || '2026/2027' },
    { 'Parameter Evaluasi': 'Semester', 'Nilai / Statistik': school?.semesterAktif || 'Ganjil' },
    { 'Parameter Evaluasi': 'Standar KKTP Kelulusan', 'Nilai / Statistik': stats.kktpThreshold },
    { 'Parameter Evaluasi': 'Total Siswa Terdaftar', 'Nilai / Statistik': stats.totalRegisteredStudents },
    { 'Parameter Evaluasi': 'Total Siswa Mengikuti Asesmen', 'Nilai / Statistik': stats.totalTestedStudents },
    { 'Parameter Evaluasi': 'Tingkat Partisipasi (%)', 'Nilai / Statistik': `${stats.participationRate}%` },
    { 'Parameter Evaluasi': 'Rata-rata Skor Literasi', 'Nilai / Statistik': stats.avgLiterasiScore },
    { 'Parameter Evaluasi': 'Rata-rata Skor Numerasi', 'Nilai / Statistik': stats.avgNumerasiScore },
    { 'Parameter Evaluasi': 'Rata-rata Gabungan LitNum', 'Nilai / Statistik': stats.overallAverageScore },
    { 'Parameter Evaluasi': 'Persentase Ketuntasan Siswa (%)', 'Nilai / Statistik': `${stats.passingRate}%` },
    { 'Parameter Evaluasi': 'Jumlah Siswa Mahir (85-100)', 'Nilai / Statistik': `${stats.categoryDistribution.mahirCount} (${stats.categoryDistribution.mahirPercent}%)` },
    { 'Parameter Evaluasi': 'Jumlah Siswa Cakap (70-84)', 'Nilai / Statistik': `${stats.categoryDistribution.cakapCount} (${stats.categoryDistribution.cakapPercent}%)` },
    { 'Parameter Evaluasi': 'Jumlah Siswa Dasar (40-69)', 'Nilai / Statistik': `${stats.categoryDistribution.dasarCount} (${stats.categoryDistribution.dasarPercent}%)` },
    { 'Parameter Evaluasi': 'Jumlah Siswa Perlu Intervensi (0-39)', 'Nilai / Statistik': `${stats.categoryDistribution.intervensiCount} (${stats.categoryDistribution.intervensiPercent}%)` },
    { 'Parameter Evaluasi': 'Data Murni CBT SiMantri', 'Nilai / Statistik': `${stats.sourceMetrics.cbtOnlyCount} siswa` },
    { 'Parameter Evaluasi': 'Data Murni Upload Google Form Excel', 'Nilai / Statistik': `${stats.sourceMetrics.excelOnlyCount} siswa` },
    { 'Parameter Evaluasi': 'Data Sinkronisasi Ganda (CBT + Excel)', 'Nilai / Statistik': `${stats.sourceMetrics.dualSyncedCount} siswa` },
  ];
  const wsSummary = XLSX.utils.json_to_sheet(summaryData);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Ringkasan Statistik');

  // Sheet 3: Analisis per Rombel
  const classData = stats.classBreakdown.map((c, idx) => ({
    'No': idx + 1,
    'Rombel / Kelas': c.kelas,
    'Total Siswa Terdaftar': c.totalStudents,
    'Siswa Telah Mengikuti': c.testedStudents,
    'Rata-rata Literasi': c.avgLiterasi,
    'Rata-rata Numerasi': c.avgNumerasi,
    'Rata-rata Gabungan': c.avgCombined,
    'Ketuntasan KKTP (%)': `${c.passingRate}%`,
  }));
  const wsClass = XLSX.utils.json_to_sheet(classData);
  XLSX.utils.book_append_sheet(wb, wsClass, 'Analisis per Rombel');

  const filename = `Laporan_Eksekutif_LitNum_SMANTRI_${new Date().toISOString().split('T')[0]}.xlsx`;
  XLSX.writeFile(wb, filename);
}
