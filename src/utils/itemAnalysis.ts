import { Assessment, EssayRubricItem, MCQQuestionItem, Submission } from '../types';

export function cleanFormulaString(text: string): string {
  if (!text) return '';
  return text
    .replace(/\$\$(.*?)\$\$/g, '$1')
    .replace(/\$(.*?)\$/g, '$1')
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\delta/g, 'δ')
    .replace(/\\Delta/g, 'Δ')
    .replace(/\\sigma/g, 'σ')
    .replace(/\\mu/g, 'μ')
    .replace(/\\theta/g, 'θ')
    .replace(/\\pi/g, 'π')
    .replace(/\\times/g, '×')
    .replace(/\\div/g, '÷')
    .replace(/\\ge/g, '≥')
    .replace(/\\le/g, '≤')
    .replace(/\\neq/g, '≠')
    .replace(/\\approx/g, '≈')
    .replace(/r_{11}/g, 'r₁₁')
    .replace(/r_11/g, 'r₁₁')
    .replace(/\\bar{x}/g, 'x̄')
    .replace(/\\sigma\^2/g, 'σ²')
    .replace(/\\sum/g, 'Σ')
    .replace(/\\sqrt/g, '√')
    .replace(/\\/g, '');
}

export type AssessmentMode = 'SUMATIF' | 'FORMATIF';
export type AssessmentQuestionStructure = 'PG' | 'ESSAY' | 'CAMPURAN';
export type PsychometricVerdict = 'DITERIMA' | 'DIREVISI' | 'DIBUANG';

export interface OptionDistribution {
  option: string;
  count: number;
  percentage: number;
  upperCount: number;
  lowerCount: number;
  isKey: boolean;
  isEffectiveDistractor: boolean;
}

export interface ItemAnalysisData {
  itemNumber: number;
  rawNumber?: number;
  questionType: 'MCQ' | 'Essay';
  topic?: string;
  questionText?: string;
  answerKey?: string;
  maxScore: number;
  totalStudents: number;
  correctCount: number; // For MCQ or full/mastery count
  avgScore?: number;
  rubricCompletionPct?: number; // For Essay: (avgScore / maxScore) * 100
  difficultyIndex: number; // p value: 0.0 to 1.0
  difficultyCategory: 'Sangat Mudah' | 'Mudah' | 'Sedang' | 'Sukar' | 'Sangat Sukar';
  discriminationIndex: number; // d value: -1.0 to +1.0
  discriminationCategory: 'Sangat Baik' | 'Baik' | 'Cukup' | 'Jelek / Dibuang';
  upperGroupCorrectPct: number;
  lowerGroupCorrectPct: number;
  distractors?: OptionDistribution[];
  distractorStatusSummary?: 'EFEKTIF' | 'TIDAK EFEKTIF' | 'N/A';
  recommendation: 'Soal Ideal (Simpan)' | 'Perlu Direvisi' | 'Dibuang / Diganti';
  psychometricVerdict?: PsychometricVerdict;
  recommendationNotes: string;
  formativeMisconceptionNote?: string;
}

export interface StudentItemMapping {
  studentId: string;
  studentName: string;
  nisn: string;
  kelas: string;
  pgCorrectNumbers: number[];
  pgIncorrectNumbers: number[];
  essayFullItems: Array<{ nomor: number; skor: number; maxScore: number }>;
  essayPartialItems: Array<{ nomor: number; skor: number; maxScore: number; catatan?: string }>;
  essayZeroItems: Array<{ nomor: number; skor: number; maxScore: number; catatan?: string }>;
  rawScoreTotal: number;
  idealMaxScore: number;
  finalScore: number; // 0-100 percentage
  statusKetuntasan: 'TUNTAS' | 'REMEDIAL';
  unmasteredItems: Array<{ nomor: number; type: 'MCQ' | 'Essay'; topic: string; reason: string }>;
  formativeDiagnostics: string[];
}

export interface RemedialPengayaanPlan {
  kktp: number;
  passCount: number;
  remedialCount: number;
  passRatePct: number;
  remedialStudents: Array<{
    studentId: string;
    studentName: string;
    kelas: string;
    finalScore: number;
    failedItemNumbers: number[];
    recommendedTopics: string[];
  }>;
  pengayaanStudents: Array<{
    studentId: string;
    studentName: string;
    kelas: string;
    finalScore: number;
  }>;
  teacherFeedbackNotes: string[];
}

export interface AssessmentItemAnalysisSummary {
  assessmentId: string;
  assessmentTitle: string;
  mataPelajaran: string;
  kelas: string;
  jenis: Assessment['jenis'];
  mode: AssessmentMode;
  questionStructure: AssessmentQuestionStructure;
  kktp: number;
  idealMaxScore: number;
  groupSplitRule: string;
  totalSubmissions: number;
  avgDifficulty: number;
  avgDiscrimination: number;
  countIdeal: number;
  countRevise: number;
  countDiscard: number;
  items: ItemAnalysisData[];
  studentMappings: StudentItemMapping[];
  remedialPlan: RemedialPengayaanPlan;
}

export interface ItemAnalysisOptions {
  mode?: AssessmentMode;
  kktp?: number;
}

interface UnifiedQuestionSpec {
  displayNumber: number;
  rawNumber: number;
  type: 'MCQ' | 'Essay';
  topic: string;
  text: string;
  answerKey: string;
  maxScore: number;
  mcq?: MCQQuestionItem;
  essay?: EssayRubricItem;
}

function buildUnifiedQuestionList(assessment: Assessment, submissions: Submission[]): UnifiedQuestionSpec[] {
  const mcqList = [...(assessment.mcqQuestions || [])].sort((a, b) => a.nomor - b.nomor);
  const essayList = [...(assessment.essayRubrik || [])].sort((a, b) => a.nomor - b.nomor);

  // Also infer item numbers from submissions if rubric/question list is sparse
  const inferredMcqNums = new Set<number>();
  const inferredEssayNums = new Set<number>();
  submissions.forEach((sub) => {
    sub.studentAnswers?.forEach((a) => inferredMcqNums.add(a.nomor));
    sub.itemScores?.forEach((s) => inferredEssayNums.add(s.nomor));
  });

  const specs: UnifiedQuestionSpec[] = [];
  const usedDisplayNumbers = new Set<number>();

  if (mcqList.length > 0) {
    mcqList.forEach((q) => {
      usedDisplayNumbers.add(q.nomor);
      specs.push({
        displayNumber: q.nomor,
        rawNumber: q.nomor,
        type: 'MCQ',
        topic: cleanFormulaString(q.soal || `Butir PG No. ${q.nomor}`).slice(0, 72),
        text: cleanFormulaString(q.soal || `Butir Soal PG Nomor ${q.nomor}`),
        answerKey: cleanFormulaString(q.kunci || '-'),
        maxScore: q.skor || 1,
        mcq: q,
      });
    });
  } else if (inferredMcqNums.size > 0) {
    Array.from(inferredMcqNums)
      .sort((a, b) => a - b)
      .forEach((num) => {
        usedDisplayNumbers.add(num);
        specs.push({
          displayNumber: num,
          rawNumber: num,
          type: 'MCQ',
          topic: `Butir PG Nomor ${num}`,
          text: `Butir Soal Pilihan Ganda Nomor ${num}`,
          answerKey: '-',
          maxScore: 1,
        });
      });
  }

  const maxMcqDisplay = specs.reduce((m, s) => Math.max(m, s.displayNumber), 0);

  if (essayList.length > 0) {
    essayList.forEach((r) => {
      const displayNumber = usedDisplayNumbers.has(r.nomor) ? maxMcqDisplay + r.nomor : r.nomor;
      usedDisplayNumbers.add(displayNumber);
      specs.push({
        displayNumber,
        rawNumber: r.nomor,
        type: 'Essay',
        topic: cleanFormulaString(r.soal || `Uraian No. ${r.nomor}`).slice(0, 72),
        text: cleanFormulaString(r.soal || `Butir Soal Uraian Nomor ${r.nomor}`),
        answerKey: cleanFormulaString(r.kunciJawaban || '-'),
        maxScore: r.skorMaks || 10,
        essay: r,
      });
    });
  } else if (inferredEssayNums.size > 0) {
    Array.from(inferredEssayNums)
      .sort((a, b) => a - b)
      .forEach((num) => {
        const displayNumber = usedDisplayNumbers.has(num) ? maxMcqDisplay + num : num;
        usedDisplayNumbers.add(displayNumber);
        specs.push({
          displayNumber,
          rawNumber: num,
          type: 'Essay',
          topic: `Butir Uraian Nomor ${num}`,
          text: `Butir Soal Uraian Nomor ${num}`,
          answerKey: '-',
          maxScore: 10,
        });
      });
  }

  // Fallback if completely empty assessment definition and no submissions
  if (specs.length === 0) {
    const isASTS = assessment.jenis === 'ASTS';
    const fallbackCount = assessment.jumlahSoal || (isASTS ? 10 : 50);
    for (let num = 1; num <= fallbackCount; num++) {
      specs.push({
        displayNumber: num,
        rawNumber: num,
        type: isASTS ? 'Essay' : 'MCQ',
        topic: `Butir Soal Nomor ${num}`,
        text: `Butir Soal Nomor ${num}`,
        answerKey: '-',
        maxScore: isASTS ? 10 : 1,
      });
    }
  }

  return specs;
}

function getStudentItemScore(sub: Submission, spec: UnifiedQuestionSpec): {
  scored: number;
  isMcqCorrect: boolean;
  mcqChoice: string;
  feedback?: string;
} {
  if (spec.type === 'MCQ') {
    const check = sub.studentAnswers?.find((a) => a.nomor === spec.rawNumber);
    const ans = (check?.jawabanSiswa || '').trim().toUpperCase();
    const key = (spec.mcq?.kunci || check?.kunci || '').trim().toUpperCase();
    const isCorrect = Boolean(check?.benar || (ans && key && ans === key));
    return {
      scored: isCorrect ? spec.maxScore : 0,
      isMcqCorrect: isCorrect,
      mcqChoice: ans,
    };
  }

  const itemScore = sub.itemScores?.find((s) => s.nomor === spec.rawNumber);
  const scored = itemScore ? Math.max(0, Math.min(spec.maxScore, itemScore.skor)) : 0;
  return {
    scored,
    isMcqCorrect: scored >= spec.maxScore * 0.75,
    mcqChoice: '',
    feedback: itemScore?.feedback,
  };
}

export function calculateItemAnalysis(
  assessment: Assessment,
  options: ItemAnalysisOptions = {}
): AssessmentItemAnalysisSummary {
  const mode: AssessmentMode = options.mode || 'SUMATIF';
  const kktp = typeof options.kktp === 'number' && !Number.isNaN(options.kktp)
    ? options.kktp
    : (assessment.kktp || 75);

  const submissions = (assessment.submissions || []).filter(
    (sub) =>
      sub.statusKoreksi &&
      (sub.statusKoreksi.startsWith('Sudah Dikoreksi') ||
        sub.statusKoreksi.startsWith('Sudah Diverifikasi'))
  );
  const totalSubmissions = submissions.length;
  const specs = buildUnifiedQuestionList(assessment, submissions);

  const hasMcq = specs.some((s) => s.type === 'MCQ');
  const hasEssay = specs.some((s) => s.type === 'Essay');
  const questionStructure: AssessmentQuestionStructure =
    hasMcq && hasEssay ? 'CAMPURAN' : hasEssay ? 'ESSAY' : 'PG';

  const idealMaxScore = specs.reduce((acc, s) => acc + s.maxScore, 0);
  const groupSplitRule =
    totalSubmissions <= 30
      ? '50% Kelompok Atas & 50% Kelompok Bawah (N ≤ 30)'
      : '27% Kelompok Atas & 27% Kelompok Bawah (N > 30)';

  if (totalSubmissions === 0) {
    const items: ItemAnalysisData[] = specs.map((spec) => ({
      itemNumber: spec.displayNumber,
      rawNumber: spec.rawNumber,
      questionType: spec.type,
      topic: spec.topic,
      questionText: spec.text,
      answerKey: spec.answerKey,
      maxScore: spec.maxScore,
      totalStudents: 0,
      correctCount: 0,
      avgScore: 0,
      rubricCompletionPct: 0,
      difficultyIndex: 0.5,
      difficultyCategory: 'Sedang',
      discriminationIndex: 0.35,
      discriminationCategory: 'Baik',
      upperGroupCorrectPct: 0.6,
      lowerGroupCorrectPct: 0.25,
      distractors:
        spec.type === 'MCQ'
          ? ['A', 'B', 'C', 'D', 'E'].map((opt) => ({
              option: opt,
              count: 0,
              percentage: 0,
              upperCount: 0,
              lowerCount: 0,
              isKey: opt === (spec.mcq?.kunci || 'A').toUpperCase(),
              isEffectiveDistractor: opt !== (spec.mcq?.kunci || 'A').toUpperCase(),
            }))
          : undefined,
      distractorStatusSummary: spec.type === 'MCQ' ? 'EFEKTIF' : 'N/A',
      recommendation: 'Soal Ideal (Simpan)',
      psychometricVerdict: 'DITERIMA',
      recommendationNotes: 'Belum ada data koreksi siswa. Butir soal siap diujikan.',
    }));

    return {
      assessmentId: assessment.id,
      assessmentTitle: assessment.judul,
      mataPelajaran: assessment.mataPelajaran,
      kelas: assessment.kelas,
      jenis: assessment.jenis,
      mode,
      questionStructure,
      kktp,
      idealMaxScore,
      groupSplitRule,
      totalSubmissions: 0,
      avgDifficulty: 0.5,
      avgDiscrimination: 0.35,
      countIdeal: specs.length,
      countRevise: 0,
      countDiscard: 0,
      items,
      studentMappings: [],
      remedialPlan: {
        kktp,
        passCount: 0,
        remedialCount: 0,
        passRatePct: 0,
        remedialStudents: [],
        pengayaanStudents: [],
        teacherFeedbackNotes: ['Menunggu data koreksi siswa masuk untuk menghasilkan diagnostik pembelajaran.'],
      },
    };
  }

  // 1. Compute student raw & percentage totals cleanly
  const studentComputed = submissions.map((sub) => {
    let rawTotal = 0;
    let hasItemLevelData = false;

    specs.forEach((spec) => {
      if (spec.type === 'MCQ' && sub.studentAnswers?.some((a) => a.nomor === spec.rawNumber)) {
        hasItemLevelData = true;
      }
      if (spec.type === 'Essay' && sub.itemScores?.some((s) => s.nomor === spec.rawNumber)) {
        hasItemLevelData = true;
      }
      const res = getStudentItemScore(sub, spec);
      rawTotal += res.scored;
    });

    const finalScore =
      hasItemLevelData && idealMaxScore > 0
        ? Math.round(((rawTotal / idealMaxScore) * 100) * 10) / 10
        : Math.round((sub.nilaiAkhir || 0) * 10) / 10;

    return {
      submission: sub,
      rawTotal,
      finalScore,
    };
  }).sort((a, b) => b.finalScore - a.finalScore);

  // 2. Determine Upper & Lower Groups using 50% rule for N <= 30, 27% rule for N > 30
  const groupSize =
    totalSubmissions <= 30
      ? Math.max(1, Math.floor(totalSubmissions / 2))
      : Math.max(1, Math.round(totalSubmissions * 0.27));

  const upperGroup = studentComputed.slice(0, groupSize);
  const lowerGroup = studentComputed.slice(Math.max(0, totalSubmissions - groupSize));

  // 3. Item-level psychometric analysis (Bagian B)
  const items: ItemAnalysisData[] = [];

  for (const spec of specs) {
    let difficultyIndex = 0;
    let upperGroupCorrectPct = 0;
    let lowerGroupCorrectPct = 0;
    let correctCount = 0;
    let avgScore = 0;
    let rubricCompletionPct: number | undefined = undefined;
    let distractors: OptionDistribution[] | undefined = undefined;
    let distractorStatusSummary: ItemAnalysisData['distractorStatusSummary'] = 'N/A';

    if (spec.type === 'MCQ') {
      const optionCounts: Record<string, { total: number; upper: number; lower: number }> = {
        A: { total: 0, upper: 0, lower: 0 },
        B: { total: 0, upper: 0, lower: 0 },
        C: { total: 0, upper: 0, lower: 0 },
        D: { total: 0, upper: 0, lower: 0 },
        E: { total: 0, upper: 0, lower: 0 },
      };

      submissions.forEach((sub) => {
        const res = getStudentItemScore(sub, spec);
        if (optionCounts[res.mcqChoice]) {
          optionCounts[res.mcqChoice].total++;
        }
        if (res.isMcqCorrect) {
          correctCount++;
        }
      });

      let upperCorrect = 0;
      upperGroup.forEach((item) => {
        const res = getStudentItemScore(item.submission, spec);
        if (optionCounts[res.mcqChoice]) optionCounts[res.mcqChoice].upper++;
        if (res.isMcqCorrect) upperCorrect++;
      });
      upperGroupCorrectPct = upperGroup.length > 0 ? upperCorrect / upperGroup.length : 0;

      let lowerCorrect = 0;
      lowerGroup.forEach((item) => {
        const res = getStudentItemScore(item.submission, spec);
        if (optionCounts[res.mcqChoice]) optionCounts[res.mcqChoice].lower++;
        if (res.isMcqCorrect) lowerCorrect++;
      });
      lowerGroupCorrectPct = lowerGroup.length > 0 ? lowerCorrect / lowerGroup.length : 0;

      difficultyIndex = totalSubmissions > 0 ? correctCount / totalSubmissions : 0;
      avgScore = Math.round((difficultyIndex * spec.maxScore) * 100) / 100;

      const officialKey = (spec.mcq?.kunci || 'A').trim().toUpperCase();
      distractors = ['A', 'B', 'C', 'D', 'E'].map((opt) => {
        const cnt = optionCounts[opt]?.total || 0;
        const up = optionCounts[opt]?.upper || 0;
        const low = optionCounts[opt]?.lower || 0;
        const pct = totalSubmissions > 0 ? (cnt / totalSubmissions) * 100 : 0;
        const isKey = opt === officialKey;
        const isEffective = !isKey && pct >= 5 && low >= up;

        return {
          option: opt,
          count: cnt,
          percentage: Math.round(pct * 10) / 10,
          upperCount: up,
          lowerCount: low,
          isKey,
          isEffectiveDistractor: isEffective,
        };
      });

      const nonKeyDistractors = distractors.filter((d) => !d.isKey);
      const effectiveCount = nonKeyDistractors.filter((d) => d.isEffectiveDistractor).length;
      distractorStatusSummary = effectiveCount > 0 ? 'EFEKTIF' : 'TIDAK EFEKTIF';
    } else {
      let sumScore = 0;
      submissions.forEach((sub) => {
        const res = getStudentItemScore(sub, spec);
        sumScore += res.scored;
        if (res.scored >= spec.maxScore * 0.75) {
          correctCount++;
        }
      });

      avgScore = totalSubmissions > 0 ? Math.round((sumScore / totalSubmissions) * 100) / 100 : 0;
      difficultyIndex = totalSubmissions > 0 && spec.maxScore > 0 ? sumScore / (totalSubmissions * spec.maxScore) : 0;
      rubricCompletionPct = Math.round(difficultyIndex * 1000) / 10;

      let upperSum = 0;
      upperGroup.forEach((item) => {
        upperSum += getStudentItemScore(item.submission, spec).scored;
      });
      upperGroupCorrectPct =
        upperGroup.length > 0 && spec.maxScore > 0 ? upperSum / (upperGroup.length * spec.maxScore) : 0;

      let lowerSum = 0;
      lowerGroup.forEach((item) => {
        lowerSum += getStudentItemScore(item.submission, spec).scored;
      });
      lowerGroupCorrectPct =
        lowerGroup.length > 0 && spec.maxScore > 0 ? lowerSum / (lowerGroup.length * spec.maxScore) : 0;
    }

    difficultyIndex = Math.min(1, Math.max(0, difficultyIndex));
    let discriminationIndex = upperGroupCorrectPct - lowerGroupCorrectPct;
    discriminationIndex = Math.min(1, Math.max(-1, discriminationIndex));

    let difficultyCategory: ItemAnalysisData['difficultyCategory'] = 'Sedang';
    if (difficultyIndex > 0.85) difficultyCategory = 'Sangat Mudah';
    else if (difficultyIndex > 0.70) difficultyCategory = 'Mudah';
    else if (difficultyIndex >= 0.30) difficultyCategory = 'Sedang';
    else if (difficultyIndex >= 0.15) difficultyCategory = 'Sukar';
    else difficultyCategory = 'Sangat Sukar';

    let discriminationCategory: ItemAnalysisData['discriminationCategory'] = 'Baik';
    if (discriminationIndex >= 0.40) discriminationCategory = 'Sangat Baik';
    else if (discriminationIndex >= 0.30) discriminationCategory = 'Baik';
    else if (discriminationIndex >= 0.20) discriminationCategory = 'Cukup';
    else discriminationCategory = 'Jelek / Dibuang';

    let recommendation: ItemAnalysisData['recommendation'] = 'Soal Ideal (Simpan)';
    let psychometricVerdict: PsychometricVerdict = 'DITERIMA';
    let recommendationNotes =
      'Soal memiliki daya pembeda baik dan tingkat kesukaran proporsional. Layak disimpan ke bank soal resmi.';

    if (discriminationIndex < 0.20) {
      recommendation = 'Dibuang / Diganti';
      psychometricVerdict = 'DIBUANG';
      recommendationNotes =
        'Daya pembeda rendah/negatif (kelompok bawah menjawab lebih baik dibanding kelompok atas). Soal berpotensi ambigu atau salah kunci dan perlu diganti.';
    } else if (difficultyIndex < 0.20) {
      recommendation = 'Perlu Direvisi';
      psychometricVerdict = 'DIREVISI';
      recommendationNotes =
        'Soal terlalu sukar (mayoritas siswa gagal mencapai indikator). Tinjau kejelasan stimulus, bahasa, atau rubrik penskoran.';
    } else if (difficultyIndex > 0.80) {
      recommendation = 'Perlu Direvisi';
      psychometricVerdict = 'DIREVISI';
      recommendationNotes =
        'Soal terlalu mudah (hampir seluruh siswa menjawab sempurna). Tingkatkan level kognitif HOTS atau ketajaman distraktor.';
    } else if (discriminationIndex < 0.30) {
      recommendation = 'Perlu Direvisi';
      psychometricVerdict = 'DIREVISI';
      recommendationNotes =
        'Daya pembeda cukup (0.20 - 0.29). Perlu penyempurnaan pada opsi pengecoh atau rincian rubrik.';
    }

    const formativeMisconceptionNote =
      difficultyIndex < 0.5
        ? `Mayoritas peserta didik belum menguasai indikator Soal No. ${spec.displayNumber} (${spec.topic}). Lakukan penguatan konsep di kelas.`
        : difficultyIndex < 0.75
        ? `Sebagian siswa masih melakukan kekeliruan parsial pada Soal No. ${spec.displayNumber}. Berikan umpan balik langkah pengerjaan.`
        : `Penguasaan konsep pada Soal No. ${spec.displayNumber} sudah kuat (${Math.round(difficultyIndex * 100)}%).`;

    items.push({
      itemNumber: spec.displayNumber,
      rawNumber: spec.rawNumber,
      questionType: spec.type,
      topic: spec.topic,
      questionText: spec.text,
      answerKey: spec.answerKey,
      maxScore: spec.maxScore,
      totalStudents: totalSubmissions,
      correctCount,
      avgScore,
      rubricCompletionPct,
      difficultyIndex,
      difficultyCategory,
      discriminationIndex,
      discriminationCategory,
      upperGroupCorrectPct,
      lowerGroupCorrectPct,
      distractors,
      distractorStatusSummary,
      recommendation,
      psychometricVerdict,
      recommendationNotes: cleanFormulaString(recommendationNotes),
      formativeMisconceptionNote,
    });
  }

  // 4. Bagian A: Pemetaan Jawaban Individu Siswa
  const studentMappings: StudentItemMapping[] = submissions.map((sub) => {
    const pgCorrectNumbers: number[] = [];
    const pgIncorrectNumbers: number[] = [];
    const essayFullItems: Array<{ nomor: number; skor: number; maxScore: number }> = [];
    const essayPartialItems: Array<{ nomor: number; skor: number; maxScore: number; catatan?: string }> = [];
    const essayZeroItems: Array<{ nomor: number; skor: number; maxScore: number; catatan?: string }> = [];
    const unmasteredItems: Array<{ nomor: number; type: 'MCQ' | 'Essay'; topic: string; reason: string }> = [];
    const formativeDiagnostics: string[] = [];

    let rawScoreTotal = 0;
    let hasItemLevelData = false;

    specs.forEach((spec) => {
      const res = getStudentItemScore(sub, spec);
      rawScoreTotal += res.scored;

      if (spec.type === 'MCQ') {
        if (sub.studentAnswers?.some((a) => a.nomor === spec.rawNumber)) hasItemLevelData = true;
        if (res.isMcqCorrect) {
          pgCorrectNumbers.push(spec.displayNumber);
        } else {
          pgIncorrectNumbers.push(spec.displayNumber);
          unmasteredItems.push({
            nomor: spec.displayNumber,
            type: 'MCQ',
            topic: spec.topic,
            reason: res.mcqChoice ? `Menjawab ${res.mcqChoice} (Kunci: ${spec.answerKey})` : 'Tidak dijawab / Salah',
          });
          formativeDiagnostics.push(
            `No. ${spec.displayNumber} (PG): Miskonsepsi/keliru memilih ${res.mcqChoice || 'kosong'} pada topik "${spec.topic}".`
          );
        }
      } else {
        if (sub.itemScores?.some((s) => s.nomor === spec.rawNumber)) hasItemLevelData = true;
        if (res.scored >= spec.maxScore) {
          essayFullItems.push({ nomor: spec.displayNumber, skor: res.scored, maxScore: spec.maxScore });
        } else if (res.scored > 0) {
          essayPartialItems.push({
            nomor: spec.displayNumber,
            skor: res.scored,
            maxScore: spec.maxScore,
            catatan: res.feedback,
          });
          if (res.scored < spec.maxScore * 0.75) {
            unmasteredItems.push({
              nomor: spec.displayNumber,
              type: 'Essay',
              topic: spec.topic,
              reason: res.feedback || `Skor parsial ${res.scored}/${spec.maxScore}`,
            });
          }
          formativeDiagnostics.push(
            `No. ${spec.displayNumber} (Uraian ${res.scored}/${spec.maxScore}): ${res.feedback || `Jawaban belum mencakup seluruh indikator rubrik pada "${spec.topic}".`}`
          );
        } else {
          essayZeroItems.push({
            nomor: spec.displayNumber,
            skor: 0,
            maxScore: spec.maxScore,
            catatan: res.feedback,
          });
          unmasteredItems.push({
            nomor: spec.displayNumber,
            type: 'Essay',
            topic: spec.topic,
            reason: res.feedback || `Skor 0/${spec.maxScore} (Kosong/Tidak Tepat)`,
          });
          formativeDiagnostics.push(
            `No. ${spec.displayNumber} (Uraian 0/${spec.maxScore}): ${res.feedback || `Perlu bimbingan konsep dasar pada topik "${spec.topic}".`}`
          );
        }
      }
    });

    const finalScore =
      hasItemLevelData && idealMaxScore > 0
        ? Math.round(((rawScoreTotal / idealMaxScore) * 100) * 10) / 10
        : Math.round((sub.nilaiAkhir || 0) * 10) / 10;

    return {
      studentId: sub.studentId,
      studentName: sub.studentName || sub.namaSiswa || 'Siswa',
      nisn: sub.nisn || '-',
      kelas: sub.kelas || assessment.kelas,
      pgCorrectNumbers,
      pgIncorrectNumbers,
      essayFullItems,
      essayPartialItems,
      essayZeroItems,
      rawScoreTotal: Math.round(rawScoreTotal * 10) / 10,
      idealMaxScore,
      finalScore,
      statusKetuntasan: finalScore >= kktp ? 'TUNTAS' : 'REMEDIAL',
      unmasteredItems,
      formativeDiagnostics,
    };
  });

  // 5. Bagian C: Rencana Tindak Lanjut (Remedial & Pengayaan)
  const remedialStudents = studentMappings
    .filter((s) => s.statusKetuntasan === 'REMEDIAL')
    .map((s) => ({
      studentId: s.studentId,
      studentName: s.studentName,
      kelas: s.kelas,
      finalScore: s.finalScore,
      failedItemNumbers: s.unmasteredItems.map((u) => u.nomor),
      recommendedTopics: Array.from(new Set(s.unmasteredItems.map((u) => u.topic))),
    }));

  const pengayaanStudents = studentMappings
    .filter((s) => s.statusKetuntasan === 'TUNTAS')
    .map((s) => ({
      studentId: s.studentId,
      studentName: s.studentName,
      kelas: s.kelas,
      finalScore: s.finalScore,
    }));

  const passCount = pengayaanStudents.length;
  const remedialCount = remedialStudents.length;
  const passRatePct = totalSubmissions > 0 ? Math.round((passCount / totalSubmissions) * 1000) / 10 : 0;

  const hardestItems = [...items]
    .sort((a, b) => a.difficultyIndex - b.difficultyIndex)
    .slice(0, 3);

  const teacherFeedbackNotes: string[] = [
    mode === 'FORMATIF'
      ? `Diagnostik Formatif: ${passRatePct}% peserta didik telah melampaui ambang batas (${kktp}), sedangkan ${remedialCount} siswa memerlukan scaffolding terfokus.`
      : `Ketuntasan Sumatif: ${passCount} siswa TUNTAS (${passRatePct}%) dan ${remedialCount} siswa mengikuti program REMEDIAL pada KKTP ${kktp}.`,
    ...hardestItems
      .filter((it) => it.difficultyIndex < 0.65)
      .map(
        (it) =>
          `Prioritas Ulasan Materi — Soal No. ${it.itemNumber} (Tingkat Kesukaran p=${it.difficultyIndex.toFixed(2)}): ${it.topic}.`
      ),
  ];

  const avgDifficulty = items.reduce((acc, curr) => acc + curr.difficultyIndex, 0) / items.length;
  const avgDiscrimination = items.reduce((acc, curr) => acc + curr.discriminationIndex, 0) / items.length;

  const countIdeal = items.filter((i) => i.recommendation === 'Soal Ideal (Simpan)').length;
  const countRevise = items.filter((i) => i.recommendation === 'Perlu Direvisi').length;
  const countDiscard = items.filter((i) => i.recommendation === 'Dibuang / Diganti').length;

  return {
    assessmentId: assessment.id,
    assessmentTitle: assessment.judul,
    mataPelajaran: assessment.mataPelajaran,
    kelas: assessment.kelas,
    jenis: assessment.jenis,
    mode,
    questionStructure,
    kktp,
    idealMaxScore,
    groupSplitRule,
    totalSubmissions,
    avgDifficulty,
    avgDiscrimination,
    countIdeal,
    countRevise,
    countDiscard,
    items,
    studentMappings,
    remedialPlan: {
      kktp,
      passCount,
      remedialCount,
      passRatePct,
      remedialStudents,
      pengayaanStudents,
      teacherFeedbackNotes,
    },
  };
}
