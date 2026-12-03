import { RaporPendidikanDoc, RaporPendidikanRekomendasi } from '../types';
import { RaporPendidikanEstimation } from './raportPendidikanEstimator';

export type SmartRecommendationDomain = 'literasi' | 'numerasi' | 'pembelajaran';

export interface SmartRaporRecommendation {
  id: string;
  rank: number;
  tingkatPrioritas: 'Prioritas Utama' | 'Rekomendasi Pendukung';
  priorityBadge: string;
  domain: SmartRecommendationDomain;
  kategoriLabel: string;
  kodeIndikator?: string;
  indikatorAsli: string;
  judulSederhana: string;
  ringkasanMasalahSederhana: string;
  langkahPraktis: string[];
  targetPihak: string;
  dampakEstimasi: string;
  konteksSekolahTerkini?: string;
  skorRapor?: number;
  capaianRapor?: string;
  akarMasalahAsli?: string;
  inspirasiBenahiAsli?: string[];
  programArkas?: string;
  tautanReferensi?: string;
  sumberTahunRapor: number | null;
}

export interface SmartRaporRecommendationSummary {
  raporYear: number | null;
  hasUploadedRapor: boolean;
  totalCount: number;
  priorityCount: number;
  supportingCount: number;
  literasiCount: number;
  numerasiCount: number;
  pembelajaranCount: number;
  headlineActionNote: string;
  recommendations: SmartRaporRecommendation[];
}

const STOP_WORDS = new Set([
  'yang', 'dan', 'atau', 'untuk', 'pada', 'dalam', 'dengan', 'secara', 'melalui',
  'agar', 'bagi', 'oleh', 'dari', 'ke', 'di', 'serta', 'ini', 'itu', 'adalah',
  'peserta', 'didik', 'siswa', 'satuan', 'pendidikan', 'sekolah', 'guru', 'pendidik',
]);

/**
 * Normalize text for exact/near-duplicate detection across priority cards & explanations.
 */
function normalizeSentence(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/^(?:fokus perbaikan|catatan akar masalah|catatan|masalah|indikator)\s*:\s*/i, '')
    .replace(/^[a-e]\.\d+(?:\.\d+)?[\s\-:.]*/i, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getSignificantTokens(norm: string): string[] {
  return norm
    .split(' ')
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
}

/**
 * Returns true if candidate sentence is identical, a substring/superset,
 * or shares >= 80% overlapping meaningful terms with any text already shown.
 */
function isDuplicateOrOverlapping(candidate: string, seenSet: Set<string>): boolean {
  const norm = normalizeSentence(candidate);
  if (!norm) return true;
  if (seenSet.has(norm)) return true;

  const candTokens = getSignificantTokens(norm);
  for (const existing of seenSet) {
    if (!existing) continue;
    if (norm.length >= 16 && existing.length >= 16) {
      if (existing.includes(norm) || norm.includes(existing)) {
        return true;
      }
    }
    if (candTokens.length >= 4) {
      const existTokens = getSignificantTokens(existing);
      if (existTokens.length >= 4) {
        const existSet = new Set(existTokens);
        const intersection = candTokens.filter((t) => existSet.has(t)).length;
        const minLen = Math.min(candTokens.length, existTokens.length);
        const maxLen = Math.max(candTokens.length, existTokens.length);
        if (intersection / minLen >= 0.85 || intersection / maxLen >= 0.78) {
          return true;
        }
      }
    }
  }
  return false;
}

function registerSeen(text: string | undefined | null, seenSet: Set<string>): void {
  const norm = normalizeSentence(text);
  if (norm) seenSet.add(norm);
}

function detectDomain(rec: RaporPendidikanRekomendasi): SmartRecommendationDomain {
  const txt = `${rec.kodeIndikator || ''} ${rec.kategori || ''} ${rec.indikator || ''} ${rec.akarMasalah || ''}`.toLowerCase();
  if (txt.includes('a.1') || txt.includes('literasi') || txt.includes('teks sastra') || txt.includes('teks informasi')) {
    return 'literasi';
  }
  if (txt.includes('a.2') || txt.includes('numerasi') || txt.includes('bilangan') || txt.includes('aljabar') || txt.includes('geometri')) {
    return 'numerasi';
  }
  return 'pembelajaran';
}

function cleanIndicatorLabel(indikator?: string): string {
  return (indikator || '')
    .replace(/^[A-E]\.\d+(?:\.\d+)?[\s\-:.]*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function simplifyActionTitle(
  domain: SmartRecommendationDomain,
  rec: RaporPendidikanRekomendasi,
  usedTitles: Set<string>
): string {
  const txt = `${rec.kodeIndikator || ''} ${rec.indikator || ''} ${rec.akarMasalah || ''}`.toLowerCase();
  const candidates: string[] = [];

  if (domain === 'literasi') {
    if (txt.includes('informasi')) candidates.push('Perkuat Pemahaman Teks Informasi & Data');
    if (txt.includes('sastra')) candidates.push('Tingkatkan Refleksi & Analisis Teks Sastra');
    if (txt.includes('mengakses') || txt.includes('menemukan')) candidates.push('Latih Keterampilan Menemukan Informasi Teks');
    if (txt.includes('mengevaluasi') || txt.includes('merefleksi')) candidates.push('Asah Kemampuan Evaluasi & Refleksi Bacaan');
    candidates.push('Tingkatkan Kemampuan Literasi Membaca Siswa');
  } else if (domain === 'numerasi') {
    if (txt.includes('geometri') || txt.includes('pengukuran')) candidates.push('Perkuat Penalaran Geometri & Pengukuran Kontekstual');
    if (txt.includes('data') || txt.includes('ketidakpastian')) candidates.push('Biasakan Analisis Data, Grafik & Peluang Nyata');
    if (txt.includes('aljabar')) candidates.push('Latih Pemecahan Masalah Aljabar & Rasio');
    if (txt.includes('bilangan')) candidates.push('Kuatkan Konsep Bilangan & Operasi Hitung Terapan');
    candidates.push('Tingkatkan Kemampuan Numerasi & Logika Hitung');
  } else {
    if (txt.includes('d.1.3') || txt.includes('interaktif') || txt.includes('berpusat')) candidates.push('Terapkan Metode Belajar Aktif & Berdiferensiasi');
    if (txt.includes('d.1.1') || txt.includes('manajemen kelas')) candidates.push('Perkuat Pengelolaan Kelas yang Kondusif');
    if (txt.includes('d.1.2') || txt.includes('dukungan psikologis') || txt.includes('afektif')) candidates.push('Tingkatkan Dukungan Psikologis & Umpan Balik Siswa');
    if (txt.includes('d.1') || txt.includes('kualitas pembelajaran')) candidates.push('Perbaiki Kualitas & Variasi Pembelajaran di Kelas');
    if (txt.includes('a.3') || txt.includes('karakter')) candidates.push('Kuatkan Pembiasaan Karakter & Nalar Kritis');
    if (txt.includes('d.4') || txt.includes('keamanan')) candidates.push('Jaga Keamanan Sekolah & Pencegahan Perundungan');
    if (txt.includes('d.8') || txt.includes('kebinekaan')) candidates.push('Perkuat Iklim Toleransi & Kebinekaan Sekolah');
    if (txt.includes('d.10') || txt.includes('inklusiv')) candidates.push('Pastikan Layanan Belajar Inklusif bagi Semua Siswa');
    if (txt.includes('c.') || txt.includes('gtk') || txt.includes('pendidik')) candidates.push('Tingkatkan Kompetensi & Kolaborasi Guru');
    if (txt.includes('e.') || txt.includes('partisipasi') || txt.includes('anggaran')) candidates.push('Optimalisasi Pengelolaan Program & Partisipasi Sekolah');
  }

  const cleanInd = cleanIndicatorLabel(rec.indikator);
  if (cleanInd.length > 4) {
    candidates.push(cleanInd.length > 68 ? `${cleanInd.slice(0, 65)}...` : cleanInd);
  }

  const cleanAkar = cleanIndicatorLabel(rec.akarMasalah).split(/[.;]/)[0]?.trim();
  if (cleanAkar && cleanAkar.length > 8) {
    const shortAkar = cleanAkar.length > 68 ? `${cleanAkar.slice(0, 65)}...` : cleanAkar;
    candidates.push(shortAkar.charAt(0).toUpperCase() + shortAkar.slice(1));
  }

  for (const cand of candidates) {
    if (!isDuplicateOrOverlapping(cand, usedTitles)) {
      return cand;
    }
  }

  return candidates[0] || 'Penguatan Mutu Pembelajaran';
}

function getTopicSpecificFallbackSteps(
  domain: SmartRecommendationDomain,
  rec: RaporPendidikanRekomendasi,
  estimation?: RaporPendidikanEstimation | null
): string[] {
  const txt = `${rec.kodeIndikator || ''} ${rec.indikator || ''} ${rec.akarMasalah || ''}`.toLowerCase();

  if (domain === 'literasi') {
    const weakLitPct = estimation ? Math.round((estimation.liveLitDasarPercent + estimation.liveLitIntervensiPercent) * 10) / 10 : null;
    if (txt.includes('sastra')) {
      return [
        'Biasakan diskusi unsur intrinsik, pesan moral, dan sudut pandang teks sastra di kelas.',
        'Sediakan pojok baca berisi karya fiksi bermutu untuk refleksi bacaan mingguan.'
      ];
    }
    if (txt.includes('informasi')) {
      return [
        'Laksanakan latihan membaca teks informasi, grafik, dan kesimpulan singkat tiap hari Selasa.',
        weakLitPct && weakLitPct > 0
          ? `Fokuskan pendampingan pada ${weakLitPct}% siswa kategori Dasar & Perlu Intervensi.`
          : 'Berikan pendampingan khusus bagi siswa yang belum mencapai skor 70.'
      ];
    }
    return [
      'Gunakan soal berbasis wacana nyata pada ulangan harian dan asesmen sekolah.',
      'Integrasikan ringkasan bacaan 10 menit sebelum pembelajaran lintas mata pelajaran.'
    ];
  }

  if (domain === 'numerasi') {
    const weakNumPct = estimation ? Math.round((estimation.liveNumDasarPercent + estimation.liveNumIntervensiPercent) * 10) / 10 : null;
    if (txt.includes('geometri') || txt.includes('pengukuran')) {
      return [
        'Latih pemahaman bangun ruang, skala, dan pengukuran nyata melalui proyek praktik kelas.',
        'Gunakan alat peraga sederhana atau simulasi visual saat membahas konsep geometri.'
      ];
    }
    if (txt.includes('data') || txt.includes('ketidakpastian')) {
      return [
        'Terapkan soal cerita kontekstual (data tabel, persentase, estimasi, dan peluang) tiap hari Rabu.',
        'Biasakan siswa menafsirkan grafik dan diagram pada pelajaran Matematika, IPA, dan IPS.'
      ];
    }
    if (txt.includes('aljabar') || txt.includes('bilangan')) {
      return [
        weakNumPct && weakNumPct > 0
          ? `Prioritaskan klinik numerasi untuk ${weakNumPct}% siswa kategori Dasar & Perlu Intervensi.`
          : 'Adakan klinik hitungan dasar terarah bagi siswa di bawah skor 70.',
        'Biasakan diskusi langkah penyelesaian soal, bukan sekadar menghafal rumus.'
      ];
    }
    return [
      'Terapkan soal pemecahan masalah berbasis konteks kehidupan sehari-hari pada latihan rutin.',
      'Berikan umpan balik langkah hitung secara langsung pada tugas numerasi siswa.'
    ];
  }

  if (txt.includes('karakter')) {
    return [
      'Integrasikan penguatan nalar kritis, kemandirian, dan gotong royong dalam proyek belajar kelas.',
      'Lakukan refleksi sikap dan pembiasaan positif siswa secara berkala bersama wali kelas.'
    ];
  }
  if (txt.includes('keamanan') || txt.includes('perundungan') || txt.includes('inklusiv') || txt.includes('kebinekaan')) {
    return [
      'Optimalkan layanan BK, wali kelas, dan sosialisasi tata tertib sekolah yang aman serta inklusif.',
      'Sediakan kanal pelaporan ramah siswa dan pembinaan iklim belajar saling menghargai.'
    ];
  }
  return [
    'Terapkan pembelajaran aktif dan pengelompokan belajar sesuai kemampuan siswa.',
    'Aktifkan diskusi rutin antar guru (Komunitas Belajar) untuk berbagi strategi mengajar.'
  ];
}

function collectUniqueSteps(
  domain: SmartRecommendationDomain,
  rec: RaporPendidikanRekomendasi,
  estimation: RaporPendidikanEstimation | null | undefined,
  usedGlobalSteps: Set<string>,
  cardExclusions: Set<string>
): string[] {
  const candidates: string[] = [];

  const rawSteps = (rec.inspirasiBenahi || [])
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 5);

  for (const step of rawSteps) {
    const clean = step.replace(/^(?:Satuan pendidikan|Kepala satuan pendidikan dan pendidik)\s+/i, '');
    candidates.push(clean.charAt(0).toUpperCase() + clean.slice(1));
  }

  // Supplement with tailored topic steps only if raw steps don't provide enough unique ones
  const fallbacks = getTopicSpecificFallbackSteps(domain, rec, estimation);
  for (const fb of fallbacks) {
    candidates.push(fb);
  }

  const selected: string[] = [];
  const cardSeen = new Set<string>(cardExclusions);

  for (const cand of candidates) {
    if (selected.length >= 3) break;
    if (isDuplicateOrOverlapping(cand, cardSeen)) continue;
    if (isDuplicateOrOverlapping(cand, usedGlobalSteps)) continue;
    selected.push(cand);
    registerSeen(cand, cardSeen);
    registerSeen(cand, usedGlobalSteps);
  }

  return selected;
}

function buildTargetPihak(domain: SmartRecommendationDomain, rec: RaporPendidikanRekomendasi): string {
  if (domain === 'literasi') return 'Koordinator LitNum, Guru Bahasa & Semua Guru Mapel';
  if (domain === 'numerasi') return 'Koordinator LitNum, Guru Matematika, IPA & IPS';
  const txt = `${rec.indikator} ${rec.akarMasalah}`.toLowerCase();
  if (txt.includes('keamanan') || txt.includes('karakter') || txt.includes('inklusiv') || txt.includes('kebinekaan')) {
    return 'Kepala Sekolah, Guru BK & Wali Kelas';
  }
  return 'Kepala Sekolah, Tim Kurikulum & Seluruh Guru';
}

function findLowestCohortInsight(
  domain: SmartRecommendationDomain,
  estimation?: RaporPendidikanEstimation | null
): string | undefined {
  if (!estimation || estimation.totalStudentsEvaluated === 0) return undefined;

  if (domain === 'literasi') {
    const testedCohorts = (estimation.cohortBreakdowns || []).filter((c) => c.totalLitTests > 0);
    const lowest = [...testedCohorts].sort((a, b) => a.litCompetenceRate - b.litCompetenceRate)[0];
    const baseTxt = `Data siswa saat ini: ${estimation.litPassingRatePercent}% tuntas minimum (rata-rata ${estimation.avgStudentLitScore})`;
    return lowest
      ? `${baseTxt} • Perlu perhatian utama: ${lowest.tingkat} (${lowest.litCompetenceRate}% tuntas).`
      : baseTxt;
  }

  if (domain === 'numerasi') {
    const testedCohorts = (estimation.cohortBreakdowns || []).filter((c) => c.totalNumTests > 0);
    const lowest = [...testedCohorts].sort((a, b) => a.numCompetenceRate - b.numCompetenceRate)[0];
    const baseTxt = `Data siswa saat ini: ${estimation.numPassingRatePercent}% tuntas minimum (rata-rata ${estimation.avgStudentNumScore})`;
    return lowest
      ? `${baseTxt} • Perlu perhatian utama: ${lowest.tingkat} (${lowest.numCompetenceRate}% tuntas).`
      : baseTxt;
  }

  return `Partisipasi siswa terdata: ${estimation.totalStudentsEvaluated} dari ${estimation.totalStudentsRegistered} siswa master.`;
}

function computeUrgencyScore(
  rec: RaporPendidikanRekomendasi,
  domain: SmartRecommendationDomain,
  estimation?: RaporPendidikanEstimation | null
): number {
  let score = 0;
  if (rec.tingkatPrioritas === 'Prioritas Utama' || /prioritas\s*[1-6]|utama/i.test(rec.prioritas || '')) {
    score += 50;
  }
  if (domain === 'literasi' || domain === 'numerasi') {
    score += 35;
  } else if (/^d\.1\b/i.test(rec.kodeIndikator || rec.indikator || '')) {
    score += 25;
  }
  if (typeof rec.skor === 'number') {
    score += Math.max(0, 100 - rec.skor);
  }
  if (/kurang|intervensi/i.test(rec.capaian || '')) score += 30;
  else if (/sedang/i.test(rec.capaian || '')) score += 18;

  if (estimation && estimation.totalStudentsEvaluated > 0) {
    if (domain === 'numerasi' && estimation.numPassingRatePercent <= estimation.litPassingRatePercent) {
      score += 12;
    } else if (domain === 'literasi' && estimation.litPassingRatePercent < estimation.numPassingRatePercent) {
      score += 12;
    }
  }
  return score;
}

/**
 * Consolidate duplicate raw recommendations (e.g., overlapping rows from Prioritas & Keseluruhan sheets)
 * before scoring and building cards.
 */
function consolidateRawRecommendations(rawList: RaporPendidikanRekomendasi[]): RaporPendidikanRekomendasi[] {
  const merged: RaporPendidikanRekomendasi[] = [];

  for (const rec of rawList) {
    const normCode = (rec.kodeIndikator || '').toUpperCase().trim();
    const normInd = normalizeSentence(rec.indikator);
    const normAkar = normalizeSentence(rec.akarMasalah);
    const normPenj = normalizeSentence(rec.penjelasan);

    const existing = merged.find((m) => {
      const mCode = (m.kodeIndikator || '').toUpperCase().trim();
      const mInd = normalizeSentence(m.indikator);
      const mAkar = normalizeSentence(m.akarMasalah);
      const mPenj = normalizeSentence(m.penjelasan);

      // Exact same indicator & root cause (or missing root cause on one side)
      if (normInd && mInd === normInd && (!normAkar || !mAkar || normAkar === mAkar)) {
        return true;
      }
      // Same indicator code with same/empty root cause
      if (normCode && mCode === normCode && (!normAkar || !mAkar || normAkar === mAkar)) {
        return true;
      }
      // Identical non-trivial root cause across sheets
      if (normAkar.length > 18 && mAkar === normAkar) {
        return true;
      }
      // Identical non-trivial explanation & same domain/indicator
      if (normPenj.length > 22 && mPenj === normPenj && (normCode === mCode || normInd === mInd)) {
        return true;
      }
      return false;
    });

    if (existing) {
      if (rec.tingkatPrioritas === 'Prioritas Utama' || /utama|prioritas\s*[1-5]/i.test(rec.prioritas || '')) {
        existing.tingkatPrioritas = 'Prioritas Utama';
      }
      if (!existing.akarMasalah && rec.akarMasalah) existing.akarMasalah = rec.akarMasalah;
      if ((!existing.penjelasan || rec.penjelasan && rec.penjelasan.length > existing.penjelasan.length) && rec.penjelasan) {
        existing.penjelasan = rec.penjelasan;
      }
      if (!existing.programKegiatanArkas && rec.programKegiatanArkas) existing.programKegiatanArkas = rec.programKegiatanArkas;
      if (!existing.tautanReferensi && rec.tautanReferensi) existing.tautanReferensi = rec.tautanReferensi;
      if (existing.skor === undefined && rec.skor !== undefined) existing.skor = rec.skor;
      if (!existing.capaian && rec.capaian) existing.capaian = rec.capaian;

      const existingSteps = [...(existing.inspirasiBenahi || [])];
      const seenStepNorms = new Set(existingSteps.map((s) => normalizeSentence(s)));
      for (const st of rec.inspirasiBenahi || []) {
        const ns = normalizeSentence(st);
        if (ns && !seenStepNorms.has(ns)) {
          seenStepNorms.add(ns);
          existingSteps.push(st);
        }
      }
      existing.inspirasiBenahi = existingSteps;
    } else {
      merged.push({
        ...rec,
        inspirasiBenahi: [...(rec.inspirasiBenahi || [])],
      });
    }
  }

  return merged;
}

/**
 * Smart, neutral recommendation & priority synthesizer:
 * Combines the uploaded Rapor Pendidikan document (preserving its exact year)
 * with live CBT + Excel student data, and ensures NO duplicated or identical
 * sentences/explanations appear within a card or across priority cards.
 */
export function buildSmartRaporRecommendations(
  activeRaporDoc?: RaporPendidikanDoc | null,
  estimation?: RaporPendidikanEstimation | null
): SmartRaporRecommendationSummary {
  const raporYear = activeRaporDoc?.tahun ?? (estimation?.hasRealBaseline ? estimation.baselineYear : null);
  let rawRecs: RaporPendidikanRekomendasi[] = activeRaporDoc?.rekomendasi ? [...activeRaporDoc.rekomendasi] : [];

  if (rawRecs.length === 0) {
    const litComp = activeRaporDoc?.skorLiterasi ?? estimation?.litPassingRatePercent ?? 0;
    const numComp = activeRaporDoc?.skorNumerasi ?? estimation?.numPassingRatePercent ?? 0;

    rawRecs = [
      {
        id: 'smart-lit-1',
        prioritas: litComp <= numComp ? 'Prioritas 1' : 'Prioritas 2',
        kodeIndikator: 'A.1',
        indikator: 'A.1 Kemampuan Literasi',
        kategori: 'Literasi',
        tingkatPrioritas: 'Prioritas Utama',
        skor: Math.round(litComp * 10) / 10,
        capaian: estimation?.baselineLitBand || 'Sedang Berjalan',
        akarMasalah: 'Penguatan pemahaman teks informasi, inferensi, dan evaluasi bacaan lintas mata pelajaran.',
        inspirasiBenahi: [
          'Rutinkan latihan soal wacana pendek & infografis setiap hari Selasa melalui CBT LitNum.',
          'Dampingi siswa dengan skor di bawah 70 agar naik dari kategori Dasar ke Cakap.',
          'Integrasikan bacaan kontekstual dalam tugas harian seluruh mata pelajaran.'
        ]
      },
      {
        id: 'smart-num-2',
        prioritas: numComp < litComp ? 'Prioritas 1' : 'Prioritas 2',
        kodeIndikator: 'A.2',
        indikator: 'A.2 Kemampuan Numerasi',
        kategori: 'Numerasi',
        tingkatPrioritas: 'Prioritas Utama',
        skor: Math.round(numComp * 10) / 10,
        capaian: estimation?.baselineNumBand || 'Sedang Berjalan',
        akarMasalah: 'Peningkatan kemampuan bernalar angka, membaca tabel/grafik, dan pemecahan masalah nyata.',
        inspirasiBenahi: [
          'Rutinkan latihan soal penalaran numerasi kontekstual setiap hari Rabu.',
          'Selenggarakan bimbingan dasar berhitung & logika data untuk siswa di bawah kompetensi minimum.',
          'Biasakan siswa menjelaskan alur penyelesaian soal cerita secara bertahap.'
        ]
      },
      {
        id: 'smart-pemb-3',
        prioritas: 'Prioritas 3',
        kodeIndikator: 'D.1',
        indikator: 'D.1 Kualitas Pembelajaran & Pendampingan Siswa',
        kategori: 'Kualitas Pembelajaran',
        tingkatPrioritas: 'Prioritas Utama',
        skor: Math.round(((litComp + numComp) / 2) * 10) / 10,
        capaian: 'Evaluasi Internal Sekolah',
        akarMasalah: 'Penyesuaian metode ajar di kelas agar siswa kelompok Dasar dan Perlu Intervensi lebih cepat terbantu.',
        inspirasiBenahi: [
          'Kelompokkan bimbingan belajar sesuai tingkat kemampuan siswa (Mahir, Cakap, Dasar, Intervensi).',
          'Manfaatkan hasil rekap nilai CBT & Excel sebagai bahan diskusi mingguan tim guru.'
        ]
      }
    ];
  } else {
    rawRecs = consolidateRawRecommendations(rawRecs);
  }

  // Score & sort FIRST so Priority #1 retains complete unique wording while lower ranks drop duplicates
  const preScored = rawRecs.map((rec, idx) => {
    const domain = detectDomain(rec);
    const urgency = computeUrgencyScore(rec, domain, estimation);
    const tingkatPrioritas: 'Prioritas Utama' | 'Rekomendasi Pendukung' =
      rec.tingkatPrioritas === 'Prioritas Utama' ||
      idx < 3 ||
      domain === 'literasi' ||
      domain === 'numerasi' ||
      /prioritas\s*[1-5]|utama/i.test(rec.prioritas || '')
        ? 'Prioritas Utama'
        : 'Rekomendasi Pendukung';
    return { rec, domain, urgency, tingkatPrioritas };
  });

  preScored.sort((a, b) => {
    const aMain = a.tingkatPrioritas === 'Prioritas Utama' ? 0 : 1;
    const bMain = b.tingkatPrioritas === 'Prioritas Utama' ? 0 : 1;
    if (aMain !== bMain) return aMain - bMain;
    return b.urgency - a.urgency;
  });

  // Global deduplication registries across all priorities ("ambil salah satu saja")
  const usedTitles = new Set<string>();
  const usedExplanations = new Set<string>();
  const usedSteps = new Set<string>();
  const usedContexts = new Set<string>();
  const usedImpacts = new Set<string>();
  const usedArkas = new Set<string>();

  const finalList: SmartRaporRecommendation[] = [];

  for (let i = 0; i < preScored.length; i++) {
    const { rec, domain, tingkatPrioritas } = preScored[i];

    // 1. Unique title
    const judulSederhana = simplifyActionTitle(domain, rec, usedTitles);
    const isDuplicateTitle = isDuplicateOrOverlapping(judulSederhana, usedTitles);

    // Build card-local exclusion set so a card never repeats its own title/indicator inside its body
    const cardExclusions = new Set<string>();
    registerSeen(judulSederhana, cardExclusions);

    // 2. Pick unique explanation (prefer concise penjelasan -> clean akarMasalah -> unique indicator focus)
    let ringkasanMasalahSederhana = '';
    const explanationCandidates: string[] = [];

    if (rec.penjelasan && rec.penjelasan.trim().length > 15 && rec.penjelasan.trim().length <= 220) {
      explanationCandidates.push(rec.penjelasan.trim());
    }
    if (rec.akarMasalah && rec.akarMasalah.trim().length > 5) {
      explanationCandidates.push(`Fokus perbaikan: ${rec.akarMasalah.trim()}`);
    }
    const cleanInd = cleanIndicatorLabel(rec.indikator);
    if (cleanInd.length > 4) {
      explanationCandidates.push(`Perlu penguatan bertahap pada aspek ${cleanInd} agar capaian siswa terus meningkat.`);
    }

    for (const cand of explanationCandidates) {
      if (!isDuplicateOrOverlapping(cand, usedExplanations) && !isDuplicateOrOverlapping(cand, cardExclusions)) {
        ringkasanMasalahSederhana = cand;
        registerSeen(cand, usedExplanations);
        registerSeen(cand, cardExclusions);
        break;
      }
    }

    // 3. Keep akarMasalahAsli ONLY if it adds distinct value and does not duplicate ringkasan or earlier cards
    let akarMasalahAsli: string | undefined = undefined;
    if (rec.akarMasalah && rec.akarMasalah.trim().length > 5) {
      const rawAkar = rec.akarMasalah.trim();
      if (!isDuplicateOrOverlapping(rawAkar, usedExplanations) && !isDuplicateOrOverlapping(rawAkar, cardExclusions)) {
        akarMasalahAsli = rawAkar;
        registerSeen(rawAkar, usedExplanations);
        registerSeen(rawAkar, cardExclusions);
      }
    }

    // 4. Collect unique practical steps across all priorities
    const langkahPraktis = collectUniqueSteps(domain, rec, estimation, usedSteps, cardExclusions);

    // If title was already used AND this entry contributes neither a new summary, nor root cause, nor steps, skip it cleanly
    if (isDuplicateTitle && !ringkasanMasalahSederhana && !akarMasalahAsli && langkahPraktis.length === 0) {
      continue;
    }

    registerSeen(judulSederhana, usedTitles);

    // 5. Unique current student cohort context (appear once per domain/unique sentence)
    const rawContext = findLowestCohortInsight(domain, estimation);
    let konteksSekolahTerkini: string | undefined = undefined;
    if (rawContext && !isDuplicateOrOverlapping(rawContext, usedContexts)) {
      konteksSekolahTerkini = rawContext;
      registerSeen(rawContext, usedContexts);
    }

    // 6. Unique impact note across priorities
    const rawImpact =
      domain === 'literasi'
        ? `Mendukung kenaikan estimasi Literasi periode selanjutnya menuju target ${Math.min(100, Math.round(((estimation?.literasiProjectedCompetencePercent ?? 75) + 5) * 10) / 10)}%`
        : domain === 'numerasi'
        ? `Mendukung kenaikan estimasi Numerasi periode selanjutnya menuju target ${Math.min(100, Math.round(((estimation?.numerasiProjectedCompetencePercent ?? 75) + 5) * 10) / 10)}%`
        : 'Memperkuat kualitas belajar siswa secara menyeluruh untuk periode selanjutnya';

    let dampakEstimasi = '';
    if (!isDuplicateOrOverlapping(rawImpact, usedImpacts)) {
      dampakEstimasi = rawImpact;
      registerSeen(rawImpact, usedImpacts);
    }

    // 7. Unique ARKAS text across priorities
    let programArkas: string | undefined = undefined;
    if (rec.programKegiatanArkas && rec.programKegiatanArkas.trim().length > 3) {
      const rawArkas = rec.programKegiatanArkas.trim();
      if (!isDuplicateOrOverlapping(rawArkas, usedArkas)) {
        programArkas = rawArkas;
        registerSeen(rawArkas, usedArkas);
      }
    }

    const kategoriLabel =
      domain === 'literasi'
        ? 'Literasi'
        : domain === 'numerasi'
        ? 'Numerasi'
        : rec.kategori || 'Pembelajaran & Iklim';

    const rank = finalList.length + 1;
    const badge =
      tingkatPrioritas === 'Prioritas Utama'
        ? `Prioritas #${rank}`
        : `Pendukung #${rank}`;

    finalList.push({
      id: rec.id || `smart-rec-${rank}`,
      rank,
      tingkatPrioritas,
      priorityBadge: badge,
      domain,
      kategoriLabel,
      kodeIndikator: rec.kodeIndikator,
      indikatorAsli: rec.indikator,
      judulSederhana,
      ringkasanMasalahSederhana,
      langkahPraktis,
      targetPihak: buildTargetPihak(domain, rec),
      dampakEstimasi,
      konteksSekolahTerkini,
      skorRapor: rec.skor,
      capaianRapor: rec.capaian,
      akarMasalahAsli,
      inspirasiBenahiAsli: rec.inspirasiBenahi,
      programArkas,
      tautanReferensi: rec.tautanReferensi,
      sumberTahunRapor: raporYear,
    });
  }

  const priorityCount = finalList.filter((r) => r.tingkatPrioritas === 'Prioritas Utama').length;
  const supportingCount = finalList.length - priorityCount;
  const literasiCount = finalList.filter((r) => r.domain === 'literasi').length;
  const numerasiCount = finalList.filter((r) => r.domain === 'numerasi').length;
  const pembelajaranCount = finalList.filter((r) => r.domain === 'pembelajaran').length;

  const topRec = finalList[0];
  const headlineActionNote = topRec
    ? `${raporYear ? `Berdasarkan Rapor Pendidikan Tahun ${raporYear} & data siswa terkini, fokus` : 'Berdasarkan data siswa terkini, fokus'} utama saat ini adalah "${topRec.judulSederhana}" (${topRec.priorityBadge}).`
    : 'Belum ada rekomendasi yang tersedia.';

  return {
    raporYear,
    hasUploadedRapor: Boolean(activeRaporDoc),
    totalCount: finalList.length,
    priorityCount,
    supportingCount,
    literasiCount,
    numerasiCount,
    pembelajaranCount,
    headlineActionNote,
    recommendations: finalList,
  };
}
