import {
  AlignmentType,
  BorderStyle,
  Document,
  HeightRule,
  ImageRun,
  LeaderType,
  Math as DocxMath,
  Packer,
  PageOrientation,
  Paragraph,
  ParagraphChild,
  ShadingType,
  TabStopType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
  convertMillimetersToTwip,
} from 'docx';
import { latexToMath } from 'docx/math';
import { SchoolInfo } from '../types';
import {
  AstsEssayBank,
  AstsEssayItem,
  AstsPaperSize,
  AstsStimulusGroup,
  AstsSubjectProfile,
} from '../types/astsEssay';
import { renderAksaraLampungToPngBytes } from '../components/BankSoal/AksaraLampungPicker';

const FONT_TNR = 'Times New Roman';
const COLOR_BLACK = '000000';

const LINE_SINGLE = 240; // 1.0 spacing
const LINE_115 = 276; // 1.15 spacing
const SPACE_AFTER_3PT = 60;

const INDENT_QUESTION = {
  left: convertMillimetersToTwip(6.5),
  hanging: convertMillimetersToTwip(6.5),
};
const INDENT_SUB_QUESTION = {
  left: convertMillimetersToTwip(13),
  hanging: convertMillimetersToTwip(6.5),
};

// ============================================================================
// IMAGE HELPERS
// ============================================================================

async function loadImageAsBytes(
  src?: string,
  maxWidthPx: number = 500
): Promise<{ bytes: Uint8Array; width: number; height: number; type: 'png' | 'jpg' | 'gif' } | null> {
  if (!src) return null;
  try {
    let bytes: Uint8Array | null = null;
    let type: 'png' | 'jpg' | 'gif' = 'png';

    if (src.startsWith('data:image/')) {
      const m = src.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,([\s\S]+)$/);
      if (!m) return null;
      const mimeSub = m[1].toLowerCase();
      if (mimeSub === 'jpeg' || mimeSub === 'jpg') type = 'jpg';
      else if (mimeSub === 'gif') type = 'gif';
      else type = 'png';

      const bin = atob(m[2].replace(/\s/g, ''));
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else if (/^https?:\/\//i.test(src) || src.startsWith('/')) {
      const res = await fetch(src);
      if (!res.ok) return null;
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('jpeg') || ct.includes('jpg')) type = 'jpg';
      else if (ct.includes('gif')) type = 'gif';
      else type = 'png';
      bytes = new Uint8Array(await res.arrayBuffer());
    }

    if (!bytes || bytes.length === 0) return null;
    const dims = await measureImage(src, maxWidthPx);
    return { bytes, width: dims.width, height: dims.height, type };
  } catch {
    return null;
  }
}

async function measureImage(src: string, maxWidthPx: number): Promise<{ width: number; height: number }> {
  if (typeof Image === 'undefined') {
    return { width: Math.min(240, maxWidthPx), height: 140 };
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const natW = img.naturalWidth || 260;
      const natH = img.naturalHeight || 150;
      const targetW = Math.min(maxWidthPx, Math.max(44, natW));
      const ratio = natH / Math.max(1, natW);
      const targetH = Math.max(28, Math.round(targetW * ratio));
      resolve({ width: targetW, height: Math.min(380, targetH) });
    };
    img.onerror = () => resolve({ width: Math.min(240, maxWidthPx), height: 140 });
    img.src = src;
  });
}

// ============================================================================
// INLINE HTML + LATEX OMML + AKSARA LAMPUNG CONVERTER
// ============================================================================

function safeLatexToDocxMath(latex: string): ParagraphChild {
  const clean = latex.trim();
  try {
    const comps = latexToMath(clean);
    return new DocxMath({ children: [...comps] });
  } catch {
    return new TextRun({
      text: clean,
      font: FONT_TNR,
      size: 22,
      color: COLOR_BLACK,
      italics: true,
    });
  }
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

interface InlineRunStyle {
  sizeHalfPt: number;
  bold: boolean;
  italics: boolean;
  underline: boolean;
  strike: boolean;
  superScript: boolean;
  subScript: boolean;
  font?: string;
  renderAksaraAsImage: boolean;
}

async function tokensToRuns(
  htmlFragment: string,
  style: InlineRunStyle
): Promise<ParagraphChild[]> {
  const out: ParagraphChild[] = [];
  const tokenRegex =
    /(<br\s*\/?>|<span\s+class=["'][^"']*aksara-lampung[^"']*["'][^>]*>[\s\S]*?<\/span>|<\/?(?:b|strong|i|em|u|s|del|sup|sub|span|p|div)[^>]*>|\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/gi;

  let b = style.bold;
  let it = style.italics;
  let u = style.underline;
  let s = style.strike;
  let sup = style.superScript;
  let sub = style.subScript;

  let lastIdx = 0;
  let match: RegExpExecArray | null;

  const pushText = async (rawText: string) => {
    const decoded = decodeHtmlEntities(rawText);
    if (!decoded) return;

    // Split out stray Unicode Aksara Lampung characters even outside explicit span
    const lampungUnicodeRegex = /([\uA930-\uA95F]+(?:\s+[\uA930-\uA95F]+)*)/g;
    let pLast = 0;
    let uMatch: RegExpExecArray | null;
    while ((uMatch = lampungUnicodeRegex.exec(decoded)) !== null) {
      if (uMatch.index > pLast) {
        out.push(
          new TextRun({
            text: decoded.slice(pLast, uMatch.index),
            font: style.font || FONT_TNR,
            size: style.sizeHalfPt,
            color: COLOR_BLACK,
            bold: b,
            italics: it,
            underline: u ? { type: 'single', color: COLOR_BLACK } : undefined,
            strike: s,
            superScript: sup,
            subScript: sub,
          })
        );
      }
      const uText = uMatch[1];
      if (style.renderAksaraAsImage) {
        const png = await renderAksaraLampungToPngBytes(uText, 'unicode', 32);
        if (png) {
          out.push(
            new ImageRun({
              type: 'png',
              data: png.bytes,
              transformation: {
                width: Math.max(24, Math.round(png.width * 0.48)),
                height: Math.max(16, Math.round(png.height * 0.48)),
              },
            })
          );
          pLast = lampungUnicodeRegex.lastIndex;
          continue;
        }
      }
      out.push(
        new TextRun({
          text: uText,
          font: 'Noto Sans Rejang',
          size: style.sizeHalfPt + 2,
          color: COLOR_BLACK,
          bold: b,
        })
      );
      pLast = lampungUnicodeRegex.lastIndex;
    }

    if (pLast < decoded.length) {
      out.push(
        new TextRun({
          text: decoded.slice(pLast),
          font: style.font || FONT_TNR,
          size: style.sizeHalfPt,
          color: COLOR_BLACK,
          bold: b,
          italics: it,
          underline: u ? { type: 'single', color: COLOR_BLACK } : undefined,
          strike: s,
          superScript: sup,
          subScript: sub,
        })
      );
    }
  };

  while ((match = tokenRegex.exec(htmlFragment)) !== null) {
    if (match.index > lastIdx) {
      await pushText(htmlFragment.slice(lastIdx, match.index));
    }

    const tok = match[0];
    const lower = tok.toLowerCase();

    if (lower.startsWith('<br')) {
      out.push(new TextRun({ break: 1 }));
    } else if (lower.startsWith('<span') && lower.includes('aksara-lampung')) {
      const fontM = tok.match(/data-font=["']([^"']+)["']/i);
      const modeM = tok.match(/data-mode=["']([^"']+)["']/i);
      const fontName = fontM?.[1] || 'Aksara Lampung';
      const innerRaw = tok.replace(/^<span[^>]*>/i, '').replace(/<\/span>$/i, '');
      const innerPlain = decodeHtmlEntities(innerRaw.replace(/<[^>]+>/g, ''));
      const mode: 'unicode' | 'font_kaganga' =
        modeM?.[1] === 'font_kaganga'
          ? 'font_kaganga'
          : /[\uA930-\uA95F]/.test(innerPlain)
          ? 'unicode'
          : 'font_kaganga';

      if (style.renderAksaraAsImage && innerPlain.trim()) {
        const png = await renderAksaraLampungToPngBytes(innerPlain, mode, 34);
        if (png) {
          out.push(
            new ImageRun({
              type: 'png',
              data: png.bytes,
              transformation: {
                width: Math.max(24, Math.round(png.width * 0.48)),
                height: Math.max(16, Math.round(png.height * 0.48)),
              },
            })
          );
        } else {
          out.push(
            new TextRun({
              text: innerPlain,
              font: mode === 'unicode' ? 'Noto Sans Rejang' : fontName,
              size: style.sizeHalfPt + 4,
              color: COLOR_BLACK,
            })
          );
        }
      } else {
        out.push(
          new TextRun({
            text: innerPlain,
            font: mode === 'unicode' ? 'Noto Sans Rejang' : fontName,
            size: style.sizeHalfPt + 4,
            color: COLOR_BLACK,
          })
        );
      }
    } else if (lower === '<b>' || lower === '<strong>') b = true;
    else if (lower === '</b>' || lower === '</strong>') b = false;
    else if (lower === '<i>' || lower === '<em>') it = true;
    else if (lower === '</i>' || lower === '</em>') it = false;
    else if (lower === '<u>') u = true;
    else if (lower === '</u>') u = false;
    else if (lower === '<s>' || lower === '<del>') s = true;
    else if (lower === '</s>' || lower === '</del>') s = false;
    else if (lower === '<sup>') sup = true;
    else if (lower === '</sup>') sup = false;
    else if (lower === '<sub>') sub = true;
    else if (lower === '</sub>') sub = false;
    else if (tok.startsWith('$$') && tok.endsWith('$$')) {
      out.push(safeLatexToDocxMath(tok.slice(2, -2)));
    } else if (tok.startsWith('$') && tok.endsWith('$')) {
      out.push(safeLatexToDocxMath(tok.slice(1, -1)));
    }

    lastIdx = tokenRegex.lastIndex;
  }

  if (lastIdx < htmlFragment.length) {
    await pushText(htmlFragment.slice(lastIdx));
  }

  if (out.length === 0) {
    out.push(new TextRun({ text: '', font: FONT_TNR, size: style.sizeHalfPt, color: COLOR_BLACK }));
  }

  return out;
}

function parseHtmlTableToDocxTable(
  tableHtml: string,
  renderAksaraAsImage: boolean
): Promise<Table | null> {
  if (typeof DOMParser === 'undefined') return Promise.resolve(null);
  return (async () => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(tableHtml, 'text/html');
    const trs = Array.from(doc.querySelectorAll('tr'));
    if (trs.length === 0) return null;

    const borderThin = { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK };
    const rows: TableRow[] = [];

    for (let rIdx = 0; rIdx < trs.length; rIdx++) {
      const cells = Array.from(trs[rIdx].querySelectorAll('th, td'));
      const docxCells: TableCell[] = [];
      for (const cell of cells) {
        const isHeader = cell.tagName.toLowerCase() === 'th' || rIdx === 0;
        const colSpan = Math.max(1, parseInt(cell.getAttribute('colspan') || '1', 10));
        const runs = await tokensToRuns(cell.innerHTML || '', {
          sizeHalfPt: 20,
          bold: isHeader,
          italics: false,
          underline: false,
          strike: false,
          superScript: false,
          subScript: false,
          renderAksaraAsImage,
        });
        docxCells.push(
          new TableCell({
            columnSpan: colSpan > 1 ? colSpan : undefined,
            verticalAlign: VerticalAlign.CENTER,
            shading: isHeader ? { type: ShadingType.CLEAR, fill: 'F1F5F9', color: 'auto' } : undefined,
            borders: {
              top: borderThin,
              bottom: borderThin,
              left: borderThin,
              right: borderThin,
            },
            margins: {
              top: convertMillimetersToTwip(1.5),
              bottom: convertMillimetersToTwip(1.5),
              left: convertMillimetersToTwip(2.2),
              right: convertMillimetersToTwip(2.2),
            },
            children: [
              new Paragraph({
                alignment: isHeader ? AlignmentType.CENTER : AlignmentType.LEFT,
                spacing: { before: 0, after: 0, line: LINE_115 },
                children: runs,
              }),
            ],
          })
        );
      }
      if (docxCells.length > 0) rows.push(new TableRow({ children: docxCells }));
    }

    if (rows.length === 0) return null;
    return new Table({
      width: { size: 96, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.AUTOFIT,
      rows,
    });
  })();
}

async function renderContentBlocks(
  rawContent: string,
  options: {
    prefix?: string;
    boldPrefix?: boolean;
    indent?: { left?: number; hanging?: number };
    alignment?: (typeof AlignmentType)[keyof typeof AlignmentType];
    sizeHalfPt?: number;
    renderAksaraAsImage?: boolean;
    preserveLineBreaks?: boolean;
  } = {}
): Promise<Array<Paragraph | Table>> {
  const blocks: Array<Paragraph | Table> = [];
  const sizeHalfPt = options.sizeHalfPt ?? 22; // 11pt
  const align = options.alignment ?? AlignmentType.JUSTIFIED;
  const renderImg = Boolean(options.renderAksaraAsImage);

  // Convert markdown bold/italic subtly if user edited plain text manually
  const prepped = (rawContent || '')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<i>$2</i>');

  const segments = prepped.split(/(<table[\s\S]*?<\/table>)/gi);
  let prefixApplied = false;

  for (const seg of segments) {
    if (!seg.trim()) continue;
    if (seg.toLowerCase().startsWith('<table')) {
      const tbl = await parseHtmlTableToDocxTable(seg, renderImg);
      if (tbl) blocks.push(tbl);
      continue;
    }

    const lines = options.preserveLineBreaks ? [seg] : seg.split(/\n+/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed && prefixApplied) continue;
      const runs: ParagraphChild[] = [];
      if (!prefixApplied && options.prefix) {
        prefixApplied = true;
        runs.push(
          new TextRun({
            text: `${options.prefix}\t`,
            font: FONT_TNR,
            size: sizeHalfPt,
            bold: Boolean(options.boldPrefix),
            color: COLOR_BLACK,
          })
        );
      }
      const contentRuns = await tokensToRuns(trimmed.replace(/\n/g, '<br/>'), {
        sizeHalfPt,
        bold: false,
        italics: false,
        underline: false,
        strike: false,
        superScript: false,
        subScript: false,
        renderAksaraAsImage: renderImg,
      });
      runs.push(...contentRuns);

      blocks.push(
        new Paragraph({
          alignment: align,
          indent: options.indent,
          spacing: { before: 0, after: SPACE_AFTER_3PT, line: LINE_115 },
          children: runs,
        })
      );
    }
  }

  if (blocks.length === 0 && options.prefix) {
    blocks.push(
      new Paragraph({
        alignment: align,
        indent: options.indent,
        spacing: { before: 0, after: SPACE_AFTER_3PT, line: LINE_115 },
        children: [
          new TextRun({
            text: `${options.prefix}\t`,
            font: FONT_TNR,
            size: sizeHalfPt,
            bold: Boolean(options.boldPrefix),
            color: COLOR_BLACK,
          }),
        ],
      })
    );
  }

  return blocks;
}

// ============================================================================
// PAGE SETUP & OFFICIAL KOP SURAT BUILDER (SMAN 3 TUMIJAJAR)
// ============================================================================

function getAstsSectionPageConfig(paperSize: AstsPaperSize) {
  // F4 = 21.5 cm x 33.0 cm; A4 = 21.0 cm x 29.7 cm
  const widthMm = paperSize === 'F4' ? 215 : 210;
  const heightMm = paperSize === 'F4' ? 330 : 297;
  return {
    printableWidthTwips: convertMillimetersToTwip(widthMm - 20 - 15), // Left 2.0cm, Right 1.5cm
    properties: {
      page: {
        size: {
          width: convertMillimetersToTwip(widthMm),
          height: convertMillimetersToTwip(heightMm),
          orientation: PageOrientation.PORTRAIT,
        },
        margin: {
          top: convertMillimetersToTwip(15), // 1.5 cm
          bottom: convertMillimetersToTwip(15), // 1.5 cm
          left: convertMillimetersToTwip(20), // 2.0 cm
          right: convertMillimetersToTwip(15), // 1.5 cm
        },
      },
    },
  };
}

async function buildOfficialAstsHeader(
  schoolInfo: SchoolInfo,
  bank: AstsEssayBank,
  modeLabel: 'SOAL_SISWA' | 'KUNCI_GURU'
): Promise<Array<Paragraph | Table>> {
  const blocks: Array<Paragraph | Table> = [];
  const noBorders = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  };

  const legacyLogoRe = /(n1vlpFS|n1vlf2t|nl0FZGe|nl02Et1)/i;
  const provUrl =
    schoolInfo.logoProvinsiUrl && !legacyLogoRe.test(schoolInfo.logoProvinsiUrl)
      ? schoolInfo.logoProvinsiUrl
      : 'https://iili.io/onSxUHF.png';
  const sekUrl =
    schoolInfo.logoSekolahUrl && !legacyLogoRe.test(schoolInfo.logoSekolahUrl)
      ? schoolInfo.logoSekolahUrl
      : 'https://iili.io/onSzezG.png';

  const [provLogo, sekLogo] = await Promise.all([
    loadImageAsBytes(provUrl, 68),
    loadImageAsBytes(sekUrl, 68),
  ]);

  // 1. 3-Column Official Kop Surat (Pure Black #000000, line spacing 1.0)
  blocks.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      borders: noBorders,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 13, type: WidthType.PERCENTAGE },
              verticalAlign: VerticalAlign.CENTER,
              borders: noBorders,
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 0 },
                  children: provLogo
                    ? [
                        new ImageRun({
                          type: provLogo.type,
                          data: provLogo.bytes,
                          transformation: { width: 58, height: 64 },
                        }),
                      ]
                    : [],
                }),
              ],
            }),
            new TableCell({
              width: { size: 74, type: WidthType.PERCENTAGE },
              verticalAlign: VerticalAlign.CENTER,
              borders: noBorders,
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 0, line: LINE_SINGLE },
                  children: [
                    new TextRun({
                      text: (schoolInfo.provinsiText || 'PEMERINTAH PROVINSI LAMPUNG').toUpperCase(),
                      font: FONT_TNR,
                      size: 26, // 13pt Bold
                      bold: true,
                      color: COLOR_BLACK,
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 0, line: LINE_SINGLE },
                  children: [
                    new TextRun({
                      text: (schoolInfo.namaSekolah || 'SMA NEGERI 3 TUMIJAJAR').toUpperCase(),
                      font: FONT_TNR,
                      size: 30, // 15pt Bold
                      bold: true,
                      color: COLOR_BLACK,
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 20, after: 0, line: LINE_SINGLE },
                  children: [
                    new TextRun({
                      text: `NPSN : ${schoolInfo.npsn || '69955116'} - NSS: ${schoolInfo.nss || '30.1.1812.02.021'} - AKREDITASI "${schoolInfo.akreditasi || 'B'}"`,
                      font: FONT_TNR,
                      size: 19, // 9.5pt
                      bold: true,
                      color: COLOR_BLACK,
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 0, line: LINE_SINGLE },
                  children: [
                    new TextRun({
                      text:
                        schoolInfo.alamat ||
                        'Alamat : Tiyuh Makarti Suku 3, Kec. Tumijajar, Kab. Tulang Bawang Barat, Lampung Kode Pos 34794',
                      font: FONT_TNR,
                      size: 18, // 9pt
                      italics: true,
                      color: COLOR_BLACK,
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 0, line: LINE_SINGLE },
                  children: [
                    new TextRun({
                      text: `E-mail : ${schoolInfo.email || 'smantitumijajar@gmail.com'} - Website : ${schoolInfo.website || 'https://sman3tumijajar.sch.id/'}`,
                      font: FONT_TNR,
                      size: 18, // 9pt Pure Black (NO blue/gray hyperlink color)
                      color: COLOR_BLACK,
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: 13, type: WidthType.PERCENTAGE },
              verticalAlign: VerticalAlign.CENTER,
              borders: noBorders,
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 0 },
                  children: sekLogo
                    ? [
                        new ImageRun({
                          type: sekLogo.type,
                          data: sekLogo.bytes,
                          transformation: { width: 58, height: 64 },
                        }),
                      ]
                    : [],
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  // 2. Thick-Thin Double Kop Border
  blocks.push(
    new Paragraph({
      spacing: { before: 40, after: 120 },
      border: {
        bottom: {
          style: BorderStyle.THICK_THIN_MEDIUM_GAP,
          size: 18,
          color: COLOR_BLACK,
          space: 1,
        },
      },
      children: [],
    })
  );

  // 3. Dynamic Official Exam Title
  const topTitle =
    modeLabel === 'KUNCI_GURU'
      ? 'KUNCI JAWABAN DAN PEDOMAN PENSKORAN'
      : 'LEMBAR SOAL DAN LEMBAR JAWABAN';
  const subTitle = `ASESMEN SUMATIF TENGAH SEMESTER (STS) ${bank.semester.toUpperCase()} T.P ${bank.tahunAjaran}`;

  blocks.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 20, line: LINE_SINGLE },
      children: [
        new TextRun({
          text: topTitle,
          font: FONT_TNR,
          size: 23, // 11.5pt Bold
          bold: true,
          color: COLOR_BLACK,
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 140, line: LINE_SINGLE },
      children: [
        new TextRun({
          text: subTitle,
          font: FONT_TNR,
          size: 23, // 11.5pt Bold
          bold: true,
          color: COLOR_BLACK,
        }),
      ],
    })
  );

  // 4. Precision 2-Column Metadata Header (Tab stops ensure colons ":" align identically!)
  const makeIdentityCellLine = (label: string, value: string, boldVal = false) =>
    new Paragraph({
      tabStops: [
        {
          type: TabStopType.LEFT,
          position: convertMillimetersToTwip(26),
        },
      ],
      spacing: { before: 15, after: 15, line: LINE_SINGLE },
      children: [
        new TextRun({ text: label, font: FONT_TNR, size: 22, color: COLOR_BLACK }),
        new TextRun({ text: `\t: ${value}`, font: FONT_TNR, size: 22, bold: boldVal, color: COLOR_BLACK }),
      ],
    });

  const makeRightStudentLine = (label: string, val: string) =>
    new Paragraph({
      tabStops: [
        {
          type: TabStopType.LEFT,
          position: convertMillimetersToTwip(18),
        },
      ],
      spacing: { before: 15, after: 15, line: LINE_SINGLE },
      children: [
        new TextRun({ text: label, font: FONT_TNR, size: 22, color: COLOR_BLACK }),
        new TextRun({ text: `\t: ${val}`, font: FONT_TNR, size: 22, color: COLOR_BLACK }),
      ],
    });

  blocks.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      borders: noBorders,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 56, type: WidthType.PERCENTAGE },
              borders: noBorders,
              verticalAlign: VerticalAlign.TOP,
              children: [
                makeIdentityCellLine('Mata Pelajaran', bank.mataPelajaran || '-', true),
                makeIdentityCellLine('Kelas', bank.kelas || '-'),
                makeIdentityCellLine('Hari / Tanggal', bank.hariTanggal || '-'),
                makeIdentityCellLine('Pukul', bank.pukul || '-'),
                makeIdentityCellLine('Waktu', `${bank.waktuMenit || 90} Menit`),
              ],
            }),
            new TableCell({
              width: { size: 44, type: WidthType.PERCENTAGE },
              borders: noBorders,
              verticalAlign: VerticalAlign.TOP,
              children:
                modeLabel === 'KUNCI_GURU'
                  ? [
                      makeRightStudentLine('Guru Mapel', bank.guruPengampu || '-'),
                      makeRightStudentLine('Jumlah Soal', `${bank.items.length} Butir Essay`),
                      makeRightStudentLine('Total Skor', `${bank.totalMaxScore || 100} Poin`),
                      makeRightStudentLine('KKTP', `${bank.kktp || 75}`),
                    ]
                  : [
                      makeRightStudentLine('Nama', '............................................'),
                      makeRightStudentLine('Nomor', '............................................'),
                      makeRightStudentLine('Nilai', '............................................'),
                    ],
            }),
          ],
        }),
      ],
    })
  );

  // 5. Bold Instruction Line
  if (modeLabel === 'SOAL_SISWA') {
    blocks.push(
      new Paragraph({
        spacing: { before: 120, after: 100, line: LINE_115 },
        children: [
          new TextRun({
            text: bank.instructionText || 'Jawab dan jelaskan Soal berikut dengan tepat dan jelas!',
            font: FONT_TNR,
            size: 22, // 11pt Bold
            bold: true,
            color: COLOR_BLACK,
          }),
        ],
      })
    );
  } else {
    blocks.push(
      new Paragraph({
        spacing: { before: 100, after: 100 },
        border: {
          bottom: { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK },
        },
        children: [],
      })
    );
  }

  return blocks;
}

// ============================================================================
// STIMULUS BLOCK RENDERER
// ============================================================================

async function buildAstsStimulusBlocks(
  stim: AstsStimulusGroup,
  renderAksaraAsImage: boolean
): Promise<Array<Paragraph | Table>> {
  const out: Array<Paragraph | Table> = [];

  if (stim.instruksi) {
    out.push(
      new Paragraph({
        spacing: { before: 100, after: 60, line: LINE_115 },
        children: [
          new TextRun({
            text: stim.instruksi,
            font: FONT_TNR,
            size: 22,
            bold: true,
            italics: true,
            color: COLOR_BLACK,
          }),
        ],
      })
    );
  }

  const innerChildren: Array<Paragraph | Table> = [];

  if (stim.judul) {
    innerChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 60, line: LINE_115 },
        children: [
          new TextRun({
            text: stim.judul,
            font: FONT_TNR,
            size: 22,
            bold: true,
            color: COLOR_BLACK,
          }),
        ],
      })
    );
  }

  if (stim.gambarUrl) {
    const img = await loadImageAsBytes(stim.gambarUrl, 440);
    if (img) {
      innerChildren.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 40, after: 60 },
          children: [
            new ImageRun({
              type: img.type,
              data: img.bytes,
              transformation: { width: img.width, height: img.height },
            }),
          ],
        })
      );
    }
  }

  if (stim.teksHtml) {
    const textBlocks = await renderContentBlocks(stim.teksHtml, {
      alignment: AlignmentType.JUSTIFIED,
      sizeHalfPt: 22,
      renderAksaraAsImage,
      preserveLineBreaks: true,
    });
    innerChildren.push(...textBlocks);
  }

  if (stim.sumber) {
    innerChildren.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: { before: 40, after: 0, line: LINE_115 },
        children: [
          new TextRun({
            text: stim.sumber,
            font: FONT_TNR,
            size: 18,
            italics: true,
            color: COLOR_BLACK,
          }),
        ],
      })
    );
  }

  if (innerChildren.length > 0) {
    const borderThin = { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK };
    out.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        layout: TableLayoutType.FIXED,
        rows: [
          new TableRow({
            children: [
              new TableCell({
                borders: {
                  top: borderThin,
                  bottom: borderThin,
                  left: borderThin,
                  right: borderThin,
                },
                margins: {
                  top: convertMillimetersToTwip(2.5),
                  bottom: convertMillimetersToTwip(2.5),
                  left: convertMillimetersToTwip(3.5),
                  right: convertMillimetersToTwip(3.5),
                },
                children: innerChildren,
              }),
            ],
          }),
        ],
      })
    );
    out.push(new Paragraph({ spacing: { before: 0, after: 80 }, children: [] }));
  }

  return out;
}

// ============================================================================
// BLOB DOWNLOAD HELPER
// ============================================================================

function triggerDocxDownload(blob: Blob, fileName: string) {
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

// ============================================================================
// PUBLIC GENERATOR 1: NASKAH SOAL & LEMBAR JAWABAN SISWA (.docx)
// ============================================================================

export async function generateAstsQuestionSheetDocx(
  bank: AstsEssayBank,
  schoolInfo: SchoolInfo
): Promise<Blob> {
  const sectionCfg = getAstsSectionPageConfig(bank.paperSize);
  const children: Array<Paragraph | Table> = await buildOfficialAstsHeader(
    schoolInfo,
    bank,
    'SOAL_SISWA'
  );

  const sortedItems = [...bank.items].sort((a, b) => a.number - b.number);
  const renderedStimIds = new Set<string>();

  for (const item of sortedItems) {
    const stim =
      item.stimulusGroup ||
      bank.stimulusGroups.find((g) => g.id === item.stimulusGroupId) ||
      bank.stimulusGroups.find((g) => item.number >= g.nomorAwal && item.number <= g.nomorAkhir);

    if (stim && !renderedStimIds.has(stim.id)) {
      renderedStimIds.add(stim.id);
      const stimBlocks = await buildAstsStimulusBlocks(stim, bank.renderAksaraAsImage);
      children.push(...stimBlocks);
    }

    // Images positioned BEFORE stem
    for (const imgAsset of item.images.filter((i) => i.position === 'before_stem')) {
      const img = await loadImageAsBytes(imgAsset.dataUrl, 440);
      if (img) {
        children.push(
          new Paragraph({
            indent: { left: convertMillimetersToTwip(6.5) },
            spacing: { before: 40, after: 60 },
            children: [
              new ImageRun({
                type: img.type,
                data: img.bytes,
                transformation: { width: img.width, height: img.height },
              }),
            ],
          })
        );
      }
    }

    // Question stem with exact 0.65cm hanging indent
    const qBlocks = await renderContentBlocks(item.questionHtml, {
      prefix: `${item.number}.`,
      boldPrefix: false,
      indent: INDENT_QUESTION,
      alignment: AlignmentType.JUSTIFIED,
      sizeHalfPt: 22, // 11pt
      renderAksaraAsImage: bank.renderAksaraAsImage,
    });
    children.push(...qBlocks);

    // Images inline / after_stem
    for (const imgAsset of item.images.filter(
      (i) => i.position === 'inline' || i.position === 'after_stem'
    )) {
      const img = await loadImageAsBytes(imgAsset.dataUrl, 440);
      if (img) {
        children.push(
          new Paragraph({
            indent: { left: convertMillimetersToTwip(6.5) },
            spacing: { before: 40, after: 60 },
            children: [
              new ImageRun({
                type: img.type,
                data: img.bytes,
                transformation: { width: img.width, height: img.height },
              }),
            ],
          })
        );
      }
    }

    // Sub-questions (a., b., c.) with nested 1.3cm / 0.65cm hanging indent
    for (const sq of item.subQuestions) {
      const subBlocks = await renderContentBlocks(sq.html, {
        prefix: `${sq.label}.`,
        boldPrefix: false,
        indent: INDENT_SUB_QUESTION,
        alignment: AlignmentType.JUSTIFIED,
        sizeHalfPt: 22,
        renderAksaraAsImage: bank.renderAksaraAsImage,
      });
      children.push(...subBlocks);

      for (const sImg of item.images.filter(
        (i) => i.position === 'sub_question' && i.subLabel === sq.label
      )) {
        const img = await loadImageAsBytes(sImg.dataUrl, 360);
        if (img) {
          children.push(
            new Paragraph({
              indent: { left: convertMillimetersToTwip(13) },
              spacing: { before: 20, after: 40 },
              children: [
                new ImageRun({
                  type: img.type,
                  data: img.bytes,
                  transformation: { width: img.width, height: img.height },
                }),
              ],
            })
          );
        }
      }
    }
  }

  // Integrated Dotted Answer Sheet ("Jawab:" + full-width dotted tab leaders)
  if (bank.includeDottedAnswerSheet) {
    children.push(
      new Paragraph({
        spacing: { before: 140, after: 60, line: LINE_115 },
        children: [
          new TextRun({
            text: 'Jawab:',
            font: FONT_TNR,
            size: 22,
            bold: true,
            color: COLOR_BLACK,
          }),
        ],
      })
    );

    const lineCount = Math.max(4, Math.min(36, bank.dottedLinesCount || 14));
    for (let i = 0; i < lineCount; i++) {
      children.push(
        new Paragraph({
          tabStops: [
            {
              type: TabStopType.RIGHT,
              position: sectionCfg.printableWidthTwips,
              leader: LeaderType.DOT,
            },
          ],
          spacing: { before: 40, after: 60, line: 340 },
          children: [
            new TextRun({
              text: '\t',
              font: FONT_TNR,
              size: 22,
              color: COLOR_BLACK,
            }),
          ],
        })
      );
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: sectionCfg.properties,
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const safeMapel = (bank.mataPelajaran || 'Mapel').replace(/[^A-Za-z0-9_-]/g, '_');
  const safeKelas = (bank.kelas || 'Kelas').replace(/[^A-Za-z0-9_-]/g, '_');
  triggerDocxDownload(blob, `STS_Soal_LJ_${safeMapel}_${safeKelas}_${bank.paperSize}.docx`);
  return blob;
}

// ============================================================================
// PUBLIC GENERATOR 2: KUNCI JAWABAN & PEDOMAN PENSKORAN (.docx)
// ============================================================================

export async function generateAstsAnswerKeyDocx(
  bank: AstsEssayBank,
  schoolInfo: SchoolInfo
): Promise<Blob> {
  const sectionCfg = getAstsSectionPageConfig(bank.paperSize);
  const children: Array<Paragraph | Table> = await buildOfficialAstsHeader(
    schoolInfo,
    bank,
    'KUNCI_GURU'
  );

  const sortedItems = [...bank.items].sort((a, b) => a.number - b.number);
  const borderThin = { style: BorderStyle.SINGLE, size: 6, color: COLOR_BLACK };
  const rows: TableRow[] = [
    new TableRow({
      tableHeader: true,
      children: [
        new TableCell({
          width: { size: 7, type: WidthType.PERCENTAGE },
          verticalAlign: VerticalAlign.CENTER,
          shading: { type: ShadingType.CLEAR, fill: 'E2E8F0', color: 'auto' },
          borders: { top: borderThin, bottom: borderThin, left: borderThin, right: borderThin },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [new TextRun({ text: 'No', font: FONT_TNR, size: 21, bold: true, color: COLOR_BLACK })],
            }),
          ],
        }),
        new TableCell({
          width: { size: 58, type: WidthType.PERCENTAGE },
          verticalAlign: VerticalAlign.CENTER,
          shading: { type: ShadingType.CLEAR, fill: 'E2E8F0', color: 'auto' },
          borders: { top: borderThin, bottom: borderThin, left: borderThin, right: borderThin },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new TextRun({
                  text: 'Uraian Kunci Jawaban',
                  font: FONT_TNR,
                  size: 21,
                  bold: true,
                  color: COLOR_BLACK,
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 25, type: WidthType.PERCENTAGE },
          verticalAlign: VerticalAlign.CENTER,
          shading: { type: ShadingType.CLEAR, fill: 'E2E8F0', color: 'auto' },
          borders: { top: borderThin, bottom: borderThin, left: borderThin, right: borderThin },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new TextRun({
                  text: 'Pedoman Penskoran',
                  font: FONT_TNR,
                  size: 21,
                  bold: true,
                  color: COLOR_BLACK,
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 10, type: WidthType.PERCENTAGE },
          verticalAlign: VerticalAlign.CENTER,
          shading: { type: ShadingType.CLEAR, fill: 'E2E8F0', color: 'auto' },
          borders: { top: borderThin, bottom: borderThin, left: borderThin, right: borderThin },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new TextRun({ text: 'Skor', font: FONT_TNR, size: 21, bold: true, color: COLOR_BLACK }),
              ],
            }),
          ],
        }),
      ],
    }),
  ];

  for (const item of sortedItems) {
    const ansBlocks: Array<Paragraph | Table> = [];
    if (item.answerKeyHtml?.trim()) {
      const rendered = await renderContentBlocks(item.answerKeyHtml, {
        alignment: AlignmentType.LEFT,
        sizeHalfPt: 20,
        renderAksaraAsImage: bank.renderAksaraAsImage,
      });
      ansBlocks.push(...rendered);
    }

    for (const sq of item.subQuestions) {
      if (sq.answerHtml?.trim()) {
        const subR = await renderContentBlocks(sq.answerHtml, {
          prefix: `${sq.label}.`,
          boldPrefix: true,
          indent: { left: convertMillimetersToTwip(5), hanging: convertMillimetersToTwip(5) },
          alignment: AlignmentType.LEFT,
          sizeHalfPt: 20,
          renderAksaraAsImage: bank.renderAksaraAsImage,
        });
        ansBlocks.push(...subR);
      }
    }

    for (const kImg of item.images.filter((i) => i.position === 'answer_key')) {
      const img = await loadImageAsBytes(kImg.dataUrl, 280);
      if (img) {
        ansBlocks.push(
          new Paragraph({
            spacing: { before: 40, after: 40 },
            children: [
              new ImageRun({
                type: img.type,
                data: img.bytes,
                transformation: { width: img.width, height: img.height },
              }),
            ],
          })
        );
      }
    }

    if (ansBlocks.length === 0) {
      ansBlocks.push(
        new Paragraph({
          children: [
            new TextRun({ text: '(Belum ada kunci jawaban)', font: FONT_TNR, size: 20, italics: true, color: COLOR_BLACK }),
          ],
        })
      );
    }

    rows.push(
      new TableRow({
        children: [
          new TableCell({
            verticalAlign: VerticalAlign.TOP,
            borders: { top: borderThin, bottom: borderThin, left: borderThin, right: borderThin },
            margins: { top: 80, bottom: 80, left: 60, right: 60 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: `${item.number}`, font: FONT_TNR, size: 20, bold: true, color: COLOR_BLACK })],
              }),
            ],
          }),
          new TableCell({
            verticalAlign: VerticalAlign.TOP,
            borders: { top: borderThin, bottom: borderThin, left: borderThin, right: borderThin },
            margins: { top: 80, bottom: 80, left: 100, right: 100 },
            children: ansBlocks,
          }),
          new TableCell({
            verticalAlign: VerticalAlign.TOP,
            borders: { top: borderThin, bottom: borderThin, left: borderThin, right: borderThin },
            margins: { top: 80, bottom: 80, left: 80, right: 80 },
            children: [
              new Paragraph({
                spacing: { before: 0, after: 0, line: LINE_115 },
                children: [
                  new TextRun({
                    text: item.scoringRubric || 'Skor penuh jika jawaban tepat dan lengkap.',
                    font: FONT_TNR,
                    size: 19,
                    color: COLOR_BLACK,
                  }),
                ],
              }),
            ],
          }),
          new TableCell({
            verticalAlign: VerticalAlign.TOP,
            borders: { top: borderThin, bottom: borderThin, left: borderThin, right: borderThin },
            margins: { top: 80, bottom: 80, left: 60, right: 60 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: `${item.maxScore || 0}`,
                    font: FONT_TNR,
                    size: 20,
                    bold: true,
                    color: COLOR_BLACK,
                  }),
                ],
              }),
            ],
          }),
        ],
      })
    );
  }

  const totalScore = sortedItems.reduce((s, it) => s + (Number(it.maxScore) || 0), 0);
  rows.push(
    new TableRow({
      height: { value: 380, rule: HeightRule.ATLEAST },
      children: [
        new TableCell({
          columnSpan: 3,
          verticalAlign: VerticalAlign.CENTER,
          shading: { type: ShadingType.CLEAR, fill: 'F1F5F9', color: 'auto' },
          borders: { top: borderThin, bottom: borderThin, left: borderThin, right: borderThin },
          margins: { top: 60, bottom: 60, left: 100, right: 100 },
          children: [
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              children: [
                new TextRun({
                  text: 'TOTAL SKOR MAKSIMAL',
                  font: FONT_TNR,
                  size: 20,
                  bold: true,
                  color: COLOR_BLACK,
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          verticalAlign: VerticalAlign.CENTER,
          shading: { type: ShadingType.CLEAR, fill: 'F1F5F9', color: 'auto' },
          borders: { top: borderThin, bottom: borderThin, left: borderThin, right: borderThin },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new TextRun({ text: `${totalScore}`, font: FONT_TNR, size: 21, bold: true, color: COLOR_BLACK }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      rows,
    })
  );

  const doc = new Document({
    sections: [
      {
        properties: sectionCfg.properties,
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const safeMapel = (bank.mataPelajaran || 'Mapel').replace(/[^A-Za-z0-9_-]/g, '_');
  const safeKelas = (bank.kelas || 'Kelas').replace(/[^A-Za-z0-9_-]/g, '_');
  triggerDocxDownload(blob, `STS_Kunci_Rubrik_${safeMapel}_${safeKelas}_${bank.paperSize}.docx`);
  return blob;
}

// ============================================================================
// PUBLIC GENERATOR 3: OFFICIAL ASTS TEMPLATE PROFILES (.docx)
// ============================================================================

export async function generateAstsTemplateDocx(
  profile: AstsSubjectProfile,
  schoolInfo: SchoolInfo,
  paperSize: AstsPaperSize = 'F4'
): Promise<Blob> {
  const profileMap: Record<AstsSubjectProfile, { mapel: string; items: AstsEssayItem[]; stims: AstsStimulusGroup[] }> = {
    umum: {
      mapel: 'Mata Pelajaran Umum (Pendidikan Pancasila / Sejarah / Ekonomi)',
      stims: [],
      items: [
        {
          id: 'tpl-u-1',
          number: 1,
          questionHtml:
            'Jelaskan tiga faktor utama yang mendorong terjadinya perubahan sosial di masyarakat pedesaan serta berikan contoh konkret di lingkungan sekitar Anda!\nKunci: Faktor teknologi informasi, pendidikan, dan mobilitas penduduk.\nSkor: 30',
          subQuestions: [],
          images: [],
          mathBlocks: [],
          aksaraLampungSegments: [],
          answerKeyHtml: 'Faktor teknologi informasi, pendidikan, dan mobilitas penduduk.',
          scoringRubric: 'Menyebutkan 3 faktor + contoh tepat = 30 poin.',
          maxScore: 30,
          subjectProfile: 'umum',
        },
        {
          id: 'tpl-u-2',
          number: 2,
          questionHtml: 'Perhatikan kasus keterbukaan informasi publik pada era digital saat ini:',
          subQuestions: [
            {
              id: 'tpl-u-2a',
              label: 'a',
              html: 'Analisislah dua dampak positif keterbukaan informasi bagi pelayanan publik di sekolah!',
              plainText: 'Analisislah dua dampak positif keterbukaan informasi bagi pelayanan publik di sekolah!',
            },
            {
              id: 'tpl-u-2b',
              label: 'b',
              html: 'Bagaimana cara menyaring berita hoaks sebelum disebarkan di media sosial?\nKunci: a. Transparansi dan kecepatan layanan. b. Verifikasi sumber resmi (cek fakta).\nSkor: 40',
              plainText: 'Bagaimana cara menyaring berita hoaks sebelum disebarkan di media sosial?',
            },
          ],
          images: [],
          mathBlocks: [],
          aksaraLampungSegments: [],
          answerKeyHtml: '',
          scoringRubric: '',
          maxScore: 40,
          subjectProfile: 'umum',
        },
      ],
    },
    bahasa: {
      mapel: 'Bahasa Indonesia / Bahasa Inggris',
      stims: [
        {
          id: 'tpl-b-stim',
          instruksi: 'Bacalah teks puisi berikut untuk menjawab soal nomor 1 sampai 2!',
          judul: 'Pagi di Tulang Bawang Barat',
          teksHtml:
            'Embun jatuh di ujung daun singkong,\nMenyapa langkah siswa menuju gerbang ilmu,\nDi atas tanah <i>Tiyuh Makarti</i> yang teduh,\nHarapan tumbuh bersama cahaya fajar.',
          plainText: 'Embun jatuh di ujung daun singkong...',
          sumber: 'Sumber: Antologi Karya Siswa SMAN 3 Tumijajar',
          nomorAwal: 1,
          nomorAkhir: 2,
        },
      ],
      items: [
        {
          id: 'tpl-b-1',
          number: 1,
          stimulusGroupId: 'tpl-b-stim',
          questionHtml:
            'Analisislah <u>suasana</u> dan dua <i>majas</i> yang terdapat pada kutipan puisi di atas!\nKunci: Suasana optimis/penuh harap; majas personifikasi ("Embun... menyapa langkah") dan metafora ("gerbang ilmu").\nSkor: 50',
          subQuestions: [],
          images: [],
          mathBlocks: [],
          aksaraLampungSegments: [],
          answerKeyHtml: '',
          scoringRubric: '',
          maxScore: 50,
          subjectProfile: 'bahasa',
        },
        {
          id: 'tpl-b-2',
          number: 2,
          stimulusGroupId: 'tpl-b-stim',
          questionHtml: 'Tuliskan amanat utama yang ingin disampaikan penyair kepada pelajar dalam puisi tersebut!\nKunci: Pelajar hendaknya menumbuhkan semangat belajar dan harapan sejak pagi.\nSkor: 50',
          subQuestions: [],
          images: [],
          mathBlocks: [],
          aksaraLampungSegments: [],
          answerKeyHtml: '',
          scoringRubric: '',
          maxScore: 50,
          subjectProfile: 'bahasa',
        },
      ],
    },
    eksakta: {
      mapel: 'Matematika / Fisika / Kimia',
      stims: [],
      items: [
        {
          id: 'tpl-e-1',
          number: 1,
          questionHtml:
            'Diketahui fungsi kuadrat $f(x) = x^2 - 6x + 8$ dan persamaan akar $\\sqrt{x + 3} = 5$.',
          subQuestions: [
            {
              id: 'tpl-e-1a',
              label: 'a',
              html: 'Tentukan titik puncak grafik fungsi $f(x)$ menggunakan rumus $x_p = -\\frac{b}{2a}$!',
              plainText: 'Tentukan titik puncak grafik fungsi f(x)!',
            },
            {
              id: 'tpl-e-1b',
              label: 'b',
              html: 'Hitunglah nilai integral tentu $\\int_{0}^{2} (3x^2 + 2x) \\, dx$!\nKunci: a. Titik puncak (3, -1). b. Hasil integral = 12.\nSkor: 50',
              plainText: 'Hitunglah nilai integral tentu!',
            },
          ],
          images: [],
          mathBlocks: [],
          aksaraLampungSegments: [],
          answerKeyHtml: '',
          scoringRubric: '',
          maxScore: 50,
          subjectProfile: 'eksakta',
        },
        {
          id: 'tpl-e-2',
          number: 2,
          questionHtml:
            'Sebuah larutan asam sulfat ($H_2SO_4$) memiliki konsentrasi $0{,}05 \\text{ M}$. Hitunglah nilai pH larutan tersebut jika diketahui $\\log 1 = 0$!\nKunci: $[H^+] = 2 \\times 0{,}05 = 10^{-1} \\text{ M}$, maka $pH = 1$.\nSkor: 50',
          subQuestions: [],
          images: [],
          mathBlocks: [],
          aksaraLampungSegments: [],
          answerKeyHtml: '',
          scoringRubric: '',
          maxScore: 50,
          subjectProfile: 'eksakta',
        },
      ],
    },
    lampung: {
      mapel: 'Bahasa Lampung',
      stims: [],
      items: [
        {
          id: 'tpl-l-1',
          number: 1,
          questionHtml:
            'Salinlah kalimat Aksara Lampung berikut ke dalam huruf Latin yang benar (Dialek Nyo / Api): <span class="aksara-lampung" data-font="Aksara Lampung" data-mode="unicode">ꤳꤷꥇꤰ꥓ ꤶꥈꤵ꥓</span> !\nKunci: Tabik pun.\nSkor: 50',
          subQuestions: [],
          images: [],
          mathBlocks: [],
          aksaraLampungSegments: [],
          answerKeyHtml: '',
          scoringRubric: '',
          maxScore: 50,
          subjectProfile: 'lampung',
        },
        {
          id: 'tpl-l-2',
          number: 2,
          questionHtml:
            'Tuliskan kalimat berikut menggunakan Aksara Lampung Kaganga yang tepat (Anda dapat mengetik melalui Panel Aksara Lampung SiMantri): "Lampung Sai Bumi Ruwa Jurai".\nKunci: <span class="aksara-lampung" data-font="Aksara Lampung" data-mode="unicode">ꤽꤸ꥓ꤶꥈꥏ ꤿꤹꥊ ꤷꥈꤸꥇ ꤼꥈꤿ ꤺꥈꤼꤹꥊ</span>\nSkor: 50',
          subQuestions: [],
          images: [],
          mathBlocks: [],
          aksaraLampungSegments: [],
          answerKeyHtml: '',
          scoringRubric: '',
          maxScore: 50,
          subjectProfile: 'lampung',
        },
      ],
    },
  };

  const chosen = profileMap[profile];
  const dummyBank: AstsEssayBank = {
    id: `tpl-${profile}`,
    title: `TEMPLATE RESMI ASTS ${profile.toUpperCase()}`,
    jenis: 'ASTS',
    tahunAjaran: schoolInfo.tahunAjaranAktif || '2026/2027',
    semester: schoolInfo.semesterAktif || 'Ganjil',
    kelas: 'X.1',
    mataPelajaran: chosen.mapel,
    guruPengampu: 'Guru Mata Pelajaran',
    hariTanggal: 'Senin, ........................ 2026',
    pukul: '07.30 - 09.00 WIB',
    waktuMenit: 90,
    kktp: 75,
    instructionText: 'Jawab dan jelaskan Soal berikut dengan tepat dan jelas!',
    subjectProfile: profile,
    paperSize,
    includeDottedAnswerSheet: true,
    dottedLinesCount: 10,
    renderAksaraAsImage: false,
    items: chosen.items,
    stimulusGroups: chosen.stims,
    totalMaxScore: chosen.items.reduce((s, it) => s + it.maxScore, 0),
    updatedAt: new Date().toISOString(),
  };

  const sectionCfg = getAstsSectionPageConfig(paperSize);
  const children: Array<Paragraph | Table> = await buildOfficialAstsHeader(
    schoolInfo,
    dummyBank,
    'SOAL_SISWA'
  );

  // Add subtle template guide note
  children.push(
    new Paragraph({
      spacing: { before: 40, after: 100, line: LINE_115 },
      children: [
        new TextRun({
          text: '[PANDUAN TEMPLATE: Ganti contoh soal di bawah sesuai kebutuhan. Penanda "Kunci:" dan "Skor:" bersifat opsional bila ingin upload 1 file terpadu; Anda juga dapat menghapusnya jika mengunggah File Kunci Jawaban secara terpisah.]',
          font: FONT_TNR,
          size: 19,
          italics: true,
          color: COLOR_BLACK,
        }),
      ],
    })
  );

  const renderedStimIds = new Set<string>();
  for (const item of dummyBank.items) {
    const stim = dummyBank.stimulusGroups.find((g) => g.id === item.stimulusGroupId);
    if (stim && !renderedStimIds.has(stim.id)) {
      renderedStimIds.add(stim.id);
      children.push(...(await buildAstsStimulusBlocks(stim, false)));
    }
    children.push(
      ...(await renderContentBlocks(item.questionHtml, {
        prefix: `${item.number}.`,
        indent: INDENT_QUESTION,
        alignment: AlignmentType.JUSTIFIED,
        sizeHalfPt: 22,
        renderAksaraAsImage: false,
      }))
    );
    for (const sq of item.subQuestions) {
      children.push(
        ...(await renderContentBlocks(sq.html, {
          prefix: `${sq.label}.`,
          indent: INDENT_SUB_QUESTION,
          alignment: AlignmentType.JUSTIFIED,
          sizeHalfPt: 22,
          renderAksaraAsImage: false,
        }))
      );
    }
  }

  // Add dotted answer sheet sample
  children.push(
    new Paragraph({
      spacing: { before: 120, after: 40 },
      children: [
        new TextRun({ text: 'Jawab:', font: FONT_TNR, size: 22, bold: true, color: COLOR_BLACK }),
      ],
    })
  );
  for (let i = 0; i < 8; i++) {
    children.push(
      new Paragraph({
        tabStops: [{ type: TabStopType.RIGHT, position: sectionCfg.printableWidthTwips, leader: LeaderType.DOT }],
        spacing: { before: 40, after: 60, line: 340 },
        children: [new TextRun({ text: '\t', font: FONT_TNR, size: 22, color: COLOR_BLACK })],
      })
    );
  }

  const doc = new Document({
    sections: [{ properties: sectionCfg.properties, children }],
  });

  const blob = await Packer.toBlob(doc);
  triggerDocxDownload(blob, `Template_Resmi_ASTS_${profile.toUpperCase()}_${paperSize}.docx`);
  return blob;
}
