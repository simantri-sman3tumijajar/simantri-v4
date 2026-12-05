// Cloudflare Pages Root Edge Middleware
// Dynamically injects absolute OpenGraph / WhatsApp / Twitter / Canonical metadata
// tailored to the exact deployed domain (Cloudflare *.pages.dev or custom domain) and copied route.

interface RouteMeta {
  title: string;
  description: string;
}

const DEFAULT_META: RouteMeta = {
  title: 'SiMantri — Sistem Manajemen Akademik Terpadu SMAN 3 Tumijajar',
  description:
    'SiMantri SMAN 3 Tumijajar: Platform akademik terpadu untuk Ujian CBT, Asesmen AI, Rekap Nilai e-Rapor, Presensi, BK Hebat & LitNum.',
};

const ROUTE_RULES: Array<{ test: (p: string) => boolean; meta: RouteMeta }> = [
  {
    test: (p) =>
      p.startsWith('/siswa') ||
      p === '/portal-siswa' ||
      p === '/cbt-online' ||
      p === '/ujian-litnum',
    meta: {
      title: 'Portal Ujian CBT & Peserta Didik — SiMantri SMAN 3 Tumijajar',
      description:
        'Akses resmi peserta didik SMAN 3 Tumijajar untuk mengikuti Ujian CBT Online, Asesmen Sumatif, serta Literasi & Numerasi secara aman dari laptop, Chromebook, tablet, dan HP Android.',
    },
  },
  {
    test: (p) =>
      p === '/portal-pengawas' ||
      p === '/pengawas' ||
      p === '/pengawas-cbt' ||
      p === '/monitor-pengawas' ||
      p.startsWith('/pengawas/'),
    meta: {
      title: 'Portal Pengawas Ujian CBT Live — SiMantri SMAN 3 Tumijajar',
      description:
        'Panel pengawas ujian CBT real-time SMAN 3 Tumijajar: pantau kehadiran peserta, status pengerjaan, pengamanan sesi anti-kecurangan, dan pengisian berita acara ujian.',
    },
  },
  {
    test: (p) =>
      p.startsWith('/manajemen-ujian') ||
      p === '/cbt' ||
      p === '/proctor' ||
      p.startsWith('/admin/manajemen-cbt'),
    meta: {
      title: 'Manajemen Ujian CBT & Penjadwalan — SiMantri SMAN 3 Tumijajar',
      description:
        'Pusat kendali Ujian CBT SMAN 3 Tumijajar: token dinamis, kartu & kredensial peserta, jadwal sesi, ruang ujian multi-kelas, jadwal pengawas, dan monitoring proctor live.',
    },
  },
  {
    test: (p) =>
      p.includes('analisis-butir-soal') ||
      p.includes('koreksi-massal') ||
      p.includes('bank-soal') ||
      p.includes('raport-sts'),
    meta: {
      title: 'Asesmen, Koreksi AI & Analisis Butir Soal — SiMantri SMAN 3 Tumijajar',
      description:
        'Kelola bank soal sumatif/formatif, koreksi lembar jawaban otomatis berbasis AI Vision, analisis kualitas butir soal psikometri, daftar nilai, dan cetak Rapor STS secara real-time.',
    },
  },
  {
    test: (p) =>
      p.startsWith('/rekap-nilai') ||
      p === '/daftar-nilai-siswa' ||
      p === '/rekapitulasi-nilai',
    meta: {
      title: 'Rekap Nilai, Olah Leger & e-Rapor — SiMantri SMAN 3 Tumijajar',
      description:
        'Pengolahan nilai sumatif & formatif berbasis Tujuan Pembelajaran, penyusunan leger & pemeringkatan kelas, deskripsi capaian kompetensi, serta sinkronisasi e-Rapor SMAN 3 Tumijajar.',
    },
  },
  {
    test: (p) =>
      p.startsWith('/kesiswaan') ||
      p === '/presensi-siswa' ||
      p === '/presensi' ||
      p === '/absensi' ||
      p.includes('/kesiswaan') ||
      p.includes('/presensi-siswa'),
    meta: {
      title: 'Kesiswaan & Presensi Siswa Real-Time — SiMantri SMAN 3 Tumijajar',
      description:
        'Sistem presensi harian siswa per kelas & guru mapel, pemantauan kedisiplinan, deteksi dini kerawanan kehadiran, serta rekapitulasi absensi terintegrasi SMAN 3 Tumijajar.',
    },
  },
  {
    test: (p) =>
      p.startsWith('/bimbingan-konseling') ||
      p === '/bk' ||
      p === '/bk-hebat' ||
      p.startsWith('/bk/') ||
      p === '/gtk/bimbingan-konseling',
    meta: {
      title: 'Layanan Bimbingan Konseling (BK Hebat) — SiMantri SMAN 3 Tumijajar',
      description:
        'Platform layanan BK digital SMAN 3 Tumijajar: pencatatan konseling, peta kerawanan siswa, log emosi harian, 7 kebiasaan hebat, bimbingan karir, dan rujukan terpadu.',
    },
  },
  {
    test: (p) =>
      p.startsWith('/manajemen-literasi-numerasi') ||
      p === '/litnum' ||
      p === '/literasi-numerasi' ||
      p === '/admin/manajemen-litnum',
    meta: {
      title: 'Manajemen Literasi & Numerasi (LitNum) — SiMantri SMAN 3 Tumijajar',
      description:
        'Pengelolaan asesmen & penguatan Literasi-Numerasi SMAN 3 Tumijajar lengkap dengan penjadwalan otomatis, analitik capaian eksekutif, dan arsip Rapor Pendidikan.',
    },
  },
  {
    test: (p) =>
      p.startsWith('/supervisi') ||
      p === '/portal-supervisi' ||
      p === '/kepala-sekolah' ||
      p === '/monitoring-kepsek' ||
      p === '/gtk/supervisi',
    meta: {
      title: 'Dashboard Supervisi Kepala Sekolah — SiMantri SMAN 3 Tumijajar',
      description:
        'Pusat supervisi eksekutif Kepala Sekolah SMAN 3 Tumijajar untuk memantau presensi siswa, keaktifan GTK, progres asesmen, capaian nilai, layanan BK, dan berita acara sekolah.',
    },
  },
  {
    test: (p) =>
      p.startsWith('/manajemen-data') ||
      p.startsWith('/master-data') ||
      p === '/manajemen-siswa' ||
      p === '/kalender-akademik' ||
      p === '/kalender-pendidikan' ||
      p.startsWith('/tugas'),
    meta: {
      title: 'Manajemen Data & Kalender Akademik — SiMantri SMAN 3 Tumijajar',
      description:
        'Pusat pengelolaan master data siswa, guru & GTK, kelas, mata pelajaran, kalender pendidikan, tugas harian, pengumuman kilat, dan arsip digital SMAN 3 Tumijajar.',
    },
  },
  {
    test: (p) =>
      p.startsWith('/umpan-balik') ||
      p.startsWith('/masukan-saran') ||
      p === '/portal-masukan-saran' ||
      p === '/gtk/umpan-balik' ||
      p === '/gtk/masukan-saran',
    meta: {
      title: 'Portal Masukan & Saran Pendidik — SiMantri SMAN 3 Tumijajar',
      description:
        'Kanal resmi guru dan tenaga kependidikan untuk menyampaikan saran pengembangan, usulan fitur, dan laporan kendala sistem langsung ke Administrator sekolah.',
    },
  },
  {
    test: (p) => p.startsWith('/login'),
    meta: {
      title: 'Portal Masuk GTK & Administrator — SiMantri SMAN 3 Tumijajar',
      description:
        'Gerbang login resmi Guru, Tenaga Kependidikan, Operator, Kepala Sekolah, dan Administrator ke ekosistem manajemen akademik terpadu SiMantri SMAN 3 Tumijajar.',
    },
  },
];

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function resolveMetaForPath(pathname: string): RouteMeta {
  const clean = (pathname.replace(/\/$/, '') || '/').toLowerCase();
  const matched = ROUTE_RULES.find((r) => r.test(clean));
  return matched ? matched.meta : DEFAULT_META;
}

function replaceOrInjectMeta(html: string, attrName: string, attrVal: string, contentVal: string): string {
  const escapedAttr = attrVal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedContent = escapeHtmlAttr(contentVal);
  const regex = new RegExp(`<meta\\s+[^>]*${attrName}=["']${escapedAttr}["'][^>]*>`, 'i');
  const tag = `<meta ${attrName}="${attrVal}" content="${escapedContent}" />`;
  if (regex.test(html)) {
    return html.replace(regex, tag);
  }
  return html.replace('</head>', `    ${tag}\n  </head>`);
}

function replaceOrInjectCanonical(html: string, canonicalUrl: string): string {
  const escaped = escapeHtmlAttr(canonicalUrl);
  const regex = /<link\s+[^>]*rel=["']canonical["'][^>]*>/i;
  const tag = `<link rel="canonical" href="${escaped}" />`;
  if (regex.test(html)) {
    return html.replace(regex, tag);
  }
  return html.replace('</head>', `    ${tag}\n  </head>`);
}

export async function onRequest(context: { request: Request; next: () => Promise<Response> }) {
  const { request, next } = context;
  const url = new URL(request.url);

  // Skip API endpoints cleanly (handled by /functions/api/_middleware.ts)
  if (url.pathname.startsWith('/api/')) {
    return next();
  }

  const response = await next();
  const contentType = response.headers.get('content-type') || '';

  // Only rewrite HTML pages; static assets (images, js, css, manifest) pass straight through
  if (!contentType.includes('text/html')) {
    return response;
  }

  const meta = resolveMetaForPath(url.pathname);
  const canonicalUrl = `${url.origin}${url.pathname === '/' ? '/' : url.pathname}`;
  const ogImageUrl = `${url.origin}/og-simantri.jpg`;

  let html = await response.text();
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlAttr(meta.title)}</title>`);
  html = replaceOrInjectCanonical(html, canonicalUrl);
  html = replaceOrInjectMeta(html, 'name', 'description', meta.description);
  html = replaceOrInjectMeta(html, 'name', 'robots', 'index, follow');

  html = replaceOrInjectMeta(html, 'property', 'og:type', 'website');
  html = replaceOrInjectMeta(html, 'property', 'og:locale', 'id_ID');
  html = replaceOrInjectMeta(html, 'property', 'og:site_name', 'SiMantri');
  html = replaceOrInjectMeta(html, 'property', 'og:url', canonicalUrl);
  html = replaceOrInjectMeta(html, 'property', 'og:title', meta.title);
  html = replaceOrInjectMeta(html, 'property', 'og:description', meta.description);
  html = replaceOrInjectMeta(html, 'property', 'og:image', ogImageUrl);
  html = replaceOrInjectMeta(html, 'property', 'og:image:secure_url', ogImageUrl);
  html = replaceOrInjectMeta(html, 'property', 'og:image:type', 'image/jpeg');
  html = replaceOrInjectMeta(html, 'property', 'og:image:width', '1200');
  html = replaceOrInjectMeta(html, 'property', 'og:image:height', '630');
  html = replaceOrInjectMeta(
    html,
    'property',
    'og:image:alt',
    'SiMantri — Sistem Manajemen Akademik Terpadu SMAN 3 Tumijajar'
  );

  html = replaceOrInjectMeta(html, 'name', 'twitter:card', 'summary_large_image');
  html = replaceOrInjectMeta(html, 'name', 'twitter:url', canonicalUrl);
  html = replaceOrInjectMeta(html, 'name', 'twitter:title', meta.title);
  html = replaceOrInjectMeta(html, 'name', 'twitter:description', meta.description);
  html = replaceOrInjectMeta(html, 'name', 'twitter:image', ogImageUrl);
  html = replaceOrInjectMeta(
    html,
    'name',
    'twitter:image:alt',
    'SiMantri — Sistem Manajemen Akademik Terpadu SMAN 3 Tumijajar'
  );

  // Rewrite JSON-LD url dynamically to match the active Cloudflare domain
  html = html.replace(/https:\/\/simantri\.sman3tumijajar\.sch\.id/g, url.origin);

  const headers = new Headers(response.headers);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-cache, no-store, max-age=0, must-revalidate, proxy-revalidate');
  headers.set('Pragma', 'no-cache');
  headers.set('Expires', '0');

  return new Response(html, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
