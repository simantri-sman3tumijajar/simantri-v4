import type { Assessment, SchoolInfo, Student, SubjectItem, Teacher } from '../types';

export type LjkAsasThemePresetId =
  | 'classic_black'
  | 'crimson_red'
  | 'royal_blue'
  | 'emerald_green'
  | 'amber_ochre'
  | 'royal_purple'
  | 'custom';

export interface LjkAsasThemePreset {
  id: Exclude<LjkAsasThemePresetId, 'custom'>;
  label: string;
  hex: string;
  tintBg: string;
  description: string;
}

export const DEFAULT_LJK_ASAS_LOGO_URL = 'https://iili.io/ouK1bzx.png';

export const LJK_ASAS_THEME_PRESETS: LjkAsasThemePreset[] = [
  {
    id: 'classic_black',
    label: 'Hitam / Abu Klasik',
    hex: '#1e293b',
    tintBg: '#f1f5f9',
    description: 'Standar cetak fotokopi & tinta hitam monokrom',
  },
  {
    id: 'crimson_red',
    label: 'Merah Crimson (OMR)',
    hex: '#b91c1c',
    tintBg: '#fef2f2',
    description: 'Kontras tinggi memisahkan tinta cetak merah dari pensil 2B',
  },
  {
    id: 'royal_blue',
    label: 'Biru Royal / Cyan',
    hex: '#0369a1',
    tintBg: '#f0f9ff',
    description: 'Standar LJK sekolah & ujian nasional berwarna biru',
  },
  {
    id: 'emerald_green',
    label: 'Hijau Emerald',
    hex: '#047857',
    tintBg: '#ecfdf5',
    description: 'Nyaman dipindai dengan saturasi rendah terhadap arsiran grafit',
  },
  {
    id: 'amber_ochre',
    label: 'Kuning / Oranye Gelap (Ochre)',
    hex: '#b45309',
    tintBg: '#fffbeb',
    description: 'Tinta ochre OMR ramah pemindai optik & AI Vision',
  },
  {
    id: 'royal_purple',
    label: 'Ungu Akademik',
    hex: '#6d28d9',
    tintBg: '#f5f3ff',
    description: 'Tampilan khas ujian sekolah dengan bingkai ungu tajam',
  },
];

export const DEFAULT_LJK_ASAS_SUBJECTS: string[] = [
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

export const LJK_ASAS_PETUNJUK_PENGISIAN: string[] = [
  'Isilah hanya dengan pensil 2B.',
  'Hitamkan bulatan pilihan secara penuh.',
  'Tulislah Nama Peserta, lalu hitamkan bulatan dibawahnya sesuai dengan huruf di atasnya.',
  'Tulislah Nomor Peserta dan Tanggal Lahir, lalu hitamkan bulatan dibawahnya sesuai dengan angka/huruf di atasnya.',
  'Pilih mata pelajaran dan jenis ujian yang sesuai.',
  'Lembar jawaban ini tidak boleh kotor, basah, robek atau terlipat.',
  'Jika salah hapus sebersih mungkin dengan penghapus, dan pilih jawaban yang menurut Anda Benar.',
  '4 (EMPAT) BULATAN YANG ADA DI LUAR KOTAK JANGAN DIHITAMKAN.',
];

export interface LjkAsasTemplateConfig {
  judulBaris1: string;
  judulBaris2: string;
  asalSekolah: string;
  showAsalSekolahPrefill: boolean;
  logoUrl: string;
  themePreset: LjkAsasThemePresetId;
  themeHex: string;
  mataPelajaran: string[];
  jumlahSoal: 30 | 40 | 50;
  opsiJawaban: 'A-E' | 'A-D';
  progStudiList: string[];
  kodeSoalList: string[];
  updatedAt?: string;
  updatedBy?: string;
}

export function createDefaultLjkAsasTemplateConfig(schoolInfo?: Partial<SchoolInfo> | null): LjkAsasTemplateConfig {
  const activeSem = schoolInfo?.semesterAktif === 'Genap' ? 'GENAP' : 'GANJIL';
  const activeYear = schoolInfo?.tahunAjaranAktif || '2026/2027';

  return {
    judulBaris1: `ASESMEN SUMATIF AKHIR SEMESTER (ASAS) ${activeSem}`,
    judulBaris2: `TAHUN AJARAN ${activeYear}`,
    asalSekolah: schoolInfo?.namaSekolah || '',
    showAsalSekolahPrefill: false,
    logoUrl: DEFAULT_LJK_ASAS_LOGO_URL,
    themePreset: 'classic_black',
    themeHex: '#1e293b',
    mataPelajaran: [...DEFAULT_LJK_ASAS_SUBJECTS],
    jumlahSoal: 50,
    opsiJawaban: 'A-E',
    progStudiList: ['IPA', 'IPS'],
    kodeSoalList: ['A', 'B'],
  };
}

export function normalizeHexColor(hex?: string, fallback = '#1e293b'): string {
  const raw = String(hex || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    const r = raw[1];
    const g = raw[2];
    const b = raw[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = normalizeHexColor(hex).replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

export function normalizeLjkAsasTemplateConfig(
  raw?: Partial<LjkAsasTemplateConfig> | null,
  schoolInfo?: Partial<SchoolInfo> | null
): LjkAsasTemplateConfig {
  const base = createDefaultLjkAsasTemplateConfig(schoolInfo);
  if (!raw || typeof raw !== 'object') return base;

  const soalCount = raw.jumlahSoal === 30 || raw.jumlahSoal === 40 || raw.jumlahSoal === 50 ? raw.jumlahSoal : 50;
  const opsi = raw.opsiJawaban === 'A-D' ? 'A-D' : 'A-E';
  const subjectList =
    Array.isArray(raw.mataPelajaran) && raw.mataPelajaran.length > 0
      ? raw.mataPelajaran.map((s) => String(s || '').trim()).filter(Boolean)
      : base.mataPelajaran;

  const progList =
    Array.isArray(raw.progStudiList) && raw.progStudiList.length > 0
      ? raw.progStudiList.map((s) => String(s || '').trim()).filter(Boolean)
      : base.progStudiList;

  const kodeList =
    Array.isArray(raw.kodeSoalList) && raw.kodeSoalList.length > 0
      ? raw.kodeSoalList.map((s) => String(s || '').trim()).filter(Boolean)
      : base.kodeSoalList;

  return {
    judulBaris1: String(raw.judulBaris1 || base.judulBaris1).trim() || base.judulBaris1,
    judulBaris2: String(raw.judulBaris2 || base.judulBaris2).trim() || base.judulBaris2,
    asalSekolah: typeof raw.asalSekolah === 'string' ? raw.asalSekolah : base.asalSekolah,
    showAsalSekolahPrefill: Boolean(raw.showAsalSekolahPrefill),
    logoUrl: String(raw.logoUrl || DEFAULT_LJK_ASAS_LOGO_URL).trim() || DEFAULT_LJK_ASAS_LOGO_URL,
    themePreset: raw.themePreset || base.themePreset,
    themeHex: normalizeHexColor(raw.themeHex, base.themeHex),
    mataPelajaran: subjectList,
    jumlahSoal: soalCount,
    opsiJawaban: opsi,
    progStudiList: progList,
    kodeSoalList: kodeList,
    updatedAt: raw.updatedAt,
    updatedBy: raw.updatedBy,
  };
}

export type LjkAsasBubbleStatus = 'FILLED' | 'EMPTY' | 'ERASED_SMUDGE' | 'DOUBLE' | 'RAGU';

export type LjkAsasVisionConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

export interface LjkAsasFullVisionItem {
  nomor: number;
  pilihan: 'A' | 'B' | 'C' | 'D' | 'E' | null | 'DOUBLE' | 'RAGU';
  status: LjkAsasBubbleStatus;
  confidence?: LjkAsasVisionConfidence;
  confidence_score: number;
  catatan?: string;
}

export interface LjkAsasIdentitas {
  nama: string;
  kelas: string;
  nomor_peserta: string;
}

export interface LjkAsasFullVisionResult {
  nama_peserta: string;
  nomor_peserta: string;
  kelas?: string;
  tgl_lahir: string;
  mata_pelajaran: string;
  prog_studi: string;
  kode_soal: string;
  identitas?: LjkAsasIdentitas;
  jawaban: LjkAsasFullVisionItem[];
  kualitas_gambar: 'BAIK' | 'CUKUP' | 'BURUK' | 'KURANG';
  peringatan_global?: string;
  catatan_umum?: string;
}

/**
 * STRICT RBAC GUARD 1:
 * HANYA Admin & Operator siMantri yang berhak mengakses & mengelola Desain LJK ASAS.
 * Role `guru` (dan role selain admin/operator) SELALU mengembalikan `false`.
 */
export function canManageLjkAsasDesign(user?: Teacher | null): boolean {
  if (!user) return false;
  if (user.role === 'admin' || user.role === 'operator') return true;
  if (Boolean(user.isAdmin) || Boolean(user.isOperator)) return true;
  if (Array.isArray(user.roles) && (user.roles.includes('admin') || user.roles.includes('operator'))) {
    return true;
  }
  return false;
}

/**
 * STRICT RBAC GUARD 2:
 * Akses ke fitur Koreksi LJK ASAS via Kamera HP / Bridge / Gemini AI Vision.
 */
export function canAccessLjkAsasCorrection(user?: Teacher | null): boolean {
  if (!user) return false;
  if (canManageLjkAsasDesign(user)) return true;
  return Boolean(
    user.role === 'guru' ||
      user.role === 'proctor' ||
      user.role === 'kepala_sekolah' ||
      user.isGuruMapel ||
      (Array.isArray(user.mataPelajaran) && user.mataPelajaran.length > 0)
  );
}

/**
 * Filter daftar paket Bank Soal untuk Koreksi LJK ASAS berdasarkan hak akses pengguna.
 * - Admin & Operator: seluruh paket PG / Kertas
 * - Guru: hanya paket mata pelajaran yang diampu / dibuat oleh guru tersebut
 */
export function filterAssessmentsForLjkAsas(
  assessments: Assessment[],
  user?: Teacher | null,
  subjects?: SubjectItem[]
): Assessment[] {
  if (!Array.isArray(assessments) || !user) return [];
  const isAdminOrOp = canManageLjkAsasDesign(user);

  const teacherSubjects = new Set<string>();
  if (Array.isArray(user.mataPelajaran)) {
    user.mataPelajaran.forEach((m) => {
      if (m) teacherSubjects.add(m.toLowerCase().trim());
    });
  }
  if (Array.isArray(subjects)) {
    subjects.forEach((sbj) => {
      const assigned = sbj.guruAssignments?.some(
        (ga) =>
          ga.teacherId === user.id ||
          (ga.teacherName || '').toLowerCase().trim() === (user.nama || '').toLowerCase().trim()
      );
      if (assigned && sbj.nama) {
        teacherSubjects.add(sbj.nama.toLowerCase().trim());
      }
    });
  }

  return assessments.filter((asm) => {
    if (!asm) return false;
    const isMcqOrPaper =
      asm.jenis === 'ASAS' ||
      asm.jenis === 'ASAJ' ||
      asm.jenis === 'DSMART' ||
      asm.jenis === 'SIMULASI' ||
      asm.jenis === 'Olimpiade' ||
      asm.metode_ujian === 'PAPER' ||
      Boolean(asm.kunciJawabanMaster?.trim()) ||
      (asm.mcqQuestions?.length || 0) > 0;
    if (!isMcqOrPaper) return false;

    if (isAdminOrOp || teacherSubjects.has('semua mata pelajaran')) {
      return true;
    }

    if (asm.guruId === user.id) return true;
    if (
      asm.guruPengampu &&
      user.nama &&
      asm.guruPengampu.toLowerCase().includes(user.nama.toLowerCase())
    ) {
      return true;
    }
    return teacherSubjects.has((asm.mataPelajaran || '').toLowerCase().trim());
  });
}

function normalizeTextToken(str?: string): string {
  return String(str || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;

  const bigrams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) || 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigrams.get(bg) || 0;
    if (count > 0) {
      bigrams.set(bg, count - 1);
      hits++;
    }
  }
  return (2 * hits) / (a.length + b.length - 2);
}

/**
 * Pencocokan cerdas identitas siswa hasil bacaan LJK AI Vision terhadap daftar siswa kelas/sekolah.
 */
export function matchStudentFromLjkExtraction(
  namaPeserta: string,
  nomorPeserta: string,
  students: Student[]
): { student: Student | null; confidence: number; matchedBy: 'nomor_peserta' | 'nama' | 'none' } {
  if (!Array.isArray(students) || students.length === 0) {
    return { student: null, confidence: 0, matchedBy: 'none' };
  }

  const cleanNo = normalizeTextToken(nomorPeserta);
  if (cleanNo.length >= 5) {
    const exactNo = students.find((st) => {
      const candidates = [st.examParticipantNumber, st.nomorPeserta, st.nisn]
        .map(normalizeTextToken)
        .filter(Boolean);
      return candidates.some((c) => c === cleanNo || c.endsWith(cleanNo) || cleanNo.endsWith(c));
    });
    if (exactNo) {
      return { student: exactNo, confidence: 0.98, matchedBy: 'nomor_peserta' };
    }
  }

  const cleanName = normalizeTextToken(namaPeserta);
  if (cleanName.length >= 2) {
    let bestStudent: Student | null = null;
    let bestScore = 0;

    for (const st of students) {
      const target = normalizeTextToken(st.nama);
      if (!target) continue;
      if (target === cleanName) {
        return { student: st, confidence: 1, matchedBy: 'nama' };
      }
      let score = diceSimilarity(cleanName, target);
      if (target.startsWith(cleanName) || cleanName.startsWith(target)) {
        score = Math.max(score, 0.86);
      }
      if (score > bestScore) {
        bestScore = score;
        bestStudent = st;
      }
    }

    if (bestStudent && bestScore >= 0.48) {
      return { student: bestStudent, confidence: Number(bestScore.toFixed(2)), matchedBy: 'nama' };
    }
  }

  return { student: null, confidence: 0, matchedBy: 'none' };
}
