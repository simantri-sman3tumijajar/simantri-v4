import {
  DailyClassAttendance,
  HistoricalLegerImportRecord,
  HistoricalLegerStudentRow,
  Student,
  StudentGradeRecord,
  SubjectGradeRecapSheet,
  TPConfig,
} from '../types';
import { isClassMatch } from './classHelper';

export type CompetencyStyleType = 'deep_learning' | 'kurikulum_merdeka' | 'narasi_rapor';

export const DEFAULT_EKSKUL_LIST = [
  'Seni Tari',
  'Paskibra',
  'Futsal',
  'Badminton',
  'Tataboga',
  'PMR',
  'Volly',
  'English Club',
];

export const cleanCanonicalText = (str?: string): string =>
  String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/**
 * Checks whether a class name belongs to Kelas X (Grade 10, Fase E).
 * Explicitly excludes XI and XII.
 */
export const isKelasX = (className?: string): boolean => {
  const c = String(className || '').trim().toUpperCase();
  if (!c) return false;
  if (/^XII\b|^XI\b|^11\b|^12\b/.test(c)) return false;
  return /^(X|10)(\b|[.\-\s_]|$)/i.test(c) || c.startsWith('X.') || c.startsWith('X-') || c.startsWith('X ');
};

/**
 * Dynamic context-bound export filename builder.
 * Pattern: [Jenis_Dokumen]_[Kelas]_[Mapel]_[Semester]_[TahunAjaran].[ext]
 */
export const buildDynamicExportFileName = (params: {
  jenisDokumen: string;
  kelas?: string;
  mapel?: string;
  semester?: string;
  tahunAjaran?: string;
  ext: 'xlsx' | 'pdf';
}): string => {
  const cleanSegment = (val?: string) =>
    String(val || '')
      .trim()
      .replace(/[\/\\:*?"<>|]+/g, '-')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '');

  const parts = [
    cleanSegment(params.jenisDokumen),
    cleanSegment(params.kelas),
    cleanSegment(params.mapel),
    cleanSegment(params.semester),
    cleanSegment(params.tahunAjaran),
  ].filter(Boolean);

  return `${parts.join('_')}.${params.ext}`;
};

export interface StudentCalculatedRow {
  studentId: string;
  nrh: number | null; // Average of filled TP1..TPN
  nrs: number | null; // Average of PTS & PAS
  absenCount: number | null; // Raw attendance count (O)
  nilaiAbsen: number | null; // (absenCount / totalAbsenPertemuan) * 100 (P)
  na: number | null; // Weighted NA (50% NRH + 30% NRS + 20% Absen) (Q)
  nar: number | null; // Katrol converted integer NAR (R)
  nilaiDeal: number | null; // Teacher manual final adjustment (S)
  nilaiFinal: number | null; // Effective final grade: nilaiDeal if set else nar (or rounded NA if katrol off)
  maxTPCode: string;
  minTPCode: string;
  hasAnyInput: boolean;
  isKelasX78Or79: boolean;
}

export interface KelasXValidationSummary {
  isKelasX: boolean;
  count78And79: number;
  maxAllowed: number;
  isExceeded: boolean;
  excessCount: number;
  affectedStudents: Array<{
    studentId: string;
    studentName: string;
    score: number;
    source: 'NILAI DEAL' | 'NAR';
  }>;
}

export interface SheetCalculationResult {
  activeTPKeys: string[];
  totalAbsenPertemuan: number;
  weightTPPercent: number;
  weightSemesterPercent: number;
  weightAbsenPercent: number;
  weightPTSPercent: number;
  weightPASPercent: number;
  useKatrol: boolean;
  katrolKkm: number;
  katrolNilaiHarapan: number;
  maxNa: number;
  minNa: number;
  byStudentId: Map<string, StudentCalculatedRow>;
  kelasXValidation: KelasXValidationSummary;
}

/**
 * Resolves sheet weights cleanly, handling both new 50/30/20 sheets and legacy 50/50 sheets.
 * If weightAbsenPercent is undefined:
 * - if legacy 50/50 had no absen inputs at all and weightAbsenPercent wasn't explicitly set, wait:
 *   Per prompt upgrade, Sheet 1 uses 50% NRH + 30% NRS + 20% Absen by default.
 *   We preserve any explicit custom weights if weightAbsenPercent is defined.
 */
export const resolveSheetWeights = (sheet: SubjectGradeRecapSheet) => {
  const hasExplicitAbsenWeight = typeof sheet.weightAbsenPercent === 'number' && !isNaN(sheet.weightAbsenPercent);
  const wTP = hasExplicitAbsenWeight
    ? Number(sheet.weightTPPercent ?? 50)
    : sheet.weightTPPercent === 50 && sheet.weightSemesterPercent === 50
    ? 50
    : Number(sheet.weightTPPercent ?? 50);
  const wSem = hasExplicitAbsenWeight
    ? Number(sheet.weightSemesterPercent ?? 30)
    : sheet.weightTPPercent === 50 && sheet.weightSemesterPercent === 50
    ? 30
    : Number(sheet.weightSemesterPercent ?? 30);
  const wAbs = hasExplicitAbsenWeight ? Number(sheet.weightAbsenPercent) : 20;

  const rawTotalAbsen =
    sheet.totalAbsenPertemuan !== undefined &&
    sheet.totalAbsenPertemuan !== null &&
    !isNaN(Number(sheet.totalAbsenPertemuan))
      ? Math.max(0, Number(sheet.totalAbsenPertemuan))
      : 8;

  return {
    weightTPPercent: wTP,
    weightSemesterPercent: wSem,
    weightAbsenPercent: wAbs,
    weightPTSPercent: Number(sheet.weightPTSPercent ?? 50),
    weightPASPercent: Number(sheet.weightPASPercent ?? 50),
    totalAbsenPertemuan: rawTotalAbsen,
    useKatrol: sheet.useKatrol !== false,
    katrolKkm: Number(sheet.katrolKkm ?? sheet.kktp ?? 78),
    katrolNilaiHarapan: Number(sheet.katrolNilaiHarapan ?? 90),
  };
};

/**
 * Single source of truth for Sheet 1/2/3/Leger calculations.
 */
export const calculateGradeRecapSheetMetrics = (
  sheet: SubjectGradeRecapSheet
): SheetCalculationResult => {
  const activeTPCount = Math.max(1, sheet.activeTPCount || 6);
  const activeTPKeys = Array.from({ length: activeTPCount }, (_, i) => `TP-${i + 1}`);
  const cfg = resolveSheetWeights(sheet);

  const records = sheet.studentRecords || [];

  // Pass 1: Compute NRH, NRS, Nilai Absen, NA, Max/Min TP per student
  interface RawPass {
    studentId: string;
    studentName: string;
    nrh: number | null;
    nrs: number | null;
    absenCount: number | null;
    nilaiAbsen: number | null;
    na: number | null;
    nilaiDeal: number | null;
    maxTPCode: string;
    minTPCode: string;
    hasAnyInput: boolean;
  }

  const rawRows: RawPass[] = records.map((record) => {
    const tpScores = record.tpScores || {};
    const tpEntries = activeTPKeys
      .map((code) => ({ code, val: tpScores[code] }))
      .filter((e): e is { code: string; val: number } => typeof e.val === 'number' && !isNaN(e.val));

    const nrh = tpEntries.length > 0 ? tpEntries.reduce((s, e) => s + e.val, 0) / tpEntries.length : null;

    let maxTPCode = '-';
    let minTPCode = '-';
    if (tpEntries.length > 0) {
      let maxVal = -Infinity;
      let minVal = Infinity;
      tpEntries.forEach((e) => {
        if (e.val > maxVal) {
          maxVal = e.val;
          maxTPCode = e.code;
        }
        if (e.val < minVal) {
          minVal = e.val;
          minTPCode = e.code;
        }
      });
    }

    const hasPts = typeof record.ptsScore === 'number' && !isNaN(record.ptsScore);
    const hasPas = typeof record.pasScore === 'number' && !isNaN(record.pasScore);
    const hasAbsen = typeof record.absenCount === 'number' && !isNaN(record.absenCount);
    const hasDeal = typeof record.nilaiDeal === 'number' && !isNaN(record.nilaiDeal);

    let nrs: number | null = null;
    if (hasPts || hasPas) {
      const ptsVal = hasPts ? Number(record.ptsScore) : 0;
      const pasVal = hasPas ? Number(record.pasScore) : 0;
      if (cfg.weightPTSPercent === 50 && cfg.weightPASPercent === 50) {
        nrs = (ptsVal + pasVal) / 2;
      } else {
        const denom = cfg.weightPTSPercent + cfg.weightPASPercent || 100;
        nrs = (ptsVal * cfg.weightPTSPercent + pasVal * cfg.weightPASPercent) / denom;
      }
    }

    const rawAbsenCount = hasAbsen ? Math.max(0, Number(record.absenCount)) : null;
    const absenCount =
      rawAbsenCount !== null
        ? cfg.totalAbsenPertemuan > 0
          ? Math.min(cfg.totalAbsenPertemuan, rawAbsenCount)
          : rawAbsenCount
        : null;
    const nilaiAbsen =
      absenCount !== null && cfg.totalAbsenPertemuan > 0
        ? Math.min(100, Math.max(0, (absenCount / cfg.totalAbsenPertemuan) * 100))
        : null;

    const hasMeaningfulAbsenInput =
      hasAbsen &&
      cfg.totalAbsenPertemuan > 0 &&
      ((absenCount !== null && absenCount > 0) || Boolean(record.manualFlags?.['ABSEN']));

    const hasAnyGradeInput = tpEntries.length > 0 || hasPts || hasPas || hasMeaningfulAbsenInput;

    let na: number | null = null;
    if (hasAnyGradeInput) {
      const nrhPart = nrh ?? 0;
      const nrsPart = nrs ?? 0;
      const absPart = nilaiAbsen ?? 0;
      const totalW = cfg.weightTPPercent + cfg.weightSemesterPercent + cfg.weightAbsenPercent;
      if (totalW > 0) {
        na =
          (cfg.weightTPPercent / totalW) * nrhPart +
          (cfg.weightSemesterPercent / totalW) * nrsPart +
          (cfg.weightAbsenPercent / totalW) * absPart;
      } else {
        na = 0.5 * nrhPart + 0.3 * nrsPart + 0.2 * absPart;
      }
    }

    return {
      studentId: record.studentId,
      studentName: record.studentName,
      nrh,
      nrs,
      absenCount,
      nilaiAbsen,
      na,
      nilaiDeal: hasDeal ? Math.round(Number(record.nilaiDeal)) : null,
      maxTPCode,
      minTPCode,
      hasAnyInput: hasAnyGradeInput || hasDeal,
    };
  });

  // Pass 2: Compute class MAX & MIN NA across students with input
  const validNas = rawRows.map((r) => r.na).filter((v): v is number => v !== null && !isNaN(v));
  const maxNa = validNas.length > 0 ? Math.max(...validNas) : 0;
  const minNa = validNas.length > 0 ? Math.min(...validNas) : 0;

  // Pass 3: Compute NAR (Katrol), nilaiFinal, and Kelas X 78/79 validation
  const byStudentId = new Map<string, StudentCalculatedRow>();
  const affectedStudents: KelasXValidationSummary['affectedStudents'] = [];
  const gradeXFlag = isKelasX(sheet.kelas);

  rawRows.forEach((raw) => {
    let nar: number | null = null;
    if (raw.na !== null) {
      if (cfg.useKatrol) {
        if (maxNa === minNa) {
          nar = Math.round(cfg.katrolKkm);
        } else {
          const converted =
            cfg.katrolKkm +
            ((raw.na - minNa) / (maxNa - minNa)) * (cfg.katrolNilaiHarapan - cfg.katrolKkm);
          nar = Math.round(converted);
        }
      } else {
        nar = Math.round(raw.na);
      }
    }

    const nilaiFinal = raw.nilaiDeal !== null ? raw.nilaiDeal : nar;
    const is78Or79 = nilaiFinal !== null && (nilaiFinal === 78 || nilaiFinal === 79);

    if (gradeXFlag && is78Or79 && nilaiFinal !== null) {
      affectedStudents.push({
        studentId: raw.studentId,
        studentName: raw.studentName,
        score: nilaiFinal,
        source: raw.nilaiDeal !== null ? 'NILAI DEAL' : 'NAR',
      });
    }

    byStudentId.set(raw.studentId, {
      studentId: raw.studentId,
      nrh: raw.nrh,
      nrs: raw.nrs,
      absenCount: raw.absenCount,
      nilaiAbsen: raw.nilaiAbsen,
      na: raw.na,
      nar,
      nilaiDeal: raw.nilaiDeal,
      nilaiFinal,
      maxTPCode: raw.maxTPCode,
      minTPCode: raw.minTPCode,
      hasAnyInput: raw.hasAnyInput,
      isKelasX78Or79: gradeXFlag && is78Or79,
    });
  });

  const count78And79 = affectedStudents.length;
  const maxAllowed = 3;

  return {
    activeTPKeys,
    totalAbsenPertemuan: cfg.totalAbsenPertemuan,
    weightTPPercent: cfg.weightTPPercent,
    weightSemesterPercent: cfg.weightSemesterPercent,
    weightAbsenPercent: cfg.weightAbsenPercent,
    weightPTSPercent: cfg.weightPTSPercent,
    weightPASPercent: cfg.weightPASPercent,
    useKatrol: cfg.useKatrol,
    katrolKkm: cfg.katrolKkm,
    katrolNilaiHarapan: cfg.katrolNilaiHarapan,
    maxNa,
    minNa,
    byStudentId,
    kelasXValidation: {
      isKelasX: gradeXFlag,
      count78And79,
      maxAllowed,
      isExceeded: gradeXFlag && count78And79 > maxAllowed,
      excessCount: Math.max(0, count78And79 - maxAllowed),
      affectedStudents,
    },
  };
};

/**
 * Generates student Capaian Kompetensi description from calculated MAX & MIN TP and TPConfigs.
 */
export const buildCompetencyDescription = (params: {
  record: StudentGradeRecord;
  calcRow?: StudentCalculatedRow;
  tpConfigs: TPConfig[];
  mataPelajaran: string;
  kktp?: number;
  style?: CompetencyStyleType;
}): string => {
  const { record, calcRow, tpConfigs, mataPelajaran, kktp = 78, style = 'kurikulum_merdeka' } = params;
  if (record.manualCompetencyDesc && record.manualCompetencyDesc.trim().length > 0) {
    return record.manualCompetencyDesc;
  }

  const maxTPCode = calcRow?.maxTPCode || '-';
  const minTPCode = calcRow?.minTPCode || '-';
  if (maxTPCode === '-' || (calcRow && calcRow.nrh === null)) {
    return '';
  }

  const maxDesc = tpConfigs.find((t) => t.code === maxTPCode)?.description || '';
  const minDesc = tpConfigs.find((t) => t.code === minTPCode)?.description || '';

  if (!maxDesc && !minDesc) {
    return `Menunjukkan penguasaan konsep yang mendalam dan penalaran kritis dalam pembelajaran ${mataPelajaran}.`;
  }

  const minScore = record.tpScores?.[minTPCode] ?? 0;
  const isMinTuntas = minScore >= kktp;
  const isSingleOrEqual = maxTPCode === minTPCode || !minDesc;

  if (style === 'deep_learning') {
    if (isSingleOrEqual) {
      return `Menunjukkan penalaran kritis dan pemahaman konseptual yang sangat mendalam dalam ${maxDesc}.`;
    }
    return isMinTuntas
      ? `Menunjukkan penalaran kritis dan pemahaman materi yang sangat mendalam secara berkesadaran dalam ${maxDesc}, serta telah menunjukkan penguasaan konsep yang matang dan bermakna dalam ${minDesc}.`
      : `Menunjukkan penalaran kritis dan pemahaman materi yang sangat mendalam secara berkesadaran dalam ${maxDesc}, namun masih memerlukan pendampingan lebih lanjut dan penguatan konsep secara terarah dalam ${minDesc}.`;
  }

  if (style === 'narasi_rapor') {
    if (isSingleOrEqual) {
      return `Peserta didik menunjukkan kemahiran analisis dan pemahaman kontekstual yang istimewa dalam ${maxDesc}.`;
    }
    return isMinTuntas
      ? `Peserta didik menunjukkan pencapaian istimewa dalam ${maxDesc}, serta mampu mengaplikasikan konsep dengan percaya diri dan mandiri pada ${minDesc}.`
      : `Peserta didik menunjukkan pencapaian istimewa dalam ${maxDesc}, serta memerlukan pendampingan berkala guna memantapkan kompetensi pada ${minDesc}.`;
  }

  // Default: kurikulum_merdeka
  if (isSingleOrEqual) {
    return `Menunjukkan penguasaan yang baik dalam ${maxDesc}.`;
  }
  return isMinTuntas
    ? `Menunjukkan penguasaan yang sangat baik dalam ${maxDesc}, serta menunjukkan pemahaman yang baik dalam ${minDesc}.`
    : `Menunjukkan penguasaan yang sangat baik dalam ${maxDesc}, namun perlu bimbingan/peningkatan lebih lanjut dalam ${minDesc}.`;
};

/**
 * Computes Sakit / Izin / Alpha (and Hadir count) from SiMantri dailyAttendances for a student.
 */
export const computeStudentAttendanceSummary = (
  student: Student,
  dailyAttendances: DailyClassAttendance[] | undefined,
  tahunAjaran?: string,
  semester?: 'Ganjil' | 'Genap'
): { hadir: number; sakit: number; izin: number; alpha: number; totalDays: number } => {
  if (!Array.isArray(dailyAttendances) || dailyAttendances.length === 0) {
    return { hadir: 0, sakit: 0, izin: 0, alpha: 0, totalDays: 0 };
  }

  let hadir = 0;
  let sakit = 0;
  let izin = 0;
  let alpha = 0;
  let totalDays = 0;

  const sNameClean = cleanCanonicalText(student.nama);
  const sNisn = String(student.nisn || '').replace(/\D/g, '');

  dailyAttendances.forEach((dayLog) => {
    if (!dayLog || !Array.isArray(dayLog.records)) return;
    if (tahunAjaran && dayLog.tahunAjaran && dayLog.tahunAjaran !== tahunAjaran) return;
    if (semester && dayLog.semester && dayLog.semester !== semester) return;
    if (!isClassMatch(dayLog.kelas, student.kelas)) return;

    const rec = dayLog.records.find(
      (r) =>
        r.studentId === student.id ||
        (sNisn && r.nisn && r.nisn.replace(/\D/g, '') === sNisn) ||
        cleanCanonicalText(r.nama) === sNameClean
    );

    if (rec) {
      totalDays++;
      const statusUpper = String(rec.status || '').toUpperCase();
      const noteLower = String(rec.keterangan || '').toLowerCase();
      if (statusUpper === 'D' || /dispen|tugas\s*sekolah|surat\s*tugas/.test(noteLower)) {
        hadir++;
      } else if (statusUpper === 'H' || statusUpper === 'T') {
        hadir++;
      } else if (statusUpper === 'S') {
        sakit++;
      } else if (statusUpper === 'I') {
        izin++;
      } else if (statusUpper === 'A') {
        alpha++;
      }
    }
  });

  return { hadir, sakit, izin, alpha, totalDays };
};

/**
 * Finds the matching Historical/Guide row for a current student (priority: NISN -> NIS -> normalized Name).
 */
export const findMatchingGuideRow = (
  student: { id?: string; nisn?: string; nis?: string; nama: string },
  guideRecord?: HistoricalLegerImportRecord | null
): HistoricalLegerStudentRow | null => {
  if (!guideRecord || !Array.isArray(guideRecord.records)) return null;

  const targetNisn = String(student.nisn || '').replace(/\D/g, '');
  const targetNis = String(student.nis || '').replace(/\D/g, '');
  const targetNameClean = cleanCanonicalText(student.nama);

  // 1. Direct studentId match
  if (student.id) {
    const byId = guideRecord.records.find((r) => r.studentId && r.studentId === student.id);
    if (byId) return byId;
  }

  // 2. NISN match
  if (targetNisn.length >= 4) {
    const byNisn = guideRecord.records.find(
      (r) => r.nisn && r.nisn.replace(/\D/g, '') === targetNisn
    );
    if (byNisn) return byNisn;
  }

  // 3. NIS match
  if (targetNis.length >= 3) {
    const byNis = guideRecord.records.find(
      (r) => r.nis && r.nis.replace(/\D/g, '') === targetNis
    );
    if (byNis) return byNis;
  }

  // 4. Exact canonical name match
  if (targetNameClean) {
    const exactName = guideRecord.records.find(
      (r) => cleanCanonicalText(r.nama) === targetNameClean
    );
    if (exactName) return exactName;

    // 5. Safe partial inclusion (>= 5 chars)
    if (targetNameClean.length >= 5) {
      const partialName = guideRecord.records.find((r) => {
        const rn = cleanCanonicalText(r.nama);
        return rn.length >= 5 && (rn.includes(targetNameClean) || targetNameClean.includes(rn));
      });
      if (partialName) return partialName;
    }
  }

  return null;
};

/**
 * Matches a current subject name to one of the subject keys detected in a Guide Leger.
 */
export const findMatchingGuideSubjectKey = (
  targetSubject: string,
  guideSubjects: string[]
): string | null => {
  if (!targetSubject || !Array.isArray(guideSubjects) || guideSubjects.length === 0) return null;
  const cTarget = cleanCanonicalText(targetSubject);

  const SYNONYMS: Record<string, string[]> = {
    pendidikanagamaislam: ['pai', 'pabp', 'agamaislam', 'islam', 'pabpislam'],
    pendidikanagamakristen: ['pak', 'pakr', 'agamakristen', 'kristen'],
    pendidikanagamakatolik: ['pkat', 'agamakatolik', 'katolik'],
    pendidikanpancasila: ['ppkn', 'pkn', 'pancasila'],
    bahasaindonesia: ['bindo', 'bind', 'bin', 'bahasaindonesia'],
    bahasainggris: ['bing', 'bahasainggris', 'english'],
    matematika: ['mtk', 'matematika', 'matematikawajib', 'matematikaumum'],
    matematikatingkatlanjut: ['mtklanjut', 'matematikapeminatan', 'matematikalanjut'],
    pendidikankesehatan: ['pjok', 'penjas', 'penjasorkes', 'olahraga'],
    pendidikanjasmaniolahragadankesehatan: ['pjok', 'penjas', 'penjasorkes', 'olahraga'],
    sejarah: ['sejarah', 'sej', 'sejarahindonesia'],
    senibudaya: ['senibudaya', 'sbk', 'senirupa', 'senimusik', 'senitari', 'seni'],
    informatika: ['informatika', 'tik'],
    prakaryadankewirausahaan: ['pkwu', 'prakarya'],
    bahasajerman: ['bjerman', 'jerman'],
    bahasajepang: ['bjepang', 'jepang'],
    bahasalampung: ['blampung', 'lampung'],
  };

  // 1. Exact canonical match
  for (const gs of guideSubjects) {
    if (cleanCanonicalText(gs) === cTarget) return gs;
  }

  // 2. Mutual substring inclusion
  for (const gs of guideSubjects) {
    const cGs = cleanCanonicalText(gs);
    if (cGs && cTarget && (cGs.includes(cTarget) || cTarget.includes(cGs))) return gs;
  }

  // 3. Synonym lookup
  for (const [canon, syns] of Object.entries(SYNONYMS)) {
    const isTargetInGroup = cTarget === canon || cTarget.includes(canon) || syns.some((s) => cTarget === s);
    if (isTargetInGroup) {
      for (const gs of guideSubjects) {
        const cGs = cleanCanonicalText(gs);
        if (cGs === canon || cGs.includes(canon) || syns.some((s) => cGs === s || cGs.includes(s))) {
          return gs;
        }
      }
    }
  }

  return null;
};
