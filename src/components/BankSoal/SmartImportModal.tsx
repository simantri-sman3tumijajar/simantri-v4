import React, { useMemo, useState } from 'react';
import {
  X,
  Upload,
  FileText,
  KeyRound,
  CheckCircle2,
  AlertTriangle,
  Edit3,
  Check,
  Sparkles,
  BookOpen,
  ImagePlus,
  Trash2,
  Loader2,
  ClipboardPaste,
  Sigma,
} from 'lucide-react';
import {
  DocxParseMetadata,
  ParsedAnswerKeyEntry,
  parseDocxToAssessmentData,
  parseQuickPasteAnswerKeys,
  parseSeparateAnswerKeyFile,
} from '../../services/docxParserService';
import { EssayRubricItem, MCQQuestionItem, ReadingPassage } from '../../types';
import { FormattedQuestionText, renderInlineFormattedText } from '../FormattedQuestionText';
import { AksaraLampungPicker } from './AksaraLampungPicker';
import { AutoResizeTextarea } from '../AutoResizeTextarea';
import { LatexBuilderModal } from './MathRenderer';

export interface SmartImportApplyPayload {
  mcqQuestions: MCQQuestionItem[];
  essayRubrik: EssayRubricItem[];
  readingPassages: ReadingPassage[];
  metadata: DocxParseMetadata;
}

interface SmartImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApply: (payload: SmartImportApplyPayload) => void;
  defaultSubject?: string;
}

export const SmartImportModal: React.FC<SmartImportModalProps> = ({
  isOpen,
  onClose,
  onApply,
  defaultSubject,
}) => {
  const [uploadMode, setUploadMode] = useState<'integrated' | 'separated'>('integrated');
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [keyFileName, setKeyFileName] = useState<string>('');
  const [quickPasteText, setQuickPasteText] = useState('');

  const [questions, setQuestions] = useState<MCQQuestionItem[]>([]);
  const [passages, setPassages] = useState<ReadingPassage[]>([]);
  const [essayRubrik, setEssayRubrik] = useState<EssayRubricItem[]>([]);
  const [metadata, setMetadata] = useState<DocxParseMetadata | null>(null);
  const [globalWarnings, setGlobalWarnings] = useState<string[]>([]);

  const [filterView, setFilterView] = useState<'all' | 'issues' | 'rich'>('all');
  const [editingNomor, setEditingNomor] = useState<number | null>(null);
  const [lampungTargetNomor, setLampungTargetNomor] = useState<number | null>(null);
  const [latexTargetNomor, setLatexTargetNomor] = useState<number | null>(null);

  if (!isOpen) return null;

  const auditList = useMemo(() => {
    return questions.map((q) => {
      const filledOpts = (['A', 'B', 'C', 'D', 'E'] as const).filter(
        (k) => Boolean(q.pilihan[k]?.trim()) || Boolean(q.pilihanGambarUrl?.[k])
      ).length;
      const baseAudit = metadata?.rawAuditByNomor?.[q.nomor];
      const itemWarnings: string[] = [];

      // Keep dark/corrupt image warnings if image was not replaced yet
      if (baseAudit?.warnings) {
        baseAudit.warnings.forEach((w) => {
          if (w.toLowerCase().includes('gambar') && q.gambarSoalUrl) {
            itemWarnings.push(w);
          }
        });
      }
      if (filledOpts < 5) {
        itemWarnings.push(`Opsi terdeteksi ${filledOpts}/5 pilihan`);
      }
      if (!q.kunci || !/^[A-E]$/i.test(q.kunci.trim())) {
        itemWarnings.push('Kunci jawaban belum terisi');
      }

      const hasFormula = /\$[^$]+\$|\\frac|\\sqrt/.test(q.soal) || Object.values(q.pilihan).some((v) => /\$[^$]+\$/.test(v || ''));
      const hasImage = Boolean(q.gambarSoalUrl) || Boolean(q.stimulusGambarUrl) || Boolean(Object.values(q.pilihanGambarUrl || {}).some(Boolean));
      const hasTable = q.soal.includes('<table>');
      const hasAksara = q.soal.includes('aksara-lampung') || Object.values(q.pilihan).some((v) => (v || '').includes('aksara-lampung'));
      const hasStimulus = Boolean(
        q.wacanaId || passages.some((p) => q.nomor >= p.nomorAwal && q.nomor <= p.nomorAkhir)
      );

      return {
        nomor: q.nomor,
        isValid: itemWarnings.length === 0,
        warnings: itemWarnings,
        hasFormula,
        hasImage,
        hasTable,
        hasAksara,
        hasStimulus,
      };
    });
  }, [questions, metadata, passages]);

  const auditByNomor = useMemo(() => {
    const map = new Map<number, (typeof auditList)[number]>();
    auditList.forEach((a) => map.set(a.nomor, a));
    return map;
  }, [auditList]);

  const stats = useMemo(() => {
    const total = questions.length;
    const valid = auditList.filter((a) => a.isValid).length;
    const keyed = questions.filter((q) => /^[A-E]$/i.test((q.kunci || '').trim())).length;
    const issues = total - valid;
    return { total, valid, keyed, issues };
  }, [questions, auditList]);

  const filteredQuestions = useMemo(() => {
    return questions.filter((q) => {
      const aud = auditByNomor.get(q.nomor);
      if (filterView === 'issues') return aud ? !aud.isValid : false;
      if (filterView === 'rich') return aud ? aud.hasFormula || aud.hasImage || aud.hasTable || aud.hasAksara || aud.hasStimulus : false;
      return true;
    });
  }, [questions, auditByNomor, filterView]);

  const applyKeyEntries = (entries: ParsedAnswerKeyEntry[]) => {
    if (entries.length === 0 || questions.length === 0) return;
    const keyMap = new Map<number, ParsedAnswerKeyEntry>();
    entries.forEach((e) => keyMap.set(e.nomor, e));

    setQuestions((prev) =>
      prev.map((q) => {
        const found = keyMap.get(q.nomor);
        if (!found) return q;
        return {
          ...q,
          kunci: found.kunci,
          levelKognitif: found.levelKognitif || q.levelKognitif,
          materiPokok: found.materiPokok || q.materiPokok,
        };
      })
    );
  };

  const handleUploadDocx = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsParsing(true);
    setParseError(null);
    setFileName(file.name);

    try {
      const res = await parseDocxToAssessmentData(file);
      setQuestions(res.mcqQuestions);
      setPassages(res.readingPassages);
      setEssayRubrik(res.essayRubrik);
      setMetadata(res.metadata);
      setGlobalWarnings(res.warnings);

      // If quick paste already had keys before file upload, auto-apply them
      if (uploadMode === 'separated' && quickPasteText.trim()) {
        const entries = parseQuickPasteAnswerKeys(quickPasteText);
        if (entries.length > 0) {
          const keyMap = new Map(entries.map((k) => [k.nomor, k]));
          setQuestions(
            res.mcqQuestions.map((q) => {
              const found = keyMap.get(q.nomor);
              return found
                ? {
                    ...q,
                    kunci: found.kunci,
                    levelKognitif: found.levelKognitif || q.levelKognitif,
                    materiPokok: found.materiPokok || q.materiPokok,
                  }
                : q;
            })
          );
        }
      }
    } catch (err: any) {
      setParseError(err?.message || 'Gagal membaca file .docx. Pastikan dokumen valid.');
      setQuestions([]);
      setPassages([]);
    } finally {
      setIsParsing(false);
    }
  };

  const handleUploadKeyFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setParseError(null);
    setKeyFileName(file.name);
    try {
      const entries = await parseSeparateAnswerKeyFile(file);
      if (entries.length === 0) {
        setParseError('File kunci terbaca namun tidak ditemukan pasangan Nomor & Kunci (A–E).');
        return;
      }
      applyKeyEntries(entries);
    } catch (err: any) {
      setParseError(err?.message || 'Gagal membaca file kunci jawaban.');
    }
  };

  const handleApplyQuickPaste = () => {
    const entries = parseQuickPasteAnswerKeys(quickPasteText);
    if (entries.length === 0) {
      setParseError('Format Quick Paste tidak dikenali. Gunakan format "1. B, 2. C" atau deret huruf "BCDAE...".');
      return;
    }
    setParseError(null);
    applyKeyEntries(entries);
  };

  const updateQuestion = (nomor: number, patch: Partial<MCQQuestionItem>) => {
    setQuestions((prev) => prev.map((q) => (q.nomor === nomor ? { ...q, ...patch } : q)));
  };

  const handleReplaceQuestionImage = (nomor: number, file: File) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const res = ev.target?.result as string;
      if (!res) return;
      updateQuestion(nomor, { gambarSoalUrl: res });
      // Clear dark image warning on manual replacement
      if (metadata?.rawAuditByNomor?.[nomor]) {
        metadata.rawAuditByNomor[nomor].warnings = metadata.rawAuditByNomor[nomor].warnings.filter(
          (w) => !w.toLowerCase().includes('gambar')
        );
      }
    };
    reader.readAsDataURL(file);
  };

  const handleConfirmImport = () => {
    if (questions.length === 0) return;
    onApply({
      mcqQuestions: questions,
      essayRubrik,
      readingPassages: passages,
      metadata: metadata || {
        mataPelajaran: defaultSubject,
        detectedKeySource: stats.keyed > 0 ? 'inline' : 'none',
        hasAksaraLampung: false,
        formulaCount: 0,
        imageCount: 0,
        darkImageCount: 0,
        stimulusCount: passages.length,
        rawAuditByNomor: {},
      },
    });
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] flex justify-center p-2 sm:p-5 bg-slate-950/75 backdrop-blur-xs overflow-y-auto overscroll-contain"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-6xl max-h-[calc(100dvh-1.5rem)] flex flex-col overflow-hidden my-auto text-slate-800"
      >
        {/* Top Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-indigo-600/30 text-indigo-300 shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-sm sm:text-base truncate">
                Smart Import &amp; Live Verification Engine (.docx OOXML)
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                Ekstraksi presisi soal, stimulus, rumus OMML/LaTeX, gambar, tabel, Aksara Lampung &amp; kunci jawaban
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4 bg-slate-50/70">
          {/* Mode Selector + File Uploaders */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setUploadMode('integrated')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    uploadMode === 'integrated'
                      ? 'bg-white text-indigo-700 shadow-2xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Mode 1: File Terpadu (Soal + Kunci)
                </button>
                <button
                  type="button"
                  onClick={() => setUploadMode('separated')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    uploadMode === 'separated'
                      ? 'bg-white text-indigo-700 shadow-2xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Mode 2: Soal &amp; Kunci Terpisah
                </button>
              </div>

              {metadata && (
                <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-2 font-medium">
                  {metadata.mataPelajaran && <span>Mapel: <strong className="text-slate-800">{metadata.mataPelajaran}</strong></span>}
                  {metadata.kelas && <span>· Kelas: <strong className="text-slate-800">{metadata.kelas}</strong></span>}
                  {metadata.waktuMenit && <span>· {metadata.waktuMenit} Menit</span>}
                </div>
              )}
            </div>

            <div className={`grid grid-cols-1 ${uploadMode === 'separated' ? 'lg:grid-cols-2' : ''} gap-3`}>
              {/* Soal .docx Upload Box */}
              <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl border-2 border-dashed border-indigo-300 bg-indigo-50/40 hover:bg-indigo-50 cursor-pointer transition-colors">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="p-2 rounded-xl bg-indigo-600 text-white shrink-0">
                    {isParsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-xs text-slate-900 truncate">
                      {fileName || 'Pilih File Naskah Soal (.docx)'}
                    </div>
                    <div className="text-[11px] text-slate-600">
                      Otomatis hapus Kop Surat &amp; Petunjuk, baca numbering Word, rumus &amp; gambar
                    </div>
                  </div>
                </div>
                <span className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold shrink-0">
                  Pilih .docx
                </span>
                <input
                  type="file"
                  accept=".docx,.doc"
                  disabled={isParsing}
                  onChange={handleUploadDocx}
                  className="hidden"
                />
              </label>

              {/* Separate Answer Key Upload + Quick Paste */}
              {uploadMode === 'separated' && (
                <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/30 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-emerald-950">
                      <KeyRound className="w-4 h-4 text-emerald-700" />
                      <span>Kunci Jawaban Mandiri (.docx / .xlsx / .csv)</span>
                    </div>
                    <label className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer">
                      {keyFileName ? `File: ${keyFileName}` : 'Unggah File Kunci'}
                      <input
                        type="file"
                        accept=".docx,.xlsx,.xls,.csv,.txt"
                        onChange={handleUploadKeyFile}
                        className="hidden"
                      />
                    </label>
                  </div>

                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="text"
                      value={quickPasteText}
                      onChange={(e) => setQuickPasteText(e.target.value)}
                      placeholder="Atau Quick Paste: 1. B, 2. C, 3. A ... atau BCDAE..."
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono focus:outline-hidden focus:border-emerald-600"
                    />
                    <button
                      type="button"
                      onClick={handleApplyQuickPaste}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5" />
                      <span>Pasang Kunci</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {parseError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{parseError}</span>
              </div>
            )}

            {globalWarnings.length > 0 && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs space-y-1">
                {globalWarnings.map((w, idx) => (
                  <div key={idx} className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Summary Bar & Filters (shown once questions extracted) */}
          {questions.length > 0 && (
            <>
              <div className="bg-white rounded-2xl border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
                  <span className="font-bold text-slate-900">
                    {stats.valid}/{stats.total} Soal Valid
                  </span>
                  <span className="text-slate-300">·</span>
                  <span className={`font-bold ${stats.keyed === stats.total ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {stats.keyed}/{stats.total} Kunci Terpasang
                  </span>
                  {passages.length > 0 && (
                    <>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-700 font-semibold">{passages.length} Stimulus Wacana</span>
                    </>
                  )}
                  {(metadata?.formulaCount || 0) > 0 && (
                    <>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-700 font-semibold">{metadata?.formulaCount} Rumus OMML</span>
                    </>
                  )}
                  {(metadata?.imageCount || 0) > 0 && (
                    <>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-700 font-semibold">{metadata?.imageCount} Gambar</span>
                    </>
                  )}
                  {metadata?.hasAksaraLampung && (
                    <>
                      <span className="text-slate-300">·</span>
                      <span className="text-amber-800 font-bold">Aksara Lampung Terdeteksi</span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFilterView('all')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                      filterView === 'all' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    Semua ({questions.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterView('issues')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                      filterView === 'issues' ? 'bg-amber-600 text-white' : 'bg-amber-50 text-amber-900 hover:bg-amber-100'
                    }`}
                  >
                    Perlu Cek ({stats.issues})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterView('rich')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                      filterView === 'rich' ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                    }`}
                  >
                    Rumus/Gambar/Stimulus
                  </button>
                </div>
              </div>

              {/* Stimulus List Preview */}
              {passages.length > 0 && (
                <div className="bg-white rounded-2xl border border-amber-200 p-3.5 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-950">
                    <BookOpen className="w-4 h-4 text-amber-700" />
                    <span>Kelompok Stimulus / Wacana Terdeteksi ({passages.length})</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {passages.map((pas) => (
                      <div key={pas.id} className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-xs space-y-1 min-w-0">
                        <div className="flex items-center justify-between gap-2 font-bold text-amber-950 min-w-0">
                          <span className="truncate min-w-0">{pas.judul || 'Wacana Bacaan'}</span>
                          <span className="font-mono text-[11px] shrink-0">
                            Soal No. {pas.nomorAwal}–{pas.nomorAkhir}
                          </span>
                        </div>
                        {pas.gambarUrl && (
                          <img
                            src={pas.gambarUrl}
                            alt="Gambar Stimulus"
                            className="max-h-28 rounded border border-amber-300 object-contain my-1"
                          />
                        )}
                        <div className="text-[11px] text-slate-700 line-clamp-3">
                          <FormattedQuestionText text={pas.konten || pas.teks} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Split-View Verification Cards */}
              <div className="space-y-3">
                {filteredQuestions.map((q) => {
                  const aud = auditByNomor.get(q.nomor);
                  const isEditing = editingNomor === q.nomor;
                  const linkedPassage =
                    passages.find((p) => p.id === q.wacanaId) ||
                    passages.find((p) => q.nomor >= p.nomorAwal && q.nomor <= p.nomorAkhir);

                  return (
                    <div
                      key={q.nomor}
                      className={`bg-white rounded-2xl border p-4 space-y-3 ${
                        aud?.isValid ? 'border-slate-200' : 'border-amber-300'
                      }`}
                    >
                      {/* Top Audit Header */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-black text-slate-900 tabular-nums">No. {q.nomor}</span>
                          {aud?.isValid ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Valid 100%
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                              {aud?.warnings.join(' · ')}
                            </span>
                          )}
                          <span className="text-[11px] text-slate-400">
                            {[
                              linkedPassage ? `Stimulus ${linkedPassage.nomorAwal}–${linkedPassage.nomorAkhir}` : null,
                              aud?.hasFormula ? 'Rumus' : null,
                              aud?.hasImage ? 'Gambar' : null,
                              aud?.hasTable ? 'Tabel' : null,
                              aud?.hasAksara ? 'Aksara Lampung' : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <select
                            value={q.levelKognitif || 'MOTS'}
                            onChange={(e) => updateQuestion(q.nomor, { levelKognitif: e.target.value as any })}
                            className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-700"
                          >
                            <option value="LOTS">LOTS</option>
                            <option value="MOTS">MOTS</option>
                            <option value="HOTS">HOTS</option>
                          </select>

                          <select
                            value={q.kunci || ''}
                            onChange={(e) => updateQuestion(q.nomor, { kunci: e.target.value })}
                            className={`px-2 py-1 rounded-lg border text-[11px] font-bold ${
                              q.kunci
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                : 'border-rose-300 bg-rose-50 text-rose-800'
                            }`}
                          >
                            <option value="">Kunci: -</option>
                            {(['A', 'B', 'C', 'D', 'E'] as const).map((k) => (
                              <option key={k} value={k}>
                                Kunci: {k}
                              </option>
                            ))}
                          </select>

                          <button
                            type="button"
                            onClick={() => setEditingNomor(isEditing ? null : q.nomor)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                              isEditing
                                ? 'bg-indigo-600 text-white'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                            }`}
                          >
                            {isEditing ? <Check className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
                            <span>{isEditing ? 'Selesai Edit' : 'Quick Edit'}</span>
                          </button>
                        </div>
                      </div>

                      {!isEditing ? (
                        /* Live CBT/Print Faithful Preview */
                        <div className="space-y-2.5 text-xs">
                          <FormattedQuestionText text={q.soal} className="text-slate-900 font-medium" />

                          {q.gambarSoalUrl && (
                            <div className="my-1.5">
                              <img
                                src={q.gambarSoalUrl}
                                alt={`Gambar Soal ${q.nomor}`}
                                className="max-h-48 rounded-xl border border-slate-300 object-contain"
                              />
                            </div>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                            {(['A', 'B', 'C', 'D', 'E'] as const).map((optKey) => {
                              const val = q.pilihan[optKey];
                              const optImg = q.pilihanGambarUrl?.[optKey];
                              if (!val && !optImg && optKey === 'E') return null;
                              const isKey = q.kunci?.toUpperCase() === optKey;
                              return (
                                <div
                                  key={optKey}
                                  className={`p-2 rounded-xl border flex items-start gap-2 min-w-0 ${
                                    isKey
                                      ? 'bg-emerald-50 border-emerald-400 text-emerald-950 font-semibold'
                                      : 'bg-slate-50 border-slate-200 text-slate-800'
                                  }`}
                                >
                                  <span className="font-bold shrink-0">{optKey}.</span>
                                  <div className="flex-1 min-w-0 space-y-1 break-words [overflow-wrap:anywhere]">
                                    <div>{val ? renderInlineFormattedText(val, `pv-${q.nomor}-${optKey}`) : <span className="text-slate-400 italic">(kosong)</span>}</div>
                                    {optImg && (
                                      <img
                                        src={optImg}
                                        alt={`Gambar Opsi ${optKey}`}
                                        className="max-h-24 rounded border border-slate-300 object-contain"
                                      />
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        /* Inline Quick-Edit Form */
                        <div className="space-y-3 text-xs bg-slate-50 p-3 rounded-xl border border-slate-200">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-slate-700">Edit Teks Soal No. {q.nomor}</span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setLatexTargetNomor(q.nomor)}
                                className="px-2 py-1 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <Sigma className="w-3.5 h-3.5" />
                                <span>+ Rumus LaTeX</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setLampungTargetNomor(q.nomor)}
                                className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-bold cursor-pointer"
                              >
                                + Aksara Lampung
                              </button>
                              <label className="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold flex items-center gap-1 cursor-pointer">
                                <ImagePlus className="w-3.5 h-3.5" />
                                <span>{q.gambarSoalUrl ? 'Ganti Gambar' : '+ Gambar'}</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  onChange={(ev) => {
                                    const f = ev.target.files?.[0];
                                    if (f) handleReplaceQuestionImage(q.nomor, f);
                                  }}
                                  className="hidden"
                                />
                              </label>
                              {q.gambarSoalUrl && (
                                <button
                                  type="button"
                                  onClick={() => updateQuestion(q.nomor, { gambarSoalUrl: undefined })}
                                  className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold flex items-center gap-1 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Hapus Gambar</span>
                                </button>
                              )}
                            </div>
                          </div>

                          <AutoResizeTextarea
                            minRows={3}
                            value={q.soal}
                            onChange={(e) => updateQuestion(q.nomor, { soal: e.target.value })}
                            className="w-full min-w-0 p-2.5 rounded-xl border border-slate-300 bg-white font-medium text-xs focus:outline-hidden focus:border-indigo-500"
                          />

                          {q.gambarSoalUrl && (
                            <img
                              src={q.gambarSoalUrl}
                              alt={`Edit Preview ${q.nomor}`}
                              className="max-h-36 rounded-lg border border-slate-300 object-contain"
                            />
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 min-w-0">
                            {(['A', 'B', 'C', 'D', 'E'] as const).map((optKey) => (
                              <div key={optKey} className="flex items-start gap-1.5 min-w-0 w-full">
                                <span className="font-black text-slate-700 w-5 pt-1.5 shrink-0">{optKey}.</span>
                                <AutoResizeTextarea
                                  minRows={1}
                                  value={q.pilihan[optKey] || ''}
                                  onChange={(e) =>
                                    updateQuestion(q.nomor, {
                                      pilihan: { ...q.pilihan, [optKey]: e.target.value },
                                    })
                                  }
                                  placeholder={`Opsi ${optKey}`}
                                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                                />
                              </div>
                            ))}
                          </div>

                          <input
                            type="text"
                            value={q.materiPokok || ''}
                            onChange={(e) => updateQuestion(q.nomor, { materiPokok: e.target.value })}
                            placeholder="Materi Pokok (opsional untuk rekap Arsip Guru)..."
                            className="w-full min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Bottom Footer */}
        <div className="px-5 py-3.5 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <FileText className="w-4 h-4 text-indigo-600" />
            <span>
              {questions.length > 0
                ? `${questions.length} butir soal siap diterapkan ke modul Bank Soal`
                : 'Unggah file .docx untuk memulai ekstraksi & verifikasi otomatis'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={questions.length === 0}
              onClick={handleConfirmImport}
              className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-md cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Terapkan ke Bank Soal ({questions.length})</span>
            </button>
          </div>
        </div>
      </div>

      {/* Inline Aksara Lampung & LaTeX Helpers */}
      <AksaraLampungPicker
        isOpen={lampungTargetNomor !== null}
        onClose={() => setLampungTargetNomor(null)}
        onInsert={(snippet) => {
          if (lampungTargetNomor === null) return;
          const targetQ = questions.find((q) => q.nomor === lampungTargetNomor);
          if (targetQ) {
            updateQuestion(lampungTargetNomor, { soal: `${targetQ.soal} ${snippet}`.trim() });
          }
        }}
      />

      <LatexBuilderModal
        isOpen={latexTargetNomor !== null}
        onClose={() => setLatexTargetNomor(null)}
        onInsert={(wrappedLatex) => {
          if (latexTargetNomor === null) return;
          const targetQ = questions.find((q) => q.nomor === latexTargetNomor);
          if (targetQ) {
            updateQuestion(latexTargetNomor, { soal: `${targetQ.soal} ${wrappedLatex}`.trim() });
          }
        }}
      />
    </div>
  );
};
