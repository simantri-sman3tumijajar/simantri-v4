import * as XLSX from 'xlsx';
import {
  HistoricalLegerImportRecord,
  HistoricalLegerStudentRow,
  Student,
} from '../types';
import { cleanCanonicalText } from './gradeRecapCalculator';
import { isClassMatch } from './classHelper';

export interface ParsedHistoricalLegerSheet {
  sheetName: string;
  kelasAsal: string;
  targetKelas: string;
  tahunAjaranAsal: string;
  semesterAsal: 'Ganjil' | 'Genap';
  detectedSubjects: string[];
  subjectKktps: Record<string, number>;
  records: HistoricalLegerStudentRow[];
  totalStudents: number;
  matchedCount: number;
  selected: boolean;
}

const EXCLUDED_NON_SUBJECT_KEYWORDS = [
  'no',
  'nourut',
  'nomor',
  'nama',
  'namasiswa',
  'namalengkap',
  'namapesertadidik',
  'pesertadidik',
  'jk',
  'lp',
  'kelamin',
  'jeniskelamin',
  'nisn',
  'nis',
  'noinduk',
  'kelas',
  'rombel',
  'ratarata',
  'rata2',
  'rata',
  'average',
  'jumlah',
  'total',
  'sum',
  'peringkat',
  'rank',
  'ranking',
  'ket',
  'keterangan',
  'tuntas',
  'ketidakhadiran',
  'absensi',
  'absen',
  'sakit',
  'ijin',
  'izin',
  'alpha',
  'alpa',
  'ekstrakurikuler',
  'ekskul',
  'senitari',
  'paskibra',
  'futsal',
  'badminton',
  'tataboga',
  'pmr',
  'volly',
  'voli',
  'englishclub',
  'pramuka',
  'rohis',
  'osis',
  'kir',
  'karya',
  'catatan',
  'sikap',
  'predikat',
];

const isExcludedColumnHeader = (rawText: string): boolean => {
  const c = cleanCanonicalText(rawText);
  if (!c) return true;
  if (/^\d+$/.test(c)) return true; // pure numbers like 1, 2, 3
  return EXCLUDED_NON_SUBJECT_KEYWORDS.some((kw) => c === kw || (kw.length >= 5 && c.includes(kw)));
};

const isSummaryFooterRow = (rawName: string): boolean => {
  const lower = rawName.toLowerCase().trim();
  const canon = cleanCanonicalText(rawName);
  if (!lower || !canon) return true;
  if (/^\d+$/.test(canon)) return true;
  const footerPrefixes = [
    'max',
    'min',
    'rata2',
    'ratarata',
    'jumlah',
    'total',
    'lakilaki',
    'perempuan',
    'jumlahsiswa',
    'mengetahui',
    'kepalasekolah',
    'walikelas',
    'nip',
    'tumijajar',
    'keterangan',
  ];
  return footerPrefixes.some((fp) => canon === fp || canon.startsWith(fp));
};

const inferClassFromText = (text: string): string => {
  if (!text) return '';
  const cleaned = text.replace(/^(leger|kelas|kls|sheet|nilai)\s*[:._-]?\s*/i, '').trim();
  const match = cleaned.match(/\b(XII|XI|X|12|11|10)\s*[.\-\s_]?\s*([A-Z0-9]{1,6})?\b/i);
  if (match) {
    const grade = match[1].toUpperCase();
    const suffix = match[2] ? match[2].toUpperCase() : '';
    if (!suffix) return grade;
    if (/^\d+$/.test(suffix)) return `${grade}.${suffix}`;
    return `${grade} ${suffix}`;
  }
  return cleaned;
};

const inferAcademicMetaFromRows = (
  rows: any[][],
  fallbackYear: string,
  fallbackSemester: 'Ganjil' | 'Genap'
): { tahunAjaran: string; semester: 'Ganjil' | 'Genap' } => {
  let tahunAjaran = fallbackYear;
  let semester: 'Ganjil' | 'Genap' = fallbackSemester;

  for (let i = 0; i < Math.min(5, rows.length); i++) {
    const line = (rows[i] || []).map((c) => String(c || '')).join(' ');
    const yearMatch = line.match(/(20\d{2}\s*[\/\-]\s*20\d{2})/);
    if (yearMatch) {
      tahunAjaran = yearMatch[1].replace(/\s+/g, '').replace('-', '/');
    } else {
      const singleYear = line.match(/\b(202[4-9]|203\d)\b/);
      if (singleYear && !tahunAjaran) {
        const y = parseInt(singleYear[1], 10);
        tahunAjaran = `${y}/${y + 1}`;
      }
    }
    if (/genap|semester\s*(ii|2)\b/i.test(line)) {
      semester = 'Genap';
    } else if (/ganjil|gasal|semester\s*(i|1)\b/i.test(line)) {
      semester = 'Ganjil';
    }
  }

  return { tahunAjaran, semester };
};

const expandMergedCellsToMatrix = (ws: XLSX.WorkSheet): any[][] => {
  const rawData: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  const merges = ws['!merges'] || [];

  // Only propagate merges in top header rows (row index <= 10) so multi-row headers stay intact
  merges.forEach((m) => {
    if (m.s.r > 10) return;
    const topLeftVal = rawData[m.s.r]?.[m.s.c];
    if (topLeftVal === undefined || topLeftVal === '') return;
    for (let r = m.s.r; r <= Math.min(m.e.r, rawData.length - 1); r++) {
      if (!rawData[r]) rawData[r] = [];
      for (let c = m.s.c; c <= m.e.c; c++) {
        if (rawData[r][c] === undefined || rawData[r][c] === '') {
          rawData[r][c] = topLeftVal;
        }
      }
    }
  });

  return rawData;
};

export function parseMultiSheetHistoricalLegerWorkbook(params: {
  buffer: ArrayBuffer;
  students: Student[];
  availableClasses: string[];
  defaultTahunAjaran?: string;
  defaultSemester?: 'Ganjil' | 'Genap';
  defaultTargetClass?: string;
}): ParsedHistoricalLegerSheet[] {
  const {
    buffer,
    students,
    availableClasses,
    defaultTahunAjaran = '2025/2026',
    defaultSemester = 'Ganjil',
    defaultTargetClass = 'ALL',
  } = params;

  const wb = XLSX.read(new Uint8Array(buffer), { type: 'array' });
  if (!wb.SheetNames || wb.SheetNames.length === 0) {
    throw new Error('Berkas Excel tidak memiliki lembar kerja (sheet).');
  }

  // Pre-build student lookup indexes: NISN -> NIS -> Canonical Name
  const studentNisnMap = new Map<string, Student>();
  const studentNisMap = new Map<string, Student>();
  const studentNameMap = new Map<string, Student>();

  students.forEach((st) => {
    const cleanNisn = String(st.nisn || '').replace(/\D/g, '');
    if (cleanNisn.length >= 4) studentNisnMap.set(cleanNisn, st);

    const rawNis = String((st as any).nis || st.examParticipantNumber || st.nomorPeserta || '').replace(/\D/g, '');
    if (rawNis.length >= 3) studentNisMap.set(rawNis, st);

    const cName = cleanCanonicalText(st.nama);
    if (cName) studentNameMap.set(cName, st);
  });

  const parsedSheets: ParsedHistoricalLegerSheet[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const matrix = expandMergedCellsToMatrix(ws);
    if (!matrix || matrix.length < 4) continue;

    // 1. Locate top header row containing 'nama'
    let topHeaderIdx = -1;
    for (let r = 0; r < Math.min(12, matrix.length); r++) {
      const row = matrix[r] || [];
      const hasNama = row.some((cell) => {
        const s = String(cell || '').toLowerCase();
        return s.includes('nama siswa') || s.includes('nama peserta') || s === 'nama' || s.includes('nama lengkap');
      });
      if (hasNama) {
        topHeaderIdx = r;
        break;
      }
    }
    if (topHeaderIdx === -1) continue;

    // 2. Detect if this is a 3-row header (like Leger Panduan Nilai Ganjil 2026.xlsx) or 2-row / 1-row
    const r0 = (matrix[topHeaderIdx] || []).map((c) => String(c || '').trim());
    const r1 = (matrix[topHeaderIdx + 1] || []).map((c) => String(c || '').trim());
    const r2 = (matrix[topHeaderIdx + 2] || []).map((c) => String(c || '').trim());

    const hasSubHeaderSakitOrKktp =
      r2.some((c) => /sakit|ijin|izin|alpha|alpa/i.test(c)) ||
      r2.some((c) => {
        const n = Number(c);
        return !isNaN(n) && n >= 55 && n <= 95;
      }) ||
      r1.some((c) => {
        const n = Number(c);
        return !isNaN(n) && n >= 1 && n <= 25;
      });

    const has2RowSubHeader =
      !hasSubHeaderSakitOrKktp &&
      (r1.some((c) => /sakit|ijin|izin|alpha|alpa/i.test(c)) ||
        r1.some((c) => {
          const n = Number(c);
          return !isNaN(n) && n >= 55 && n <= 95;
        }));

    const headerSpan = hasSubHeaderSakitOrKktp ? 3 : has2RowSubHeader ? 2 : 1;
    const dataStartRow = topHeaderIdx + headerSpan;
    const bottomHeaderRow = headerSpan === 3 ? r2 : headerSpan === 2 ? r1 : r0;

    // 3. Classify Columns
    const maxCols = Math.max(r0.length, r1.length, r2.length);
    let noIdx = -1;
    let nameIdx = -1;
    let jkIdx = -1;
    let nisnIdx = -1;
    let nisIdx = -1;
    let sakitIdx = -1;
    let izinIdx = -1;
    let alphaIdx = -1;

    const subjectCols: Array<{ colIndex: number; name: string; kktp?: number }> = [];
    const subjectKktps: Record<string, number> = {};

    for (let c = 0; c < maxCols; c++) {
      const topLabel = r0[c] || '';
      const midLabel = headerSpan >= 2 ? r1[c] || '' : '';
      const botLabel = bottomHeaderRow[c] || '';

      const topC = cleanCanonicalText(topLabel);
      const botC = cleanCanonicalText(botLabel);

      if (noIdx === -1 && (topC === 'no' || topC === 'nourut' || topC === 'nomor')) {
        noIdx = c;
        continue;
      }
      if (nameIdx === -1 && (topC.includes('nama') || botC.includes('nama'))) {
        nameIdx = c;
        continue;
      }
      if (jkIdx === -1 && (topC === 'jk' || topC === 'lp' || topC.includes('kelamin'))) {
        jkIdx = c;
        continue;
      }
      if (nisnIdx === -1 && (topC === 'nisn' || topC.includes('nisn'))) {
        nisnIdx = c;
        continue;
      }
      if (nisIdx === -1 && (topC === 'nis' || topC === 'noinduk')) {
        nisIdx = c;
        continue;
      }
      if (sakitIdx === -1 && (botC === 'sakit' || topC === 'sakit')) {
        sakitIdx = c;
        continue;
      }
      if (izinIdx === -1 && (botC === 'ijin' || botC === 'izin' || topC === 'ijin' || topC === 'izin')) {
        izinIdx = c;
        continue;
      }
      if (alphaIdx === -1 && (botC === 'alpha' || botC === 'alpa' || topC === 'alpha' || topC === 'alpa')) {
        alphaIdx = c;
        continue;
      }

      // Skip Ketidakhadiran / Ekstrakurikuler / summary columns
      if (topC.includes('ketidakhadiran') || topC.includes('ekstrakurikuler') || topC.includes('ekskul')) {
        continue;
      }
      if (isExcludedColumnHeader(topLabel) || (botLabel && isNaN(Number(botLabel)) && isExcludedColumnHeader(botLabel))) {
        continue;
      }

      // Valid Subject Column
      const cleanSubjectName = topLabel || midLabel || botLabel;
      if (cleanSubjectName && !isExcludedColumnHeader(cleanSubjectName)) {
        const kktpCandidate = Number(String(botLabel).replace(',', '.'));
        const kktpVal =
          headerSpan >= 2 && !isNaN(kktpCandidate) && kktpCandidate >= 50 && kktpCandidate <= 98
            ? Math.round(kktpCandidate)
            : undefined;
        subjectCols.push({ colIndex: c, name: cleanSubjectName, kktp: kktpVal });
        if (kktpVal !== undefined) {
          subjectKktps[cleanSubjectName] = kktpVal;
        }
      }
    }

    if (nameIdx === -1 || subjectCols.length === 0) continue;

    // 4. Infer metadata & class name from sheetName / header rows
    const { tahunAjaran, semester } = inferAcademicMetaFromRows(matrix, defaultTahunAjaran, defaultSemester);
    const inferredFromSheet = inferClassFromText(sheetName);
    const inferredFromTitle = inferClassFromText((matrix[1] || []).join(' '));
    const kelasAsal = inferredFromSheet || inferredFromTitle || sheetName;

    // Auto-match targetKelas in system availableClasses
    const matchedSystemClass =
      availableClasses.find((cls) => isClassMatch(cls, kelasAsal)) ||
      (defaultTargetClass !== 'ALL' ? defaultTargetClass : 'ALL');

    // 5. Parse student rows
    const rows: HistoricalLegerStudentRow[] = [];
    for (let r = dataStartRow; r < matrix.length; r++) {
      const row = matrix[r];
      if (!row || !Array.isArray(row)) continue;

      const rawName = String(row[nameIdx] || '').trim();
      if (!rawName || isSummaryFooterRow(rawName)) continue;

      const rawNisn = nisnIdx >= 0 ? String(row[nisnIdx] || '').trim() : '';
      const rawNis = nisIdx >= 0 ? String(row[nisIdx] || '').trim() : '';
      const cleanRowNisn = rawNisn.replace(/\D/g, '');
      const cleanRowNis = rawNis.replace(/\D/g, '');
      const rawJk = jkIdx >= 0 ? String(row[jkIdx] || '').trim().toUpperCase() : 'L';
      const noVal = noIdx >= 0 ? Number(row[noIdx]) : rows.length + 1;

      // Priority student match: NISN -> NIS -> Normalized Name -> Partial Name
      let matchedStudent: Student | undefined;
      let matchType: 'nisn' | 'nis' | 'nama' | 'unmatched' = 'unmatched';

      if (cleanRowNisn.length >= 4 && studentNisnMap.has(cleanRowNisn)) {
        matchedStudent = studentNisnMap.get(cleanRowNisn);
        matchType = 'nisn';
      } else if (cleanRowNis.length >= 3 && studentNisMap.has(cleanRowNis)) {
        matchedStudent = studentNisMap.get(cleanRowNis);
        matchType = 'nis';
      } else {
        const cRaw = cleanCanonicalText(rawName);
        if (cRaw && studentNameMap.has(cRaw)) {
          matchedStudent = studentNameMap.get(cRaw);
          matchType = 'nama';
        } else if (cRaw.length >= 5) {
          matchedStudent = students.find((st) => {
            const cSt = cleanCanonicalText(st.nama);
            return cSt.length >= 5 && (cSt.includes(cRaw) || cRaw.includes(cSt));
          });
          if (matchedStudent) matchType = 'nama';
        }
      }

      const scores: Record<string, number | null> = {};
      let totalScore = 0;
      let countScore = 0;

      subjectCols.forEach(({ colIndex, name }) => {
        const val = row[colIndex];
        if (val === '' || val === null || val === undefined || val === '-') {
          scores[name] = null;
          return;
        }
        const num = typeof val === 'number' ? val : parseFloat(String(val).replace(',', '.'));
        if (!isNaN(num) && num >= 0 && num <= 100) {
          const rounded = Math.round(num);
          scores[name] = rounded;
          totalScore += rounded;
          countScore++;
        } else {
          scores[name] = null;
        }
      });

      const parseIntCell = (idx: number): number | undefined => {
        if (idx < 0) return undefined;
        const n = Number(row[idx]);
        return !isNaN(n) && n >= 0 ? Math.round(n) : undefined;
      };

      const averageScore = countScore > 0 ? totalScore / countScore : undefined;

      const rowObj: HistoricalLegerStudentRow = {
        matchedBy: matchType,
        noUrut: !isNaN(noVal) && noVal > 0 ? noVal : rows.length + 1,
        nama: rawName,
        jenisKelamin: rawJk === 'P' ? 'P' : 'L',
        kelasAsal,
        scores,
      };

      if (matchedStudent?.id) rowObj.studentId = matchedStudent.id;
      if (rawNisn || matchedStudent?.nisn) rowObj.nisn = rawNisn || matchedStudent?.nisn;
      if (rawNis) rowObj.nis = rawNis;
      if (matchedStudent?.kelas) rowObj.kelasSekarang = matchedStudent.kelas;
      if (countScore > 0) rowObj.totalScore = totalScore;
      if (averageScore !== undefined) rowObj.averageScore = averageScore;

      const sVal = parseIntCell(sakitIdx);
      const iVal = parseIntCell(izinIdx);
      const aVal = parseIntCell(alphaIdx);
      if (sVal !== undefined) rowObj.sakit = sVal;
      if (iVal !== undefined) rowObj.izin = iVal;
      if (aVal !== undefined) rowObj.alpha = aVal;

      rows.push(rowObj);
    }

    if (rows.length === 0) continue;

    // Assign ranking
    const sorted = [...rows].sort((a, b) => (b.totalScore || 0) - (a.totalScore || 0));
    sorted.forEach((item, idx) => {
      item.rank = idx + 1;
    });

    const matchedCount = rows.filter((r) => Boolean(r.studentId)).length;

    parsedSheets.push({
      sheetName,
      kelasAsal,
      targetKelas: matchedSystemClass,
      tahunAjaranAsal: tahunAjaran,
      semesterAsal: semester,
      detectedSubjects: subjectCols.map((s) => s.name),
      subjectKktps,
      records: rows,
      totalStudents: rows.length,
      matchedCount,
      selected: true,
    });
  }

  if (parsedSheets.length === 0) {
    throw new Error('Tidak ditemukan tabel leger yang valid pada sheet mana pun dalam file Excel.');
  }

  return parsedSheets;
}

export function buildHistoricalLegerRecordFromParsedSheet(params: {
  parsed: ParsedHistoricalLegerSheet;
  sourceFileName: string;
  importedBy: string;
  tahunAjaranOverride?: string;
  semesterOverride?: 'Ganjil' | 'Genap';
}): HistoricalLegerImportRecord {
  const { parsed, sourceFileName, importedBy, tahunAjaranOverride, semesterOverride } = params;
  const tahunAjaranAsal = tahunAjaranOverride || parsed.tahunAjaranAsal;
  const semesterAsal = semesterOverride || parsed.semesterAsal;
  const safeIdPart = `${parsed.sheetName}_${parsed.kelasAsal}`.replace(/[^a-zA-Z0-9]/g, '_');

  const record: HistoricalLegerImportRecord = {
    id: `hist_leger_${Date.now()}_${safeIdPart}_${Math.random().toString(36).slice(2, 6)}`,
    title: `Leger Panduan ${parsed.kelasAsal} (TP ${tahunAjaranAsal} - ${semesterAsal})`,
    sourceFileName,
    sheetName: parsed.sheetName,
    importedAt: new Date().toISOString(),
    importedBy,
    tahunAjaranAsal,
    semesterAsal,
    kelasAsal: parsed.kelasAsal,
    totalStudentsImported: parsed.totalStudents,
    totalMatchedStudents: parsed.matchedCount,
    subjectsDetected: parsed.detectedSubjects,
    records: parsed.records,
  };

  if (parsed.targetKelas && parsed.targetKelas !== 'ALL') {
    record.targetKelas = parsed.targetKelas;
  }
  if (Object.keys(parsed.subjectKktps).length > 0) {
    record.subjectKktps = parsed.subjectKktps;
  }

  return record;
}
