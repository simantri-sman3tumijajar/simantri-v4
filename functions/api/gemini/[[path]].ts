// Cloudflare Pages Functions: /api/gemini/* Edge Vision Gateway
// Executes Gemini Vision endpoints directly on Cloudflare Edge Workers via official Gemini REST API
// (or forwards to BACKEND_ORIGIN when configured), eliminating fall-through to [[path]].ts.

interface Env {
  GEMINI_API_KEY?: any;
  GOOGLE_GENAI_API_KEY?: any;
  VITE_GEMINI_API_KEY?: any;
  GOOGLE_API_KEY?: any;
  API_KEY?: any;
  GEMINI_KEY?: any;
  GENAI_API_KEY?: any;
  BACKEND_ORIGIN?: string;
  [key: string]: any;
}

function cleanSecretString(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s || s === '[object Object]' || s === 'undefined' || s === 'null') return '';
  return s.replace(/^["']+|["']+$/g, '').trim();
}

async function resolveValueFromBinding(val: any): Promise<string> {
  if (!val) return '';
  if (typeof val === 'string') return cleanSecretString(val);
  // Cloudflare Secrets Store binding: { get(): Promise<string> }
  if (typeof val === 'object' && typeof val.get === 'function') {
    try {
      const secretVal = await val.get();
      return cleanSecretString(secretVal);
    } catch {
      return '';
    }
  }
  return '';
}

async function resolveGeminiApiKey(env: Env): Promise<{ apiKey: string; visibleKeys: string[] }> {
  const safeEnv = env && typeof env === 'object' ? env : {};
  const visibleKeys = Object.keys(safeEnv).filter((k) => Boolean(safeEnv[k]));

  const priorityKeys = [
    'GEMINI_API_KEY',
    'GOOGLE_GENAI_API_KEY',
    'VITE_GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'GEMINI_KEY',
    'GENAI_API_KEY',
    'API_KEY',
  ];

  for (const key of priorityKeys) {
    const resolved = await resolveValueFromBinding((safeEnv as any)[key]);
    if (resolved) return { apiKey: resolved, visibleKeys };
  }

  // Fallback: scan case-insensitive / trimmed env keys (handles trailing spaces or lowercase names)
  for (const [rawKey, rawVal] of Object.entries(safeEnv)) {
    const upper = rawKey.trim().toUpperCase();
    if (
      upper.includes('GEMINI') ||
      upper.includes('GENAI') ||
      upper === 'GOOGLE_API_KEY' ||
      upper === 'GOOGLE_KEY'
    ) {
      const resolved = await resolveValueFromBinding(rawVal);
      if (resolved) return { apiKey: resolved, visibleKeys };
    }
  }

  // Fallback: globalThis.process?.env if nodejs_compat flag is active
  const procEnv = (globalThis as any)?.process?.env;
  if (procEnv && typeof procEnv === 'object') {
    for (const key of priorityKeys) {
      const resolved = cleanSecretString(procEnv[key]);
      if (resolved) return { apiKey: resolved, visibleKeys };
    }
  }

  return { apiKey: '', visibleKeys };
}

const JSON_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
};

const EDGE_FALLBACK_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
];

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

function extractMimeAndBase64(rawInput: string, fallbackMime = 'image/jpeg'): { mimeType: string; data: string } {
  const trimmed = String(rawInput || '').trim();
  const uriMatch = trimmed.match(/^data:([^;]+);base64,([\s\S]*)$/i);
  if (uriMatch) {
    let detectedMime = (uriMatch[1] || fallbackMime).trim().toLowerCase();
    if (detectedMime === 'image/jpg') detectedMime = 'image/jpeg';
    if (!detectedMime || detectedMime === 'application/octet-stream') detectedMime = fallbackMime || 'image/jpeg';
    return {
      mimeType: detectedMime,
      data: (uriMatch[2] || '').replace(/\s+/g, ''),
    };
  }
  let cleanFallback = (fallbackMime || 'image/jpeg').trim().toLowerCase();
  if (cleanFallback === 'image/jpg') cleanFallback = 'image/jpeg';
  if (!cleanFallback || cleanFallback === 'application/octet-stream') cleanFallback = 'image/jpeg';
  return {
    mimeType: cleanFallback,
    data: trimmed.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, ''),
  };
}

function extractResponseText(apiJson: any): string {
  const parts = apiJson?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function safeParseJson<T>(rawText: string | undefined, fallback: T): T {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  if (!cleaned) return fallback;
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const objStart = cleaned.indexOf('{');
    const objEnd = cleaned.lastIndexOf('}');
    if (objStart !== -1 && objEnd > objStart) {
      try {
        return JSON.parse(cleaned.slice(objStart, objEnd + 1)) as T;
      } catch {}
    }
    return fallback;
  }
}

async function callGeminiEdge(options: {
  apiKey: string;
  preferredModel?: string;
  systemInstruction?: string;
  parts: any[];
  responseSchema?: any;
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
}): Promise<{ text: string; usedModel: string }> {
  const models = options.preferredModel
    ? [options.preferredModel, ...EDGE_FALLBACK_MODELS.filter((m) => m !== options.preferredModel)]
    : EDGE_FALLBACK_MODELS;

  let lastError: Error | null = null;

  for (const modelName of models) {
    const generationConfig: Record<string, any> = {
      responseMimeType: 'application/json',
    };
    if (options.responseSchema) {
      generationConfig.responseSchema = options.responseSchema;
    }
    if (modelName.startsWith('gemini-3') || modelName.startsWith('gemini-4')) {
      generationConfig.thinkingConfig = {
        thinkingLevel: options.thinkingLevel || 'LOW',
      };
    }

    const body: Record<string, any> = {
      contents: [{ role: 'user', parts: options.parts }],
      generationConfig,
    };
    if (options.systemInstruction) {
      body.systemInstruction = { parts: [{ text: options.systemInstruction }] };
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(options.apiKey)}`;

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });

        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = payload?.error?.message || `HTTP ${res.status}`;
          lastError = new Error(`${modelName}: ${msg}`);
          if (res.status === 429 || res.status === 503) {
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, 450 * attempt));
              continue;
            }
            break;
          }
          break;
        }

        const text = extractResponseText(payload);
        if (text) {
          return { text, usedModel: modelName };
        }
        lastError = new Error(`Model ${modelName} mengembalikan respons kosong.`);
      } catch (err: any) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }
  }

  throw lastError || new Error('Gagal memanggil Gemini API pada Cloudflare Edge.');
}

async function handleScanLjkAsasFull(body: any, apiKey: string): Promise<Response> {
  const { imageBase64, originalImageBase64, templateConfig, fallbackSubjectName = '' } = body || {};

  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return jsonResponse({ success: false, message: 'Foto LJK ASAS belum tersedia atau format gambar tidak valid.' }, 400);
  }

  const { mimeType: optMime, data: optBase64 } = extractMimeAndBase64(imageBase64, 'image/jpeg');
  if (!optBase64 || optBase64.length <= 1000) {
    return jsonResponse({ success: false, message: 'Ukuran foto LJK terlalu kecil atau kosong. Silakan potret ulang dengan jelas.' }, 400);
  }

  const rawSoalCount = Number(templateConfig?.jumlahSoal);
  const activeCount = rawSoalCount === 30 || rawSoalCount === 40 || rawSoalCount === 50 ? rawSoalCount : 50;
  const opsiMode = templateConfig?.opsiJawaban === 'A-D' ? 'A-D' : 'A-E';
  const validChoices = opsiMode === 'A-D' ? ['A', 'B', 'C', 'D'] : ['A', 'B', 'C', 'D', 'E'];

  const daftarMapel: string[] =
    Array.isArray(templateConfig?.mataPelajaran) && templateConfig.mataPelajaran.length > 0
      ? templateConfig.mataPelajaran.map((m: any) => String(m).trim()).filter(Boolean)
      : [
          'P. Agama Islam',
          'P. Agama Kristen',
          'PPKn',
          'Bahasa Indonesia',
          'Bahasa Inggris',
          'Matematika',
          'Penjas Orkes',
          'Sejarah Indonesia',
          'Geografi Peminatan',
          'Fisika Peminatan',
          'Ekonomi Peminatan',
          'Biologi Peminatan',
          'Pend. Anti Korupsi',
          'Bahasa Daerah Lampung',
          'Prakarya dan KWU',
          'Koding dan KI',
          'Seni Rupa',
          'Seni Musik',
        ];

  const daftarProdi: string[] =
    Array.isArray(templateConfig?.progStudiList) && templateConfig.progStudiList.length > 0
      ? templateConfig.progStudiList.map((p: any) => String(p).trim()).filter(Boolean)
      : ['IPA', 'IPS'];

  const daftarKode: string[] =
    Array.isArray(templateConfig?.kodeSoalList) && templateConfig.kodeSoalList.length > 0
      ? templateConfig.kodeSoalList.map((k: any) => String(k).trim()).filter(Boolean)
      : ['A', 'B'];

  const parts: any[] = [
    { text: '[Citra LJK ASAS Utama (Pre-Processed Adaptive Contrast)]' },
    { inlineData: { mimeType: optMime, data: optBase64 } },
  ];

  if (originalImageBase64 && typeof originalImageBase64 === 'string') {
    const { mimeType: origMime, data: origBase64 } = extractMimeAndBase64(originalImageBase64, 'image/jpeg');
    if (origBase64 && origBase64.length > 1000 && origBase64 !== optBase64) {
      parts.push({ text: '[Citra LJK ASAS Asli (Cross-Check Arsiran Tipis / Bekas Hapusan)]' });
      parts.push({ inlineData: { mimeType: origMime, data: origBase64 } });
    }
  }

  const systemInstruction = `Anda adalah Mesin Computer Vision OMR Presisi Tinggi khusus Lembar Jawaban Komputer (LJK) ASAS siMantri.
Tugas Anda mengekstrak seluruh identitas peserta DAN seluruh jawaban pilihan ganda secara super teliti, toleran terhadap tinta template LJK warna apa pun (hitam, merah, biru, hijau, oranye/ochre, ungu), serta toleran terhadap kertas sedikit miring atau berbayang.

ATURAN PEMBACAAN MUTLAK:
1. KALIBRASI 4 TITIK JANGKAR (FIDUCIAL MARKERS):
   - Temukan 4 bulatan hitam pekat (#000000) di LUAR kotak utama (2 di kiri/kanan atas, 2 di kiri/kanan bawah) untuk memastikan orientasi tegak lurus & pemetaan kolom/baris yang presisi.
2. IDENTITAS PESERTA (CROSS-CHECK TULISAN TANGAN & BULATAN):
   - NAMA PESERTA (kiri tengah, 21 kolom x 26 baris A–Z): Baca huruf kapital tulisan tangan di kotak atas DAN bulatan A–Z di bawahnya. Gabungkan menjadi nama lengkap dengan spasi wajar (contoh: "AJI MUFANDI").
   - NOMOR PESERTA (tengah atas, format XX-XXX-XXX-X): Baca kotak tulisan tangan & bulatan 0–9 di bawahnya.
   - TGL LAHIR (kanan atas, 6 kolom DD-MM-YY): Format "DD-MM-YY" (atau "" jika kosong).
   - MATA PELAJARAN: Cocokkan bulatan yang dihitamkan terhadap daftar mapel aktif berikut: ${JSON.stringify(daftarMapel)}. Jika kosong/ragu, isi ""${fallbackSubjectName ? ` (referensi mapel ujian saat ini: "${fallbackSubjectName}")` : ''}.
   - PROG STUDI: Cocokkan terhadap ${JSON.stringify(daftarProdi)} (atau "" jika kosong).
   - KODE SOAL: Cocokkan terhadap ${JSON.stringify(daftarKode)} (atau "" jika kosong).
3. GRID JAWABAN (${activeCount} SOAL, OPSI ${opsiMode}):
   - Tersusun per kolom vertikal berisi 10 soal (1–10, 11–20, 21–30${activeCount >= 40 ? ', 31–40' : ''}${activeCount === 50 ? ', 41–50' : ''}).
   - Jangan tertukar baris/kolom! Evaluasi posisi bulatan kiri-ke-kanan (${validChoices.join(', ')}).
   - Klasifikasi status per nomor:
     * "FILLED": 1 bulatan jelas terisi (hitam penuh 2B, arsiran pensil, silang, atau centang) -> pilihan = "${validChoices.join('"/"')}".
     * "EMPTY": semua bulatan kosong -> pilihan = "EMPTY".
     * "ERASED_SMUDGE": ada bekas hapusan tebal/kotor atau arsiran sangat tipis meragukan -> pilihan = huruf tergelap atau "EMPTY", confidence_score rendah (< 0.72).
     * "DOUBLE": >= 2 bulatan dihitamkan setara tanpa coretan batal -> pilihan = "DOUBLE", confidence_score <= 0.6.
   - Kembalikan TEPAT nomor 1 sampai ${activeCount} secara berurutan pada array "jawaban".`;

  const prompt = `Ekstrak seluruh data LJK ASAS pada gambar terlampir sesuai konfigurasi template aktif:
- Jumlah Soal Aktif: ${activeCount} (nomor 1 s.d. ${activeCount})
- Opsi Jawaban Sah: ${opsiMode}
- Daftar Mapel Template: ${daftarMapel.join(', ')}
- Daftar Prog Studi: ${daftarProdi.join(', ')}
- Daftar Kode Soal: ${daftarKode.join(', ')}

Kembalikan JSON sesuai skema dengan confidence_score bernilai desimal 0.0 sampai 1.0.`;

  parts.push({ text: prompt });

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      nama_peserta: { type: 'STRING' },
      nomor_peserta: { type: 'STRING' },
      tgl_lahir: { type: 'STRING' },
      mata_pelajaran: { type: 'STRING' },
      prog_studi: { type: 'STRING' },
      kode_soal: { type: 'STRING' },
      kualitas_gambar: { type: 'STRING' },
      catatan_umum: { type: 'STRING' },
      jawaban: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            nomor: { type: 'INTEGER' },
            pilihan: { type: 'STRING' },
            status: { type: 'STRING' },
            confidence_score: { type: 'NUMBER' },
            catatan: { type: 'STRING' },
          },
          required: ['nomor', 'pilihan', 'status', 'confidence_score'],
        },
      },
    },
    required: ['nama_peserta', 'nomor_peserta', 'mata_pelajaran', 'jawaban', 'kualitas_gambar'],
  };

  const { text, usedModel } = await callGeminiEdge({
    apiKey,
    preferredModel: 'gemini-4-hydrogen',
    systemInstruction,
    parts,
    responseSchema,
    thinkingLevel: 'LOW',
  });

  const parsed = safeParseJson<any>(text, {});
  const rawItems: any[] = Array.isArray(parsed.jawaban) ? parsed.jawaban : [];
  const itemByNum = new Map<number, any>();
  for (const it of rawItems) {
    const n = Number(it?.nomor);
    if (Number.isInteger(n) && n >= 1 && n <= activeCount && !itemByNum.has(n)) {
      itemByNum.set(n, it);
    }
  }

  const normalizedAnswers = [];
  for (let q = 1; q <= activeCount; q++) {
    const raw = itemByNum.get(q) || {};
    const rawChoice = String(raw.pilihan ?? '').trim().toUpperCase();
    const rawStatus = String(raw.status ?? '').trim().toUpperCase();
    let rawConf = Number(raw.confidence_score);
    if (!Number.isFinite(rawConf)) rawConf = 0.85;
    if (rawConf > 1) rawConf = rawConf / 100;
    rawConf = Math.max(0, Math.min(1, Number(rawConf.toFixed(2))));

    let pilihan: 'A' | 'B' | 'C' | 'D' | 'E' | null | 'DOUBLE' = null;
    let status: 'FILLED' | 'EMPTY' | 'ERASED_SMUDGE' | 'DOUBLE' = 'EMPTY';

    if (rawStatus === 'DOUBLE' || rawChoice === 'DOUBLE' || rawChoice === 'GANDA' || rawChoice === 'G') {
      pilihan = 'DOUBLE';
      status = 'DOUBLE';
      rawConf = Math.min(rawConf, 0.6);
    } else if (validChoices.includes(rawChoice)) {
      pilihan = rawChoice as 'A' | 'B' | 'C' | 'D' | 'E';
      status = rawStatus === 'ERASED_SMUDGE' ? 'ERASED_SMUDGE' : 'FILLED';
    } else if (rawStatus === 'ERASED_SMUDGE') {
      pilihan = null;
      status = 'ERASED_SMUDGE';
      rawConf = Math.min(rawConf, 0.65);
    } else {
      pilihan = null;
      status = 'EMPTY';
    }

    normalizedAnswers.push({
      nomor: q,
      pilihan,
      status,
      confidence_score: pilihan === null && status === 'EMPTY' ? Math.max(0.8, rawConf) : rawConf,
      catatan: String(raw.catatan || '').trim(),
    });
  }

  const qualityRaw = String(parsed.kualitas_gambar || 'BAIK').trim().toUpperCase();
  const kualitas_gambar: 'BAIK' | 'CUKUP' | 'KURANG' =
    qualityRaw === 'KURANG' ? 'KURANG' : qualityRaw === 'CUKUP' ? 'CUKUP' : 'BAIK';

  return jsonResponse({
    success: true,
    usedModel,
    data: {
      nama_peserta: String(parsed.nama_peserta || '').trim().toUpperCase(),
      nomor_peserta: String(parsed.nomor_peserta || '').trim(),
      tgl_lahir: String(parsed.tgl_lahir || '').trim(),
      mata_pelajaran: String(parsed.mata_pelajaran || fallbackSubjectName || '').trim(),
      prog_studi: String(parsed.prog_studi || '').trim().toUpperCase(),
      kode_soal: String(parsed.kode_soal || '').trim().toUpperCase(),
      jawaban: normalizedAnswers,
      kualitas_gambar,
      catatan_umum: String(parsed.catatan_umum || '').trim(),
    },
  });
}

function normalize5x10Response(rawText: string, maxQ: number) {
  const parsed = safeParseJson<any>(rawText, {});
  const itemsByNum = new Map<number, any>();
  const colKeys = ['kolom1_1_10', 'kolom2_11_20', 'kolom3_21_30', 'kolom4_31_40', 'kolom5_41_50'];

  colKeys.forEach((colKey, colIdx) => {
    const arr = Array.isArray(parsed?.[colKey]) ? parsed[colKey] : [];
    arr.forEach((it: any, rowIdx: number) => {
      const n = Number(it?.nomor) || colIdx * 10 + rowIdx + 1;
      if (Number.isInteger(n) && n >= 1 && n <= maxQ && !itemsByNum.has(n)) {
        itemsByNum.set(n, it);
      }
    });
  });

  if (Array.isArray(parsed?.hasilJawaban)) {
    for (const it of parsed.hasilJawaban) {
      const n = Number(it?.nomor);
      if (Number.isInteger(n) && n >= 1 && n <= maxQ && !itemsByNum.has(n)) {
        itemsByNum.set(n, it);
      }
    }
  }

  const hasilJawaban: any[] = [];
  const nomorMeragukan: number[] = [];
  let totalTerdeteksi = 0;

  for (let n = 1; n <= maxQ; n++) {
    const raw = itemsByNum.get(n) || {};
    const ansRaw = String(raw.jawaban || 'KOSONG').trim().toUpperCase();
    const jawaban = ['A', 'B', 'C', 'D', 'E', 'GANDA', 'KOSONG'].includes(ansRaw)
      ? ansRaw
      : 'KOSONG';
    if (['A', 'B', 'C', 'D', 'E'].includes(jawaban)) totalTerdeteksi++;
    const conf = Math.max(0, Math.min(100, Math.round(Number(raw.confidence ?? (jawaban === 'KOSONG' ? 85 : 90)))));
    const needsReview = Boolean(raw.needsReview) || jawaban === 'GANDA' || conf < 80;
    if (needsReview) nomorMeragukan.push(n);

    hasilJawaban.push({
      nomor: n,
      jawaban,
      confidence: conf,
      needsReview,
      markStyle: jawaban === 'KOSONG' ? 'TIDAK_ADA' : 'BULATAN_PENUH',
      catatan: String(raw.catatan || '').trim(),
    });
  }

  const qRaw = String(parsed?.kualitasGambar || 'BAIK').trim().toUpperCase();
  const kualitasGambar = qRaw === 'KURANG' ? 'KURANG' : qRaw === 'CUKUP' ? 'CUKUP' : 'BAIK';

  return {
    namaPeserta: '',
    nomorPeserta: '',
    tanggalLahir: '',
    programStudi: '',
    kodeSoal: '',
    kualitasGambar,
    peringatanUmum: String(parsed?.peringatanUmum || '').trim(),
    hasilJawaban,
    nomorMeragukan,
    totalTerdeteksi,
  };
}

async function handleScanAsas5x10(body: any, apiKey: string): Promise<Response> {
  const {
    imageBase64,
    originalImageBase64,
    includeOriginal = false,
    stage = 1,
    sliceMode = 'full',
    questionCount = 50,
    precisionMode = 'fast',
    studentName = '',
    subjectName = '',
  } = body || {};

  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return jsonResponse({ success: false, message: 'Foto area jawaban LJK belum tersedia atau tidak valid.' }, 400);
  }
  const { mimeType: optMime, data: optBase64 } = extractMimeAndBase64(imageBase64, 'image/jpeg');
  if (!optBase64 || optBase64.length <= 1000) {
    return jsonResponse({ success: false, message: 'Gambar hasil tangkapan kamera LJK kosong atau terlalu kecil.' }, 400);
  }

  const activeStage = Number(stage) === 3 ? 3 : Number(stage) === 2 ? 2 : 1;
  const activeSliceMode: 'full' | 'left_1_30' | 'right_21_50' =
    sliceMode === 'left_1_30' || sliceMode === 'right_21_50' ? sliceMode : 'full';
  const activeCount = Math.max(1, Math.min(50, Math.floor(Number(questionCount) || 50)));
  const isSuperTeliti = precisionMode === 'super_teliti' || activeStage === 3;
  const preferredModel = activeStage === 3 ? 'gemini-2.5-flash' : 'gemini-4-hydrogen';

  const parts: any[] = [{ inlineData: { mimeType: optMime, data: optBase64 } }];
  if ((activeStage === 3 || includeOriginal) && originalImageBase64 && typeof originalImageBase64 === 'string') {
    const { mimeType: origMime, data: origBase64 } = extractMimeAndBase64(originalImageBase64, 'image/jpeg');
    if (origBase64 && origBase64.length > 1000 && origBase64 !== optBase64) {
      parts.push({ inlineData: { mimeType: origMime, data: origBase64 } });
    }
  }

  const systemInstruction = `Anda adalah Mesin Computer Vision OMR Presisi Tinggi LJK Format Baku 5x10 SiMantri.
Temukan kotak "JAWABAN (Pilih Jawaban Yang Paling Benar)" dengan 5 kolom vertikal (1-10, 11-20, 21-30, 31-40, 41-50) dan 5 bulatan (A, B, C, D, E). Abaikan bulatan identitas atas & 2 lubang perforasi bawah. Ekstrak seluruh nomor 1 hingga ${activeCount} per kolom.`;

  parts.push({
    text: `Mode: stage ${activeStage}, slice ${activeSliceMode}. Target nomor 1..${activeCount}${studentName ? `, Siswa: ${studentName}` : ''}${subjectName ? `, Mapel: ${subjectName}` : ''}. Kembalikan JSON kolom1_1_10 s.d. kolom5_41_50.`,
  });

  const columnItemSchema = {
    type: 'OBJECT',
    properties: {
      nomor: { type: 'INTEGER' },
      jawaban: { type: 'STRING' },
      confidence: { type: 'INTEGER' },
      needsReview: { type: 'BOOLEAN' },
      catatan: { type: 'STRING' },
    },
    required: ['nomor', 'jawaban', 'confidence', 'needsReview'],
  };

  const { text, usedModel } = await callGeminiEdge({
    apiKey,
    preferredModel,
    systemInstruction,
    parts,
    thinkingLevel: isSuperTeliti ? 'HIGH' : 'MEDIUM',
    responseSchema: {
      type: 'OBJECT',
      properties: {
        kualitasGambar: { type: 'STRING' },
        peringatanUmum: { type: 'STRING' },
        kolom1_1_10: { type: 'ARRAY', items: columnItemSchema },
        kolom2_11_20: { type: 'ARRAY', items: columnItemSchema },
        kolom3_21_30: { type: 'ARRAY', items: columnItemSchema },
        kolom4_31_40: { type: 'ARRAY', items: columnItemSchema },
        kolom5_41_50: { type: 'ARRAY', items: columnItemSchema },
      },
      required: ['kualitasGambar', 'kolom1_1_10', 'kolom2_11_20', 'kolom3_21_30', 'kolom4_31_40', 'kolom5_41_50'],
    },
  });

  return jsonResponse({
    success: true,
    stage: activeStage,
    sliceMode: activeSliceMode,
    usedModel,
    precisionMode: isSuperTeliti ? 'super_teliti' : precisionMode,
    data: normalize5x10Response(text, activeCount),
  });
}

export async function onRequest(context: {
  request: Request;
  params: { path: string[] };
  env: Env;
}) {
  const { request, params, env } = context;
  const subPath = (params.path || []).join('/').replace(/^\/+/, '');

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: JSON_HEADERS });
  }

  const { apiKey, visibleKeys } = await resolveGeminiApiKey(env);

  if (request.method === 'GET' && (subPath === 'health' || subPath === '')) {
    return jsonResponse({
      success: true,
      runtime: 'cloudflare-pages-edge',
      configured: Boolean(apiKey),
      envKeysPresent: visibleKeys,
    });
  }

  if (request.method !== 'POST') {
    return jsonResponse({ success: false, message: 'Metode tidak diizinkan. Gunakan POST.' }, 405);
  }

  const backendOrigin = cleanSecretString(env?.BACKEND_ORIGIN).replace(/\/+$/, '');

  // Optional pass-through to Node backend if configured without Cloudflare Edge key
  if (!apiKey && backendOrigin) {
    try {
      const upstream = await fetch(`${backendOrigin}/api/gemini/${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: await request.text(),
      });
      const text = await upstream.text();
      return new Response(text, { status: upstream.status, headers: JSON_HEADERS });
    } catch (err: any) {
      return jsonResponse({ success: false, message: 'Gagal meneruskan ke backend AI: ' + (err?.message || 'Error') }, 502);
    }
  }

  if (!apiKey) {
    const keysInfo = visibleKeys.length > 0 ? visibleKeys.join(', ') : 'tidak ada';
    return jsonResponse(
      {
        success: false,
        message:
          `GEMINI_API_KEY belum terbaca oleh Worker runtime Cloudflare Pages (bindings aktif: ${keysInfo}). ` +
          `Pastikan di Cloudflare Dashboard > Settings > Variables and Secrets (bukan Build variables) sudah ditambahkan GEMINI_API_KEY bertipe Secret/Encrypted pada tab Production maupun Preview, lalu jalankan Retry deployment.`,
      },
      503
    );
  }

  try {
    const body = await request.json().catch(() => ({}));

    if (subPath === 'scan-ljk-asas-full') {
      return await handleScanLjkAsasFull(body, apiKey);
    }
    if (subPath === 'scan-asas-ljk') {
      return await handleScanAsas5x10(body, apiKey);
    }

    return jsonResponse(
      {
        success: false,
        message: `Endpoint AI /api/gemini/${subPath} belum diaktifkan di Cloudflare Pages Worker. Hubungkan BACKEND_ORIGIN atau jalankan server Node.js.`,
      },
      501
    );
  } catch (err: any) {
    const errMsg = err?.message || String(err);
    const friendly =
      errMsg.includes('API_KEY_INVALID') || errMsg.includes('PERMISSION_DENIED')
        ? 'API Key Gemini tidak valid atau belum aktif pada Cloudflare Pages Environment Variables.'
        : errMsg.includes('503') || errMsg.includes('429') || errMsg.includes('quota')
        ? 'Layanan AI Vision sedang sibuk (antrian kuota tinggi). Silakan ulangi scan lembar LJK ini sesaat lagi.'
        : 'Gagal memproses gambar LJK via Gemini AI Vision: ' + errMsg;
    return jsonResponse({ success: false, message: friendly }, 500);
  }
}
