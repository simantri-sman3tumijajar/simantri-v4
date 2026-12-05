import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  HistoricalLegerImportRecord,
  SchoolInfo,
  StudentGradeRecord,
  SubjectGradeRecapSheet,
} from '../types';
import { drawOfficialKop, F4_PAPER_HEIGHT_MM, F4_PAPER_WIDTH_MM, MARGIN_LEFT_MM } from './pdfExport';
import { formatAcademicTitles, getKKTPKategori } from './kktpHelper';
import { formatMataPelajaran } from './subjectNormalization';
import {
  buildCompetencyDescription,
  calculateGradeRecapSheetMetrics,
  CompetencyStyleType,
} from './gradeRecapCalculator';

const A4_PORTRAIT_WIDTH_MM = 210;
const A4_PORTRAIT_HEIGHT_MM = 297;

// Helper to calculate Nilai Akhir Rapor (NAR) for external callers
export const calculateNAR = (
  record: StudentGradeRecord,
  weightTP: number = 50,
  weightSemester: number = 30,
  weightAbsen: number = 20,
  totalAbsenPertemuan: number = 8
): number | null => {
  if (typeof record.nilaiDeal === 'number' && !isNaN(record.nilaiDeal)) {
    return Math.round(record.nilaiDeal);
  }

  const tpScores = record.tpScores || {};
  const tpValues = Object.values(tpScores).filter((v): v is number => typeof v === 'number' && !isNaN(v));
  const nrh = tpValues.length > 0 ? tpValues.reduce((a, b) => a + b, 0) / tpValues.length : null;

  const hasPts = typeof record.ptsScore === 'number' && !isNaN(record.ptsScore);
  const hasPas = typeof record.pasScore === 'number' && !isNaN(record.pasScore);
  let nrs: number | null = null;
  if (hasPts || hasPas) {
    nrs = ((hasPts ? Number(record.ptsScore) : 0) + (hasPas ? Number(record.pasScore) : 0)) / 2;
  }

  const hasAbsen = typeof record.absenCount === 'number' && !isNaN(record.absenCount);
  const nilaiAbsen = hasAbsen ? (Math.max(0, Number(record.absenCount)) / Math.max(1, totalAbsenPertemuan)) * 100 : null;

  if (nrh === null && nrs === null && nilaiAbsen === null) return null;

  const wTotal = weightTP + weightSemester + weightAbsen || 100;
  const na =
    (weightTP / wTotal) * (nrh ?? 0) +
    (weightSemester / wTotal) * (nrs ?? 0) +
    (weightAbsen / wTotal) * (nilaiAbsen ?? 0);
  return Math.round(na);
};

// Helper to compute average TP
export const calculateRataTP = (record: StudentGradeRecord): number | null => {
  const tpScores = record.tpScores || {};
  const tpValues = Object.values(tpScores).filter((v): v is number => typeof v === 'number' && !isNaN(v));
  if (tpValues.length === 0) return null;
  return Math.round(tpValues.reduce((a, b) => a + b, 0) / tpValues.length);
};

// Helper for Predicate & Category
export const getPredikatKeterangan = (nilai: number | null, kktp: number = 78) => {
  if (nilai === null || isNaN(nilai)) return { predikat: '-', keterangan: 'Belum Dinilai', tuntas: false };
  const info = getKKTPKategori(nilai);
  return {
    predikat: info.predikat,
    keterangan: info.kategori,
    tuntas: nilai >= kktp,
  };
};

/**
 * 1. TAB 1: REKAPAN NILAI RAPORT (Landscape F4 — matching Sheet 1 50/30/20 + Absen + Katrol + DEAL)
 */
export async function generateTab1NilaiRaportPDF(
  sheet: SubjectGradeRecapSheet,
  school: SchoolInfo
): Promise<{ doc: jsPDF; blobUrl: string }> {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: [F4_PAPER_HEIGHT_MM, F4_PAPER_WIDTH_MM], // 330.2 x 215.9 mm
  });

  const calc = calculateGradeRecapSheetMetrics(sheet);
  const startY = await drawOfficialKop(doc, school, 10, { pageWidth: F4_PAPER_HEIGHT_MM });

  doc.setFont('times', 'bold');
  doc.setFontSize(11);
  doc.text('REKAPAN NILAI AKHIR (RAPORT) PESERTA DIDIK', F4_PAPER_HEIGHT_MM / 2, startY + 4, { align: 'center' });
  doc.setFontSize(9);
  doc.setFont('times', 'normal');
  doc.text(
    `SEMESTER ${sheet.semester.toUpperCase()} TAHUN AJARAN ${sheet.tahunAjaran} (${sheet.fase.toUpperCase()})`,
    F4_PAPER_HEIGHT_MM / 2,
    startY + 8.5,
    { align: 'center' }
  );

  doc.setFontSize(8.5);
  const leftX = MARGIN_LEFT_MM;
  const rightX = F4_PAPER_HEIGHT_MM / 2 + 10;
  const metaY = startY + 13;

  doc.text(`Mata Pelajaran : ${formatMataPelajaran(sheet.mataPelajaran)}`, leftX, metaY);
  doc.text(`Kelas / Rombel : ${sheet.kelas}   |   KKTP : ${sheet.kktp}`, leftX, metaY + 4.5);
  doc.text(
    `Bobot : NRH (${calc.weightTPPercent}%) • NRS (${calc.weightSemesterPercent}%) • Absen (${calc.weightAbsenPercent}%, Total ${calc.totalAbsenPertemuan}x)`,
    leftX,
    metaY + 9
  );

  doc.text(`Guru Pengampu  : ${formatAcademicTitles(sheet.guruName)}`, rightX, metaY);
  doc.text(`NIP Guru       : ${sheet.guruNip || '-'}`, rightX, metaY + 4.5);
  doc.text(
    calc.useKatrol
      ? `Katrol Nilai   : Aktif (KKM ${calc.katrolKkm} s.d. Harapan ${calc.katrolNilaiHarapan} | MAX NA ${calc.maxNa.toFixed(1)} • MIN NA ${calc.minNa.toFixed(1)})`
      : 'Katrol Nilai   : Nonaktif (Menggunakan NA Murni Bulat)',
    rightX,
    metaY + 9
  );

  let tableStartY = metaY + 13;
  if (sheet.isFinalLocked) {
    doc.setFont('times', 'bold');
    doc.setTextColor(180, 20, 20);
    doc.text('[ STATUS: DOKUMEN RESMI TERSIMPAN PERMANEN (FINAL) ]', F4_PAPER_HEIGHT_MM / 2, metaY + 13.5, { align: 'center' });
    doc.setTextColor(0, 0, 0);
    tableStartY = metaY + 16;
  }

  const tpHeaders = calc.activeTPKeys.map((_, idx) => `TP${idx + 1}`);
  const head = [
    ['NO', 'NAMA LENGKAP SISWA', ...tpHeaders, 'NRH', 'PTS', 'PAS', 'NRS', 'ABS', 'N.ABS', 'NA', 'NAR', 'DEAL', 'FINAL', 'KET']
  ];

  const body = (sheet.studentRecords || []).map((r, idx) => {
    const rowCalc = calc.byStudentId.get(r.studentId);
    const predInfo = getPredikatKeterangan(rowCalc?.nilaiFinal ?? null, sheet.kktp);
    const tpCells = calc.activeTPKeys.map((k) => {
      const v = r.tpScores?.[k];
      return typeof v === 'number' && !isNaN(v) ? v : '-';
    });

    return [
      idx + 1,
      r.studentName,
      ...tpCells,
      rowCalc?.nrh !== null && rowCalc?.nrh !== undefined ? rowCalc.nrh.toFixed(1) : '-',
      r.ptsScore !== null && r.ptsScore !== undefined && !isNaN(r.ptsScore) ? r.ptsScore : '-',
      r.pasScore !== null && r.pasScore !== undefined && !isNaN(r.pasScore) ? r.pasScore : '-',
      rowCalc?.nrs !== null && rowCalc?.nrs !== undefined ? rowCalc.nrs.toFixed(1) : '-',
      rowCalc?.absenCount !== null && rowCalc?.absenCount !== undefined ? rowCalc.absenCount : '-',
      rowCalc?.nilaiAbsen !== null && rowCalc?.nilaiAbsen !== undefined ? Math.round(rowCalc.nilaiAbsen) : '-',
      rowCalc?.na !== null && rowCalc?.na !== undefined ? Math.round(rowCalc.na) : '-',
      rowCalc?.nar !== null && rowCalc?.nar !== undefined ? rowCalc.nar : '-',
      rowCalc?.nilaiDeal !== null && rowCalc?.nilaiDeal !== undefined ? rowCalc.nilaiDeal : '-',
      rowCalc?.nilaiFinal !== null && rowCalc?.nilaiFinal !== undefined ? rowCalc.nilaiFinal : '-',
      predInfo.predikat,
    ];
  });

  const tpCount = calc.activeTPKeys.length;
  const fontSize = tpCount > 12 ? 6.2 : tpCount > 8 ? 6.8 : 7.5;

  autoTable(doc, {
    startY: tableStartY,
    head,
    body,
    styles: { font: 'times', fontSize, cellPadding: 1.4, halign: 'center' },
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 7 },
      1: { cellWidth: tpCount > 10 ? 40 : 48, halign: 'left' },
      [2 + tpCount + 9]: { fontStyle: 'bold' }, // FINAL
    },
    didDrawPage: (data) => {
      doc.setFontSize(7);
      doc.setFont('times', 'italic');
      doc.text(
        `SiMantri Academic System - Rekapan Nilai Akhir | Halaman ${data.pageNumber} | Dicetak: ${new Date().toLocaleDateString('id-ID')}`,
        MARGIN_LEFT_MM,
        F4_PAPER_WIDTH_MM - 7
      );
    },
  });

  let finalY = (doc as any).lastAutoTable?.finalY || startY + 110;
  if (calc.kelasXValidation.isKelasX) {
    const noteY = finalY + 5;
    doc.setFont('times', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(calc.kelasXValidation.isExceeded ? 185 : 30, calc.kelasXValidation.isExceeded ? 28 : 64, calc.kelasXValidation.isExceeded ? 28 : 50);
    doc.text(
      `Catatan Khusus Kelas X: Jumlah siswa bernilai 78 atau 79 = ${calc.kelasXValidation.count78And79}/3 (${
        calc.kelasXValidation.isExceeded ? 'MELEBIHI BATAS - HARAP SESUAIKAN' : 'MEMENUHI KETENTUAN'
      }).`,
      MARGIN_LEFT_MM,
      noteY
    );
    doc.setTextColor(0, 0, 0);
    finalY = noteY + 2;
  }

  const sigY = finalY > F4_PAPER_WIDTH_MM - 45 ? 25 : finalY + 6;
  if (finalY > F4_PAPER_WIDTH_MM - 45) {
    doc.addPage();
  }

  doc.setFont('times', 'normal');
  doc.setFontSize(8.5);
  doc.text('Mengetahui,', MARGIN_LEFT_MM + 10, sigY);
  doc.text(`Kepala ${school.namaSekolah || 'SMAN 3 Tumijajar'}`, MARGIN_LEFT_MM + 10, sigY + 4);
  doc.setFont('times', 'bold');
  doc.text(formatAcademicTitles(school.kepalaSekolah || 'ERLITA YUANI PUTRI, M.Pd.'), MARGIN_LEFT_MM + 10, sigY + 20);
  doc.setFont('times', 'normal');
  doc.text(`NIP. ${school.nipKepalaSekolah || '198502022008042014'}`, MARGIN_LEFT_MM + 10, sigY + 24);

  const rightSigX = F4_PAPER_HEIGHT_MM - 75;
  doc.text(`Tumijajar, ${sheet.tanggalCetak || 'Desember 2026'}`, rightSigX, sigY);
  doc.text('Guru Mata Pelajaran,', rightSigX, sigY + 4);
  doc.setFont('times', 'bold');
  doc.text(formatAcademicTitles(sheet.guruName), rightSigX, sigY + 20);
  doc.setFont('times', 'normal');
  doc.text(`NIP. ${sheet.guruNip || '-'}`, rightSigX, sigY + 24);

  const blobUrl = String(doc.output('bloburl'));
  return { doc, blobUrl };
}

/**
 * 2. TAB 2: PENILAIAN PENGETAHUAN & CAPAIAN KOMPETENSI (Landscape F4 — matching Sheet 2)
 */
export async function generateTab2PengetahuanCompetencyPDF(
  sheet: SubjectGradeRecapSheet,
  school: SchoolInfo,
  competencyStyle: CompetencyStyleType = 'kurikulum_merdeka'
): Promise<{ doc: jsPDF; blobUrl: string }> {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: [F4_PAPER_HEIGHT_MM, F4_PAPER_WIDTH_MM],
  });

  const calc = calculateGradeRecapSheetMetrics(sheet);
  const startY = await drawOfficialKop(doc, school, 10, { pageWidth: F4_PAPER_HEIGHT_MM });

  doc.setFont('times', 'bold');
  doc.setFontSize(11);
  doc.text('REKAP PENILAIAN PENGETAHUAN & DESKRIPSI CAPAIAN KOMPETENSI', F4_PAPER_HEIGHT_MM / 2, startY + 4, { align: 'center' });
  doc.setFontSize(9);
  doc.setFont('times', 'normal');
  doc.text(
    `KURIKULUM MERDEKA & PEMBELAJARAN MENDALAM — T.P ${sheet.tahunAjaran} SEMESTER ${sheet.semester.toUpperCase()}`,
    F4_PAPER_HEIGHT_MM / 2,
    startY + 8.5,
    { align: 'center' }
  );

  doc.setFontSize(8.5);
  const leftX = MARGIN_LEFT_MM;
  const rightX = F4_PAPER_HEIGHT_MM / 2 + 10;
  const metaY = startY + 13;

  doc.text(`Mata Pelajaran : ${formatMataPelajaran(sheet.mataPelajaran)}`, leftX, metaY);
  doc.text(`Kelas / Fase   : ${sheet.kelas} (${sheet.fase})`, leftX, metaY + 4.5);
  doc.text(`Guru Pengampu  : ${formatAcademicTitles(sheet.guruName)}`, rightX, metaY);
  doc.text(`Materi Pokok   : ${sheet.materiText || '-'}`, rightX, metaY + 4.5);

  const head = [
    ['NO', 'NAMA SISWA', ...calc.activeTPKeys, 'NILAI', 'MAX', 'MIN', 'CAPAIAN KOMPETENSI']
  ];

  const body = (sheet.studentRecords || []).map((r, idx) => {
    const rowCalc = calc.byStudentId.get(r.studentId);
    const desc = buildCompetencyDescription({
      record: r,
      calcRow: rowCalc,
      tpConfigs: sheet.tpConfigs || [],
      mataPelajaran: sheet.mataPelajaran,
      kktp: sheet.kktp,
      style: competencyStyle,
    });
    const tpCells = calc.activeTPKeys.map((k) => {
      const v = r.tpScores?.[k];
      return typeof v === 'number' && !isNaN(v) ? v : '-';
    });

    return [
      idx + 1,
      r.studentName,
      ...tpCells,
      rowCalc?.nilaiFinal !== null && rowCalc?.nilaiFinal !== undefined ? rowCalc.nilaiFinal : '-',
      rowCalc?.maxTPCode || '-',
      rowCalc?.minTPCode || '-',
      desc || '-',
    ];
  });

  const tpCount = calc.activeTPKeys.length;
  autoTable(doc, {
    startY: metaY + 9,
    head,
    body,
    styles: { font: 'times', fontSize: tpCount > 8 ? 6.8 : 7.5, cellPadding: 1.6, halign: 'center' },
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 8 },
      1: { cellWidth: 42, halign: 'left' },
      [2 + tpCount]: { cellWidth: 13, fontStyle: 'bold' },
      [3 + tpCount]: { cellWidth: 14 },
      [4 + tpCount]: { cellWidth: 14 },
      [5 + tpCount]: { cellWidth: 'auto', halign: 'left' },
    },
    didDrawPage: (data) => {
      doc.setFontSize(7);
      doc.setFont('times', 'italic');
      doc.text(
        `SiMantri Academic System - Capaian Kompetensi | Halaman ${data.pageNumber}`,
        MARGIN_LEFT_MM,
        F4_PAPER_WIDTH_MM - 7
      );
    },
  });

  const finalY = (doc as any).lastAutoTable?.finalY || startY + 110;
  const sigY = finalY > F4_PAPER_WIDTH_MM - 45 ? 25 : finalY + 6;
  if (finalY > F4_PAPER_WIDTH_MM - 45) {
    doc.addPage();
  }

  doc.setFont('times', 'normal');
  doc.setFontSize(8.5);
  doc.text('Mengetahui,', MARGIN_LEFT_MM + 10, sigY);
  doc.text(`Kepala ${school.namaSekolah || 'SMAN 3 Tumijajar'}`, MARGIN_LEFT_MM + 10, sigY + 4);
  doc.setFont('times', 'bold');
  doc.text(formatAcademicTitles(school.kepalaSekolah || 'ERLITA YUANI PUTRI, M.Pd.'), MARGIN_LEFT_MM + 10, sigY + 20);
  doc.setFont('times', 'normal');
  doc.text(`NIP. ${school.nipKepalaSekolah || '198502022008042014'}`, MARGIN_LEFT_MM + 10, sigY + 24);

  const rightSigX = F4_PAPER_HEIGHT_MM - 75;
  doc.text(`Tumijajar, ${sheet.tanggalCetak || 'Desember 2026'}`, rightSigX, sigY);
  doc.text('Guru Mata Pelajaran,', rightSigX, sigY + 4);
  doc.setFont('times', 'bold');
  doc.text(formatAcademicTitles(sheet.guruName), rightSigX, sigY + 20);
  doc.setFont('times', 'normal');
  doc.text(`NIP. ${sheet.guruNip || '-'}`, rightSigX, sigY + 24);

  const blobUrl = String(doc.output('bloburl'));
  return { doc, blobUrl };
}

/**
 * 3. TAB 3: FINAL NILAI RAPORT (Portrait A4 — strictly bound to Sheet 3 & Tab 3 Preview)
 */
export async function generateTab3FinalNilaiRaportPDF(
  sheet: SubjectGradeRecapSheet,
  school: SchoolInfo,
  competencyStyle: CompetencyStyleType = 'kurikulum_merdeka'
): Promise<{ doc: jsPDF; blobUrl: string }> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4', // 210 x 297 mm
  });

  const calc = calculateGradeRecapSheetMetrics(sheet);
  const startY = await drawOfficialKop(doc, school, 10, { pageWidth: A4_PORTRAIT_WIDTH_MM });

  const semRomawi = sheet.semester === 'Ganjil' ? 'I' : 'II';
  doc.setFont('times', 'bold');
  doc.setFontSize(11);
  doc.text(
    `NILAI RAPOT PAS KELAS ${sheet.kelas} SEMESTER ${semRomawi} T.P ${sheet.tahunAjaran}`,
    A4_PORTRAIT_WIDTH_MM / 2,
    startY + 4.5,
    { align: 'center' }
  );

  doc.setFontSize(8.5);
  doc.setFont('times', 'bold');
  const leftX = MARGIN_LEFT_MM;
  const rightX = A4_PORTRAIT_WIDTH_MM - MARGIN_LEFT_MM;
  doc.text(`KELAS : ${sheet.kelas}`, leftX, startY + 10);
  doc.text(`MAPEL : ${formatMataPelajaran(sheet.mataPelajaran).toUpperCase()}`, leftX, startY + 14);
  doc.text(`FASE ${sheet.fase.replace('Fase ', '').toUpperCase()}`, rightX, startY + 14, { align: 'right' });

  const head = [['NO', 'NAMA', 'NILAI AKHIR', 'CAPAIAN KOMPETENSI']];
  const body = (sheet.studentRecords || []).map((r, idx) => {
    const rowCalc = calc.byStudentId.get(r.studentId);
    const desc = buildCompetencyDescription({
      record: r,
      calcRow: rowCalc,
      tpConfigs: sheet.tpConfigs || [],
      mataPelajaran: sheet.mataPelajaran,
      kktp: sheet.kktp,
      style: competencyStyle,
    });

    return [
      idx + 1,
      r.studentName,
      rowCalc?.nilaiFinal !== null && rowCalc?.nilaiFinal !== undefined ? rowCalc.nilaiFinal : '-',
      desc || '-',
    ];
  });

  autoTable(doc, {
    startY: startY + 17,
    head,
    body,
    margin: { left: MARGIN_LEFT_MM, right: MARGIN_LEFT_MM },
    styles: { font: 'times', fontSize: 8, cellPadding: 2, textColor: [15, 23, 42] },
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center' },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 48, halign: 'left', fontStyle: 'bold' },
      2: { cellWidth: 20, halign: 'center', fontStyle: 'bold' },
      3: { cellWidth: 'auto', halign: 'left' },
    },
    didDrawPage: (data) => {
      doc.setFontSize(7);
      doc.setFont('times', 'italic');
      doc.text(
        `SiMantri Academic System - Final Nilai Raport (Portrait A4) | Halaman ${data.pageNumber}`,
        MARGIN_LEFT_MM,
        A4_PORTRAIT_HEIGHT_MM - 7
      );
    },
  });

  const finalY = (doc as any).lastAutoTable?.finalY || startY + 120;
  const sigY = finalY > A4_PORTRAIT_HEIGHT_MM - 50 ? 25 : finalY + 8;
  if (finalY > A4_PORTRAIT_HEIGHT_MM - 50) {
    doc.addPage();
  }

  doc.setFont('times', 'normal');
  doc.setFontSize(8.5);
  doc.text('Mengetahui,', MARGIN_LEFT_MM + 6, sigY);
  doc.text(`Kepala ${school.namaSekolah || 'SMAN 3 Tumijajar'}`, MARGIN_LEFT_MM + 6, sigY + 4);
  doc.setFont('times', 'bold');
  doc.text(formatAcademicTitles(school.kepalaSekolah || 'ERLITA YUANI PUTRI, M.Pd.'), MARGIN_LEFT_MM + 6, sigY + 22);
  doc.setFont('times', 'normal');
  doc.text(`NIP. ${school.nipKepalaSekolah || '198502022008042014'}`, MARGIN_LEFT_MM + 6, sigY + 26);

  const rightSigX = A4_PORTRAIT_WIDTH_MM - 70;
  doc.text(`Tumijajar, ${sheet.tanggalCetak || 'Desember 2026'}`, rightSigX, sigY);
  doc.text('Guru Mata Pelajaran,', rightSigX, sigY + 4);
  doc.setFont('times', 'bold');
  doc.text(formatAcademicTitles(sheet.guruName), rightSigX, sigY + 22);
  doc.setFont('times', 'normal');
  doc.text(`NIP. ${sheet.guruNip || '-'}`, rightSigX, sigY + 26);

  const blobUrl = String(doc.output('bloburl'));
  return { doc, blobUrl };
}

/**
 * Legacy helper retained for compatibility if called directly.
 */
export async function generateTab3FormatifTPPDF(
  sheet: SubjectGradeRecapSheet,
  school: SchoolInfo
): Promise<{ doc: jsPDF; blobUrl: string }> {
  return generateTab3FinalNilaiRaportPDF(sheet, school);
}

/**
 * 4. TAB e-RAPOR: VALIDASI & PREVIEW e-RAPOR SMA
 */
export async function generateTabERaporValidasiPDF(
  sheet: SubjectGradeRecapSheet,
  school: SchoolInfo
): Promise<{ doc: jsPDF; blobUrl: string }> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [F4_PAPER_WIDTH_MM, F4_PAPER_HEIGHT_MM],
  });

  const calc = calculateGradeRecapSheetMetrics(sheet);
  const startY = await drawOfficialKop(doc, school, 10);

  doc.setFont('times', 'bold');
  doc.setFontSize(11);
  doc.text('LEMBAR VALIDASI & REKAPITULASI FORMAT e-RAPOR SMA', F4_PAPER_WIDTH_MM / 2, startY + 4, { align: 'center' });
  doc.setFontSize(9);
  doc.setFont('times', 'normal');
  doc.text(
    `DIREKTORAT SMA KEMENDIKBUDRISTEK - TP ${sheet.tahunAjaran} SEMESTER ${sheet.semester.toUpperCase()}`,
    F4_PAPER_WIDTH_MM / 2,
    startY + 8.5,
    { align: 'center' }
  );

  doc.setFontSize(8.5);
  const leftX = MARGIN_LEFT_MM;
  const rightX = F4_PAPER_WIDTH_MM / 2 + 5;
  const metaY = startY + 13;

  doc.text(`Mata Pelajaran : ${formatMataPelajaran(sheet.mataPelajaran)}`, leftX, metaY);
  doc.text(`Kelas / Fase   : ${sheet.kelas} (${sheet.fase})`, leftX, metaY + 4.5);
  doc.text(`Guru Pengampu  : ${formatAcademicTitles(sheet.guruName)}`, rightX, metaY);
  doc.text(`Status Template: ${sheet.eraporMetadata ? '✓ Tersinkron UUID Resmi' : 'Template Standar Sistem'}`, rightX, metaY + 4.5);

  const head = [
    ['NO', 'NISN', 'NAMA SISWA', 'NILAI', 'TP OPTIMAL', 'TP PERLU TINGKAT', 'STATUS e-RAPOR']
  ];

  const body = (sheet.studentRecords || []).map((r, idx) => {
    const nar = calc.byStudentId.get(r.studentId)?.nilaiFinal ?? null;
    const achs = r.tpAchievements || {};
    let optCount = 0;
    let perCount = 0;
    calc.activeTPKeys.forEach((k) => {
      if (achs[k] === 'T') optCount++;
      if (achs[k] === 'R') perCount++;
    });

    const isSuccess = nar !== null && (nar === 100 ? optCount >= 1 && perCount === 0 : optCount >= 1 && perCount >= 1);

    return [
      idx + 1,
      r.nisn || '-',
      r.studentName,
      nar !== null ? nar : '-',
      `${optCount} TP`,
      `${perCount} TP`,
      isSuccess ? '✓ Valid Sesuai Juknis' : 'Perlu Penyesuaian',
    ];
  });

  autoTable(doc, {
    startY: metaY + 9,
    head,
    body,
    styles: { font: 'times', fontSize: 8, cellPadding: 2, halign: 'center' },
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 8 },
      1: { cellWidth: 26 },
      2: { cellWidth: 65, halign: 'left' },
      3: { cellWidth: 16, fontStyle: 'bold' },
      4: { cellWidth: 24 },
      5: { cellWidth: 26 },
      6: { cellWidth: 28 },
    },
    didDrawPage: (data) => {
      doc.setFontSize(7);
      doc.setFont('times', 'italic');
      doc.text(
        `SiMantri Academic System - Lembar Validasi e-Rapor SMA | Halaman ${data.pageNumber}`,
        MARGIN_LEFT_MM,
        F4_PAPER_HEIGHT_MM - 8
      );
    },
  });

  const finalY = (doc as any).lastAutoTable?.finalY || startY + 120;
  const sigY = finalY > F4_PAPER_HEIGHT_MM - 60 ? 25 : finalY + 8;
  if (finalY > F4_PAPER_HEIGHT_MM - 60) {
    doc.addPage();
  }

  doc.setFont('times', 'normal');
  doc.setFontSize(8.5);
  doc.text('Mengetahui,', MARGIN_LEFT_MM + 6, sigY);
  doc.text(`Kepala ${school.namaSekolah || 'SMAN 3 Tumijajar'}`, MARGIN_LEFT_MM + 6, sigY + 4);
  doc.setFont('times', 'bold');
  doc.text(formatAcademicTitles(school.kepalaSekolah || 'ERLITA YUANI PUTRI, M.Pd.'), MARGIN_LEFT_MM + 6, sigY + 22);
  doc.setFont('times', 'normal');
  doc.text(`NIP. ${school.nipKepalaSekolah || '198502022008042014'}`, MARGIN_LEFT_MM + 6, sigY + 26);

  const rightSigX = F4_PAPER_WIDTH_MM - 75;
  doc.text(`Tumijajar, ${sheet.tanggalCetak || 'Desember 2026'}`, rightSigX, sigY);
  doc.text('Guru Mata Pelajaran,', rightSigX, sigY + 4);
  doc.setFont('times', 'bold');
  doc.text(formatAcademicTitles(sheet.guruName), rightSigX, sigY + 22);
  doc.setFont('times', 'normal');
  doc.text(`NIP. ${sheet.guruNip || '-'}`, rightSigX, sigY + 26);

  const blobUrl = String(doc.output('bloburl'));
  return { doc, blobUrl };
}

/**
 * 5. TAB 4: LEGER NILAI KELAS (KOMPILASI SELURUH MAPEL + S/I/A)
 */
export async function generateTab4LegerKelasPDF(
  legerData: {
    classSubjects: string[];
    studentLeger: Array<{
      student: any;
      subjectScores: Record<string, number | null>;
      total: number;
      avg: number;
      rank: number;
      sakit?: number;
      izin?: number;
      alpha?: number;
    }>;
  },
  school: SchoolInfo,
  selectedClass: string,
  tahunAjaran: string,
  semester: string,
  fase: string,
  waliKelasName?: string,
  waliKelasNip?: string
): Promise<{ doc: jsPDF; blobUrl: string }> {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: [F4_PAPER_HEIGHT_MM, F4_PAPER_WIDTH_MM],
  });

  const startY = await drawOfficialKop(doc, school, 10, { pageWidth: F4_PAPER_HEIGHT_MM });

  doc.setFont('times', 'bold');
  doc.setFontSize(11);
  doc.text(`LEGER REKAPITULASI NILAI AKADEMIK SISWA KELAS ${selectedClass}`, F4_PAPER_HEIGHT_MM / 2, startY + 5, { align: 'center' });
  doc.setFontSize(9);
  doc.setFont('times', 'normal');
  doc.text(
    `SEMESTER ${semester.toUpperCase()} TAHUN AJARAN ${tahunAjaran} - ${fase.toUpperCase()}`,
    F4_PAPER_HEIGHT_MM / 2,
    startY + 9,
    { align: 'center' }
  );

  const headRow = [
    'NO',
    'NISN',
    'NIS',
    'NAMA SISWA',
    'JK',
    ...legerData.classSubjects.map((s) => (s.length > 8 ? `${s.substring(0, 6)}..` : s)),
    'JML',
    'RATA',
    'RANK',
    'S',
    'I',
    'A',
  ];

  const bodyRows = legerData.studentLeger.map((item, idx) => [
    idx + 1,
    item.student?.nisn || '-',
    item.student?.nis || item.student?.examParticipantNumber || '-',
    item.student?.nama || '-',
    item.student?.jenisKelamin || '-',
    ...legerData.classSubjects.map((s) => item.subjectScores[s] ?? '-'),
    item.total > 0 ? item.total : '-',
    item.avg > 0 ? item.avg.toFixed(1) : '-',
    item.total > 0 ? `#${item.rank}` : '-',
    item.sakit ?? 0,
    item.izin ?? 0,
    item.alpha ?? 0,
  ]);

  autoTable(doc, {
    startY: startY + 13,
    head: [headRow],
    body: bodyRows,
    styles: { font: 'times', fontSize: 6.5, cellPadding: 1.3, halign: 'center' },
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 6.5 },
      1: { cellWidth: 18 },
      2: { cellWidth: 13 },
      3: { cellWidth: 38, halign: 'left' },
      4: { cellWidth: 6.5 },
    },
    didDrawPage: (data) => {
      doc.setFontSize(7);
      doc.setFont('times', 'italic');
      doc.text(
        `SiMantri Academic System - Leger Nilai Kelas ${selectedClass} | Halaman ${data.pageNumber}`,
        MARGIN_LEFT_MM,
        F4_PAPER_WIDTH_MM - 7
      );
    },
  });

  const finalY = (doc as any).lastAutoTable?.finalY || startY + 80;
  const sigY = finalY > F4_PAPER_WIDTH_MM - 45 ? 25 : finalY + 8;
  if (finalY > F4_PAPER_WIDTH_MM - 45) {
    doc.addPage();
  }

  doc.setFontSize(8);
  doc.text('Mengetahui,', MARGIN_LEFT_MM + 10, sigY);
  doc.text(`Kepala ${school.namaSekolah || 'SMAN 3 Tumijajar'}`, MARGIN_LEFT_MM + 10, sigY + 4);
  doc.setFont('times', 'bold');
  doc.text(formatAcademicTitles(school.kepalaSekolah || 'ERLITA YUANI PUTRI, M.Pd.'), MARGIN_LEFT_MM + 10, sigY + 20);
  doc.setFont('times', 'normal');
  doc.text(`NIP. ${school.nipKepalaSekolah || '198502022008042014'}`, MARGIN_LEFT_MM + 10, sigY + 24);

  const rightSigX = F4_PAPER_HEIGHT_MM - 75;
  doc.text(`Tumijajar, ${new Date().toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })}`, rightSigX, sigY);
  doc.text(`Wali Kelas ${selectedClass}`, rightSigX, sigY + 4);
  doc.setFont('times', 'bold');
  doc.text(formatAcademicTitles(waliKelasName || 'Wali Kelas'), rightSigX, sigY + 20);
  doc.setFont('times', 'normal');
  doc.text(`NIP. ${waliKelasNip || '-'}`, rightSigX, sigY + 24);

  const blobUrl = String(doc.output('bloburl'));
  return { doc, blobUrl };
}

/**
 * 6. LEGER HISTORIS / PANDUAN SISWA
 */
export async function generateHistoricalLegerPDF(
  record: HistoricalLegerImportRecord,
  school: SchoolInfo
): Promise<{ doc: jsPDF; blobUrl: string }> {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: [F4_PAPER_HEIGHT_MM, F4_PAPER_WIDTH_MM],
  });

  const startY = await drawOfficialKop(doc, school, 10, { pageWidth: F4_PAPER_HEIGHT_MM });

  doc.setFont('times', 'bold');
  doc.setFontSize(11);
  doc.text(`LEGER PANDUAN / RIWAYAT AKADEMIK SISWA`, F4_PAPER_HEIGHT_MM / 2, startY + 5, { align: 'center' });
  doc.setFontSize(9);
  doc.setFont('times', 'normal');
  doc.text(
    `ASAL: KELAS ${record.kelasAsal} (TP. ${record.tahunAjaranAsal} - SEMESTER ${record.semesterAsal.toUpperCase()}) | TARGET: ${record.targetKelas || 'SELURUH SISWA SISTEM'}`,
    F4_PAPER_HEIGHT_MM / 2,
    startY + 9,
    { align: 'center' }
  );

  const headRow = [
    'NO',
    'NISN',
    'NAMA SISWA',
    'STATUS MAPPING',
    ...record.subjectsDetected.map((s) => (s.length > 8 ? `${s.substring(0, 6)}..` : s)),
    'TOTAL',
    'RATA',
    'RANK',
  ];

  const bodyRows = record.records.map((r, idx) => [
    idx + 1,
    r.nisn || '-',
    r.nama,
    r.studentId ? `✓ Cocok (${r.kelasSekarang || 'Aktif'})` : 'Belum Terhubung',
    ...record.subjectsDetected.map((s) => r.scores[s] ?? '-'),
    r.totalScore ?? '-',
    r.averageScore ? r.averageScore.toFixed(1) : '-',
    r.rank ? `#${r.rank}` : '-',
  ]);

  autoTable(doc, {
    startY: startY + 13,
    head: [headRow],
    body: bodyRows,
    styles: { font: 'times', fontSize: 6.8, cellPadding: 1.4, halign: 'center' },
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 7 },
      1: { cellWidth: 20 },
      2: { cellWidth: 40, halign: 'left' },
      3: { cellWidth: 25 },
    },
    didDrawPage: (data) => {
      doc.setFontSize(7);
      doc.setFont('times', 'italic');
      doc.text(
        `SiMantri Academic System - Leger Panduan | File: ${record.sourceFileName} | Halaman ${data.pageNumber}`,
        MARGIN_LEFT_MM,
        F4_PAPER_WIDTH_MM - 7
      );
    },
  });

  const blobUrl = String(doc.output('bloburl'));
  return { doc, blobUrl };
}
