import { Assessment, LitNumRecord, RaporPendidikanDoc, Student, ClassItem } from '../types';
import { createMasterStudentMatcher, detectGradeLevel, resolveCanonicalClassName } from './masterDataMatcher';

export interface CohortLevelStat {
  tingkat: string; // 'Kelas X (Fase E)' | 'Kelas XI (Fase F)' | 'Kelas XII (Fase F)'
  registeredStudents: number;
  totalStudents: number;
  totalLitTests: number;
  avgLitScore: number;
  totalNumTests: number;
  avgNumScore: number;
  litCompetenceRate: number; // % Mahir + Cakap (>= 70 Kemendikdasmen)
  numCompetenceRate: number; // % Mahir + Cakap (>= 70 Kemendikdasmen)
}

export interface ScenarioSimulationResult {
  scenarioName: string;
  description: string;
  projectedLitCompetencePercent: number;
  projectedLitScore: number;
  projectedNumCompetencePercent: number;
  projectedNumScore: number;
}

export interface RaporSourceBreakdown {
  cbtLitCount: number;
  cbtNumCount: number;
  excelLitCount: number;
  excelNumCount: number;
  cbtOnlyStudents: number;
  excelOnlyStudents: number;
  dualSourceStudents: number;
  draftCbtIncludedCount: number;
  finalCbtIncludedCount: number;
  excludedUnmatchedCount: number;
  latestUpdateDate: string | null;
  litEmpiricalWeightPercent: number;
  numEmpiricalWeightPercent: number;
}

export interface HistoricalRaporPoint {
  tahun: number;
  skorLiterasi: number;
  litCompetence: number;
  skorNumerasi: number;
  numCompetence: number;
}

export interface RaporPendidikanEstimation {
  schoolName: string;
  npsn: string;
  baselineYear: number;
  targetYear: number; // Estimasi periode berikutnya = baselineYear + 1
  uploadedRaporYear: number | null;
  baselineLabel: string;
  targetPeriodLabel: string;
  hasRealBaseline: boolean;

  // Baseline Data (from uploaded latest official Kemendikdasmen RAPOR-PBD Excel)
  baselineLitScore: number;
  baselineLitCompetencePercent: number; // Mahir + Cakap %
  baselineLitBand: string;
  baselineLitMahirPercent: number;
  baselineLitCakapPercent: number;
  baselineLitDasarPercent: number;
  baselineLitIntervensiPercent: number;

  baselineNumScore: number;
  baselineNumCompetencePercent: number; // Mahir + Cakap %
  baselineNumBand: string;
  baselineNumMahirPercent: number;
  baselineNumCakapPercent: number;
  baselineNumDasarPercent: number;
  baselineNumIntervensiPercent: number;

  // Real-time Student Testing Statistics (Latest & Updated per student across CBT & Excel)
  totalStudentsRegistered: number;
  totalStudentsEvaluated: number;
  totalTestsEvaluated: number;
  totalLitTests: number;
  totalNumTests: number;
  avgStudentLitScore: number;
  avgStudentNumScore: number;
  avgStudentCombinedScore: number;
  litPassingRatePercent: number; // % siswa mencapai kompetensi minimum (Mahir + Cakap, skor >= 70)
  numPassingRatePercent: number; // % siswa mencapai kompetensi minimum (Mahir + Cakap, skor >= 70)
  liveLitMahirPercent: number;
  liveLitCakapPercent: number;
  liveLitDasarPercent: number;
  liveLitIntervensiPercent: number;
  liveNumMahirPercent: number;
  liveNumCakapPercent: number;
  liveNumDasarPercent: number;
  liveNumIntervensiPercent: number;

  sourceBreakdown: RaporSourceBreakdown;
  historicalYears: HistoricalRaporPoint[];

  // Cohort level breakdowns (Fase E & Fase F)
  cohortBreakdowns: CohortLevelStat[];

  // Next-Year Projected Estimations (Internal Predictive School Simulation aligned with Kemendikdasmen)
  literasiProjectedCompetencePercent: number; // % Siswa Mencapai Kompetensi Minimum (Mahir + Cakap)
  literasiProjectedScore: number; // Indeks Rapor Pendidikan A.1 (0-100)
  literasiProjectedBand: string;
  literasiMahirPercent: number;
  literasiCakapPercent: number;
  literasiDasarPercent: number;
  literasiIntervensiPercent: number;
  literasiGrowthDelta: number; // vs baseline (% poin)

  numerasiProjectedCompetencePercent: number; // % Siswa Mencapai Kompetensi Minimum (Mahir + Cakap)
  numerasiProjectedScore: number; // Indeks Rapor Pendidikan A.2 (0-100)
  numerasiProjectedBand: string;
  numerasiMahirPercent: number;
  numerasiCakapPercent: number;
  numerasiDasarPercent: number;
  numerasiIntervensiPercent: number;
  numerasiGrowthDelta: number; // vs baseline (% poin)

  // Simulation Scenarios (What-if strategic projections)
  scenarios: ScenarioSimulationResult[];

  spmStatusLiterasi: 'Tuntas / Sangat Baik' | 'Tercapai Penuh (Baik)' | 'Belum Tuntas (Sedang)' | 'Perlu Intervensi Khusus';
  spmStatusNumerasi: 'Tuntas / Sangat Baik' | 'Tercapai Penuh (Baik)' | 'Belum Tuntas (Sedang)' | 'Perlu Intervensi Khusus';

  disclaimer: string;
}

// Backward-compatible type alias
export type RaporPendidikanEstimation2026 = RaporPendidikanEstimation;

/**
 * Official Kemendikdasmen Rapor Pendidikan individual tier thresholds (0-100 scale):
 * - Mahir: >= 85 (Di atas kompetensi minimum)
 * - Cakap: 70 - 84 (Mencapai kompetensi minimum)
 * - Dasar: 40 - 69 (Di bawah kompetensi minimum)
 * - Perlu Intervensi Khusus: < 40 (Jauh di bawah kompetensi minimum)
 */
export const KEMENDIKDASMEN_COMPETENCE_MIN_SCORE = 70;
export const KEMENDIKDASMEN_MAHIR_MIN_SCORE = 85;
export const KEMENDIKDASMEN_DASAR_MIN_SCORE = 40;

function normalizeKey(str: string): string {
  return (str || '').toLowerCase().replace(/[^a-z0-9]/g, '').trim();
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

function parseTimestampMs(dateStr?: string, isoTimestamp?: string): number {
  if (isoTimestamp) {
    const t = Date.parse(isoTimestamp);
    if (!isNaN(t)) return t;
  }
  if (dateStr) {
    const t = Date.parse(normalizeDateStr(dateStr));
    if (!isNaN(t)) return t;
  }
  return 0;
}

/**
 * Official Kemendikdasmen Rapor Pendidikan Satuan Pendidikan Predicate (A.1 & A.2 SMA/SMK)
 * Baik: >= 70% mencapai kompetensi minimum (Mahir + Cakap)
 * Sedang: 40% - 69.9%
 * Kurang: < 40%
 */
export function getKemendikdasmenBand(competencePercent: number): string {
  if (competencePercent >= 85) return 'Baik (Mencapai Kompetensi Minimum - Unggul)';
  if (competencePercent >= 70) return 'Baik (Mencapai Kompetensi Minimum)';
  if (competencePercent >= 40) return 'Sedang (Sebagian Mencapai Kompetensi Minimum)';
  return 'Kurang (Perlu Intervensi Khusus)';
}

function normalizeFourBandsExact(m: number, c: number, d: number, i: number): {
  mahir: number;
  cakap: number;
  dasar: number;
  intervensi: number;
} {
  const mVal = Math.max(0, m);
  const cVal = Math.max(0, c);
  const dVal = Math.max(0, d);
  const iVal = Math.max(0, i);
  const total = mVal + cVal + dVal + iVal;
  if (total <= 0) {
    return { mahir: 35, cakap: 35, dasar: 20, intervensi: 10 };
  }
  const mahir = Math.round((mVal / total) * 1000) / 10;
  const cakap = Math.round((cVal / total) * 1000) / 10;
  const dasar = Math.round((dVal / total) * 1000) / 10;
  const intervensi = Math.max(0, Math.round((100 - (mahir + cakap + dasar)) * 10) / 10);
  return { mahir, cakap, dasar, intervensi };
}

interface ResolvedStudentAttempt {
  studentKey: string;
  studentName: string;
  kelas: string;
  domain: 'literasi' | 'numerasi';
  score: number;
  date: string;
  timestampMs: number;
  sourceKind: 'cbt' | 'excel';
  isFinal: boolean;
}

/**
 * Calculates next-year Kemendikdasmen Rapor Pendidikan estimation automatically
 * from:
 * 1. Latest official uploaded Rapor Pendidikan documents (multi-year trend + baseline, e.g. 2025, 2026 -> predicts 2027).
 * 2. Latest & updated student Literasi/Numerasi results from BOTH CBT (state.assessments + live_test) AND uploaded Excel.
 * 3. Official Kemendikdasmen 4-tier competency rules (Mahir + Cakap = % Mencapai Kompetensi Minimum).
 */
export function calculateNextYearRaporPendidikanEstimation(
  litnumRecords: LitNumRecord[] = [],
  raportDocs: RaporPendidikanDoc[] = [],
  assessments: Assessment[] = [],
  masterStudents: Student[] = [],
  masterClasses: ClassItem[] = [],
  preferredBaselineDocId?: string
): RaporPendidikanEstimation {
  const sortedDocsDesc = [...(raportDocs || [])].sort((a, b) => b.tahun - a.tahun);
  const sortedDocsAsc = [...sortedDocsDesc].reverse();
  const preferredDoc = preferredBaselineDocId
    ? sortedDocsDesc.find((d) => d.id === preferredBaselineDocId) || null
    : null;
  const latestBaselineDoc = preferredDoc || (sortedDocsDesc.length > 0 ? sortedDocsDesc[0] : null);
  const olderCandidates = latestBaselineDoc
    ? sortedDocsDesc.filter((d) => d.tahun < latestBaselineDoc.tahun)
    : [];
  const prevBaselineDoc = olderCandidates.length > 0 ? olderCandidates[0] : null;

  // Baseline matches the exact year of the uploaded Rapor Excel; next-period estimate stays neutral
  const uploadedRaporYear = latestBaselineDoc ? latestBaselineDoc.tahun : null;
  const baselineYear = uploadedRaporYear ?? new Date().getFullYear();
  const targetYear = baselineYear + 1;
  const targetPeriodLabel = 'Periode Selanjutnya';
  const baselineLabel = uploadedRaporYear
    ? `Rapor Pendidikan Tahun ${uploadedRaporYear}`
    : 'Data Siswa Terkini (Belum Ada File Rapor)';
  const schoolName = latestBaselineDoc?.namaSekolah || 'SMA NEGERI 3 TUMIJAJAR';
  const npsn = latestBaselineDoc?.npsn || '10809544';

  const rawBaseLitMahir = latestBaselineDoc?.literasiMahirPercent ?? 38.0;
  const rawBaseLitCakap = latestBaselineDoc?.literasiCakapPercent ?? 46.0;
  const rawBaseLitDasar = latestBaselineDoc?.literasiDasarPercent ?? 12.0;
  const rawBaseLitIntervensi = latestBaselineDoc?.literasiPerluIntervensiPercent ?? 4.0;
  const normBaseLit = normalizeFourBandsExact(rawBaseLitMahir, rawBaseLitCakap, rawBaseLitDasar, rawBaseLitIntervensi);

  const baseLitCompetence = Math.round((normBaseLit.mahir + normBaseLit.cakap) * 10) / 10;
  const baseLitScore = latestBaselineDoc?.skorLiterasi ?? baseLitCompetence;

  const rawBaseNumMahir = latestBaselineDoc?.numerasiMahirPercent ?? 34.0;
  const rawBaseNumCakap = latestBaselineDoc?.numerasiCakapPercent ?? 48.0;
  const rawBaseNumDasar = latestBaselineDoc?.numerasiDasarPercent ?? 14.0;
  const rawBaseNumIntervensi = latestBaselineDoc?.numerasiPerluIntervensiPercent ?? 4.0;
  const normBaseNum = normalizeFourBandsExact(rawBaseNumMahir, rawBaseNumCakap, rawBaseNumDasar, rawBaseNumIntervensi);

  const baseNumCompetence = Math.round((normBaseNum.mahir + normBaseNum.cakap) * 10) / 10;
  const baseNumScore = latestBaselineDoc?.skorNumerasi ?? baseNumCompetence;

  // Canonical Master Data Matcher (ensures evaluated students NEVER exceed Master Data roster)
  const matcher = createMasterStudentMatcher(masterStudents, masterClasses);
  const hasMasterRoster = matcher.masterStudents.length > 0;

  // Collect all attempts from both LitNumRecords (CBT live_test/cbt_system & Excel) AND Assessments (CBT DSMART/LitNum)
  const allAttempts: ResolvedStudentAttempt[] = [];
  let draftCbtCount = 0;
  let finalCbtCount = 0;
  let excludedUnmatchedCount = 0;

  (litnumRecords || []).forEach((rec) => {
    const match = matcher.matchStudent({
      studentId: rec.studentId,
      studentName: rec.studentName,
      kelas: rec.kelas,
    });
    if (hasMasterRoster && (!match.matched || !match.student)) {
      excludedUnmatchedCount++;
      return;
    }

    const score = typeof rec.score === 'number' && !isNaN(rec.score) ? Math.max(0, Math.min(100, Math.round(rec.score * 10) / 10)) : 0;
    const isExcel = rec.source === 'google_form_excel' || rec.source === 'manual_entry';
    const isFinal = rec.status === 'final' || (!rec.status && rec.source !== 'live_test');
    if (!isExcel) {
      if (isFinal) finalCbtCount++;
      else draftCbtCount++;
    }

    const key = match.student ? match.student.id : `ext_${normalizeKey(rec.studentName)}_${normalizeKey(rec.kelas || 'umum')}`;
    const resolvedName = match.student ? match.student.nama : rec.studentName;
    const resolvedClass = match.student ? match.student.kelas : (resolveCanonicalClassName(rec.kelas, masterClasses, false) || rec.kelas || 'X.1');
    const dateStr = normalizeDateStr(rec.date || rec.createdAt);
    const ts = parseTimestampMs(dateStr, rec.finalizedAt || rec.createdAt);

    allAttempts.push({
      studentKey: key,
      studentName: resolvedName,
      kelas: resolvedClass,
      domain: rec.type === 'numerasi' ? 'numerasi' : 'literasi',
      score,
      date: dateStr,
      timestampMs: ts,
      sourceKind: isExcel ? 'excel' : 'cbt',
      isFinal
    });
  });

  (assessments || []).forEach((asm) => {
    const titleLower = (asm.judul || '').toLowerCase();
    const mapelLower = (asm.mataPelajaran || '').toLowerCase();
    const isLitNum =
      asm.jenis === 'DSMART' ||
      titleLower.includes('literasi') ||
      titleLower.includes('numerasi') ||
      mapelLower.includes('literasi') ||
      mapelLower.includes('numerasi');

    if (!isLitNum || !Array.isArray(asm.submissions)) return;

    const domain: 'literasi' | 'numerasi' =
      mapelLower.includes('numerasi') || titleLower.includes('numerasi') ? 'numerasi' : 'literasi';

    asm.submissions.forEach((sub) => {
      const subName = sub.studentName || sub.namaSiswa || 'Siswa';
      const subClass = sub.kelas || asm.kelas || '';
      const match = matcher.matchStudent({
        studentId: sub.studentId,
        studentName: subName,
        kelas: subClass,
      });
      if (hasMasterRoster && (!match.matched || !match.student)) {
        excludedUnmatchedCount++;
        return;
      }

      const rawScore = typeof sub.nilaiAkhir === 'number' ? sub.nilaiAkhir : (sub as any).nilai;
      const score = typeof rawScore === 'number' && !isNaN(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore * 10) / 10)) : 0;
      const rawTimestamp = sub.finalizedAt || sub.waktuKoreksi || (sub as any).submittedAt;
      const dateStr = normalizeDateStr(rawTimestamp || asm.hariTanggal);
      const ts = parseTimestampMs(dateStr, rawTimestamp);
      const isFinal = sub.status === 'final' || (sub.status !== 'draft' && (typeof sub.nilaiAkhir === 'number' || Boolean(sub.statusKoreksi)));
      if (isFinal) finalCbtCount++;
      else draftCbtCount++;

      const key = match.student ? match.student.id : (sub.studentId || `ext_${normalizeKey(subName)}`);
      const resolvedName = match.student ? match.student.nama : subName;
      const resolvedClass = match.student ? match.student.kelas : (resolveCanonicalClassName(subClass, masterClasses, false) || subClass || 'X.1');

      allAttempts.push({
        studentKey: key,
        studentName: resolvedName,
        kelas: resolvedClass,
        domain,
        score,
        date: dateStr,
        timestampMs: ts,
        sourceKind: 'cbt',
        isFinal
      });
    });
  });

  // Resolve LATEST & UPDATED performance per unique student per domain
  // Priority: newer test date > newer timestamp > finalized > higher score on exact same day/timestamp
  const shouldReplace = (prev: ResolvedStudentAttempt, next: ResolvedStudentAttempt): boolean => {
    if (next.date !== prev.date) return next.date > prev.date;
    if (next.timestampMs !== prev.timestampMs) return next.timestampMs > prev.timestampMs;
    if (next.isFinal !== prev.isFinal) return next.isFinal;
    return next.score > prev.score;
  };

  const latestLitByStudent = new Map<string, ResolvedStudentAttempt>();
  const latestNumByStudent = new Map<string, ResolvedStudentAttempt>();
  const studentSourcesSeen = new Map<string, { hasCbt: boolean; hasExcel: boolean }>();
  let latestUpdateDate: string | null = null;

  allAttempts.forEach((att) => {
    if (att.date !== '1970-01-01' && (!latestUpdateDate || att.date > latestUpdateDate)) {
      latestUpdateDate = att.date;
    }
    const seen = studentSourcesSeen.get(att.studentKey) || { hasCbt: false, hasExcel: false };
    if (att.sourceKind === 'cbt') seen.hasCbt = true;
    else seen.hasExcel = true;
    studentSourcesSeen.set(att.studentKey, seen);

    const targetMap = att.domain === 'literasi' ? latestLitByStudent : latestNumByStudent;
    const prev = targetMap.get(att.studentKey);
    if (!prev || shouldReplace(prev, att)) {
      targetMap.set(att.studentKey, att);
    }
  });

  const latestLitList = Array.from(latestLitByStudent.values());
  const latestNumList = Array.from(latestNumByStudent.values());
  const uniqueEvaluatedStudents = new Set([...latestLitByStudent.keys(), ...latestNumByStudent.keys()]);

  let cbtOnlyStudents = 0;
  let excelOnlyStudents = 0;
  let dualSourceStudents = 0;
  uniqueEvaluatedStudents.forEach((k) => {
    const seen = studentSourcesSeen.get(k);
    if (seen?.hasCbt && seen?.hasExcel) dualSourceStudents++;
    else if (seen?.hasExcel) excelOnlyStudents++;
    else if (seen?.hasCbt) cbtOnlyStudents++;
  });

  const cbtLitCount = latestLitList.filter((a) => a.sourceKind === 'cbt').length;
  const excelLitCount = latestLitList.filter((a) => a.sourceKind === 'excel').length;
  const cbtNumCount = latestNumList.filter((a) => a.sourceKind === 'cbt').length;
  const excelNumCount = latestNumList.filter((a) => a.sourceKind === 'excel').length;

  // Student empirical averages & 4-tier counts (official Kemendikdasmen bands)
  const avgLitStudentScore = latestLitList.length > 0
    ? Math.round((latestLitList.reduce((acc, r) => acc + r.score, 0) / latestLitList.length) * 10) / 10
    : baseLitScore;

  const avgNumStudentScore = latestNumList.length > 0
    ? Math.round((latestNumList.reduce((acc, r) => acc + r.score, 0) / latestNumList.length) * 10) / 10
    : baseNumScore;

  const combinedStudentScores: number[] = [];
  uniqueEvaluatedStudents.forEach((studentKey) => {
    const l = latestLitByStudent.get(studentKey)?.score ?? null;
    const n = latestNumByStudent.get(studentKey)?.score ?? null;
    if (l !== null && n !== null) combinedStudentScores.push(Math.round(((l + n) / 2) * 10) / 10);
    else if (l !== null) combinedStudentScores.push(l);
    else if (n !== null) combinedStudentScores.push(n);
  });
  const avgStudentCombinedScore = combinedStudentScores.length > 0
    ? Math.round((combinedStudentScores.reduce((acc, s) => acc + s, 0) / combinedStudentScores.length) * 10) / 10
    : Math.round(((avgLitStudentScore + avgNumStudentScore) / 2) * 10) / 10;

  const litPassingCount = latestLitList.filter((r) => r.score >= KEMENDIKDASMEN_COMPETENCE_MIN_SCORE).length;
  const litPassingRate = latestLitList.length > 0
    ? Math.round((litPassingCount / latestLitList.length) * 1000) / 10
    : baseLitCompetence;

  const numPassingCount = latestNumList.filter((r) => r.score >= KEMENDIKDASMEN_COMPETENCE_MIN_SCORE).length;
  const numPassingRate = latestNumList.length > 0
    ? Math.round((numPassingCount / latestNumList.length) * 1000) / 10
    : baseNumCompetence;

  // Historical YoY velocity if 2+ official Rapor documents exist (dampened momentum)
  let annualLitTrend = 0;
  let annualNumTrend = 0;
  if (latestBaselineDoc && prevBaselineDoc && latestBaselineDoc.tahun > prevBaselineDoc.tahun) {
    const yearGap = latestBaselineDoc.tahun - prevBaselineDoc.tahun;
    const prevLitComp = Math.round(((prevBaselineDoc.literasiMahirPercent ?? 0) + (prevBaselineDoc.literasiCakapPercent ?? 0)) * 10) / 10 || prevBaselineDoc.skorLiterasi;
    const prevNumComp = Math.round(((prevBaselineDoc.numerasiMahirPercent ?? 0) + (prevBaselineDoc.numerasiCakapPercent ?? 0)) * 10) / 10 || prevBaselineDoc.skorNumerasi;
    annualLitTrend = Math.max(-10, Math.min(10, (baseLitCompetence - prevLitComp) / yearGap));
    annualNumTrend = Math.max(-10, Math.min(10, (baseNumCompetence - prevNumComp) / yearGap));
  }

  // Empirical weight based on cohort participation coverage (smooth curve 0 -> 0.65; up to 0.75 without baseline)
  const registeredCount = matcher.masterStudents.length > 0 ? matcher.masterStudents.length : uniqueEvaluatedStudents.size;
  const calcEmpiricalWeight = (nSample: number): number => {
    if (nSample <= 0 || registeredCount <= 0) return 0;
    const coverage = Math.min(1, nSample / Math.max(1, registeredCount));
    const maxCap = latestBaselineDoc ? 0.65 : 0.75;
    const rawW = 0.14 + (maxCap - 0.14) * Math.sqrt(coverage);
    return Math.min(maxCap, Math.round(rawW * 1000) / 1000);
  };

  const litEmpWeight = calcEmpiricalWeight(latestLitList.length);
  const numEmpWeight = calcEmpiricalWeight(latestNumList.length);

  // Compute live & blended Kemendikdasmen 4-tier distributions
  const calcDistribution = (
    attempts: ResolvedStudentAttempt[],
    baseM: number,
    baseC: number,
    baseD: number,
    baseI: number,
    empWeight: number,
    yoyTrend: number
  ) => {
    // Apply dampened historical momentum to baseline before live blending
    const trendShift = yoyTrend * 0.25;
    const trendAdjustedBase = normalizeFourBandsExact(
      Math.max(0, baseM + trendShift * 0.55),
      Math.max(0, baseC + trendShift * 0.45),
      Math.max(0, baseD - trendShift * 0.65),
      Math.max(0, baseI - trendShift * 0.35)
    );

    if (attempts.length === 0) {
      return {
        mahir: trendAdjustedBase.mahir,
        cakap: trendAdjustedBase.cakap,
        dasar: trendAdjustedBase.dasar,
        intervensi: trendAdjustedBase.intervensi,
        liveM: baseM,
        liveC: baseC,
        liveD: baseD,
        liveI: baseI
      };
    }

    const n = attempts.length;
    const mCount = attempts.filter((r) => r.score >= KEMENDIKDASMEN_MAHIR_MIN_SCORE).length;
    const cCount = attempts.filter((r) => r.score >= KEMENDIKDASMEN_COMPETENCE_MIN_SCORE && r.score < KEMENDIKDASMEN_MAHIR_MIN_SCORE).length;
    const dCount = attempts.filter((r) => r.score >= KEMENDIKDASMEN_DASAR_MIN_SCORE && r.score < KEMENDIKDASMEN_COMPETENCE_MIN_SCORE).length;
    const iCount = attempts.filter((r) => r.score < KEMENDIKDASMEN_DASAR_MIN_SCORE).length;

    const liveNorm = normalizeFourBandsExact(
      (mCount / n) * 100,
      (cCount / n) * 100,
      (dCount / n) * 100,
      (iCount / n) * 100
    );

    const baseWeight = 1 - empWeight;
    const blended = normalizeFourBandsExact(
      trendAdjustedBase.mahir * baseWeight + liveNorm.mahir * empWeight,
      trendAdjustedBase.cakap * baseWeight + liveNorm.cakap * empWeight,
      trendAdjustedBase.dasar * baseWeight + liveNorm.dasar * empWeight,
      trendAdjustedBase.intervensi * baseWeight + liveNorm.intervensi * empWeight
    );

    return {
      mahir: blended.mahir,
      cakap: blended.cakap,
      dasar: blended.dasar,
      intervensi: blended.intervensi,
      liveM: liveNorm.mahir,
      liveC: liveNorm.cakap,
      liveD: liveNorm.dasar,
      liveI: liveNorm.intervensi
    };
  };

  const litDist = calcDistribution(
    latestLitList,
    normBaseLit.mahir,
    normBaseLit.cakap,
    normBaseLit.dasar,
    normBaseLit.intervensi,
    litEmpWeight,
    annualLitTrend
  );

  const numDist = calcDistribution(
    latestNumList,
    normBaseNum.mahir,
    normBaseNum.cakap,
    normBaseNum.dasar,
    normBaseNum.intervensi,
    numEmpWeight,
    annualNumTrend
  );

  // Per official Kemendikdasmen standard:
  // Indikator A.1 & A.2 headline competence % === % Mahir + % Cakap
  const litProjectedCompetence = Math.round((litDist.mahir + litDist.cakap) * 10) / 10;
  const numProjectedCompetence = Math.round((numDist.mahir + numDist.cakap) * 10) / 10;

  // Projected Rapor A.1 / A.2 score aligned with Kemendikdasmen 0-100 competence scale
  const litProjectedScore = litProjectedCompetence;
  const numProjectedScore = numProjectedCompetence;

  // Growth deltas vs latest official baseline competence
  const litGrowthDelta = Math.round((litProjectedCompetence - baseLitCompetence) * 10) / 10;
  const numGrowthDelta = Math.round((numProjectedCompetence - baseNumCompetence) * 10) / 10;

  // Cohort level breakdowns (Kelas X / Fase E, Kelas XI / Fase F, Kelas XII / Fase F) using latest scores
  const cohortBreakdowns: CohortLevelStat[] = [
    { tingkat: 'Kelas X (Fase E)', prefix: 'X' as const },
    { tingkat: 'Kelas XI (Fase F)', prefix: 'XI' as const },
    { tingkat: 'Kelas XII (Fase F)', prefix: 'XII' as const }
  ].map(({ tingkat, prefix }) => {
    const isMatchingClass = (cName: string) => detectGradeLevel(cName) === prefix;

    const registeredInGrade = matcher.masterStudents.filter((s) => isMatchingClass(s.kelas)).length;
    const cLit = latestLitList.filter((r) => isMatchingClass(r.kelas));
    const cNum = latestNumList.filter((r) => isMatchingClass(r.kelas));
    const uniqueGradeStudents = new Set([...cLit, ...cNum].map((r) => r.studentKey));

    const avgLit = cLit.length > 0
      ? Math.round((cLit.reduce((s, r) => s + r.score, 0) / cLit.length) * 10) / 10
      : 0;

    const avgNum = cNum.length > 0
      ? Math.round((cNum.reduce((s, r) => s + r.score, 0) / cNum.length) * 10) / 10
      : 0;

    const litComp = cLit.length > 0
      ? Math.round((cLit.filter((r) => r.score >= KEMENDIKDASMEN_COMPETENCE_MIN_SCORE).length / cLit.length) * 1000) / 10
      : 0;

    const numComp = cNum.length > 0
      ? Math.round((cNum.filter((r) => r.score >= KEMENDIKDASMEN_COMPETENCE_MIN_SCORE).length / cNum.length) * 1000) / 10
      : 0;

    return {
      tingkat,
      registeredStudents: registeredInGrade,
      totalStudents: uniqueGradeStudents.size,
      totalLitTests: cLit.length,
      avgLitScore: avgLit,
      totalNumTests: cNum.length,
      avgNumScore: avgNum,
      litCompetenceRate: litComp,
      numCompetenceRate: numComp
    };
  });

  // Historical multi-year trajectory for YoY visualization
  const historicalYears: HistoricalRaporPoint[] = sortedDocsAsc.map((doc) => ({
    tahun: doc.tahun,
    skorLiterasi: doc.skorLiterasi,
    litCompetence: Math.round(((doc.literasiMahirPercent ?? 0) + (doc.literasiCakapPercent ?? 0)) * 10) / 10 || doc.skorLiterasi,
    skorNumerasi: doc.skorNumerasi,
    numCompetence: Math.round(((doc.numerasiMahirPercent ?? 0) + (doc.numerasiCakapPercent ?? 0)) * 10) / 10 || doc.skorNumerasi
  }));

  // What-if Scenarios for School Planning
  const scenarios: ScenarioSimulationResult[] = [
    {
      scenarioName: '1. Perkiraan Saat Ini (Periode Selanjutnya)',
      description: 'Perkiraan otomatis dari gabungan Rapor Pendidikan terbaru dan hasil CBT + upload Excel siswa terkini.',
      projectedLitCompetencePercent: litProjectedCompetence,
      projectedLitScore: litProjectedScore,
      projectedNumCompetencePercent: numProjectedCompetence,
      projectedNumScore: numProjectedScore
    },
    {
      scenarioName: '2. Skenario Intervensi Klinik LitNum (+5%)',
      description: 'Pendampingan khusus kelompok Dasar & Perlu Intervensi Khusus serta pengayaan wacana terjadwal setiap Selasa & Rabu.',
      projectedLitCompetencePercent: Math.min(100, Math.round((litProjectedCompetence + 5.0) * 10) / 10),
      projectedLitScore: Math.min(100, Math.round((litProjectedScore + 5.0) * 10) / 10),
      projectedNumCompetencePercent: Math.min(100, Math.round((numProjectedCompetence + 5.0) * 10) / 10),
      projectedNumScore: Math.min(100, Math.round((numProjectedScore + 5.0) * 10) / 10)
    },
    {
      scenarioName: '3. Skenario Transformasi Deep Learning & Kombel (+10%)',
      description: 'Integrasi penuh pembelajaran kontekstual berbasis literasi-numerasi lintas mapel dan supervisi Kombel berkala.',
      projectedLitCompetencePercent: Math.min(100, Math.round((litProjectedCompetence + 10.0) * 10) / 10),
      projectedLitScore: Math.min(100, Math.round((litProjectedScore + 10.0) * 10) / 10),
      projectedNumCompetencePercent: Math.min(100, Math.round((numProjectedCompetence + 10.0) * 10) / 10),
      projectedNumScore: Math.min(100, Math.round((numProjectedScore + 10.0) * 10) / 10)
    }
  ];

  const spmStatusLiterasi: RaporPendidikanEstimation['spmStatusLiterasi'] =
    litProjectedCompetence >= 85
      ? 'Tuntas / Sangat Baik'
      : litProjectedCompetence >= 70
      ? 'Tercapai Penuh (Baik)'
      : litProjectedCompetence >= 40
      ? 'Belum Tuntas (Sedang)'
      : 'Perlu Intervensi Khusus';

  const spmStatusNumerasi: RaporPendidikanEstimation['spmStatusNumerasi'] =
    numProjectedCompetence >= 85
      ? 'Tuntas / Sangat Baik'
      : numProjectedCompetence >= 70
      ? 'Tercapai Penuh (Baik)'
      : numProjectedCompetence >= 40
      ? 'Belum Tuntas (Sedang)'
      : 'Perlu Intervensi Khusus';

  return {
    schoolName,
    npsn,
    baselineYear,
    targetYear,
    uploadedRaporYear,
    baselineLabel,
    targetPeriodLabel,
    hasRealBaseline: Boolean(latestBaselineDoc),

    baselineLitScore: baseLitScore,
    baselineLitCompetencePercent: baseLitCompetence,
    baselineLitBand: getKemendikdasmenBand(baseLitCompetence),
    baselineLitMahirPercent: normBaseLit.mahir,
    baselineLitCakapPercent: normBaseLit.cakap,
    baselineLitDasarPercent: normBaseLit.dasar,
    baselineLitIntervensiPercent: normBaseLit.intervensi,

    baselineNumScore: baseNumScore,
    baselineNumCompetencePercent: baseNumCompetence,
    baselineNumBand: getKemendikdasmenBand(baseNumCompetence),
    baselineNumMahirPercent: normBaseNum.mahir,
    baselineNumCakapPercent: normBaseNum.cakap,
    baselineNumDasarPercent: normBaseNum.dasar,
    baselineNumIntervensiPercent: normBaseNum.intervensi,

    totalStudentsRegistered: registeredCount,
    totalStudentsEvaluated: uniqueEvaluatedStudents.size,
    totalTestsEvaluated: allAttempts.length,
    totalLitTests: latestLitList.length,
    totalNumTests: latestNumList.length,
    avgStudentLitScore: avgLitStudentScore,
    avgStudentNumScore: avgNumStudentScore,
    avgStudentCombinedScore,
    litPassingRatePercent: litPassingRate,
    numPassingRatePercent: numPassingRate,
    liveLitMahirPercent: litDist.liveM,
    liveLitCakapPercent: litDist.liveC,
    liveLitDasarPercent: litDist.liveD,
    liveLitIntervensiPercent: litDist.liveI,
    liveNumMahirPercent: numDist.liveM,
    liveNumCakapPercent: numDist.liveC,
    liveNumDasarPercent: numDist.liveD,
    liveNumIntervensiPercent: numDist.liveI,

    sourceBreakdown: {
      cbtLitCount,
      cbtNumCount,
      excelLitCount,
      excelNumCount,
      cbtOnlyStudents,
      excelOnlyStudents,
      dualSourceStudents,
      draftCbtIncludedCount: draftCbtCount,
      finalCbtIncludedCount: finalCbtCount,
      excludedUnmatchedCount,
      latestUpdateDate,
      litEmpiricalWeightPercent: Math.round(litEmpWeight * 100),
      numEmpiricalWeightPercent: Math.round(numEmpWeight * 100)
    },
    historicalYears,
    cohortBreakdowns,

    literasiProjectedCompetencePercent: litProjectedCompetence,
    literasiProjectedScore: litProjectedScore,
    literasiProjectedBand: getKemendikdasmenBand(litProjectedCompetence),
    literasiMahirPercent: litDist.mahir,
    literasiCakapPercent: litDist.cakap,
    literasiDasarPercent: litDist.dasar,
    literasiIntervensiPercent: litDist.intervensi,
    literasiGrowthDelta: litGrowthDelta,

    numerasiProjectedCompetencePercent: numProjectedCompetence,
    numerasiProjectedScore: numProjectedScore,
    numerasiProjectedBand: getKemendikdasmenBand(numProjectedCompetence),
    numerasiMahirPercent: numDist.mahir,
    numerasiCakapPercent: numDist.cakap,
    numerasiDasarPercent: numDist.dasar,
    numerasiIntervensiPercent: numDist.intervensi,
    numerasiGrowthDelta: numGrowthDelta,

    scenarios,
    spmStatusLiterasi,
    spmStatusNumerasi,

    disclaimer:
      `Perhatian Resmi: Estimasi proyeksi Rapor Pendidikan ${targetPeriodLabel} ini merupakan kalkulasi analitik internal sekolah (${schoolName}) berbasis penggabungan otomatis data terbaru siswa dari CBT & unggahan Excel dengan ${uploadedRaporYear ? `baseline resmi Rapor Pendidikan Tahun ${uploadedRaporYear}` : 'data siswa terkini sekolah'} sesuai kaidah perhitungan Kompetensi Minimum (% Mahir + % Cakap) Kemendikdasmen RI. BUKAN MERUPAKAN RILIS RESMI KEMENDIKDASMEN RI.`
  };
}

// Backward-compatible wrapper alias
export const calculate2026RaporPendidikanEstimation = calculateNextYearRaporPendidikanEstimation;
