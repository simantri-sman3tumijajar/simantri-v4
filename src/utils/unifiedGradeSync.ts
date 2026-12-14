import {
  AppState,
  Assessment,
  ExamMethodType,
  ExamSchedule,
  ItemScore,
  MCQAnswerCheck,
  MCQQuestionItem,
  Student,
  StudentGradeRecord,
  SubjectGradeRecapSheet,
  SubjectItem,
  Submission,
} from '../types';
import { isClassMatch } from './classHelper';
import { generateBloomDeepLearningCK, sanitizeCapaianKompetensi } from './capaianKompetensi';

/**
 * Resolve authoritative exam method ('CBT' | 'PAPER') across Assessment -> Schedule -> Subject.
 */
export function resolveExamMethod(
  subjectName?: string,
  assessment?: Partial<Assessment> | null,
  schedule?: Partial<ExamSchedule> | null,
  subjects?: SubjectItem[]
): ExamMethodType {
  if (assessment?.metode_ujian === 'PAPER' || assessment?.metode_ujian === 'CBT') {
    return assessment.metode_ujian;
  }
  if (schedule?.metode_ujian === 'PAPER' || schedule?.metode_ujian === 'CBT') {
    return schedule.metode_ujian;
  }
  if (subjectName && Array.isArray(subjects)) {
    const clean = subjectName.trim().toLowerCase();
    const matched = subjects.find((s) => (s.nama || '').trim().toLowerCase() === clean);
    if (matched?.metode_ujian === 'PAPER' || matched?.metode_ujian === 'CBT') {
      return matched.metode_ujian;
    }
  }
  return 'CBT';
}

/**
 * Strip answer keys & explanations before storing questions on student client memory or localStorage.
 * Prevents students from inspecting DevTools / localStorage to read answers during CBT.
 */
export function stripQuestionAnswerKeys(questions: MCQQuestionItem[]): MCQQuestionItem[] {
  if (!Array.isArray(questions)) return [];
  return questions.map((q) => {
    const {
      penjelasan: _p,
      hint: _h,
      shortAnswerKey: _sak,
      shortAnswerVariations: _sav,
      essayKeywords: _ek,
      essayRubrikDesc: _erd,
      kunciMulti: _km,
      ...rest
    } = q;

    const cleanMatrixRows = Array.isArray(q.matrixRows)
      ? q.matrixRows.map((row) => ({
          id: row.id,
          pernyataan: row.pernyataan,
          kunci: '' as any,
        }))
      : undefined;

    return {
      ...rest,
      kunci: '',
      ...(cleanMatrixRows ? { matrixRows: cleanMatrixRows } : {}),
    };
  });
}

/**
 * Format numeric score cleanly: up to 2 decimal places, stripping trailing .00 (e.g. 80 instead of 80.00).
 */
export function formatScoreDisplay(score: number): string {
  const num = Number(score);
  if (!Number.isFinite(num)) return '0';
  return num.toFixed(2).replace(/\.?0+$/, '');
}

export interface McqScoreSummary {
  totalSoal: number;
  jumlahBenar: number;
  poinPerSoal: number;
  skorMentah: number;
  skorMaksimal: number;
  nilaiAkhir: number;
}

/**
 * Standardized SiMantri Multiple Choice scoring engine:
 * - Default 1 Benar = 2 Poin
 * - 40 Soal -> skorMaksimal = 80, nilaiAkhir = (skorMentah / 80) * 100
 * - 50 Soal -> skorMaksimal = 100, nilaiAkhir = jumlahBenar * 2
 * - Dynamic N Soal -> skorMaksimal = N * poinPerSoal, nilaiAkhir = (skorMentah / skorMaksimal) * targetScale
 */
export function calculateMcqScoreSummary(
  jumlahBenar: number,
  totalSoal: number,
  poinPerSoal: number = 2,
  targetScale: number = 100
): McqScoreSummary {
  const safeTotal = Math.max(0, Math.floor(Number(totalSoal) || 0));
  const safeBenar = Math.max(0, Math.min(safeTotal, Number(jumlahBenar) || 0));
  const safePoin = Number(poinPerSoal) > 0 ? Number(poinPerSoal) : 2;
  const safeScale = Number(targetScale) > 0 ? Number(targetScale) : 100;

  const skorMentah = Number((safeBenar * safePoin).toFixed(2));
  const skorMaksimal = Number((safeTotal * safePoin).toFixed(2));
  const rawConverted = skorMaksimal > 0 ? (skorMentah / skorMaksimal) * safeScale : 0;
  const nilaiAkhir = Number(rawConverted.toFixed(2));

  return {
    totalSoal: safeTotal,
    jumlahBenar: safeBenar,
    poinPerSoal: safePoin,
    skorMentah,
    skorMaksimal,
    nilaiAkhir,
  };
}

/**
 * Real-time sanitizer for Paper-Based continuous alphabet string:
 * - Auto uppercase
 * - Strip spaces, commas, tabs, newlines
 * - Converts '0' and 'X' to '-' (representing blank/kosong)
 * - Retains A-E, '-', and 'G' (representing GANDA / double-marked OMR bubble)
 */
export function sanitizePaperSequence(rawInput: string, maxLength?: number): string {
  const cleaned = (rawInput || '')
    .toUpperCase()
    .replace(/[\s,;.\n\r\t]+/g, '')
    .replace(/[0X]/g, '-')
    .replace(/[^A-EG\-]/g, '');

  if (typeof maxLength === 'number' && maxLength > 0) {
    return cleaned.slice(0, maxLength);
  }
  return cleaned;
}

/**
 * Keyboard-only sanitizer: accepts A-E, '-', '0', 'X' (excludes 'G' so accidental keystrokes don't create GANDA).
 */
export function sanitizeKeyboardAnswerSequence(rawInput: string, maxLength?: number): string {
  const cleaned = (rawInput || '')
    .toUpperCase()
    .replace(/[\s,;.\n\r\t]+/g, '')
    .replace(/[0X]/g, '-')
    .replace(/[^A-E\-]/g, '');

  if (typeof maxLength === 'number' && maxLength > 0) {
    return cleaned.slice(0, maxLength);
  }
  return cleaned;
}

/**
 * Safely serialize MCQAnswerCheck[] back into a 1-char-per-question sequence ('A'-'E', '-', 'G' for GANDA).
 */
export function answersArrayToPaperSequence(
  answers: Array<{ nomor?: number; jawabanSiswa?: string }>,
  maxLength?: number
): string {
  if (!Array.isArray(answers) || answers.length === 0) return '';
  const sorted = [...answers].sort((a, b) => (a.nomor || 0) - (b.nomor || 0));
  const chars = sorted.map((item) => {
    const val = (item.jawabanSiswa || '').trim().toUpperCase();
    if (val === 'GANDA' || val === 'G') return 'G';
    if (!val || val === '-' || val === 'X' || val === '0' || val === 'KOSONG') return '-';
    const first = val[0];
    return /[A-E]/.test(first) ? first : '-';
  });
  const joined = chars.join('');
  return typeof maxLength === 'number' && maxLength > 0 ? joined.slice(0, maxLength) : joined;
}

export function sanitizeMasterKeySequence(rawInput: string, maxLength?: number): string {
  const cleaned = (rawInput || '')
    .toUpperCase()
    .replace(/[\s,;.\n\r\t]+/g, '')
    .replace(/[^A-E]/g, '');

  if (typeof maxLength === 'number' && maxLength > 0) {
    return cleaned.slice(0, maxLength);
  }
  return cleaned;
}

export interface PaperGradeResult {
  totalSoal: number;
  inputLength: number;
  isLengthMismatch: boolean;
  jumlahBenar: number;
  jumlahSalah: number;
  jumlahKosong: number;
  jumlahGanda: number;
  poinPerSoal: number;
  skorMentah: number;
  skorMaksimal: number;
  nilaiAkhir: number;
  studentAnswers: MCQAnswerCheck[];
  itemScores: ItemScore[];
}

/**
 * Precision index-by-index paper grading:
 * - 1 Benar = 2 Poin
 * - skorMentah = jumlahBenar * 2
 * - skorMaksimal = totalSoal * 2 (40 soal -> 80, 50 soal -> 100)
 * - nilaiAkhir = (skorMentah / skorMaksimal) * bobotMaksimal (skala 100)
 */
export function gradePaperSequence(
  rawStudentSequence: string,
  masterKeySequence: string,
  bobotMaksimal: number = 100,
  poinPerSoal: number = 2
): PaperGradeResult {
  const cleanKey = sanitizeMasterKeySequence(masterKeySequence);
  const totalSoal = cleanKey.length;
  const cleanStudent = sanitizePaperSequence(rawStudentSequence);
  const inputLength = cleanStudent.length;
  const isLengthMismatch = inputLength > 0 && totalSoal > 0 && inputLength !== totalSoal;

  let jumlahBenar = 0;
  let jumlahSalah = 0;
  let jumlahKosong = 0;
  let jumlahGanda = 0;
  const studentAnswers: MCQAnswerCheck[] = [];
  const itemScores: ItemScore[] = [];

  for (let i = 0; i < totalSoal; i++) {
    const nomor = i + 1;
    const kunci = cleanKey[i] || 'A';
    const rawChar = cleanStudent[i] || '-';
    const isBlank = !rawChar || rawChar === '-' || rawChar === 'X';
    const isGanda = rawChar === 'G';
    const benar = !isBlank && !isGanda && rawChar === kunci;

    if (isBlank) {
      jumlahKosong++;
    } else if (isGanda) {
      jumlahGanda++;
    } else if (benar) {
      jumlahBenar++;
    } else {
      jumlahSalah++;
    }

    const displayAns = isBlank ? '-' : isGanda ? 'GANDA' : rawChar;

    studentAnswers.push({
      nomor,
      jawabanSiswa: displayAns,
      kunci,
      benar,
    });

    itemScores.push({
      nomor,
      skor: benar ? poinPerSoal : 0,
      feedback: isBlank
        ? `Kosong / Tidak Dijawab (Kunci: ${kunci})`
        : isGanda
        ? `Jawaban Ganda / Lebih dari 1 bulatan (Kunci: ${kunci})`
        : benar
        ? `Benar (${rawChar}, +${poinPerSoal} Poin)`
        : `Salah (${rawChar}, Kunci: ${kunci})`,
      jawabanSiswa: displayAns,
    });
  }

  const maxWeight = Number(bobotMaksimal) > 0 ? Number(bobotMaksimal) : 100;
  const summary = calculateMcqScoreSummary(jumlahBenar, totalSoal, poinPerSoal, maxWeight);

  return {
    totalSoal,
    inputLength,
    isLengthMismatch,
    jumlahBenar,
    jumlahSalah,
    jumlahKosong,
    jumlahGanda,
    poinPerSoal: summary.poinPerSoal,
    skorMentah: summary.skorMentah,
    skorMaksimal: summary.skorMaksimal,
    nilaiAkhir: summary.nilaiAkhir,
    studentAnswers,
    itemScores,
  };
}

export interface UnifiedGradeUpsertEntry {
  student: Pick<Student, 'id' | 'nama' | 'nisn' | 'kelas' | 'noUrut'>;
  nilaiAkhir: number;
  nilaiMurni?: number;
  submission?: Submission;
  statusNote?: string;
}

/**
 * Resolve Master Key string from an Assessment (either explicit kunciJawabanMaster or mcqQuestions).
 */
export function extractMasterKeyFromAssessment(asm?: Partial<Assessment> | null): string {
  if (!asm) return '';
  if (asm.kunciJawabanMaster && asm.kunciJawabanMaster.trim().length > 0) {
    return sanitizeMasterKeySequence(asm.kunciJawabanMaster);
  }
  if (Array.isArray(asm.mcqQuestions) && asm.mcqQuestions.length > 0) {
    const sorted = [...asm.mcqQuestions].sort((a, b) => (a.nomor || 0) - (b.nomor || 0));
    return sorted.map((q) => (q.kunci || 'A').trim().toUpperCase()[0] || 'A').join('');
  }
  return '';
}

/**
 * Atomic UPSERT for both Assessment.submissions (Menu Nilai Siswa) and gradeRecapSheets (Leger Nilai Kelas).
 * Uniquely keyed by (studentId, subjectName, examKind) so repeated grading never duplicates rows.
 */
export function buildUnifiedGradeUpsertState(
  currentState: AppState,
  params: {
    assessmentId?: string;
    subjectName: string;
    examKind: Assessment['jenis'];
    metodeUjian: ExamMethodType;
    entries: UnifiedGradeUpsertEntry[];
    updatedAssessmentFields?: Partial<Assessment>;
  }
): {
  assessments: Assessment[];
  gradeRecapSheets: SubjectGradeRecapSheet[];
  updatedCount: number;
} {
  const { assessmentId, subjectName, examKind, entries, updatedAssessmentFields } = params;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const formattedTime = nowIso.replace('T', ' ').substring(0, 16);

  const targetSubjectLower = (subjectName || '').trim().toLowerCase();
  const matchedSubjectObj = (currentState.subjects || []).find(
    (s) => (s.nama || '').trim().toLowerCase() === targetSubjectLower
  );

  // 1. Locate or update matching Assessment
  const currentAssessments = Array.isArray(currentState.assessments) ? [...currentState.assessments] : [];
  let targetAsmIdx = -1;

  if (assessmentId) {
    targetAsmIdx = currentAssessments.findIndex((a) => a.id === assessmentId);
  }
  if (targetAsmIdx < 0 && targetSubjectLower) {
    targetAsmIdx = currentAssessments.findIndex(
      (a) =>
        (a.mataPelajaran || '').trim().toLowerCase() === targetSubjectLower &&
        a.jenis === examKind
    );
  }
  if (targetAsmIdx < 0 && targetSubjectLower) {
    targetAsmIdx = currentAssessments.findIndex(
      (a) => (a.mataPelajaran || '').trim().toLowerCase() === targetSubjectLower
    );
  }

  let updatedAsmSubmissionsCount = 0;

  if (targetAsmIdx >= 0) {
    const baseAsm = currentAssessments[targetAsmIdx];
    const nextSubs = Array.isArray(baseAsm.submissions) ? [...baseAsm.submissions] : [];
    const kktpVal = Number(baseAsm.kktp) || Number(matchedSubjectObj?.kktp) || 75;

    entries.forEach((entry) => {
      const sId = entry.student.id;
      const sNameLower = (entry.student.nama || '').trim().toLowerCase();
      const rawScore = Number(entry.nilaiAkhir);
      if (!Number.isFinite(rawScore)) return;
      const score = Math.max(0, Math.min(100, rawScore));
      const isTuntas = score >= kktpVal;
      const rawMurni = entry.nilaiMurni !== undefined ? Number(entry.nilaiMurni) : score;
      const safeMurni = Number.isFinite(rawMurni) ? rawMurni : score;

      const builtSub: Submission = entry.submission
        ? {
            ...entry.submission,
            studentId: sId,
            studentName: entry.student.nama,
            namaSiswa: entry.student.nama,
            nisn: entry.student.nisn || entry.submission.nisn || '',
            kelas: entry.student.kelas || entry.submission.kelas || '',
            noUrut: entry.student.noUrut ?? entry.submission.noUrut,
            nilaiAkhir: score,
            nilaiMurni: entry.nilaiMurni ?? entry.submission.nilaiMurni ?? score,
            tuntas: isTuntas,
            updatedAtMs: nowMs,
          }
        : {
            id: `sub-${nowMs}-${sId}`,
            studentId: sId,
            studentName: entry.student.nama,
            namaSiswa: entry.student.nama,
            noUrut: entry.student.noUrut,
            nisn: entry.student.nisn || '',
            kelas: entry.student.kelas || '',
            nilaiAkhir: score,
            nilaiMurni: safeMurni,
            aiDetected: false,
            aiPenaltyPercent: 0,
            aiPenaltyDeduction: 0,
            tuntas: isTuntas,
            status: 'final',
            isLocked: false,
            statusKoreksi: entry.statusNote || `Sudah Dikoreksi (${params.metodeUjian})`,
            waktuKoreksi: formattedTime,
            updatedAtMs: nowMs,
            capaianKompetensi: sanitizeCapaianKompetensi(
              generateBloomDeepLearningCK(score, kktpVal, subjectName),
              entry.student.nama,
              isTuntas,
              subjectName,
              score
            ),
          };

      const existingIdx = nextSubs.findIndex(
        (sub) =>
          sub.studentId === sId ||
          (sub.nisn && entry.student.nisn && sub.nisn === entry.student.nisn) ||
          (sub.studentName || sub.namaSiswa || '').trim().toLowerCase() === sNameLower
      );

      if (existingIdx >= 0) {
        nextSubs[existingIdx] = {
          ...nextSubs[existingIdx],
          ...builtSub,
          id: nextSubs[existingIdx].id || builtSub.id,
          updatedAtMs: nowMs,
        };
      } else {
        nextSubs.push(builtSub);
      }
      updatedAsmSubmissionsCount++;
    });

    currentAssessments[targetAsmIdx] = {
      ...baseAsm,
      ...(updatedAssessmentFields || {}),
      metode_ujian: params.metodeUjian,
      submissions: nextSubs,
      updatedAt: nowIso,
      updatedAtMs: nowMs,
    };
  }

  // 2. Atomic UPSERT into gradeRecapSheets (Leger Nilai Kelas) grouped by student's class
  const currentSheets = Array.isArray(currentState.gradeRecapSheets)
    ? [...currentState.gradeRecapSheets]
    : [];
  const tahunAjaran = currentState.schoolInfo?.tahunAjaranAktif || '2026/2027';
  const semester = currentState.schoolInfo?.semesterAktif || 'Ganjil';

  const entriesByClass = new Map<string, UnifiedGradeUpsertEntry[]>();
  entries.forEach((entry) => {
    const cls = (entry.student.kelas || 'Umum').trim();
    const arr = entriesByClass.get(cls) || [];
    arr.push(entry);
    entriesByClass.set(cls, arr);
  });

  entriesByClass.forEach((clsEntries, clsName) => {
    const matchedClassObj = (currentState.classes || []).find((c) => isClassMatch(c.nama, clsName));
    const canonicalClass = matchedClassObj?.nama || clsName;
    const isGrade10 = /^x(\b|[^i])/i.test(canonicalClass);
    const kktpVal = isGrade10
      ? Number(matchedSubjectObj?.kktpX || matchedSubjectObj?.kktp || 75)
      : /xii|12/i.test(canonicalClass)
      ? Number(matchedSubjectObj?.kktpXII || matchedSubjectObj?.kktp || 75)
      : Number(matchedSubjectObj?.kktpXI || matchedSubjectObj?.kktp || 75);

    let sheetIdx = currentSheets.findIndex(
      (sh) =>
        (sh.mataPelajaran || '').trim().toLowerCase() === targetSubjectLower &&
        isClassMatch(sh.kelas, canonicalClass) &&
        sh.tahunAjaran === tahunAjaran &&
        sh.semester === semester
    );

    if (sheetIdx < 0) {
      // Check looser match on kelas + subject
      sheetIdx = currentSheets.findIndex(
        (sh) =>
          (sh.mataPelajaran || '').trim().toLowerCase() === targetSubjectLower &&
          isClassMatch(sh.kelas, canonicalClass)
      );
    }

    let targetSheet: SubjectGradeRecapSheet;
    if (sheetIdx >= 0) {
      targetSheet = {
        ...currentSheets[sheetIdx],
        studentRecords: [...(currentSheets[sheetIdx].studentRecords || [])],
      };
    } else {
      const classStudents = (currentState.students || []).filter((s) => isClassMatch(s.kelas, canonicalClass));
      const initialRecords: StudentGradeRecord[] = classStudents.map((st) => ({
        studentId: st.id,
        studentName: st.nama,
        kelas: canonicalClass,
        nisn: st.nisn,
        tpScores: {},
        ptsScore: null,
        pasScore: null,
      }));

      const teacherName =
        (targetAsmIdx >= 0 ? currentAssessments[targetAsmIdx]?.guruPengampu : '') ||
        matchedSubjectObj?.guruPengampu?.[0] ||
        'Guru Pengampu';

      targetSheet = {
        id: `${tahunAjaran}_${semester}_${canonicalClass}_${subjectName}`.replace(/\s+/g, '_'),
        tahunAjaran,
        semester,
        kelas: canonicalClass,
        fase: isGrade10 ? 'Fase E' : 'Fase F',
        mataPelajaran: subjectName,
        guruName: teacherName,
        kktp: kktpVal,
        weightTPPercent: 50,
        weightSemesterPercent: 50,
        weightPTSPercent: 50,
        weightPASPercent: 50,
        tpConfigs: [
          { code: 'TP-1', description: 'Pemahaman Konsep Utama' },
          { code: 'TP-2', description: 'Penerapan & Analisis Kontekstual' },
        ],
        activeTPCount: 2,
        studentRecords: initialRecords,
        updatedAt: nowIso,
      };
    }

    // Apply each student's score to the proper score field without duplicating rows
    clsEntries.forEach((entry) => {
      const sId = entry.student.id;
      const sNameLower = (entry.student.nama || '').trim().toLowerCase();
      const rawScore = Number(entry.nilaiAkhir);
      if (!Number.isFinite(rawScore)) return;
      const score = Math.max(0, Math.min(100, rawScore));

      let recIdx = targetSheet.studentRecords.findIndex(
        (r) =>
          r.studentId === sId ||
          (r.nisn && entry.student.nisn && r.nisn === entry.student.nisn) ||
          (r.studentName || '').trim().toLowerCase() === sNameLower
      );

      if (recIdx < 0) {
        targetSheet.studentRecords.push({
          studentId: sId,
          studentName: entry.student.nama,
          kelas: canonicalClass,
          nisn: entry.student.nisn,
          tpScores: {},
          ptsScore: null,
          pasScore: null,
        });
        recIdx = targetSheet.studentRecords.length - 1;
      }

      const prevRec = targetSheet.studentRecords[recIdx];
      const nextFts: Record<string, number> = { ...(prevRec._fieldTimestamps || {}) };
      const nextRec: StudentGradeRecord = {
        ...prevRec,
        tpScores: { ...(prevRec.tpScores || {}) },
        syncSources: { ...(prevRec.syncSources || {}) },
        updatedAtMs: nowMs,
        _fieldTimestamps: nextFts,
      };

      const sourceLabel = `${examKind} (${params.metodeUjian})`;
      if (examKind === 'ASTS') {
        nextRec.ptsScore = score;
        nextRec.syncSources!['PTS'] = sourceLabel;
        nextFts.ptsScore = nowMs;
      } else if (examKind === 'ASAS' || examKind === 'ASAJ') {
        nextRec.pasScore = score;
        nextRec.syncSources!['PAS'] = sourceLabel;
        nextFts.pasScore = nowMs;
      } else {
        // SIMULASI / Olimpiade / DSMART -> upsert to TP-1 or PAS depending on existing data
        nextRec.tpScores['TP-1'] = score;
        nextRec.syncSources!['TP-1'] = sourceLabel;
        nextFts['tpScores.TP-1'] = nowMs;
        if (nextRec.pasScore === null || nextRec.pasScore === undefined) {
          nextRec.pasScore = score;
          nextFts.pasScore = nowMs;
        }
      }

      targetSheet.studentRecords[recIdx] = nextRec;
    });

    targetSheet.updatedAt = nowIso;
    targetSheet.updatedAtMs = nowMs;

    if (sheetIdx >= 0) {
      currentSheets[sheetIdx] = targetSheet;
    } else {
      currentSheets.push(targetSheet);
    }
  });

  return {
    assessments: currentAssessments,
    gradeRecapSheets: currentSheets,
    updatedCount: Math.max(updatedAsmSubmissionsCount, entries.length),
  };
}
