import React, { useRef, useState } from 'react';
import {
  Upload,
  FileText,
  KeyRound,
  X,
  AlertCircle,
  Loader2,
  CheckCircle2,
  Files,
  FileCheck2,
} from 'lucide-react';
import {
  AstsPaperSize,
  AstsParseResult,
  AstsSubjectProfile,
} from '../../../types/astsEssay';
import { parseAstsDualDocx, parseAstsSingleDocx } from '../../../services/docxAstsParser';

interface AstsDualUploaderProps {
  isOpen: boolean;
  defaultProfile: AstsSubjectProfile;
  defaultPaperSize: AstsPaperSize;
  onClose: () => void;
  onParsed: (
    result: AstsParseResult,
    selectedProfile: AstsSubjectProfile,
    selectedPaperSize: AstsPaperSize
  ) => void;
}

export const AstsDualUploader: React.FC<AstsDualUploaderProps> = ({
  isOpen,
  defaultProfile,
  defaultPaperSize,
  onClose,
  onParsed,
}) => {
  const [uploadMode, setUploadMode] = useState<'single' | 'dual'>('single');
  const [subjectProfile, setSubjectProfile] = useState<AstsSubjectProfile>(defaultProfile);
  const [paperSize, setPaperSize] = useState<AstsPaperSize>(defaultPaperSize);

  const [singleFile, setSingleFile] = useState<File | null>(null);
  const [questionFile, setQuestionFile] = useState<File | null>(null);
  const [answerFile, setAnswerFile] = useState<File | null>(null);

  const [isParsing, setIsParsing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const singleInputRef = useRef<HTMLInputElement>(null);
  const qInputRef = useRef<HTMLInputElement>(null);
  const aInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const validateDocxFile = (file: File | undefined | null): File | null => {
    if (!file) return null;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.docx')) {
      setErrorMsg(`File "${file.name}" bukan format .docx. Harap unggah dokumen Word (.docx).`);
      return null;
    }
    setErrorMsg(null);
    return file;
  };

  const handleRunParse = async () => {
    setErrorMsg(null);
    if (uploadMode === 'single' && !singleFile) {
      setErrorMsg('Pilih file Naskah Soal ASTS (.docx) terlebih dahulu.');
      return;
    }
    if (uploadMode === 'dual' && (!questionFile || !answerFile)) {
      setErrorMsg('Unggah kedua file .docx (File Soal di kiri dan File Kunci Jawaban di kanan).');
      return;
    }

    setIsParsing(true);
    try {
      const result =
        uploadMode === 'single'
          ? await parseAstsSingleDocx(singleFile!, subjectProfile)
          : await parseAstsDualDocx(questionFile!, answerFile!, subjectProfile);

      onParsed(result, subjectProfile, paperSize);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memproses struktur XML file .docx.');
    } finally {
      setIsParsing(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 bg-slate-950/70 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden text-slate-900"
      >
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="font-bold text-sm sm:text-base truncate">
              Upload Naskah ASTS / STS Essay (.docx)
            </h3>
            <p className="text-xs text-slate-300 truncate">
              Pembersihan Kop Surat otomatis, OMML ke LaTeX, Sub-soal a/b/c, dan Aksara Lampung
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
            aria-label="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1 min-h-0">
          {/* Mode Toggle: Mode 1 vs Mode 2 */}
          <div>
            <div className="text-xs font-semibold text-slate-600 mb-2">
              Pilih Metode Unggah Dokumen
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-1 bg-slate-100 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setUploadMode('single');
                  setErrorMsg(null);
                }}
                className={`px-4 py-2.5 rounded-lg text-left transition-colors cursor-pointer flex items-center gap-2.5 ${
                  uploadMode === 'single'
                    ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileText className="w-4 h-4 shrink-0 text-slate-700" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold break-words">
                    Mode 1: 1 File Terpadu (.docx)
                  </div>
                  <div className="text-[11px] text-slate-500 break-words">
                    Soal Essay + Kunci Jawaban dalam satu file
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setUploadMode('dual');
                  setErrorMsg(null);
                }}
                className={`px-4 py-2.5 rounded-lg text-left transition-colors cursor-pointer flex items-center gap-2.5 ${
                  uploadMode === 'dual'
                    ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Files className="w-4 h-4 shrink-0 text-slate-700" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold break-words">
                    Mode 2: Upload Terpisah (2 File .docx)
                  </div>
                  <div className="text-[11px] text-slate-500 break-words">
                    File Naskah Soal + File Kunci / Pedoman Skor
                  </div>
                </div>
              </button>
            </div>
          </div>

          {/* Subject Profile & Paper Config */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1.5">
                Profil Format Mata Pelajaran
              </label>
              <select
                value={subjectProfile}
                onChange={(e) => setSubjectProfile(e.target.value as AstsSubjectProfile)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-medium text-slate-800 focus:outline-hidden focus:border-slate-900"
              >
                <option value="umum">Umum / Standar (Sosial, PPKn, Sejarah)</option>
                <option value="bahasa">Bahasa Indonesia / Bahasa Inggris (Wacana &amp; Puisi)</option>
                <option value="eksakta">Matematika / Fisika / Kimia (Equation OMML)</option>
                <option value="lampung">Bahasa Lampung (Aksara Lampung Kaganga)</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1.5">
                Standar Ukuran Kertas Naskah
              </label>
              <select
                value={paperSize}
                onChange={(e) => setPaperSize(e.target.value as AstsPaperSize)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-medium text-slate-800 focus:outline-hidden focus:border-slate-900"
              >
                <option value="F4">F4 / Folio (21.5 x 33.0 cm — Standar Sekolah)</option>
                <option value="A4">A4 (21.0 x 29.7 cm)</option>
              </select>
            </div>
          </div>

          {/* Dropzones */}
          {uploadMode === 'single' ? (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = validateDocxFile(e.dataTransfer.files?.[0]);
                if (f) setSingleFile(f);
              }}
              onClick={() => singleInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition-colors ${
                singleFile
                  ? 'border-emerald-400 bg-emerald-50/40'
                  : 'border-slate-300 bg-slate-50/70 hover:border-slate-500 hover:bg-slate-50'
              }`}
            >
              <input
                ref={singleInputRef}
                type="file"
                accept=".docx"
                className="hidden"
                onChange={(e) => {
                  const f = validateDocxFile(e.target.files?.[0]);
                  if (f) setSingleFile(f);
                }}
              />
              {singleFile ? (
                <div className="space-y-1.5">
                  <FileCheck2 className="w-8 h-8 text-emerald-600 mx-auto" />
                  <div className="text-sm font-bold text-slate-900">{singleFile.name}</div>
                  <div className="text-xs text-slate-600 tabular-nums">
                    {(singleFile.size / 1024).toFixed(1)} KB · Klik untuk mengganti file
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <Upload className="w-8 h-8 text-slate-500 mx-auto" />
                  <div className="text-sm font-bold text-slate-800">
                    Seret &amp; lepas file .docx terpadu atau klik di sini
                  </div>
                  <div className="text-xs text-slate-500 max-w-md mx-auto">
                    Mendukung kunci jawaban inline (<em>&quot;Kunci:&quot;</em>, <em>&quot;Skor:&quot;</em>)
                    maupun bagian KUNCI JAWABAN / PEDOMAN PENSKORAN di akhir halaman.
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Left Dropzone: Question File */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = validateDocxFile(e.dataTransfer.files?.[0]);
                  if (f) setQuestionFile(f);
                }}
                onClick={() => qInputRef.current?.click()}
                className={`border-2 border-dashed rounded-2xl p-5 text-center cursor-pointer transition-colors ${
                  questionFile
                    ? 'border-emerald-400 bg-emerald-50/40'
                    : 'border-slate-300 bg-slate-50/70 hover:border-slate-500'
                }`}
              >
                <input
                  ref={qInputRef}
                  type="file"
                  accept=".docx"
                  className="hidden"
                  onChange={(e) => {
                    const f = validateDocxFile(e.target.files?.[0]);
                    if (f) setQuestionFile(f);
                  }}
                />
                <FileText
                  className={`w-7 h-7 mx-auto mb-2 ${
                    questionFile ? 'text-emerald-600' : 'text-slate-500'
                  }`}
                />
                <div className="text-xs font-bold text-slate-900">
                  Dropzone Kiri: File Naskah Soal (.docx)
                </div>
                {questionFile ? (
                  <div className="mt-1.5 text-xs text-emerald-800 font-semibold break-all">
                    {questionFile.name} ({(questionFile.size / 1024).toFixed(1)} KB)
                  </div>
                ) : (
                  <div className="mt-1 text-[11px] text-slate-500">
                    Kop surat, identitas ujian &amp; garis titik-titik siswa dibersihkan otomatis.
                  </div>
                )}
              </div>

              {/* Right Dropzone: Answer Key File */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = validateDocxFile(e.dataTransfer.files?.[0]);
                  if (f) setAnswerFile(f);
                }}
                onClick={() => aInputRef.current?.click()}
                className={`border-2 border-dashed rounded-2xl p-5 text-center cursor-pointer transition-colors ${
                  answerFile
                    ? 'border-emerald-400 bg-emerald-50/40'
                    : 'border-slate-300 bg-slate-50/70 hover:border-slate-500'
                }`}
              >
                <input
                  ref={aInputRef}
                  type="file"
                  accept=".docx"
                  className="hidden"
                  onChange={(e) => {
                    const f = validateDocxFile(e.target.files?.[0]);
                    if (f) setAnswerFile(f);
                  }}
                />
                <KeyRound
                  className={`w-7 h-7 mx-auto mb-2 ${
                    answerFile ? 'text-emerald-600' : 'text-slate-500'
                  }`}
                />
                <div className="text-xs font-bold text-slate-900">
                  Dropzone Kanan: File Kunci Jawaban &amp; Rubrik (.docx)
                </div>
                {answerFile ? (
                  <div className="mt-1.5 text-xs text-emerald-800 font-semibold break-all">
                    {answerFile.name} ({(answerFile.size / 1024).toFixed(1)} KB)
                  </div>
                ) : (
                  <div className="mt-1 text-[11px] text-slate-500">
                    Mendukung daftar bernomor (1a, 1b), tabel rubrik, gambar &amp; rumus OMML.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Error Feedback */}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="text-[11px] text-slate-500 flex items-center gap-1.5 min-w-0">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>Verifikasi &amp; pencocokan interaktif akan terbuka sebelum data disimpan.</span>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={isParsing}
              className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleRunParse}
              disabled={isParsing}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              {isParsing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Memparsing XML .docx...</span>
                </>
              ) : (
                <>
                  <Upload className="w-3.5 h-3.5" />
                  <span>Proses &amp; Pratinjau</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
