import React, { useMemo, useState } from 'react';
import {
  X,
  Check,
  Delete,
  RotateCcw,
  ExternalLink,
  ClipboardCheck,
  Keyboard,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import {
  LAMPUNG_ANAK_HURUF,
  LAMPUNG_INDUK,
  LAMPUNG_TANDA_BACA,
  transliterateLatinToLampung,
} from './AksaraLampungPicker';
import AutoResizeTextarea from '../AutoResizeTextarea';

interface AksaraLampungModalProps {
  isOpen: boolean;
  onClose: () => void;
  onInsert: (htmlSnippet: string) => void;
  targetLabel?: string;
}

export const AksaraLampungModal: React.FC<AksaraLampungModalProps> = ({
  isOpen,
  onClose,
  onInsert,
  targetLabel = 'Editor Soal',
}) => {
  const [activeTab, setActiveTab] = useState<'keyboard' | 'paste'>('keyboard');
  const [latinDraft, setLatinDraft] = useState('');
  const [aksaraDraft, setAksaraDraft] = useState('');
  const [outputMode, setOutputMode] = useState<'unicode' | 'font_kaganga'>('unicode');

  const [pasteInput, setPasteInput] = useState('');

  const pasteValidation = useMemo(() => {
    const clean = pasteInput.trim();
    if (!clean) {
      return { valid: false, detectedMode: 'unicode' as const, note: 'Tempelkan hasil ketikan Aksara Lampung dari ketikAksaraLampung atau Word.' };
    }
    const hasUnicode = /[\uA930-\uA95F\uA980-\uA9DF]/.test(clean);
    const hasKagangaKeys = /[a-zA-Z]/.test(clean);
    if (hasUnicode) {
      return {
        valid: true,
        detectedMode: 'unicode' as const,
        note: 'Terdeteksi Unicode Aksara Lampung / Rejang Kaganga (siap tampil lintas perangkat).',
      };
    }
    if (hasKagangaKeys) {
      return {
        valid: true,
        detectedMode: 'font_kaganga' as const,
        note: 'Terdeteksi pemetaan font Kaganga / Aksara Lampung ASCII (kapital/non-kapital dijaga ketat).',
      };
    }
    return {
      valid: false,
      detectedMode: 'unicode' as const,
      note: 'Karakter aksara belum terdeteksi.',
    };
  }, [pasteInput]);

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

  const handleInsertKeyboard = () => {
    const trimmed = aksaraDraft.trim();
    if (!trimmed) return;
    const fontAttr = outputMode === 'font_kaganga' ? 'Aksara Lampung' : 'Noto Sans Rejang';
    onInsert(
      `<span class="aksara-lampung" data-font="${fontAttr}" data-mode="${outputMode}">${trimmed}</span>`
    );
    onClose();
  };

  const handleInsertPasted = () => {
    const trimmed = pasteInput.trim();
    if (!trimmed || !pasteValidation.valid) return;
    const mode = pasteValidation.detectedMode;
    const fontAttr = mode === 'font_kaganga' ? 'Aksara Lampung' : 'Noto Sans Rejang';
    onInsert(
      `<span class="aksara-lampung" data-font="${fontAttr}" data-mode="${mode}">${trimmed}</span>`
    );
    setPasteInput('');
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-5 bg-slate-950/70 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden text-slate-900"
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="font-bold text-sm truncate">
              Panel Bantu Aksara Lampung — {targetLabel}
            </h3>
            <p className="text-[11px] text-slate-300 truncate">
              Standar Kaganga 20 Induk Huruf &amp; Anak Huruf (Kompatibel KetikAksaraLampung)
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href="https://meizano.github.io/ketikAksaraLampung/"
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <span>Buka KetikAksaraLampung</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              aria-label="Tutup panel Aksara Lampung"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="px-5 pt-3 pb-2 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('keyboard')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeTab === 'keyboard'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" />
              <span>Ketik &amp; Transliterasi Langsung</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('paste')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeTab === 'paste'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>Tempel &amp; Validasi Aksara</span>
            </button>
          </div>

          {activeTab === 'keyboard' && (
            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => handleModeSwitch('unicode')}
                className={`px-2.5 py-1 rounded-md font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  outputMode === 'unicode'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                Unicode Universal
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('font_kaganga')}
                className={`px-2.5 py-1 rounded-md font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  outputMode === 'font_kaganga'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                Font Word (Kaganga)
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1 min-h-0 min-w-0">
          {activeTab === 'keyboard' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="min-w-0">
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Ketik Teks Latin (Transliterasi Otomatis)
                  </label>
                  <input
                    type="text"
                    value={latinDraft}
                    onChange={(e) => handleLatinChange(e.target.value)}
                    placeholder="Contoh: tabik pun, lampung sai, bumi ruwa jurai"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-medium focus:outline-hidden focus:border-slate-900"
                  />
                </div>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-1 mb-1.5">
                    <label className="font-semibold text-slate-700">Hasil Aksara Lampung</label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={handleBackspace}
                        className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer"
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
                        className="p-1 rounded-md bg-slate-100 hover:bg-rose-100 text-slate-700 hover:text-rose-700 cursor-pointer"
                        title="Bersihkan"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <AutoResizeTextarea
                    value={aksaraDraft}
                    onChange={(e) => setAksaraDraft(e.target.value)}
                    minRows={2}
                    placeholder="Hasil transliterasi atau klik tombol aksara di bawah..."
                    className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-lg aksara-lampung focus:outline-hidden focus:border-slate-900"
                  />
                </div>
              </div>

              {/* 20 Induk Huruf */}
              <div>
                <div className="font-semibold text-slate-700 mb-2">
                  20 Induk Huruf (Ka – Ga – Nga – ... – Gha)
                </div>
                <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
                  {LAMPUNG_INDUK.map((g) => (
                    <button
                      key={g.latin}
                      type="button"
                      onClick={() =>
                        handleAppendChar(outputMode === 'unicode' ? g.unicode : g.kagangaKey)
                      }
                      className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-400 flex flex-col items-center justify-center cursor-pointer transition-colors"
                    >
                      <span className="aksara-lampung text-lg leading-none text-slate-900">
                        {outputMode === 'unicode' ? g.unicode : g.kagangaKey}
                      </span>
                      <span className="text-[11px] font-medium text-slate-500 mt-1">{g.latin}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Anak Huruf */}
              <div>
                <div className="font-semibold text-slate-700 mb-2">
                  Anak Huruf (Diakritik Ulan, Bitan, Tekelubang, Rejunjung, Datasan, Keleniah &amp; Nengen)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {LAMPUNG_ANAK_HURUF.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() =>
                        handleAppendChar(outputMode === 'unicode' ? a.unicodeMark : a.kagangaKey)
                      }
                      className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-white hover:border-slate-400 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                    >
                      <div>
                        <div className="font-semibold text-slate-800">{a.label}</div>
                        <div className="text-[11px] text-slate-500">
                          {a.posisi} · {a.bunyi}
                        </div>
                      </div>
                      <span className="aksara-lampung text-base text-slate-900 font-bold">
                        {outputMode === 'unicode' ? `\uA930${a.unicodeMark}` : `k${a.kagangaKey}`}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Tanda Baca */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="font-semibold text-slate-600 mr-1">Tanda Baca:</span>
                {LAMPUNG_TANDA_BACA.map((tb) => (
                  <button
                    key={tb.label}
                    type="button"
                    onClick={() =>
                      handleAppendChar(outputMode === 'unicode' ? tb.unicode : tb.kagangaKey)
                    }
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 font-semibold cursor-pointer"
                  >
                    {tb.label}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 space-y-1">
                <div className="font-semibold text-slate-900">
                  Alur Cepat dari meizano.github.io/ketikAksaraLampung
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Ketik kalimat di situs KetikAksaraLampung, salin hasilnya, lalu tempel pada kolom di
                  bawah ini. Sistem akan mendeteksi format Unicode maupun pemetaan font Kaganga secara
                  otomatis dan menjaga keaslian huruf besar/kecil.
                </p>
              </div>

              <div className="min-w-0">
                <label className="block font-semibold text-slate-700 mb-1.5">
                  Tempel Teks Aksara Lampung di Sini
                </label>
                <AutoResizeTextarea
                  value={pasteInput}
                  onChange={(e) => setPasteInput(e.target.value)}
                  minRows={3}
                  placeholder="Tempel hasil salinan aksara Lampung..."
                  className="w-full min-w-0 p-3 rounded-xl border border-slate-300 text-base aksara-lampung focus:outline-hidden focus:border-slate-900"
                />
              </div>

              <div
                className={`p-3 rounded-xl border flex items-start gap-2.5 min-w-0 ${
                  pasteValidation.valid
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                {pasteValidation.valid ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="font-semibold break-words">{pasteValidation.note}</div>
                  {pasteValidation.valid && (
                    <div className="text-lg aksara-lampung text-slate-900 pt-1 break-words [overflow-wrap:anywhere]">
                      {pasteInput.trim()}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Batal
          </button>
          {activeTab === 'keyboard' ? (
            <button
              type="button"
              disabled={!aksaraDraft.trim()}
              onClick={handleInsertKeyboard}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Sisipkan ke Soal</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!pasteValidation.valid}
              onClick={handleInsertPasted}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Validasi &amp; Sisipkan</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
