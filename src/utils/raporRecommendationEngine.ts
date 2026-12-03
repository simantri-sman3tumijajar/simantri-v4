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

function simplifyActionTitle(domain: SmartRecommendationDomain, rec: RaporPendidikanRekomendasi): string {
  const txt = `${rec.kodeIndikator || ''} ${rec.indikator || ''} ${rec.akarMasalah || ''}`.toLowerCase();
  if (domain === 'literasi') {
    if (txt.includes('informasi')) return 'Perkuat Pemahaman Teks Informasi & Data';
    if (txt.includes('sastra')) return 'Tingkatkan Refleksi & Analisis Teks Bacaan';
    return 'Tingkatkan Kemampuan Literasi Membaca Siswa';
  }
  if (domain === 'numerasi') {
    if (txt.includes('geometri')) return 'Perkuat Penalaran Geometri & Pengukuran Kontekstual';
    if (txt.includes('data') || txt.includes('ketidakpastian')) return 'Biasakan Analisis Data, Grafik & Peluang Nyata';
    if (txt.includes('aljabar')) return 'Latih Pemecahan Masalah Aljabar & Rasio';
    return 'Tingkatkan Kemampuan Numerasi & Logika Hitung';
  }
  if (txt.includes('d.1') || txt.includes('pembelajaran')) return 'Perbaiki Metode Mengajar Aktif & Berdiferensiasi';
  if (txt.includes('a.3') || txt.includes('karakter')) return 'Kuatkan Pembiasaan Karakter & Nalar Kritis';
  if (txt.includes('d.4') || txt.includes('keamanan')) return 'Jaga Keamanan Sekolah & Pencegahan Perundungan';
  if (txt.includes('d.8') || txt.includes('kebinekaan')) return 'Perkuat Iklim Toleransi & Kebinekaan Sekolah';
  if (txt.includes('d.10') || txt.includes('inklusiv')) return 'Pastikan Layanan Belajar Inklusif bagi Semua Siswa';
  if (txt.includes('c.') || txt.includes('gtk') || txt.includes('pendidik')) return 'Tingkatkan Kompetensi & Kolaborasi Guru';
  if (txt.includes('e.') || txt.includes('partisipasi') || txt.includes('anggaran')) return 'Optimalisasi Pengelolaan Program & Partisipasi Sekolah';

  const cleaned = (rec.indikator || 'Penguatan Mutu Pembelajaran').replace(/^[A-E]\.\d+(?:\.\d+)?\s*/i, '').trim();
  return cleaned.length > 68 ? `${cleaned.slice(0, 65)}...` : cleaned;
}

function simplifySteps(domain: SmartRecommendationDomain, rec: RaporPendidikanRekomendasi, estimation?: RaporPendidikanEstimation | null): string[] {
  const rawSteps = (rec.inspirasiBenahi || [])
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 5);

  // Convert dense bureaucratic phrases into crisp, plain school action points
  const simplifiedFromRaw = rawSteps.slice(0, 3).map((step) => {
    const clean = step.replace(/^(?:Satuan pendidikan|Kepala satuan pendidikan dan pendidik)\s+/i, '');
    return clean.charAt(0).toUpperCase() + clean.slice(1);
  });

  if (simplifiedFromRaw.length >= 2) {
    return simplifiedFromRaw;
  }

  if (domain === 'literasi') {
    const weakLitPct = estimation ? Math.round((estimation.liveLitDasarPercent + estimation.liveLitIntervensiPercent) * 10) / 10 : null;
    return [
      'Laksanakan latihan membaca teks informasi, grafik, dan kesimpulan singkat tiap hari Selasa.',
      weakLitPct && weakLitPct > 0
        ? `Fokuskan pendampingan pada ${weakLitPct}% siswa kategori Dasar & Perlu Intervensi.`
        : 'Berikan pendampingan khusus bagi siswa yang belum mencapai skor 70.',
      'Gunakan soal berbasis wacana nyata pada ulangan harian dan asesmen sekolah.'
    ];
  }

  if (domain === 'numerasi') {
    const weakNumPct = estimation ? Math.round((estimation.liveNumDasarPercent + estimation.liveNumIntervensiPercent) * 10) / 10 : null;
    return [
      'Terapkan soal cerita kontekstual (data tabel, persentase, estimasi, dan geometri) tiap hari Rabu.',
      weakNumPct && weakNumPct > 0
        ? `Prioritaskan klinik numerasi untuk ${weakNumPct}% siswa kategori Dasar & Perlu Intervensi.`
        : 'Adakan klinik hitungan dasar terarah bagi siswa di bawah skor 70.',
      'Biasakan diskusi langkah penyelesaian soal, bukan sekadar menghafal rumus.'
    ];
  }

  return [
    'Terapkan pembelajaran aktif dan pengelompokan belajar sesuai kemampuan siswa.',
    'Aktifkan diskusi rutin antar guru (Komunitas Belajar) untuk berbagi strategi mengajar.',
    ...(simplifiedFromRaw.length > 0 ? simplifiedFromRaw : ['Lakukan pendampingan berkala pada kelas yang nilai rata-ratanya masih rendah.'])
  ];
}

function buildTargetPihak(domain: SmartRecommendationDomain, rec: RaporPendidikanRekomendasi): string {
  if (domain === 'literasi') return 'Koordinator LitNum, Guru Bahasa & Semua Guru Mapel';
  if (domain === 'numerasi') return 'Koordinator LitNum, Guru Matematika, IPA & IPS';
  const txt = `${rec.indikator} ${rec.akarMasalah}`.toLowerCase();
  if (txt.includes('keamanan') || txt.includes('karakter') || txt.includes('inklusiv')) {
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
    const lowest = testedCohorts.sort((a, b) => a.litCompetenceRate - b.litCompetenceRate)[0];
    const baseTxt = `Data siswa saat ini: ${estimation.litPassingRatePercent}% tuntas minimum (rata-rata ${estimation.avgStudentLitScore})`;
    return lowest
      ? `${baseTxt} • Perlu perhatian utama: ${lowest.tingkat} (${lowest.litCompetenceRate}% tuntas).`
      : baseTxt;
  }

  if (domain === 'numerasi') {
    const testedCohorts = (estimation.cohortBreakdowns || []).filter((c) => c.totalNumTests > 0);
    const lowest = testedCohorts.sort((a, b) => a.numCompetenceRate - b.numCompetenceRate)[0];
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
  // 1. Official priority tier from Rapor PBD
  if (rec.tingkatPrioritas === 'Prioritas Utama' || /prioritas\s*[1-6]|utama/i.test(rec.prioritas || '')) {
    score += 50;
  }
  // 2. Core A.1 & A.2 indicators directly govern LitNum
  if (domain === 'literasi' || domain === 'numerasi') {
    score += 35;
  } else if (/^d\.1\b/i.test(rec.kodeIndikator || rec.indikator || '')) {
    score += 25;
  }
  // 3. Lower score / weaker capaian => higher urgency
  if (typeof rec.skor === 'number') {
    score += Math.max(0, 100 - rec.skor);
  }
  if (/kurang|intervensi/i.test(rec.capaian || '')) score += 30;
  else if (/sedang/i.test(rec.capaian || '')) score += 18;

  // 4. Boost domain that is lagging in live CBT/Excel student scores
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
 * Smart, neutral recommendation & priority synthesizer:
 * Combines the uploaded Rapor Pendidikan document (preserving its exact year)
 * with live CBT + Excel student data, and breaks down all Priority & Overall
 * recommendations into simple, actionable steps for the school.
 */
export function buildSmartRaporRecommendations(
  activeRaporDoc?: RaporPendidikanDoc | null,
  estimation?: RaporPendidikanEstimation | null
): SmartRaporRecommendationSummary {
  const raporYear = activeRaporDoc?.tahun ?? (estimation?.hasRealBaseline ? estimation.baselineYear : null);
  const rawRecs: RaporPendidikanRekomendasi[] = activeRaporDoc?.rekomendasi ? [...activeRaporDoc.rekomendasi] : [];

  // If no Rapor Excel uploaded yet (or empty recommendations), derive smart recommendations directly from live CBT/Excel & available baseline
  if (rawRecs.length === 0) {
    const litComp = activeRaporDoc?.skorLiterasi ?? estimation?.litPassingRatePercent ?? 0;
    const numComp = activeRaporDoc?.skorNumerasi ?? estimation?.numPassingRatePercent ?? 0;

    rawRecs.push(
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
    );
  }

  // Build enriched smart recommendations with urgency scoring
  const scoredItems = rawRecs.map((rec, idx) => {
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

    const judulSederhana = simplifyActionTitle(domain, rec);
    const konteksSekolahTerkini = findLowestCohortInsight(domain, estimation);

    let ringkasanMasalahSederhana = '';
    if (rec.penjelasan && rec.penjelasan.trim().length > 15 && rec.penjelasan.trim().length <= 180) {
      ringkasanMasalahSederhana = rec.penjelasan.trim();
    } else if (rec.akarMasalah && rec.akarMasalah.trim().length > 5) {
      ringkasanMasalahSederhana = `Fokus perbaikan: ${rec.akarMasalah.trim()}`;
    } else {
      ringkasanMasalahSederhana = `Perlu penguatan bertahap pada indikator ${rec.indikator} agar capaian siswa terus meningkat.`;
    }

    const langkahPraktis = simplifySteps(domain, rec, estimation);
    const targetPihak = buildTargetPihak(domain, rec);

    const dampakEstimasi =
      domain === 'literasi'
        ? `Mendukung kenaikan estimasi Literasi periode selanjutnya menuju target ${Math.min(100, Math.round(((estimation?.literasiProjectedCompetencePercent ?? 75) + 5) * 10) / 10)}%`
        : domain === 'numerasi'
        ? `Mendukung kenaikan estimasi Numerasi periode selanjutnya menuju target ${Math.min(100, Math.round(((estimation?.numerasiProjectedCompetencePercent ?? 75) + 5) * 10) / 10)}%`
        : 'Memperkuat kualitas belajar siswa secara menyeluruh untuk periode selanjutnya';

    const kategoriLabel =
      domain === 'literasi'
        ? 'Literasi'
        : domain === 'numerasi'
        ? 'Numerasi'
        : rec.kategori || 'Pembelajaran & Iklim';

    return {
      urgency,
      item: {
        id: rec.id || `smart-rec-${idx + 1}`,
        rank: idx + 1,
        tingkatPrioritas,
        priorityBadge: '',
        domain,
        kategoriLabel,
        kodeIndikator: rec.kodeIndikator,
        indikatorAsli: rec.indikator,
        judulSederhana,
        ringkasanMasalahSederhana,
        langkahPraktis,
        targetPihak,
        dampakEstimasi,
        konteksSekolahTerkini,
        skorRapor: rec.skor,
        capaianRapor: rec.capaian,
        akarMasalahAsli: rec.akarMasalah,
        inspirasiBenahiAsli: rec.inspirasiBenahi,
        programArkas: rec.programKegiatanArkas,
        tautanReferensi: rec.tautanReferensi,
        sumberTahunRapor: raporYear,
      } as SmartRaporRecommendation,
    };
  });

  // Sort strictly: Prioritas Utama first, then highest urgency score
  scoredItems.sort((a, b) => {
    const aMain = a.item.tingkatPrioritas === 'Prioritas Utama' ? 0 : 1;
    const bMain = b.item.tingkatPrioritas === 'Prioritas Utama' ? 0 : 1;
    if (aMain !== bMain) return aMain - bMain;
    return b.urgency - a.urgency;
  });

  const finalList = scoredItems.map((entry, idx) => {
    const rank = idx + 1;
    const badge =
      entry.item.tingkatPrioritas === 'Prioritas Utama'
        ? `Prioritas #${rank}`
        : `Pendukung #${rank}`;
    return {
      ...entry.item,
      rank,
      priorityBadge: badge,
    };
  });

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
