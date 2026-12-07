import React, { useState } from 'react';
import { X, Check, Delete, RotateCcw, Sparkles, ExternalLink, Info } from 'lucide-react';
import { AutoResizeTextarea } from '../AutoResizeTextarea';

/**
 * Unicode Lampung / Rejang Kaganga base glyphs & anak huruf diacritics
 * Plus full compatibility with "Aksara Lampung" / "Kaganga" ASCII-mapped fonts
 * used by https://meizano.github.io/ketikAksaraLampung/
 */
export interface LampungBaseGlyph {
  latin: string;
  unicode: string; // Unicode Rejang / Kaganga fallback
  kagangaKey: string; // Key mapping on standard "Aksara Lampung" TTF keyboard
}

export const LAMPUNG_INDUK: LampungBaseGlyph[] = [
  { latin: 'ka', unicode: '\uA930', kagangaKey: 'k' },
  { latin: 'ga', unicode: '\uA931', kagangaKey: 'g' },
  { latin: 'nga', unicode: '\uA932', kagangaKey: 'G' },
  { latin: 'pa', unicode: '\uA936', kagangaKey: 'p' },
  { latin: 'ba', unicode: '\uA937', kagangaKey: 'b' },
  { latin: 'ma', unicode: '\uA938', kagangaKey: 'm' },
  { latin: 'ta', unicode: '\uA933', kagangaKey: 't' },
  { latin: 'da', unicode: '\uA934', kagangaKey: 'd' },
  { latin: 'na', unicode: '\uA935', kagangaKey: 'n' },
  { latin: 'ca', unicode: '\uA939', kagangaKey: 'c' },
  { latin: 'ja', unicode: '\uA93A', kagangaKey: 'j' },
  { latin: 'nya', unicode: '\uA93B', kagangaKey: 'N' },
  { latin: 'ya', unicode: '\uA93E', kagangaKey: 'y' },
  { latin: 'a', unicode: '\uA946', kagangaKey: 'a' },
  { latin: 'la', unicode: '\uA93D', kagangaKey: 'l' },
  { latin: 'ra', unicode: '\uA93C', kagangaKey: 'r' },
  { latin: 'sa', unicode: '\uA93F', kagangaKey: 's' },
  { latin: 'wa', unicode: '\uA940', kagangaKey: 'w' },
  { latin: 'ha', unicode: '\uA941', kagangaKey: 'h' },
  { latin: 'gha', unicode: '\uA945', kagangaKey: 'q' },
];

export interface LampungAnakHuruf {
  id: string;
  label: string;
  posisi: string;
  unicodeMark: string;
  kagangaKey: string;
  bunyi: string;
}

export const LAMPUNG_ANAK_HURUF: LampungAnakHuruf[] = [
  { id: 'ulan_i', label: 'Ulan (i)', posisi: 'Atas', unicodeMark: '\uA947', kagangaKey: 'i', bunyi: 'i' },
  { id: 'ulan_e', label: 'Ulan (é)', posisi: 'Atas', unicodeMark: '\uA949', kagangaKey: 'e', bunyi: 'é' },
  { id: 'bicek', label: 'Bicek (ê)', posisi: 'Atas', unicodeMark: '\uA94E', kagangaKey: 'E', bunyi: 'ê' },
  { id: 'datas', label: 'Datas (-n)', posisi: 'Atas', unicodeMark: '\uA950', kagangaKey: 'D', bunyi: '+n' },
  { id: 'rejung', label: 'Rejung (-r)', posisi: 'Atas', unicodeMark: '\uA951', kagangaKey: 'R', bunyi: '+r' },
  { id: 'tekelubang', label: 'Tekelubang (-ng)', posisi: 'Atas', unicodeMark: '\uA94F', kagangaKey: 'X', bunyi: '+ng' },
  { id: 'bitan_u', label: 'Bitan (u)', posisi: 'Bawah', unicodeMark: '\uA948', kagangaKey: 'u', bunyi: 'u' },
  { id: 'bitan_o', label: 'Bitan (o)', posisi: 'Bawah', unicodeMark: '\uA94C', kagangaKey: 'o', bunyi: 'o' },
  { id: 'tekelingai', label: 'Tekelingai (-ai/-i)', posisi: 'Samping', unicodeMark: '\uA94A', kagangaKey: 'I', bunyi: '+i' },
  { id: 'tekelingau', label: 'Tekelingau (-au/-u)', posisi: 'Samping', unicodeMark: '\uA94B', kagangaKey: 'U', bunyi: '+u' },
  { id: 'keleniah', label: 'Keleniah (-h)', posisi: 'Samping', unicodeMark: '\uA952', kagangaKey: 'H', bunyi: '+h' },
  { id: 'nengen', label: 'Nengen (Mati)', posisi: 'Samping', unicodeMark: '\uA953', kagangaKey: 'x', bunyi: 'mati' },
];

export const LAMPUNG_TANDA_BACA = [
  { label: 'Koma (,)', unicode: ',', kagangaKey: ',' },
  { label: 'Titik (.)', unicode: '.', kagangaKey: '.' },
  { label: 'Seru (!)', unicode: '!', kagangaKey: '!' },
  { label: 'Tanya (?)', unicode: '?', kagangaKey: '?' },
  { label: 'Spasi', unicode: ' ', kagangaKey: ' ' },
];

/**
 * Transliterates Latin Lampung words (e.g. "tabik pun", "lampung sai")
 * into Kaganga Unicode or standard Aksara Lampung font mapping.
 */
export function transliterateLatinToLampung(
  latinText: string,
  outputMode: 'unicode' | 'font_kaganga' = 'unicode'
): string {
  if (!latinText) return '';
  const src = latinText.toLowerCase();
  const baseMap = new Map<string, LampungBaseGlyph>();
  LAMPUNG_INDUK.forEach((g) => baseMap.set(g.latin, g));

  let result = '';
  let i = 0;

  const pick = (g: LampungBaseGlyph) => (outputMode === 'unicode' ? g.unicode : g.kagangaKey);
  const pickAnak = (id: string) => {
    const found = LAMPUNG_ANAK_HURUF.find((a) => a.id === id);
    if (!found) return '';
    return outputMode === 'unicode' ? found.unicodeMark : found.kagangaKey;
  };

  const matchConsonant = (idx: number): { glyph: LampungBaseGlyph; len: number } | null => {
    const tri = src.slice(idx, idx + 3);
    if (tri === 'nga' || tri === 'nya' || tri === 'gha') {
      const g = baseMap.get(tri);
      if (g) return { glyph: g, len: 3 };
    }
    const triRaw = src.slice(idx, idx + 2);
    if (triRaw === 'ng' || triRaw === 'ny' || triRaw === 'gh') {
      const g = baseMap.get(`${triRaw}a`);
      if (g) return { glyph: g, len: 2 };
    }
    const ch = src[idx];
    const single = baseMap.get(`${ch}a`);
    if (single && ch !== 'a') return { glyph: single, len: 1 };
    return null;
  };

  while (i < src.length) {
    const ch = src[i];
    if (!/[a-z]/.test(ch)) {
      result += src[i];
      i += 1;
      continue;
    }

    // Standalone vowels at syllable start -> use induk "a" + vowel diacritic
    if ('aiueo'.includes(ch)) {
      const baseA = baseMap.get('a')!;
      result += pick(baseA);
      if (ch === 'i') result += pickAnak('ulan_i');
      else if (ch === 'u') result += pickAnak('bitan_u');
      else if (ch === 'e') result += pickAnak('ulan_e');
      else if (ch === 'o') result += pickAnak('bitan_o');
      i += 1;
      // Check trailing coda (ng, n, r, h)
      if (i < src.length) {
        const nextTwo = src.slice(i, i + 2);
        const afterNextTwo = src[i + 2];
        if (nextTwo === 'ng' && (!afterNextTwo || !'aiueo'.includes(afterNextTwo))) {
          result += pickAnak('tekelubang');
          i += 2;
        } else if (
          (src[i] === 'n' || src[i] === 'r' || src[i] === 'h') &&
          (!src[i + 1] || !'aiueo'.includes(src[i + 1]))
        ) {
          result += pickAnak(src[i] === 'n' ? 'datas' : src[i] === 'r' ? 'rejung' : 'keleniah');
          i += 1;
        }
      }
      continue;
    }

    const cons = matchConsonant(i);
    if (!cons) {
      result += ch;
      i += 1;
      continue;
    }

    result += pick(cons.glyph);
    // Advance past consonant stem (if matched 'nga' as 3 chars, step back 1 so vowel 'a' is processed cleanly)
    const consOnlyLen =
      cons.glyph.latin.endsWith('a') && src.slice(i, i + cons.glyph.latin.length) === cons.glyph.latin
        ? cons.glyph.latin.length - 1
        : cons.len;
    i += consOnlyLen;

    // Inspect vowel
    const v = src[i];
    if (v && 'aiueo'.includes(v)) {
      const v2 = src.slice(i, i + 2);
      if (v2 === 'ai') {
        result += pickAnak('tekelingai');
        i += 2;
      } else if (v2 === 'au') {
        result += pickAnak('tekelingau');
        i += 2;
      } else {
        if (v === 'i') result += pickAnak('ulan_i');
        else if (v === 'u') result += pickAnak('bitan_u');
        else if (v === 'e') result += pickAnak('ulan_e');
        else if (v === 'o') result += pickAnak('bitan_o');
        i += 1;
      }

      // Check syllable-closing coda: -ng, -n, -r, -h, or dead consonant (nengen)
      const next2 = src.slice(i, i + 2);
      if (next2 === 'ng' && (!src[i + 2] || !'aiueo'.includes(src[i + 2]))) {
        result += pickAnak('tekelubang');
        i += 2;
      } else if (
        src[i] &&
        'nrh'.includes(src[i]) &&
        (!src[i + 1] || !'aiueo'.includes(src[i + 1]))
      ) {
        result += pickAnak(src[i] === 'n' ? 'datas' : src[i] === 'r' ? 'rejung' : 'keleniah');
        i += 1;
      }
    } else {
      // Consonant cluster or word-final consonant -> apply nengen
      result += pickAnak('nengen');
    }
  }

  return result;
}

/**
 * Renders Aksara Lampung text as a high-DPI transparent PNG Uint8Array using canvas.
 * Ensures Aksara Lampung remains readable in MS Word even if the target PC lacks Lampung fonts.
 */
export async function renderAksaraLampungToPngBytes(
  text: string,
  fontFamily: string = '"Aksara Lampung", "Kaganga", "Noto Sans Rejang", serif',
  fontSizePx: number = 32
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  if (typeof document === 'undefined') return null;
  const plain = text.replace(/<[^>]+>/g, '').trim();
  if (!plain) return null;

  try {
    const scale = 2; // 2x Retina/HD DPI for crisp Word print
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const fontSpec = `${fontSizePx}px ${fontFamily}`;
    ctx.font = fontSpec;
    const metrics = ctx.measureText(plain);
    const padX = 10;
    const padY = 10;
    const cssWidth = Math.max(40, Math.ceil(metrics.width + padX * 2));
    const cssHeight = Math.max(44, Math.ceil(fontSizePx * 1.85 + padY * 2));

    canvas.width = cssWidth * scale;
    canvas.height = cssHeight * scale;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);
    ctx.font = fontSpec;
    ctx.fillStyle = '#000000';
    ctx.textBaseline = 'middle';
    ctx.fillText(plain, padX, cssHeight / 2);

    const blob: Blob | null = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (!blob) return null;
    const buf = await blob.arrayBuffer();
    return {
      bytes: new Uint8Array(buf),
      width: cssWidth,
      height: cssHeight,
    };
  } catch {
    return null;
  }
}

interface AksaraLampungPickerProps {
  isOpen: boolean;
  onClose: () => void;
  onInsert: (htmlSnippet: string) => void;
}

export const AksaraLampungPicker: React.FC<AksaraLampungPickerProps> = ({
  isOpen,
  onClose,
  onInsert,
}) => {
  const [latinDraft, setLatinDraft] = useState('');
  const [aksaraDraft, setAksaraDraft] = useState('');
  const [outputMode, setOutputMode] = useState<'unicode' | 'font_kaganga'>('unicode');

  if (!isOpen) return null;

  const handleLatinChange = (val: string) => {
    setLatinDraft(val);
    setAksaraDraft(transliterateLatinToLampung(val, outputMode));
  };

  const handleModeSwitch = (mode: 'unicode' | 'font_kaganga') => {
    setOutputMode(mode);
    if (latinDraft.trim()) {
      setAksaraDraft(transliterateLatinToLampung(latinDraft, mode));
    }
  };

  const handleAppendChar = (ch: string) => {
    setAksaraDraft((prev) => prev + ch);
  };

  const handleBackspace = () => {
    setAksaraDraft((prev) => {
      const chars = Array.from(prev);
      chars.pop();
      return chars.join('');
    });
  };

  const handleConfirm = () => {
    const trimmed = aksaraDraft.trim();
    if (!trimmed) return;
    const fontAttr = outputMode === 'font_kaganga' ? 'Aksara Lampung' : 'Kaganga';
    // Preserve exact case-sensitivity inside span.aksara-lampung
    onInsert(`<span class="aksara-lampung" data-font="${fontAttr}">${trimmed}</span>`);
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden text-slate-800"
      >
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-4 h-4 text-amber-300" />
            <div>
              <h4 className="font-bold text-sm">Ketik Aksara Lampung (Kaganga)</h4>
              <p className="text-[11px] text-slate-300">
                Transliterasi otomatis &amp; papan ketik Aksara Lampung (Induk + Anak Huruf)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4 text-xs flex-1 min-h-0 min-w-0">
          {/* Mode Selector + Compatibility Reference */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => handleModeSwitch('unicode')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-colors cursor-pointer ${
                  outputMode === 'unicode'
                    ? 'bg-amber-700 text-white'
                    : 'bg-white text-amber-900 border border-amber-300'
                }`}
              >
                Mode Unicode Universal
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('font_kaganga')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-colors cursor-pointer ${
                  outputMode === 'font_kaganga'
                    ? 'bg-amber-700 text-white'
                    : 'bg-white text-amber-900 border border-amber-300'
                }`}
              >
                Mode Font Word (Aksara Lampung / Kaganga)
              </button>
            </div>

            <a
              href="https://meizano.github.io/ketikAksaraLampung/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-900 hover:underline shrink-0"
            >
              <span>Referensi KetikAksaraLampung</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="flex items-start gap-2 text-[11px] text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-200 min-w-0">
            <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <span className="min-w-0 break-words [overflow-wrap:anywhere]">
              Ketik teks Latin (mis. <em>&quot;tabik pun&quot;</em>, <em>&quot;lampung sai&quot;</em>) untuk transliterasi otomatis,
              atau klik tombol Induk Huruf &amp; Anak Huruf di bawah. Huruf besar/kecil pada Mode Font Word dijaga ketat.
            </span>
          </div>

          {/* Latin Transliteration Input */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
            <div className="min-w-0">
              <label className="block font-bold text-slate-700 mb-1">
                Ketik Latin (Transliterasi Otomatis):
              </label>
              <AutoResizeTextarea
                minRows={2}
                value={latinDraft}
                onChange={(e) => handleLatinChange(e.target.value)}
                placeholder="Contoh: tabik pun, lampung sai..."
                className="w-full max-w-full min-w-0 p-2.5 rounded-xl border border-slate-300 text-xs font-medium focus:outline-hidden focus:border-indigo-500"
              />
            </div>

            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="font-bold text-slate-700 min-w-0">Hasil Aksara Lampung:</label>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={handleBackspace}
                    className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold flex items-center gap-1 cursor-pointer"
                    title="Hapus 1 karakter"
                  >
                    <Delete className="w-3 h-3" />
                    <span>Hapus</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLatinDraft('');
                      setAksaraDraft('');
                    }}
                    className="px-2 py-0.5 rounded bg-slate-100 hover:bg-rose-100 text-slate-700 hover:text-rose-700 font-semibold flex items-center gap-1 cursor-pointer"
                    title="Bersihkan"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <AutoResizeTextarea
                minRows={2}
                value={aksaraDraft}
                onChange={(e) => setAksaraDraft(e.target.value)}
                placeholder="Hasil aksara tampil di sini..."
                className="w-full max-w-full min-w-0 p-2.5 rounded-xl border border-amber-300 bg-amber-50/40 text-base aksara-lampung focus:outline-hidden focus:border-amber-500"
              />
            </div>
          </div>

          {/* 20 Induk Huruf (Kaganga) */}
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
              20 Induk Huruf (Kelabai Surat)
            </div>
            <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
              {LAMPUNG_INDUK.map((g) => (
                <button
                  key={g.latin}
                  type="button"
                  onClick={() => handleAppendChar(outputMode === 'unicode' ? g.unicode : g.kagangaKey)}
                  className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-amber-50 hover:border-amber-400 flex flex-col items-center justify-center cursor-pointer transition-colors"
                >
                  <span className="aksara-lampung text-lg leading-none text-slate-900">
                    {outputMode === 'unicode' ? g.unicode : g.kagangaKey}
                  </span>
                  <span className="text-[10px] font-bold text-slate-500 mt-1">{g.latin}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Anak Huruf (Diacritics) */}
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
              Anak Huruf (Diakritik Vokal, Mati / Nengen &amp; Akhiran)
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {LAMPUNG_ANAK_HURUF.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => handleAppendChar(outputMode === 'unicode' ? a.unicodeMark : a.kagangaKey)}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-300 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                >
                  <div>
                    <div className="font-bold text-[11px] text-slate-800">{a.label}</div>
                    <div className="text-[10px] text-slate-500">{a.posisi} · {a.bunyi}</div>
                  </div>
                  <span className="aksara-lampung text-base text-indigo-800 font-bold">
                    {outputMode === 'unicode' ? `\uA930${a.unicodeMark}` : `k${a.kagangaKey}`}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Tanda Baca */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-500 mr-1">Tanda Baca:</span>
            {LAMPUNG_TANDA_BACA.map((tb) => (
              <button
                key={tb.label}
                type="button"
                onClick={() => handleAppendChar(outputMode === 'unicode' ? tb.unicode : tb.kagangaKey)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold cursor-pointer"
              >
                {tb.label}
              </button>
            ))}
          </div>
        </div>

        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={!aksaraDraft.trim()}
            onClick={handleConfirm}
            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Sisipkan ke Soal</span>
          </button>
        </div>
      </div>
    </div>
  );
};
