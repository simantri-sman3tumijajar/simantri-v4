import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { EssayRubricItem, MCQQuestionItem, ReadingPassage } from '../types';
import { generateTeacherNotesAndTolerance } from './essayTypeDetector';

export interface ParsedExamDocumentResult {
  judul?: string;
  mataPelajaran?: string;
  kelas?: string;
  fase?: 'Fase E' | 'Fase F';
  tahunAjaran?: string;
  semester?: 'Ganjil' | 'Genap';
  petunjukUmum?: string;
  mcqQuestions: MCQQuestionItem[];
  essayRubrik: EssayRubricItem[];
  readingPassages: ReadingPassage[];
  kunciJawabanMaster?: string;
  rawText: string;
  warnings: string[];
  detectedSummary: {
    hasMcq: boolean;
    hasEssay: boolean;
    mcqCount: number;
    mcqWithKeyCount: number;
    essayCount: number;
    essayWithKeyCount: number;
    sourceKind: 'word' | 'excel' | 'text' | 'mixed';
  };
}

export interface ParsedBeritaAcaraResult {
  assessmentType?: 'ASTS' | 'ASAS';
  namaSekolah?: string;
  mataPelajaran?: string;
  kelasRuang?: string;
  hariTanggal?: string;
  waktuPelaksanaan?: string;
  pengawas1?: string;
  nipPengawas1?: string;
  pengawas2?: string;
  nipPengawas2?: string;
  catatanKejadianKhusus?: string;
  daftarSiswaDetail: Array<{
    no: number;
    nama: string;
    nisn: string;
    nomorPeserta: string;
    kelas: string;
    hasSignature: boolean;
    status: 'Hadir' | 'Tidak Hadir';
    keterangan: string;
  }>;
  jumlahPesertaSeharusnya: number;
  jumlahPesertaHadir: number;
  jumlahPesertaTidakHadir: number;
  rawText: string;
}

const VALID_OPTION_KEYS = ['A', 'B', 'C', 'D', 'E'] as const;

function decodeHtmlEntities(text: string): string {
  if (!text) return '';
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?(?:p|div|li|tr|h[1-6])[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function stripInlineTagsKeepText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div)>/gi, '\n')
      .replace(/<(?:p|div)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function isBoldOrUnderlinedOptionHtml(rawHtml: string): boolean {
  const t = rawHtml.trim();
  return (
    /^(?:<(?:strong|b|u)\b[^>]*>\s*)+[\s\S]+(?:<\/(?:strong|b|u)>\s*)+$/i.test(t) ||
    /^(?:[A-Ea-e][\.\)]\s*)?(?:<(?:strong|b|u)\b[^>]*>\s*)+[\s\S]+<\/(?:strong|b|u)>\s*$/i.test(t) ||
    /^<(?:strong|b|u)\b[^>]*>\s*[A-Ea-e][\.\)]/i.test(t)
  );
}

function indexToAlpha(index: number, upper: boolean): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const ch = letters[index % 26] || String(index + 1);
  return upper ? ch.toUpperCase() : ch;
}

/**
 * Converts HTML (including mammoth.convertToHtml output) into clean text lines
 * while preserving <ol>/<li> auto-numbering, HTML <table> rows, and detecting
 * bold/underlined answer key hints inside option lines.
 */
function extractStructuredLinesFromHtml(html: string): {
  lines: string[];
  tableRows: string[][][];
  boldOptionHintsByOrder: Array<{ text: string; isBoldOrUnderlined: boolean }>;
} {
  if (!html) {
    return { lines: [], tableRows: [], boldOptionHintsByOrder: [] };
  }

  const tableRows: string[][][] = [];
  const boldOptionHintsByOrder: Array<{ text: string; isBoldOrUnderlined: boolean }> = [];

  // 1. Extract tables cleanly before flattening
  const tableRegex = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  let tableMatch: RegExpExecArray | null;
  let workingHtml = html;

  const tablePlaceholders: Array<{ token: string; renderedLines: string[] }> = [];
  let tableIdx = 0;

  while ((tableMatch = tableRegex.exec(html)) !== null) {
    const tableContent = tableMatch[1];
    const rows: string[][] = [];
    const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let trMatch: RegExpExecArray | null;
    while ((trMatch = trRegex.exec(tableContent)) !== null) {
      const cells: string[] = [];
      const cellRegex = /<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi;
      let cellMatch: RegExpExecArray | null;
      while ((cellMatch = cellRegex.exec(trMatch[1])) !== null) {
        const cleanCell = stripTags(cellMatch[1]).replace(/\n+/g, ' ').trim();
        cells.push(cleanCell);
      }
      if (cells.some((c) => c.length > 0)) {
        rows.push(cells);
      }
    }
    if (rows.length > 0) {
      tableRows.push(rows);
    }
    const token = `__TBL_PLACEHOLDER_${tableIdx++}__`;
    const renderedLines = rows.map((r) => r.join(' | '));
    tablePlaceholders.push({ token, renderedLines });
    workingHtml = workingHtml.replace(tableMatch[0], `\n<p>${token}</p>\n`);
  }

  // 2. Preserve <ol> & <ul> list numbering (Word auto-numbering!)
  // Process nested lists from innermost to outermost
  const listTokenRegex = /<(ol|ul)([^>]*)>((?:(?!<(?:ol|ul)\b)[\s\S])*?)<\/\1>/gi;
  let pass = 0;
  while (listTokenRegex.test(workingHtml) && pass < 8) {
    pass += 1;
    workingHtml = workingHtml.replace(listTokenRegex, (_, tag: string, attrs: string, inner: string) => {
      const isOrdered = tag.toLowerCase() === 'ol';
      const typeMatch = attrs.match(/type=["']?([aAiI1])["']?/i);
      const listType = typeMatch ? typeMatch[1] : '1';
      const liItems: string[] = [];
      const liRegex = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
      let liMatch: RegExpExecArray | null;
      let counter = 0;
      while ((liMatch = liRegex.exec(inner)) !== null) {
        counter += 1;
        const rawInner = liMatch[1].trim();
        // Split inner sub-paragraphs/breaks so bold detection checks each sub-line individually
        const rawSubChunks = rawInner
          .split(/<\/?(?:p|div)\b[^>]*>|<br\s*\/?>/gi)
          .map((c) => c.trim())
          .filter(Boolean);
        const subLines = rawSubChunks
          .map((rawChunk) => ({
            rawChunk,
            text: stripInlineTagsKeepText(rawChunk),
          }))
          .filter((x) => x.text.length > 0);

        if (subLines.length === 0) continue;

        subLines.forEach((sl) => {
          boldOptionHintsByOrder.push({
            text: sl.text,
            isBoldOrUnderlined: isBoldOrUnderlinedOptionHtml(sl.rawChunk),
          });
        });

        const firstLine = subLines[0].text;
        const firstIsPrefixless = isOrdered && !/^(?:\d{1,3}[\.\)]|[A-Ea-e][\.\)])\s+/.test(firstLine);
        const prefixedFirst = !firstIsPrefixless
          ? firstLine
          : listType === 'a' || listType === 'A'
          ? `${indexToAlpha(counter - 1, true)}. ${firstLine}`
          : `${counter}. ${firstLine}`;

        if (firstIsPrefixless) {
          boldOptionHintsByOrder.push({
            text: prefixedFirst,
            isBoldOrUnderlined: isBoldOrUnderlinedOptionHtml(subLines[0].rawChunk),
          });
        }

        liItems.push(`<p>${prefixedFirst}</p>`);
        for (let si = 1; si < subLines.length; si++) {
          liItems.push(`<p>${subLines[si].rawChunk}</p>`);
        }
      }
      return '\n' + liItems.join('\n') + '\n';
    });
  }

  // 3. Extract paragraph lines and detect bold/underlined option lines
  const lines: string[] = [];
  const blockRegex = /<(?:p|h[1-6]|div)\b[^>]*>([\s\S]*?)<\/(?:p|h[1-6]|div)>/gi;
  let blockMatch: RegExpExecArray | null;
  let matchedAnyBlock = false;

  while ((blockMatch = blockRegex.exec(workingHtml)) !== null) {
    matchedAnyBlock = true;
    const rawBlock = blockMatch[1];
    const cleanText = stripInlineTagsKeepText(rawBlock);
    if (!cleanText) continue;

    // Expand table placeholder if present
    const tblPh = tablePlaceholders.find((tp) => cleanText.includes(tp.token));
    if (tblPh) {
      tblPh.renderedLines.forEach((l) => {
        if (l.trim()) lines.push(l.trim());
      });
      continue;
    }

    const hasBoldWrap = isBoldOrUnderlinedOptionHtml(rawBlock);

    cleanText.split('\n').forEach((subLine) => {
      const trimmed = subLine.trim();
      if (trimmed) {
        lines.push(trimmed);
        boldOptionHintsByOrder.push({ text: trimmed, isBoldOrUnderlined: hasBoldWrap });
      }
    });
  }

  if (!matchedAnyBlock) {
    stripTags(workingHtml)
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .forEach((l) => lines.push(l));
  }

  return { lines, tableRows, boldOptionHintsByOrder };
}

/**
 * Clean RTF text into readable plain text lines.
 */
export function extractTextFromRtf(rtf: string): string {
  if (!rtf) return '';
  let text = rtf
    .replace(/\{\\\*(?:[^{}]|\{[^{}]*\})*\}/g, '') // strip destination groups like fonttbl, colortbl
    .replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object)(?:[^{}]|\{[^{}]*\})*\}/gi, '')
    .replace(/\\par\b|\\line\b/g, '\n')
    .replace(/\\tab\b/g, ' ')
    .replace(/\\u(-?\d+)\??/g, (_, numStr) => {
      let code = Number(numStr);
      if (code < 0) code += 65536;
      return String.fromCharCode(code);
    })
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[a-zA-Z]+-?\d*\s?/g, '')
    .replace(/[{}]/g, '');

  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/[ \t]{2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Best-effort plain text extraction from legacy binary .doc (OLE2 / HTML-saved .doc / MHTML / RTF).
 */
export function extractTextFromLegacyDocBuffer(bytes: Uint8Array): { text: string; html?: string } {
  const utf8Head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, 4096)).trimStart();

  // Check if Word HTML / MHTML saved with .doc extension
  if (
    /^<!doctype\s+html/i.test(utf8Head) ||
    /^<html/i.test(utf8Head) ||
    utf8Head.includes('<w:WordDocument') ||
    utf8Head.includes('Content-Type: text/html')
  ) {
    const fullStr = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const bodyMatch = fullStr.match(/<body[^>]*>([\s\S]*)<\/body>/i);
    const htmlChunk = bodyMatch ? bodyMatch[0] : fullStr;
    const structured = extractStructuredLinesFromHtml(htmlChunk);
    return {
      text: structured.lines.join('\n'),
      html: htmlChunk,
    };
  }

  // Check if RTF saved with .doc extension
  if (utf8Head.startsWith('{\\rtf')) {
    const fullStr = new TextDecoder('latin1').decode(bytes);
    return { text: extractTextFromRtf(fullStr) };
  }

  // Binary OLE2 .doc: extract both UTF-16LE runs and Latin-1/ASCII printable runs
  const extractedRuns: string[] = [];

  // Scan UTF-16LE readable sequences (Word stores modern text in Unicode UTF-16LE)
  let currentUtf16 = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const lo = bytes[i];
    const hi = bytes[i + 1];
    const code = lo | (hi << 8);
    if (
      (code >= 32 && code <= 126) ||
      code === 10 ||
      code === 13 ||
      code === 9 ||
      (code >= 0x00c0 && code <= 0x024f) ||
      (code >= 0x2010 && code <= 0x22ff)
    ) {
      currentUtf16 += code === 13 ? '\n' : String.fromCharCode(code);
    } else {
      if (currentUtf16.trim().length >= 8 && /[a-zA-Z]{2,}/.test(currentUtf16)) {
        extractedRuns.push(currentUtf16.trim());
      }
      currentUtf16 = '';
    }
  }
  if (currentUtf16.trim().length >= 8 && /[a-zA-Z]{2,}/.test(currentUtf16)) {
    extractedRuns.push(currentUtf16.trim());
  }

  // Fallback ASCII/Latin-1 scan for older Word 95/ANSI docs
  if (extractedRuns.join('\n').length < 80) {
    const latinText = new TextDecoder('latin1').decode(bytes);
    const matches = latinText.match(/[A-Za-z0-9][A-Za-z0-9\s.,;:?!()\-\/'"=%+\n]{12,}/g) || [];
    matches.forEach((m) => {
      const cleaned = m.replace(/\r/g, '\n').trim();
      if (cleaned.length >= 12 && !/Microsoft Word|Normal\.dot|Times New Roman|Calibri|Cambria/i.test(cleaned)) {
        extractedRuns.push(cleaned);
      }
    });
  }

  // Deduplicate adjacent identical boilerplate lines
  const filteredLines = extractedRuns
    .join('\n')
    .split(/\r?\n/)
    .map((l) => l.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').trim())
    .filter((l) => {
      if (l.length < 2) return false;
      if (/^(?:Root Entry|WordDocument|1Table|0Table|SummaryInformation|DocumentSummaryInformation|CompObj|MsoDataStore|Microsoft Office Word)$/i.test(l)) {
        return false;
      }
      return true;
    });

  return { text: filteredLines.join('\n') };
}

function normalizeTextLines(rawText: string): string[] {
  return rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter((l) => l.length > 0);
}

function detectMetadata(lines: string[]): {
  judul?: string;
  mataPelajaran?: string;
  kelas?: string;
  fase?: 'Fase E' | 'Fase F';
  tahunAjaran?: string;
  semester?: 'Ganjil' | 'Genap';
  petunjukUmum?: string;
} {
  const headText = lines.slice(0, 35).join('\n');
  const meta: {
    judul?: string;
    mataPelajaran?: string;
    kelas?: string;
    fase?: 'Fase E' | 'Fase F';
    tahunAjaran?: string;
    semester?: 'Ganjil' | 'Genap';
    petunjukUmum?: string;
  } = {};

  const mapelMatch = headText.match(/(?:Mata\s+Pelajaran|Mapel|Bidang\s+Studi)\s*[:=]\s*([^\n|]+)/i);
  if (mapelMatch) {
    meta.mataPelajaran = mapelMatch[1].replace(/\s+(?:Kelas|Fase|Waktu|Hari).*$/i, '').trim();
  }

  const kelasMatch = headText.match(/(?:Kelas\s*\/?\s*(?:Fase|Program|Jurusan)?)\s*[:=]\s*([^\n|]+)/i);
  if (kelasMatch) {
    const rawKelas = kelasMatch[1].replace(/\s+(?:Waktu|Hari|Semester|Tahun).*$/i, '').trim();
    meta.kelas = rawKelas;
    if (/XII|XI|\b11\b|\b12\b|Fase\s*F/i.test(rawKelas)) meta.fase = 'Fase F';
    else if (/\bX\b|\b10\b|Fase\s*E/i.test(rawKelas)) meta.fase = 'Fase E';
  }

  const taMatch = headText.match(/(?:Tahun\s+Ajaran|TP)\s*[:=]?\s*(20\d{2}\s*\/\s*20\d{2})/i);
  if (taMatch) {
    meta.tahunAjaran = taMatch[1].replace(/\s+/g, '');
  }

  const semMatch = headText.match(/(?:Semester)\s*[:=]?\s*(Ganjil|Genap|Gasal)/i);
  if (semMatch) {
    meta.semester = /genap/i.test(semMatch[1]) ? 'Genap' : 'Ganjil';
  }

  const judulLine = lines.slice(0, 10).find((l) =>
    /(?:ASESMEN|UJIAN|PENILAIAN|ULANGAN|SOAL|TRYOUT|SIMULASI|SUMATIF)\s+[A-Z0-9]/i.test(l)
  );
  if (judulLine) meta.judul = judulLine;

  const petunjukLine = lines.slice(0, 40).find((l) => /^(?:Petunjuk\s+Umum|Petunjuk\s+Pengerjaan)\s*[:\-]?/i.test(l));
  if (petunjukLine) {
    meta.petunjukUmum = petunjukLine.replace(/^(?:Petunjuk\s+Umum|Petunjuk\s+Pengerjaan)\s*[:\-]?\s*/i, '').trim() || undefined;
  }

  return meta;
}

function parseAnswerKeyToken(raw: string): { kunci: string; kunciMulti?: string[]; isObj: boolean } {
  const cleaned = raw.trim();
  if (!cleaned) return { kunci: '', isObj: false };

  // Benar / Salah
  if (/^(?:Benar|Salah|B|S)$/i.test(cleaned)) {
    if (/^Benar$/i.test(cleaned)) return { kunci: 'Benar', isObj: true };
    if (/^Salah$/i.test(cleaned)) return { kunci: 'Salah', isObj: true };
  }

  // Single letter A..E (optionally followed by dot/paren/explanation)
  const singleLetterMatch = cleaned.match(/^([A-Ea-e])(?:\s*[\.\)]?\s*(?:\(|$|\s-\s))/);
  if (singleLetterMatch) {
    return { kunci: singleLetterMatch[1].toUpperCase(), isObj: true };
  }

  // Exact single letter
  if (/^[A-Ea-e]$/.test(cleaned)) {
    return { kunci: cleaned.toUpperCase(), isObj: true };
  }

  // Multi letter like "A, C", "A dan D", "A, B, E"
  const multiMatch = cleaned.match(/^([A-Ea-e](?:\s*(?:,|dan|&|;|\+)\s*[A-Ea-e])+)(?:\s|$)/i);
  if (multiMatch) {
    const letters = Array.from(
      new Set(
        (multiMatch[1].match(/[A-Ea-e]/gi) || []).map((c) => c.toUpperCase())
      )
    );
    if (letters.length > 0) {
      return {
        kunci: letters.join(', '),
        kunciMulti: letters,
        isObj: true,
      };
    }
  }

  return { kunci: cleaned, isObj: false };
}

/**
 * Extracts inline options written on one line or split lines, e.g.
 * "A. Satu  B. Dua  C. Tiga  D. Empat  E. Lima"
 */
function splitInlineOptions(line: string): Array<{ letter: string; text: string }> {
  // Require whitespace or start-of-string before A./B./C./D./E. to avoid matching initials inside sentences
  const tokenRegex = /(?:^|\s)([A-Ea-e])[\.\)]\s+/g;
  const matches: Array<{ letter: string; contentStart: number; matchStart: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = tokenRegex.exec(line)) !== null) {
    const letter = m[1].toUpperCase();
    const matchStart = m.index + (m[0].startsWith(' ') ? 1 : 0);
    const contentStart = m.index + m[0].length;
    matches.push({ letter, contentStart, matchStart });
  }

  if (matches.length === 0) return [];
  // Verify first match starts at line start (or very close) and ascending letters (e.g., A then B or C then D)
  if (matches[0].matchStart > 3) return [];
  const validLetters = ['A', 'B', 'C', 'D', 'E'];
  for (let i = 1; i < matches.length; i++) {
    if (validLetters.indexOf(matches[i].letter) <= validLetters.indexOf(matches[i - 1].letter)) {
      return [];
    }
  }

  return matches.map((cur, idx) => {
    const end = idx + 1 < matches.length ? matches[idx + 1].matchStart : line.length;
    return {
      letter: cur.letter,
      text: line.slice(cur.contentStart, end).trim(),
    };
  });
}

function isMainKeySectionHeading(line: string): boolean {
  const clean = line.replace(/^#+\s*/, '').replace(/[:=\-]+$/, '').trim();
  if (clean.length > 90) return false;
  return /^(?:KUNCI\s+JAWABAN(?:\s+(?:DAN\s+PEMBAHASAN|SOAL|PG|ESSAY|URAIAN|PILIHAN\s+GANDA))?|PEMBAHASAN\s+(?:DAN|&)\s+KUNCI\s+JAWABAN|PEDOMAN\s+PENSKORAN(?:\s+DAN\s+KUNCI\s+JAWABAN)?|KUNCI\s+&\s+RUBRIK|ANSWER\s+KEY)$/i.test(
    clean
  );
}

function detectSectionTypeHeader(line: string): 'PG' | 'ESSAY' | null {
  const clean = line.replace(/^#+\s*/, '').trim();
  if (clean.length > 100) return null;

  // PG headers
  if (
    /^(?:(?:BAGIAN|SOAL|KUNCI\s+JAWABAN|A|I|1)?\.?\s*(?:PILIHAN\s+GANDA(?:\s+KOMPLEKS)?|SOAL\s+PILIHAN\s+GANDA|MULTIPLE\s+CHOICE|PG|OBJECTIVE)\b)/i.test(
      clean
    ) &&
    !/essay|uraian|isian/i.test(clean)
  ) {
    return 'PG';
  }

  // Essay headers
  if (
    /^(?:(?:BAGIAN|SOAL|KUNCI\s+JAWABAN|B|C|II|III|2)?\.?\s*(?:ESSAY|ESAI|URAIAN(?:\s+SINGKAT)?|ISIAN(?:\s+SINGKAT)?|SOAL\s+(?:ESSAY|URAIAN)|KUNCI\s+(?:ESSAY|URAIAN)|RUBRIK\s+(?:ESSAY|URAIAN)|JAWABLAH\s+PERTANYAAN(?:\s+DI\s+BAWAH\s+INI|\s+BERIKUT)?))/i.test(
      clean
    )
  ) {
    return 'ESSAY';
  }

  return null;
}

/**
 * Parse a dedicated Answer Key text block & HTML key tables into PG key map and Essay key map.
 */
function parseAnswerKeyBlock(
  keyLines: string[],
  tableRows: string[][][] = []
): {
  pgKeys: Record<number, { kunci: string; kunciMulti?: string[]; pembahasan?: string }>;
  essayKeys: Record<number, { kunciJawaban: string; skorMaks?: number; catatan?: string }>;
} {
  const pgKeys: Record<number, { kunci: string; kunciMulti?: string[]; pembahasan?: string }> = {};
  const essayKeys: Record<number, { kunciJawaban: string; skorMaks?: number; catatan?: string }> = {};

  // 1. Inspect any HTML tables that look like Answer Key grids
  tableRows.forEach((rows) => {
    const flatText = rows.map((r) => r.join(' ')).join(' ');
    const looksLikeKeyTable =
      rows.some((r) => r.some((c) => /^\d{1,3}$/.test(c.trim())) && r.some((c) => /^[A-Ea-e](?:\s*,\s*[A-Ea-e])*$/.test(c.trim()))) ||
      /kunci|jawaban|pedoman|skor/i.test(flatText);

    if (!looksLikeKeyTable) return;

    rows.forEach((cells) => {
      // Multi-column horizontal pairs: | 1 | A | 11 | B | 21 | C |
      for (let i = 0; i + 1 < cells.length; i++) {
        const left = cells[i].trim().replace(/[\.\)]$/, '');
        const right = cells[i + 1].trim();
        if (/^\d{1,3}$/.test(left)) {
          const num = Number(left);
          const parsed = parseAnswerKeyToken(right);
          if (num > 0 && num <= 200) {
            if (parsed.isObj) {
              pgKeys[num] = { kunci: parsed.kunci, kunciMulti: parsed.kunciMulti };
              i += 1;
            } else if (right.length >= 2 && !/^\d{1,3}$/.test(right)) {
              const scoreCell = cells[i + 2] ? Number(cells[i + 2].replace(/[^\d]/g, '')) : undefined;
              essayKeys[num] = {
                kunciJawaban: right,
                skorMaks: scoreCell && scoreCell > 0 && scoreCell <= 100 ? scoreCell : undefined,
              };
              i += 1;
            }
          }
        }
      }
    });
  });

  // 2. Parse line-based answer keys (supports multi-column text rows & multi-line essay keys)
  let currentMode: 'AUTO' | 'PG' | 'ESSAY' = 'AUTO';
  let activeEssayNum: number | null = null;
  let activeEssayText: string[] = [];
  let activeEssayScore: number | undefined;
  let activeMcqNum: number | null = null;

  const flushActiveEssay = () => {
    if (activeEssayNum !== null && activeEssayText.length > 0) {
      const joined = activeEssayText.join('\n').trim();
      if (joined) {
        essayKeys[activeEssayNum] = {
          kunciJawaban: joined,
          skorMaks: activeEssayScore,
        };
      }
    }
    activeEssayNum = null;
    activeEssayText = [];
    activeEssayScore = undefined;
  };

  for (const rawLine of keyLines) {
    const line = rawLine.trim();
    if (!line || isMainKeySectionHeading(line)) continue;

    const sec = detectSectionTypeHeader(line);
    if (sec) {
      flushActiveEssay();
      activeMcqNum = null;
      currentMode = sec;
      continue;
    }

    // Check multi-item single-line PG keys: "1. A   2. C   3. B" or "1) A  11) D"
    const multiPairRegex = /(?:^|\s)(\d{1,3})\s*[\.\):\-]\s*([A-Ea-e](?:\s*(?:,|&|dan)\s*[A-Ea-e])*|Benar|Salah)(?=\s|$|,|;)/gi;
    const multiMatches = Array.from(line.matchAll(multiPairRegex));
    if (multiMatches.length >= 2 && currentMode !== 'ESSAY') {
      flushActiveEssay();
      activeMcqNum = null;
      multiMatches.forEach((m) => {
        const num = Number(m[1]);
        const parsed = parseAnswerKeyToken(m[2]);
        if (num > 0 && num <= 200 && parsed.isObj) {
          pgKeys[num] = { kunci: parsed.kunci, kunciMulti: parsed.kunciMulti };
        }
      });
      continue;
    }

    // Check single numbered entry: "1. A (Pembahasan: ...)" or "1. Jawaban essay panjang..."
    const singleEntryMatch = line.match(/^(?:No\.?\s*)?(\d{1,3})\s*[\.\):\-]\s*(.+)$/i);
    if (singleEntryMatch) {
      const num = Number(singleEntryMatch[1]);
      const rest = singleEntryMatch[2].trim();

      // Check inline score like "(Skor 20)" or "[Skor: 15]"
      const scoreMatch = rest.match(/[\(\[]\s*(?:Skor|Bobot|Nilai)(?:\s+Maks(?:imal)?)?\s*[:=]?\s*(\d{1,3})\s*[\)\]]/i);
      const cleanRest = rest.replace(/[\(\[]\s*(?:Skor|Bobot|Nilai)(?:\s+Maks(?:imal)?)?\s*[:=]?\s*\d{1,3}\s*[\)\]]/gi, '').trim();

      const parsed = parseAnswerKeyToken(cleanRest);
      // Treat as PG key if mode !== ESSAY and token parses cleanly as A-E / Benar / Salah (and not a long sentence starting with 'A ' like 'A. Proses...')
      const startsWithOptionSentence = /^[A-Ea-e]\.\s+\S+\s+\S+\s+\S+/i.test(cleanRest);
      if (currentMode !== 'ESSAY' && parsed.isObj && !startsWithOptionSentence) {
        flushActiveEssay();
        activeMcqNum = num;
        const remainder = cleanRest
          .replace(/^([A-Ea-e](?:\s*(?:,|dan|&|;|\+)\s*[A-Ea-e])*|Benar|Salah)\s*(?:[:.\-\(\[]\s*)?/i, '')
          .replace(/^Pembahasan\s*[:\-]\s*/i, '')
          .trim();
        pgKeys[num] = {
          kunci: parsed.kunci,
          kunciMulti: parsed.kunciMulti,
          pembahasan: remainder || undefined,
        };
      } else {
        flushActiveEssay();
        activeMcqNum = null;
        activeEssayNum = num;
        activeEssayScore = scoreMatch ? Number(scoreMatch[1]) : undefined;
        activeEssayText = [cleanRest.replace(/^(?:Kunci(?:\s+Jawaban)?|Jawaban)\s*[:\-]\s*/i, '').trim()];
      }
      continue;
    }

    // Bare single-letter lines under PG key section
    if (currentMode === 'PG' && /^[A-Ea-e]$/.test(line)) {
      const nextNum = Object.keys(pgKeys).length + 1;
      pgKeys[nextNum] = { kunci: line.toUpperCase() };
      continue;
    }

    // Continuation lines
    if (activeEssayNum !== null) {
      const scoreInline = line.match(/^(?:Skor(?:\s+Maks(?:imal)?)?|Bobot)\s*[:=]\s*(\d{1,3})/i);
      if (scoreInline) {
        activeEssayScore = Number(scoreInline[1]);
      } else {
        activeEssayText.push(line);
      }
    } else if (activeMcqNum !== null && pgKeys[activeMcqNum]) {
      const cleanedPemb = line.replace(/^Pembahasan\s*[:\-]\s*/i, '').trim();
      if (cleanedPemb) {
        pgKeys[activeMcqNum].pembahasan = [pgKeys[activeMcqNum].pembahasan, cleanedPemb].filter(Boolean).join(' ');
      }
    }
  }

  flushActiveEssay();
  return { pgKeys, essayKeys };
}

/**
 * Main deterministic mixed-format exam parser.
 * Extracts metadata, reading passages, PG / BS / PG Kompleks questions,
 * Essay / Uraian questions, and merges inline OR bottom/table Answer Keys automatically.
 */
export function parseExamContentDeterministic(
  rawText: string,
  htmlContent?: string
): ParsedExamDocumentResult {
  const warnings: string[] = [];
  const structuredHtml = htmlContent ? extractStructuredLinesFromHtml(htmlContent) : null;

  // Prefer HTML-structured lines when available & richer (preserves <ol> auto-numbering & tables),
  // otherwise merge rawText cleanly
  const rawLines = normalizeTextLines(rawText);
  const htmlLines = structuredHtml ? structuredHtml.lines : [];
  const lines = htmlLines.length >= Math.max(3, Math.floor(rawLines.length * 0.6)) ? htmlLines : rawLines;

  // Build map of bold/underlined option lines from HTML (handles Word docs where teacher bolded correct choice!)
  const boldOptionHints = structuredHtml?.boldOptionHintsByOrder || [];

  const meta = detectMetadata(lines);

  // Split document into Question Part vs Bottom Answer Key Part
  let mainKeySplitIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (isMainKeySectionHeading(lines[i])) {
      mainKeySplitIdx = i;
      break;
    }
  }

  const questionLines = mainKeySplitIdx >= 0 ? lines.slice(0, mainKeySplitIdx) : lines;
  const answerKeyLines = mainKeySplitIdx >= 0 ? lines.slice(mainKeySplitIdx + 1) : [];

  // Parse answer key section & HTML key tables
  const { pgKeys: bottomPgKeys, essayKeys: bottomEssayKeys } = parseAnswerKeyBlock(
    answerKeyLines,
    structuredHtml?.tableRows || []
  );

  // Also scan if the ENTIRE document is ONLY an Answer Key file (no question stems at all)
  const hasAnyOptionsInDoc = questionLines.some((l) => /^\s*[A-Ea-e][\.\)]\s+/.test(l) || splitInlineOptions(l).length >= 2);
  const hasQuestionVerbs = questionLines.some((l) =>
    /\?$|^(?:Jelaskan|Sebutkan|Analisis|Hitunglah|Perhatikan|Bacalah|Berikut|Manakah|Apa|Mengapa|Bagaimana)/i.test(
      l.replace(/^\d{1,3}[\.\)]\s*/, '')
    )
  );

  // Parse questionLines sequentially into Question Blocks (preserving section PG vs ESSAY and Reading Passages)
  interface RawQuestionBlock {
    nomor: number;
    sectionHint: 'AUTO' | 'PG' | 'ESSAY';
    stemLines: string[];
    options: Partial<Record<'A' | 'B' | 'C' | 'D' | 'E', string>>;
    boldLetters: string[];
    inlineKeyRaw?: string;
    inlinePembahasan?: string;
    inlineSkor?: number;
    inlineToleransi?: string;
    modelSoalHint?: 'PG' | 'BS' | 'PG_KOMPLEKS';
  }

  const blocks: RawQuestionBlock[] = [];
  const readingPassages: ReadingPassage[] = [];

  let currentSection: 'AUTO' | 'PG' | 'ESSAY' = 'AUTO';
  let currentBlock: RawQuestionBlock | null = null;
  let activeOptionLetter: 'A' | 'B' | 'C' | 'D' | 'E' | null = null;
  let inKeyOrPembahasanContinuation = false;

  let activePassage: { nomorAwal: number; nomorAkhir: number; lines: string[]; judul?: string } | null = null;

  const flushBlock = () => {
    if (currentBlock) {
      blocks.push(currentBlock);
      currentBlock = null;
      activeOptionLetter = null;
      inKeyOrPembahasanContinuation = false;
    }
  };

  const flushPassage = () => {
    if (activePassage && activePassage.lines.length > 0) {
      const content = activePassage.lines.join('\n').trim();
      if (content) {
        const related: number[] = [];
        for (let n = activePassage.nomorAwal; n <= activePassage.nomorAkhir; n++) related.push(n);
        readingPassages.push({
          id: `wacana-${activePassage.nomorAwal}-${activePassage.nomorAkhir}-${readingPassages.length + 1}`,
          teks: content,
          konten: content,
          judul: activePassage.judul || `Wacana Soal No. ${activePassage.nomorAwal} s.d. ${activePassage.nomorAkhir}`,
          nomorAwal: activePassage.nomorAwal,
          nomorAkhir: activePassage.nomorAkhir,
          nomorSoalTerkait: related,
        });
      }
    }
    activePassage = null;
  };

  const isBoldLine = (text: string): boolean => {
    return boldOptionHints.some((h) => h.isBoldOrUnderlined && h.text === text);
  };

  for (let i = 0; i < questionLines.length; i++) {
    const line = questionLines[i];

    // Check section type switch (PG vs ESSAY)
    const sec = detectSectionTypeHeader(line);
    if (sec) {
      flushBlock();
      flushPassage();
      currentSection = sec;
      continue;
    }

    // Check reading passage header: "Bacalah teks berikut untuk menjawab soal nomor 1 s.d. 3"
    const wacanaMatch = line.match(
      /(?:Bacalah|Cermati|Perhatikan)\s+(?:teks|wacana|kutipan|paragraf|puisi|dialog|artikel|cerita|data)\s+(?:berikut\s+)?(?:untuk\s+)?(?:menjawab\s+)?soal\s+(?:nomor|no\.?)\s*(\d+)\s*(?:s\.?\/?d\.?|sampai|hingga|-|–)\s*(\d+)/i
    );
    if (wacanaMatch) {
      flushBlock();
      flushPassage();
      activePassage = {
        nomorAwal: Number(wacanaMatch[1]),
        nomorAkhir: Number(wacanaMatch[2]),
        lines: [],
        judul: line,
      };
      continue;
    }

    // Check inline Answer Key inside a question block
    const inlineKeyMatch = line.match(
      /^(?:Kunci(?:\s+Jawaban)?|Jawaban(?:\s+Benar)?|KJ|Answer)\s*[:=\-]\s*(.+)$/i
    );
    if (inlineKeyMatch && currentBlock) {
      activeOptionLetter = null;
      inKeyOrPembahasanContinuation = true;
      const val = inlineKeyMatch[1].trim();
      currentBlock.inlineKeyRaw = [currentBlock.inlineKeyRaw, val].filter(Boolean).join('\n');
      continue;
    }

    // Check inline Rubric / Pembahasan / Skor / Toleransi
    const inlinePembMatch = line.match(/^(?:Pembahasan|Penjelasan|Pedoman\s+Penskoran)\s*[:=\-]\s*(.+)$/i);
    if (inlinePembMatch && currentBlock) {
      activeOptionLetter = null;
      inKeyOrPembahasanContinuation = true;
      currentBlock.inlinePembahasan = [currentBlock.inlinePembahasan, inlinePembMatch[1].trim()]
        .filter(Boolean)
        .join('\n');
      continue;
    }

    const inlineToleransiMatch = line.match(/^(?:Toleransi(?:\s+Jawaban)?|Catatan(?:\s+Guru)?)\s*[:=\-]\s*(.+)$/i);
    if (inlineToleransiMatch && currentBlock) {
      activeOptionLetter = null;
      currentBlock.inlineToleransi = [currentBlock.inlineToleransi, inlineToleransiMatch[1].trim()]
        .filter(Boolean)
        .join(' ');
      continue;
    }

    const inlineSkorMatch = line.match(/^(?:Skor(?:\s+Maks(?:imal)?)?|Bobot(?:\s+Nilai)?)\s*[:=\-]\s*(\d{1,3})/i);
    if (inlineSkorMatch && currentBlock) {
      currentBlock.inlineSkor = Number(inlineSkorMatch[1]);
      continue;
    }

    // Check numbered question start: "1. ...", "1) ...", "No. 1: ...", "1. Teks ... A. ... B. ..."
    // Guard against years like "2026." or scores/numbers inside formulas
    const qStartMatch = line.match(/^(?:No\.?\s*)?(\d{1,3})\s*[\.\)]\s+(.+)$/i);
    if (qStartMatch) {
      const qNum = Number(qStartMatch[1]);
      const rest = qStartMatch[2].trim();

      // Avoid breaking sub-steps inside an essay answer key (e.g., inside "Kunci Jawaban:" multi-step solution)
      const isInsideEssayKey =
        inKeyOrPembahasanContinuation &&
        currentBlock &&
        Object.keys(currentBlock.options).length === 0 &&
        currentSection === 'ESSAY' &&
        qNum <= currentBlock.nomor;

      if (!isInsideEssayKey && qNum >= 1 && qNum <= 250) {
        flushPassage();
        flushBlock();

        // Check if inline options appear on the same first line
        const inlineOpts = splitInlineOptions(rest);
        let stemPart = rest;
        const opts: Partial<Record<'A' | 'B' | 'C' | 'D' | 'E', string>> = {};
        if (inlineOpts.length >= 2) {
          const firstOptIdx = rest.search(/(?:^|\s)[A-Ea-e][\.\)]\s+/);
          if (firstOptIdx > 0) {
            stemPart = rest.slice(0, firstOptIdx).trim();
            inlineOpts.forEach((o) => {
              opts[o.letter as 'A' | 'B' | 'C' | 'D' | 'E'] = o.text;
            });
          }
        }

        // Extract trailing inline score "[Skor: 20]" or "(Skor 15)"
        const trailingScore = stemPart.match(/[\(\[]\s*(?:Skor|Bobot)\s*[:=]?\s*(\d{1,3})\s*[\)\]]\s*$/i);
        let inlineSkor: number | undefined;
        if (trailingScore) {
          inlineSkor = Number(trailingScore[1]);
          stemPart = stemPart.slice(0, trailingScore.index).trim();
        }

        // Extract trailing inline answer key e.g. "(Jawaban: ...)" or "[Kunci: B]"
        let inlineKeyRaw: string | undefined;
        const trailingKey = stemPart.match(
          /[\(\[]\s*(?:Kunci(?:\s+Jawaban)?|Jawaban(?:\s+Benar)?|KJ)\s*[:=\-]\s*([^\)\]]+?)\s*[\)\]]\s*$/i
        );
        if (trailingKey) {
          inlineKeyRaw = trailingKey[1].trim();
          stemPart = stemPart.slice(0, trailingKey.index).trim();
        }

        currentBlock = {
          nomor: qNum,
          sectionHint: currentSection,
          stemLines: stemPart ? [stemPart] : [],
          options: opts,
          boldLetters: [],
          inlineKeyRaw,
          inlineSkor,
        };
        continue;
      }
    }

    // If inside an active reading passage, accumulate lines until first question starts
    if (activePassage && !currentBlock) {
      activePassage.lines.push(line);
      continue;
    }

    // Check option lines inside a question block
    if (currentBlock) {
      // Case 1: Multiple options on the same line: "A. ... B. ... C. ..."
      const inlineOpts = splitInlineOptions(line);
      if (inlineOpts.length >= 2) {
        activeOptionLetter = null;
        inKeyOrPembahasanContinuation = false;
        inlineOpts.forEach((o) => {
          currentBlock!.options[o.letter as 'A' | 'B' | 'C' | 'D' | 'E'] = o.text;
        });
        continue;
      }

      // Case 2: Single option on a line: "A. teks opsi" or "a) teks opsi"
      const singleOptMatch = line.match(/^([A-Ea-e])[\.\)]\s+(.+)$/);
      if (singleOptMatch) {
        const letter = singleOptMatch[1].toUpperCase() as 'A' | 'B' | 'C' | 'D' | 'E';
        let optText = singleOptMatch[2].trim();

        // Detect trailing "(Benar)" / "(Kunci)" marker on an option line
        if (/\((?:Kunci|Benar|Jawaban\s+Benar)\)\s*$/i.test(optText) || /\*$/.test(optText)) {
          optText = optText.replace(/\((?:Kunci|Benar|Jawaban\s+Benar)\)\s*$/i, '').replace(/\*$/, '').trim();
          currentBlock.inlineKeyRaw = letter;
        }

        if (isBoldLine(line)) {
          currentBlock.boldLetters.push(letter);
        }

        currentBlock.options[letter] = optText;
        activeOptionLetter = letter;
        inKeyOrPembahasanContinuation = false;
        continue;
      }

      // Continuation lines
      if (inKeyOrPembahasanContinuation && currentBlock.inlineKeyRaw !== undefined && !currentBlock.inlinePembahasan) {
        currentBlock.inlineKeyRaw += '\n' + line;
      } else if (activeOptionLetter && currentBlock.options[activeOptionLetter]) {
        currentBlock.options[activeOptionLetter] += ' ' + line;
      } else {
        currentBlock.stemLines.push(line);
      }
    }
  }

  flushPassage();
  flushBlock();

  // Handle pure Answer Key documents (e.g., teacher uploaded ONLY "KUNCI JAWABAN")
  if (!hasAnyOptionsInDoc && !hasQuestionVerbs && mainKeySplitIdx >= 0 && blocks.length === 0) {
    // Already parsed into bottomPgKeys and bottomEssayKeys!
  } else if (blocks.length === 0 && lines.length > 0) {
    // Try parsing entire text as an Answer Key sheet
    const fullKeyAttempt = parseAnswerKeyBlock(lines, structuredHtml?.tableRows || []);
    Object.assign(bottomPgKeys, fullKeyAttempt.pgKeys);
    Object.assign(bottomEssayKeys, fullKeyAttempt.essayKeys);
  }

  // Classify each parsed block cleanly into PG (mcqQuestions) or Essay (essayRubrik)
  const mcqQuestions: MCQQuestionItem[] = [];
  const essayRubrik: EssayRubricItem[] = [];

  // Re-number fallback if section restarts caused collisions within the SAME list
  blocks.forEach((b) => {
    const optCount = Object.keys(b.options).length;
    const stem = b.stemLines.join('\n').trim();
    if (!stem && optCount === 0) return;

    const hasInlineEssayKey =
      Boolean(b.inlineKeyRaw) && !parseAnswerKeyToken(b.inlineKeyRaw || '').isObj;
    const isBS =
      optCount === 2 &&
      /benar/i.test(b.options.A || '') &&
      /salah/i.test(b.options.B || '');

    const isMcq =
      b.sectionHint === 'PG' ||
      optCount >= 3 ||
      isBS ||
      (optCount >= 2 && b.sectionHint !== 'ESSAY' && !hasInlineEssayKey);

    if (isMcq) {
      // Determine key from: 1) inline key, 2) bottom PG key map, 3) bold/underlined single option hint
      let resolvedKey = '';
      let resolvedMulti: string[] | undefined;
      let resolvedPemb = b.inlinePembahasan;

      if (b.inlineKeyRaw) {
        const parsedInline = parseAnswerKeyToken(b.inlineKeyRaw);
        if (parsedInline.isObj) {
          resolvedKey = parsedInline.kunci;
          resolvedMulti = parsedInline.kunciMulti;
        }
      }

      if (!resolvedKey && bottomPgKeys[b.nomor]) {
        resolvedKey = bottomPgKeys[b.nomor].kunci;
        resolvedMulti = bottomPgKeys[b.nomor].kunciMulti;
        if (!resolvedPemb) resolvedPemb = bottomPgKeys[b.nomor].pembahasan;
      }

      // Bold/underline heuristic ONLY when exactly 1 option out of 3+ was exclusively bolded/underlined
      if (!resolvedKey && b.boldLetters.length === 1 && optCount >= 3) {
        resolvedKey = b.boldLetters[0];
      }

      const modelSoal: MCQQuestionItem['modelSoal'] = isBS
        ? 'BS'
        : resolvedMulti && resolvedMulti.length > 1
        ? 'PG_KOMPLEKS'
        : 'PG';

      const passage = readingPassages.find(
        (p) => b.nomor >= p.nomorAwal && b.nomor <= p.nomorAkhir
      );

      mcqQuestions.push({
        nomor: b.nomor,
        soal: stem || `Soal Nomor ${b.nomor}`,
        modelSoal,
        pilihan: isBS
          ? {
              A: b.options.A || 'Benar',
              B: b.options.B || 'Salah',
              C: '',
              D: '',
              E: '',
            }
          : {
              A: b.options.A || '',
              B: b.options.B || '',
              C: b.options.C || '',
              D: b.options.D || '',
              E: b.options.E || '',
            },
        kunci: resolvedKey || '',
        kunciMulti: resolvedMulti,
        skor: b.inlineSkor || 2,
        penjelasan: resolvedPemb,
        wacanaId: passage?.id,
      });
    } else {
      // Essay / Uraian
      let keyText = b.inlineKeyRaw?.trim() || '';
      let skorMaks = b.inlineSkor;

      // Match bottom essay keys: try exact nomor first; if Essay section restarted at 1..N while blocks continued (e.g. 41..45), also try relative 1-based essay index
      const relativeEssayIdx = essayRubrik.length + 1;
      const bottomKeyEntry = bottomEssayKeys[b.nomor] || (!keyText ? bottomEssayKeys[relativeEssayIdx] : undefined);

      if (!keyText && bottomKeyEntry) {
        keyText = bottomKeyEntry.kunciJawaban;
        if (!skorMaks && bottomKeyEntry.skorMaks) skorMaks = bottomKeyEntry.skorMaks;
      }

      const teacherNotes = generateTeacherNotesAndTolerance(stem, keyText, skorMaks || 10);

      essayRubrik.push({
        nomor: essayRubrik.length + 1,
        soal: stem,
        kunciJawaban: keyText,
        skorMaks: skorMaks || 10,
        essayType: teacherNotes.essayType,
        catatanKhususGuru: b.inlineToleransi || teacherNotes.catatanKhususGuru,
        toleransiJawaban: b.inlineToleransi || teacherNotes.toleransiJawaban,
        variasiJawabanDiterima: teacherNotes.variasiJawabanDiterima,
        catatanJawaban: b.inlinePembahasan || b.inlineToleransi || teacherNotes.catatanKhususGuru,
      });
    }
  });

  // Apply any remaining bottom PG keys (if uploaded document was Key-Only or had more keys than parsed blocks)
  const isKeyOnlyMcqDoc = mcqQuestions.length === 0 && blocks.length === 0;
  Object.entries(bottomPgKeys)
    .sort(([a], [b]) => Number(a) - Number(b))
    .forEach(([numStr, entry]) => {
      const num = Number(numStr);
      const existing = mcqQuestions.find((q) => q.nomor === num);
      if (existing) {
        if (!existing.kunci) {
          existing.kunci = entry.kunci;
          existing.kunciMulti = entry.kunciMulti;
        }
        if (!existing.penjelasan && entry.pembahasan) {
          existing.penjelasan = entry.pembahasan;
        }
      } else if (isKeyOnlyMcqDoc) {
        // File was purely a PG answer key list
        mcqQuestions.push({
          nomor: num,
          soal: `Soal Nomor ${num}`,
          modelSoal: entry.kunciMulti && entry.kunciMulti.length > 1 ? 'PG_KOMPLEKS' : 'PG',
          pilihan: { A: 'Opsi A', B: 'Opsi B', C: 'Opsi C', D: 'Opsi D', E: 'Opsi E' },
          kunci: entry.kunci,
          kunciMulti: entry.kunciMulti,
          skor: 2,
          penjelasan: entry.pembahasan,
        });
      }
    });

  // Apply any remaining bottom Essay keys if uploaded file was Essay Key-Only
  if (essayRubrik.length === 0 && blocks.length === 0) {
    Object.entries(bottomEssayKeys)
      .sort(([a], [b]) => Number(a) - Number(b))
      .forEach(([numStr, entry]) => {
        const num = Number(numStr);
        const teacherNotes = generateTeacherNotesAndTolerance(`Soal Uraian Nomor ${num}`, entry.kunciJawaban, entry.skorMaks || 10);
        essayRubrik.push({
          nomor: num,
          soal: `Soal Uraian Nomor ${num}`,
          kunciJawaban: entry.kunciJawaban,
          skorMaks: entry.skorMaks || 10,
          essayType: teacherNotes.essayType,
          catatanKhususGuru: teacherNotes.catatanKhususGuru,
          toleransiJawaban: teacherNotes.toleransiJawaban,
          variasiJawabanDiterima: teacherNotes.variasiJawabanDiterima,
          catatanJawaban: teacherNotes.catatanKhususGuru,
        });
      });
  }

  mcqQuestions.sort((a, b) => a.nomor - b.nomor);
  essayRubrik.sort((a, b) => a.nomor - b.nomor);

  // Normalize MCQ numbering cleanly if needed while keeping valid key sequence
  const kunciJawabanMaster = mcqQuestions
    .map((q) => (q.kunci && VALID_OPTION_KEYS.includes(q.kunci as any) ? q.kunci : ''))
    .join('');

  if (mcqQuestions.length === 0 && essayRubrik.length === 0) {
    warnings.push('Tidak ditemukan pola soal bernomor (1., 2., 3...) atau tabel kunci jawaban di dokumen.');
  }

  return {
    ...meta,
    mcqQuestions,
    essayRubrik,
    readingPassages,
    kunciJawabanMaster: kunciJawabanMaster || undefined,
    rawText,
    warnings,
    detectedSummary: {
      hasMcq: mcqQuestions.length > 0,
      hasEssay: essayRubrik.length > 0,
      mcqCount: mcqQuestions.length,
      mcqWithKeyCount: mcqQuestions.filter((q) => Boolean(q.kunci?.trim()) || (q.kunciMulti?.length ?? 0) > 0).length,
      essayCount: essayRubrik.length,
      essayWithKeyCount: essayRubrik.filter((e) => Boolean(e.kunciJawaban?.trim())).length,
      sourceKind: 'word',
    },
  };
}

/**
 * Parses an Excel (.xlsx / .xls / .csv) buffer containing PG questions, Essay questions, and/or Answer Keys.
 */
export function parseExamSpreadsheetBuffer(bytes: Uint8Array): ParsedExamDocumentResult {
  const wb = XLSX.read(bytes, { type: 'array' });
  const mcqQuestions: MCQQuestionItem[] = [];
  const essayRubrik: EssayRubricItem[] = [];
  const rawLines: string[] = [];
  const warnings: string[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    if (!rows || rows.length === 0) continue;

    rawLines.push(`--- Sheet: ${sheetName} ---`);
    rows.forEach((r) => {
      const cleanCells = r.map((c) => String(c ?? '').trim());
      if (cleanCells.some(Boolean)) rawLines.push(cleanCells.join(' | '));
    });

    // Locate header row
    let headerIdx = -1;
    let headerLower: string[] = [];
    for (let i = 0; i < Math.min(10, rows.length); i++) {
      const cells = rows[i].map((c) => String(c ?? '').trim().toLowerCase());
      if (
        cells.some((c) => /^(?:no|nomor|no\.?)$/.test(c) || c.includes('soal') || c.includes('pertanyaan') || c.includes('kunci') || c === 'jawaban')
      ) {
        headerIdx = i;
        headerLower = cells;
        break;
      }
    }

    const findCol = (preds: RegExp[]): number => {
      for (const re of preds) {
        const idx = headerLower.findIndex((h) => re.test(h));
        if (idx >= 0) return idx;
      }
      return -1;
    };

    if (headerIdx >= 0) {
      const colNo = findCol([/^no\.?$/, /^nomor/]);
      const colTipe = findCol([/tipe|jenis|model/]);
      const colSoal = findCol([/soal|pertanyaan|indikator/]);
      const colA = findCol([/^a$|opsi\s*a|pilihan\s*a/]);
      const colB = findCol([/^b$|opsi\s*b|pilihan\s*b/]);
      const colC = findCol([/^c$|opsi\s*c|pilihan\s*c/]);
      const colD = findCol([/^d$|opsi\s*d|pilihan\s*d/]);
      const colE = findCol([/^e$|opsi\s*e|pilihan\s*e/]);
      const colKunci = findCol([/kunci|jawaban/]);
      const colSkor = findCol([/skor|bobot|poin/]);
      const colPembahasan = findCol([/pembahasan|penjelasan|rubrik|catatan|toleransi/]);

      for (let r = headerIdx + 1; r < rows.length; r++) {
        const row = rows[r];
        if (!row || row.every((c) => String(c ?? '').trim() === '')) continue;

        const get = (idx: number) => (idx >= 0 ? String(row[idx] ?? '').trim() : '');
        const num = Number(get(colNo).replace(/[^\d]/g, '')) || (mcqQuestions.length + essayRubrik.length + 1);
        const tipeStr = get(colTipe).toLowerCase();
        const soalStr = get(colSoal);
        const optA = get(colA);
        const optB = get(colB);
        const optC = get(colC);
        const optD = get(colD);
        const optE = get(colE);
        const rawKey = get(colKunci);
        const skorVal = Number(get(colSkor).replace(/[^\d]/g, '')) || undefined;
        const pembStr = get(colPembahasan);

        const parsedKey = parseAnswerKeyToken(rawKey);
        const hasOptions = Boolean(optA || optB || optC || optD || optE);
        const explicitEssay = /essay|esai|uraian/i.test(tipeStr) || /essay|uraian/i.test(sheetName);
        const explicitPG = /pg|pilihan|ganda|bs|benar/i.test(tipeStr);

        if (explicitEssay || (!explicitPG && !hasOptions && !parsedKey.isObj && (soalStr || rawKey))) {
          const notes = generateTeacherNotesAndTolerance(soalStr || `Soal Uraian Nomor ${num}`, rawKey, skorVal || 10);
          essayRubrik.push({
            nomor: essayRubrik.length + 1,
            soal: soalStr || `Soal Uraian Nomor ${num}`,
            kunciJawaban: rawKey,
            skorMaks: skorVal || 10,
            essayType: notes.essayType,
            catatanKhususGuru: pembStr || notes.catatanKhususGuru,
            toleransiJawaban: pembStr || notes.toleransiJawaban,
            variasiJawabanDiterima: notes.variasiJawabanDiterima,
            catatanJawaban: pembStr || notes.catatanKhususGuru,
          });
        } else if (hasOptions || parsedKey.isObj) {
          mcqQuestions.push({
            nomor: num,
            soal: soalStr || `Soal Nomor ${num}`,
            modelSoal:
              parsedKey.kunciMulti && parsedKey.kunciMulti.length > 1
                ? 'PG_KOMPLEKS'
                : /^(?:Benar|Salah)$/i.test(parsedKey.kunci)
                ? 'BS'
                : 'PG',
            pilihan: {
              A: optA || (hasOptions ? '' : 'Opsi A'),
              B: optB || (hasOptions ? '' : 'Opsi B'),
              C: optC || (hasOptions ? '' : 'Opsi C'),
              D: optD || (hasOptions ? '' : 'Opsi D'),
              E: optE || (hasOptions ? '' : 'Opsi E'),
            },
            kunci: parsedKey.isObj ? parsedKey.kunci : '',
            kunciMulti: parsedKey.kunciMulti,
            skor: skorVal || 2,
            penjelasan: pembStr || undefined,
          });
        }
      }
    } else {
      // Headerless table: scan horizontal/vertical key pairs: [1, 'A', 11, 'B'] or [1, 'Jawaban Uraian']
      rows.forEach((row) => {
        for (let i = 0; i + 1 < row.length; i++) {
          const numCell = String(row[i] ?? '').trim().replace(/[\.\)]$/, '');
          const valCell = String(row[i + 1] ?? '').trim();
          if (/^\d{1,3}$/.test(numCell) && valCell) {
            const num = Number(numCell);
            const parsed = parseAnswerKeyToken(valCell);
            if (parsed.isObj) {
              mcqQuestions.push({
                nomor: num,
                soal: `Soal Nomor ${num}`,
                modelSoal: parsed.kunciMulti && parsed.kunciMulti.length > 1 ? 'PG_KOMPLEKS' : 'PG',
                pilihan: { A: 'Opsi A', B: 'Opsi B', C: 'Opsi C', D: 'Opsi D', E: 'Opsi E' },
                kunci: parsed.kunci,
                kunciMulti: parsed.kunciMulti,
                skor: 2,
              });
              i += 1;
            } else if (valCell.length > 5 && !/^\d{1,3}$/.test(valCell)) {
              const notes = generateTeacherNotesAndTolerance(`Soal Uraian Nomor ${num}`, valCell, 10);
              essayRubrik.push({
                nomor: essayRubrik.length + 1,
                soal: `Soal Uraian Nomor ${num}`,
                kunciJawaban: valCell,
                skorMaks: 10,
                essayType: notes.essayType,
                catatanKhususGuru: notes.catatanKhususGuru,
                toleransiJawaban: notes.toleransiJawaban,
                variasiJawabanDiterima: notes.variasiJawabanDiterima,
                catatanJawaban: notes.catatanKhususGuru,
              });
              i += 1;
            }
          }
        }
      });
    }
  }

  mcqQuestions.sort((a, b) => a.nomor - b.nomor);
  essayRubrik.sort((a, b) => a.nomor - b.nomor);

  const rawText = rawLines.join('\n');
  if (mcqQuestions.length === 0 && essayRubrik.length === 0 && rawText) {
    // Final fallback: run text line parser over serialized spreadsheet lines
    const fallback = parseExamContentDeterministic(rawText);
    return {
      ...fallback,
      detectedSummary: { ...fallback.detectedSummary, sourceKind: 'excel' },
    };
  }

  const kunciJawabanMaster = mcqQuestions
    .map((q) => (q.kunci && VALID_OPTION_KEYS.includes(q.kunci as any) ? q.kunci : ''))
    .join('');

  return {
    mcqQuestions,
    essayRubrik,
    readingPassages: [],
    kunciJawabanMaster: kunciJawabanMaster || undefined,
    rawText,
    warnings,
    detectedSummary: {
      hasMcq: mcqQuestions.length > 0,
      hasEssay: essayRubrik.length > 0,
      mcqCount: mcqQuestions.length,
      mcqWithKeyCount: mcqQuestions.filter((q) => Boolean(q.kunci?.trim()) || (q.kunciMulti?.length ?? 0) > 0).length,
      essayCount: essayRubrik.length,
      essayWithKeyCount: essayRubrik.filter((e) => Boolean(e.kunciJawaban?.trim())).length,
      sourceKind: 'excel',
    },
  };
}

/**
 * Browser-friendly wrapper that inspects File extension/magic bytes, extracts raw text / HTML,
 * and returns complete parsed PG + Essay + Answer Keys immediately on the client.
 */
export async function parseExamFileClient(file: File): Promise<{
  isBinaryDocument: boolean;
  needsVisionAiOnly: boolean;
  extractedText: string;
  parsed: ParsedExamDocumentResult | null;
}> {
  const lowerName = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();

  // Image or PDF -> relies on /api/gemini/parse-exam (Vision/PDF OCR)
  if (mime.startsWith('image/') || mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    return {
      isBinaryDocument: false,
      needsVisionAiOnly: true,
      extractedText: '',
      parsed: null,
    };
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  // Check Excel / CSV
  if (
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.xls') ||
    lowerName.endsWith('.csv') ||
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime === 'text/csv'
  ) {
    const parsed = parseExamSpreadsheetBuffer(bytes);
    return {
      isBinaryDocument: true,
      needsVisionAiOnly: false,
      extractedText: parsed.rawText,
      parsed,
    };
  }

  // Check ZIP magic bytes (PK) -> .docx (even if named .doc)
  const isZipDocx = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (lowerName.endsWith('.docx') || mime.includes('wordprocessingml') || isZipDocx) {
    const [htmlRes, rawRes] = await Promise.all([
      mammoth.convertToHtml({ arrayBuffer: buffer }),
      mammoth.extractRawText({ arrayBuffer: buffer }),
    ]);
    const extractedText = (rawRes.value || '').trim() || stripTags(htmlRes.value || '');
    const parsed = parseExamContentDeterministic(extractedText, htmlRes.value);
    return {
      isBinaryDocument: true,
      needsVisionAiOnly: false,
      extractedText: parsed.rawText || extractedText,
      parsed,
    };
  }

  // Legacy .doc or .rtf
  if (lowerName.endsWith('.doc') || lowerName.endsWith('.rtf') || mime.includes('msword') || mime.includes('rtf')) {
    const legacy = extractTextFromLegacyDocBuffer(bytes);
    const parsed = parseExamContentDeterministic(legacy.text, legacy.html);
    return {
      isBinaryDocument: true,
      needsVisionAiOnly: false,
      extractedText: legacy.text,
      parsed,
    };
  }

  // Plain text / Markdown / XML / JSON / HTML fallback
  const decodedText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (lowerName.endsWith('.html') || lowerName.endsWith('.htm')) {
    const structured = extractStructuredLinesFromHtml(decodedText);
    const parsed = parseExamContentDeterministic(structured.lines.join('\n'), decodedText);
    return {
      isBinaryDocument: false,
      needsVisionAiOnly: false,
      extractedText: structured.lines.join('\n'),
      parsed,
    };
  }

  const parsed = parseExamContentDeterministic(decodedText);
  return {
    isBinaryDocument: false,
    needsVisionAiOnly: false,
    extractedText: decodedText,
    parsed: {
      ...parsed,
      detectedSummary: { ...parsed.detectedSummary, sourceKind: 'text' },
    },
  };
}

function decodeBase64ToBytes(cleanB64: string): Uint8Array {
  if (typeof globalThis !== 'undefined' && typeof (globalThis as any).Buffer !== 'undefined') {
    const nodeBuf = (globalThis as any).Buffer.from(cleanB64, 'base64');
    return new Uint8Array(nodeBuf.buffer, nodeBuf.byteOffset, nodeBuf.byteLength);
  }
  const binary = atob(cleanB64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Server/shared helper: extracts plain text + deterministic exam items from base64 Office/Text files.
 * Prevents ever forwarding raw .docx/.doc/.xlsx binary data to Gemini inlineData.
 */
export async function extractOfficeOrTextFromBase64(
  base64Data: string,
  mimeType = '',
  fileName = ''
): Promise<{
  handledAsDocumentText: boolean;
  extractedText: string;
  htmlContent?: string;
  deterministicResult?: ParsedExamDocumentResult;
}> {
  if (!base64Data) {
    return { handledAsDocumentText: false, extractedText: '' };
  }
  const cleanB64 = base64Data.replace(/^data:[^;]+;base64,/, '');
  const lowerMime = (mimeType || '').toLowerCase();
  const lowerName = (fileName || '').toLowerCase();

  // Check if image or PDF -> let Gemini Vision/Document process natively
  if (lowerMime.startsWith('image/') || lowerMime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    return { handledAsDocumentText: false, extractedText: '' };
  }

  const bytes = decodeBase64ToBytes(cleanB64);
  const isZipDocx = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;

  if (
    lowerMime.includes('spreadsheet') ||
    lowerMime.includes('excel') ||
    lowerMime.includes('csv') ||
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.xls') ||
    lowerName.endsWith('.csv')
  ) {
    const parsed = parseExamSpreadsheetBuffer(bytes);
    return {
      handledAsDocumentText: true,
      extractedText: parsed.rawText,
      deterministicResult: parsed,
    };
  }

  if (
    lowerMime.includes('wordprocessingml') ||
    lowerMime.includes('docx') ||
    lowerName.endsWith('.docx') ||
    (isZipDocx && !lowerName.endsWith('.pptx'))
  ) {
    const mammothInput: any =
      typeof globalThis !== 'undefined' && typeof (globalThis as any).Buffer !== 'undefined'
        ? { buffer: (globalThis as any).Buffer.from(bytes) }
        : { arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
    const [htmlRes, rawRes] = await Promise.all([
      mammoth.convertToHtml(mammothInput),
      mammoth.extractRawText(mammothInput),
    ]);
    const text = (rawRes.value || '').trim() || stripTags(htmlRes.value || '');
    const parsed = parseExamContentDeterministic(text, htmlRes.value);
    return {
      handledAsDocumentText: true,
      extractedText: text,
      htmlContent: htmlRes.value,
      deterministicResult: parsed,
    };
  }

  if (lowerMime.includes('msword') || lowerMime.includes('rtf') || lowerName.endsWith('.doc') || lowerName.endsWith('.rtf')) {
    const legacy = extractTextFromLegacyDocBuffer(bytes);
    const parsed = parseExamContentDeterministic(legacy.text, legacy.html);
    return {
      handledAsDocumentText: true,
      extractedText: legacy.text,
      htmlContent: legacy.html,
      deterministicResult: parsed,
    };
  }

  if (lowerMime.startsWith('text/') || lowerName.endsWith('.txt') || lowerName.endsWith('.md')) {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const parsed = parseExamContentDeterministic(text);
    return {
      handledAsDocumentText: true,
      extractedText: text,
      deterministicResult: parsed,
    };
  }

  return { handledAsDocumentText: false, extractedText: '' };
}

/**
 * Deterministic Berita Acara text parser (used as client fallback if AI Vision is offline or DOCX uploaded on Cloudflare Edge).
 */
export function parseBeritaAcaraTextDeterministic(
  rawText: string,
  defaultType: 'ASTS' | 'ASAS' = 'ASTS'
): ParsedBeritaAcaraResult {
  const lines = normalizeTextLines(rawText);
  const full = lines.join('\n');

  const findField = (re: RegExp): string => {
    const m = full.match(re);
    return m?.[1]?.trim() || '';
  };

  const assessmentType: 'ASTS' | 'ASAS' = /ASAS|Akhir\s+Semester/i.test(full)
    ? 'ASAS'
    : /ASTS|Tengah\s+Semester/i.test(full)
    ? 'ASTS'
    : defaultType;

  const namaSekolah = findField(/(?:Sekolah|Satuan\s+Pendidikan)\s*[:=]\s*([^\n]+)/i) || 'SMAN 3 Tumijajar';
  const mataPelajaran = findField(/(?:Mata\s+Pelajaran|Mapel)\s*[:=]\s*([^\n]+)/i);
  const kelasRuang = findField(/(?:Kelas\s*\/?\s*Ruang|Ruang(?:\s+Ujian)?|Kelas)\s*[:=]\s*([^\n]+)/i);
  const hariTanggal = findField(/(?:Hari\s*\/?\s*Tanggal|Hari,\s*Tanggal)\s*[:=]\s*([^\n]+)/i);
  const waktuPelaksanaan = findField(/(?:Waktu(?:\s+Pelaksanaan)?|Pukul|Jam)\s*[:=]\s*([^\n]+)/i);
  const pengawas1 = findField(/(?:Pengawas\s*(?:1|I|Ruang)?)\s*[:=]\s*([^\n]+)/i);
  const nipPengawas1 = findField(/(?:NIP(?:\s+Pengawas\s*1)?)\s*[:=]\s*([0-9\s]+)/i);
  const pengawas2 = findField(/(?:Pengawas\s*(?:2|II))\s*[:=]\s*([^\n]+)/i);
  const catatanKejadianKhusus = findField(/(?:Catatan(?:\s+Kejadian\s+Khusus)?|Kejadian\s+Khusus)\s*[:=]\s*([^\n]+)/i);

  const daftarSiswaDetail: ParsedBeritaAcaraResult['daftarSiswaDetail'] = [];
  lines.forEach((line) => {
    // Match numbered rows or pipe-delimited table rows: "1 | BUDI SANTOSO | 0012345678 | X.1 | Hadir"
    const rowMatch = line.match(/^(\d{1,3})\s*(?:\||\.|\))\s*([A-Za-z][A-Za-z\s.'`,-]{2,}?)(?:\s*\|\s*(.*))?$/);
    if (!rowMatch) return;
    const no = Number(rowMatch[1]);
    const nama = rowMatch[2].trim();
    if (/^(?:nama|peserta|no|nisn|mata pelajaran|kelas|pengawas)/i.test(nama)) return;
    const rest = (rowMatch[3] || '').trim();
    const isAbsent = /tidak\s+hadir|\bsakit\b|\bizin\b|\balpa\b|tanpa\s+keterangan/i.test(rest);
    const nisnMatch = rest.match(/\b(\d{8,12})\b/);
    daftarSiswaDetail.push({
      no,
      nama: nama.toUpperCase(),
      nisn: nisnMatch?.[1] || '',
      nomorPeserta: '',
      kelas: kelasRuang,
      hasSignature: !isAbsent,
      status: isAbsent ? 'Tidak Hadir' : 'Hadir',
      keterangan: isAbsent ? rest || 'Tidak Hadir' : 'Hadir',
    });
  });

  const seharusnyaNum = Number(findField(/Jumlah\s+(?:Peserta\s+)?Seharusnya\s*[:=]\s*(\d+)/i)) || daftarSiswaDetail.length;
  const hadirNum =
    Number(findField(/Jumlah\s+(?:Peserta\s+(?:Yang\s+)?)?Hadir\s*[:=]\s*(\d+)/i)) ||
    daftarSiswaDetail.filter((s) => s.status === 'Hadir').length;
  const tidakHadirNum =
    Number(findField(/Jumlah\s+(?:Peserta\s+)?Tidak\s+Hadir\s*[:=]\s*(\d+)/i)) ||
    Math.max(0, seharusnyaNum - hadirNum);

  return {
    assessmentType,
    namaSekolah,
    mataPelajaran,
    kelasRuang,
    hariTanggal,
    waktuPelaksanaan,
    pengawas1,
    nipPengawas1,
    pengawas2,
    catatanKejadianKhusus,
    daftarSiswaDetail,
    jumlahPesertaSeharusnya: seharusnyaNum,
    jumlahPesertaHadir: hadirNum,
    jumlahPesertaTidakHadir: tidakHadirNum,
    rawText,
  };
}
