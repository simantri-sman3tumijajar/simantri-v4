import {
  AlignmentType,
  BorderStyle,
  Document,
  HeightRule,
  ImageRun,
  Math as DocxMath,
  Packer,
  PageBreak,
  PageOrientation,
  Paragraph,
  ParagraphChild,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlign,
  WidthType,
  convertMillimetersToTwip,
} from 'docx';
import { latexToMath } from 'docx/math';
import { Assessment, MCQQuestionItem, ReadingPassage, SchoolInfo } from '../types';
import { renderAksaraLampungToPngBytes } from '../components/BankSoal/AksaraLampungPicker';

export type DocxExportMode = 'siswa' | 'guru';
export type DocxPaperSize = 'F4' | 'A4';
export type DocxTemplateProfile = 'umum' | 'bahasa' | 'eksakta' | 'lampung';

export interface DocxExportOptions {
  mode: DocxExportMode;
  paperSize: DocxPaperSize;
  renderAksaraAsImage: boolean;
}

const FONT_TNR = 'Times New Roman';
const COLOR_BLACK = '000000';
const COLOR_LINK = '0563C1';

const SPACING_LINE_115 = 276; // 1.15 * 240 twips
const SPACE_AFTER_3PT = 60; // 3pt * 20 twips

// Hanging indents (left includes hanging width per OOXML spec)
const INDENT_QUESTION = {
  left: convertMillimetersToTwip(6.5),
  hanging: convertMillimetersToTwip(6.5),
};
const INDENT_OPTION = {
  left: convertMillimetersToTwip(13),
  hanging: convertMillimetersToTwip(6.5),
};

// ============================================================================
// IMAGE HELPERS (SAFE FETCH & DIMENSION CALCULATION)
// ============================================================================

async function loadImageAsBytes(
  src?: string,
  maxWidthPx: number = 420
): Promise<{ bytes: Uint8Array; type: 'png' | 'jpg' | 'gif' | 'bmp'; width: number; height: number } | null> {
  if (!src) return null;

  try {
    let rawBytes: Uint8Array | null = null;
    let detectedType: 'png' | 'jpg' | 'gif' | 'bmp' = 'png';

    if (src.startsWith('data:image/')) {
      const match = src.match(/^data:image\/([a-zA-Z0-9+]+);base64,([\s\S]+)$/);
      if (!match) return null;
      const mimeSub = match[1].toLowerCase();
      detectedType = mimeSub === 'jpeg' || mimeSub === 'jpg' ? 'jpg' : mimeSub === 'gif' ? 'gif' : 'png';
      const bin = atob(match[2]);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      rawBytes = arr;
    } else if (/^https?:\/\//i.test(src) || src.startsWith('/')) {
      const resp = await fetch(src, { mode: 'cors' });
      if (!resp.ok) return null;
      const blob = await resp.blob();
      const mime = (blob.type || '').toLowerCase();
      detectedType = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('gif') ? 'gif' : 'png';
      rawBytes = new Uint8Array(await blob.arrayBuffer());
    }

    if (!rawBytes || rawBytes.length < 16) return null;

    // Measure natural aspect ratio in browser
    const dims = await measureImageDims(src, maxWidthPx);
    return {
      bytes: rawBytes,
      type: detectedType,
      width: dims.width,
      height: dims.height,
    };
  } catch {
    return null;
  }
}

async function measureImageDims(src: string, maxWidthPx: number): Promise<{ width: number; height: number }> {
  if (typeof Image === 'undefined') {
    return { width: Math.min(260, maxWidthPx), height: 150 };
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const natW = img.naturalWidth || 240;
      const natH = img.naturalHeight || 140;
      const targetW = Math.min(maxWidthPx, Math.max(48, natW));
      const ratio = natH / Math.max(1, natW);
      const targetH = Math.max(32, Math.round(targetW * ratio));
      resolve({ width: targetW, height: Math.min(340, targetH) });
    };
    img.onerror = () => resolve({ width: Math.min(240, maxWidthPx), height: 130 });
    img.src = src;
  });
}

// ============================================================================
// RICH TEXT -> OOXML RUNS (BOLD, ITALIC, UNDERLINE, SUB/SUP, LATEX OMML, AKSARA LAMPUNG)
// ============================================================================

function safeLatexToDocxMath(latex: string): ParagraphChild {
  const clean = latex.trim();
  try {
    const comps = latexToMath(clean);
    return new DocxMath({ children: [...comps] });
  } catch {
    // Graceful fallback if latex macro is unsupported
    return new TextRun({
      text: clean,
      font: FONT_TNR,
      size: 22,
      color: COLOR_BLACK,
      italics: true,
    });
  }
}

async function parseInlineHtmlAndMathToRuns(
  rawHtml: string,
  options: {
    sizeHalfPt?: number;
    bold?: boolean;
    italics?: boolean;
    renderAksaraAsImage?: boolean;
  } = {}
): Promise<ParagraphChild[]> {
  const size = options.sizeHalfPt ?? 22; // 11pt
  const baseBold = Boolean(options.bold);
  const baseItalic = Boolean(options.italics);
  const renderAksaraImg = Boolean(options.renderAksaraAsImage);

  if (!rawHtml) return [new TextRun({ text: '', font: FONT_TNR, size, color: COLOR_BLACK })];

  // Decode HTML entities gently while keeping structural tags
  const normalized = rawHtml
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\*\*([\s\S]*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+?)\*/g, '<em>$1</em>');

  const runs: ParagraphChild[] = [];

  // Tokenize by rich HTML tags & LaTeX delimiters
  const tokenRegex =
    /(<br\s*\/?>|<span[^>]*class=["'][^"']*aksara-lampung[^"']*["'][^>]*>[\s\S]*?<\/span>|<(?:b|strong)(?:\s+[^>]*)?>[\s\S]*?<\/(?:b|strong)>|<(?:i|em)(?:\s+[^>]*)?>[\s\S]*?<\/(?:i|em)>|<u(?:\s+[^>]*)?>[\s\S]*?<\/u>|<sub(?:\s+[^>]*)?>[\s\S]*?<\/sub>|<sup(?:\s+[^>]*)?>[\s\S]*?<\/sup>|<del(?:\s+[^>]*)?>[\s\S]*?<\/del>|\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\$[^$\n]+?\$|\\\([\s\S]+?\\\))/gi;

  let lastIdx = 0;
  let match: RegExpExecArray | null;

  const pushPlain = (txt: string, overrides?: Partial<{ bold: boolean; italics: boolean; underline: boolean; sub: boolean; sup: boolean; strike: boolean }>) => {
    const cleanTxt = txt.replace(/<[^>]+>/g, '');
    if (!cleanTxt) return;
    runs.push(
      new TextRun({
        text: cleanTxt,
        font: FONT_TNR,
        size,
        color: COLOR_BLACK,
        bold: overrides?.bold ?? baseBold,
        italics: overrides?.italics ?? baseItalic,
        underline: overrides?.underline ? { type: UnderlineType.SINGLE } : undefined,
        subScript: overrides?.sub,
        superScript: overrides?.sup,
        strike: overrides?.strike,
      })
    );
  };

  while ((match = tokenRegex.exec(normalized)) !== null) {
    if (match.index > lastIdx) {
      pushPlain(normalized.slice(lastIdx, match.index));
    }

    const tok = match[0];

    if (/^<br\s*\/?>$/i.test(tok)) {
      runs.push(new TextRun({ text: '', break: 1, font: FONT_TNR, size }));
    } else if (/^<span[^>]*class=["'][^"']*aksara-lampung/i.test(tok)) {
      const inner = tok.replace(/^<span[^>]*>/i, '').replace(/<\/span>$/i, '');
      const fontMatch = tok.match(/data-font=["']([^"']+)["']/i);
      const lampungFont = fontMatch?.[1] || 'Aksara Lampung';

      if (renderAksaraImg) {
        const png = await renderAksaraLampungToPngBytes(
          inner,
          `'${lampungFont}', 'Aksara Lampung', 'Kaganga', 'Noto Sans Rejang', serif`,
          28
        );
        if (png) {
          runs.push(
            new ImageRun({
              type: 'png',
              data: png.bytes,
              transformation: {
                width: Math.round(png.width * 0.65),
                height: Math.round(png.height * 0.65),
              },
            })
          );
        } else {
          runs.push(
            new TextRun({
              text: inner.replace(/<[^>]+>/g, ''),
              font: { name: lampungFont, ascii: lampungFont, hAnsi: lampungFont, cs: lampungFont },
              size: size + 2,
              color: COLOR_BLACK,
            })
          );
        }
      } else {
        // Strictly preserve font & exact case-sensitivity!
        runs.push(
          new TextRun({
            text: inner.replace(/<[^>]+>/g, ''),
            font: { name: lampungFont, ascii: lampungFont, hAnsi: lampungFont, cs: lampungFont },
            size: size + 2,
            color: COLOR_BLACK,
          })
        );
      }
    } else if (/^<(?:b|strong)/i.test(tok)) {
      const inner = tok.replace(/^<[^>]+>/i, '').replace(/<\/(?:b|strong)>$/i, '');
      const subRuns = await parseInlineHtmlAndMathToRuns(inner, {
        ...options,
        bold: true,
      });
      runs.push(...subRuns);
    } else if (/^<(?:i|em)/i.test(tok)) {
      const inner = tok.replace(/^<[^>]+>/i, '').replace(/<\/(?:i|em)>$/i, '');
      const subRuns = await parseInlineHtmlAndMathToRuns(inner, {
        ...options,
        italics: true,
      });
      runs.push(...subRuns);
    } else if (/^<u/i.test(tok)) {
      const inner = tok.replace(/^<[^>]+>/i, '').replace(/<\/u>$/i, '');
      pushPlain(inner, { underline: true });
    } else if (/^<sub/i.test(tok)) {
      const inner = tok.replace(/^<[^>]+>/i, '').replace(/<\/sub>$/i, '');
      pushPlain(inner, { sub: true });
    } else if (/^<sup/i.test(tok)) {
      const inner = tok.replace(/^<[^>]+>/i, '').replace(/<\/sup>$/i, '');
      pushPlain(inner, { sup: true });
    } else if (/^<del/i.test(tok)) {
      const inner = tok.replace(/^<[^>]+>/i, '').replace(/<\/del>$/i, '');
      pushPlain(inner, { strike: true });
    } else if (
      (tok.startsWith('$$') && tok.endsWith('$$')) ||
      (tok.startsWith('\\[') && tok.endsWith('\\]'))
    ) {
      const pureLatex = tok.slice(2, -2);
      runs.push(safeLatexToDocxMath(pureLatex));
    } else if (tok.startsWith('$') && tok.endsWith('$')) {
      const pureLatex = tok.slice(1, -1);
      runs.push(safeLatexToDocxMath(pureLatex));
    } else if (tok.startsWith('\\(') && tok.endsWith('\\)')) {
      const pureLatex = tok.slice(2, -2);
      runs.push(safeLatexToDocxMath(pureLatex));
    }

    lastIdx = tokenRegex.lastIndex;
  }

  if (lastIdx < normalized.length) {
    pushPlain(normalized.slice(lastIdx));
  }

  return runs.length > 0
    ? runs
    : [new TextRun({ text: '', font: FONT_TNR, size, color: COLOR_BLACK })];
}

// ============================================================================
// HTML <table> -> NATIVE WORD <w:tbl> BUILDER
// ============================================================================

async function htmlTableToDocxTable(
  tableHtml: string,
  renderAksaraAsImage: boolean
): Promise<Table | null> {
  if (typeof DOMParser === 'undefined') return null;
  try {
    const doc = new DOMParser().parseFromString(tableHtml, 'text/html');
    const tblEl = doc.querySelector('table');
    if (!tblEl) return null;
    const trList = Array.from(tblEl.querySelectorAll('tr'));
    if (trList.length === 0) return null;

    const rows: TableRow[] = [];
    for (let rIdx = 0; rIdx < trList.length; rIdx++) {
      const tdList = Array.from(trList[rIdx].children).filter(
        (c) => c.tagName === 'TD' || c.tagName === 'TH'
      );
      const cells: TableCell[] = [];
      for (const cell of tdList) {
        const isHeader = rIdx === 0 || cell.tagName === 'TH';
        const colSpan = Number(cell.getAttribute('colspan')) || 1;
        const innerHtml = cell.innerHTML || cell.textContent || '';
        const runs = await parseInlineHtmlAndMathToRuns(innerHtml, {
          sizeHalfPt: 20, // 10pt inside tables
          bold: isHeader,
          renderAksaraAsImage,
        });
        cells.push(
          new TableCell({
            columnSpan: colSpan > 1 ? colSpan : undefined,
            verticalAlign: VerticalAlign.CENTER,
            shading: isHeader
              ? { type: ShadingType.CLEAR, fill: 'F1F5F9', color: 'auto' }
              : undefined,
            margins: {
              top: 60,
              bottom: 60,
              left: 100,
              right: 100,
            },
            children: [
              new Paragraph({
                alignment: isHeader ? AlignmentType.CENTER : AlignmentType.LEFT,
                spacing: { line: SPACING_LINE_115, after: 0 },
                children: runs,
              }),
            ],
          })
        );
      }
      if (cells.length > 0) {
        rows.push(new TableRow({ children: cells }));
      }
    }

    if (rows.length === 0) return null;
    return new Table({
      width: { size: 92, type: WidthType.PERCENTAGE },
      alignment: AlignmentType.CENTER,
      borders: {
        top: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK },
        bottom: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK },
        left: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK },
        right: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK },
        insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: COLOR_BLACK },
        insideVertical: { style: BorderStyle.SINGLE, size: 4, color: COLOR_BLACK },
      },
      rows,
    });
  } catch {
    return null;
  }
}

// ============================================================================
// OFFICIAL KOP SURAT & HEADER BUILDER (DYNAMIC FROM state.schoolInfo)
// ============================================================================

async function buildKopSuratAndHeaderBlocks(
  schoolInfo: SchoolInfo,
  meta: {
    judulUtama: string;
    mataPelajaran: string;
    kelas: string;
    hariTanggal: string;
    waktuMenit: number;
  }
): Promise<Array<Paragraph | Table>> {
  const blocks: Array<Paragraph | Table> = [];

  const legacyLogoRe = /(n1vlpFS|n1vlf2t|nl0FZGe|nl02Et1)/i;
  const provUrl =
    schoolInfo.logoProvinsiUrl && !legacyLogoRe.test(schoolInfo.logoProvinsiUrl)
      ? schoolInfo.logoProvinsiUrl
      : 'https://iili.io/onSxUHF.png';
  const sekolahUrl =
    schoolInfo.logoSekolahUrl && !legacyLogoRe.test(schoolInfo.logoSekolahUrl)
      ? schoolInfo.logoSekolahUrl
      : 'https://iili.io/onSzezG.png';

  const [provLogo, sekolahLogo] = await Promise.all([
    loadImageAsBytes(provUrl, 74),
    loadImageAsBytes(sekolahUrl, 70),
  ]);

  const noBorders = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  };

  // 1. Kop Surat 3-Column Borderless Table
  const kopTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    borders: noBorders,
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: 14, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: noBorders,
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { after: 0 },
                children: provLogo
                  ? [
                      new ImageRun({
                        type: provLogo.type,
                        data: provLogo.bytes,
                        transformation: { width: 68, height: 68 },
                      }),
                    ]
                  : [],
              }),
            ],
          }),
          new TableCell({
            width: { size: 72, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: noBorders,
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { after: 0, line: 240 },
                children: [
                  new TextRun({
                    text: (schoolInfo.provinsiText || 'PEMERINTAH PROVINSI LAMPUNG').toUpperCase(),
                    font: FONT_TNR,
                    size: 28, // 14pt Bold
                    bold: true,
                    color: COLOR_BLACK,
                  }),
                ],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { after: 20, line: 240 },
                children: [
                  new TextRun({
                    text: (schoolInfo.namaSekolah || 'SMA NEGERI 3 TUMIJAJAR').toUpperCase(),
                    font: FONT_TNR,
                    size: 32, // 16pt Bold
                    bold: true,
                    color: COLOR_BLACK,
                  }),
                ],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { after: 0, line: 230 },
                children: [
                  new TextRun({
                    text: `NPSN : ${schoolInfo.npsn || '69955116'}   NSS : ${schoolInfo.nss || '30.1.1812.02.021'}   AKREDITASI "${schoolInfo.akreditasi || 'B'}"`,
                    font: FONT_TNR,
                    size: 19, // 9.5pt Bold
                    bold: true,
                    color: COLOR_BLACK,
                  }),
                ],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { after: 0, line: 230 },
                children: [
                  new TextRun({
                    text:
                      schoolInfo.alamat ||
                      'Alamat : Tiyuh Makarti Suku 3, Kec. Tumijajar, Kab. Tulang Bawang Barat, Lampung Kode Pos 34794',
                    font: FONT_TNR,
                    size: 18, // 9pt Bold Italic
                    bold: true,
                    italics: true,
                    color: COLOR_BLACK,
                  }),
                ],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { after: 0, line: 230 },
                children: [
                  new TextRun({
                    text: 'E-mail : ',
                    font: FONT_TNR,
                    size: 18,
                    italics: true,
                    color: COLOR_BLACK,
                  }),
                  new TextRun({
                    text: schoolInfo.email || 'smantitumijajar@gmail.com',
                    font: FONT_TNR,
                    size: 18,
                    italics: true,
                    color: COLOR_LINK,
                    underline: { type: UnderlineType.SINGLE, color: COLOR_LINK },
                  }),
                  new TextRun({
                    text: '  –  Website : ',
                    font: FONT_TNR,
                    size: 18,
                    italics: true,
                    color: COLOR_BLACK,
                  }),
                  new TextRun({
                    text: schoolInfo.website || 'https://sman3tumijajar.sch.id',
                    font: FONT_TNR,
                    size: 18,
                    italics: true,
                    color: COLOR_LINK,
                    underline: { type: UnderlineType.SINGLE, color: COLOR_LINK },
                  }),
                ],
              }),
            ],
          }),
          new TableCell({
            width: { size: 14, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: noBorders,
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { after: 0 },
                children: sekolahLogo
                  ? [
                      new ImageRun({
                        type: sekolahLogo.type,
                        data: sekolahLogo.bytes,
                        transformation: { width: 64, height: 68 },
                      }),
                    ]
                  : [],
              }),
            ],
          }),
        ],
      }),
    ],
  });
  blocks.push(kopTable);

  // 2. Thick-thin double bottom border separator
  blocks.push(
    new Paragraph({
      spacing: { before: 40, after: 140 },
      border: {
        bottom: {
          style: BorderStyle.THICK_THIN_SMALL_GAP,
          size: 18,
          color: COLOR_BLACK,
          space: 1,
        },
      },
      children: [],
    })
  );

  // 3. Exam Title (12pt Bold Center All Caps)
  blocks.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 40, after: 140, line: SPACING_LINE_115 },
      children: [
        new TextRun({
          text: meta.judulUtama.toUpperCase(),
          font: FONT_TNR,
          size: 24, // 12pt
          bold: true,
          color: COLOR_BLACK,
        }),
      ],
    })
  );

  // 4. 2-Column Metadata Table (Mata Pelajaran, Kelas, Hari / Tanggal, Waktu)
  const metaCellBorders = {
    top: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK },
    bottom: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK },
    left: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK },
    right: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK },
    insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    insideVertical: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK },
  };

  const makeMetaLine = (label: string, val: string, boldVal: boolean = false) =>
    new Paragraph({
      spacing: { before: 20, after: 20, line: SPACING_LINE_115 },
      children: [
        new TextRun({ text: `${label} : `, font: FONT_TNR, size: 22, color: COLOR_BLACK }),
        new TextRun({
          text: val,
          font: FONT_TNR,
          size: 22,
          bold: boldVal,
          color: COLOR_BLACK,
        }),
      ],
    });

  blocks.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      borders: metaCellBorders,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              margins: { top: 80, bottom: 80, left: 120, right: 120 },
              children: [
                makeMetaLine('Mata Pelajaran', meta.mataPelajaran, true),
                makeMetaLine('Kelas / Program', meta.kelas, true),
              ],
            }),
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              margins: { top: 80, bottom: 80, left: 120, right: 120 },
              children: [
                makeMetaLine('Hari / Tanggal', meta.hariTanggal || '-', false),
                makeMetaLine('Waktu', `${meta.waktuMenit || 90} Menit`, false),
              ],
            }),
          ],
        }),
      ],
    })
  );

  // 5. Petunjuk Umum (4 standard points) & Petunjuk Khusus (2 standard points)
  blocks.push(
    new Paragraph({
      spacing: { before: 140, after: 40, line: SPACING_LINE_115 },
      children: [
        new TextRun({
          text: 'PETUNJUK UMUM:',
          font: FONT_TNR,
          size: 22,
          bold: true,
          color: COLOR_BLACK,
        }),
      ],
    })
  );

  const petunjukUmumList = [
    'Bacalah Basmalah / berdoalah terlebih dahulu sebelum memulai mengerjakan soal.',
    'Tuliskan identitas (Nama Lengkap, Nomor Peserta, Kelas, dan Mata Pelajaran) secara lengkap dan benar pada lembar jawaban yang disediakan.',
    'Periksalah jumlah dan kelengkapan nomor soal sebelum mulai menjawab; laporkan kepada pengawas jika terdapat kekurangan atau cetakan yang kurang jelas.',
    'Periksalah kembali seluruh pekerjaan Anda dengan teliti sebelum diserahkan kepada pengawas ujian.',
  ];
  petunjukUmumList.forEach((p, idx) => {
    blocks.push(
      new Paragraph({
        indent: INDENT_QUESTION,
        alignment: AlignmentType.JUSTIFIED,
        spacing: { after: 30, line: SPACING_LINE_115 },
        children: [
          new TextRun({ text: `${idx + 1}.\t${p}`, font: FONT_TNR, size: 22, color: COLOR_BLACK }),
        ],
      })
    );
  });

  blocks.push(
    new Paragraph({
      spacing: { before: 80, after: 40, line: SPACING_LINE_115 },
      children: [
        new TextRun({
          text: 'PETUNJUK KHUSUS:',
          font: FONT_TNR,
          size: 22,
          bold: true,
          color: COLOR_BLACK,
        }),
      ],
    })
  );

  const petunjukKhususList = [
    'Pilihlah salah satu jawaban yang paling tepat (A, B, C, D, atau E) untuk setiap butir soal Pilihan Ganda.',
    'Dilarang menggunakan alat bantu hitung, catatan, atau perangkat komunikasi selama ujian berlangsung kecuali diizinkan secara khusus oleh pengawas.',
  ];
  petunjukKhususList.forEach((p, idx) => {
    blocks.push(
      new Paragraph({
        indent: INDENT_QUESTION,
        alignment: AlignmentType.JUSTIFIED,
        spacing: { after: idx === petunjukKhususList.length - 1 ? 140 : 30, line: SPACING_LINE_115 },
        children: [
          new TextRun({ text: `${idx + 1}.\t${p}`, font: FONT_TNR, size: 22, color: COLOR_BLACK }),
        ],
      })
    );
  });

  return blocks;
}

// ============================================================================
// QUESTION, STIMULUS, IMAGE & INLINE TABLE RENDERER
// ============================================================================

async function renderContentWithInlineTables(
  rawText: string,
  options: {
    prefix?: string;
    indent: { left: number; hanging: number };
    alignment: (typeof AlignmentType)[keyof typeof AlignmentType];
    renderAksaraAsImage: boolean;
    boldPrefix?: boolean;
  }
): Promise<Array<Paragraph | Table>> {
  const out: Array<Paragraph | Table> = [];
  const segments = (rawText || '').split(/(<table[\s\S]*?<\/table>)/gi).filter((s) => s !== '');

  let prefixConsumed = false;

  for (const seg of segments) {
    if (/^<table[\s\S]*<\/table>$/i.test(seg.trim())) {
      const tbl = await htmlTableToDocxTable(seg, options.renderAksaraAsImage);
      if (tbl) {
        out.push(tbl);
        out.push(new Paragraph({ spacing: { after: 60 }, children: [] }));
      }
      continue;
    }

    const lines = seg
      .replace(/<p(?:\s+[^>]*)?>([\s\S]*?)<\/p>/gi, '$1\n')
      .replace(/<div(?:\s+[^>]*)?>([\s\S]*?)<\/div>/gi, '$1\n')
      .split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line && i > 0) continue;

      const runs: ParagraphChild[] = [];
      if (!prefixConsumed && options.prefix) {
        runs.push(
          new TextRun({
            text: `${options.prefix}\t`,
            font: FONT_TNR,
            size: 22,
            bold: options.boldPrefix ?? false,
            color: COLOR_BLACK,
          })
        );
        prefixConsumed = true;
      }

      const inlineRuns = await parseInlineHtmlAndMathToRuns(line, {
        sizeHalfPt: 22,
        renderAksaraAsImage: options.renderAksaraAsImage,
      });
      runs.push(...inlineRuns);

      out.push(
        new Paragraph({
          indent: options.indent,
          alignment: options.alignment,
          spacing: { line: SPACING_LINE_115, after: SPACE_AFTER_3PT },
          children: runs,
        })
      );
    }
  }

  if (!prefixConsumed && options.prefix) {
    out.unshift(
      new Paragraph({
        indent: options.indent,
        alignment: options.alignment,
        spacing: { line: SPACING_LINE_115, after: SPACE_AFTER_3PT },
        children: [
          new TextRun({
            text: `${options.prefix}\t`,
            font: FONT_TNR,
            size: 22,
            bold: options.boldPrefix ?? false,
            color: COLOR_BLACK,
          }),
        ],
      })
    );
  }

  return out;
}

async function buildStimulusBlocks(
  passage: ReadingPassage,
  renderAksaraAsImage: boolean
): Promise<Array<Paragraph | Table>> {
  const out: Array<Paragraph | Table> = [];
  const headerText =
    passage.instruksi?.trim() ||
    `Bacalah teks berikut dengan saksama untuk menjawab soal nomor ${passage.nomorAwal}–${passage.nomorAkhir}!`;

  out.push(
    new Paragraph({
      spacing: { before: 140, after: 60, line: SPACING_LINE_115 },
      alignment: AlignmentType.LEFT,
      children: [
        new TextRun({
          text: headerText,
          font: FONT_TNR,
          size: 22,
          bold: true,
          color: COLOR_BLACK,
        }),
      ],
    })
  );

  if (passage.judul) {
    out.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 40, after: 60, line: SPACING_LINE_115 },
        children: [
          new TextRun({
            text: passage.judul,
            font: FONT_TNR,
            size: 22,
            bold: true,
            color: COLOR_BLACK,
          }),
        ],
      })
    );
  }

  if (passage.gambarUrl) {
    const imgData = await loadImageAsBytes(passage.gambarUrl, 400);
    if (imgData) {
      out.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 60, after: 80 },
          children: [
            new ImageRun({
              type: imgData.type,
              data: imgData.bytes,
              transformation: { width: imgData.width, height: imgData.height },
            }),
          ],
        })
      );
    }
  }

  const passageContent = passage.konten || passage.teks || '';
  if (passageContent.trim()) {
    const bodyBlocks = await renderContentWithInlineTables(passageContent, {
      indent: { left: 0, hanging: 0 },
      alignment: AlignmentType.JUSTIFIED,
      renderAksaraAsImage,
    });
    out.push(...bodyBlocks);
  }

  if (passage.sumber) {
    out.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: { after: 80, line: SPACING_LINE_115 },
        children: [
          new TextRun({
            text: passage.sumber,
            font: FONT_TNR,
            size: 20,
            italics: true,
            color: COLOR_BLACK,
          }),
        ],
      })
    );
  }

  return out;
}

// ============================================================================
// TEACHER ARCHIVE ANSWER KEY (2-BLOCK SIDE-BY-SIDE + RECAP)
// ============================================================================

function buildTeacherArchiveSection(questions: MCQQuestionItem[]): Array<Paragraph | Table> {
  const out: Array<Paragraph | Table> = [];

  out.push(new Paragraph({ children: [new PageBreak()] }));

  out.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 40, after: 120, line: SPACING_LINE_115 },
      children: [
        new TextRun({
          text: 'KUNCI JAWABAN DAN SEBARAN LEVEL KOGNITIF',
          font: FONT_TNR,
          size: 24,
          bold: true,
          color: COLOR_BLACK,
        }),
      ],
    })
  );

  const sorted = [...questions].sort((a, b) => a.nomor - b.nomor);
  const half = Math.ceil(sorted.length / 2);

  const makeHeaderCell = (label: string, widthPct: number) =>
    new TableCell({
      width: { size: widthPct, type: WidthType.PERCENTAGE },
      verticalAlign: VerticalAlign.CENTER,
      shading: { type: ShadingType.CLEAR, fill: 'E2E8F0', color: 'auto' },
      margins: { top: 60, bottom: 60, left: 60, right: 60 },
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 0 },
          children: [new TextRun({ text: label, font: FONT_TNR, size: 20, bold: true, color: COLOR_BLACK })],
        }),
      ],
    });

  const makeBodyCell = (text: string, widthPct: number, align: (typeof AlignmentType)[keyof typeof AlignmentType], bold = false) =>
    new TableCell({
      width: { size: widthPct, type: WidthType.PERCENTAGE },
      verticalAlign: VerticalAlign.CENTER,
      margins: { top: 45, bottom: 45, left: 60, right: 60 },
      children: [
        new Paragraph({
          alignment: align,
          spacing: { after: 0 },
          children: [new TextRun({ text: text || '-', font: FONT_TNR, size: 20, bold, color: COLOR_BLACK })],
        }),
      ],
    });

  const rows: TableRow[] = [
    new TableRow({
      tableHeader: true,
      children: [
        makeHeaderCell('No', 6),
        makeHeaderCell('Kunci', 8),
        makeHeaderCell('Level', 10),
        makeHeaderCell('Materi Pokok', 25),
        makeHeaderCell('', 2),
        makeHeaderCell('No', 6),
        makeHeaderCell('Kunci', 8),
        makeHeaderCell('Level', 10),
        makeHeaderCell('Materi Pokok', 25),
      ],
    }),
  ];

  for (let i = 0; i < half; i++) {
    const leftQ = sorted[i];
    const rightQ = sorted[i + half];
    rows.push(
      new TableRow({
        height: { value: 320, rule: HeightRule.ATLEAST },
        children: [
          makeBodyCell(leftQ ? String(leftQ.nomor) : '', 6, AlignmentType.CENTER),
          makeBodyCell(leftQ?.kunci || '-', 8, AlignmentType.CENTER, true),
          makeBodyCell(leftQ?.levelKognitif || 'MOTS', 10, AlignmentType.CENTER),
          makeBodyCell(leftQ?.materiPokok || '-', 25, AlignmentType.LEFT),
          makeBodyCell('', 2, AlignmentType.CENTER),
          makeBodyCell(rightQ ? String(rightQ.nomor) : '', 6, AlignmentType.CENTER),
          makeBodyCell(rightQ ? rightQ.kunci || '-' : '', 8, AlignmentType.CENTER, true),
          makeBodyCell(rightQ ? rightQ.levelKognitif || 'MOTS' : '', 10, AlignmentType.CENTER),
          makeBodyCell(rightQ ? rightQ.materiPokok || '-' : '', 25, AlignmentType.LEFT),
        ],
      })
    );
  }

  const gridBorders = {
    top: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK },
    bottom: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK },
    left: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK },
    right: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK },
    insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: COLOR_BLACK },
    insideVertical: { style: BorderStyle.SINGLE, size: 4, color: COLOR_BLACK },
  };

  out.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      borders: gridBorders,
      rows,
    })
  );

  // Recap table (REKAPITULASI SEBARAN SOAL)
  const total = Math.max(1, sorted.length);
  const lotsCount = sorted.filter((q) => q.levelKognitif === 'LOTS').length;
  const hotsCount = sorted.filter((q) => q.levelKognitif === 'HOTS').length;
  const motsCount = sorted.length - lotsCount - hotsCount;

  out.push(
    new Paragraph({
      spacing: { before: 180, after: 80, line: SPACING_LINE_115 },
      children: [
        new TextRun({
          text: 'REKAPITULASI SEBARAN SOAL',
          font: FONT_TNR,
          size: 22,
          bold: true,
          color: COLOR_BLACK,
        }),
      ],
    })
  );

  const recapRows = [
    new TableRow({
      tableHeader: true,
      children: [
        makeHeaderCell('Level Kognitif', 40),
        makeHeaderCell('Kategori Bloom', 30),
        makeHeaderCell('Jumlah Soal', 15),
        makeHeaderCell('Persentase', 15),
      ],
    }),
    ...[
      { lvl: 'LOTS', desc: 'C1 – C2 (Pengetahuan & Pemahaman)', cnt: lotsCount },
      { lvl: 'MOTS', desc: 'C3 (Aplikasi / Penerapan)', cnt: motsCount },
      { lvl: 'HOTS', desc: 'C4 – C6 (Analisis, Evaluasi, Kreasi)', cnt: hotsCount },
      { lvl: 'TOTAL', desc: 'Seluruh Butir Soal', cnt: sorted.length },
    ].map(
      (r) =>
        new TableRow({
          children: [
            makeBodyCell(r.lvl, 40, AlignmentType.LEFT, r.lvl === 'TOTAL'),
            makeBodyCell(r.desc, 30, AlignmentType.LEFT, r.lvl === 'TOTAL'),
            makeBodyCell(String(r.cnt), 15, AlignmentType.CENTER, r.lvl === 'TOTAL'),
            makeBodyCell(`${((r.cnt / total) * 100).toFixed(1)}%`, 15, AlignmentType.CENTER, r.lvl === 'TOTAL'),
          ],
        })
    ),
  ];

  out.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      borders: gridBorders,
      rows: recapRows,
    })
  );

  return out;
}

// ============================================================================
// MAIN DOCUMENT EXPORTERS (.docx)
// ============================================================================

function getSectionPageConfig(paperSize: DocxPaperSize) {
  const widthMm = paperSize === 'A4' ? 210 : 215.9;
  const heightMm = paperSize === 'A4' ? 297 : 330.0;
  return {
    page: {
      size: {
        width: convertMillimetersToTwip(widthMm),
        height: convertMillimetersToTwip(heightMm),
        orientation: PageOrientation.PORTRAIT,
      },
      margin: {
        top: convertMillimetersToTwip(15), // 1.5 cm
        bottom: convertMillimetersToTwip(18), // 1.8 cm
        left: convertMillimetersToTwip(20), // 2.0 cm
        right: convertMillimetersToTwip(15), // 1.5 cm
      },
    },
  };
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function generateAssessmentDocx(
  assessment: Assessment,
  schoolInfo: SchoolInfo,
  options: DocxExportOptions
): Promise<Blob> {
  const jenisLabel =
    assessment.jenis === 'ASAJ'
      ? `ASESMEN SUMATIF AKHIR JENJANG (ASAJ)`
      : `ASESMEN SUMATIF AKHIR SEMESTER (${assessment.jenis}) ${assessment.semester.toUpperCase()}`;

  const judulUtama = `${jenisLabel} TAHUN PELAJARAN ${assessment.tahunAjaran}`;

  const children: Array<Paragraph | Table> = await buildKopSuratAndHeaderBlocks(schoolInfo, {
    judulUtama,
    mataPelajaran: assessment.mataPelajaran,
    kelas: assessment.kelas,
    hariTanggal: assessment.hariTanggal || '-',
    waktuMenit: assessment.waktuMenit || 90,
  });

  const sortedQuestions = [...(assessment.mcqQuestions || [])].sort((a, b) => a.nomor - b.nomor);
  const renderedPassageIds = new Set<string>();

  for (const q of sortedQuestions) {
    // Print matching stimulus ONCE before its first question
    const matchedPassage =
      assessment.readingPassages?.find((p) => p.id === q.wacanaId) ||
      assessment.readingPassages?.find((p) => q.nomor >= p.nomorAwal && q.nomor <= p.nomorAkhir);

    if (matchedPassage && !renderedPassageIds.has(matchedPassage.id)) {
      renderedPassageIds.add(matchedPassage.id);
      const stimBlocks = await buildStimulusBlocks(matchedPassage, options.renderAksaraAsImage);
      children.push(...stimBlocks);
    }

    // Question stem with hanging indent (0.65cm)
    const qBlocks = await renderContentWithInlineTables(q.soal || '', {
      prefix: `${q.nomor}.`,
      indent: INDENT_QUESTION,
      alignment: AlignmentType.JUSTIFIED,
      renderAksaraAsImage: options.renderAksaraAsImage,
      boldPrefix: false,
    });
    children.push(...qBlocks);

    // Optional question image
    if (q.gambarSoalUrl) {
      const imgData = await loadImageAsBytes(q.gambarSoalUrl, 360);
      if (imgData) {
        children.push(
          new Paragraph({
            indent: { left: convertMillimetersToTwip(6.5) },
            spacing: { before: 40, after: 60 },
            children: [
              new ImageRun({
                type: imgData.type,
                data: imgData.bytes,
                transformation: { width: imgData.width, height: imgData.height },
              }),
            ],
          })
        );
      }
    }

    // Options A-E with exact hanging indent (left: 1.3cm, hanging: 0.65cm)
    for (const optKey of ['A', 'B', 'C', 'D', 'E'] as const) {
      const optText = (q.pilihan as any)?.[optKey] || '';
      const optImgUrl = q.pilihanGambarUrl?.[optKey];
      if (!optText && !optImgUrl && optKey === 'E') continue;

      const optBlocks = await renderContentWithInlineTables(optText, {
        prefix: `${optKey}.`,
        indent: INDENT_OPTION,
        alignment: AlignmentType.LEFT,
        renderAksaraAsImage: options.renderAksaraAsImage,
      });
      children.push(...optBlocks);

      if (optImgUrl) {
        const optImg = await loadImageAsBytes(optImgUrl, 220);
        if (optImg) {
          children.push(
            new Paragraph({
              indent: { left: convertMillimetersToTwip(13) },
              spacing: { before: 20, after: 40 },
              children: [
                new ImageRun({
                  type: optImg.type,
                  data: optImg.bytes,
                  transformation: { width: optImg.width, height: optImg.height },
                }),
              ],
            })
          );
        }
      }
    }
  }

  // Teacher Archive Page (Answer Key 2-block + Recap) when mode === 'guru'
  if (options.mode === 'guru' && sortedQuestions.length > 0) {
    const archiveBlocks = buildTeacherArchiveSection(sortedQuestions);
    children.push(...archiveBlocks);
  }

  const doc = new Document({
    sections: [
      {
        ...getSectionPageConfig(options.paperSize),
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const safeMapel = (assessment.mataPelajaran || 'Mapel').replace(/[^A-Za-z0-9_-]/g, '_');
  const safeKelas = (assessment.kelas || 'Kelas').replace(/[^A-Za-z0-9_-]/g, '_');
  const modeSuffix = options.mode === 'guru' ? 'Arsip_Guru' : 'Naskah_Siswa';
  const fileName = `${assessment.jenis}_${safeMapel}_${safeKelas}_${modeSuffix}_${options.paperSize}.docx`;
  triggerBlobDownload(blob, fileName);
  return blob;
}

// ============================================================================
// SUBJECT PROFILE TEMPLATE GENERATOR (.docx)
// ============================================================================

export async function generateTemplateDocx(
  profile: DocxTemplateProfile,
  schoolInfo: SchoolInfo,
  paperSize: DocxPaperSize = 'F4'
): Promise<Blob> {
  const profileTitles: Record<DocxTemplateProfile, { mapel: string; label: string }> = {
    umum: { mapel: 'Mata Pelajaran Umum', label: 'TEMPLATE_UMUM' },
    bahasa: { mapel: 'Bahasa Indonesia / Bahasa Inggris', label: 'TEMPLATE_BAHASA_WACANA' },
    eksakta: { mapel: 'Matematika / Fisika / Kimia', label: 'TEMPLATE_MATEMATIKA_EKSAKTA' },
    lampung: { mapel: 'Bahasa dan Aksara Lampung', label: 'TEMPLATE_AKSARA_LAMPUNG' },
  };

  const info = profileTitles[profile];
  const samplePassages: ReadingPassage[] = [];
  const sampleQuestions: MCQQuestionItem[] = [];

  if (profile === 'bahasa') {
    samplePassages.push({
      id: 'sample-pas-1',
      judul: 'Energi Terbarukan di Provinsi Lampung',
      teks: 'Lampung memiliki potensi energi terbarukan yang sangat melimpah, mulai dari tenaga surya, panas bumi, hingga bioenergi dari limbah pertanian singkong dan kelapa sawit. Pemanfaatan energi bersih secara berkelanjutan akan menekan emisi karbon sekaligus menggerakkan ekonomi desa.',
      nomorAwal: 1,
      nomorAkhir: 2,
      sumber: 'Sumber: Ringkasan Artikel Sains Lingkungan, 2026',
    });
    sampleQuestions.push(
      {
        nomor: 1,
        soal: 'Ide pokok paragraf bacaan di atas adalah ...',
        pilihan: {
          A: 'Kelangkaan bahan bakar fosil di Indonesia',
          B: 'Potensi dan manfaat energi terbarukan di Lampung',
          C: 'Pengolahan limbah singkong menjadi bahan pangan',
          D: 'Peningkatan emisi karbon di kawasan industri',
          E: 'Ekspor komoditas kelapa sawit ke mancanegara',
        },
        kunci: 'B',
        skor: 2,
        levelKognitif: 'LOTS',
        materiPokok: 'Menentukan Ide Pokok Teks',
        wacanaId: 'sample-pas-1',
      },
      {
        nomor: 2,
        soal: 'Manakah simpulan yang paling tepat berdasarkan wacana tersebut?',
        pilihan: {
          A: 'Energi bersih hanya berasal dari tenaga surya',
          B: 'Limbah pertanian tidak dapat dimanfaatkan kembali',
          C: 'Pengembangan energi terbarukan berdampak positif pada lingkungan dan ekonomi desa',
          D: 'Emisi karbon meningkat seiring penggunaan bioenergi',
          E: 'Panas bumi menjadi satu-satunya sumber listrik Lampung',
        },
        kunci: 'C',
        skor: 2,
        levelKognitif: 'HOTS',
        materiPokok: 'Menyimpulkan Isi Teks',
        wacanaId: 'sample-pas-1',
      }
    );
  } else if (profile === 'eksakta') {
    sampleQuestions.push(
      {
        nomor: 1,
        soal: 'Diketahui fungsi kuadrat $f(x) = x^{2} - 5x + 6$. Nilai dari $\\frac{f(4) + \\sqrt{16}}{2}$ adalah ...',
        pilihan: {
          A: '$2$',
          B: '$3$',
          C: '$4$',
          D: '$5$',
          E: '$6$',
        },
        kunci: 'B',
        skor: 2,
        levelKognitif: 'MOTS',
        materiPokok: 'Fungsi Kuadrat & Aljabar',
      },
      {
        nomor: 2,
        soal: 'Besar sudut $\\theta$ yang memenuhi $\\sin \\theta = \\frac{1}{2}$ untuk $0^{\\circ} \\le \\theta \\le 90^{\\circ}$ adalah ...',
        pilihan: {
          A: '$15^{\\circ}$',
          B: '$30^{\\circ}$',
          C: '$45^{\\circ}$',
          D: '$60^{\\circ}$',
          E: '$90^{\\circ}$',
        },
        kunci: 'B',
        skor: 2,
        levelKognitif: 'LOTS',
        materiPokok: 'Trigonometri Dasar',
      }
    );
  } else if (profile === 'lampung') {
    sampleQuestions.push(
      {
        nomor: 1,
        soal: 'Perhatikan tulisan Aksara Lampung berikut: <span class="aksara-lampung" data-font="Kaganga">\uA933\uA937\uA947\uA930\uA953 \uA936\uA948\uA935\uA953</span>. Bacaan Latin yang tepat adalah ...',
        pilihan: {
          A: 'Tabik pun',
          B: 'Lampung sai',
          C: 'Sikam pun',
          D: 'Mak ngedok',
          E: 'Gham pun',
        },
        kunci: 'A',
        skor: 2,
        levelKognitif: 'LOTS',
        materiPokok: 'Membaca Aksara Lampung',
      },
      {
        nomor: 2,
        soal: 'Anak huruf <em>nengen</em> pada aksara Lampung berfungsi untuk ...',
        pilihan: {
          A: 'Mengubah vokal menjadi i',
          B: 'Mengubah vokal menjadi u',
          C: 'Mematikan bunyi vokal huruf induk',
          D: 'Menambahkan akhiran -ng',
          E: 'Menambahkan akhiran -h',
        },
        kunci: 'C',
        skor: 2,
        levelKognitif: 'MOTS',
        materiPokok: 'Fungsi Anak Huruf Lampung',
      }
    );
  } else {
    sampleQuestions.push(
      {
        nomor: 1,
        soal: 'Tuliskan pertanyaan butir soal nomor 1 di sini dengan jelas dan terstruktur.',
        pilihan: {
          A: 'Pilihan jawaban A',
          B: 'Pilihan jawaban B',
          C: 'Pilihan jawaban C',
          D: 'Pilihan jawaban D',
          E: 'Pilihan jawaban E',
        },
        kunci: 'A',
        skor: 2,
        levelKognitif: 'LOTS',
        materiPokok: 'Kompetensi Dasar / Materi 1',
      },
      {
        nomor: 2,
        soal: '<table><tbody><tr><th>No</th><th>Variabel</th><th>Nilai</th></tr><tr><td>1</td><td>Sampel A</td><td>85</td></tr><tr><td>2</td><td>Sampel B</td><td>90</td></tr></tbody></table>Berdasarkan tabel di atas, simpulan yang tepat adalah ...',
        pilihan: {
          A: 'Pilihan jawaban A',
          B: 'Pilihan jawaban B',
          C: 'Pilihan jawaban C',
          D: 'Pilihan jawaban D',
          E: 'Pilihan jawaban E',
        },
        kunci: 'B',
        skor: 2,
        levelKognitif: 'HOTS',
        materiPokok: 'Analisis Data Tabel',
      }
    );
  }

  const dummyAsm: Assessment = {
    id: 'template-preview',
    jenis: 'ASAS',
    judul: `TEMPLATE BANK SOAL ${info.mapel.toUpperCase()}`,
    mataPelajaran: info.mapel,
    kelas: 'X / XI / XII',
    fase: 'Fase E',
    tahunAjaran: schoolInfo.tahunAjaranAktif || '2025/2026',
    semester: schoolInfo.semesterAktif || 'Genap',
    hariTanggal: 'Senin, ........................ 2026',
    pukul: '07.30 - 09.00 WIB',
    waktuMenit: 90,
    guruPengampu: 'Guru Mata Pelajaran',
    kktp: 75,
    jumlahSoal: sampleQuestions.length,
    petunjukUmum: '',
    essayRubrik: [],
    mcqQuestions: sampleQuestions,
    readingPassages: samplePassages,
    submissions: [],
  };

  return generateAssessmentDocx(dummyAsm, schoolInfo, {
    mode: 'guru',
    paperSize,
    renderAksaraAsImage: false,
  });
}
