export interface RouteSeoMetadata {
  title: string;
  description: string;
  siteName: string;
  imagePath: string;
  imageAlt: string;
  type: 'website';
}

const DEFAULT_SITE_NAME = 'SiMantri';

export const DEFAULT_SEO_METADATA: RouteSeoMetadata = {
  title: 'SiMantri — Sistem Manajemen Akademik Terpadu SMAN 3 Tumijajar',
  description:
    'SiMantri SMAN 3 Tumijajar: Platform akademik terpadu untuk Ujian CBT, Asesmen AI, Rekap Nilai e-Rapor, Presensi, BK Hebat & LitNum.',
  siteName: DEFAULT_SITE_NAME,
  imagePath: '/og-simantri.jpg',
  imageAlt: 'SiMantri — Sistem Manajemen Akademik Terpadu SMAN 3 Tumijajar',
  type: 'website',
};

interface RouteMetadataRule {
  match: (cleanPath: string) => boolean;
  title: string;
  description: string;
}

const ROUTE_METADATA_RULES: RouteMetadataRule[] = [
  {
    match: (p) =>
      p.startsWith('/siswa') ||
      p === '/portal-siswa' ||
      p === '/cbt-online' ||
      p === '/ujian-litnum',
    title: 'Portal Ujian CBT & Peserta Didik — SiMantri SMAN 3 Tumijajar',
    description:
      'Akses resmi peserta didik SMAN 3 Tumijajar untuk mengikuti Ujian CBT Online, Asesmen Sumatif, serta Literasi & Numerasi secara aman dari laptop, Chromebook, tablet, dan HP Android.',
  },
  {
    match: (p) =>
      p === '/portal-pengawas' ||
      p === '/pengawas' ||
      p === '/pengawas-cbt' ||
      p === '/monitor-pengawas' ||
      p.startsWith('/pengawas/'),
    title: 'Portal Pengawas Ujian CBT Live — SiMantri SMAN 3 Tumijajar',
    description:
      'Panel pengawas ujian CBT real-time SMAN 3 Tumijajar: pantau kehadiran peserta, status pengerjaan, pengamanan sesi anti-kecurangan, dan pengisian berita acara ujian.',
  },
  {
    match: (p) => p.startsWith('/manajemen-ujian') || p === '/cbt' || p === '/proctor' || p.startsWith('/admin/manajemen-cbt'),
    title: 'Manajemen Ujian CBT & Penjadwalan — SiMantri SMAN 3 Tumijajar',
    description:
      'Pusat kendali Ujian CBT SMAN 3 Tumijajar: token dinamis, kartu & kredensial peserta, jadwal sesi, ruang ujian multi-kelas, jadwal pengawas, dan monitoring proctor live.',
  },
  {
    match: (p) =>
      p.includes('analisis-butir-soal') ||
      p.includes('koreksi-massal') ||
      p.includes('bank-soal') ||
      p.includes('raport-sts'),
    title: 'Asesmen, Koreksi AI & Analisis Butir Soal — SiMantri SMAN 3 Tumijajar',
    description:
      'Kelola bank soal sumatif/formatif, koreksi lembar jawaban otomatis berbasis AI Vision, analisis kualitas butir soal psikometri, daftar nilai, dan cetak Rapor STS secara real-time.',
  },
  {
    match: (p) => p.startsWith('/rekap-nilai') || p === '/daftar-nilai-siswa' || p === '/rekapitulasi-nilai',
    title: 'Rekap Nilai, Olah Leger & e-Rapor — SiMantri SMAN 3 Tumijajar',
    description:
      'Pengolahan nilai sumatif & formatif berbasis Tujuan Pembelajaran, penyusunan leger & pemeringkatan kelas, deskripsi capaian kompetensi, serta sinkronisasi e-Rapor SMAN 3 Tumijajar.',
  },
  {
    match: (p) =>
      p.startsWith('/kesiswaan') ||
      p === '/presensi-siswa' ||
      p === '/presensi' ||
      p === '/absensi' ||
      p.includes('/kesiswaan') ||
      p.includes('/presensi-siswa'),
    title: 'Kesiswaan & Presensi Siswa Real-Time — SiMantri SMAN 3 Tumijajar',
    description:
      'Sistem presensi harian siswa per kelas & guru mapel, pemantauan kedisiplinan, deteksi dini kerawanan kehadiran, serta rekapitulasi absensi terintegrasi SMAN 3 Tumijajar.',
  },
  {
    match: (p) =>
      p.startsWith('/bimbingan-konseling') ||
      p === '/bk' ||
      p === '/bk-hebat' ||
      p.startsWith('/bk/') ||
      p === '/gtk/bimbingan-konseling',
    title: 'Layanan Bimbingan Konseling (BK Hebat) — SiMantri SMAN 3 Tumijajar',
    description:
      'Platform layanan BK digital SMAN 3 Tumijajar: pencatatan konseling, peta kerawanan siswa, log emosi harian, 7 kebiasaan hebat, bimbingan karir, dan rujukan terpadu.',
  },
  {
    match: (p) =>
      p.startsWith('/manajemen-literasi-numerasi') ||
      p === '/litnum' ||
      p === '/literasi-numerasi' ||
      p === '/admin/manajemen-litnum',
    title: 'Manajemen Literasi & Numerasi (LitNum) — SiMantri SMAN 3 Tumijajar',
    description:
      'Pengelolaan asesmen & penguatan Literasi-Numerasi SMAN 3 Tumijajar lengkap dengan penjadwalan otomatis, analitik capaian eksekutif, dan arsip Rapor Pendidikan.',
  },
  {
    match: (p) =>
      p.startsWith('/supervisi') ||
      p === '/portal-supervisi' ||
      p === '/kepala-sekolah' ||
      p === '/monitoring-kepsek' ||
      p === '/gtk/supervisi',
    title: 'Dashboard Supervisi Kepala Sekolah — SiMantri SMAN 3 Tumijajar',
    description:
      'Pusat supervisi eksekutif Kepala Sekolah SMAN 3 Tumijajar untuk memantau presensi siswa, keaktifan GTK, progres asesmen, capaian nilai, layanan BK, dan berita acara sekolah.',
  },
  {
    match: (p) =>
      p.startsWith('/manajemen-data') ||
      p.startsWith('/master-data') ||
      p === '/manajemen-siswa' ||
      p === '/kalender-akademik' ||
      p === '/kalender-pendidikan' ||
      p.startsWith('/tugas'),
    title: 'Manajemen Data & Kalender Akademik — SiMantri SMAN 3 Tumijajar',
    description:
      'Pusat pengelolaan master data siswa, guru & GTK, kelas, mata pelajaran, kalender pendidikan, tugas harian, pengumuman kilat, dan arsip digital SMAN 3 Tumijajar.',
  },
  {
    match: (p) =>
      p.startsWith('/umpan-balik') ||
      p.startsWith('/masukan-saran') ||
      p === '/portal-masukan-saran' ||
      p === '/gtk/umpan-balik' ||
      p === '/gtk/masukan-saran',
    title: 'Portal Masukan & Saran Pendidik — SiMantri SMAN 3 Tumijajar',
    description:
      'Kanal resmi guru dan tenaga kependidikan untuk menyampaikan saran pengembangan, usulan fitur, dan laporan kendala sistem langsung ke Administrator sekolah.',
  },
  {
    match: (p) => p.startsWith('/login'),
    title: 'Portal Masuk GTK & Administrator — SiMantri SMAN 3 Tumijajar',
    description:
      'Gerbang login resmi Guru, Tenaga Kependidikan, Operator, Kepala Sekolah, dan Administrator ke ekosistem manajemen akademik terpadu SiMantri SMAN 3 Tumijajar.',
  },
];

export function resolveRouteSeoMetadata(pathname: string = '/', schoolName?: string): RouteSeoMetadata {
  const cleanPath = (pathname.split('?')[0].split('#')[0].replace(/\/$/, '') || '/').toLowerCase();
  const matched = ROUTE_METADATA_RULES.find((rule) => rule.match(cleanPath));
  const resolvedSchool = schoolName && schoolName.trim() ? schoolName.trim() : 'SMAN 3 Tumijajar';

  const baseTitle = matched ? matched.title : DEFAULT_SEO_METADATA.title;
  const baseDesc = matched ? matched.description : DEFAULT_SEO_METADATA.description;

  return {
    title: resolvedSchool === 'SMAN 3 Tumijajar' ? baseTitle : baseTitle.replace(/SMAN 3 Tumijajar/g, resolvedSchool),
    description:
      resolvedSchool === 'SMAN 3 Tumijajar' ? baseDesc : baseDesc.replace(/SMAN 3 Tumijajar/g, resolvedSchool),
    siteName: DEFAULT_SITE_NAME,
    imagePath: DEFAULT_SEO_METADATA.imagePath,
    imageAlt: `SiMantri — Sistem Manajemen Akademik Terpadu ${resolvedSchool}`,
    type: 'website',
  };
}

function upsertMetaTag(selectorAttr: 'name' | 'property', key: string, content: string) {
  if (typeof document === 'undefined' || !document.head) return;
  let el = document.head.querySelector(`meta[${selectorAttr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(selectorAttr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonicalLink(href: string) {
  if (typeof document === 'undefined' || !document.head) return;
  let link = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

export function applyDocumentSeoMetadata(pathname: string, schoolName?: string) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const meta = resolveRouteSeoMetadata(pathname, schoolName);
  const origin = window.location.origin;
  const canonicalUrl = `${origin}${pathname === '/' ? '/' : pathname}`;
  const absoluteImageUrl = `${origin}${meta.imagePath}`;

  document.title = meta.title;
  upsertCanonicalLink(canonicalUrl);
  upsertMetaTag('name', 'description', meta.description);

  upsertMetaTag('property', 'og:type', meta.type);
  upsertMetaTag('property', 'og:locale', 'id_ID');
  upsertMetaTag('property', 'og:site_name', meta.siteName);
  upsertMetaTag('property', 'og:url', canonicalUrl);
  upsertMetaTag('property', 'og:title', meta.title);
  upsertMetaTag('property', 'og:description', meta.description);
  upsertMetaTag('property', 'og:image', absoluteImageUrl);
  upsertMetaTag('property', 'og:image:secure_url', absoluteImageUrl);
  upsertMetaTag('property', 'og:image:type', 'image/jpeg');
  upsertMetaTag('property', 'og:image:width', '1200');
  upsertMetaTag('property', 'og:image:height', '630');
  upsertMetaTag('property', 'og:image:alt', meta.imageAlt);

  upsertMetaTag('name', 'twitter:card', 'summary_large_image');
  upsertMetaTag('name', 'twitter:url', canonicalUrl);
  upsertMetaTag('name', 'twitter:title', meta.title);
  upsertMetaTag('name', 'twitter:description', meta.description);
  upsertMetaTag('name', 'twitter:image', absoluteImageUrl);
  upsertMetaTag('name', 'twitter:image:alt', meta.imageAlt);
}
