import ExcelJS from 'exceljs';
import {
  DailyClassAttendance,
  HistoricalLegerImportRecord,
  SchoolInfo,
  Student,
  SubjectGradeRecapSheet,
  SubjectItem,
} from '../types';
import {
  buildCompetencyDescription,
  buildDynamicExportFileName,
  calculateGradeRecapSheetMetrics,
  CompetencyStyleType,
  computeStudentAttendanceSummary,
  DEFAULT_EKSKUL_LIST,
  isKelasX,
} from './gradeRecapCalculator';
import { formatAcademicTitles } from './kktpHelper';

const getColLetter = (colNumber1Based: number): string => {
  let dividend = colNumber1Based;
  let columnName = '';
  while (dividend > 0) {
    const modulo = (dividend - 1) % 26;
    columnName = String.fromCharCode(65 + modulo) + columnName;
    dividend = Math.floor((dividend - modulo) / 26);
  }
  return columnName;
};

const triggerBrowserDownload = async (workbook: ExcelJS.Workbook, fileName: string) => {
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

const THIN_BORDER: Partial<ExcelJS.Border> = { style: 'thin', color: { argb: 'FF334155' } };
const DOUBLE_BORDER: Partial<ExcelJS.Border> = { style: 'double', color: { argb: 'FF0F172A' } };

const ALL_THIN_BORDERS: Partial<ExcelJS.Borders> = {
  top: THIN_BORDER,
  left: THIN_BORDER,
  bottom: THIN_BORDER,
  right: THIN_BORDER,
};

const applyRangeDoubleOuterThinInner = (
  ws: ExcelJS.Worksheet,
  startRow: number,
  endRow: number,
  startCol: number,
  endCol: number
) => {
  for (let r = startRow; r <= endRow; r++) {
    for (let c = startCol; c <= endCol; c++) {
      const cell = ws.getCell(r, c);
      cell.border = {
        top: r === startRow ? DOUBLE_BORDER : THIN_BORDER,
        bottom: r === endRow ? DOUBLE_BORDER : THIN_BORDER,
        left: c === startCol ? DOUBLE_BORDER : THIN_BORDER,
        right: c === endCol ? DOUBLE_BORDER : THIN_BORDER,
      };
    }
  }
};

const makeFill = (argbHex: string): ExcelJS.Fill => ({
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: argbHex },
});

/**
 * 1. TEACHER GRADE 3-SHEET INTEGRATED WORKBOOK (Mengacu Template Nilai Kelas X.1.xlsx)
 *    Sheet 1: REKAPAN NILAI RAPORT (Landscape A4)
 *    Sheet 2: REKAP NILAI (Landscape Legal/F4)
 *    Sheet 3: FINAL NILAI RAPORT (Portrait A4)
 */
export async function exportTeacherGradeWorkbookExcelJS(
  sheet: SubjectGradeRecapSheet,
  school: SchoolInfo,
  options?: {
    activeTabIndex?: 0 | 1 | 2;
    jenisDokumenLabel?: string;
    competencyStyle?: CompetencyStyleType;
  }
): Promise<string> {
  const activeTabIndex = options?.activeTabIndex ?? 0;
  const competencyStyle = options?.competencyStyle ?? 'kurikulum_merdeka';
  const calc = calculateGradeRecapSheetMetrics(sheet);
  const tpCount = calc.activeTPKeys.length;
  const records = sheet.studentRecords || [];
  const startDataRowS1 = 9;
  const lastDataRowS1 = Math.max(startDataRowS1, startDataRowS1 + records.length - 1);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'SiMantri Academic System';
  wb.created = new Date();
  wb.views = [
    {
      x: 0,
      y: 0,
      width: 12000,
      height: 22000,
      firstSheet: 0,
      activeTab: activeTabIndex,
      visibility: 'visible',
    },
  ];

  // ===========================================================================
  // SHEET 1: REKAPAN NILAI RAPORT (Landscape, A4)
  // ===========================================================================
  const ws1 = wb.addWorksheet('REKAPAN NILAI RAPORT', {
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
    },
  });

  // Dynamic Column Index Mapping (matches exact B..W when tpCount === 6)
  const colB = 2; // No
  const colC = 3; // Nama
  const colD = 4; // Kelas
  const firstTpColIdx = 5; // E
  const lastTpColIdx = firstTpColIdx + tpCount - 1; // J when N=6
  const nrhColIdx = lastTpColIdx + 1; // K
  const ptsColIdx = nrhColIdx + 1; // L
  const pasColIdx = ptsColIdx + 1; // M
  const nrsColIdx = pasColIdx + 1; // N
  const absenColIdx = nrsColIdx + 1; // O
  const nilaiAbsenColIdx = absenColIdx + 1; // P
  const naColIdx = nilaiAbsenColIdx + 1; // Q
  const narColIdx = naColIdx + 1; // R
  const dealColIdx = narColIdx + 1; // S
  const katLabelColIdx = dealColIdx + 1; // T
  const katValColIdx = katLabelColIdx + 1; // U
  const spacerColIdx = katValColIdx + 1; // V
  const totalAbsenColIdx = spacerColIdx + 1; // W

  const firstTpCol = getColLetter(firstTpColIdx);
  const lastTpCol = getColLetter(lastTpColIdx);
  const nrhCol = getColLetter(nrhColIdx);
  const ptsCol = getColLetter(ptsColIdx);
  const pasCol = getColLetter(pasColIdx);
  const nrsCol = getColLetter(nrsColIdx);
  const absenCol = getColLetter(absenColIdx);
  const nilaiAbsenCol = getColLetter(nilaiAbsenColIdx);
  const naCol = getColLetter(naColIdx);
  const narCol = getColLetter(narColIdx);
  const dealCol = getColLetter(dealColIdx);
  const katLabelCol = getColLetter(katLabelColIdx);
  const katValCol = getColLetter(katValColIdx);
  const totalAbsenCol = getColLetter(totalAbsenColIdx);

  // Exact Column Widths
  ws1.getColumn(1).width = 2;
  ws1.getColumn(colB).width = 5;
  ws1.getColumn(colC).width = 26.5;
  ws1.getColumn(colD).width = 6;
  for (let c = firstTpColIdx; c <= lastTpColIdx; c++) ws1.getColumn(c).width = 6.2;
  ws1.getColumn(nrhColIdx).width = 7.5;
  ws1.getColumn(ptsColIdx).width = 6;
  ws1.getColumn(pasColIdx).width = 6;
  ws1.getColumn(nrsColIdx).width = 7;
  ws1.getColumn(absenColIdx).width = 8;
  ws1.getColumn(nilaiAbsenColIdx).width = 12.5;
  ws1.getColumn(naColIdx).width = 7;
  ws1.getColumn(narColIdx).width = 8;
  ws1.getColumn(dealColIdx).width = 8.5;
  ws1.getColumn(katLabelColIdx).width = 14.5;
  ws1.getColumn(katValColIdx).width = 8;
  ws1.getColumn(spacerColIdx).width = 2;
  ws1.getColumn(totalAbsenColIdx).width = 11.5;

  // Header & Identity (Rows 1-5)
  ws1.mergeCells(`B1:${narCol}1`);
  ws1.getCell('B1').value = 'REKAPAN NILAI AKHIR';
  ws1.getCell('B1').font = { name: 'Calibri', size: 12, bold: true };
  ws1.getCell('B1').alignment = { horizontal: 'center', vertical: 'middle' };

  ws1.mergeCells(`B2:${narCol}2`);
  ws1.getCell('B2').value = `SEMESTER ${(sheet.semester || 'Ganjil').toUpperCase()} TAHUN AJARAN ${sheet.tahunAjaran || '2025/2026'}`;
  ws1.getCell('B2').font = { name: 'Calibri', size: 11, bold: true };
  ws1.getCell('B2').alignment = { horizontal: 'center', vertical: 'middle' };

  ws1.getRow(1).height = 20;
  ws1.getRow(2).height = 18;

  // Identity row 4 & 5
  ws1.getCell('B4').value = 'MATA PELAJARAN';
  ws1.getCell('B4').font = { name: 'Calibri', size: 10, bold: true };
  ws1.getCell('D4').value = ':';
  ws1.getCell('D4').font = { name: 'Calibri', size: 10, bold: true };
  ws1.mergeCells(`E4:${getColLetter(Math.min(nrhColIdx - 1, 8))}4`);
  ws1.getCell('E4').value = sheet.mataPelajaran || '';
  ws1.getCell('E4').font = { name: 'Calibri', size: 10, bold: true };

  ws1.getCell('B5').value = 'KELAS';
  ws1.getCell('B5').font = { name: 'Calibri', size: 10, bold: true };
  ws1.getCell('D5').value = ':';
  ws1.getCell('D5').font = { name: 'Calibri', size: 10, bold: true };
  ws1.getCell('E5').value = sheet.kelas || '';
  ws1.getCell('E5').font = { name: 'Calibri', size: 10, bold: true };

  ws1.getCell(`${nrhCol}4`).value = 'GURU';
  ws1.getCell(`${nrhCol}4`).font = { name: 'Calibri', size: 10, bold: true };
  ws1.getCell(`${ptsCol}4`).value = ':';
  ws1.getCell(`${ptsCol}4`).font = { name: 'Calibri', size: 10, bold: true };
  ws1.mergeCells(`${nrsCol}4:${narCol}4`);
  ws1.getCell(`${nrsCol}4`).value = formatAcademicTitles(sheet.guruName || '');
  ws1.getCell(`${nrsCol}4`).font = { name: 'Calibri', size: 10, bold: true };

  ws1.getCell(`${nrhCol}5`).value = 'KKTP';
  ws1.getCell(`${nrhCol}5`).font = { name: 'Calibri', size: 10, bold: true };
  ws1.getCell(`${ptsCol}5`).value = ':';
  ws1.getCell(`${ptsCol}5`).font = { name: 'Calibri', size: 10, bold: true };
  ws1.getCell(`${nrsCol}5`).value = Number(sheet.kktp ?? 78);
  ws1.getCell(`${nrsCol}5`).font = { name: 'Calibri', size: 10, bold: true };
  ws1.getCell(`${nrsCol}5`).numFmt = '0';

  // Table Headers (Rows 7-8)
  ws1.getRow(7).height = 20;
  ws1.getRow(8).height = 20;

  ws1.mergeCells('B7:B8');
  ws1.getCell('B7').value = 'No';
  ws1.mergeCells('C7:C8');
  ws1.getCell('C7').value = 'Nama';
  ws1.mergeCells('D7:D8');
  ws1.getCell('D7').value = 'Kelas';

  if (tpCount > 1) {
    ws1.mergeCells(`${firstTpCol}7:${lastTpCol}7`);
  }
  ws1.getCell(`${firstTpCol}7`).value = 'NILAI SUMATIF';
  for (let i = 0; i < tpCount; i++) {
    ws1.getCell(8, firstTpColIdx + i).value = `TP ${i + 1}`;
  }

  ws1.mergeCells(`${nrhCol}7:${nrhCol}8`);
  ws1.getCell(`${nrhCol}7`).value = 'NRH';

  ws1.mergeCells(`${ptsCol}7:${pasCol}7`);
  ws1.getCell(`${ptsCol}7`).value = 'NS';
  ws1.getCell(`${ptsCol}8`).value = 'PTS';
  ws1.getCell(`${pasCol}8`).value = 'PAS';

  ws1.mergeCells(`${nrsCol}7:${nrsCol}8`);
  ws1.getCell(`${nrsCol}7`).value = 'NRS';

  ws1.mergeCells(`${absenCol}7:${absenCol}8`);
  ws1.getCell(`${absenCol}7`).value = 'Jumlah Absen';

  ws1.mergeCells(`${nilaiAbsenCol}7:${nilaiAbsenCol}8`);
  ws1.getCell(`${nilaiAbsenCol}7`).value = 'Nilai Absen Siswa';

  ws1.mergeCells(`${naCol}7:${naCol}8`);
  ws1.getCell(`${naCol}7`).value = 'NA';

  ws1.mergeCells(`${narCol}7:${narCol}8`);
  ws1.getCell(`${narCol}7`).value = 'NAR';

  ws1.mergeCells(`${dealCol}7:${dealCol}8`);
  ws1.getCell(`${dealCol}7`).value = 'NILAI DEAL';

  for (let r = 7; r <= 8; r++) {
    for (let c = colB; c <= dealColIdx; c++) {
      const cell = ws1.getCell(r, c);
      cell.font = { name: 'Calibri', size: 10, bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.fill = makeFill('FFD8D8D8');
      cell.border = ALL_THIN_BORDERS;
    }
  }

  // Total Absen Panel (W8:W9)
  ws1.getCell(`${totalAbsenCol}8`).value = 'Total Absen';
  ws1.getCell(`${totalAbsenCol}8`).font = { name: 'Calibri', size: 10, bold: true };
  ws1.getCell(`${totalAbsenCol}8`).alignment = { horizontal: 'center', vertical: 'middle' };
  ws1.getCell(`${totalAbsenCol}8`).fill = makeFill('FFD8D8D8');
  ws1.getCell(`${totalAbsenCol}8`).border = ALL_THIN_BORDERS;

  ws1.getCell(`${totalAbsenCol}9`).value = calc.totalAbsenPertemuan;
  ws1.getCell(`${totalAbsenCol}9`).font = { name: 'Calibri', size: 10, bold: true };
  ws1.getCell(`${totalAbsenCol}9`).alignment = { horizontal: 'center', vertical: 'middle' };
  ws1.getCell(`${totalAbsenCol}9`).fill = makeFill('FFFFF2CC');
  ws1.getCell(`${totalAbsenCol}9`).border = ALL_THIN_BORDERS;
  ws1.getCell(`${totalAbsenCol}9`).numFmt = '0';

  // Parameter Katrol Panel (T12:U15)
  const katrolLabels: Array<[number, string, number | ExcelJS.CellFormulaValue, string]> = [
    [12, 'MAX', { formula: `MAX(${naCol}9:${naCol}${lastDataRowS1})`, result: Number(calc.maxNa.toFixed(1)) }, '0'],
    [13, 'MIN', { formula: `MIN(${naCol}9:${naCol}${lastDataRowS1})`, result: Number(calc.minNa.toFixed(1)) }, '0'],
    [14, 'KKM', calc.katrolKkm, '0'],
    [15, 'NILAI HARAPAN', calc.katrolNilaiHarapan, '0'],
  ];

  katrolLabels.forEach(([rowNum, label, val, numFmt]) => {
    const lc = ws1.getCell(rowNum, katLabelColIdx);
    const vc = ws1.getCell(rowNum, katValColIdx);
    lc.value = label;
    lc.font = { name: 'Calibri', size: 10, bold: true };
    lc.alignment = { horizontal: 'left', vertical: 'middle' };
    lc.fill = makeFill('FFD8D8D8');
    lc.border = ALL_THIN_BORDERS;

    vc.value = val;
    vc.font = { name: 'Calibri', size: 10, bold: true };
    vc.alignment = { horizontal: 'center', vertical: 'middle' };
    vc.fill = makeFill(rowNum >= 14 ? 'FFFFF2CC' : 'FFEBF1DE');
    vc.border = ALL_THIN_BORDERS;
    vc.numFmt = numFmt;
  });

  // Kelas X Rule Warning Block (T18:U20)
  if (isKelasX(sheet.kelas)) {
    ws1.mergeCells(`${katLabelCol}18:${katValCol}20`);
    const warnCell = ws1.getCell(`${katLabelCol}18`);
    warnCell.value =
      'ATURAN KHUSUS KELAS X:\nNilai akhir 78 & 79 maksimal hanya 3 siswa per kelas. Gunakan kolom NILAI DEAL atau atur KKM/Nilai Harapan.';
    warnCell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF7F1D1D' } };
    warnCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    for (let r = 18; r <= 20; r++) {
      for (let c = katLabelColIdx; c <= katValColIdx; c++) {
        ws1.getCell(r, c).fill = makeFill('FFFFC6C6');
        ws1.getCell(r, c).border = ALL_THIN_BORDERS;
      }
    }
  }

  // Weight fractions
  const totalW = calc.weightTPPercent + calc.weightSemesterPercent + calc.weightAbsenPercent || 100;
  const fracTP = Number((calc.weightTPPercent / totalW).toFixed(4));
  const fracSem = Number((calc.weightSemesterPercent / totalW).toFixed(4));
  const fracAbs = Number((calc.weightAbsenPercent / totalW).toFixed(4));
  const totalWSub = calc.weightPTSPercent + calc.weightPASPercent || 100;

  // Populate Student Rows (Sheet 1)
  records.forEach((rec, idx) => {
    const r = startDataRowS1 + idx;
    const cRow = calc.byStudentId.get(rec.studentId);
    ws1.getRow(r).height = 18;

    const cNo = ws1.getCell(r, colB);
    cNo.value = idx + 1;
    cNo.font = { name: 'Calibri', size: 10 };
    cNo.alignment = { horizontal: 'center', vertical: 'middle' };
    cNo.border = ALL_THIN_BORDERS;

    const cNama = ws1.getCell(r, colC);
    cNama.value = rec.studentName;
    cNama.font = { name: 'Cambria', size: 10 };
    cNama.alignment = { horizontal: 'left', vertical: 'middle' };
    cNama.border = ALL_THIN_BORDERS;

    const cKelas = ws1.getCell(r, colD);
    cKelas.value = rec.kelas || sheet.kelas;
    cKelas.font = { name: 'Calibri', size: 10 };
    cKelas.alignment = { horizontal: 'center', vertical: 'middle' };
    cKelas.border = ALL_THIN_BORDERS;

    // TP 1..N
    for (let ti = 0; ti < tpCount; ti++) {
      const tpKey = `TP-${ti + 1}`;
      const tpCell = ws1.getCell(r, firstTpColIdx + ti);
      const val = rec.tpScores?.[tpKey];
      tpCell.value = typeof val === 'number' && !isNaN(val) ? val : null;
      tpCell.font = { name: 'Calibri', size: 10 };
      tpCell.alignment = { horizontal: 'center', vertical: 'middle' };
      tpCell.border = ALL_THIN_BORDERS;
      tpCell.numFmt = '0';
    }

    // NRH
    const cNrh = ws1.getCell(r, nrhColIdx);
    cNrh.value = {
      formula: `IFERROR(AVERAGE(${firstTpCol}${r}:${lastTpCol}${r}),0)`,
      result: cRow?.nrh !== null && cRow?.nrh !== undefined ? Number(cRow.nrh.toFixed(1)) : 0,
    };
    cNrh.font = { name: 'Calibri', size: 10, bold: true };
    cNrh.alignment = { horizontal: 'center', vertical: 'middle' };
    cNrh.fill = makeFill('FF95B3D7');
    cNrh.border = ALL_THIN_BORDERS;
    cNrh.numFmt = '0.0';

    // PTS & PAS
    const cPts = ws1.getCell(r, ptsColIdx);
    cPts.value = typeof rec.ptsScore === 'number' && !isNaN(rec.ptsScore) ? rec.ptsScore : null;
    cPts.font = { name: 'Calibri', size: 10 };
    cPts.alignment = { horizontal: 'center', vertical: 'middle' };
    cPts.border = ALL_THIN_BORDERS;
    cPts.numFmt = '0';

    const cPas = ws1.getCell(r, pasColIdx);
    cPas.value = typeof rec.pasScore === 'number' && !isNaN(rec.pasScore) ? rec.pasScore : null;
    cPas.font = { name: 'Calibri', size: 10 };
    cPas.alignment = { horizontal: 'center', vertical: 'middle' };
    cPas.border = ALL_THIN_BORDERS;
    cPas.numFmt = '0';

    // NRS
    const nrsFormula =
      calc.weightPTSPercent === 50 && calc.weightPASPercent === 50
        ? `(${ptsCol}${r}+${pasCol}${r})/2`
        : `((${calc.weightPTSPercent}*${ptsCol}${r})+(${calc.weightPASPercent}*${pasCol}${r}))/${totalWSub}`;
    const cNrs = ws1.getCell(r, nrsColIdx);
    cNrs.value = {
      formula: nrsFormula,
      result: cRow?.nrs !== null && cRow?.nrs !== undefined ? Math.round(cRow.nrs) : 0,
    };
    cNrs.font = { name: 'Calibri', size: 10, bold: true };
    cNrs.alignment = { horizontal: 'center', vertical: 'middle' };
    cNrs.fill = makeFill('FFDCE6F1');
    cNrs.border = ALL_THIN_BORDERS;
    cNrs.numFmt = '0';

    // Jumlah Absen
    const cAbs = ws1.getCell(r, absenColIdx);
    const absVal = typeof rec.absenCount === 'number' && !isNaN(rec.absenCount) ? rec.absenCount : null;
    cAbs.value = absVal;
    cAbs.font = { name: 'Calibri', size: 10 };
    cAbs.alignment = { horizontal: 'center', vertical: 'middle' };
    cAbs.border = ALL_THIN_BORDERS;
    cAbs.numFmt = absVal !== null && !Number.isInteger(absVal) ? '0.0' : '0';

    // Nilai Absen Siswa
    const cNilaiAbs = ws1.getCell(r, nilaiAbsenColIdx);
    cNilaiAbs.value = {
      formula: `IFERROR(MIN(100,(${absenCol}${r}/$${totalAbsenCol}$9)*100),0)`,
      result: cRow?.nilaiAbsen !== null && cRow?.nilaiAbsen !== undefined ? Math.round(cRow.nilaiAbsen) : 0,
    };
    cNilaiAbs.font = { name: 'Calibri', size: 10 };
    cNilaiAbs.alignment = { horizontal: 'center', vertical: 'middle' };
    cNilaiAbs.fill = makeFill('FFDCE6F1');
    cNilaiAbs.border = ALL_THIN_BORDERS;
    cNilaiAbs.numFmt = '0';

    // NA
    const cNa = ws1.getCell(r, naColIdx);
    cNa.value = {
      formula: `(${fracTP}*${nrhCol}${r})+(${fracSem}*${nrsCol}${r})+(${fracAbs}*${nilaiAbsenCol}${r})`,
      result: cRow?.na !== null && cRow?.na !== undefined ? Math.round(cRow.na) : 0,
    };
    cNa.font = { name: 'Calibri', size: 10, bold: true };
    cNa.alignment = { horizontal: 'center', vertical: 'middle' };
    cNa.fill = makeFill('FFFDE9D9');
    cNa.border = ALL_THIN_BORDERS;
    cNa.numFmt = '0';

    // NAR
    const narFormula = calc.useKatrol
      ? `IFERROR($${katValCol}$14+((${naCol}${r}-$${katValCol}$13)/($${katValCol}$12-$${katValCol}$13)*($${katValCol}$15-$${katValCol}$14)),$${katValCol}$14)`
      : `ROUND(${naCol}${r},0)`;
    const cNar = ws1.getCell(r, narColIdx);
    cNar.value = {
      formula: narFormula,
      result: cRow?.nar !== null && cRow?.nar !== undefined ? cRow.nar : calc.katrolKkm,
    };
    cNar.font = { name: 'Calibri', size: 10, bold: true };
    cNar.alignment = { horizontal: 'center', vertical: 'middle' };
    cNar.fill = makeFill('FFFCD5B4');
    cNar.border = ALL_THIN_BORDERS;
    cNar.numFmt = '0';

    // NILAI DEAL
    const cDeal = ws1.getCell(r, dealColIdx);
    cDeal.value = typeof rec.nilaiDeal === 'number' && !isNaN(rec.nilaiDeal) ? rec.nilaiDeal : null;
    cDeal.font = { name: 'Calibri', size: 10, bold: true };
    cDeal.alignment = { horizontal: 'center', vertical: 'middle' };
    cDeal.fill = makeFill('FFE2EFDA');
    cDeal.border = ALL_THIN_BORDERS;
    cDeal.numFmt = '0';
  });

  // ===========================================================================
  // SHEET 2: REKAP NILAI (Landscape, Legal/F4)
  // ===========================================================================
  const ws2 = wb.addWorksheet('REKAP NILAI', {
    pageSetup: {
      paperSize: 5, // Legal
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 },
    },
  });

  // Dynamic Column Layout (matches M10:N15 exactly when tpCount === 6!)
  // A: NO, B: NAMA, C..H: TP-1..TP-6, I: NILAI, J: MAX, K: MIN, L: CAPAIAN KOMPETENSI, M: KODE TP, N: DESKRIPSI TP
  const s2ColNo = 1; // A
  const s2ColNama = 2; // B
  const s2FirstTpColIdx = 3; // C
  const s2LastTpColIdx = s2FirstTpColIdx + tpCount - 1; // H when N=6
  const s2NilaiColIdx = s2LastTpColIdx + 1; // I
  const s2MaxColIdx = s2NilaiColIdx + 1; // J
  const s2MinColIdx = s2MaxColIdx + 1; // K
  const s2CpColIdx = s2MinColIdx + 1; // L
  const s2MasterCodeIdx = s2CpColIdx + 1; // M
  const s2MasterDescIdx = s2MasterCodeIdx + 1; // N

  const s2FirstTpCol = getColLetter(s2FirstTpColIdx);
  const s2LastTpCol = getColLetter(s2LastTpColIdx);
  const s2NilaiCol = getColLetter(s2NilaiColIdx);
  const s2MaxCol = getColLetter(s2MaxColIdx);
  const s2MinCol = getColLetter(s2MinColIdx);
  const s2CpCol = getColLetter(s2CpColIdx);
  const s2MasterCodeCol = getColLetter(s2MasterCodeIdx);
  const s2MasterDescCol = getColLetter(s2MasterDescIdx);

  ws2.getColumn(s2ColNo).width = 5;
  ws2.getColumn(s2ColNama).width = 27;
  for (let c = s2FirstTpColIdx; c <= s2LastTpColIdx; c++) ws2.getColumn(c).width = 7;
  ws2.getColumn(s2NilaiColIdx).width = 8;
  ws2.getColumn(s2MaxColIdx).width = 7.5;
  ws2.getColumn(s2MinColIdx).width = 7.5;
  ws2.getColumn(s2CpColIdx).width = 48;
  ws2.getColumn(s2MasterCodeIdx).width = 10;
  ws2.getColumn(s2MasterDescIdx).width = 52;

  // Identity Header Rows 1-6 (Linked cross-sheet to REKAPAN NILAI RAPORT)
  const s2MetaRows: Array<[number, string, string | ExcelJS.CellFormulaValue]> = [
    [1, 'NAMA GURU', { formula: `'REKAPAN NILAI RAPORT'!${nrsCol}4`, result: formatAcademicTitles(sheet.guruName) }],
    [2, 'MATA PELAJARAN', { formula: `'REKAPAN NILAI RAPORT'!E4`, result: sheet.mataPelajaran }],
    [3, 'KELAS', { formula: `'REKAPAN NILAI RAPORT'!E5`, result: sheet.kelas }],
    [4, 'FASE', sheet.fase || (isKelasX(sheet.kelas) ? 'Fase E' : 'Fase F')],
    [5, 'MATERI', sheet.materiText || ''],
    [6, 'CAPAIAN PEMBELAJARAN', sheet.capaianPembelajaranText || ''],
  ];

  s2MetaRows.forEach(([rowNum, label, val]) => {
    ws2.mergeCells(`A${rowNum}:B${rowNum}`);
    ws2.getCell(`A${rowNum}`).value = label;
    ws2.getCell(`A${rowNum}`).font = { name: 'Calibri', size: 10, bold: true };
    ws2.getCell(`A${rowNum}`).alignment = { horizontal: 'left', vertical: 'middle' };

    ws2.mergeCells(`C${rowNum}:${s2CpCol}${rowNum}`);
    ws2.getCell(`C${rowNum}`).value = val;
    ws2.getCell(`C${rowNum}`).font = { name: 'Calibri', size: 10, bold: rowNum <= 4 };
    ws2.getCell(`C${rowNum}`).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    ws2.getRow(rowNum).height = rowNum === 6 ? 28 : 18;
  });

  // Table Headers (Rows 8-9)
  ws2.getRow(8).height = 20;
  ws2.getRow(9).height = 20;

  ws2.mergeCells('A8:A9');
  ws2.getCell('A8').value = 'NO';
  ws2.mergeCells('B8:B9');
  ws2.getCell('B8').value = 'NAMA';
  if (tpCount > 1) {
    ws2.mergeCells(`${s2FirstTpCol}8:${s2LastTpCol}8`);
  }
  ws2.getCell(`${s2FirstTpCol}8`).value = 'PENILAIAN';
  for (let ti = 0; ti < tpCount; ti++) {
    ws2.getCell(9, s2FirstTpColIdx + ti).value = `TP-${ti + 1}`;
  }

  ws2.mergeCells(`${s2NilaiCol}8:${s2NilaiCol}9`);
  ws2.getCell(`${s2NilaiCol}8`).value = 'NILAI';
  ws2.mergeCells(`${s2MaxCol}8:${s2MaxCol}9`);
  ws2.getCell(`${s2MaxCol}8`).value = 'MAX';
  ws2.mergeCells(`${s2MinCol}8:${s2MinCol}9`);
  ws2.getCell(`${s2MinCol}8`).value = 'MIN';
  ws2.mergeCells(`${s2CpCol}8:${s2CpCol}9`);
  ws2.getCell(`${s2CpCol}8`).value = 'CAPAIAN KOMPETENSI';

  for (let r = 8; r <= 9; r++) {
    for (let c = s2ColNo; c <= s2CpColIdx; c++) {
      const cell = ws2.getCell(r, c);
      cell.font = {
        name: 'Calibri',
        size: 10,
        bold: true,
        color: c === s2NilaiColIdx ? { argb: 'FFFFFFFF' } : { argb: 'FF0F172A' },
      };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.fill = makeFill(c === s2NilaiColIdx ? 'FF548DD4' : 'FFEEECE1');
    }
  }

  // Master TP Table Header & Rows (M9:N{9+tpCount}, exactly M10:N15 at 6 TP!)
  ws2.getCell(9, s2MasterCodeIdx).value = 'KODE TP';
  ws2.getCell(9, s2MasterDescIdx).value = 'DESKRIPSI TUJUAN PEMBELAJARAN';
  for (const mc of [s2MasterCodeIdx, s2MasterDescIdx]) {
    const c = ws2.getCell(9, mc);
    c.font = { name: 'Calibri', size: 10, bold: true };
    c.alignment = { horizontal: 'center', vertical: 'middle' };
    c.fill = makeFill('FFEEECE1');
    c.border = ALL_THIN_BORDERS;
  }

  for (let ti = 0; ti < tpCount; ti++) {
    const mRow = 10 + ti;
    const tpCode = `TP-${ti + 1}`;
    const tpDesc =
      sheet.tpConfigs?.find((t) => t.code === tpCode)?.description ||
      sheet.tpConfigs?.[ti]?.description ||
      `tujuan pembelajaran ${ti + 1}`;

    const codeCell = ws2.getCell(mRow, s2MasterCodeIdx);
    codeCell.value = tpCode;
    codeCell.font = { name: 'Calibri', size: 10, bold: true };
    codeCell.alignment = { horizontal: 'center', vertical: 'middle' };
    codeCell.border = ALL_THIN_BORDERS;

    const descCell = ws2.getCell(mRow, s2MasterDescIdx);
    descCell.value = tpDesc;
    descCell.font = { name: 'Calibri', size: 9.5 };
    descCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    descCell.border = ALL_THIN_BORDERS;
  }

  const masterRangeRef = `$${s2MasterCodeCol}$10:$${s2MasterDescCol}$${9 + tpCount}`;
  const startDataRowS2 = 10;
  const lastDataRowS2 = Math.max(startDataRowS2, startDataRowS2 + records.length - 1);

  // Student Data Rows (Sheet 2)
  records.forEach((rec, idx) => {
    const s1Row = startDataRowS1 + idx;
    const r = startDataRowS2 + idx;
    const cRow = calc.byStudentId.get(rec.studentId);
    ws2.getRow(r).height = 65;

    const cNo = ws2.getCell(r, s2ColNo);
    cNo.value = idx + 1;
    cNo.font = { name: 'Calibri', size: 10 };
    cNo.alignment = { horizontal: 'center', vertical: 'middle' };

    const cNama = ws2.getCell(r, s2ColNama);
    cNama.value = {
      formula: `'REKAPAN NILAI RAPORT'!C${s1Row}`,
      result: rec.studentName,
    };
    cNama.font = { name: 'Calibri', size: 10, bold: true };
    cNama.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

    for (let ti = 0; ti < tpCount; ti++) {
      const s1TpCol = getColLetter(firstTpColIdx + ti);
      const tpKey = `TP-${ti + 1}`;
      const tpCell = ws2.getCell(r, s2FirstTpColIdx + ti);
      const cached = rec.tpScores?.[tpKey];
      tpCell.value = {
        formula: `IF('REKAPAN NILAI RAPORT'!${s1TpCol}${s1Row}="","",'REKAPAN NILAI RAPORT'!${s1TpCol}${s1Row})`,
        result: typeof cached === 'number' && !isNaN(cached) ? cached : '',
      };
      tpCell.font = { name: 'Calibri', size: 10 };
      tpCell.alignment = { horizontal: 'center', vertical: 'middle' };
      tpCell.numFmt = '0';
    }

    // NILAI linked to Sheet 1 NILAI DEAL / NAR
    const cNilai = ws2.getCell(r, s2NilaiColIdx);
    cNilai.value = {
      formula: `IF('REKAPAN NILAI RAPORT'!${dealCol}${s1Row}<>"",'REKAPAN NILAI RAPORT'!${dealCol}${s1Row},'REKAPAN NILAI RAPORT'!${narCol}${s1Row})`,
      result: cRow?.nilaiFinal !== null && cRow?.nilaiFinal !== undefined ? cRow.nilaiFinal : calc.katrolKkm,
    };
    cNilai.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cNilai.alignment = { horizontal: 'center', vertical: 'middle' };
    cNilai.fill = makeFill('FF548DD4');
    cNilai.numFmt = '0';

    // MAX & MIN TP formula
    const cMax = ws2.getCell(r, s2MaxColIdx);
    cMax.value = {
      formula: `IF(COUNT(${s2FirstTpCol}${r}:${s2LastTpCol}${r})=0,"",INDEX($${s2FirstTpCol}$9:$${s2LastTpCol}$9,1,MATCH(MAX(${s2FirstTpCol}${r}:${s2LastTpCol}${r}),${s2FirstTpCol}${r}:${s2LastTpCol}${r},0)))`,
      result: cRow?.maxTPCode && cRow.maxTPCode !== '-' ? cRow.maxTPCode : '',
    };
    cMax.font = { name: 'Calibri', size: 10, bold: true };
    cMax.alignment = { horizontal: 'center', vertical: 'middle' };

    const cMin = ws2.getCell(r, s2MinColIdx);
    cMin.value = {
      formula: `IF(COUNT(${s2FirstTpCol}${r}:${s2LastTpCol}${r})=0,"",INDEX($${s2FirstTpCol}$9:$${s2LastTpCol}$9,1,MATCH(MIN(${s2FirstTpCol}${r}:${s2LastTpCol}${r}),${s2FirstTpCol}${r}:${s2LastTpCol}${r},0)))`,
      result: cRow?.minTPCode && cRow.minTPCode !== '-' ? cRow.minTPCode : '',
    };
    cMin.font = { name: 'Calibri', size: 10, bold: true };
    cMin.alignment = { horizontal: 'center', vertical: 'middle' };

    // CAPAIAN KOMPETENSI (VLOOKUP or manual override)
    const cCp = ws2.getCell(r, s2CpColIdx);
    const cachedDesc = buildCompetencyDescription({
      record: rec,
      calcRow: cRow,
      tpConfigs: sheet.tpConfigs || [],
      mataPelajaran: sheet.mataPelajaran,
      kktp: sheet.kktp,
      style: competencyStyle,
    });
    if (rec.manualCompetencyDesc && rec.manualCompetencyDesc.trim().length > 0) {
      cCp.value = rec.manualCompetencyDesc;
    } else {
      cCp.value = {
        formula: `IF(${s2MaxCol}${r}="","",IF(${s2MaxCol}${r}=${s2MinCol}${r},"Menunjukkan penguasaan yang sangat baik dalam "&VLOOKUP(${s2MaxCol}${r},${masterRangeRef},2,FALSE)&".","Menunjukkan penguasaan yang sangat baik dalam "&VLOOKUP(${s2MaxCol}${r},${masterRangeRef},2,FALSE)&", namun perlu peningkatan lebih lanjut dalam "&VLOOKUP(${s2MinCol}${r},${masterRangeRef},2,FALSE)&"."))`,
        result: cachedDesc,
      };
    }
    cCp.font = { name: 'Calibri', size: 9.5 };
    cCp.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  });

  applyRangeDoubleOuterThinInner(ws2, 8, lastDataRowS2, s2ColNo, s2CpColIdx);

  // ===========================================================================
  // SHEET 3: FINAL NILAI RAPORT (Portrait, A4)
  // ===========================================================================
  const ws3 = wb.addWorksheet('FINAL NILAI RAPORT', {
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
    },
  });

  ws3.getColumn(1).width = 6;  // NO
  ws3.getColumn(2).width = 30; // NAMA
  ws3.getColumn(3).width = 14; // NILAI AKHIR
  ws3.getColumn(4).width = 58; // CAPAIAN KOMPETENSI

  ws3.mergeCells('A1:D1');
  ws3.getCell('A1').value = {
    formula: `"NILAI RAPOT PAS KELAS "&UPPER('REKAPAN NILAI RAPORT'!E5)&" SEMESTER ${(sheet.semester || 'Ganjil').toUpperCase()} T.P ${sheet.tahunAjaran || '2025/2026'}"`,
    result: `NILAI RAPOT PAS KELAS ${sheet.kelas.toUpperCase()} SEMESTER ${(sheet.semester || 'Ganjil').toUpperCase()} T.P ${sheet.tahunAjaran}`,
  };
  ws3.getCell('A1').font = { name: 'Calibri', size: 12, bold: true };
  ws3.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };

  ws3.mergeCells('A2:D2');
  ws3.getCell('A2').value = (school.namaSekolah || 'SMAN 3 TUMIJAJAR').toUpperCase();
  ws3.getCell('A2').font = { name: 'Calibri', size: 11, bold: true };
  ws3.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' };

  ws3.getCell('A3').value = 'MAPEL';
  ws3.getCell('A3').font = { name: 'Calibri', size: 10, bold: true };
  ws3.getCell('B3').value = { formula: `'REKAP NILAI'!C2`, result: sheet.mataPelajaran };
  ws3.getCell('B3').font = { name: 'Calibri', size: 10, bold: true };
  ws3.getCell('C3').value = 'FASE';
  ws3.getCell('C3').font = { name: 'Calibri', size: 10, bold: true };
  ws3.getCell('D3').value = { formula: `'REKAP NILAI'!C4`, result: sheet.fase };
  ws3.getCell('D3').font = { name: 'Calibri', size: 10, bold: true };

  ws3.getCell('A4').value = 'GURU';
  ws3.getCell('A4').font = { name: 'Calibri', size: 10, bold: true };
  ws3.getCell('B4').value = { formula: `'REKAP NILAI'!C1`, result: formatAcademicTitles(sheet.guruName) };
  ws3.getCell('B4').font = { name: 'Calibri', size: 10, bold: true };

  // Table Headers Rows 6-7 (#D8D8D8)
  ws3.getRow(6).height = 18;
  ws3.getRow(7).height = 18;
  ws3.mergeCells('A6:A7');
  ws3.getCell('A6').value = 'NO';
  ws3.mergeCells('B6:B7');
  ws3.getCell('B6').value = 'NAMA';
  ws3.mergeCells('C6:C7');
  ws3.getCell('C6').value = 'NILAI AKHIR';
  ws3.mergeCells('D6:D7');
  ws3.getCell('D6').value = 'CAPAIAN KOMPETENSI';

  for (let r = 6; r <= 7; r++) {
    for (let c = 1; c <= 4; c++) {
      const cell = ws3.getCell(r, c);
      cell.font = { name: 'Calibri', size: 10, bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.fill = makeFill('FFD8D8D8');
    }
  }

  const startDataRowS3 = 8;
  const lastDataRowS3 = Math.max(startDataRowS3, startDataRowS3 + records.length - 1);

  records.forEach((rec, idx) => {
    const s2Row = startDataRowS2 + idx;
    const r = startDataRowS3 + idx;
    const cRow = calc.byStudentId.get(rec.studentId);
    ws3.getRow(r).height = 50;

    const cNo = ws3.getCell(r, 1);
    cNo.value = { formula: `'REKAP NILAI'!A${s2Row}`, result: idx + 1 };
    cNo.font = { name: 'Calibri', size: 10 };
    cNo.alignment = { horizontal: 'center', vertical: 'middle' };

    const cNama = ws3.getCell(r, 2);
    cNama.value = { formula: `'REKAP NILAI'!B${s2Row}`, result: rec.studentName };
    cNama.font = { name: 'Calibri', size: 10, bold: true };
    cNama.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

    const cNilai = ws3.getCell(r, 3);
    cNilai.value = {
      formula: `'REKAP NILAI'!${s2NilaiCol}${s2Row}`,
      result: cRow?.nilaiFinal !== null && cRow?.nilaiFinal !== undefined ? cRow.nilaiFinal : calc.katrolKkm,
    };
    cNilai.font = { name: 'Calibri', size: 11, bold: true };
    cNilai.alignment = { horizontal: 'center', vertical: 'middle' };
    cNilai.numFmt = '0';

    const cachedCp = buildCompetencyDescription({
      record: rec,
      calcRow: cRow,
      tpConfigs: sheet.tpConfigs || [],
      mataPelajaran: sheet.mataPelajaran,
      kktp: sheet.kktp,
      style: competencyStyle,
    });
    const cCp = ws3.getCell(r, 4);
    cCp.value = { formula: `'REKAP NILAI'!${s2CpCol}${s2Row}`, result: cachedCp };
    cCp.font = { name: 'Calibri', size: 9.5 };
    cCp.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  });

  applyRangeDoubleOuterThinInner(ws3, 6, lastDataRowS3, 1, 4);

  // Signatures on Sheet 3
  const sigStart = lastDataRowS3 + 2;
  ws3.getCell(sigStart, 2).value = 'Mengetahui,';
  ws3.getCell(sigStart + 1, 2).value = `Kepala ${school.namaSekolah || 'SMAN 3 Tumijajar'}`;
  ws3.getCell(sigStart + 5, 2).value = formatAcademicTitles(school.kepalaSekolah || 'ERLITA YUANI PUTRI, M.Pd.');
  ws3.getCell(sigStart + 5, 2).font = { name: 'Calibri', size: 10, bold: true, underline: true };
  ws3.getCell(sigStart + 6, 2).value = `NIP. ${school.nipKepalaSekolah || '-'}`;

  ws3.getCell(sigStart, 4).value = `Tumijajar, ${sheet.tanggalCetak || 'Desember 2026'}`;
  ws3.getCell(sigStart + 1, 4).value = 'Guru Mata Pelajaran,';
  ws3.getCell(sigStart + 5, 4).value = formatAcademicTitles(sheet.guruName || 'Guru Mata Pelajaran');
  ws3.getCell(sigStart + 5, 4).font = { name: 'Calibri', size: 10, bold: true, underline: true };
  ws3.getCell(sigStart + 6, 4).value = `NIP. ${sheet.guruNip || '-'}`;

  const fileName = buildDynamicExportFileName({
    jenisDokumen: options?.jenisDokumenLabel || 'Rekapan_Nilai_Raport',
    kelas: sheet.kelas,
    mapel: sheet.mataPelajaran,
    semester: sheet.semester,
    tahunAjaran: sheet.tahunAjaran,
    ext: 'xlsx',
  });

  await triggerBrowserDownload(wb, fileName);
  return fileName;
}

/**
 * 2. CLASS LEGER EXCELJS WORKBOOK (Mengacu Template Leger Panduan Nilai Ganjil 2026.xlsx)
 *    - 3-Row Header (Rows 4-6): No. Urut (90deg), Nama Siswa, JK, NISN, NIS,
 *      Subject Cols (Row 4 Nama, Row 5 Index 1..M, Row 6 KKTP),
 *      Rata-Rata, Jumlah, Peringkat, Ketidakhadiran (Sakit, Ijin, Alpha), EKSTRAKURIKULER (8 cabang)
 *    - Live Excel Formulas: AVERAGE, SUM, RANK, MAX, MIN, RATA2, COUNTIF demographics
 */
export async function exportLegerKelasExcelJS(params: {
  school: SchoolInfo;
  selectedClass: string;
  fase: string;
  tahunAjaran: string;
  semester: string;
  waliKelasName?: string;
  waliKelasNip?: string;
  classSubjects: string[];
  subjectObjects: SubjectItem[];
  studentLeger: Array<{
    student: Student;
    subjectScores: Record<string, number | null>;
    total: number;
    avg: number;
    rank: number;
    sakit?: number;
    izin?: number;
    alpha?: number;
    ekskulScores?: Record<string, string>;
  }>;
  dailyAttendances?: DailyClassAttendance[];
}): Promise<string> {
  const {
    school,
    selectedClass,
    fase,
    tahunAjaran,
    semester,
    waliKelasName,
    waliKelasNip,
    classSubjects,
    subjectObjects,
    studentLeger,
    dailyAttendances,
  } = params;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'SiMantri Academic System';
  wb.created = new Date();

  const safeSheetName = selectedClass.replace(/[*?:\\/[\]]/g, '_').slice(0, 31) || 'Leger_Kelas';
  const ws = wb.addWorksheet(safeSheetName, {
    pageSetup: {
      paperSize: 5, // Legal / F4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.35, right: 0.35, top: 0.4, bottom: 0.4, header: 0.15, footer: 0.15 },
    },
  });

  const colNo = 1; // A
  const colNama = 2; // B
  const colJk = 3; // C
  const colNisn = 4; // D
  const colNis = 5; // E
  const firstSubjCol = 6; // F
  const subjCount = Math.max(1, classSubjects.length);
  const lastSubjCol = firstSubjCol + subjCount - 1;

  const colRata = lastSubjCol + 1;
  const colJumlah = colRata + 1;
  const colRank = colJumlah + 1;
  const colSakit = colRank + 1;
  const colIjin = colSakit + 1;
  const colAlpha = colIjin + 1;
  const firstEkskulCol = colAlpha + 1;
  const lastEkskulCol = firstEkskulCol + DEFAULT_EKSKUL_LIST.length - 1;

  const firstSubjLetter = getColLetter(firstSubjCol);
  const lastSubjLetter = getColLetter(lastSubjCol);
  const jumlahLetter = getColLetter(colJumlah);
  const lastTableLetter = getColLetter(lastEkskulCol);

  // Column widths
  ws.getColumn(colNo).width = 4.5;
  ws.getColumn(colNama).width = 28;
  ws.getColumn(colJk).width = 4.5;
  ws.getColumn(colNisn).width = 13.5;
  ws.getColumn(colNis).width = 9.5;
  for (let c = firstSubjCol; c <= lastSubjCol; c++) ws.getColumn(c).width = 6.8;
  ws.getColumn(colRata).width = 8.5;
  ws.getColumn(colJumlah).width = 8.5;
  ws.getColumn(colRank).width = 7.5;
  ws.getColumn(colSakit).width = 5.5;
  ws.getColumn(colIjin).width = 5.5;
  ws.getColumn(colAlpha).width = 5.5;
  for (let c = firstEkskulCol; c <= lastEkskulCol; c++) ws.getColumn(c).width = 9;

  // Title Rows 1-3
  ws.mergeCells(`A1:${lastTableLetter}1`);
  ws.getCell('A1').value = `DAFTAR LEGER NILAI RAPOR PESERTA DIDIK — ${(school.namaSekolah || 'SMAN 3 TUMIJAJAR').toUpperCase()}`;
  ws.getCell('A1').font = { name: 'Times New Roman', size: 12, bold: true };
  ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };

  ws.mergeCells(`A2:${lastTableLetter}2`);
  ws.getCell('A2').value = `KELAS : ${selectedClass} (${fase.toUpperCase()})   |   SEMESTER : ${semester.toUpperCase()}   |   TAHUN AJARAN : ${tahunAjaran}`;
  ws.getCell('A2').font = { name: 'Times New Roman', size: 10.5, bold: true };
  ws.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' };

  ws.getRow(1).height = 20;
  ws.getRow(2).height = 18;
  ws.getRow(3).height = 8;

  // 3-Row Header (Rows 4-6)
  ws.getRow(4).height = 38;
  ws.getRow(5).height = 16;
  ws.getRow(6).height = 18;

  ws.mergeCells('A4:A6');
  ws.getCell('A4').value = 'No. Urut';
  ws.getCell('A4').alignment = { horizontal: 'center', vertical: 'middle', textRotation: 90 };

  ws.mergeCells('B4:B6');
  ws.getCell('B4').value = 'Nama Siswa';
  ws.mergeCells('C4:C6');
  ws.getCell('C4').value = 'JK';
  ws.mergeCells('D4:D6');
  ws.getCell('D4').value = 'NISN';
  ws.mergeCells('E4:E6');
  ws.getCell('E4').value = 'NIS';

  const kktpGradeX = isKelasX(selectedClass);
  const kktpGradeXII = /xii|12/i.test(selectedClass);

  classSubjects.forEach((subjName, idx) => {
    const col = firstSubjCol + idx;
    const sbjObj = subjectObjects.find((s) => s.nama.toLowerCase().trim() === subjName.toLowerCase().trim());
    const kktpVal = kktpGradeX
      ? Number(sbjObj?.kktpX ?? sbjObj?.kktp ?? 78)
      : kktpGradeXII
      ? Number(sbjObj?.kktpXII ?? sbjObj?.kktp ?? 78)
      : Number(sbjObj?.kktpXI ?? sbjObj?.kktp ?? 78);

    ws.getCell(4, col).value = subjName;
    ws.getCell(5, col).value = idx + 1;
    ws.getCell(6, col).value = kktpVal;
  });

  ws.mergeCells(`${getColLetter(colRata)}4:${getColLetter(colRata)}6`);
  ws.getCell(4, colRata).value = 'Rata-Rata';
  ws.mergeCells(`${jumlahLetter}4:${jumlahLetter}6`);
  ws.getCell(4, colJumlah).value = 'Jumlah';
  ws.mergeCells(`${getColLetter(colRank)}4:${getColLetter(colRank)}6`);
  ws.getCell(4, colRank).value = 'Peringkat';

  ws.mergeCells(`${getColLetter(colSakit)}4:${getColLetter(colAlpha)}5`);
  ws.getCell(4, colSakit).value = 'Ketidakhadiran';
  ws.getCell(6, colSakit).value = 'Sakit';
  ws.getCell(6, colIjin).value = 'Ijin';
  ws.getCell(6, colAlpha).value = 'Alpha';

  ws.mergeCells(`${getColLetter(firstEkskulCol)}4:${getColLetter(lastEkskulCol)}5`);
  ws.getCell(4, firstEkskulCol).value = 'EKSTRAKURIKULER';
  DEFAULT_EKSKUL_LIST.forEach((ekskulName, idx) => {
    ws.getCell(6, firstEkskulCol + idx).value = ekskulName;
  });

  for (let r = 4; r <= 6; r++) {
    for (let c = colNo; c <= lastEkskulCol; c++) {
      const cell = ws.getCell(r, c);
      cell.font = { name: 'Times New Roman', size: r === 4 && c >= firstSubjCol && c <= lastSubjCol ? 8.5 : 9.5, bold: true };
      if (!(r === 4 && c === colNo)) {
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      }
      cell.fill = makeFill(r === 6 && c >= firstSubjCol && c <= lastSubjCol ? 'FFFEF3C7' : 'FFE2E8F0');
    }
  }

  const startDataRow = 7;
  const lastStudentRow = Math.max(startDataRow, startDataRow + studentLeger.length - 1);

  studentLeger.forEach((item, idx) => {
    const r = startDataRow + idx;
    ws.getRow(r).height = 18;
    const st = item.student;
    const attSummary = computeStudentAttendanceSummary(st, dailyAttendances, tahunAjaran, semester as 'Ganjil' | 'Genap');
    const sakitVal = item.sakit ?? attSummary.sakit;
    const izinVal = item.izin ?? attSummary.izin;
    const alphaVal = item.alpha ?? attSummary.alpha;

    ws.getCell(r, colNo).value = idx + 1;
    ws.getCell(r, colNo).alignment = { horizontal: 'center', vertical: 'middle' };

    ws.getCell(r, colNama).value = st.nama;
    ws.getCell(r, colNama).font = { name: 'Times New Roman', size: 10, bold: true };
    ws.getCell(r, colNama).alignment = { horizontal: 'left', vertical: 'middle' };

    ws.getCell(r, colJk).value = st.jenisKelamin || 'L';
    ws.getCell(r, colJk).alignment = { horizontal: 'center', vertical: 'middle' };

    ws.getCell(r, colNisn).value = st.nisn || '';
    ws.getCell(r, colNisn).alignment = { horizontal: 'center', vertical: 'middle' };

    ws.getCell(r, colNis).value = (st as any).nis || st.examParticipantNumber || '';
    ws.getCell(r, colNis).alignment = { horizontal: 'center', vertical: 'middle' };

    classSubjects.forEach((subjName, sIdx) => {
      const cell = ws.getCell(r, firstSubjCol + sIdx);
      const val = item.subjectScores[subjName];
      cell.value = typeof val === 'number' && !isNaN(val) ? Math.round(val) : null;
      cell.font = { name: 'Calibri', size: 11 };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.numFmt = '0';
    });

    // Rata-Rata
    const cRata = ws.getCell(r, colRata);
    cRata.value = {
      formula: `IFERROR(AVERAGE(${firstSubjLetter}${r}:${lastSubjLetter}${r}),0)`,
      result: item.avg ? Number(item.avg.toFixed(1)) : 0,
    };
    cRata.font = { name: 'Calibri', size: 11, bold: true };
    cRata.alignment = { horizontal: 'center', vertical: 'middle' };
    cRata.numFmt = '0.0';

    // Jumlah
    const cSum = ws.getCell(r, colJumlah);
    cSum.value = {
      formula: `SUM(${firstSubjLetter}${r}:${lastSubjLetter}${r})`,
      result: item.total || 0,
    };
    cSum.font = { name: 'Calibri', size: 11, bold: true };
    cSum.alignment = { horizontal: 'center', vertical: 'middle' };
    cSum.numFmt = '0';

    // Peringkat
    const cRank = ws.getCell(r, colRank);
    cRank.value = {
      formula: `IF(${jumlahLetter}${r}>0,RANK(${jumlahLetter}${r},$${jumlahLetter}$7:$${jumlahLetter}$${lastStudentRow}),"")`,
      result: item.total > 0 ? item.rank : '',
    };
    cRank.font = { name: 'Calibri', size: 11, bold: true };
    cRank.alignment = { horizontal: 'center', vertical: 'middle' };
    cRank.numFmt = '0';

    // Ketidakhadiran S / I / A
    ws.getCell(r, colSakit).value = sakitVal > 0 ? sakitVal : 0;
    ws.getCell(r, colSakit).font = { name: 'Calibri', size: 11 };
    ws.getCell(r, colSakit).alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getCell(r, colSakit).numFmt = '0';

    ws.getCell(r, colIjin).value = izinVal > 0 ? izinVal : 0;
    ws.getCell(r, colIjin).font = { name: 'Calibri', size: 11 };
    ws.getCell(r, colIjin).alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getCell(r, colIjin).numFmt = '0';

    ws.getCell(r, colAlpha).value = alphaVal > 0 ? alphaVal : 0;
    ws.getCell(r, colAlpha).font = { name: 'Calibri', size: 11 };
    ws.getCell(r, colAlpha).alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getCell(r, colAlpha).numFmt = '0';

    // Ekskul
    DEFAULT_EKSKUL_LIST.forEach((ekName, eIdx) => {
      const cEk = ws.getCell(r, firstEkskulCol + eIdx);
      cEk.value = item.ekskulScores?.[ekName] || '';
      cEk.font = { name: 'Calibri', size: 10 };
      cEk.alignment = { horizontal: 'center', vertical: 'middle' };
    });
  });

  // Bottom Statistics Rows: MAX, MIN, RATA2 over full range 7:{lastStudentRow}
  const maxRow = lastStudentRow + 1;
  const minRow = lastStudentRow + 2;
  const avgRow = lastStudentRow + 3;

  const statRowsMeta: Array<[number, string, 'MAX' | 'MIN' | 'AVERAGE', string]> = [
    [maxRow, 'MAX', 'MAX', 'FFEBF1DE'],
    [minRow, 'MIN', 'MIN', 'FFFDE9D9'],
    [avgRow, 'RATA2', 'AVERAGE', 'FFDCE6F1'],
  ];

  statRowsMeta.forEach(([rNum, label, fnName, fillArgb]) => {
    ws.getRow(rNum).height = 18;
    ws.mergeCells(`A${rNum}:E${rNum}`);
    const lblCell = ws.getCell(rNum, colNo);
    lblCell.value = label;
    lblCell.font = { name: 'Times New Roman', size: 10, bold: true };
    lblCell.alignment = { horizontal: 'center', vertical: 'middle' };
    lblCell.fill = makeFill(fillArgb);

    for (let c = firstSubjCol; c <= colAlpha; c++) {
      if (c === colRank) {
        ws.getCell(rNum, c).fill = makeFill(fillArgb);
        continue;
      }
      const letter = getColLetter(c);
      const cell = ws.getCell(rNum, c);
      cell.value = {
        formula: `IFERROR(${fnName}(${letter}7:${letter}${lastStudentRow}),0)`,
      };
      cell.font = { name: 'Calibri', size: 11, bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = makeFill(fillArgb);
      cell.numFmt = fnName === 'AVERAGE' || c === colRata ? '0.0' : '0';
    }
    for (let c = firstEkskulCol; c <= lastEkskulCol; c++) {
      ws.getCell(rNum, c).fill = makeFill(fillArgb);
    }
  });

  applyRangeDoubleOuterThinInner(ws, 4, avgRow, colNo, lastEkskulCol);

  // Demographic Block & Wali Kelas Signature
  const demoStart = avgRow + 2;
  const countL = studentLeger.filter((s) => (s.student.jenisKelamin || 'L') === 'L').length;
  const countP = studentLeger.filter((s) => s.student.jenisKelamin === 'P').length;

  ws.getCell(demoStart, 2).value = 'Laki-Laki (L)';
  ws.getCell(demoStart, 2).font = { name: 'Times New Roman', size: 10, bold: true };
  ws.getCell(demoStart, 3).value = { formula: `COUNTIF(C7:C${lastStudentRow},"L")`, result: countL };
  ws.getCell(demoStart, 3).alignment = { horizontal: 'center' };
  ws.getCell(demoStart, 3).border = ALL_THIN_BORDERS;

  ws.getCell(demoStart + 1, 2).value = 'Perempuan (P)';
  ws.getCell(demoStart + 1, 2).font = { name: 'Times New Roman', size: 10, bold: true };
  ws.getCell(demoStart + 1, 3).value = { formula: `COUNTIF(C7:C${lastStudentRow},"P")`, result: countP };
  ws.getCell(demoStart + 1, 3).alignment = { horizontal: 'center' };
  ws.getCell(demoStart + 1, 3).border = ALL_THIN_BORDERS;

  ws.getCell(demoStart + 2, 2).value = 'Jumlah Siswa';
  ws.getCell(demoStart + 2, 2).font = { name: 'Times New Roman', size: 10, bold: true };
  ws.getCell(demoStart + 2, 3).value = { formula: `SUM(C${demoStart}:C${demoStart + 1})`, result: countL + countP };
  ws.getCell(demoStart + 2, 3).font = { name: 'Calibri', size: 11, bold: true };
  ws.getCell(demoStart + 2, 3).alignment = { horizontal: 'center' };
  ws.getCell(demoStart + 2, 3).border = ALL_THIN_BORDERS;

  const sigCol = Math.max(firstSubjCol, lastSubjCol - 3);
  ws.getCell(demoStart, sigCol).value = `Tumijajar, ${new Date().toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })}`;
  ws.getCell(demoStart + 1, sigCol).value = `Wali Kelas ${selectedClass},`;
  ws.getCell(demoStart + 5, sigCol).value = formatAcademicTitles(waliKelasName || 'Wali Kelas');
  ws.getCell(demoStart + 5, sigCol).font = { name: 'Times New Roman', size: 10.5, bold: true, underline: true };
  ws.getCell(demoStart + 6, sigCol).value = `NIP. ${waliKelasNip || '-'}`;

  const fileName = buildDynamicExportFileName({
    jenisDokumen: 'Leger_Kelas',
    kelas: selectedClass,
    semester,
    tahunAjaran,
    ext: 'xlsx',
  });

  await triggerBrowserDownload(wb, fileName);
  return fileName;
}

/**
 * 3. HISTORICAL / GUIDE LEGER EXCELJS EXPORT
 */
export async function exportHistoricalLegerExcelJS(
  record: HistoricalLegerImportRecord,
  school: SchoolInfo
): Promise<string> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SiMantri Academic System';
  const ws = wb.addWorksheet((record.sheetName || record.kelasAsal || 'Leger_Panduan').slice(0, 31), {
    pageSetup: { paperSize: 5, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  const subjects = record.subjectsDetected || [];
  const lastColIdx = 5 + subjects.length + 3;
  const lastLetter = getColLetter(lastColIdx);

  ws.mergeCells(`A1:${lastLetter}1`);
  ws.getCell('A1').value = `${record.title} — ${(school.namaSekolah || 'SMAN 3 TUMIJAJAR').toUpperCase()}`;
  ws.getCell('A1').font = { name: 'Times New Roman', size: 12, bold: true };
  ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };

  ws.getColumn(1).width = 5;
  ws.getColumn(2).width = 28;
  ws.getColumn(3).width = 5;
  ws.getColumn(4).width = 14;
  ws.getColumn(5).width = 10;
  for (let i = 0; i < subjects.length; i++) ws.getColumn(6 + i).width = 8;
  ws.getColumn(6 + subjects.length).width = 9;
  ws.getColumn(7 + subjects.length).width = 9;
  ws.getColumn(8 + subjects.length).width = 8;

  const headers = ['No', 'Nama Siswa', 'JK', 'NISN', 'NIS', ...subjects, 'Rata-Rata', 'Jumlah', 'Peringkat'];
  headers.forEach((h, i) => {
    const c = ws.getCell(3, i + 1);
    c.value = h;
    c.font = { name: 'Times New Roman', size: 9.5, bold: true };
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    c.fill = makeFill('FFE2E8F0');
    c.border = ALL_THIN_BORDERS;
  });

  const firstSubjLetter = getColLetter(6);
  const lastSubjLetter = getColLetter(Math.max(6, 5 + subjects.length));
  const avgColIdx = 6 + subjects.length;
  const sumColIdx = 7 + subjects.length;
  const rankColIdx = 8 + subjects.length;
  const sumLetter = getColLetter(sumColIdx);
  const lastRow = 3 + record.records.length;

  record.records.forEach((row, idx) => {
    const r = 4 + idx;
    ws.getCell(r, 1).value = idx + 1;
    ws.getCell(r, 2).value = row.nama;
    ws.getCell(r, 3).value = row.jenisKelamin || 'L';
    ws.getCell(r, 4).value = row.nisn || '';
    ws.getCell(r, 5).value = row.nis || '';
    subjects.forEach((sbj, sIdx) => {
      const val = row.scores[sbj];
      ws.getCell(r, 6 + sIdx).value = typeof val === 'number' ? val : null;
      ws.getCell(r, 6 + sIdx).numFmt = '0';
    });
    if (subjects.length > 0) {
      ws.getCell(r, avgColIdx).value = {
        formula: `IFERROR(AVERAGE(${firstSubjLetter}${r}:${lastSubjLetter}${r}),0)`,
        result: row.averageScore ?? 0,
      };
      ws.getCell(r, avgColIdx).numFmt = '0.0';
      ws.getCell(r, sumColIdx).value = {
        formula: `SUM(${firstSubjLetter}${r}:${lastSubjLetter}${r})`,
        result: row.totalScore ?? 0,
      };
      ws.getCell(r, sumColIdx).numFmt = '0';
      ws.getCell(r, rankColIdx).value = {
        formula: `IF(${sumLetter}${r}>0,RANK(${sumLetter}${r},$${sumLetter}$4:$${sumLetter}$${lastRow}),"")`,
        result: row.rank ?? '',
      };
    }
    for (let c = 1; c <= lastColIdx; c++) {
      ws.getCell(r, c).border = ALL_THIN_BORDERS;
    }
  });

  const fileName = buildDynamicExportFileName({
    jenisDokumen: 'Leger_Panduan_Historis',
    kelas: record.kelasAsal,
    semester: record.semesterAsal,
    tahunAjaran: record.tahunAjaranAsal,
    ext: 'xlsx',
  });
  await triggerBrowserDownload(wb, fileName);
  return fileName;
}

/**
 * 4. ROSTER GRADES EXCELJS EXPORT (StudentGradesRosterView)
 */
export async function exportRosterGradesExcelJS(params: {
  school: SchoolInfo;
  modeLabel: string;
  selectedClass: string;
  selectedSubject: string;
  selectedSemester: string;
  columnKeys: string[];
  columnLabels: Record<string, string>;
  rows: Array<{
    rank: number;
    student: Student;
    scores: Record<string, number | null>;
    totalScore: number;
    averageScore: number;
    tuntas: boolean;
  }>;
  kktpInfo: string;
  signerName: string;
  signerNip?: string;
}): Promise<string> {
  const {
    school,
    modeLabel,
    selectedClass,
    selectedSubject,
    selectedSemester,
    columnKeys,
    columnLabels,
    rows,
    kktpInfo,
    signerName,
    signerNip,
  } = params;

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Daftar Nilai Siswa', {
    pageSetup: { paperSize: 5, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  const firstScoreCol = 7;
  const lastScoreCol = firstScoreCol + Math.max(1, columnKeys.length) - 1;
  const totalCol = lastScoreCol + 1;
  const avgCol = totalCol + 1;
  const statusCol = avgCol + 1;
  const lastLetter = getColLetter(statusCol);

  ws.mergeCells(`A1:${lastLetter}1`);
  ws.getCell('A1').value = `${(school.namaSekolah || 'SMAN 3 TUMIJAJAR').toUpperCase()} — DAFTAR REKAPITULASI NILAI DAN PERINGKAT`;
  ws.getCell('A1').font = { name: 'Times New Roman', size: 12, bold: true };
  ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };

  ws.mergeCells(`A2:${lastLetter}2`);
  ws.getCell('A2').value = `${modeLabel} | ${kktpInfo} | Semester ${selectedSemester} (${school.tahunAjaranAktif || ''})`;
  ws.getCell('A2').font = { name: 'Times New Roman', size: 10, bold: true };
  ws.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' };

  const headers = [
    'RANK',
    'NO. URUT',
    'NISN',
    'NAMA SISWA',
    'KELAS',
    'JK',
    ...columnKeys.map((k) => columnLabels[k] || k),
    'TOTAL NILAI',
    'RATA-RATA',
    'STATUS KKTP',
  ];

  ws.getColumn(1).width = 7;
  ws.getColumn(2).width = 9;
  ws.getColumn(3).width = 15;
  ws.getColumn(4).width = 30;
  ws.getColumn(5).width = 10;
  ws.getColumn(6).width = 6;
  columnKeys.forEach((k, i) => {
    ws.getColumn(firstScoreCol + i).width = Math.max(14, (columnLabels[k] || k).length + 3);
  });
  ws.getColumn(totalCol).width = 13;
  ws.getColumn(avgCol).width = 13;
  ws.getColumn(statusCol).width = 16;

  headers.forEach((h, i) => {
    const c = ws.getCell(4, i + 1);
    c.value = h;
    c.font = { name: 'Calibri', size: 10, bold: true };
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    c.fill = makeFill('FFE2E8F0');
    c.border = ALL_THIN_BORDERS;
  });

  const firstScoreLetter = getColLetter(firstScoreCol);
  const lastScoreLetter = getColLetter(lastScoreCol);

  rows.forEach((row, idx) => {
    const r = 5 + idx;
    ws.getCell(r, 1).value = row.rank;
    ws.getCell(r, 2).value = row.student.noUrut || idx + 1;
    ws.getCell(r, 3).value = row.student.nisn || '-';
    ws.getCell(r, 4).value = row.student.nama;
    ws.getCell(r, 5).value = row.student.kelas;
    ws.getCell(r, 6).value = row.student.jenisKelamin || 'L';

    columnKeys.forEach((k, ci) => {
      const val = row.scores[k];
      ws.getCell(r, firstScoreCol + ci).value = typeof val === 'number' && !isNaN(val) ? val : null;
      ws.getCell(r, firstScoreCol + ci).numFmt = '0';
    });

    if (columnKeys.length > 0) {
      ws.getCell(r, totalCol).value = {
        formula: `SUM(${firstScoreLetter}${r}:${lastScoreLetter}${r})`,
        result: row.totalScore,
      };
      ws.getCell(r, avgCol).value = {
        formula: `IFERROR(AVERAGE(${firstScoreLetter}${r}:${lastScoreLetter}${r}),0)`,
        result: row.averageScore,
      };
      ws.getCell(r, avgCol).numFmt = '0.0';
    } else {
      ws.getCell(r, totalCol).value = row.totalScore;
      ws.getCell(r, avgCol).value = row.averageScore;
    }

    ws.getCell(r, statusCol).value = row.tuntas ? 'Tuntas' : 'Belum Tuntas';

    for (let c = 1; c <= statusCol; c++) {
      ws.getCell(r, c).border = ALL_THIN_BORDERS;
      ws.getCell(r, c).alignment = { horizontal: c === 4 ? 'left' : 'center', vertical: 'middle' };
    }
  });

  const sigStart = 6 + rows.length;
  ws.getCell(sigStart, 4).value = `Kepala ${school.namaSekolah || 'SMAN 3 Tumijajar'}`;
  ws.getCell(sigStart + 4, 4).value = formatAcademicTitles(school.kepalaSekolah || 'ERLITA YUANI PUTRI, M.Pd.');
  ws.getCell(sigStart + 5, 4).value = `NIP. ${school.nipKepalaSekolah || '-'}`;

  ws.getCell(sigStart, totalCol).value = 'Guru Pengampu / Wali Kelas';
  ws.getCell(sigStart + 4, totalCol).value = formatAcademicTitles(signerName);
  ws.getCell(sigStart + 5, totalCol).value = `NIP. ${signerNip || '-'}`;

  const fileName = buildDynamicExportFileName({
    jenisDokumen: 'Daftar_Nilai_Roster',
    kelas: selectedClass,
    mapel: selectedSubject,
    semester: selectedSemester,
    tahunAjaran: school.tahunAjaranAktif,
    ext: 'xlsx',
  });
  await triggerBrowserDownload(wb, fileName);
  return fileName;
}
