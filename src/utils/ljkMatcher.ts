import { Student } from '../types';

export interface StudentMatchCandidate {
  student: Student;
  similarity: number; // 0 - 100
  normalizedName: string;
  participantNumberMatched: boolean;
  matchReason: string;
}

export interface StudentNameMatchResult {
  bestMatch: Student | null;
  similarity: number;
  isAutoMatched: boolean;
  statusLabel: string;
  matchReason: string;
  normalizedScanName: string;
  topCandidates: StudentMatchCandidate[];
}

/**
 * Full normalization: strip spaces, punctuation, and convert to uppercase.
 * Example: "Aji Mufandi, S." -> "AJIMUFANDIS"
 */
export function normalizeLjkName(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9]/g, '');
}

export function normalizeDigits(raw: string): string {
  return String(raw || '').replace(/\D/g, '');
}

/**
 * Standard Levenshtein edit distance between two normalized uppercase strings.
 */
export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);

  for (let j = 0; j <= n; j++) {
    prev[j] = j;
  }

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const chA = a[i - 1];
    for (let j = 1; j <= n; j++) {
      const cost = chA === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1,      // deletion
        curr[j - 1] + 1,  // insertion
        prev[j - 1] + cost // substitution
      );
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[n];
}

/**
 * Hierarchical Student Name & Participant Number Fuzzy Matcher for LJK OMR:
 * Stage 1: Exact normalized match OR full 22-char LJK box prefix match (100%)
 * Stage 2: Character-by-character Levenshtein similarity + Participant Number cross-check
 */
export function matchStudentName(
  rawScannedName: string,
  rawParticipantNumber: string,
  students: Student[]
): StudentNameMatchResult {
  const normalizedScanName = normalizeLjkName(rawScannedName);
  const scanDigits = normalizeDigits(rawParticipantNumber);

  if (!Array.isArray(students) || students.length === 0) {
    return {
      bestMatch: null,
      similarity: 0,
      isAutoMatched: false,
      statusLabel: 'Daftar siswa kosong',
      matchReason: 'Tidak ada siswa di kelas aktif',
      normalizedScanName,
      topCandidates: [],
    };
  }

  const scored: StudentMatchCandidate[] = students.map((student) => {
    const normDbName = normalizeLjkName(student.nama || '');
    const dbPartDigits = normalizeDigits(
      student.examParticipantNumber || student.nomorPeserta || ''
    );
    const dbNisnDigits = normalizeDigits(student.nisn || '');

    const participantNumberMatched = Boolean(
      scanDigits.length >= 6 &&
        ((dbPartDigits && (dbPartDigits === scanDigits || dbPartDigits.endsWith(scanDigits) || scanDigits.endsWith(dbPartDigits))) ||
          (dbNisnDigits && dbNisnDigits === scanDigits))
    );

    // Stage 1: Exact normalized match or 22-column LJK prefix match
    if (normalizedScanName.length > 0 && normDbName.length > 0) {
      if (normalizedScanName === normDbName) {
        return {
          student,
          similarity: 100,
          normalizedName: normDbName,
          participantNumberMatched,
          matchReason: participantNumberMatched
            ? 'Nama & Nomor Peserta cocok 100%'
            : 'Nama terbaca cocok 100%',
        };
      }

      // LJK standard name box has 22 vertical columns
      const LJK_NAME_MAX_COLS = 22;
      if (
        (normalizedScanName.length >= LJK_NAME_MAX_COLS &&
          normDbName.startsWith(normalizedScanName.slice(0, LJK_NAME_MAX_COLS))) ||
        (normDbName.length >= LJK_NAME_MAX_COLS &&
          normalizedScanName.startsWith(normDbName.slice(0, LJK_NAME_MAX_COLS))) ||
        (normalizedScanName.length >= 16 &&
          normDbName.startsWith(normalizedScanName) &&
          normDbName.length > 22)
      ) {
        return {
          student,
          similarity: 100,
          normalizedName: normDbName,
          participantNumberMatched,
          matchReason: 'Cocok 100% (Prefix 22 Kotak LJK)',
        };
      }
    }

    // Stage 2: Character-by-character Levenshtein similarity
    let nameSim = 0;
    if (normalizedScanName.length > 0 && normDbName.length > 0) {
      // Compare against truncated 22-char DB name too if DB name is longer than 22 chars
      const fullDist = levenshteinDistance(normalizedScanName, normDbName);
      const fullMax = Math.max(normalizedScanName.length, normDbName.length, 1);
      const fullSim = (1 - fullDist / fullMax) * 100;

      let prefixSim = 0;
      if (normDbName.length > 22) {
        const db22 = normDbName.slice(0, 22);
        const dist22 = levenshteinDistance(normalizedScanName.slice(0, 22), db22);
        const max22 = Math.max(Math.min(normalizedScanName.length, 22), db22.length, 1);
        prefixSim = (1 - dist22 / max22) * 100;
      }

      nameSim = Math.max(0, Math.round(Math.max(fullSim, prefixSim)));
    }

    // Cross-check boost if participant number matches
    let finalSim = nameSim;
    let reason = `Kemiripan huruf ${nameSim}%`;
    if (participantNumberMatched) {
      finalSim = Math.max(nameSim, 95);
      reason =
        nameSim >= 75
          ? `Nomor Peserta cocok & kemiripan nama ${nameSim}%`
          : 'Nomor Peserta cocok persis';
    }

    return {
      student,
      similarity: Math.min(100, Math.max(0, finalSim)),
      normalizedName: normDbName,
      participantNumberMatched,
      matchReason: reason,
    };
  });

  scored.sort((a, b) => {
    if (b.similarity !== a.similarity) return b.similarity - a.similarity;
    if (a.participantNumberMatched !== b.participantNumberMatched) {
      return a.participantNumberMatched ? -1 : 1;
    }
    return (a.student.noUrut || 999) - (b.student.noUrut || 999);
  });

  const top1 = scored[0];
  const top2 = scored[1];
  const topCandidates = scored.slice(0, 3);

  const hasClearLead =
    !top2 ||
    (top1.similarity === 100 && top2.similarity < 100) ||
    top1.similarity - top2.similarity >= 4 ||
    (top1.participantNumberMatched && !top2.participantNumberMatched);
  const isAutoMatched = Boolean(top1 && top1.similarity >= 75 && hasClearLead);

  const statusLabel = !top1 || top1.similarity === 0
    ? 'Nama LJK tidak terbaca — pilih manual'
    : top1.similarity === 100
    ? 'Cocok Otomatis (100%)'
    : isAutoMatched
    ? `Cocok Otomatis (Toleransi Nama: ${top1.similarity}%)`
    : `Perlu Konfirmasi (${top1.similarity}%)`;

  return {
    bestMatch: isAutoMatched ? top1.student : top1?.student || null,
    similarity: top1?.similarity || 0,
    isAutoMatched,
    statusLabel,
    matchReason: top1?.matchReason || '',
    normalizedScanName,
    topCandidates,
  };
}

/**
 * Indonesian Voice Dictation Transcript Parser for MCQ Answers (A-E and blank '-'):
 * Filters out filler words ("nomor satu", "jawabannya", "adalah", "terus", etc.)
 * and maps phonetic Indonesian letters ("ah", "be", "ce", "de", "eh", "kosong", "strip").
 */
export function parseVoiceAnswerTranscript(rawTranscript: string): string[] {
  if (!rawTranscript || !rawTranscript.trim()) return [];

  // Remove common Indonesian filler phrases & question numbering announcements
  let cleaned = rawTranscript
    .toLowerCase()
    .replace(/\b(nomor|no|soal)\s*\d+\b/gi, ' ')
    .replace(/\b(nomor|no|soal)\s*(satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|belas|puluh)\b/gi, ' ')
    .replace(/\b(jawabannya|jawaban|adalah|yaitu|terus|lalu|kemudian|berikutnya|selanjutnya|koma|titik|dan|atau|huruf|pilihan|opsi)\b/gi, ' ')
    .replace(/[,.;:!?/\\]+/g, ' ');

  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  const result: string[] = [];

  const tokenMap: Record<string, string> = {
    a: 'A',
    ah: 'A',
    aa: 'A',
    ha: 'A',
    alfa: 'A',
    alpha: 'A',
    ayam: 'A',
    b: 'B',
    be: 'B',
    beh: 'B',
    bi: 'B',
    bae: 'B',
    beta: 'B',
    bravo: 'B',
    bola: 'B',
    c: 'C',
    ce: 'C',
    ceh: 'C',
    si: 'C',
    ci: 'C',
    se: 'C',
    charlie: 'C',
    cicak: 'C',
    d: 'D',
    de: 'D',
    deh: 'D',
    di: 'D',
    dae: 'D',
    delta: 'D',
    domba: 'D',
    e: 'E',
    eh: 'E',
    ee: 'E',
    ey: 'E',
    ei: 'E',
    eko: 'E',
    echo: 'E',
    elang: 'E',
    kosong: '-',
    strip: '-',
    min: '-',
    minus: '-',
    nol: '-',
    zero: '-',
    lewat: '-',
    skip: '-',
    blank: '-',
    silang: '-',
    '-': '-',
    '0': '-',
  };

  for (const token of rawTokens) {
    if (token === 'hapus' || token === 'ulang' || token === 'mundur' || token === 'batal' || token === 'koreksi') {
      result.push('UNDO');
      continue;
    }

    if (tokenMap[token]) {
      result.push(tokenMap[token]);
      continue;
    }

    // Handle connected spelled characters like "abcde" or "ab"
    if (/^[a-e0\-]{2,15}$/i.test(token)) {
      for (const ch of token.toUpperCase()) {
        result.push(ch === '0' ? '-' : ch);
      }
    }
  }

  return result;
}
