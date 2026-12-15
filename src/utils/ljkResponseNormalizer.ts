import type {
  AsasMarkStyle,
  AsasVisionAnswerItem,
  AsasVisionScanResult,
} from '../types';

export type NormalizedLjkAnswerCode = 'A' | 'B' | 'C' | 'D' | 'E' | 'KOSONG' | 'GANDA' | 'RAGU';

const VALID_ANSWERS = new Set<NormalizedLjkAnswerCode>([
  'A',
  'B',
  'C',
  'D',
  'E',
  'KOSONG',
  'GANDA',
  'RAGU',
]);

const VALID_MARKS = new Set<AsasMarkStyle>([
  'BULATAN_PENUH',
  'ARSIRAN_SEBAGIAN',
  'SILANG',
  'CENTANG',
  'LAINNYA',
  'TIDAK_ADA',
]);

/**
 * Ekstrak teks mentah respons Gemini secara aman di berbagai versi SDK (@google/genai / GenAI legacy).
 */
export function extractGeminiResponseText(response: any): string {
  if (!response) return '';

  try {
    if (typeof response.text === 'function') {
      const fnResult = response.text();
      if (typeof fnResult === 'string' && fnResult.trim().length > 0) {
        return fnResult.trim();
      }
    } else if (typeof response.text === 'string' && response.text.trim().length > 0) {
      return response.text.trim();
    }
  } catch {
    // Fallback to candidates parts inspection
  }

  const parts = response?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts) && parts.length > 0) {
    const firstText = parts[0]?.text;
    if (typeof firstText === 'string' && firstText.trim().length > 0 && parts.length === 1) {
      return firstText.trim();
    }
    const combined = parts
      .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
      .filter(Boolean)
      .join('\n')
      .trim();
    if (combined) return combined;
  }

  return '';
}

function normalizeAnswerCode(rawVal: unknown): NormalizedLjkAnswerCode {
  const s = String(rawVal ?? '')
    .trim()
    .toUpperCase();

  if (!s || s === '-' || s === 'BLANK' || s === 'KOSONG' || s === 'TIDAK_ADA' || s === 'NONE') {
    return 'KOSONG';
  }
  if (s === 'RAGU' || s === 'UNCERTAIN' || s === 'AMBIGUOUS' || s === 'BLUR' || s === '?') {
    return 'RAGU';
  }
  if (
    s === 'G' ||
    s === 'GANDA' ||
    s.includes('GANDA') ||
    s.includes('DOUBLE') ||
    /^[A-E]\s*[,/&+]\s*[A-E]/.test(s)
  ) {
    return 'GANDA';
  }
  if (VALID_ANSWERS.has(s as NormalizedLjkAnswerCode)) {
    return s as NormalizedLjkAnswerCode;
  }
  if (s.length >= 1 && ['A', 'B', 'C', 'D', 'E'].includes(s[0])) {
    return s[0] as NormalizedLjkAnswerCode;
  }
  return 'KOSONG';
}

function normalizeMarkStyle(rawVal: unknown): AsasMarkStyle {
  const s = String(rawVal ?? '')
    .trim()
    .toUpperCase();
  if (VALID_MARKS.has(s as AsasMarkStyle)) {
    return s as AsasMarkStyle;
  }
  return 'LAINNYA';
}

function normalizeQuality(rawVal: unknown): 'BAIK' | 'CUKUP' | 'BURUK' | 'KURANG' {
  const s = String(rawVal ?? '')
    .trim()
    .toUpperCase();
  if (s === 'BAIK' || s === 'GOOD') return 'BAIK';
  if (s === 'BURUK' || s === 'BAD' || s === 'POOR') return 'BURUK';
  if (s === 'KURANG') return 'KURANG';
  return 'CUKUP';
}

function stripMarkdownAndExtractJson(rawText: string): unknown {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  if (!cleaned) return {};

  try {
    return JSON.parse(cleaned);
  } catch {
    const objStart = cleaned.indexOf('{');
    const arrStart = cleaned.indexOf('[');
    let candidate = '';

    if (arrStart !== -1 && (objStart === -1 || arrStart < objStart)) {
      const arrEnd = cleaned.lastIndexOf(']');
      if (arrEnd > arrStart) {
        candidate = cleaned.slice(arrStart, arrEnd + 1);
      }
    } else if (objStart !== -1) {
      const objEnd = cleaned.lastIndexOf('}');
      if (objEnd > objStart) {
        candidate = cleaned.slice(objStart, objEnd + 1);
      }
    }

    if (candidate) {
      try {
        return JSON.parse(candidate);
      } catch (err) {
        console.debug('[LJK Normalizer] Gagal JSON.parse pada potongan kandidat:', {
          snippet: cleaned.slice(0, 500),
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      console.debug('[LJK Normalizer] Tidak menemukan struktur JSON valid pada respons:', {
        snippet: cleaned.slice(0, 500),
      });
    }
    return {};
  }
}

function unwrapParsedPayload(input: unknown): Record<string, any> {
  if (!input) return {};

  // Jika AI mengembalikan array langsung:
  if (Array.isArray(input)) {
    if (input.length === 0) return {};
    const first = input[0];
    // Jika elemen memiliki key hasilJawaban / kolom1_1_10 / jawaban / data, perlakukan sebagai wrapper
    if (
      first &&
      typeof first === 'object' &&
      ('hasilJawaban' in first ||
        'hasil_jawaban' in first ||
        'kolom1_1_10' in first ||
        'kolom2_11_20' in first ||
        'kolom3_21_30' in first ||
        'answers' in first ||
        'data' in first ||
        'result' in first)
    ) {
      return unwrapParsedPayload(first);
    }
    // Jika elemen langsung berupa item jawaban { nomor, jawaban }
    if (first && typeof first === 'object' && ('nomor' in first || 'jawaban' in first)) {
      return { hasilJawaban: input };
    }
    return typeof first === 'object' && first !== null ? first : {};
  }

  if (typeof input !== 'object') return {};

  const obj = input as Record<string, any>;
  if (obj.data && typeof obj.data === 'object') {
    return unwrapParsedPayload(obj.data);
  }
  if (obj.result && typeof obj.result === 'object') {
    return unwrapParsedPayload(obj.result);
  }
  return obj;
}

const COLUMN_SPECS: Array<{ keys: string[]; start: number; end: number }> = [
  { keys: ['kolom1_1_10', 'kolom1', 'col1'], start: 1, end: 10 },
  { keys: ['kolom2_11_20', 'kolom2', 'col2'], start: 11, end: 20 },
  { keys: ['kolom3_21_30', 'kolom3', 'col3'], start: 21, end: 30 },
  { keys: ['kolom4_31_40', 'kolom4', 'col4'], start: 31, end: 40 },
  { keys: ['kolom5_41_50', 'kolom5', 'col5'], start: 41, end: 50 },
];

/**
 * Parser & normalizer defensif untuk respons Grid 5x10 per-kolom maupun legacy hasilJawaban.
 * Dijamin selalu mengembalikan objek AsasVisionScanResult yang terstruktur (tidak pernah undefined).
 */
export function parseAndNormalizeLJKResponse(
  rawInput: unknown,
  maxQuestionCount = 60
): AsasVisionScanResult {
  const safeMaxQ = Math.max(1, Math.min(100, Math.floor(Number(maxQuestionCount) || 60)));

  let parsedRaw: unknown = rawInput;
  if (typeof rawInput === 'string') {
    parsedRaw = stripMarkdownAndExtractJson(rawInput);
  }

  const parsed = unwrapParsedPayload(parsedRaw);
  const deduped = new Map<number, AsasVisionAnswerItem>();

  const pushItem = (item: any, fallbackNomor?: number) => {
    if (!item || typeof item !== 'object') return;
    const rawNum = Number(item.nomor ?? item.no ?? item.number);
    const nomor =
      Number.isFinite(rawNum) && rawNum >= 1 && rawNum <= safeMaxQ
        ? Math.floor(rawNum)
        : fallbackNomor && fallbackNomor >= 1 && fallbackNomor <= safeMaxQ
          ? fallbackNomor
          : NaN;

    if (!Number.isInteger(nomor) || nomor < 1 || nomor > safeMaxQ) return;
    if (deduped.has(nomor)) return;

    const jawaban = normalizeAnswerCode(item.pilihan ?? item.jawaban ?? item.answer ?? item.opsi);
    const hasExplicitMark =
      item.jenisTanda !== undefined && item.jenisTanda !== null && String(item.jenisTanda).trim() !== '';
    const jenisTanda = hasExplicitMark
      ? normalizeMarkStyle(item.jenisTanda)
      : jawaban === 'KOSONG'
        ? 'TIDAK_ADA'
        : 'LAINNYA';

    const rawConfStr = typeof item.confidence === 'string' ? item.confidence.trim().toUpperCase() : '';
    const rawConfidence = Number(item.confidence);
    let confidenceLevel: 'HIGH' | 'MEDIUM' | 'LOW';
    let confidence: number;

    if (rawConfStr === 'HIGH' || rawConfStr === 'MEDIUM' || rawConfStr === 'LOW') {
      confidenceLevel = rawConfStr;
      confidence = rawConfStr === 'HIGH' ? 95 : rawConfStr === 'MEDIUM' ? 72 : 45;
    } else if (Number.isFinite(rawConfidence)) {
      confidence = Math.max(0, Math.min(100, Math.round(rawConfidence)));
      confidenceLevel = confidence >= 82 ? 'HIGH' : confidence >= 65 ? 'MEDIUM' : 'LOW';
    } else {
      confidenceLevel = jawaban === 'RAGU' || jawaban === 'GANDA' ? 'LOW' : 'HIGH';
      confidence = confidenceLevel === 'LOW' ? 45 : 92;
    }

    if (jawaban === 'RAGU' || jawaban === 'GANDA') {
      confidenceLevel = 'LOW';
      confidence = Math.min(confidence, 55);
    }

    const catatan = String(item.catatan ?? item.note ?? '').trim();
    const needsReview =
      Boolean(item.needsReview) ||
      confidenceLevel !== 'HIGH' ||
      confidence < 80 ||
      jawaban === 'KOSONG' ||
      jawaban === 'GANDA' ||
      jawaban === 'RAGU' ||
      Boolean(catatan && /coret|hapus|ragu|tipis|ganda|ralat|tip-ex|buram|silau/i.test(catatan));

    deduped.set(nomor, {
      nomor,
      jawaban,
      jenisTanda,
      confidence,
      confidenceLevel,
      needsReview,
      catatan,
    });
  };

  // 1. Prioritaskan format Grid 5x10 per-kolom (kolom1_1_10 s/d kolom5_41_50)
  let foundPerColumnData = false;
  for (const col of COLUMN_SPECS) {
    let colArr: any[] | null = null;
    for (const k of col.keys) {
      if (Array.isArray(parsed?.[k]) && parsed[k].length > 0) {
        colArr = parsed[k];
        break;
      }
    }
    if (!colArr) continue;
    foundPerColumnData = true;
    colArr.forEach((item, idx) => {
      const posNum = col.start + idx;
      const rawNum = Number(item?.nomor ?? item?.no ?? item?.number);
      const validPosNum =
        Number.isFinite(rawNum) && rawNum >= col.start && rawNum <= col.end
          ? Math.floor(rawNum)
          : posNum <= col.end
            ? posNum
            : undefined;
      pushItem(item, validPosNum);
    });
  }

  // 2. Fallback / gabungkan bila ada hasilJawaban / hasil_jawaban / jawaban / answers
  let rawAnswersCandidate: unknown =
    parsed?.hasilJawaban ||
    parsed?.hasil_jawaban ||
    parsed?.jawaban ||
    parsed?.answers ||
    [];

  if (
    rawAnswersCandidate &&
    !Array.isArray(rawAnswersCandidate) &&
    typeof rawAnswersCandidate === 'object'
  ) {
    rawAnswersCandidate = Object.entries(rawAnswersCandidate as Record<string, unknown>).map(
      ([k, v]) => ({
        nomor: Number(k),
        jawaban: v,
      })
    );
  }

  if (Array.isArray(rawAnswersCandidate) && (!foundPerColumnData || rawAnswersCandidate.length > 0)) {
    for (const item of rawAnswersCandidate) {
      pushItem(item);
    }
  }

  const normalizedArray = Array.from(deduped.values()).sort((a, b) => a.nomor - b.nomor);
  const rawIdentitas = parsed?.identitas && typeof parsed.identitas === 'object' ? parsed.identitas : null;

  return {
    totalTerdeteksi: normalizedArray.length,
    kualitasGambar: normalizeQuality(parsed?.kualitasGambar ?? parsed?.kualitas_gambar),
    peringatanUmum: String(
      parsed?.peringatan_global ?? parsed?.peringatanUmum ?? parsed?.peringatan_umum ?? ''
    ).trim(),
    identitas: rawIdentitas
      ? {
          nama: String(rawIdentitas.nama || '').trim().toUpperCase(),
          kelas: String(rawIdentitas.kelas || '').trim(),
          nomor_peserta: String(rawIdentitas.nomor_peserta || '').trim(),
        }
      : undefined,
    hasilJawaban: normalizedArray,
  };
}
