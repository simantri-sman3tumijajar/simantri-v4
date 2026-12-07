import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { EssayRubricItem, MCQQuestionItem, ReadingPassage } from '../types';

export interface ParsedImageAsset {
  rId: string;
  target: string;
  dataUrl: string;
  isCorruptOrDark: boolean;
  warning?: string;
}

export interface ParsedAnswerKeyEntry {
  nomor: number;
  kunci: string;
  levelKognitif?: 'LOTS' | 'MOTS' | 'HOTS';
  materiPokok?: string;
}

export interface ParsedQuestionAudit {
  nomor: number;
  status: 'valid' | 'warning';
  warnings: string[];
  hasFormula: boolean;
  hasImage: boolean;
  hasTable: boolean;
  hasAksaraLampung: boolean;
  hasStimulus: boolean;
}

export interface DocxParseMetadata {
  mataPelajaran?: string;
  kelas?: string;
  hariTanggal?: string;
  waktuMenit?: number;
  judul?: string;
  detectedKeySource: 'table' | 'list' | 'inline' | 'none';
  hasAksaraLampung: boolean;
  formulaCount: number;
  imageCount: number;
  darkImageCount: number;
  stimulusCount: number;
  rawAuditByNomor: Record<number, ParsedQuestionAudit>;
}

export interface SmartDocxParseResult {
  mcqQuestions: MCQQuestionItem[];
  essayRubrik: EssayRubricItem[];
  readingPassages: ReadingPassage[];
  metadata: DocxParseMetadata;
  warnings: string[];
}

// ============================================================================
// XML & TEXT HELPERS
// ============================================================================

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';

function localName(el: Element | null | undefined): string {
  if (!el) return '';
  return (el.localName || el.nodeName.split(':').pop() || '').toLowerCase();
}

function getWAttr(el: Element | null | undefined, attr: string): string {
  if (!el) return '';
  return (
    el.getAttribute(`w:${attr}`) ||
    el.getAttributeNS(W_NS, attr) ||
    el.getAttribute(attr) ||
    ''
  );
}

function getChildElements(el: Element | null | undefined, targetLocalName?: string): Element[] {
  if (!el) return [];
  const out: Element[] = [];
  for (let i = 0; i < el.childNodes.length; i++) {
    const node = el.childNodes[i];
    if (node.nodeType === 1) {
      const child = node as Element;
      if (!targetLocalName || localName(child) === targetLocalName.toLowerCase()) {
        out.push(child);
      }
    }
  }
  return out;
}

function getFirstDescendant(el: Element, targetLocalName: string): Element | null {
  const target = targetLocalName.toLowerCase();
  const stack: Element[] = [el];
  while (stack.length > 0) {
    const cur = stack.shift()!;
    for (let i = 0; i < cur.childNodes.length; i++) {
      const child = cur.childNodes[i];
      if (child.nodeType === 1) {
        const cEl = child as Element;
        if (localName(cEl) === target) return cEl;
        stack.push(cEl);
      }
    }
  }
  return null;
}

function getAllDescendants(el: Element, targetLocalName: string): Element[] {
  const target = targetLocalName.toLowerCase();
  const out: Element[] = [];
  const walk = (node: Element) => {
    for (let i = 0; i < node.childNodes.length; i++) {
      const child = node.childNodes[i];
      if (child.nodeType === 1) {
        const cEl = child as Element;
        if (localName(cEl) === target) out.push(cEl);
        walk(cEl);
      }
    }
  };
  walk(el);
  return out;
}

function cleanNbsp(str: string): string {
  return (str || '').replace(/\u00A0/g, ' ').replace(/[\u200B-\u200D\uFEFF]/g, '');
}

function stripTags(html: string): string {
  return cleanNbsp(
    (html || '')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/?(b|strong|i|em|u|s|del|sup|sub|mark|span|p|div)[^>]*>/gi, '')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

// ============================================================================
// OMML (<m:oMath> / <m:oMathPara>) -> LaTeX CONVERTER
// ============================================================================

const UNICODE_TO_LATEX_SYMBOL: Record<string, string> = {
  '°': '^{\\circ}',
  '≤': '\\le ',
  '≥': '\\ge ',
  '≠': '\\neq ',
  '≈': '\\approx ',
  '×': '\\times ',
  '÷': '\\div ',
  '±': '\\pm ',
  '∓': '\\mp ',
  '·': '\\cdot ',
  '∞': '\\infty ',
  'π': '\\pi ',
  'θ': '\\theta ',
  'α': '\\alpha ',
  'β': '\\beta ',
  'γ': '\\gamma ',
  'δ': '\\delta ',
  'Δ': '\\Delta ',
  'ε': '\\epsilon ',
  'λ': '\\lambda ',
  'μ': '\\mu ',
  'ρ': '\\rho ',
  'σ': '\\sigma ',
  'Σ': '\\Sigma ',
  'ω': '\\omega ',
  'Ω': '\\Omega ',
  'φ': '\\phi ',
  '→': '\\rightarrow ',
  '←': '\\leftarrow ',
  '↔': '\\leftrightarrow ',
  '⇒': '\\Rightarrow ',
  '⇔': '\\Leftrightarrow ',
  '⇌': '\\rightleftharpoons ',
  '∈': '\\in ',
  '∉': '\\notin ',
  '⊂': '\\subset ',
  '⊆': '\\subseteq ',
  '∪': '\\cup ',
  '∩': '\\cap ',
  '∅': '\\emptyset ',
  '∀': '\\forall ',
  '∃': '\\exists ',
  '∠': '\\angle ',
  '⊥': '\\perp ',
  '∥': '\\parallel ',
  '…': '\\dots ',
  '⋯': '\\cdots ',
  '−': '-',
  '–': '-',
};

function mapOmmlChars(raw: string): string {
  let out = '';
  for (const ch of raw) {
    out += UNICODE_TO_LATEX_SYMBOL[ch] ?? ch;
  }
  return out;
}

function ommlElementToLatex(el: Element): string {
  const name = localName(el);

  switch (name) {
    case 'omathpara': {
      const children = getChildElements(el);
      return children.map((c) => ommlElementToLatex(c)).filter(Boolean).join(' \\\\ ');
    }
    case 'omath': {
      const children = getChildElements(el);
      return children.map((c) => ommlElementToLatex(c)).join('');
    }
    case 'r': {
      // Math run <m:r> -> extract <m:t> or <w:t>
      const tNodes = [...getAllDescendants(el, 't')];
      const text = tNodes.map((t) => t.textContent || '').join('');
      const rPr = getChildElements(el, 'rpr')[0];
      const sty = rPr ? getChildElements(rPr, 'sty')[0] : null;
      const styVal = sty ? getWAttr(sty, 'val') || sty.getAttribute('m:val') || '' : '';
      const mapped = mapOmmlChars(text);
      if (styVal === 'p' && /^[A-Za-z\s]{2,}$/.test(text.trim())) {
        return `\\text{${text}}`;
      }
      return mapped;
    }
    case 't': {
      return mapOmmlChars(el.textContent || '');
    }
    case 'f': {
      // Fraction <m:f> -> <m:num> / <m:den>
      const numEl = getChildElements(el, 'num')[0];
      const denEl = getChildElements(el, 'den')[0];
      const num = numEl ? ommlChildrenToLatex(numEl) : '';
      const den = denEl ? ommlChildrenToLatex(denEl) : '';
      return `\\frac{${num}}{${den}}`;
    }
    case 'ssup': {
      const baseEl = getChildElements(el, 'e')[0];
      const supEl = getChildElements(el, 'sup')[0];
      const base = baseEl ? ommlChildrenToLatex(baseEl) : '';
      const sup = supEl ? ommlChildrenToLatex(supEl) : '';
      return `${wrapGroupIfNeeded(base)}^{${sup}}`;
    }
    case 'ssub': {
      const baseEl = getChildElements(el, 'e')[0];
      const subEl = getChildElements(el, 'sub')[0];
      const base = baseEl ? ommlChildrenToLatex(baseEl) : '';
      const sub = subEl ? ommlChildrenToLatex(subEl) : '';
      return `${wrapGroupIfNeeded(base)}_{${sub}}`;
    }
    case 'ssubsup': {
      const baseEl = getChildElements(el, 'e')[0];
      const subEl = getChildElements(el, 'sub')[0];
      const supEl = getChildElements(el, 'sup')[0];
      const base = baseEl ? ommlChildrenToLatex(baseEl) : '';
      const sub = subEl ? ommlChildrenToLatex(subEl) : '';
      const sup = supEl ? ommlChildrenToLatex(supEl) : '';
      return `${wrapGroupIfNeeded(base)}_{${sub}}^{${sup}}`;
    }
    case 'spre': {
      const baseEl = getChildElements(el, 'e')[0];
      const subEl = getChildElements(el, 'sub')[0];
      const supEl = getChildElements(el, 'sup')[0];
      const base = baseEl ? ommlChildrenToLatex(baseEl) : '';
      const sub = subEl ? ommlChildrenToLatex(subEl) : '';
      const sup = supEl ? ommlChildrenToLatex(supEl) : '';
      return `{}_{${sub}}^{${sup}}${base}`;
    }
    case 'rad': {
      const degEl = getChildElements(el, 'deg')[0];
      const eEl = getChildElements(el, 'e')[0];
      const deg = degEl ? ommlChildrenToLatex(degEl).trim() : '';
      const inner = eEl ? ommlChildrenToLatex(eEl) : '';
      return deg ? `\\sqrt[${deg}]{${inner}}` : `\\sqrt{${inner}}`;
    }
    case 'd': {
      // Delimiter <m:d> -> <m:dPr><m:begChr m:val="(" /><m:endChr m:val=")" />
      const dPr = getChildElements(el, 'dpr')[0];
      const begChrEl = dPr ? getChildElements(dPr, 'begchr')[0] : null;
      const endChrEl = dPr ? getChildElements(dPr, 'endchr')[0] : null;
      const sepChrEl = dPr ? getChildElements(dPr, 'sepchr')[0] : null;
      const beg = begChrEl?.getAttribute('m:val') || begChrEl?.getAttribute('val') || '(';
      const end = endChrEl?.getAttribute('m:val') || endChrEl?.getAttribute('val') || ')';
      const sep = sepChrEl?.getAttribute('m:val') || sepChrEl?.getAttribute('val') || '|';

      const escDelim = (d: string) => {
        if (!d || d === '') return '.';
        if (d === '{' || d === '}') return `\\${d}`;
        return d;
      };
      const items = getChildElements(el, 'e').map((e) => ommlChildrenToLatex(e));
      const joined = items.join(` ${sep} `);
      return `\\left${escDelim(beg)}${joined}\\right${escDelim(end)}`;
    }
    case 'nary': {
      const pr = getChildElements(el, 'narypr')[0];
      const chrEl = pr ? getChildElements(pr, 'chr')[0] : null;
      const chr = chrEl?.getAttribute('m:val') || chrEl?.getAttribute('val') || '∑';
      const op =
        chr === '∫'
          ? '\\int'
          : chr === '∬'
          ? '\\iint'
          : chr === '∮'
          ? '\\oint'
          : chr === '∏'
          ? '\\prod'
          : chr === '⋃'
          ? '\\bigcup'
          : chr === '⋂'
          ? '\\bigcap'
          : '\\sum';
      const subEl = getChildElements(el, 'sub')[0];
      const supEl = getChildElements(el, 'sup')[0];
      const eEl = getChildElements(el, 'e')[0];
      const sub = subEl ? ommlChildrenToLatex(subEl).trim() : '';
      const sup = supEl ? ommlChildrenToLatex(supEl).trim() : '';
      const body = eEl ? ommlChildrenToLatex(eEl) : '';
      return `${op}${sub ? `_{${sub}}` : ''}${sup ? `^{${sup}}` : ''} ${body}`.trim();
    }
    case 'func': {
      const fnameEl = getChildElements(el, 'fname')[0];
      const eEl = getChildElements(el, 'e')[0];
      const fname = (fnameEl ? ommlChildrenToLatex(fnameEl) : '').replace(/\\text\{([^}]*)\}/g, '$1').trim();
      const body = eEl ? ommlChildrenToLatex(eEl) : '';
      const knownFuncs = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'log', 'ln', 'lim', 'max', 'min']);
      const fnLatex = knownFuncs.has(fname.toLowerCase()) ? `\\${fname.toLowerCase()}` : `\\operatorname{${fname}}`;
      return `${fnLatex} ${body}`.trim();
    }
    case 'acc': {
      const pr = getChildElements(el, 'accpr')[0];
      const chrEl = pr ? getChildElements(pr, 'chr')[0] : null;
      const chr = chrEl?.getAttribute('m:val') || chrEl?.getAttribute('val') || '^';
      const eEl = getChildElements(el, 'e')[0];
      const inner = eEl ? ommlChildrenToLatex(eEl) : '';
      if (chr === '\u20D7' || chr === '→') return `\\vec{${inner}}`;
      if (chr === '\u0303' || chr === '~') return `\\tilde{${inner}}`;
      if (chr === '\u0304' || chr === '¯') return `\\bar{${inner}}`;
      if (chr === '\u0307') return `\\dot{${inner}}`;
      return `\\hat{${inner}}`;
    }
    case 'bar': {
      const pr = getChildElements(el, 'barpr')[0];
      const posEl = pr ? getChildElements(pr, 'pos')[0] : null;
      const pos = posEl?.getAttribute('m:val') || posEl?.getAttribute('val') || 'top';
      const eEl = getChildElements(el, 'e')[0];
      const inner = eEl ? ommlChildrenToLatex(eEl) : '';
      return pos === 'bot' ? `\\underline{${inner}}` : `\\overline{${inner}}`;
    }
    case 'limlow': {
      const eEl = getChildElements(el, 'e')[0];
      const limEl = getChildElements(el, 'lim')[0];
      const base = eEl ? ommlChildrenToLatex(eEl) : '';
      const lim = limEl ? ommlChildrenToLatex(limEl) : '';
      return `${base}_{${lim}}`;
    }
    case 'limupp': {
      const eEl = getChildElements(el, 'e')[0];
      const limEl = getChildElements(el, 'lim')[0];
      const base = eEl ? ommlChildrenToLatex(eEl) : '';
      const lim = limEl ? ommlChildrenToLatex(limEl) : '';
      return `${base}^{${lim}}`;
    }
    case 'm': {
      // Matrix <m:m> -> <m:mr><m:e>
      const rows = getChildElements(el, 'mr').map((mr) =>
        getChildElements(mr, 'e')
          .map((cell) => ommlChildrenToLatex(cell))
          .join(' & ')
      );
      return `\\begin{matrix} ${rows.join(' \\\\ ')} \\end{matrix}`;
    }
    case 'eqarr': {
      const rows = getChildElements(el, 'e').map((e) => ommlChildrenToLatex(e));
      return `\\begin{aligned} ${rows.join(' \\\\ ')} \\end{aligned}`;
    }
    case 'box':
    case 'borderbox':
    case 'groupchr':
    case 'phant':
    case 'e': {
      return ommlChildrenToLatex(el);
    }
    default: {
      if (name.endsWith('pr') || name === 'ctrlpr') return '';
      return ommlChildrenToLatex(el);
    }
  }
}

function ommlChildrenToLatex(el: Element): string {
  return getChildElements(el)
    .map((c) => ommlElementToLatex(c))
    .join('');
}

function wrapGroupIfNeeded(base: string): string {
  const t = base.trim();
  if (!t) return '{}';
  if (t.length === 1 || /^\\[A-Za-z]+$/.test(t)) return t;
  if (t.startsWith('{') && t.endsWith('}')) return t;
  return `{${t}}`;
}

// ============================================================================
// IMAGE QUALITY CHECK (CORRUPT / SOLID BLACK DETECTOR)
// ============================================================================

async function checkImageCorruptOrDark(dataUrl: string): Promise<{ isCorruptOrDark: boolean; warning?: string }> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return { isCorruptOrDark: false };
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        if (img.width < 8 || img.height < 8) {
          resolve({ isCorruptOrDark: true, warning: 'Gambar terlalu kecil / placeholder kosong (<8px).' });
          return;
        }
        const canvas = document.createElement('canvas');
        const sampleW = Math.min(64, img.width);
        const sampleH = Math.min(64, img.height);
        canvas.width = sampleW;
        canvas.height = sampleH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ isCorruptOrDark: false });
          return;
        }
        ctx.drawImage(img, 0, 0, sampleW, sampleH);
        const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
        let darkOrTransparent = 0;
        let firstR = data[0];
        let firstG = data[1];
        let firstB = data[2];
        let uniformCount = 0;
        const total = sampleW * sampleH;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 15 || (r < 18 && g < 18 && b < 18)) {
            darkOrTransparent += 1;
          }
          if (Math.abs(r - firstR) < 6 && Math.abs(g - firstG) < 6 && Math.abs(b - firstB) < 6) {
            uniformCount += 1;
          }
        }

        if (darkOrTransparent / total > 0.97) {
          resolve({
            isCorruptOrDark: true,
            warning: 'Peringatan: Gambar Terdeteksi Kosong/Gelap (solid hitam/transparan).',
          });
          return;
        }
        if (uniformCount / total > 0.985) {
          resolve({
            isCorruptOrDark: true,
            warning: 'Peringatan: Gambar Terdeteksi Kosong/Satu Warna Polos.',
          });
          return;
        }
        resolve({ isCorruptOrDark: false });
      } catch {
        resolve({ isCorruptOrDark: false });
      }
    };
    img.onerror = () => {
      resolve({ isCorruptOrDark: true, warning: 'Peringatan: Format gambar gagal dirender.' });
    };
    img.src = dataUrl;
  });
}

// ============================================================================
// WORD NUMBERING RESOLVER (word/numbering.xml)
// ============================================================================

interface NumberingLevelDef {
  numFmt: string;
  lvlText: string;
  start: number;
}

interface NumberingState {
  numIdToAbstract: Map<string, string>;
  abstractLevels: Map<string, Map<number, NumberingLevelDef>>;
  counters: Map<string, Map<number, number>>;
}

function buildNumberingState(numberingDoc: Document | null): NumberingState {
  const state: NumberingState = {
    numIdToAbstract: new Map(),
    abstractLevels: new Map(),
    counters: new Map(),
  };
  if (!numberingDoc) return state;

  const root = numberingDoc.documentElement;
  for (const abs of getAllDescendants(root, 'abstractnum')) {
    const absId = getWAttr(abs, 'abstractNumId');
    if (!absId) continue;
    const lvlMap = new Map<number, NumberingLevelDef>();
    for (const lvl of getChildElements(abs, 'lvl')) {
      const ilvl = Number(getWAttr(lvl, 'ilvl') || '0');
      const numFmtEl = getChildElements(lvl, 'numfmt')[0];
      const lvlTextEl = getChildElements(lvl, 'lvltext')[0];
      const startEl = getChildElements(lvl, 'start')[0];
      lvlMap.set(ilvl, {
        numFmt: getWAttr(numFmtEl, 'val') || 'decimal',
        lvlText: getWAttr(lvlTextEl, 'val') || `%${ilvl + 1}.`,
        start: Number(getWAttr(startEl, 'val') || '1') || 1,
      });
    }
    state.abstractLevels.set(absId, lvlMap);
  }

  for (const num of getAllDescendants(root, 'num')) {
    const numId = getWAttr(num, 'numId');
    const absRef = getChildElements(num, 'abstractnumid')[0];
    const absId = getWAttr(absRef, 'val');
    if (numId && absId) {
      state.numIdToAbstract.set(numId, absId);
    }
  }

  return state;
}

function toRoman(n: number): string {
  const pairs: [number, string][] = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
    [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let rem = Math.max(1, n);
  let out = '';
  for (const [val, sym] of pairs) {
    while (rem >= val) {
      out += sym;
      rem -= val;
    }
  }
  return out;
}

function formatCounterVal(val: number, fmt: string): string {
  switch (fmt) {
    case 'upperLetter':
      return String.fromCharCode(65 + ((val - 1) % 26));
    case 'lowerLetter':
      return String.fromCharCode(97 + ((val - 1) % 26));
    case 'upperRoman':
      return toRoman(val);
    case 'lowerRoman':
      return toRoman(val).toLowerCase();
    case 'bullet':
      return '•';
    case 'none':
      return '';
    default:
      return String(val);
  }
}

function nextListPrefix(
  state: NumberingState,
  numId: string,
  ilvl: number
): { prefix: string; fmt: string; ilvl: number; formattedValue: string } | null {
  const absId = state.numIdToAbstract.get(numId);
  if (!absId) return null;
  const lvlMap = state.abstractLevels.get(absId);
  const def = lvlMap?.get(ilvl) || { numFmt: ilvl === 0 ? 'decimal' : 'upperLetter', lvlText: `%${ilvl + 1}.`, start: 1 };

  if (!state.counters.has(numId)) state.counters.set(numId, new Map());
  const numCounters = state.counters.get(numId)!;

  // Reset deeper levels when an outer level increments
  for (const keyLvl of Array.from(numCounters.keys())) {
    if (keyLvl > ilvl) numCounters.delete(keyLvl);
  }

  const prev = numCounters.get(ilvl);
  const next = prev === undefined ? def.start : prev + 1;
  numCounters.set(ilvl, next);

  if (def.numFmt === 'bullet' || def.numFmt === 'none') {
    return { prefix: def.numFmt === 'bullet' ? '• ' : '', fmt: def.numFmt, ilvl, formattedValue: '' };
  }

  const formattedValue = formatCounterVal(next, def.numFmt);
  let text = def.lvlText.replace(new RegExp(`%${ilvl + 1}`, 'g'), formattedValue);
  for (let lv = 0; lv < ilvl; lv++) {
    const parentVal = numCounters.get(lv) ?? 1;
    const parentFmt = lvlMap?.get(lv)?.numFmt || 'decimal';
    text = text.replace(new RegExp(`%${lv + 1}`, 'g'), formatCounterVal(parentVal, parentFmt));
  }
  return { prefix: `${text} `, fmt: def.numFmt, ilvl, formattedValue };
}

// ============================================================================
// STYLE & PARAGRAPH EXTRACTION
// ============================================================================

interface ExtractedRun {
  html: string;
  plain: string;
  isBold: boolean;
  isHighlightedYellow: boolean;
  isColoredRedOrGreen: boolean;
  isAksaraLampung: boolean;
  hasFormula: boolean;
  imageRIds: string[];
}

interface ExtractedParagraph {
  html: string;
  plain: string;
  hasAnyHighlightYellow: boolean;
  hasAnyColoredKeyHint: boolean;
  isMostlyBold: boolean;
  isAksaraLampung: boolean;
  hasFormula: boolean;
  imageRIds: string[];
  numPr?: { numId: string; ilvl: number };
  listMeta?: { prefix: string; fmt: string; ilvl: number; formattedValue: string } | null;
}

function isLampungFontName(font: string): boolean {
  return /lampung|kaganga|aksara\s*lampung/i.test(font || '');
}

function containsLampungUnicode(text: string): boolean {
  return /[\uA930-\uA95F\uA980-\uA9DF]/.test(text || '');
}

function buildStyleFontMap(stylesDoc: Document | null): {
  styleFontMap: Map<string, string>;
  styleNumPrMap: Map<string, { numId: string; ilvl: number }>;
} {
  const styleFontMap = new Map<string, string>();
  const styleNumPrMap = new Map<string, { numId: string; ilvl: number }>();
  if (!stylesDoc) return { styleFontMap, styleNumPrMap };

  for (const st of getAllDescendants(stylesDoc.documentElement, 'style')) {
    const styleId = getWAttr(st, 'styleId');
    if (!styleId) continue;
    const rPr = getChildElements(st, 'rpr')[0];
    if (rPr) {
      const rFonts = getChildElements(rPr, 'rfonts')[0];
      if (rFonts) {
        const fname =
          getWAttr(rFonts, 'ascii') ||
          getWAttr(rFonts, 'hAnsi') ||
          getWAttr(rFonts, 'cs');
        if (fname) styleFontMap.set(styleId, fname);
      }
    }
    const pPr = getChildElements(st, 'ppr')[0];
    if (pPr) {
      const numPr = getChildElements(pPr, 'numpr')[0];
      if (numPr) {
        const numIdEl = getChildElements(numPr, 'numid')[0];
        const ilvlEl = getChildElements(numPr, 'ilvl')[0];
        const numId = getWAttr(numIdEl, 'val');
        const ilvl = Number(getWAttr(ilvlEl, 'val') || '0');
        if (numId && numId !== '0') styleNumPrMap.set(styleId, { numId, ilvl });
      }
    }
  }
  return { styleFontMap, styleNumPrMap };
}

function isYellowFill(val: string): boolean {
  const clean = (val || '').replace('#', '').toUpperCase();
  if (!clean || clean === 'AUTO' || clean === 'NONE' || clean === 'FFFFFF') return false;
  if (clean === 'YELLOW' || clean === 'DARKYELLOW') return true;
  if (/^[0-9A-F]{6}$/.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return r >= 200 && g >= 180 && b <= 120;
  }
  return false;
}

function isKeyMarkerColor(val: string): boolean {
  const clean = (val || '').replace('#', '').toUpperCase();
  if (!clean || clean === 'AUTO' || clean === '000000' || clean === '000001') return false;
  if (/^[0-9A-F]{6}$/.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const isRed = r >= 170 && g <= 90 && b <= 90;
    const isGreen = g >= 120 && r <= 90 && b <= 110;
    return isRed || isGreen;
  }
  return false;
}

function extractImageRIds(el: Element): string[] {
  const ids: string[] = [];
  for (const blip of getAllDescendants(el, 'blip')) {
    const rId =
      blip.getAttribute('r:embed') ||
      blip.getAttributeNS(R_NS, 'embed') ||
      blip.getAttribute('r:link') ||
      blip.getAttributeNS(R_NS, 'link');
    if (rId) ids.push(rId);
  }
  for (const imgData of getAllDescendants(el, 'imagedata')) {
    const rId = imgData.getAttribute('r:id') || imgData.getAttributeNS(R_NS, 'id');
    if (rId) ids.push(rId);
  }
  return Array.from(new Set(ids));
}

function extractRun(runEl: Element, inheritedFont?: string): ExtractedRun {
  const rPr = getChildElements(runEl, 'rpr')[0];
  let isBold = false;
  let isItalic = false;
  let isUnderline = false;
  let isStrike = false;
  let vertAlign = '';
  let isHighlightedYellow = false;
  let isColoredRedOrGreen = false;
  let fontName = inheritedFont || '';

  if (rPr) {
    const bEl = getChildElements(rPr, 'b')[0];
    if (bEl && getWAttr(bEl, 'val') !== '0' && getWAttr(bEl, 'val') !== 'false') isBold = true;

    const iEl = getChildElements(rPr, 'i')[0];
    if (iEl && getWAttr(iEl, 'val') !== '0' && getWAttr(iEl, 'val') !== 'false') isItalic = true;

    const uEl = getChildElements(rPr, 'u')[0];
    if (uEl && getWAttr(uEl, 'val') !== 'none') isUnderline = true;

    const strikeEl = getChildElements(rPr, 'strike')[0];
    if (strikeEl && getWAttr(strikeEl, 'val') !== '0') isStrike = true;

    const vaEl = getChildElements(rPr, 'vertalign')[0];
    if (vaEl) vertAlign = getWAttr(vaEl, 'val');

    const hiEl = getChildElements(rPr, 'highlight')[0];
    if (hiEl && isYellowFill(getWAttr(hiEl, 'val'))) isHighlightedYellow = true;

    const shdEl = getChildElements(rPr, 'shd')[0];
    if (shdEl && isYellowFill(getWAttr(shdEl, 'fill'))) isHighlightedYellow = true;

    const colEl = getChildElements(rPr, 'color')[0];
    if (colEl && isKeyMarkerColor(getWAttr(colEl, 'val'))) isColoredRedOrGreen = true;

    const rFontsEl = getChildElements(rPr, 'rfonts')[0];
    if (rFontsEl) {
      fontName =
        getWAttr(rFontsEl, 'ascii') ||
        getWAttr(rFontsEl, 'hAnsi') ||
        getWAttr(rFontsEl, 'cs') ||
        fontName;
    }
  }

  let plain = '';
  for (let i = 0; i < runEl.childNodes.length; i++) {
    const child = runEl.childNodes[i];
    if (child.nodeType !== 1) continue;
    const cEl = child as Element;
    const ln = localName(cEl);
    if (ln === 't' || ln === 'deltext') {
      plain += cEl.textContent || '';
    } else if (ln === 'tab') {
      plain += ' ';
    } else if (ln === 'br' || ln === 'cr') {
      plain += '\n';
    } else if (ln === 'sym') {
      const charHex = getWAttr(cEl, 'char');
      if (charHex) {
        const code = parseInt(charHex, 16);
        if (!Number.isNaN(code)) plain += String.fromCharCode(code);
      }
    }
  }

  const imageRIds = extractImageRIds(runEl);
  const rawPlain = cleanNbsp(plain);
  const isAksara = Boolean(rawPlain.trim()) && (isLampungFontName(fontName) || containsLampungUnicode(rawPlain));

  let html = rawPlain
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br/>');

  if (isAksara) {
    html = `<span class="aksara-lampung" data-font="${fontName || 'Aksara Lampung'}">${html}</span>`;
  } else if (rawPlain.length > 0) {
    if (vertAlign === 'superscript') html = `<sup>${html}</sup>`;
    else if (vertAlign === 'subscript') html = `<sub>${html}</sub>`;
    if (isBold && rawPlain.trim().length > 0) html = `<strong>${html}</strong>`;
    if (isItalic && rawPlain.trim().length > 0) html = `<em>${html}</em>`;
    if (isUnderline && rawPlain.trim().length > 0) html = `<u>${html}</u>`;
    if (isStrike && rawPlain.trim().length > 0) html = `<del>${html}</del>`;
  }

  return {
    html,
    plain: rawPlain,
    isBold: isBold && rawPlain.trim().length > 0,
    isHighlightedYellow,
    isColoredRedOrGreen,
    isAksaraLampung: isAksara,
    hasFormula: false,
    imageRIds,
  };
}

function extractParagraph(
  pEl: Element,
  numberingState: NumberingState,
  styleFontMap: Map<string, string>,
  styleNumPrMap: Map<string, { numId: string; ilvl: number }>
): ExtractedParagraph {
  const pPr = getChildElements(pEl, 'ppr')[0];
  let numPr: { numId: string; ilvl: number } | undefined;
  let inheritedFont = '';
  let pYellow = false;

  if (pPr) {
    const pStyleEl = getChildElements(pPr, 'pstyle')[0];
    const pStyle = getWAttr(pStyleEl, 'val');
    if (pStyle) {
      inheritedFont = styleFontMap.get(pStyle) || '';
      numPr = styleNumPrMap.get(pStyle);
    }

    const numPrEl = getChildElements(pPr, 'numpr')[0];
    if (numPrEl) {
      const numIdEl = getChildElements(numPrEl, 'numid')[0];
      const ilvlEl = getChildElements(numPrEl, 'ilvl')[0];
      const numId = getWAttr(numIdEl, 'val');
      const ilvl = Number(getWAttr(ilvlEl, 'val') || '0');
      if (numId && numId !== '0') {
        numPr = { numId, ilvl };
      } else if (numId === '0') {
        numPr = undefined;
      }
    }

    const shdEl = getChildElements(pPr, 'shd')[0];
    if (shdEl && isYellowFill(getWAttr(shdEl, 'fill'))) pYellow = true;
  }

  let htmlParts: string[] = [];
  let plainParts: string[] = [];
  let boldChars = 0;
  let totalChars = 0;
  let anyYellow = pYellow;
  let anyColorHint = false;
  let anyAksara = false;
  let anyFormula = false;
  const imageRIds: string[] = [];

  const processNode = (node: Element) => {
    const ln = localName(node);
    if (ln === 'r') {
      const run = extractRun(node, inheritedFont);
      htmlParts.push(run.html);
      plainParts.push(run.plain);
      const len = run.plain.trim().length;
      totalChars += len;
      if (run.isBold) boldChars += len;
      if (run.isHighlightedYellow) anyYellow = true;
      if (run.isColoredRedOrGreen) anyColorHint = true;
      if (run.isAksaraLampung) anyAksara = true;
      imageRIds.push(...run.imageRIds);
    } else if (ln === 'omathpara') {
      const latex = ommlElementToLatex(node).trim();
      if (latex) {
        const wrapped = `$$${latex}$$`;
        htmlParts.push(wrapped);
        plainParts.push(wrapped);
        anyFormula = true;
      }
    } else if (ln === 'omath') {
      const latex = ommlElementToLatex(node).trim();
      if (latex) {
        const wrapped = `$${latex}$`;
        htmlParts.push(wrapped);
        plainParts.push(wrapped);
        anyFormula = true;
      }
    } else if (ln === 'hyperlink' || ln === 'ins' || ln === 'smarttag' || ln === 'sdt' || ln === 'sdtcontent') {
      for (const ch of getChildElements(node)) processNode(ch);
    }
  };

  for (const ch of getChildElements(pEl)) {
    processNode(ch);
  }

  const rawHtml = htmlParts.join('').replace(/(<strong><\/strong>|<em><\/em>|<u><\/u>)/g, '').trim();
  const rawPlain = cleanNbsp(plainParts.join('')).trim();

  // Only advance Word list counter if paragraph actually has content (or images)
  let listMeta: ExtractedParagraph['listMeta'] = null;
  if (numPr && (rawPlain.length > 0 || imageRIds.length > 0)) {
    listMeta = nextListPrefix(numberingState, numPr.numId, numPr.ilvl);
  }

  return {
    html: rawHtml,
    plain: rawPlain,
    hasAnyHighlightYellow: anyYellow,
    hasAnyColoredKeyHint: anyColorHint,
    isMostlyBold: totalChars > 0 && boldChars / totalChars >= 0.75,
    isAksaraLampung: anyAksara,
    hasFormula: anyFormula,
    imageRIds: Array.from(new Set(imageRIds)),
    numPr,
    listMeta,
  };
}

// ============================================================================
// TABLE EXTRACTION & CLASSIFICATION
// ============================================================================

interface ExtractedTable {
  rowsPlain: string[][];
  rowsHtml: string[][];
  colspans: number[][];
  allText: string;
  imageRIds: string[];
}

function extractTable(
  tblEl: Element,
  numberingState: NumberingState,
  styleFontMap: Map<string, string>,
  styleNumPrMap: Map<string, { numId: string; ilvl: number }>
): ExtractedTable {
  const rowsPlain: string[][] = [];
  const rowsHtml: string[][] = [];
  const colspans: number[][] = [];
  const imageRIds: string[] = [];

  for (const tr of getChildElements(tblEl, 'tr')) {
    const rowP: string[] = [];
    const rowH: string[] = [];
    const rowSpan: number[] = [];
    for (const tc of getChildElements(tr, 'tc')) {
      const tcPr = getChildElements(tc, 'tcpr')[0];
      const gridSpanEl = tcPr ? getChildElements(tcPr, 'gridspan')[0] : null;
      const spanVal = Math.max(1, Number(getWAttr(gridSpanEl, 'val') || '1') || 1);

      const cellParagraphs = getChildElements(tc, 'p').map((p) =>
        extractParagraph(p, numberingState, styleFontMap, styleNumPrMap)
      );
      const cellPlain = cellParagraphs.map((cp) => (cp.listMeta?.prefix || '') + cp.plain).filter(Boolean).join('\n');
      const cellHtml = cellParagraphs.map((cp) => (cp.listMeta?.prefix || '') + cp.html).filter(Boolean).join('<br/>');
      cellParagraphs.forEach((cp) => imageRIds.push(...cp.imageRIds));

      rowP.push(cellPlain);
      rowH.push(cellHtml);
      rowSpan.push(spanVal);
    }
    if (rowP.length > 0) {
      rowsPlain.push(rowP);
      rowsHtml.push(rowH);
      colspans.push(rowSpan);
    }
  }

  return {
    rowsPlain,
    rowsHtml,
    colspans,
    allText: rowsPlain.flat().join(' '),
    imageRIds: Array.from(new Set(imageRIds)),
  };
}

function tableToHtml(tbl: ExtractedTable): string {
  const trHtml = tbl.rowsHtml
    .map((row, rIdx) => {
      const cells = row
        .map((cellHtml, cIdx) => {
          const tag = rIdx === 0 ? 'th' : 'td';
          const span = tbl.colspans[rIdx]?.[cIdx] || 1;
          const attr = span > 1 ? ` colspan="${span}"` : '';
          return `<${tag}${attr}>${cellHtml || ''}</${tag}>`;
        })
        .join('');
      return `<tr>${cells}</tr>`;
    })
    .join('');
  return `<table><tbody>${trHtml}</tbody></table>`;
}

function isKopSuratTable(tbl: ExtractedTable, blockIndex: number): boolean {
  if (blockIndex > 3) return false;
  const upper = tbl.allText.toUpperCase();
  return (
    upper.includes('PEMERINTAH PROVINSI') ||
    upper.includes('SMA NEGERI') ||
    upper.includes('SMAN ') ||
    upper.includes('NPSN') ||
    upper.includes('AKREDITASI') ||
    upper.includes('DINAS PENDIDIKAN') ||
    (blockIndex === 0 && tbl.imageRIds.length >= 1 && upper.length < 300)
  );
}

function isMetadataTable(tbl: ExtractedTable, blockIndex: number): boolean {
  if (blockIndex > 8) return false;
  const upper = tbl.allText.toUpperCase();
  const matches = [
    upper.includes('MATA PELAJARAN'),
    upper.includes('KELAS'),
    upper.includes('HARI / TANGGAL') || upper.includes('HARI/TANGGAL'),
    upper.includes('WAKTU'),
    upper.includes('TAHUN PELAJARAN'),
    upper.includes('SEMESTER'),
    upper.includes('KOMPETENSI KEAHLIAN'),
  ].filter(Boolean).length;
  return matches >= 2;
}

function isAnswerKeyTable(tbl: ExtractedTable): boolean {
  const headerText = tbl.rowsPlain.slice(0, 3).flat().join(' ').toUpperCase();
  if (headerText.includes('KUNCI JAWABAN') || (headerText.includes('NO') && headerText.includes('KUNCI'))) {
    return true;
  }
  // Check if most cells in paired columns are numeric + single A-E letter
  let validPairs = 0;
  let totalChecked = 0;
  for (const row of tbl.rowsPlain) {
    for (let c = 0; c < row.length - 1; c++) {
      const a = row[c].trim();
      const b = row[c + 1].trim().toUpperCase();
      if (/^\d{1,3}$/.test(a) && /^[A-E]$/.test(b)) {
        validPairs++;
      }
      if (a || b) totalChecked++;
    }
  }
  return validPairs >= 4 && validPairs / Math.max(1, totalChecked / 2) >= 0.3;
}

function isRecapSebaranTable(tbl: ExtractedTable): boolean {
  const upper = tbl.allText.toUpperCase();
  return (
    upper.includes('REKAPITULASI SEBARAN') ||
    upper.includes('SEBARAN LEVEL KOGNITIF') ||
    (upper.includes('LOTS') && upper.includes('MOTS') && upper.includes('HOTS') && upper.includes('PERSENTASE'))
  );
}

function parseAnswerKeyTable(tbl: ExtractedTable): ParsedAnswerKeyEntry[] {
  const entries = new Map<number, ParsedAnswerKeyEntry>();
  const normalizeCog = (raw: string): 'LOTS' | 'MOTS' | 'HOTS' | undefined => {
    const u = (raw || '').toUpperCase().trim();
    if (u.includes('HOTS') || u === 'C4' || u === 'C5' || u === 'C6') return 'HOTS';
    if (u.includes('MOTS') || u === 'C3') return 'MOTS';
    if (u.includes('LOTS') || u === 'C1' || u === 'C2') return 'LOTS';
    return undefined;
  };

  // Detect column layout dynamically (supports single block or 2 side-by-side blocks: No | Kunci | Level | Materi)
  for (const row of tbl.rowsPlain) {
    for (let c = 0; c < row.length; c++) {
      const cell = row[c].trim();
      if (/^\d{1,3}\.?$/.test(cell)) {
        const nomor = parseInt(cell, 10);
        if (nomor < 1 || nomor > 200) continue;
        const next1 = (row[c + 1] || '').trim().toUpperCase().replace(/[^A-E]/g, '');
        if (next1 && /^[A-E]$/.test(next1)) {
          const next2 = (row[c + 2] || '').trim();
          const next3 = (row[c + 3] || '').trim();
          const cog = normalizeCog(next2) || normalizeCog(next3);
          const materi =
            cog && normalizeCog(next2) === cog
              ? next3 || undefined
              : !cog && next2 && !/^\d{1,3}$/.test(next2)
              ? next2
              : undefined;

          entries.set(nomor, {
            nomor,
            kunci: next1,
            levelKognitif: cog,
            materiPokok: materi,
          });
        }
      }
    }
  }

  return Array.from(entries.values()).sort((a, b) => a.nomor - b.nomor);
}

function parseMetadataFromTable(tbl: ExtractedTable): Partial<DocxParseMetadata> {
  const out: Partial<DocxParseMetadata> = {};
  for (const row of tbl.rowsPlain) {
    const line = row.join(' ').replace(/\s+/g, ' ').trim();
    const mp = line.match(/Mata\s*Pelajaran\s*[:\-]\s*(.+?)(?=\s+(?:Kelas|Hari|Waktu|Alokasi|Semester)|$)/i);
    if (mp?.[1] && !out.mataPelajaran) out.mataPelajaran = mp[1].replace(/[:\-]/g, '').trim();

    const kl = line.match(/Kelas(?:\s*\/\s*(?:Program|Fase))?\s*[:\-]\s*(.+?)(?=\s+(?:Mata|Hari|Waktu|Semester)|$)/i);
    if (kl?.[1] && !out.kelas) out.kelas = kl[1].trim();

    const ht = line.match(/Hari\s*\/?\s*Tanggal\s*[:\-]\s*(.+?)(?=\s+(?:Waktu|Pukul|Kelas)|$)/i);
    if (ht?.[1] && !out.hariTanggal) out.hariTanggal = ht[1].trim();

    const wk = line.match(/(?:Waktu|Alokasi\s*Waktu)\s*[:\-]\s*(\d+)\s*Menit/i);
    if (wk?.[1] && !out.waktuMenit) out.waktuMenit = parseInt(wk[1], 10);
  }
  return out;
}

// ============================================================================
// STIMULUS & QUESTION PATTERN DETECTORS
// ============================================================================

const STIMULUS_RANGE_REGEX =
  /(?:bacalah|cermati|perhatikan|simaklah|amatilah|read|observe|study|look\s+at)[\s\S]{0,120}?(?:soal\s*(?:nomor|no\.?)|questions?|items?|numbers?)\s*(\d{1,3})\s*(?:[-–—!]+|s\.?\s*d\.?|sampai(?:\s+dengan)?|dan|and|to)\s*[!]?\s*(\d{1,3})/i;

function parseStimulusRange(plain: string): { nomorAwal: number; nomorAkhir: number } | null {
  // Handle typo variants like "47-!50", "22 - 24", "25 dan 26", "1 – 4"
  const m = plain.match(STIMULUS_RANGE_REGEX);
  if (!m) return null;
  const a = parseInt(m[1], 10);
  const b = parseInt(m[2], 10);
  if (Number.isNaN(a) || Number.isNaN(b) || a < 1 || b < a || b - a > 30) return null;
  return { nomorAwal: a, nomorAkhir: b };
}

function isHeaderNoiseLine(plain: string): boolean {
  const upper = plain.toUpperCase().trim();
  if (!upper) return true;
  if (/^[_\-=*·•~─━═]{4,}$/.test(upper)) return true;
  if (/^(?:HALAMAN|PAGE)\s*\d+(?:\s*(?:OF|DARI)\s*\d+)?$/i.test(upper)) return true;
  if (/^\d{1,2}$/.test(upper)) return true; // stray page number
  if (
    /^(?:PEMERINTAH\s+PROVINSI|DINAS\s+PENDIDIKAN|SMA\s+NEGERI|LEMBAR\s+SOAL|ASESMEN\s+SUMATIF|UJIAN\s+SEKOLAH|TAHUN\s+PELAJARAN|NPSN\s*:|NSS\s*:|AKREDITASI|ALAMAT\s*:|E-?MAIL\s*:)/i.test(
      upper
    )
  ) {
    return true;
  }
  return false;
}

function isPetunjukHeader(plain: string): boolean {
  return /^(?:PETUNJUK\s+UMUM|PETUNJUK\s+KHUSUS|PETUNJUK\s+PENGERJAAN|PETUNJUK\s*:)/i.test(plain.trim());
}

function isKeySectionHeader(plain: string): boolean {
  const upper = plain.toUpperCase().trim();
  return (
    /^(?:KUNCI\s+JAWABAN|PEMBAHASAN\s+DAN\s+KUNCI|PEDOMAN\s+PENSKORAN|REKAPITULASI\s+SEBARAN)/i.test(upper)
  );
}

function extractInlineOptionsFromSingleLine(
  html: string,
  plain: string
): Array<{ key: 'A' | 'B' | 'C' | 'D' | 'E'; html: string; plain: string }> | null {
  // Detect single-line or <br/> separated options: "A. ... B. ... C. ... D. ... E. ..."
  const matches = Array.from(plain.matchAll(/(?:^|\s|\n)([A-E])[\.\)]\s+/g));
  if (matches.length < 2) return null;
  const seq = matches.map((m) => m[1]).join('');
  if (!seq.startsWith('AB')) return null;

  // Split HTML cleanly by option markers
  const splitRegex = /(?:^|<br\s*\/?>|\s)(?=(?:<[^>]+>)*\s*[A-E][\.\)]\s+)/gi;
  const segments = html.split(splitRegex).map((s) => s.trim()).filter(Boolean);

  const parsed: Array<{ key: 'A' | 'B' | 'C' | 'D' | 'E'; html: string; plain: string }> = [];
  for (const seg of segments) {
    const cleanP = stripTags(seg);
    const m = cleanP.match(/^([A-E])[\.\)]\s+([\s\S]*)$/i);
    if (m) {
      const k = m[1].toUpperCase() as 'A' | 'B' | 'C' | 'D' | 'E';
      const strippedHtml = seg.replace(/^((?:<[^>]+>)*)\s*[A-E][\.\)]\s+/i, '$1').trim();
      parsed.push({ key: k, html: strippedHtml, plain: m[2].trim() });
    }
  }
  return parsed.length >= 2 ? parsed : null;
}

function stripTrailingKeyMarker(
  html: string,
  plain: string
): { cleanHtml: string; cleanPlain: string; hasStarMarker: boolean } {
  let hasStarMarker = false;
  let h = html.trim();
  let p = plain.trim();

  if (/\s*(?:\(\*\)|\*)\s*$/.test(p)) {
    hasStarMarker = true;
    p = p.replace(/\s*(?:\(\*\)|\*)\s*$/, '').trim();
    h = h.replace(/\s*(?:<[^>]+>)*\s*(?:\(\*\)|\*)\s*(?:<\/[^>]+>)*\s*$/i, '').trim();
  }
  return { cleanHtml: h, cleanPlain: p, hasStarMarker };
}

// ============================================================================
// MAIN OOXML PARSER ENTRYPOINT
// ============================================================================

export async function parseDocxToAssessmentData(file: File): Promise<SmartDocxParseResult> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);

  // Detect legacy binary Word 97-2003 (.doc) magic bytes: D0 CF 11 E0
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new Error(
      'File berformat Word lama (.doc biner). Silakan buka file di Microsoft Word lalu pilih Save As -> Word Document (.docx) sebelum mengunggah.'
    );
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buf);
  } catch {
    throw new Error('File .docx tidak dapat dibaca atau rusak (bukan arsip OOXML ZIP yang valid).');
  }

  const docXmlFile = zip.file('word/document.xml');
  if (!docXmlFile) {
    throw new Error('Struktur OOXML tidak lengkap: file word/document.xml tidak ditemukan.');
  }

  const parser = new DOMParser();
  const docXmlStr = await docXmlFile.async('string');
  const documentDoc = parser.parseFromString(docXmlStr, 'application/xml');

  const numberingStr = await zip.file('word/numbering.xml')?.async('string');
  const numberingDoc = numberingStr ? parser.parseFromString(numberingStr, 'application/xml') : null;
  const numberingState = buildNumberingState(numberingDoc);

  const stylesStr = await zip.file('word/styles.xml')?.async('string');
  const stylesDoc = stylesStr ? parser.parseFromString(stylesStr, 'application/xml') : null;
  const { styleFontMap, styleNumPrMap } = buildStyleFontMap(stylesDoc);

  // Parse relationships (word/_rels/document.xml.rels) for embedded media
  const relsStr = await zip.file('word/_rels/document.xml.rels')?.async('string');
  const relsMap = new Map<string, string>();
  if (relsStr) {
    const relsDoc = parser.parseFromString(relsStr, 'application/xml');
    for (const rel of getAllDescendants(relsDoc.documentElement, 'relationship')) {
      const id = rel.getAttribute('Id') || '';
      const target = rel.getAttribute('Target') || '';
      if (id && target) {
        const normalizedTarget = target.startsWith('word/') ? target : `word/${target.replace(/^\//, '')}`;
        relsMap.set(id, normalizedTarget);
      }
    }
  }

  // Preload media assets and check for corrupt/dark images
  const mediaAssets = new Map<string, ParsedImageAsset>();
  for (const [rId, target] of relsMap.entries()) {
    if (!/\.(png|jpe?g|gif|webp|bmp)$/i.test(target)) continue;
    const mediaFile = zip.file(target);
    if (!mediaFile) continue;
    const base64 = await mediaFile.async('base64');
    const ext = target.split('.').pop()?.toLowerCase() || 'png';
    const mime =
      ext === 'jpg' || ext === 'jpeg'
        ? 'image/jpeg'
        : ext === 'gif'
        ? 'image/gif'
        : ext === 'webp'
        ? 'image/webp'
        : 'image/png';
    const dataUrl = `data:${mime};base64,${base64}`;
    const quality = await checkImageCorruptOrDark(dataUrl);
    mediaAssets.set(rId, {
      rId,
      target,
      dataUrl,
      isCorruptOrDark: quality.isCorruptOrDark,
      warning: quality.warning,
    });
  }

  const bodyEl = getFirstDescendant(documentDoc.documentElement, 'body');
  if (!bodyEl) {
    throw new Error('Dokumen Word kosong (tag <w:body> tidak ditemukan).');
  }

  const bodyChildren = getChildElements(bodyEl);
  const warnings: string[] = [];
  const metadata: DocxParseMetadata = {
    detectedKeySource: 'none',
    hasAksaraLampung: false,
    formulaCount: 0,
    imageCount: 0,
    darkImageCount: 0,
    stimulusCount: 0,
    rawAuditByNomor: {},
  };

  const answerKeyTableMap = new Map<number, ParsedAnswerKeyEntry>();
  const textKeyMap = new Map<number, string>();
  const readingPassages: ReadingPassage[] = [];
  const mcqMap = new Map<number, MCQQuestionItem>();
  const essayList: EssayRubricItem[] = [];

  let currentPassage: ReadingPassage | null = null;
  let currentQuestion: MCQQuestionItem | null = null;
  let currentOptionKey: 'A' | 'B' | 'C' | 'D' | 'E' | null = null;
  let optionStyleFlags = new Map<number, { boldOpts: Set<string>; yellowOpts: Set<string>; coloredOpts: Set<string> }>();

  let parsingStarted = false;
  let insidePetunjuk = false;
  let insideKeySection = false;
  let pendingImageBeforeNextQuestion: string[] = [];
  let pendingTableBeforeNextQuestion: string[] = [];

  const ensureQuestionAudit = (nomor: number): ParsedQuestionAudit => {
    if (!metadata.rawAuditByNomor[nomor]) {
      metadata.rawAuditByNomor[nomor] = {
        nomor,
        status: 'valid',
        warnings: [],
        hasFormula: false,
        hasImage: false,
        hasTable: false,
        hasAksaraLampung: false,
        hasStimulus: false,
      };
    }
    return metadata.rawAuditByNomor[nomor];
  };

  const recordOptFlag = (nomor: number, kind: 'bold' | 'yellow' | 'color', optKey: string) => {
    if (!optionStyleFlags.has(nomor)) {
      optionStyleFlags.set(nomor, { boldOpts: new Set(), yellowOpts: new Set(), coloredOpts: new Set() });
    }
    const f = optionStyleFlags.get(nomor)!;
    if (kind === 'bold') f.boldOpts.add(optKey);
    if (kind === 'yellow') f.yellowOpts.add(optKey);
    if (kind === 'color') f.coloredOpts.add(optKey);
  };

  const flushCurrentQuestion = () => {
    if (!currentQuestion) return;
    mcqMap.set(currentQuestion.nomor, currentQuestion);
    currentQuestion = null;
    currentOptionKey = null;
  };

  const flushCurrentPassage = () => {
    if (!currentPassage) return;
    if (currentPassage.teks.trim() || currentPassage.gambarUrl) {
      readingPassages.push(currentPassage);
    }
    currentPassage = null;
  };

  const resolveValidImage = (rIds: string[], targetNomor?: number): { dataUrl?: string; asset?: ParsedImageAsset } => {
    for (const rId of rIds) {
      const asset = mediaAssets.get(rId);
      if (!asset) continue;
      metadata.imageCount += 1;
      if (asset.isCorruptOrDark) {
        metadata.darkImageCount += 1;
        if (targetNomor) {
          const aud = ensureQuestionAudit(targetNomor);
          aud.warnings.push(asset.warning || 'Gambar terdeteksi gelap/kosong.');
          aud.status = 'warning';
        }
      }
      return { dataUrl: asset.dataUrl, asset };
    }
    return {};
  };

  // Walk body blocks in exact document order
  for (let bIdx = 0; bIdx < bodyChildren.length; bIdx++) {
    const block = bodyChildren[bIdx];
    const tag = localName(block);

    if (tag === 'tbl') {
      const tbl = extractTable(block, numberingState, styleFontMap, styleNumPrMap);
      if (isKopSuratTable(tbl, bIdx)) {
        continue; // Ignore Kop Surat table & its logos completely
      }
      if (isMetadataTable(tbl, bIdx)) {
        const parsedMeta = parseMetadataFromTable(tbl);
        Object.assign(metadata, parsedMeta);
        continue;
      }
      if (isRecapSebaranTable(tbl)) {
        insideKeySection = true;
        flushCurrentQuestion();
        flushCurrentPassage();
        continue;
      }
      if (isAnswerKeyTable(tbl)) {
        insideKeySection = true;
        flushCurrentQuestion();
        flushCurrentPassage();
        const rows = parseAnswerKeyTable(tbl);
        rows.forEach((r) => answerKeyTableMap.set(r.nomor, r));
        if (rows.length > 0) metadata.detectedKeySource = 'table';
        continue;
      }

      // Subject-content table (e.g. Data Percobaan Biologi / Geografi / Matematika)
      if (!parsingStarted) parsingStarted = true;
      const htmlTbl = tableToHtml(tbl);
      if (currentQuestion && !currentOptionKey) {
        currentQuestion.soal = `${currentQuestion.soal}\n${htmlTbl}`.trim();
        ensureQuestionAudit(currentQuestion.nomor).hasTable = true;
        const imgRes = resolveValidImage(tbl.imageRIds, currentQuestion.nomor);
        if (imgRes.dataUrl && !currentQuestion.gambarSoalUrl) {
          currentQuestion.gambarSoalUrl = imgRes.dataUrl;
          ensureQuestionAudit(currentQuestion.nomor).hasImage = true;
        }
      } else if (currentPassage && !currentQuestion) {
        currentPassage.teks = `${currentPassage.teks}\n${htmlTbl}`.trim();
        currentPassage.konten = currentPassage.teks;
      } else {
        pendingTableBeforeNextQuestion.push(htmlTbl);
      }
      continue;
    }

    if (tag !== 'p') continue;

    const para = extractParagraph(block, numberingState, styleFontMap, styleNumPrMap);
    if (para.isAksaraLampung) metadata.hasAksaraLampung = true;
    if (para.hasFormula) metadata.formulaCount += 1;

    const plain = para.plain;
    const html = para.html;

    // 1. Check section headers (Petunjuk Umum/Khusus or Kunci Jawaban)
    if (isKeySectionHeader(plain)) {
      insideKeySection = true;
      flushCurrentQuestion();
      flushCurrentPassage();
      continue;
    }

    if (insideKeySection) {
      // Parse text key lines like "1. B", "1-B", "1) B", "1 B"
      const keyPairs = Array.from(plain.matchAll(/(?:^|\s|,)(\d{1,3})\s*[\.\-\)\:]?\s*([A-E])(?=\s|,|;|$)/gi));
      for (const kp of keyPairs) {
        const num = parseInt(kp[1], 10);
        const key = kp[2].toUpperCase();
        if (num >= 1 && num <= 200) {
          textKeyMap.set(num, key);
          if (metadata.detectedKeySource === 'none') metadata.detectedKeySource = 'list';
        }
      }
      continue;
    }

    // 2. Header & Petunjuk anchoring before parsingStarted
    if (!parsingStarted) {
      if (isPetunjukHeader(plain)) {
        insidePetunjuk = true;
        continue;
      }
      if (insidePetunjuk) {
        // Check if first stimulus or Question 1 has arrived -> exit Petunjuk!
        const isFirstStimulus = Boolean(parseStimulusRange(plain));
        const isQ1Manual = /^(?:No\.?\s*)?1\s*[\.\)]\s+/i.test(plain) && plain.length > 8;
        const isQ1Auto = para.listMeta?.ilvl === 0 && para.listMeta.formattedValue === '1';
        if (!isFirstStimulus && !isQ1Manual && !isQ1Auto) {
          continue; // Still inside Petunjuk Umum / Petunjuk Khusus bullets
        }
        insidePetunjuk = false;
        parsingStarted = true;
      } else {
        if (isHeaderNoiseLine(plain) && para.imageRIds.length === 0) {
          continue;
        }
        // Check if this paragraph is the top banner logo image before any stimulus/question
        if (!plain && para.imageRIds.length > 0 && bIdx < 6) {
          continue;
        }
      }
    }

    if (isHeaderNoiseLine(plain) && para.imageRIds.length === 0) {
      continue;
    }

    // 3. Detect Stimulus Instruction Header ("Bacalah teks berikut untuk soal nomor 22-24" / "Read the text...")
    const stimRange = parseStimulusRange(plain);
    if (stimRange) {
      parsingStarted = true;
      flushCurrentQuestion();
      flushCurrentPassage();
      const terkait: number[] = [];
      for (let n = stimRange.nomorAwal; n <= stimRange.nomorAkhir; n++) terkait.push(n);
      currentPassage = {
        id: `wacana-${stimRange.nomorAwal}-${stimRange.nomorAkhir}-${Date.now()}`,
        teks: '',
        konten: '',
        nomorAwal: stimRange.nomorAwal,
        nomorAkhir: stimRange.nomorAkhir,
        nomorSoalTerkait: terkait,
        instruksi: plain,
      };
      metadata.stimulusCount += 1;
      continue;
    }

    // 4. Determine if paragraph is a NEW QUESTION
    let detectedQNum: number | null = null;
    let qBodyHtml = html;
    let qBodyPlain = plain;

    if (para.listMeta && para.listMeta.ilvl === 0 && para.listMeta.fmt === 'decimal') {
      const n = parseInt(para.listMeta.formattedValue, 10);
      if (!Number.isNaN(n) && n >= 1 && n <= 200) {
        detectedQNum = n;
        parsingStarted = true;
      }
    } else {
      // Manual numbered question: "1. ...", "1) ...", "No. 1. ..."
      const mQ = plain.match(/^(?:No\.?\s*)?(\d{1,3})\s*[\.\)]\s+([\s\S]*)$/i);
      if (mQ) {
        const candidateNum = parseInt(mQ[1], 10);
        const expectedNext: number = currentQuestion ? currentQuestion.nomor + 1 : 1;
        // Avoid misclassifying year/number inside stimulus text as question unless plausible sequence
        const plausibleSeq =
          candidateNum === 1 ||
          candidateNum === expectedNext ||
          (candidateNum > 0 && candidateNum <= expectedNext + 3 && !currentPassage) ||
          (currentPassage && candidateNum === currentPassage.nomorAwal);
        if (plausibleSeq && candidateNum >= 1 && candidateNum <= 200) {
          detectedQNum = candidateNum;
          parsingStarted = true;
          qBodyPlain = mQ[2].trim();
          qBodyHtml = html.replace(/^((?:<[^>]+>)*)\s*(?:No\.?\s*)?\d{1,3}\s*[\.\)]\s+/i, '$1').trim();
        }
      }
    }

    if (detectedQNum !== null) {
      flushCurrentQuestion();
      // Close active stimulus once first question starts (passage applies via nomorAwal..nomorAkhir!)
      if (currentPassage) {
        flushCurrentPassage();
      }

      const combinedSoal = [
        ...pendingTableBeforeNextQuestion,
        qBodyHtml || qBodyPlain,
      ]
        .filter(Boolean)
        .join('\n')
        .trim();
      pendingTableBeforeNextQuestion = [];

      const qImage =
        pendingImageBeforeNextQuestion.shift() ||
        resolveValidImage(para.imageRIds, detectedQNum).dataUrl;

      const matchedPassage = readingPassages.find(
        (p) => detectedQNum! >= p.nomorAwal && detectedQNum! <= p.nomorAkhir
      );

      currentQuestion = {
        nomor: detectedQNum,
        soal: combinedSoal,
        modelSoal: 'PG',
        pilihan: { A: '', B: '', C: '', D: '', E: '' },
        pilihanGambarUrl: {},
        kunci: '',
        skor: 2,
        gambarSoalUrl: qImage,
        wacanaId: matchedPassage?.id,
        stimulusGambarUrl: matchedPassage?.gambarUrl,
      };
      currentOptionKey = null;

      const aud = ensureQuestionAudit(detectedQNum);
      if (para.hasFormula) aud.hasFormula = true;
      if (para.isAksaraLampung) aud.hasAksaraLampung = true;
      if (qImage) aud.hasImage = true;
      if (matchedPassage) aud.hasStimulus = true;
      if (combinedSoal.includes('<table>')) aud.hasTable = true;

      // Check if options are inline on the same question line!
      const inlineOpts = extractInlineOptionsFromSingleLine(qBodyHtml, qBodyPlain);
      if (inlineOpts) {
        // Trim options from soal text
        const firstOptPos = currentQuestion.soal.search(/(?:<br\s*\/?>|\s)(?:<[^>]+>)*A[\.\)]\s+/i);
        if (firstOptPos > 0) {
          currentQuestion.soal = currentQuestion.soal.slice(0, firstOptPos).trim();
        }
        inlineOpts.forEach((opt) => {
          const cleaned = stripTrailingKeyMarker(opt.html, opt.plain);
          currentQuestion!.pilihan[opt.key] = cleaned.cleanHtml;
          if (cleaned.hasStarMarker) {
            currentQuestion!.kunci = opt.key;
            metadata.detectedKeySource = 'inline';
          }
        });
      }
      continue;
    }

    // 5. If inside an active readingPassage (between stimulus instruction and its first question)
    if (currentPassage && !currentQuestion) {
      if (para.imageRIds.length > 0) {
        const imgRes = resolveValidImage(para.imageRIds);
        if (imgRes.dataUrl && !currentPassage.gambarUrl) {
          currentPassage.gambarUrl = imgRes.dataUrl;
        }
      }
      if (plain) {
        if (/^(?:Adapted from|Sumber|Source)\s*:/i.test(plain)) {
          currentPassage.sumber = plain;
        } else if (
          !currentPassage.judul &&
          !currentPassage.teks &&
          plain.length <= 90 &&
          !/[.!?]$/.test(plain)
        ) {
          currentPassage.judul = plain;
        } else {
          currentPassage.teks = currentPassage.teks ? `${currentPassage.teks}\n${html}` : html;
          currentPassage.konten = currentPassage.teks;
        }
      }
      continue;
    }

    // 6. Check if paragraph is an OPTION (A-E) or inline Answer Key hint for currentQuestion
    if (currentQuestion) {
      // Inline "Kunci: B" or "Jawaban: B" right under the question
      const inlineKeyMatch = plain.match(/^(?:Kunci(?:\s+Jawaban)?|Jawaban)\s*[:\-=]\s*([A-E])\b/i);
      if (inlineKeyMatch) {
        currentQuestion.kunci = inlineKeyMatch[1].toUpperCase();
        metadata.detectedKeySource = 'inline';
        continue;
      }

      // Check Word auto-numbering Option (ilvl >= 1)
      let optKey: 'A' | 'B' | 'C' | 'D' | 'E' | null = null;
      let optHtml = html;
      let optPlain = plain;

      if (
        para.listMeta &&
        para.listMeta.ilvl >= 1 &&
        /^[A-E]$/i.test(para.listMeta.formattedValue)
      ) {
        optKey = para.listMeta.formattedValue.toUpperCase() as 'A' | 'B' | 'C' | 'D' | 'E';
      } else {
        // Check single line containing multiple options (e.g. "A. ... B. ... C. ...")
        const multiOpts = extractInlineOptionsFromSingleLine(html, plain);
        if (multiOpts) {
          multiOpts.forEach((o) => {
            const cleaned = stripTrailingKeyMarker(o.html, o.plain);
            currentQuestion!.pilihan[o.key] = cleaned.cleanHtml;
            if (cleaned.hasStarMarker) {
              currentQuestion!.kunci = o.key;
              metadata.detectedKeySource = 'inline';
            }
          });
          currentOptionKey = multiOpts[multiOpts.length - 1].key;
          continue;
        }

        // Standard single option line: "A. teks" or "A) teks" or "a. teks"
        const mOpt = plain.match(/^([A-Ea-e])[\.\)]\s+([\s\S]*)$/);
        if (mOpt) {
          optKey = mOpt[1].toUpperCase() as 'A' | 'B' | 'C' | 'D' | 'E';
          optPlain = mOpt[2].trim();
          optHtml = html.replace(/^((?:<[^>]+>)*)\s*[A-Ea-e][\.\)]\s+/i, '$1').trim();
        }
      }

      if (optKey) {
        const cleaned = stripTrailingKeyMarker(optHtml, optPlain);
        currentQuestion.pilihan[optKey] = cleaned.cleanHtml;
        currentOptionKey = optKey;

        if (cleaned.hasStarMarker) {
          currentQuestion.kunci = optKey;
          metadata.detectedKeySource = 'inline';
        }
        if (para.hasAnyHighlightYellow) recordOptFlag(currentQuestion.nomor, 'yellow', optKey);
        if (para.hasAnyColoredKeyHint) recordOptFlag(currentQuestion.nomor, 'color', optKey);
        if (para.isMostlyBold) recordOptFlag(currentQuestion.nomor, 'bold', optKey);

        const optImg = resolveValidImage(para.imageRIds, currentQuestion.nomor);
        if (optImg.dataUrl) {
          currentQuestion.pilihanGambarUrl = {
            ...(currentQuestion.pilihanGambarUrl || {}),
            [optKey]: optImg.dataUrl,
          };
          if (!currentQuestion.pilihan[optKey]) {
            currentQuestion.pilihan[optKey] = `[Gambar Opsi ${optKey}]`;
          }
          ensureQuestionAudit(currentQuestion.nomor).hasImage = true;
        }

        const aud = ensureQuestionAudit(currentQuestion.nomor);
        if (para.hasFormula) aud.hasFormula = true;
        if (para.isAksaraLampung) aud.hasAksaraLampung = true;
        continue;
      }

      // Continuation paragraph or image belonging to current question/option
      if (para.imageRIds.length > 0) {
        const imgRes = resolveValidImage(para.imageRIds, currentQuestion.nomor);
        if (imgRes.dataUrl) {
          if (currentOptionKey) {
            currentQuestion.pilihanGambarUrl = {
              ...(currentQuestion.pilihanGambarUrl || {}),
              [currentOptionKey]: imgRes.dataUrl,
            };
          } else if (!currentQuestion.gambarSoalUrl) {
            currentQuestion.gambarSoalUrl = imgRes.dataUrl;
          }
          ensureQuestionAudit(currentQuestion.nomor).hasImage = true;
        }
      }

      if (plain) {
        if (currentOptionKey) {
          currentQuestion.pilihan[currentOptionKey] =
            `${currentQuestion.pilihan[currentOptionKey]} ${html}`.trim();
        } else {
          currentQuestion.soal = `${currentQuestion.soal}\n${html}`.trim();
        }
      }
      continue;
    }

    // 7. Image appearing right before a question ("Perhatikan gambar berikut!" / standalone diagram)
    if (!currentQuestion && !currentPassage && para.imageRIds.length > 0 && parsingStarted) {
      const imgRes = resolveValidImage(para.imageRIds);
      if (imgRes.dataUrl) pendingImageBeforeNextQuestion.push(imgRes.dataUrl);
    }
  }

  flushCurrentQuestion();
  flushCurrentPassage();

  // ============================================================================
  // POST-PROCESSING: MERGE KEYS, COGNITIVE LEVELS, STIMULUS LINKS & AUDITS
  // ============================================================================
  const mcqQuestions = Array.from(mcqMap.values()).sort((a, b) => a.nomor - b.nomor);

  for (const q of mcqQuestions) {
    // Link readingPassage if detected out of order or missing
    if (!q.wacanaId) {
      const pas = readingPassages.find((p) => q.nomor >= p.nomorAwal && q.nomor <= p.nomorAkhir);
      if (pas) {
        q.wacanaId = pas.id;
        q.stimulusGambarUrl = pas.gambarUrl;
      }
    }

    // Answer key resolution priority: Table -> List -> Inline marker (*) -> Yellow highlight -> Color -> Exclusive Bold
    const tblKey = answerKeyTableMap.get(q.nomor);
    if (tblKey) {
      q.kunci = tblKey.kunci;
      if (tblKey.levelKognitif) q.levelKognitif = tblKey.levelKognitif;
      if (tblKey.materiPokok) q.materiPokok = tblKey.materiPokok;
    } else if (textKeyMap.has(q.nomor)) {
      q.kunci = textKeyMap.get(q.nomor)!;
    } else if (!q.kunci) {
      const flags = optionStyleFlags.get(q.nomor);
      if (flags) {
        if (flags.yellowOpts.size === 1) {
          q.kunci = Array.from(flags.yellowOpts)[0];
          metadata.detectedKeySource = 'inline';
        } else if (flags.coloredOpts.size === 1) {
          q.kunci = Array.from(flags.coloredOpts)[0];
          metadata.detectedKeySource = 'inline';
        } else if (flags.boldOpts.size === 1) {
          q.kunci = Array.from(flags.boldOpts)[0];
          metadata.detectedKeySource = 'inline';
        }
      }
    }

    // Validation audit per item
    const aud = ensureQuestionAudit(q.nomor);
    const filledOpts = (['A', 'B', 'C', 'D', 'E'] as const).filter(
      (k) => Boolean(q.pilihan[k]?.trim()) || Boolean(q.pilihanGambarUrl?.[k])
    ).length;

    if (filledOpts === 0) {
      // Looks like an Essay item without A-E options if no options were detected
      aud.warnings.push('Opsi A–E belum terdeteksi (periksa format opsi atau konversi ke Uraian).');
      aud.status = 'warning';
    } else if (filledOpts < 4) {
      aud.warnings.push(`Opsi hanya terdeteksi ${filledOpts} pilihan (< 4/5 opsi).`);
      aud.status = 'warning';
    }

    if (!q.kunci || !/^[A-E]$/i.test(q.kunci.trim())) {
      aud.warnings.push('Kunci jawaban belum terisi.');
      aud.status = 'warning';
    }
  }

  if (mcqQuestions.length === 0 && essayList.length === 0) {
    warnings.push(
      'Tidak ditemukan butir soal bernomor (1., 2., ...) pada dokumen. Pastikan penomoran soal menggunakan angka berurutan dan opsi A–E.'
    );
  }

  if (metadata.darkImageCount > 0) {
    warnings.push(
      `${metadata.darkImageCount} gambar terdeteksi kosong atau solid gelap — silakan tinjau dan ganti ulang di jendela Pratinjau Import.`
    );
  }

  return {
    mcqQuestions,
    essayRubrik: essayList,
    readingPassages,
    metadata,
    warnings,
  };
}

// ============================================================================
// MODE 2: INDEPENDENT ANSWER KEY PARSER (.docx / .xlsx / .csv / Quick Paste)
// ============================================================================

export function parseQuickPasteAnswerKeys(rawText: string): ParsedAnswerKeyEntry[] {
  const entries = new Map<number, ParsedAnswerKeyEntry>();
  const clean = cleanNbsp(rawText || '').trim();
  if (!clean) return [];

  // Pattern A: Numbered list e.g. "1. B", "1-B", "1) B", "1 B", "1. B (HOTS)"
  const numberedMatches = Array.from(
    clean.matchAll(/(?:^|[\s,;|\n])(\d{1,3})\s*[\.\-\)\:=]?\s*([A-E])(?:\s*\(?(LOTS|MOTS|HOTS)\)?)?(?=[\s,;|\n]|$)/gi)
  );
  if (numberedMatches.length >= 2) {
    for (const m of numberedMatches) {
      const nomor = parseInt(m[1], 10);
      const kunci = m[2].toUpperCase();
      const cog = m[3]?.toUpperCase() as 'LOTS' | 'MOTS' | 'HOTS' | undefined;
      if (nomor >= 1 && nomor <= 200) {
        entries.set(nomor, { nomor, kunci, levelKognitif: cog });
      }
    }
    return Array.from(entries.values()).sort((a, b) => a.nomor - b.nomor);
  }

  // Pattern B: Sequential raw letters e.g. "BCDAEABCDE..."
  const lettersOnly = clean.toUpperCase().replace(/[^A-E]/g, '');
  if (lettersOnly.length >= 2) {
    for (let i = 0; i < lettersOnly.length; i++) {
      entries.set(i + 1, { nomor: i + 1, kunci: lettersOnly[i] });
    }
    return Array.from(entries.values());
  }

  return [];
}

export async function parseSeparateAnswerKeyFile(file: File): Promise<ParsedAnswerKeyEntry[]> {
  const lower = file.name.toLowerCase();

  // 1. Excel (.xlsx, .xls) or CSV
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const entries = new Map<number, ParsedAnswerKeyEntry>();

    for (const sheetName of wb.SheetNames) {
      const sheet = wb.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: '' });
      for (const row of rows) {
        for (let c = 0; c < row.length; c++) {
          const cellA = String(row[c] ?? '').trim();
          if (/^\d{1,3}\.?$/.test(cellA)) {
            const nomor = parseInt(cellA, 10);
            const cellB = String(row[c + 1] ?? '').trim().toUpperCase().replace(/[^A-E]/g, '');
            if (nomor >= 1 && nomor <= 200 && /^[A-E]$/.test(cellB)) {
              const rawCog = String(row[c + 2] ?? '').trim().toUpperCase();
              const cog: 'LOTS' | 'MOTS' | 'HOTS' | undefined = rawCog.includes('HOTS')
                ? 'HOTS'
                : rawCog.includes('MOTS')
                ? 'MOTS'
                : rawCog.includes('LOTS')
                ? 'LOTS'
                : undefined;
              const materi = String(row[c + 3] ?? '').trim() || undefined;
              entries.set(nomor, { nomor, kunci: cellB, levelKognitif: cog, materiPokok: materi });
            }
          }
        }
      }
    }
    if (entries.size > 0) {
      return Array.from(entries.values()).sort((a, b) => a.nomor - b.nomor);
    }
  }

  // 2. Separate Word (.docx) Answer Key file
  if (lower.endsWith('.docx')) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf) {
      throw new Error('File kunci berformat .doc lama. Simpan ulang sebagai .docx terlebih dahulu.');
    }
    const zip = await JSZip.loadAsync(buf);
    const docXml = await zip.file('word/document.xml')?.async('string');
    if (!docXml) throw new Error('word/document.xml tidak ditemukan dalam file kunci.');

    const parser = new DOMParser();
    const doc = parser.parseFromString(docXml, 'application/xml');
    const numberingStr = await zip.file('word/numbering.xml')?.async('string');
    const numberingDoc = numberingStr ? parser.parseFromString(numberingStr, 'application/xml') : null;
    const numberingState = buildNumberingState(numberingDoc);

    const entries = new Map<number, ParsedAnswerKeyEntry>();
    for (const tblEl of getAllDescendants(doc.documentElement, 'tbl')) {
      const tbl = extractTable(tblEl, numberingState, new Map(), new Map());
      for (const item of parseAnswerKeyTable(tbl)) {
        entries.set(item.nomor, item);
      }
    }

    // Also scan paragraphs if keys are written as list "1. B", "2. C"
    const pTexts: string[] = [];
    for (const pEl of getAllDescendants(doc.documentElement, 'p')) {
      const p = extractParagraph(pEl, numberingState, new Map(), new Map());
      const line = `${p.listMeta?.prefix || ''}${p.plain}`.trim();
      if (line) pTexts.push(line);
    }
    for (const item of parseQuickPasteAnswerKeys(pTexts.join('\n'))) {
      if (!entries.has(item.nomor)) entries.set(item.nomor, item);
    }

    return Array.from(entries.values()).sort((a, b) => a.nomor - b.nomor);
  }

  // 3. Plain text / TXT
  const text = await file.text();
  return parseQuickPasteAnswerKeys(text);
}
