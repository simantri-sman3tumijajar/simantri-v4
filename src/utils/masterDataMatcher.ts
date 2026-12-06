import { Student, ClassItem, LitNumRecord } from '../types';

/**
 * Strips non-alphanumeric chars for consistent canonical comparisons.
 * Examples: "X.1" -> "x1", "X-1" -> "x1", "XII.IPS 1" -> "xiiips1"
 */
export function normalizeCanonical(str?: string): string {
  return (str || '').toLowerCase().replace(/[^a-z0-9]/g, '').trim();
}

/**
 * Normalizes student full name cleanly (diacritics, punctuation, spacing).
 */
export function normalizePersonName(name?: string): string {
  if (!name) return '';
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['"`.,\-_/\\#@!~;:()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts primary numeric NISN token from strings such as:
 * "0091600323" or "0091600323 / 317" -> "0091600323"
 */
export function extractNisnToken(rawNisn?: string): string | null {
  if (!rawNisn) return null;
  const trimmed = String(rawNisn).trim();
  if (!trimmed || trimmed === '-' || trimmed === '0') return null;
  const match = trimmed.match(/\d{8,12}/);
  if (!match) return null;
  const token = match[0];
  if (/^0+$/.test(token) || token.startsWith('0087412')) return null;
  return token;
}

/**
 * Detects grade level accurately.
 * CRITICAL: Always checks XII BEFORE XI BEFORE X so "XII.IPA" / "XII-IPS 1" never gets misclassified as XI or X!
 */
export function detectGradeLevel(className?: string): 'X' | 'XI' | 'XII' | 'Lainnya' {
  const upper = (className || '').toUpperCase().trim();
  if (!upper) return 'Lainnya';
  if (/^XII(\b|\.|-|\s|$)/i.test(upper)) return 'XII';
  if (/^XI(\b|\.|-|\s|$)/i.test(upper)) return 'XI';
  if (/^X(\b|\.|-|\s|$)/i.test(upper)) return 'X';
  if (upper.includes('XII')) return 'XII';
  if (upper.includes('XI')) return 'XI';
  if (/\bX\b/.test(upper)) return 'X';
  return 'Lainnya';
}

/**
 * Resolves a class string (e.g., "X-1", "x 1", "XII IPS 1") to the official Master Data Class name (e.g., "X.1", "XII.IPS 1").
 * Returns null if `strict` is true and no registered Master Data class matches.
 */
export function resolveCanonicalClassName(
  rawClass: string | undefined,
  masterClasses: ClassItem[] = [],
  strict: boolean = false
): string | null {
  const cleanedRaw = (rawClass || '').trim();
  if (!masterClasses || masterClasses.length === 0) {
    return strict ? null : cleanedRaw || null;
  }

  const canonRaw = normalizeCanonical(cleanedRaw);
  if (canonRaw) {
    for (const cls of masterClasses) {
      if (normalizeCanonical(cls.nama) === canonRaw) {
        return cls.nama;
      }
    }
    // Also handle "10.1" / "10-1" -> "X.1", "11.1" -> "XI.1", "12 IPA" -> "XII.IPA"
    const numericEquivalent = canonRaw
      .replace(/^12/, 'xii')
      .replace(/^11/, 'xi')
      .replace(/^10/, 'x');
    if (numericEquivalent !== canonRaw) {
      for (const cls of masterClasses) {
        if (normalizeCanonical(cls.nama) === numericEquivalent) {
          return cls.nama;
        }
      }
    }
  }

  return strict ? null : cleanedRaw || null;
}

/**
 * Levenshtein distance & similarity ratio (0.0 - 1.0)
 */
function similarityScore(a: string, b: string): number {
  if (a === b) return 1.0;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1.0;
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return 1.0 - dp[m][n] / maxLen;
}

export type StudentMatchStrategy =
  | 'id'
  | 'nisn'
  | 'name_class'
  | 'name_unique'
  | 'token_sorted'
  | 'fuzzy'
  | 'unmatched';

export interface StudentMatchResult {
  matched: boolean;
  student: Student | null;
  canonicalClass: string;
  method: StudentMatchStrategy;
  confidencePercent: number;
}

export interface MasterStudentMatcher {
  masterStudents: Student[];
  masterClasses: ClassItem[];
  matchStudent: (input: {
    studentId?: string;
    studentName?: string;
    nisn?: string;
    kelas?: string;
  }) => StudentMatchResult;
}

/**
 * Builds an indexed O(1) + tiered fuzzy matcher strictly backed by Master Data `students` and `classes`.
 */
export function createMasterStudentMatcher(
  rawMasterStudents: Student[] = [],
  rawMasterClasses: ClassItem[] = []
): MasterStudentMatcher {
  // Deduplicate masterStudents defensively so caller always gets exact unique master roster
  const seenIds = new Set<string>();
  const seenNameClass = new Set<string>();
  const masterStudents: Student[] = [];

  for (const st of rawMasterStudents || []) {
    if (!st || !st.id || !st.nama) continue;
    const canonCls = resolveCanonicalClassName(st.kelas, rawMasterClasses, false) || st.kelas || '';
    const ncKey = `${normalizeCanonical(st.nama)}_${normalizeCanonical(canonCls)}`;
    if (seenIds.has(st.id) || (ncKey !== '_' && seenNameClass.has(ncKey))) continue;
    seenIds.add(st.id);
    seenNameClass.add(ncKey);
    masterStudents.push({
      ...st,
      kelas: canonCls,
    });
  }

  const byId = new Map<string, Student>();
  const byNisn = new Map<string, Student>();
  const byNameClass = new Map<string, Student>();
  const byNormName = new Map<string, Student[]>();
  const byAlnumName = new Map<string, Student[]>();
  const byTokenSorted = new Map<string, Student[]>();

  for (const st of masterStudents) {
    byId.set(st.id, st);

    const nisnToken = extractNisnToken(st.nisn);
    if (nisnToken) byNisn.set(nisnToken, st);

    const alnumName = normalizeCanonical(st.nama);
    const alnumCls = normalizeCanonical(st.kelas);
    if (alnumName && alnumCls) {
      byNameClass.set(`${alnumName}_${alnumCls}`, st);
    }

    const normName = normalizePersonName(st.nama);
    if (normName) {
      const list = byNormName.get(normName) || [];
      list.push(st);
      byNormName.set(normName, list);

      const tok = normName.split(' ').filter(Boolean).sort().join(' ');
      if (tok) {
        const tList = byTokenSorted.get(tok) || [];
        tList.push(st);
        byTokenSorted.set(tok, tList);
      }
    }

    if (alnumName) {
      const aList = byAlnumName.get(alnumName) || [];
      aList.push(st);
      byAlnumName.set(alnumName, aList);
    }
  }

  const matchStudent = (input: {
    studentId?: string;
    studentName?: string;
    nisn?: string;
    kelas?: string;
  }): StudentMatchResult => {
    const rawId = (input.studentId || '').trim();
    const rawName = (input.studentName || '').trim();
    const resolvedInputClass =
      resolveCanonicalClassName(input.kelas, rawMasterClasses, false) || (input.kelas || '').trim();
    const inputClassAlnum = normalizeCanonical(resolvedInputClass);
    const inputGrade = detectGradeLevel(resolvedInputClass);

    // 1. Direct Master ID match (excluding synthetic st-unmatched-*)
    if (rawId && !rawId.startsWith('st-unmatched') && !rawId.startsWith('ext_') && byId.has(rawId)) {
      const st = byId.get(rawId)!;
      return {
        matched: true,
        student: st,
        canonicalClass: st.kelas,
        method: 'id',
        confidencePercent: 100,
      };
    }

    // 2. Numeric NISN token match
    const nisnToken = extractNisnToken(input.nisn) || extractNisnToken(rawId);
    if (nisnToken && byNisn.has(nisnToken)) {
      const st = byNisn.get(nisnToken)!;
      return {
        matched: true,
        student: st,
        canonicalClass: st.kelas,
        method: 'nisn',
        confidencePercent: 100,
      };
    }

    const alnumName = normalizeCanonical(rawName);
    const normName = normalizePersonName(rawName);

    // 3. Exact Alphanumeric Name + Canonical Class
    if (alnumName && inputClassAlnum) {
      const st = byNameClass.get(`${alnumName}_${inputClassAlnum}`);
      if (st) {
        return {
          matched: true,
          student: st,
          canonicalClass: st.kelas,
          method: 'name_class',
          confidencePercent: 99,
        };
      }
    }

    // Helper to disambiguate candidates by class / grade
    const pickBestCandidate = (candidates: Student[]): Student | null => {
      if (candidates.length === 0) return null;
      if (candidates.length === 1) return candidates[0];
      if (inputClassAlnum) {
        const clsMatch = candidates.find((c) => normalizeCanonical(c.kelas) === inputClassAlnum);
        if (clsMatch) return clsMatch;
      }
      if (inputGrade !== 'Lainnya') {
        const gradeMatches = candidates.filter((c) => detectGradeLevel(c.kelas) === inputGrade);
        if (gradeMatches.length === 1) return gradeMatches[0];
      }
      return null;
    };

    // 4. Normalized full name unique (or disambiguated by class/grade)
    if (normName && byNormName.has(normName)) {
      const picked = pickBestCandidate(byNormName.get(normName)!);
      if (picked) {
        return {
          matched: true,
          student: picked,
          canonicalClass: picked.kelas,
          method: 'name_unique',
          confidencePercent: 98,
        };
      }
    }

    if (alnumName && byAlnumName.has(alnumName)) {
      const picked = pickBestCandidate(byAlnumName.get(alnumName)!);
      if (picked) {
        return {
          matched: true,
          student: picked,
          canonicalClass: picked.kelas,
          method: 'name_unique',
          confidencePercent: 97,
        };
      }
    }

    // 5. Token-sorted match (e.g. "FAUZI, AHMAD" vs "AHMAD FAUZI")
    if (normName) {
      const tok = normName.split(' ').filter(Boolean).sort().join(' ');
      if (tok && byTokenSorted.has(tok)) {
        const picked = pickBestCandidate(byTokenSorted.get(tok)!);
        if (picked) {
          return {
            matched: true,
            student: picked,
            canonicalClass: picked.kelas,
            method: 'token_sorted',
            confidencePercent: 95,
          };
        }
      }
    }

    // 6. Fuzzy Levenshtein / substring fallback (high confidence only so no false matches)
    if (normName.length >= 4) {
      let best: Student | null = null;
      let bestScore = 0;

      // Prefer checking same-class students first when class is known
      const pool =
        inputClassAlnum
          ? masterStudents.filter((s) => normalizeCanonical(s.kelas) === inputClassAlnum)
          : [];
      const searchList = pool.length > 0 ? pool : masterStudents;

      for (const st of searchList) {
        const stNorm = normalizePersonName(st.nama);
        if (!stNorm) continue;
        let sim = similarityScore(normName, stNorm);
        if (stNorm.length > 5 && (normName.includes(stNorm) || stNorm.includes(normName))) {
          const subSim = Math.min(normName.length, stNorm.length) / Math.max(normName.length, stNorm.length);
          if (subSim >= 0.80) sim = Math.max(sim, subSim);
        }
        const minThreshold = pool.length > 0 ? 0.84 : 0.90;
        if (sim >= minThreshold && sim > bestScore) {
          bestScore = sim;
          best = st;
        }
      }

      // If no match inside class pool, retry global pool with stricter 0.90 threshold
      if (!best && pool.length > 0) {
        for (const st of masterStudents) {
          const stNorm = normalizePersonName(st.nama);
          if (!stNorm) continue;
          const sim = similarityScore(normName, stNorm);
          if (sim >= 0.90 && sim > bestScore) {
            bestScore = sim;
            best = st;
          }
        }
      }

      if (best) {
        return {
          matched: true,
          student: best,
          canonicalClass: best.kelas,
          method: 'fuzzy',
          confidencePercent: Math.round(bestScore * 100),
        };
      }
    }

    return {
      matched: false,
      student: null,
      canonicalClass: resolvedInputClass,
      method: 'unmatched',
      confidencePercent: 0,
    };
  };

  return {
    masterStudents,
    masterClasses: rawMasterClasses,
    matchStudent,
  };
}

/**
 * Hamilton largest-remainder integer percentage allocator.
 * Guarantees that integer percentages across bands sum strictly to 100% when total > 0.
 */
export function allocateExactPercentages(counts: number[]): number[] {
  const total = counts.reduce((sum, c) => sum + Math.max(0, c), 0);
  if (total <= 0) return counts.map(() => 0);

  const exact = counts.map((c) => (Math.max(0, c) / total) * 100);
  const floored = exact.map((val) => Math.floor(val));
  let remainder = 100 - floored.reduce((sum, val) => sum + val, 0);

  const rankedIndices = exact
    .map((val, idx) => ({ idx, frac: val - floored[idx], count: counts[idx] }))
    .sort((a, b) => {
      if (Math.abs(b.frac - a.frac) > 1e-9) return b.frac - a.frac;
      return b.count - a.count;
    });

  let ptr = 0;
  while (remainder > 0 && rankedIndices.length > 0) {
    const targetIdx = rankedIndices[ptr % rankedIndices.length].idx;
    floored[targetIdx] += 1;
    remainder -= 1;
    ptr += 1;
  }

  return floored;
}

/**
 * Rounds a number/percentage accurately to `decimals` decimal places (default 1)
 * clamped within [0, 100].
 */
export function roundAccuratePercent(value: number, decimals: number = 1): number {
  if (!Number.isFinite(value)) return 0;
  const factor = Math.pow(10, Math.max(0, decimals));
  const clamped = Math.max(0, Math.min(100, value));
  return Math.round(clamped * factor) / factor;
}

/**
 * Hamilton largest-remainder percentage allocator with decimal precision (default 1 decimal).
 * Guarantees that percentages across bands sum strictly to 100.0% when total > 0.
 */
export function allocateAccuratePercentages(counts: number[], decimals: number = 1): number[] {
  const total = counts.reduce((sum, c) => sum + Math.max(0, c), 0);
  if (total <= 0) return counts.map(() => 0);

  const factor = Math.pow(10, Math.max(0, decimals));
  const targetUnits = 100 * factor;
  const exactUnits = counts.map((c) => (Math.max(0, c) / total) * targetUnits);
  const flooredUnits = exactUnits.map((val) => Math.floor(val));
  let remainder = targetUnits - flooredUnits.reduce((sum, val) => sum + val, 0);

  const rankedIndices = exactUnits
    .map((val, idx) => ({ idx, frac: val - flooredUnits[idx], count: counts[idx] }))
    .sort((a, b) => {
      if (Math.abs(b.frac - a.frac) > 1e-9) return b.frac - a.frac;
      return b.count - a.count;
    });

  let ptr = 0;
  while (remainder > 0 && rankedIndices.length > 0) {
    const targetIdx = rankedIndices[ptr % rankedIndices.length].idx;
    flooredUnits[targetIdx] += 1;
    remainder -= 1;
    ptr += 1;
  }

  return flooredUnits.map((u) => u / factor);
}

export interface ReconciledLitNumResult {
  matchedRecords: LitNumRecord[];
  unmatchedRecords: LitNumRecord[];
  deduplicatedLatestRecords: LitNumRecord[];
  uniqueLiterasiStudents: LitNumRecord[];
  uniqueNumerasiStudents: LitNumRecord[];
}

/**
 * Reconciles raw `litnumRecords` strictly against Master Data `students` & `classes`,
 * separating unmatched/orphan rows so counts never exceed the official master roster.
 */
export function reconcileLitNumRecords(
  records: LitNumRecord[] = [],
  masterStudents: Student[] = [],
  masterClasses: ClassItem[] = []
): ReconciledLitNumResult {
  const matcher = createMasterStudentMatcher(masterStudents, masterClasses);
  const hasMasterRoster = matcher.masterStudents.length > 0;

  const matchedRecords: LitNumRecord[] = [];
  const unmatchedRecords: LitNumRecord[] = [];

  for (const rec of records || []) {
    if (!rec) continue;
    const match = matcher.matchStudent({
      studentId: rec.studentId,
      studentName: rec.studentName,
      kelas: rec.kelas,
    });

    if (match.matched && match.student) {
      matchedRecords.push({
        ...rec,
        studentId: match.student.id,
        studentName: match.student.nama,
        kelas: match.student.kelas,
      });
    } else if (!hasMasterRoster) {
      const canonCls = resolveCanonicalClassName(rec.kelas, masterClasses, false) || rec.kelas;
      matchedRecords.push({ ...rec, kelas: canonCls });
    } else {
      unmatchedRecords.push(rec);
    }
  }

  // Deduplicate latest record per (studentKey, type) using date -> createdAt -> highest score
  const latestMap = new Map<string, LitNumRecord>();
  const isFresher = (prev: LitNumRecord, next: LitNumRecord): boolean => {
    const prevDate = (prev.date || '').slice(0, 10);
    const nextDate = (next.date || '').slice(0, 10);
    if (nextDate !== prevDate) return nextDate > prevDate;
    const prevTs = Date.parse(prev.finalizedAt || prev.createdAt || '') || 0;
    const nextTs = Date.parse(next.finalizedAt || next.createdAt || '') || 0;
    if (nextTs !== prevTs) return nextTs > prevTs;
    return (next.score || 0) >= (prev.score || 0);
  };

  for (const rec of matchedRecords) {
    const key = `${rec.studentId}_${rec.type}`;
    const prev = latestMap.get(key);
    if (!prev || isFresher(prev, rec)) {
      latestMap.set(key, rec);
    }
  }

  const deduplicatedLatestRecords = Array.from(latestMap.values());
  const uniqueLiterasiStudents = deduplicatedLatestRecords.filter((r) => r.type === 'literasi');
  const uniqueNumerasiStudents = deduplicatedLatestRecords.filter((r) => r.type === 'numerasi');

  return {
    matchedRecords,
    unmatchedRecords,
    deduplicatedLatestRecords,
    uniqueLiterasiStudents,
    uniqueNumerasiStudents,
  };
}
