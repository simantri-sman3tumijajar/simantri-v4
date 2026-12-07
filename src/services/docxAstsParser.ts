import JSZip from 'jszip';
import {
  AstsAksaraSegment,
  AstsEliminationAudit,
  AstsEssayItem,
  AstsMediaAsset,
  AstsOrphanAnswerEntry,
  AstsParseResult,
  AstsReconciliationEntry,
  AstsStimulusGroup,
  AstsSubjectProfile,
  AstsSubQuestion,
  inferSubjectProfileFromName,
} from '../types/astsEssay';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// ============================================================================
// XML & TEXT HELPERS
// ============================================================================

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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// ============================================================================
// OMML (<m:oMath> / <m:oMathPara>) -> LaTeX CONVERTER (ZERO-LOSS)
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

function wrapGroupIfNeeded(base: string): string {
  const t = base.trim();
  if (!t) return '{}';
  if (t.length === 1 || /^\\[A-Za-z]+$/.test(t)) return t;
  if (t.startsWith('{') && t.endsWith('}')) return t;
  return `{${t}}`;
}

function ommlChildrenToLatex(el: Element): string {
  return getChildElements(el)
    .map((c) => ommlElementToLatex(c))
    .join('');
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

// ============================================================================
// MEDIA EXTRACTION & VALIDATION
// ============================================================================

interface RawMediaAsset {
  rId: string;
  target: string;
  dataUrl: string;
  isCorruptOrDark: boolean;
  warning?: string;
}

async function checkImageQuality(dataUrl: string): Promise<{ isCorruptOrDark: boolean; warning?: string }> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return { isCorruptOrDark: false };
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        if (img.width < 8 || img.height < 8) {
          resolve({ isCorruptOrDark: true, warning: 'Gambar terlalu kecil (<8px).' });
          return;
        }
        const canvas = document.createElement('canvas');
        const w = Math.min(48, img.width);
        const h = Math.min(48, img.height);
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ isCorruptOrDark: false });
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        let darkCount = 0;
        const total = w * h;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 15 || (data[i] < 16 && data[i + 1] < 16 && data[i + 2] < 16)) {
            darkCount += 1;
          }
        }
        if (darkCount / total > 0.97) {
          resolve({ isCorruptOrDark: true, warning: 'Gambar terdeteksi gelap/kosong.' });
          return;
        }
        resolve({ isCorruptOrDark: false });
      } catch {
        resolve({ isCorruptOrDark: false });
      }
    };
    img.onerror = () => resolve({ isCorruptOrDark: true, warning: 'Format gambar gagal dimuat di browser (kemungkinan EMF/WMF lama).' });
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
  const def = lvlMap?.get(ilvl) || { numFmt: ilvl === 0 ? 'decimal' : 'lowerLetter', lvlText: `%${ilvl + 1}.`, start: 1 };

  if (!state.counters.has(numId)) state.counters.set(numId, new Map());
  const numCounters = state.counters.get(numId)!;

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
// STYLE & PARAGRAPH EXTRACTION (INCLUDING AKSARA LAMPUNG & MATH)
// ============================================================================

function isLampungFontName(font: string): boolean {
  return /lampung|kaganga|aksara\s*lampung/i.test(font || '');
}

function containsLampungUnicode(text: string): boolean {
  return /[\uA930-\uA95F\uA980-\uA9DF]/.test(text || '');
}

function buildStyleMaps(stylesDoc: Document | null): {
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
          getWAttr(rFonts, 'cs') ||
          '';
        if (fname) styleFontMap.set(styleId, fname);
      }
    }
    const pPr = getChildElements(st, 'ppr')[0];
    const numPr = pPr ? getChildElements(pPr, 'numpr')[0] : null;
    if (numPr) {
      const numId = getWAttr(getChildElements(numPr, 'numid')[0], 'val');
      const ilvl = Number(getWAttr(getChildElements(numPr, 'ilvl')[0], 'val') || '0');
      if (numId) styleNumPrMap.set(styleId, { numId, ilvl });
    }
  }
  return { styleFontMap, styleNumPrMap };
}

interface ExtractedParagraph {
  html: string;
  plain: string;
  hasAnyHighlightYellow: boolean;
  isAksaraLampung: boolean;
  aksaraSegments: Array<{ text: string; fontFamily: string; mode: 'unicode' | 'font_kaganga' }>;
  mathBlocks: string[];
  imageRIds: string[];
  hasBoxBorder: boolean;
  listMeta?: { prefix: string; fmt: string; ilvl: number; formattedValue: string } | null;
}

function extractParagraph(
  pEl: Element,
  numberingState: NumberingState,
  styleFontMap: Map<string, string>,
  styleNumPrMap: Map<string, { numId: string; ilvl: number }>
): ExtractedParagraph {
  const pPr = getChildElements(pEl, 'ppr')[0];
  const pStyle = pPr ? getWAttr(getChildElements(pPr, 'pstyle')[0], 'val') : '';
  const defaultStyleFont = pStyle ? styleFontMap.get(pStyle) || '' : '';

  const pBdr = pPr ? getChildElements(pPr, 'pbdr')[0] : null;
  const hasBoxBorder = Boolean(
    pBdr &&
      (getChildElements(pBdr, 'left')[0] ||
        getChildElements(pBdr, 'top')[0] ||
        getChildElements(pBdr, 'right')[0])
  );

  // Resolve numbering (<w:numPr>)
  let numId = '';
  let ilvl = 0;
  const numPr = pPr ? getChildElements(pPr, 'numpr')[0] : null;
  if (numPr) {
    numId = getWAttr(getChildElements(numPr, 'numid')[0], 'val');
    ilvl = Number(getWAttr(getChildElements(numPr, 'ilvl')[0], 'val') || '0');
  } else if (pStyle && styleNumPrMap.has(pStyle)) {
    const sNum = styleNumPrMap.get(pStyle)!;
    numId = sNum.numId;
    ilvl = sNum.ilvl;
  }

  let listMeta: { prefix: string; fmt: string; ilvl: number; formattedValue: string } | null = null;
  if (numId && numId !== '0') {
    listMeta = nextListPrefix(numberingState, numId, ilvl);
  }

  let html = '';
  let plain = '';
  let hasAnyHighlightYellow = false;
  let isAksaraLampung = false;
  const aksaraSegments: Array<{ text: string; fontFamily: string; mode: 'unicode' | 'font_kaganga' }> = [];
  const mathBlocks: string[] = [];
  const imageRIds: string[] = [];

  const processRun = (rEl: Element) => {
    const rPr = getChildElements(rEl, 'rpr')[0];
    let isBold = false;
    let isItalic = false;
    let isUnderline = false;
    let isSup = false;
    let isSub = false;
    let isStrike = false;
    let fontName = defaultStyleFont;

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
      const va = getWAttr(vaEl, 'val');
      if (va === 'superscript') isSup = true;
      if (va === 'subscript') isSub = true;

      const hlEl = getChildElements(rPr, 'highlight')[0];
      const hl = getWAttr(hlEl, 'val').toLowerCase();
      if (hl === 'yellow' || hl === 'green' || hl === 'cyan') {
        hasAnyHighlightYellow = true;
      }

      const rFonts = getChildElements(rPr, 'rfonts')[0];
      if (rFonts) {
        fontName =
          getWAttr(rFonts, 'ascii') ||
          getWAttr(rFonts, 'hAnsi') ||
          getWAttr(rFonts, 'cs') ||
          fontName;
      }
    }

    // Images inside run (<w:drawing>, <w:pict>)
    for (const blip of getAllDescendants(rEl, 'blip')) {
      const rId = blip.getAttribute('r:embed') || blip.getAttributeNS(R_NS, 'embed') || '';
      if (rId) imageRIds.push(rId);
    }
    for (const imgData of getAllDescendants(rEl, 'imagedata')) {
      const rId = imgData.getAttribute('r:id') || imgData.getAttributeNS(R_NS, 'id') || '';
      if (rId) imageRIds.push(rId);
    }

    let runRawText = '';
    for (const child of getChildElements(rEl)) {
      const cn = localName(child);
      if (cn === 't') runRawText += child.textContent || '';
      else if (cn === 'tab') runRawText += ' ';
      else if (cn === 'br') runRawText += '\n';
    }

    if (!runRawText) return;

    const cleanRaw = cleanNbsp(runRawText);
    const hasUnicodeLampung = containsLampungUnicode(cleanRaw);
    const runIsLampungFont = isLampungFontName(fontName);
    const runIsLampung = (runIsLampungFont && /[A-Za-z]/.test(cleanRaw)) || hasUnicodeLampung;

    if (runIsLampung) {
      isAksaraLampung = true;
      aksaraSegments.push({
        text: cleanRaw,
        fontFamily: fontName || 'Aksara Lampung',
        mode: hasUnicodeLampung ? 'unicode' : 'font_kaganga',
      });
    }

    let formatted = escapeHtml(cleanRaw).replace(/\n/g, '<br/>');
    if (isSup) formatted = `<sup>${formatted}</sup>`;
    if (isSub) formatted = `<sub>${formatted}</sub>`;
    if (isStrike) formatted = `<del>${formatted}</del>`;
    if (isUnderline) formatted = `<u>${formatted}</u>`;
    if (isItalic) formatted = `<i>${formatted}</i>`;
    if (isBold) formatted = `<b>${formatted}</b>`;
    if (runIsLampung) {
      const modeAttr = hasUnicodeLampung ? 'unicode' : 'font_kaganga';
      const fontAttr = escapeHtml(fontName || 'Aksara Lampung');
      formatted = `<span class="aksara-lampung" data-font="${fontAttr}" data-mode="${modeAttr}">${formatted}</span>`;
    }

    html += formatted;
    plain += cleanRaw;
  };

  for (const child of getChildElements(pEl)) {
    const cn = localName(child);
    if (cn === 'r') {
      processRun(child);
    } else if (cn === 'hyperlink' || cn === 'ins' || cn === 'sdt' || cn === 'smarttag') {
      for (const r of getAllDescendants(child, 'r')) processRun(r);
    } else if (cn === 'omath') {
      const latex = ommlElementToLatex(child).trim();
      if (latex) {
        const expr = `$${latex}$`;
        mathBlocks.push(expr);
        html += expr;
        plain += expr;
      }
    } else if (cn === 'omathpara') {
      const latex = ommlElementToLatex(child).trim();
      if (latex) {
        const expr = `$$${latex}$$`;
        mathBlocks.push(expr);
        html += expr;
        plain += expr;
      }
    }
  }

  return {
    html: html.trim(),
    plain: cleanNbsp(plain).replace(/\s+/g, ' ').trim(),
    hasAnyHighlightYellow,
    isAksaraLampung,
    aksaraSegments,
    mathBlocks,
    imageRIds,
    hasBoxBorder,
    listMeta,
  };
}

interface ExtractedTable {
  rows: Array<{
    cells: Array<{
      html: string;
      plain: string;
      colSpan: number;
      isHeader: boolean;
      mathBlocks: string[];
      imageRIds: string[];
      aksaraSegments: Array<{ text: string; fontFamily: string; mode: 'unicode' | 'font_kaganga' }>;
    }>;
  }>;
  plainAll: string;
  imageRIds: string[];
  mathBlocks: string[];
}

function extractTable(
  tblEl: Element,
  numberingState: NumberingState,
  styleFontMap: Map<string, string>,
  styleNumPrMap: Map<string, { numId: string; ilvl: number }>
): ExtractedTable {
  const rows: ExtractedTable['rows'] = [];
  const allImg: string[] = [];
  const allMath: string[] = [];
  const plainParts: string[] = [];

  for (const tr of getChildElements(tblEl, 'tr')) {
    const trPr = getChildElements(tr, 'trpr')[0];
    const isTblHeader = Boolean(trPr && getChildElements(trPr, 'tblheader').length > 0);
    const cells: ExtractedTable['rows'][number]['cells'] = [];

    for (const tc of getChildElements(tr, 'tc')) {
      const tcPr = getChildElements(tc, 'tcpr')[0];
      const gridSpanEl = tcPr ? getChildElements(tcPr, 'gridspan')[0] : null;
      const colSpan = Number(getWAttr(gridSpanEl, 'val') || '1') || 1;

      const paras = getChildElements(tc, 'p').map((p) =>
        extractParagraph(p, numberingState, styleFontMap, styleNumPrMap)
      );
      const cellHtml = paras.map((p) => p.html).filter(Boolean).join('<br/>');
      const cellPlain = paras.map((p) => p.plain).filter(Boolean).join(' ');
      const cellImgs = paras.flatMap((p) => p.imageRIds);
      const cellMath = paras.flatMap((p) => p.mathBlocks);
      const cellAksara = paras.flatMap((p) => p.aksaraSegments);

      allImg.push(...cellImgs);
      allMath.push(...cellMath);
      if (cellPlain) plainParts.push(cellPlain);

      cells.push({
        html: cellHtml,
        plain: cellPlain,
        colSpan,
        isHeader: isTblHeader,
        mathBlocks: cellMath,
        imageRIds: cellImgs,
        aksaraSegments: cellAksara,
      });
    }
    if (cells.length > 0) rows.push({ cells });
  }

  return {
    rows,
    plainAll: plainParts.join(' '),
    imageRIds: allImg,
    mathBlocks: allMath,
  };
}

function tableToHtml(tbl: ExtractedTable): string {
  const body = tbl.rows
    .map((r, rIdx) => {
      const tag = rIdx === 0 || r.cells.every((c) => c.isHeader) ? 'th' : 'td';
      const tds = r.cells
        .map((c) => {
          const cs = c.colSpan > 1 ? ` colspan="${c.colSpan}"` : '';
          return `<${tag}${cs}>${c.html || c.plain || ''}</${tag}>`;
        })
        .join('');
      return `<tr>${tds}</tr>`;
    })
    .join('');
  return `<table class="simantri-docx-table">${body}</table>`;
}

// ============================================================================
// SMART HEADER, KOP SURAT & NOISE ELIMINATION FILTERS
// ============================================================================

function isKopOrInstitutionNoise(plain: string, beforeFirstQuestion: boolean): boolean {
  const clean = plain.trim();
  if (!clean) return false;
  if (
    /^(pemerintah\s+provinsi\s+lampung|dinas\s+pendidikan|sma\s+negeri\s+\d+|sman\s+\d+|npsn\s*:|nss\s*:|akreditasi|alamat\s*:|e-?mail\s*:|website\s*:)/i.test(
      clean
    )
  ) {
    return true;
  }
  if (
    beforeFirstQuestion &&
    /(pemerintah\s+provinsi|tulang\s+bawang\s+barat|tumijajar|makarti\s+suku|69955116|30\.1\.1812|smantitumijajar)/i.test(
      clean
    )
  ) {
    return true;
  }
  return false;
}

function isExamTitleOrInstructionNoise(plain: string, beforeFirstQuestion: boolean): boolean {
  const clean = plain.trim();
  if (!clean) return false;

  if (
    /^(lembar\s+soal(\s+dan\s+lembar\s+jawaban)?|lembar\s+jawaban|asesmen\s+sumatif\s+tengah\s+semester|penilaian\s+tengah\s+semester|ujian\s+tengah\s+semester|asts|sts\s+(ganjil|genap)|tahun\s+pelajaran\s+\d{4})/i.test(
      clean
    )
  ) {
    return true;
  }

  if (
    beforeFirstQuestion &&
    /^(jawab\s+dan\s+jelaskan\s+soal|kerjakan\s+soal\s+(berikut|uraian)|petunjuk\s+(umum|khusus)|pilihlah\s+atau\s+jawablah)/i.test(
      clean
    )
  ) {
    return true;
  }

  if (
    beforeFirstQuestion &&
    /^(mata\s+pelajaran|mapel|kelas|hari\s*\/\s*tanggal|hari|pukul|waktu|alokasi\s+waktu|nama(\s+siswa)?|nomor(\s+peserta)?|nilai|guru\s+pengampu)\s*:/i.test(
      clean
    )
  ) {
    return true;
  }

  return false;
}

function isDottedAnswerNoise(plain: string): boolean {
  const clean = plain.trim();
  if (!clean) return false;
  // Pure dots or underscores: "........", "_______", "--------"
  if (/^[._\-–—\s]{6,}$/.test(clean)) return true;
  // "Jawab:" or "Jawaban:" followed ONLY by dots/underscores or empty
  if (/^jawab(an)?(\s+siswa)?\s*[:\-]?\s*[._\-–—\s]*$/i.test(clean)) return true;
  return false;
}

function isKopTable(tbl: ExtractedTable, blockIndex: number): boolean {
  const p = tbl.plainAll;
  if (blockIndex <= 6 && /(pemerintah\s+provinsi|sma\s+negeri|npsn|akreditasi|alamat\s*:)/i.test(p)) {
    return true;
  }
  return false;
}

function isMetadataTable(tbl: ExtractedTable, blockIndex: number): boolean {
  const p = tbl.plainAll;
  if (
    blockIndex <= 10 &&
    /(mata\s+pelajaran|hari\s*\/?\s*tanggal|alokasi\s+waktu|waktu|nama\s*:)/i.test(p) &&
    /(kelas|nomor|nilai|pukul|semester|tahun\s+pelajaran)/i.test(p)
  ) {
    return true;
  }
  return false;
}

function extractMetadataFromText(plain: string, meta: AstsParseResult['inferredMetadata']) {
  const clean = cleanNbsp(plain);
  const mapelM = clean.match(/mata\s+pelajaran\s*:\s*([^\n|]+?)(?=\s+(?:kelas|nama|hari|waktu|pukul|$))/i);
  if (mapelM && !meta.mataPelajaran) {
    const val = mapelM[1].replace(/[._]+/g, '').trim();
    if (val) meta.mataPelajaran = val;
  }
  const kelasM = clean.match(/kelas\s*:\s*([^\n|]+?)(?=\s+(?:hari|nama|nomor|waktu|pukul|semester|$))/i);
  if (kelasM && !meta.kelas) {
    const val = kelasM[1].replace(/[._]+/g, '').trim();
    if (val) meta.kelas = val;
  }
  const hariM = clean.match(/hari\s*\/?\s*tanggal\s*:\s*([^\n|]+?)(?=\s+(?:pukul|waktu|nama|nomor|$))/i);
  if (hariM && !meta.hariTanggal) {
    const val = hariM[1].replace(/[._]+/g, '').trim();
    if (val && val !== '-') meta.hariTanggal = val;
  }
  const pukulM = clean.match(/pukul\s*:\s*([^\n|]+?)(?=\s+(?:waktu|nama|nomor|nilai|$))/i);
  if (pukulM && !meta.pukul) {
    const val = pukulM[1].replace(/[._]+/g, '').trim();
    if (val) meta.pukul = val;
  }
  const waktuM = clean.match(/(?:alokasi\s+)?waktu\s*:\s*(\d{2,3})\s*(?:menit|mnt)/i);
  if (waktuM && !meta.waktuMenit) {
    meta.waktuMenit = parseInt(waktuM[1], 10);
  }
  const tpM = clean.match(/T\.?P\.?\s*(\d{4}\s*\/\s*\d{4})/i) || clean.match(/tahun\s+pelajaran\s*:?\s*(\d{4}\s*\/\s*\d{4})/i);
  if (tpM && !meta.tahunAjaran) {
    meta.tahunAjaran = tpM[1].replace(/\s+/g, '');
  }
  if (/\bgenap\b/i.test(clean) && !meta.semester) meta.semester = 'Genap';
  else if (/\bganjil\b/i.test(clean) && !meta.semester) meta.semester = 'Ganjil';
}

function isKeySectionHeader(plain: string): boolean {
  const clean = plain.trim().replace(/[:.\s]+$/g, '');
  return /^(kunci\s+jawaban(\s+(dan\s+)?pedoman\s+penskoran)?|pedoman\s+penskoran|rubrik\s+penilaian|pembahasan\s+dan\s+kunci(\s+jawaban)?|kunci\s+essay|jawaban\s+dan\s+rubrik)$/i.test(
    clean
  );
}

function isStimulusRangeIntro(plain: string): { nomorAwal: number; nomorAkhir: number } | null {
  const mId = plain.match(
    /(?:bacalah|perhatikan|simaklah|cermati)\s+(?:teks|wacana|kutipan|puisi|dialog|percakapan|surat|bacaan|artikel|paragraf|tabel|infografis)[\s\S]*?(?:nomor|no\.?|soal)\s*(\d{1,3})\s*(?:s\.?d\.?|sampai(?:\s+dengan)?|-|–|hingga)\s*(\d{1,3})/i
  );
  if (mId) {
    const a = parseInt(mId[1], 10);
    const b = parseInt(mId[2], 10);
    if (a > 0 && b >= a) return { nomorAwal: a, nomorAkhir: b };
  }
  const mEn = plain.match(
    /read\s+(?:the\s+following\s+)?(?:text|passage|dialogue|poem|letter)[\s\S]*?(?:questions?|numbers?)\s*(\d{1,3})\s*(?:to|until|-|–)\s*(\d{1,3})/i
  );
  if (mEn) {
    const a = parseInt(mEn[1], 10);
    const b = parseInt(mEn[2], 10);
    if (a > 0 && b >= a) return { nomorAwal: a, nomorAkhir: b };
  }
  return null;
}

// ============================================================================
// CORE XML DOCUMENT EXTRACTOR (SHARED BY QUESTION & ANSWER FILES)
// ============================================================================

interface ExtractedDocBlock {
  kind: 'paragraph' | 'table';
  para?: ExtractedParagraph;
  tbl?: ExtractedTable;
  blockIndex: number;
}

async function readDocxIntoBlocks(file: File): Promise<{
  blocks: ExtractedDocBlock[];
  mediaMap: Map<string, RawMediaAsset>;
  headerFooterPresent: boolean;
}> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    throw new Error(
      `File "${file.name}" masih berformat .doc (Word 97-2003). Harap Save As menjadi .docx terlebih dahulu.`
    );
  }

  const zip = await JSZip.loadAsync(buf);
  const docXmlStr = await zip.file('word/document.xml')?.async('string');
  if (!docXmlStr) {
    throw new Error(`File "${file.name}" bukan dokumen .docx yang valid (word/document.xml hilang).`);
  }

  const headerFooterPresent = Object.keys(zip.files).some((name) =>
    /^word\/(header|footer)\d*\.xml$/i.test(name)
  );

  const parser = new DOMParser();
  const docXml = parser.parseFromString(docXmlStr, 'application/xml');

  const numberingStr = await zip.file('word/numbering.xml')?.async('string');
  const numberingDoc = numberingStr ? parser.parseFromString(numberingStr, 'application/xml') : null;
  const numberingState = buildNumberingState(numberingDoc);

  const stylesStr = await zip.file('word/styles.xml')?.async('string');
  const stylesDoc = stylesStr ? parser.parseFromString(stylesStr, 'application/xml') : null;
  const { styleFontMap, styleNumPrMap } = buildStyleMaps(stylesDoc);

  // Extract media from word/_rels/document.xml.rels
  const relsStr = await zip.file('word/_rels/document.xml.rels')?.async('string');
  const mediaMap = new Map<string, RawMediaAsset>();
  if (relsStr) {
    const relsDoc = parser.parseFromString(relsStr, 'application/xml');
    for (const rel of getAllDescendants(relsDoc.documentElement, 'relationship')) {
      const rId = rel.getAttribute('Id') || '';
      const target = rel.getAttribute('Target') || '';
      const type = rel.getAttribute('Type') || '';
      if (!rId || !target || !type.toLowerCase().includes('/image')) continue;

      const normPath = target.startsWith('/')
        ? target.slice(1)
        : target.startsWith('word/')
        ? target
        : `word/${target.replace(/^\.\//, '')}`;
      const zipFile = zip.file(normPath);
      if (!zipFile) continue;

      const ext = normPath.split('.').pop()?.toLowerCase() || 'png';
      const mime =
        ext === 'jpg' || ext === 'jpeg'
          ? 'image/jpeg'
          : ext === 'gif'
          ? 'image/gif'
          : ext === 'webp'
          ? 'image/webp'
          : ext === 'svg'
          ? 'image/svg+xml'
          : ext === 'bmp'
          ? 'image/bmp'
          : 'image/png';

      const b64 = await zipFile.async('base64');
      const dataUrl = `data:${mime};base64,${b64}`;
      const quality =
        ext === 'emf' || ext === 'wmf' || ext === 'tif' || ext === 'tiff'
          ? {
              isCorruptOrDark: true,
              warning: `Gambar berformat ${ext.toUpperCase()} lama; disarankan simpan ulang sebagai PNG/JPG di Word.`,
            }
          : await checkImageQuality(dataUrl);

      mediaMap.set(rId, {
        rId,
        target: normPath,
        dataUrl,
        isCorruptOrDark: quality.isCorruptOrDark,
        warning: quality.warning,
      });
    }
  }

  const bodyEl = getFirstDescendant(docXml.documentElement, 'body');
  if (!bodyEl) {
    throw new Error(`Struktur <w:body> tidak ditemukan pada "${file.name}".`);
  }

  const blocks: ExtractedDocBlock[] = [];
  const children = getChildElements(bodyEl);
  for (let i = 0; i < children.length; i++) {
    const el = children[i];
    const tag = localName(el);
    if (tag === 'p') {
      blocks.push({
        kind: 'paragraph',
        para: extractParagraph(el, numberingState, styleFontMap, styleNumPrMap),
        blockIndex: i,
      });
    } else if (tag === 'tbl') {
      blocks.push({
        kind: 'table',
        tbl: extractTable(el, numberingState, styleFontMap, styleNumPrMap),
        blockIndex: i,
      });
    }
  }

  return { blocks, mediaMap, headerFooterPresent };
}

// ============================================================================
// SUB-QUESTION & INLINE KEY HELPERS
// ============================================================================

function detectSubQuestionPrefix(
  para: ExtractedParagraph
): { label: string; bodyPlain: string; bodyHtml: string } | null {
  if (para.listMeta && para.listMeta.ilvl >= 1) {
    const lbl = para.listMeta.formattedValue || para.listMeta.prefix.replace(/[^a-zA-Z0-9]/g, '');
    if (lbl && para.plain.trim()) {
      return {
        label: lbl,
        bodyPlain: para.plain,
        bodyHtml: para.html,
      };
    }
  }

  // Manual sub-question: "a. ...", "a) ...", "b. ...", "(a) ..."
  const mAlpha = para.plain.match(/^\(?([a-h])[\.\)]\s+([\s\S]+)$/i);
  if (mAlpha) {
    // Only match lowercase a-h or unambiguous single-letter sub-question
    const bodyHtml = para.html.replace(/^((?:<[^>]+>)*)\s*\(?[a-h][\.\)]\s+/i, '$1').trim();
    return {
      label: mAlpha[1].toLowerCase(),
      bodyPlain: mAlpha[2].trim(),
      bodyHtml,
    };
  }

  // Roman sub-question: "i. ...", "ii. ..."
  const mRom = para.plain.match(/^([ivx]{1,4})[\.\)]\s+([\s\S]+)$/i);
  if (mRom && /^(i|ii|iii|iv|v|vi|vii|viii)$/i.test(mRom[1])) {
    const bodyHtml = para.html.replace(/^((?:<[^>]+>)*)\s*[ivx]{1,4}[\.\)]\s+/i, '$1').trim();
    return {
      label: mRom[1].toLowerCase(),
      bodyPlain: mRom[2].trim(),
      bodyHtml,
    };
  }

  return null;
}

function detectInlineKeyOrRubricPrefix(
  plain: string,
  html: string
): { kind: 'answer' | 'rubric' | 'score' | 'tolerance'; textHtml: string; score?: number } | null {
  const scoreM = plain.match(/^(?:\[?\s*(?:bobot|skor(?:\s+maks(?:imal)?)?|poin)\s*[:=]\s*(\d+(?:\.\d+)?)\s*\]?)/i);
  if (scoreM) {
    const rest = plain.slice(scoreM[0].length).replace(/^[\s\-|]+/, '').trim();
    return {
      kind: 'score',
      score: parseFloat(scoreM[1]),
      textHtml: rest ? escapeHtml(rest) : '',
    };
  }

  const ansM = plain.match(
    /^(?:\[?\s*(?:kunci(?:\s+jawaban)?|jawaban(?:\s+benar)?|pembahasan|kunci\s*\/\s*rubrik)\s*\]?\s*[:\-]\s*)([\s\S]*)$/i
  );
  if (ansM) {
    const bodyHtml = html
      .replace(
        /^((?:<[^>]+>)*)\s*\[?\s*(?:kunci(?:\s+jawaban)?|jawaban(?:\s+benar)?|pembahasan|kunci\s*\/\s*rubrik)\s*\]?\s*[:\-]\s*/i,
        '$1'
      )
      .trim();
    return { kind: 'answer', textHtml: bodyHtml || escapeHtml(ansM[1]) };
  }

  const rubM = plain.match(/^(?:pedoman\s+penskoran|rubrik(?:\s+penilaian)?|kriteria\s+skor)\s*[:\-]\s*([\s\S]*)$/i);
  if (rubM) {
    const bodyHtml = html
      .replace(/^((?:<[^>]+>)*)\s*(?:pedoman\s+penskoran|rubrik(?:\s+penilaian)?|kriteria\s+skor)\s*[:\-]\s*/i, '$1')
      .trim();
    return { kind: 'rubric', textHtml: bodyHtml || escapeHtml(rubM[1]) };
  }

  const tolM = plain.match(/^(?:toleransi(?:\s+jawaban)?|catatan\s+guru)\s*[:\-]\s*([\s\S]*)$/i);
  if (tolM) {
    return { kind: 'tolerance', textHtml: tolM[1].trim() };
  }

  return null;
}

function parseAnswerKeyTableRows(
  tbl: ExtractedTable,
  mediaMap: Map<string, RawMediaAsset>
): Map<number, AstsOrphanAnswerEntry> {
  const out = new Map<number, AstsOrphanAnswerEntry>();
  if (tbl.rows.length === 0) return out;

  const headerText = tbl.rows[0].cells.map((c) => c.plain.toLowerCase()).join(' | ');
  const looksLikeAnswerTable =
    /(no|nomor)/.test(headerText) && /(kunci|jawaban|rubrik|skor|bobot|uraian)/.test(headerText);

  if (!looksLikeAnswerTable && tbl.rows.length < 2) return out;

  // Locate column indices dynamically
  let colNo = 0;
  let colAns = 1;
  let colRubric = -1;
  let colScore = -1;

  if (looksLikeAnswerTable) {
    tbl.rows[0].cells.forEach((c, idx) => {
      const h = c.plain.toLowerCase();
      if (/\b(no|nomor)\b/.test(h)) colNo = idx;
      else if (/(kunci|jawaban|uraian\s+jawaban|pembahasan)/.test(h)) colAns = idx;
      else if (/(rubrik|pedoman|penskoran|kriteria)/.test(h)) colRubric = idx;
      else if (/(skor|bobot|poin|nilai)/.test(h)) colScore = idx;
    });
  }

  const startIdx = looksLikeAnswerTable ? 1 : 0;
  for (let r = startIdx; r < tbl.rows.length; r++) {
    const cells = tbl.rows[r].cells;
    if (cells.length < 2) continue;
    const rawNo = cells[colNo]?.plain.trim() || '';
    const numM = rawNo.match(/^(\d{1,3})\.?([a-h])?$/i);
    if (!numM) continue;

    const num = parseInt(numM[1], 10);
    const subLbl = numM[2]?.toLowerCase();
    const ansCell = cells[colAns];
    const rubCell = colRubric >= 0 ? cells[colRubric] : undefined;
    const scoreCell = colScore >= 0 ? cells[colScore] : undefined;

    const parsedScore = scoreCell ? parseFloat(scoreCell.plain.replace(/[^0-9.]/g, '')) : undefined;
    const imgs: AstsMediaAsset[] = (ansCell?.imageRIds || [])
      .map((rId, idx) => {
        const asset = mediaMap.get(rId);
        if (!asset) return null;
        return {
          id: `ans-tbl-img-${num}-${idx}`,
          dataUrl: asset.dataUrl,
          position: 'answer_key' as const,
          isCorruptOrDark: asset.isCorruptOrDark,
          warning: asset.warning,
        };
      })
      .filter(Boolean) as AstsMediaAsset[];

    const existing = out.get(num) || {
      originalNumber: num,
      answerKeyHtml: '',
      scoringRubric: '',
      maxScore: undefined,
      subAnswers: {},
      images: [],
    };

    if (subLbl) {
      existing.subAnswers = existing.subAnswers || {};
      existing.subAnswers[subLbl] = ansCell?.html || ansCell?.plain || '';
    } else {
      existing.answerKeyHtml = [existing.answerKeyHtml, ansCell?.html || ansCell?.plain || '']
        .filter(Boolean)
        .join('<br/>');
    }

    if (rubCell?.plain) {
      existing.scoringRubric = [existing.scoringRubric, rubCell.plain].filter(Boolean).join('\n');
    }
    if (parsedScore && !Number.isNaN(parsedScore)) {
      existing.maxScore = (existing.maxScore || 0) + parsedScore;
    }
    if (imgs.length > 0) {
      existing.images = [...(existing.images || []), ...imgs];
    }

    out.set(num, existing);
  }

  return out;
}

// ============================================================================
// STANDALONE ANSWER-KEY DOCUMENT PARSER (USED FOR SPLIT SECTION & MODE 2)
// ============================================================================

function parseAnswerBlocks(
  blocks: ExtractedDocBlock[],
  mediaMap: Map<string, RawMediaAsset>
): {
  answers: Map<number, AstsOrphanAnswerEntry>;
  audit: Partial<AstsEliminationAudit>;
} {
  const answers = new Map<number, AstsOrphanAnswerEntry>();
  const audit: Partial<AstsEliminationAudit> = {
    kopSuratEliminated: false,
    examIdentityEliminated: false,
    dottedAnswerAreaEliminated: false,
    eliminatedLinesCount: 0,
  };

  let activeNum: number | null = null;
  let activeSub: string | null = null;
  let started = false;

  const ensureEntry = (num: number): AstsOrphanAnswerEntry => {
    if (!answers.has(num)) {
      answers.set(num, {
        originalNumber: num,
        answerKeyHtml: '',
        scoringRubric: '',
        subAnswers: {},
        images: [],
      });
    }
    return answers.get(num)!;
  };

  for (const blk of blocks) {
    if (blk.kind === 'table' && blk.tbl) {
      if (isKopTable(blk.tbl, blk.blockIndex)) {
        audit.kopSuratEliminated = true;
        audit.eliminatedLinesCount = (audit.eliminatedLinesCount || 0) + 1;
        continue;
      }
      if (isMetadataTable(blk.tbl, blk.blockIndex)) {
        audit.examIdentityEliminated = true;
        audit.eliminatedLinesCount = (audit.eliminatedLinesCount || 0) + 1;
        continue;
      }

      const tblAnswers = parseAnswerKeyTableRows(blk.tbl, mediaMap);
      if (tblAnswers.size > 0) {
        started = true;
        tblAnswers.forEach((v, k) => answers.set(k, v));
        continue;
      }

      // Table inside an active answer entry (e.g. accounting / physics data table in answer key)
      if (activeNum !== null) {
        const ent = ensureEntry(activeNum);
        const tblHtml = tableToHtml(blk.tbl);
        ent.answerKeyHtml = [ent.answerKeyHtml, tblHtml].filter(Boolean).join('\n');
      }
      continue;
    }

    if (blk.kind !== 'paragraph' || !blk.para) continue;
    const para = blk.para;
    const plain = para.plain;

    if (!plain && para.imageRIds.length === 0) continue;
    if (isKopOrInstitutionNoise(plain, !started)) {
      audit.kopSuratEliminated = true;
      audit.eliminatedLinesCount = (audit.eliminatedLinesCount || 0) + 1;
      continue;
    }
    if (isExamTitleOrInstructionNoise(plain, !started) || isKeySectionHeader(plain)) {
      audit.examIdentityEliminated = true;
      audit.eliminatedLinesCount = (audit.eliminatedLinesCount || 0) + 1;
      continue;
    }
    if (isDottedAnswerNoise(plain)) {
      audit.dottedAnswerAreaEliminated = true;
      audit.eliminatedLinesCount = (audit.eliminatedLinesCount || 0) + 1;
      continue;
    }

    // Check numbered answer start:
    // "1. ...", "1) ...", "1a. ...", "No. 1 ...", OR Word decimal auto-numbering
    let detectedNum: number | null = null;
    let detectedSub: string | null = null;
    let bodyHtml = para.html;
    let bodyPlain = plain;

    if (para.listMeta && para.listMeta.ilvl === 0 && para.listMeta.fmt === 'decimal') {
      const n = parseInt(para.listMeta.formattedValue, 10);
      if (!Number.isNaN(n) && n >= 1 && n <= 200) {
        detectedNum = n;
        started = true;
      }
    } else {
      const mSubFirst = plain.match(/^(?:No\.?\s*|Soal\s+)?(\d{1,3})\s*([a-h])\s*[\.\):]\s+([\s\S]*)$/i);
      if (mSubFirst) {
        detectedNum = parseInt(mSubFirst[1], 10);
        detectedSub = mSubFirst[2].toLowerCase();
        bodyPlain = mSubFirst[3].trim();
        bodyHtml = para.html.replace(/^((?:<[^>]+>)*)\s*(?:No\.?\s*|Soal\s+)?\d{1,3}\s*[a-h]\s*[\.\):]\s+/i, '$1').trim();
        started = true;
      } else {
        const mNum = plain.match(/^(?:No\.?\s*|Soal\s+)?(\d{1,3})\s*[\.\)]\s*([\s\S]*)$/i);
        if (mNum) {
          const cand = parseInt(mNum[1], 10);
          if (cand >= 1 && cand <= 200) {
            detectedNum = cand;
            bodyPlain = mNum[2].trim();
            bodyHtml = para.html.replace(/^((?:<[^>]+>)*)\s*(?:No\.?\s*|Soal\s+)?\d{1,3}\s*[\.\)]\s*/i, '$1').trim();
            started = true;
          }
        }
      }
    }

    if (detectedNum !== null) {
      activeNum = detectedNum;
      activeSub = detectedSub;
      const ent = ensureEntry(activeNum);

      // Extract trailing "(Skor: 20)" or "[Bobot: 25]"
      const inlineScoreM = bodyPlain.match(/(?:\(|\[)\s*(?:skor(?:\s+maks)?|bobot|poin)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(?:\)|\])/i);
      if (inlineScoreM) {
        ent.maxScore = parseFloat(inlineScoreM[1]);
      }

      if (activeSub) {
        ent.subAnswers = ent.subAnswers || {};
        ent.subAnswers[activeSub] = [ent.subAnswers[activeSub], bodyHtml || escapeHtml(bodyPlain)]
          .filter(Boolean)
          .join('<br/>');
      } else if (bodyHtml || bodyPlain) {
        ent.answerKeyHtml = [ent.answerKeyHtml, bodyHtml || escapeHtml(bodyPlain)].filter(Boolean).join('<br/>');
      }

      for (const rId of para.imageRIds) {
        const asset = mediaMap.get(rId);
        if (asset) {
          ent.images = ent.images || [];
          ent.images.push({
            id: `ans-img-${activeNum}-${ent.images.length}`,
            dataUrl: asset.dataUrl,
            position: 'answer_key',
            isCorruptOrDark: asset.isCorruptOrDark,
            warning: asset.warning,
          });
        }
      }
      continue;
    }

    if (activeNum !== null) {
      const ent = ensureEntry(activeNum);
      // Sub-answer letter "a. ...", "b. ..."
      const subRes = detectSubQuestionPrefix(para);
      if (subRes) {
        activeSub = subRes.label;
        ent.subAnswers = ent.subAnswers || {};
        ent.subAnswers[activeSub] = [ent.subAnswers[activeSub], subRes.bodyHtml].filter(Boolean).join('<br/>');
      } else {
        const inlineHint = detectInlineKeyOrRubricPrefix(plain, para.html);
        if (inlineHint?.kind === 'score' && inlineHint.score !== undefined) {
          ent.maxScore = inlineHint.score;
        } else if (inlineHint?.kind === 'rubric') {
          ent.scoringRubric = [ent.scoringRubric, stripTags(inlineHint.textHtml)].filter(Boolean).join('\n');
        } else if (activeSub) {
          ent.subAnswers = ent.subAnswers || {};
          ent.subAnswers[activeSub] = [ent.subAnswers[activeSub], para.html].filter(Boolean).join('<br/>');
        } else {
          ent.answerKeyHtml = [ent.answerKeyHtml, para.html].filter(Boolean).join('<br/>');
        }
      }

      for (const rId of para.imageRIds) {
        const asset = mediaMap.get(rId);
        if (asset) {
          ent.images = ent.images || [];
          ent.images.push({
            id: `ans-img-${activeNum}-${ent.images.length}`,
            dataUrl: asset.dataUrl,
            position: 'answer_key',
            isCorruptOrDark: asset.isCorruptOrDark,
            warning: asset.warning,
          });
        }
      }
    }
  }

  return { answers, audit };
}

// ============================================================================
// RECONCILIATION ENGINE (DETERMINISTIC MATCHING & AUDIT)
// ============================================================================

function reconcileItemsWithAnswerMap(
  items: AstsEssayItem[],
  answerMap: Map<number, AstsOrphanAnswerEntry>
): {
  items: AstsEssayItem[];
  orphanAnswers: AstsOrphanAnswerEntry[];
  matchSummary: AstsParseResult['matchSummary'];
} {
  const usedAnswerNums = new Set<number>();
  const entries: AstsReconciliationEntry[] = [];

  const updatedItems = items.map((item) => {
    const matchedAns = answerMap.get(item.number);
    if (!matchedAns) {
      const hasInlineAns = Boolean(item.answerKeyHtml.trim()) || item.subQuestions.some((sq) => Boolean(sq.answerHtml?.trim()));
      entries.push({
        number: item.number,
        hasQuestion: true,
        hasAnswerKey: hasInlineAns,
        status: hasInlineAns ? 'matched' : 'missing_key',
        keySubLabelsMatched: item.subQuestions.filter((sq) => sq.answerHtml?.trim()).map((sq) => sq.label),
      });
      return item;
    }

    usedAnswerNums.add(item.number);
    const keySubMatched: string[] = [];
    const updatedSubs = item.subQuestions.map((sq) => {
      const subAns = matchedAns.subAnswers?.[sq.label.toLowerCase()];
      if (subAns) {
        keySubMatched.push(sq.label);
        return { ...sq, answerHtml: subAns };
      }
      return sq;
    });

    // If answer file had subAnswers even though question didn't list subQuestions, merge nicely
    let extraSubHtml = '';
    if (matchedAns.subAnswers && item.subQuestions.length === 0) {
      const subKeys = Object.keys(matchedAns.subAnswers).sort();
      if (subKeys.length > 0) {
        extraSubHtml = subKeys.map((k) => `${k}. ${matchedAns.subAnswers![k]}`).join('<br/>');
      }
    }

    const mergedAnswerHtml = [matchedAns.answerKeyHtml, extraSubHtml, item.answerKeyHtml]
      .filter(Boolean)
      .join('<br/>')
      .trim();

    const mergedImages = [
      ...item.images,
      ...(matchedAns.images || []).filter(
        (nImg) => !item.images.some((o) => o.dataUrl === nImg.dataUrl && o.position === 'answer_key')
      ),
    ];

    const hasKey = Boolean(mergedAnswerHtml) || keySubMatched.length > 0 || mergedImages.some((i) => i.position === 'answer_key');
    entries.push({
      number: item.number,
      hasQuestion: true,
      hasAnswerKey: hasKey,
      status: hasKey ? 'matched' : 'missing_key',
      keySubLabelsMatched: keySubMatched,
    });

    return {
      ...item,
      subQuestions: updatedSubs,
      answerKeyHtml: mergedAnswerHtml,
      scoringRubric: matchedAns.scoringRubric || item.scoringRubric,
      maxScore: matchedAns.maxScore ?? item.maxScore,
      images: mergedImages,
    };
  });

  const orphanAnswers: AstsOrphanAnswerEntry[] = [];
  answerMap.forEach((val, num) => {
    if (!usedAnswerNums.has(num)) {
      orphanAnswers.push(val);
      entries.push({
        number: num,
        hasQuestion: false,
        hasAnswerKey: true,
        status: 'orphan_key',
        keySubLabelsMatched: Object.keys(val.subAnswers || {}),
      });
    }
  });

  entries.sort((a, b) => a.number - b.number);
  const totalQuestions = updatedItems.length;
  const matchedKeys = entries.filter((e) => e.hasQuestion && e.hasAnswerKey).length;
  const missingKeys = entries.filter((e) => e.hasQuestion && !e.hasAnswerKey).length;
  const orphanKeys = orphanAnswers.length;
  const matchPercentage = totalQuestions > 0 ? Math.round((matchedKeys / totalQuestions) * 100) : 0;

  return {
    items: updatedItems,
    orphanAnswers,
    matchSummary: {
      totalQuestions,
      matchedKeys,
      missingKeys,
      orphanKeys,
      matchPercentage,
      entries,
    },
  };
}

// ============================================================================
// PUBLIC API: MODE 1 (SINGLE .DOCX) & MODE 2 (DUAL .DOCX)
// ============================================================================

export async function parseAstsSingleDocx(
  file: File,
  subjectProfileHint?: AstsSubjectProfile
): Promise<AstsParseResult> {
  const { blocks, mediaMap, headerFooterPresent } = await readDocxIntoBlocks(file);

  const audit: AstsEliminationAudit = {
    headerFooterStripped: headerFooterPresent,
    kopSuratEliminated: false,
    examIdentityEliminated: false,
    dottedAnswerAreaEliminated: false,
    eliminatedLinesCount: 0,
    eliminatedImagesCount: 0,
  };
  const inferredMetadata: AstsParseResult['inferredMetadata'] = {};
  const warnings: string[] = [];

  const stimulusGroups: AstsStimulusGroup[] = [];
  const items: AstsEssayItem[] = [];
  const splitAnswerMap = new Map<number, AstsOrphanAnswerEntry>();

  let parsingStarted = false;
  let insideKeySection = false;
  let currentPassage: AstsStimulusGroup | null = null;
  let currentItem: AstsEssayItem | null = null;
  let currentSub: AstsSubQuestion | null = null;
  let readingInlineAnswer = false;
  let pendingBeforeStemImages: AstsMediaAsset[] = [];

  const profile: AstsSubjectProfile = subjectProfileHint || 'umum';

  const flushSub = () => {
    if (currentSub && currentItem) {
      currentItem.subQuestions.push(currentSub);
      currentSub = null;
    }
  };

  const flushItem = () => {
    flushSub();
    if (currentItem) {
      items.push(currentItem);
      currentItem = null;
      readingInlineAnswer = false;
    }
  };

  const flushPassage = () => {
    if (currentPassage) {
      if (currentPassage.teksHtml.trim() || currentPassage.gambarUrl) {
        stimulusGroups.push(currentPassage);
      }
      currentPassage = null;
    }
  };

  // Detect if there is a Key Section Split index in blocks
  let keySectionBlockIdx = -1;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind === 'paragraph' && b.para && isKeySectionHeader(b.para.plain)) {
      keySectionBlockIdx = i;
      break;
    }
    if (b.kind === 'table' && b.tbl && parseAnswerKeyTableRows(b.tbl, mediaMap).size >= 2) {
      keySectionBlockIdx = i;
      break;
    }
  }

  const questionBlocks = keySectionBlockIdx >= 0 ? blocks.slice(0, keySectionBlockIdx) : blocks;
  const splitKeyBlocks = keySectionBlockIdx >= 0 ? blocks.slice(keySectionBlockIdx) : [];

  for (let bIdx = 0; bIdx < questionBlocks.length; bIdx++) {
    const blk = questionBlocks[bIdx];

    if (blk.kind === 'table' && blk.tbl) {
      if (isKopTable(blk.tbl, blk.blockIndex)) {
        audit.kopSuratEliminated = true;
        audit.eliminatedLinesCount += 1;
        audit.eliminatedImagesCount += blk.tbl.imageRIds.length;
        continue;
      }
      if (isMetadataTable(blk.tbl, blk.blockIndex)) {
        audit.examIdentityEliminated = true;
        audit.eliminatedLinesCount += 1;
        extractMetadataFromText(blk.tbl.plainAll, inferredMetadata);
        continue;
      }

      // 1-cell bordered passage table OR content table inside question/stimulus
      const tblHtml = tableToHtml(blk.tbl);
      if (currentPassage && !currentItem) {
        currentPassage.teksHtml = [currentPassage.teksHtml, tblHtml].filter(Boolean).join('\n');
        currentPassage.plainText = [currentPassage.plainText, blk.tbl.plainAll].filter(Boolean).join(' ');
      } else if (currentItem) {
        if (readingInlineAnswer) {
          currentItem.answerKeyHtml = [currentItem.answerKeyHtml, tblHtml].filter(Boolean).join('\n');
        } else {
          currentItem.questionHtml = [currentItem.questionHtml, tblHtml].filter(Boolean).join('\n');
          currentItem.mathBlocks.push(...blk.tbl.mathBlocks);
        }
      } else {
        // Standalone passage box before question 1 (Bahasa reading text inside 1x1 table)
        if (blk.tbl.rows.length === 1 && blk.tbl.rows[0].cells.length === 1 && blk.tbl.plainAll.length > 40) {
          parsingStarted = true;
          currentPassage = {
            id: `stim-${stimulusGroups.length + 1}-${Date.now()}`,
            teksHtml: blk.tbl.rows[0].cells[0].html || tblHtml,
            plainText: blk.tbl.plainAll,
            nomorAwal: items.length + 1,
            nomorAkhir: items.length + 3,
          };
        }
      }
      continue;
    }

    if (blk.kind !== 'paragraph' || !blk.para) continue;
    const para = blk.para;
    const plain = para.plain;

    // Eliminate blank or noise lines
    if (!plain && para.imageRIds.length === 0) continue;

    if (isKopOrInstitutionNoise(plain, !parsingStarted)) {
      audit.kopSuratEliminated = true;
      audit.eliminatedLinesCount += 1;
      audit.eliminatedImagesCount += para.imageRIds.length;
      continue;
    }

    if (isExamTitleOrInstructionNoise(plain, !parsingStarted)) {
      audit.examIdentityEliminated = true;
      audit.eliminatedLinesCount += 1;
      extractMetadataFromText(plain, inferredMetadata);
      if (/^jawab\s+dan\s+jelaskan/i.test(plain) && !inferredMetadata.instructionText) {
        inferredMetadata.instructionText = plain;
      }
      continue;
    }

    if (isDottedAnswerNoise(plain)) {
      audit.dottedAnswerAreaEliminated = true;
      audit.eliminatedLinesCount += 1;
      continue;
    }

    // Standalone image BEFORE question 1 without parsing started -> likely Kop logo
    if (!parsingStarted && !plain && para.imageRIds.length > 0 && bIdx <= 5) {
      audit.kopSuratEliminated = true;
      audit.eliminatedImagesCount += para.imageRIds.length;
      continue;
    }

    // Check Stimulus / Reading Passage Range Intro
    const stimRange = isStimulusRangeIntro(plain);
    if (stimRange) {
      parsingStarted = true;
      flushItem();
      flushPassage();
      currentPassage = {
        id: `stim-${stimRange.nomorAwal}-${stimRange.nomorAkhir}-${Date.now()}`,
        instruksi: plain,
        teksHtml: '',
        plainText: '',
        nomorAwal: stimRange.nomorAwal,
        nomorAkhir: stimRange.nomorAkhir,
      };
      continue;
    }

    // Check inline answer key / rubric / score markers inside an active question
    if (currentItem && !insideKeySection) {
      const inlineMarker = detectInlineKeyOrRubricPrefix(plain, para.html);
      if (inlineMarker) {
        flushSub();
        if (inlineMarker.kind === 'score' && inlineMarker.score !== undefined) {
          currentItem.maxScore = inlineMarker.score;
          if (inlineMarker.textHtml) {
            currentItem.scoringRubric = [currentItem.scoringRubric, stripTags(inlineMarker.textHtml)]
              .filter(Boolean)
              .join('\n');
          }
        } else if (inlineMarker.kind === 'answer') {
          readingInlineAnswer = true;
          currentItem.answerKeyHtml = [currentItem.answerKeyHtml, inlineMarker.textHtml]
            .filter(Boolean)
            .join('<br/>');
        } else if (inlineMarker.kind === 'rubric') {
          currentItem.scoringRubric = [currentItem.scoringRubric, stripTags(inlineMarker.textHtml)]
            .filter(Boolean)
            .join('\n');
        } else if (inlineMarker.kind === 'tolerance') {
          currentItem.toleranceNotes = [currentItem.toleranceNotes, inlineMarker.textHtml]
            .filter(Boolean)
            .join(' ');
        }
        continue;
      }
    }

    // Check Sub-Question BEFORE top-level question (if active item exists and we are not in answer block)
    if (currentItem && !readingInlineAnswer) {
      const subMatch = detectSubQuestionPrefix(para);
      if (subMatch) {
        flushSub();
        currentSub = {
          id: `sub-${currentItem.number}-${subMatch.label}-${Date.now()}`,
          label: subMatch.label,
          html: subMatch.bodyHtml || escapeHtml(subMatch.bodyPlain),
          plainText: subMatch.bodyPlain,
        };
        currentItem.mathBlocks.push(...para.mathBlocks);
        for (const seg of para.aksaraSegments) {
          currentItem.aksaraLampungSegments.push({
            id: `aks-${currentItem.number}-${subMatch.label}-${currentItem.aksaraLampungSegments.length}`,
            text: seg.text,
            fontFamily: seg.fontFamily,
            mode: seg.mode,
            location: 'sub_question',
          });
        }
        for (const rId of para.imageRIds) {
          const asset = mediaMap.get(rId);
          if (asset) {
            currentItem.images.push({
              id: `img-${currentItem.number}-${subMatch.label}-${currentItem.images.length}`,
              dataUrl: asset.dataUrl,
              position: 'sub_question',
              subLabel: subMatch.label,
              isCorruptOrDark: asset.isCorruptOrDark,
              warning: asset.warning,
            });
          }
        }
        continue;
      }
    }

    // Check NEW TOP-LEVEL QUESTION NUMBER
    let detectedQNum: number | null = null;
    let qBodyPlain = plain;
    let qBodyHtml = para.html;

    if (para.listMeta && para.listMeta.ilvl === 0 && para.listMeta.fmt === 'decimal') {
      const n = parseInt(para.listMeta.formattedValue, 10);
      if (!Number.isNaN(n) && n >= 1 && n <= 200) {
        detectedQNum = n;
        parsingStarted = true;
      }
    } else {
      const mQ = plain.match(/^(?:No\.?\s*|Soal\s+)?(\d{1,3})\s*[\.\)]\s+([\s\S]*)$/i);
      if (mQ) {
        const candidateNum = parseInt(mQ[1], 10);
        const expectedNext: number = currentItem ? currentItem.number + 1 : items.length + 1;
        const plausibleSeq =
          candidateNum === 1 ||
          candidateNum === expectedNext ||
          (candidateNum > 0 && candidateNum <= expectedNext + 4 && !currentPassage) ||
          (currentPassage && candidateNum === currentPassage.nomorAwal);
        if (plausibleSeq && candidateNum >= 1 && candidateNum <= 200) {
          detectedQNum = candidateNum;
          parsingStarted = true;
          qBodyPlain = mQ[2].trim();
          qBodyHtml = para.html.replace(/^((?:<[^>]+>)*)\s*(?:No\.?\s*|Soal\s+)?\d{1,3}\s*[\.\)]\s+/i, '$1').trim();
        }
      }
    }

    if (detectedQNum !== null) {
      flushItem();
      flushPassage();

      // Trailing "[Skor: 20]" or "(Bobot 20)" in stem
      let parsedMaxScore = 20;
      const tailScoreM = qBodyPlain.match(/(?:\(|\[)\s*(?:skor(?:\s+maks)?|bobot|poin)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(?:\)|\])\s*$/i);
      if (tailScoreM) {
        parsedMaxScore = parseFloat(tailScoreM[1]);
        qBodyHtml = qBodyHtml
          .replace(/(?:\(|\[)\s*(?:skor(?:\s+maks)?|bobot|poin)\s*[:=]?\s*\d+(?:\.\d+)?\s*(?:\)|\])\s*$/i, '')
          .trim();
      }

      const linkedStim = stimulusGroups.find(
        (sg) => detectedQNum! >= sg.nomorAwal && detectedQNum! <= sg.nomorAkhir
      );

      const newImages: AstsMediaAsset[] = [...pendingBeforeStemImages];
      pendingBeforeStemImages = [];
      for (const rId of para.imageRIds) {
        const asset = mediaMap.get(rId);
        if (asset) {
          newImages.push({
            id: `img-${detectedQNum}-${newImages.length}`,
            dataUrl: asset.dataUrl,
            position: 'inline',
            isCorruptOrDark: asset.isCorruptOrDark,
            warning: asset.warning,
          });
        }
      }

      const aksaraSegs: AstsAksaraSegment[] = para.aksaraSegments.map((seg, idx) => ({
        id: `aks-${detectedQNum}-${idx}`,
        text: seg.text,
        fontFamily: seg.fontFamily,
        mode: seg.mode,
        location: 'question',
      }));

      currentItem = {
        id: `asts-q-${detectedQNum}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        number: detectedQNum,
        stimulusGroup: linkedStim,
        stimulusGroupId: linkedStim?.id,
        questionHtml: qBodyHtml || escapeHtml(qBodyPlain),
        subQuestions: [],
        images: newImages,
        mathBlocks: [...para.mathBlocks],
        aksaraLampungSegments: aksaraSegs,
        answerKeyHtml: '',
        scoringRubric: '',
        maxScore: parsedMaxScore,
        subjectProfile: inferredMetadata.mataPelajaran
          ? inferSubjectProfileFromName(inferredMetadata.mataPelajaran)
          : profile,
      };
      continue;
    }

    // Continuation lines inside active passage, active sub-question, or active question
    if (currentPassage && !currentItem) {
      if (para.imageRIds.length > 0 && !currentPassage.gambarUrl) {
        const asset = mediaMap.get(para.imageRIds[0]);
        if (asset) currentPassage.gambarUrl = asset.dataUrl;
      }
      if (/^(sumber|adapted\s+from|source)\s*:/i.test(plain)) {
        currentPassage.sumber = plain;
      } else if (para.html || plain) {
        currentPassage.teksHtml = [currentPassage.teksHtml, para.html || escapeHtml(plain)]
          .filter(Boolean)
          .join('<br/>');
        currentPassage.plainText = [currentPassage.plainText, plain].filter(Boolean).join('\n');
      }
      continue;
    }

    if (currentItem) {
      if (readingInlineAnswer) {
        if (para.html || plain) {
          currentItem.answerKeyHtml = [currentItem.answerKeyHtml, para.html || escapeHtml(plain)]
            .filter(Boolean)
            .join('<br/>');
        }
        for (const rId of para.imageRIds) {
          const asset = mediaMap.get(rId);
          if (asset) {
            currentItem.images.push({
              id: `img-ans-${currentItem.number}-${currentItem.images.length}`,
              dataUrl: asset.dataUrl,
              position: 'answer_key',
              isCorruptOrDark: asset.isCorruptOrDark,
              warning: asset.warning,
            });
          }
        }
      } else if (currentSub) {
        if (para.html || plain) {
          currentSub.html = [currentSub.html, para.html || escapeHtml(plain)].filter(Boolean).join('<br/>');
          currentSub.plainText = [currentSub.plainText, plain].filter(Boolean).join('\n');
        }
        for (const rId of para.imageRIds) {
          const asset = mediaMap.get(rId);
          if (asset) {
            currentItem.images.push({
              id: `img-sub-${currentItem.number}-${currentSub.label}-${currentItem.images.length}`,
              dataUrl: asset.dataUrl,
              position: 'sub_question',
              subLabel: currentSub.label,
              isCorruptOrDark: asset.isCorruptOrDark,
              warning: asset.warning,
            });
          }
        }
      } else {
        if (para.html || plain) {
          currentItem.questionHtml = [currentItem.questionHtml, para.html || escapeHtml(plain)]
            .filter(Boolean)
            .join('<br/>');
        }
        currentItem.mathBlocks.push(...para.mathBlocks);
        for (const seg of para.aksaraSegments) {
          currentItem.aksaraLampungSegments.push({
            id: `aks-${currentItem.number}-${currentItem.aksaraLampungSegments.length}`,
            text: seg.text,
            fontFamily: seg.fontFamily,
            mode: seg.mode,
            location: 'question',
          });
        }
        for (const rId of para.imageRIds) {
          const asset = mediaMap.get(rId);
          if (asset) {
            currentItem.images.push({
              id: `img-${currentItem.number}-${currentItem.images.length}`,
              dataUrl: asset.dataUrl,
              position: 'after_stem',
              isCorruptOrDark: asset.isCorruptOrDark,
              warning: asset.warning,
            });
          }
        }
      }
      continue;
    }

    // Standalone image right before a question (after header eliminated) -> attach to next question as before_stem
    if (parsingStarted && para.imageRIds.length > 0) {
      for (const rId of para.imageRIds) {
        const asset = mediaMap.get(rId);
        if (asset) {
          pendingBeforeStemImages.push({
            id: `img-pre-${pendingBeforeStemImages.length}`,
            dataUrl: asset.dataUrl,
            position: 'before_stem',
            isCorruptOrDark: asset.isCorruptOrDark,
            warning: asset.warning,
          });
        }
      }
    }
  }

  flushItem();
  flushPassage();

  // Process Split Key Section if present
  if (splitKeyBlocks.length > 0) {
    const parsedSplit = parseAnswerBlocks(splitKeyBlocks, mediaMap);
    parsedSplit.answers.forEach((v, k) => splitAnswerMap.set(k, v));
    if (parsedSplit.audit.dottedAnswerAreaEliminated) audit.dottedAnswerAreaEliminated = true;
  }

  // Normalize sequential numbers if source numbering was completely broken or duplicated
  const resolvedProfile = inferredMetadata.mataPelajaran
    ? inferSubjectProfileFromName(inferredMetadata.mataPelajaran)
    : profile;
  items.forEach((it) => {
    it.subjectProfile = resolvedProfile;
  });

  const reconciled = reconcileItemsWithAnswerMap(items, splitAnswerMap);

  if (reconciled.items.length === 0) {
    warnings.push(
      'Tidak ditemukan butir soal bernomor (1., 2., 3.) setelah pembersihan Kop Surat. Pastikan penomoran soal jelas.'
    );
  }
  if (reconciled.matchSummary.missingKeys > 0) {
    warnings.push(
      `${reconciled.matchSummary.missingKeys} soal belum memiliki kunci jawaban. Anda dapat melengkapinya di layar Verifikasi.`
    );
  }

  return {
    items: reconciled.items,
    stimulusGroups,
    orphanAnswers: reconciled.orphanAnswers,
    eliminationAudit: audit,
    inferredMetadata,
    matchSummary: reconciled.matchSummary,
    warnings,
    modeUsed: splitKeyBlocks.length > 0 ? 'single_split' : 'single_inline',
  };
}

export async function parseAstsDualDocx(
  questionFile: File,
  answerKeyFile: File,
  subjectProfileHint?: AstsSubjectProfile
): Promise<AstsParseResult> {
  // 1. Parse Question File independently
  const qResult = await parseAstsSingleDocx(questionFile, subjectProfileHint);

  // 2. Parse Answer Key File independently (through exact same Kop & Noise elimination!)
  const { blocks: ansBlocks, mediaMap: ansMedia, headerFooterPresent: ansHF } =
    await readDocxIntoBlocks(answerKeyFile);
  const { answers: ansMap, audit: ansAudit } = parseAnswerBlocks(ansBlocks, ansMedia);

  // Clear any leftover partial keys if teacher prefers pure Mode 2 key file, or merge seamlessly
  const reconciled = reconcileItemsWithAnswerMap(qResult.items, ansMap);

  const combinedAudit: AstsEliminationAudit = {
    headerFooterStripped: qResult.eliminationAudit.headerFooterStripped || ansHF,
    kopSuratEliminated: qResult.eliminationAudit.kopSuratEliminated || Boolean(ansAudit.kopSuratEliminated),
    examIdentityEliminated:
      qResult.eliminationAudit.examIdentityEliminated || Boolean(ansAudit.examIdentityEliminated),
    dottedAnswerAreaEliminated:
      qResult.eliminationAudit.dottedAnswerAreaEliminated || Boolean(ansAudit.dottedAnswerAreaEliminated),
    eliminatedLinesCount:
      qResult.eliminationAudit.eliminatedLinesCount + (ansAudit.eliminatedLinesCount || 0),
    eliminatedImagesCount: qResult.eliminationAudit.eliminatedImagesCount,
  };

  const warnings: string[] = [];
  if (reconciled.items.length === 0) {
    warnings.push('File Naskah Soal tidak memiliki nomor soal yang terdeteksi.');
  }
  if (reconciled.matchSummary.missingKeys > 0) {
    warnings.push(
      `${reconciled.matchSummary.missingKeys} nomor soal tidak menemukan pasangan pada File Kunci Jawaban.`
    );
  }
  if (reconciled.orphanAnswers.length > 0) {
    warnings.push(
      `${reconciled.orphanAnswers.length} entri di File Kunci Jawaban tidak memiliki soal induk yang cocok (dapat dipetakan ulang di panel verifikasi).`
    );
  }

  return {
    items: reconciled.items,
    stimulusGroups: qResult.stimulusGroups,
    orphanAnswers: reconciled.orphanAnswers,
    eliminationAudit: combinedAudit,
    inferredMetadata: qResult.inferredMetadata,
    matchSummary: reconciled.matchSummary,
    warnings,
    modeUsed: 'dual_files',
  };
}
