import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Minus,
  Check,
  X,
  ZoomIn,
  ZoomOut,
  Save,
  ArrowRight,
  UserCheck,
  ScanEye,
  Loader2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { Student } from '../types';
import {
  formatScoreDisplay,
  gradePaperSequence,
  sanitizeMasterKeySequence,
} from '../utils/unifiedGradeSync';
import { StudentNameMatchResult } from '../utils/ljkMatcher';

export type LjkAnswerValue = 'A' | 'B' | 'C' | 'D' | 'E' | 'KOSONG' | 'GANDA';

export interface LjkScanPayload {
  id: string;
  imageDataUrl: string;
  usedModel?: string;
  nama_terbaca_mentah: string;
  nomor_peserta: string;
  tanggal_lahir: string;
  program_studi: string;
  kode_soal: string;
  jawaban: Record<string, LjkAnswerValue>;
  nomor_meragukan: number[];
  catatan_kualitas_gambar: string;
  matchResult: StudentNameMatchResult;
  selectedStudentId: string;
}

interface LjkVerificationModalProps {
  isOpen: boolean;
  scan: LjkScanPayload | null;
  queueIndex: number;
  queueTotal: number;
  classStudents: Student[];
  masterKeyString: string;
  questionCount: number;
  bobotMaksimal: number;
  kktp: number;
  isSaving: boolean;
  onUpdateAnswer: (scanId: string, nomor: number, value: LjkAnswerValue) => void;
  onChangeStudent: (scanId: string, studentId: string) => void;
  onNavigateQueue: (direction: 'prev' | 'next') => void;
  onSaveAndNext: (scanId: string, reopenCamera: boolean) => void;
  onClose: () => void;
}

const OPTIONS: Array<{ value: LjkAnswerValue; label: string }> = [
  { value: 'A', label: 'A' },
  { value: 'B', label: 'B' },
  { value: 'C', label: 'C' },
  { value: 'D', label: 'D' },
  { value: 'E', label: 'E' },
  { value: 'KOSONG', label: '-' },
];

export const LjkVerificationModal: React.FC<LjkVerificationModalProps> = ({
  isOpen,
  scan,
  queueIndex,
  queueTotal,
  classStudents,
  masterKeyString,
  questionCount,
  bobotMaksimal,
  kktp,
  isSaving,
  onUpdateAnswer,
  onChangeStudent,
  onNavigateQueue,
  onSaveAndNext,
  onClose,
}) => {
  const [zoomImage, setZoomImage] = useState(false);

  const activeCount = Math.max(1, Math.min(50, questionCount || 40));
  const cleanMasterKey = useMemo(
    () => sanitizeMasterKeySequence(masterKeyString).slice(0, activeCount).padEnd(activeCount, 'A'),
    [masterKeyString, activeCount]
  );

  // Convert current scan.jawaban map into a 1-char-per-question sequence for grading preview
  const sequence = useMemo(() => {
    if (!scan) return '';
    return Array.from({ length: activeCount }, (_, idx) => {
      const val = scan.jawaban[String(idx + 1)] || 'KOSONG';
      if (val === 'GANDA') return 'G';
      if (val === 'KOSONG') return '-';
      return val;
    }).join('');
  }, [scan, activeCount]);

  const graded = useMemo(
    () => gradePaperSequence(sequence, cleanMasterKey, bobotMaksimal || 100, 2),
    [sequence, cleanMasterKey, bobotMaksimal]
  );

  // Organize 5 columns x 10 rows (1-10, 11-20, 21-30, 31-40, 41-50)
  const columns = useMemo(() => {
    const colCount = activeCount > 40 ? 5 : Math.ceil(activeCount / 10);
    const cols: number[][] = [];
    for (let c = 0; c < colCount; c++) {
      const start = c * 10 + 1;
      const end = Math.min(activeCount, (c + 1) * 10);
      const nums: number[] = [];
      for (let n = start; n <= end; n++) nums.push(n);
      if (nums.length > 0) cols.push(nums);
    }
    return cols;
  }, [activeCount]);

  if (!isOpen || !scan) return null;

  const selectedStudent = classStudents.find((s) => s.id === scan.selectedStudentId) || null;
  const doubtfulSet = new Set<number>(scan.nomor_meragukan || []);
  const isTuntas = graded.nilaiAkhir >= (kktp || 75);
  const hasNextInQueue = queueIndex < queueTotal - 1;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex justify-center p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Verifikasi Cepat Hasil Scan LJK"
    >
      <div className="w-full max-w-6xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col my-auto max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)]">
        {/* Modal Header */}
        <div className="px-4 sm:px-6 py-3.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <ScanEye className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-white break-words">
                Verifikasi Cepat Hasil Scan LJK (OMR Digital)
              </h3>
              <p className="text-xs text-slate-300 break-words [overflow-wrap:anywhere]">
                {scan.catatan_kualitas_gambar || 'Periksa identitas & bulatan kuning sebelum menyimpan nilai'}
                {scan.usedModel ? ` · Model: ${scan.usedModel}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {queueTotal > 1 && (
              <div className="flex items-center gap-1 bg-slate-800 rounded-lg p-1 border border-slate-700">
                <button
                  type="button"
                  onClick={() => onNavigateQueue('prev')}
                  disabled={queueIndex <= 0 || isSaving}
                  className="p-1.5 rounded-md text-slate-200 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                  title="Lembar sebelumnya"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-2 text-xs font-semibold tabular-nums whitespace-nowrap">
                  Lembar {queueIndex + 1} / {queueTotal}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateQueue('next')}
                  disabled={queueIndex >= queueTotal - 1 || isSaving}
                  className="p-1.5 rounded-md text-slate-200 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                  title="Lembar berikutnya"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              aria-label="Tutup modal verifikasi"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Scrollable Body */}
        <div className="flex-1 min-w-0 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-5 bg-slate-50">
          {/* 1. Identity Header + Photo Preview */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* Left: Identity & Student Fuzzy Matching (8 cols) */}
            <div className="lg:col-span-8 min-w-0 bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-3 border-b border-slate-100">
                <div>
                  <span className="text-[11px] font-semibold text-slate-500 block">
                    Nama Terbaca dari LJK (Bulatan &amp; Kotak)
                  </span>
                  <div className="text-base font-extrabold text-slate-900 font-mono tracking-wide mt-0.5 break-all">
                    {scan.nama_terbaca_mentah || '(Tidak terbaca)'}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                    <span>
                      No. Peserta:{' '}
                      <strong className="font-mono text-slate-900">
                        {scan.nomor_peserta || '-'}
                      </strong>
                    </span>
                    {scan.tanggal_lahir && (
                      <span>
                        Tgl Lahir: <strong className="font-mono">{scan.tanggal_lahir}</strong>
                      </span>
                    )}
                    {scan.program_studi && scan.program_studi !== 'KOSONG' && (
                      <span>
                        Jurusan: <strong>{scan.program_studi}</strong>
                      </span>
                    )}
                    {scan.kode_soal && scan.kode_soal !== 'KOSONG' && (
                      <span>
                        Kode: <strong>{scan.kode_soal}</strong>
                      </span>
                    )}
                  </div>
                </div>

                {/* Match Status & Student Selector */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-500">
                      Siswa Terpilih (Database Kelas)
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                        scan.matchResult.isAutoMatched
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-300'
                      }`}
                    >
                      {scan.matchResult.isAutoMatched ? (
                        <UserCheck className="w-3 h-3 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                      )}
                      <span>{scan.matchResult.statusLabel}</span>
                    </span>
                  </div>

                  <select
                    value={scan.selectedStudentId}
                    onChange={(e) => onChangeStudent(scan.id, e.target.value)}
                    className="w-full px-3 py-2.5 bg-slate-50 hover:bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:outline-hidden cursor-pointer"
                  >
                    <option value="">-- Pilih Nama Siswa --</option>
                    {classStudents.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.noUrut ? `${st.noUrut}. ` : ''}
                        {st.nama} ({st.kelas})
                      </option>
                    ))}
                  </select>

                  {selectedStudent && (
                    <div className="text-[11px] text-slate-600">
                      NISN: <span className="font-mono">{selectedStudent.nisn || '-'}</span> · Kelas:{' '}
                      <strong>{selectedStudent.kelas}</strong>
                    </div>
                  )}
                </div>
              </div>

              {/* Top 3 Fuzzy Candidates Quick-Pick */}
              {scan.matchResult.topCandidates.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 block">
                    3 Kandidat Nama Terdekat (Klik 1x untuk ganti cepat):
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {scan.matchResult.topCandidates.map((cand) => {
                      const active = cand.student.id === scan.selectedStudentId;
                      return (
                        <button
                          key={cand.student.id}
                          type="button"
                          onClick={() => onChangeStudent(scan.id, cand.student.id)}
                          className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer min-w-0 ${
                            active
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                              : 'bg-slate-50 hover:bg-indigo-50 text-slate-800 border-slate-200'
                          }`}
                        >
                          <div className="text-xs font-bold break-words [overflow-wrap:anywhere]">{cand.student.nama}</div>
                          <div
                            className={`text-[10px] mt-0.5 tabular-nums ${
                              active ? 'text-indigo-100' : 'text-slate-500'
                            }`}
                          >
                            Kemiripan {cand.similarity}% · {cand.student.kelas}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Right: LJK Photo Thumbnail (4 cols) */}
            <div className="lg:col-span-4 min-w-0 bg-white rounded-2xl border border-slate-200 p-3 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">Pratinjau Foto LJK</span>
                <button
                  type="button"
                  onClick={() => setZoomImage((z) => !z)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  {zoomImage ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
                  <span>{zoomImage ? 'Perkecil' : 'Perbesar'}</span>
                </button>
              </div>
              <div
                onClick={() => setZoomImage((z) => !z)}
                className="relative w-full h-40 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 cursor-pointer flex items-center justify-center"
              >
                <img
                  src={scan.imageDataUrl}
                  alt={`Foto LJK ${scan.nama_terbaca_mentah || 'Siswa'}`}
                  className="w-full h-full object-contain"
                />
              </div>
            </div>
          </div>

          {zoomImage && (
            <div className="bg-slate-900 rounded-2xl p-3 border border-slate-700">
              <div className="flex items-center justify-between text-xs text-slate-300 mb-2">
                <span>Zoom Detail LJK (Klik Perkecil untuk menyembunyikan)</span>
                <button
                  type="button"
                  onClick={() => setZoomImage(false)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-semibold cursor-pointer"
                >
                  Tutup Zoom
                </button>
              </div>
              <div className="max-h-[420px] overflow-auto rounded-xl bg-black flex justify-center">
                <img
                  src={scan.imageDataUrl}
                  alt="Zoom LJK"
                  className="max-w-none w-auto h-auto max-h-[820px]"
                />
              </div>
            </div>
          )}

          {/* 2. Live Score Breakdown Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Benar</span>
              </div>
              <div className="text-xl font-extrabold text-emerald-900 tabular-nums mt-1">
                {graded.jumlahBenar}
              </div>
            </div>

            <div className="bg-rose-50 border border-rose-200 rounded-xl p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-800">
                <XCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Salah</span>
              </div>
              <div className="text-xl font-extrabold text-rose-900 tabular-nums mt-1">
                {graded.jumlahSalah}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                <Minus className="w-3.5 h-3.5 shrink-0" />
                <span>Kosong</span>
              </div>
              <div className="text-xl font-extrabold text-slate-800 tabular-nums mt-1">
                {graded.jumlahKosong}
              </div>
            </div>

            <div className="bg-amber-50 border border-amber-300 rounded-xl p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Ganda / Ragu</span>
              </div>
              <div className="text-xl font-extrabold text-amber-900 tabular-nums mt-1">
                {graded.jumlahGanda}{' '}
                <span className="text-xs font-semibold text-amber-700">
                  ({doubtfulSet.size} ragu)
                </span>
              </div>
            </div>

            <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3">
              <div className="text-xs font-semibold text-indigo-800">Skor Mentah (×2)</div>
              <div className="text-xl font-extrabold text-indigo-950 tabular-nums mt-1">
                {formatScoreDisplay(graded.skorMentah)} / {formatScoreDisplay(graded.skorMaksimal)}
              </div>
            </div>

            <div
              className={`rounded-xl p-3 border ${
                isTuntas
                  ? 'bg-emerald-600 border-emerald-700 text-white'
                  : 'bg-rose-600 border-rose-700 text-white'
              }`}
            >
              <div className="text-xs font-semibold opacity-90">Nilai Akhir (Skala 100)</div>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-2xl font-black tabular-nums">
                  {formatScoreDisplay(graded.nilaiAkhir)}
                </span>
                <span className="text-[11px] font-bold opacity-95">
                  {isTuntas ? 'Tuntas' : 'Remidi'}
                </span>
              </div>
            </div>
          </div>

          {/* 3. Interactive 5-Column OMR Grid */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div>
                <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                  Grid Interaktif Jawaban LJK (Nomor 1 s.d. {activeCount})
                </h4>
                <p className="text-[11px] text-slate-500">
                  Susunan 5 kolom sesuai posisi kertas LJK. Klik huruf A–E atau tanda &quot;-&quot; untuk koreksi manual instan.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1 text-emerald-700">
                  <Check className="w-3.5 h-3.5" /> Hijau: Benar
                </span>
                <span className="inline-flex items-center gap-1 text-rose-700">
                  <X className="w-3.5 h-3.5" /> Merah: Salah
                </span>
                <span className="inline-flex items-center gap-1 text-slate-600">
                  <Minus className="w-3.5 h-3.5" /> Abu: Kosong
                </span>
                <span className="inline-flex items-center gap-1 text-amber-800">
                  <AlertTriangle className="w-3.5 h-3.5" /> Kuning: Ganda / Meragukan
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
              {columns.map((colNums, colIdx) => (
                <div
                  key={colIdx}
                  className="bg-slate-50 rounded-xl border border-slate-200 p-2 space-y-1.5"
                >
                  <div className="text-[11px] font-bold text-slate-600 px-1.5 py-1 border-b border-slate-200 flex items-center justify-between">
                    <span>Kolom {colIdx + 1}</span>
                    <span className="font-mono tabular-nums">
                      No. {colNums[0]}–{colNums[colNums.length - 1]}
                    </span>
                  </div>

                  {colNums.map((nomor) => {
                    const currentVal: LjkAnswerValue = scan.jawaban[String(nomor)] || 'KOSONG';
                    const keyChar = cleanMasterKey[nomor - 1] || 'A';
                    const isDoubtful = doubtfulSet.has(nomor) || currentVal === 'GANDA';
                    const isBlank = currentVal === 'KOSONG';
                    const isCorrect = !isBlank && currentVal !== 'GANDA' && currentVal === keyChar;

                    let rowStyle = 'bg-white border-slate-200 text-slate-800';
                    if (isDoubtful) {
                      rowStyle = 'bg-amber-100/90 border-amber-400 text-amber-950 ring-1 ring-amber-400';
                    } else if (isBlank) {
                      rowStyle = 'bg-slate-100 border-slate-200 text-slate-600';
                    } else if (isCorrect) {
                      rowStyle = 'bg-emerald-50 border-emerald-300 text-emerald-950';
                    } else {
                      rowStyle = 'bg-rose-50 border-rose-300 text-rose-950';
                    }

                    return (
                      <div
                        key={nomor}
                        className={`rounded-lg border p-1.5 space-y-1 transition-colors ${rowStyle}`}
                      >
                        <div className="flex items-center justify-between text-[11px] px-0.5">
                          <span className="font-bold tabular-nums flex items-center gap-1">
                            <span>#{nomor}</span>
                            {isDoubtful && (
                              <span
                                className="inline-flex items-center gap-0.5 text-[10px] font-extrabold text-amber-900"
                                title={currentVal === 'GANDA' ? 'Jawaban ganda pada LJK' : 'Terdeteksi meragukan'}
                              >
                                <AlertTriangle className="w-3 h-3 text-amber-700" />
                                <span>{currentVal === 'GANDA' ? 'GANDA' : 'Ragu'}</span>
                              </span>
                            )}
                            {!isDoubtful && !isBlank && (
                              isCorrect ? (
                                <Check className="w-3 h-3 text-emerald-700" />
                              ) : (
                                <X className="w-3 h-3 text-rose-700" />
                              )
                            )}
                          </span>
                          <span className="text-[10px] font-bold text-indigo-800 font-mono">
                            Kunci: {keyChar}
                          </span>
                        </div>

                        <div className="grid grid-cols-6 gap-1">
                          {OPTIONS.map((opt) => {
                            const selected = currentVal === opt.value;
                            let btnCls =
                              'bg-white/90 hover:bg-slate-200 text-slate-700 border-slate-300';
                            if (selected) {
                              if (opt.value === 'KOSONG') {
                                btnCls = 'bg-slate-700 text-white border-slate-700';
                              } else if (opt.value === keyChar) {
                                btnCls = 'bg-emerald-600 text-white border-emerald-700';
                              } else {
                                btnCls = 'bg-rose-600 text-white border-rose-700';
                              }
                            }
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => onUpdateAnswer(scan.id, nomor, opt.value)}
                                className={`h-7 rounded-md border text-[11px] font-extrabold transition-colors cursor-pointer ${btnCls}`}
                                title={`Set No. ${nomor} = ${opt.value}`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-4 sm:px-6 py-3.5 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer w-full sm:w-auto"
          >
            Batal / Tutup
          </button>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              disabled={!scan.selectedStudentId || isSaving}
              onClick={() => onSaveAndNext(scan.id, false)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50 flex-1 min-w-0 sm:flex-initial"
            >
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : <Save className="w-4 h-4 shrink-0" />}
              <span>Simpan &amp; Tutup</span>
            </button>

            <button
              type="button"
              disabled={!scan.selectedStudentId || isSaving}
              onClick={() => onSaveAndNext(scan.id, true)}
              className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-50 flex-1 min-w-0 sm:flex-initial text-center"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <ArrowRight className="w-4 h-4 shrink-0" />
              )}
              <span>
                {hasNextInQueue
                  ? `Simpan & Buka LJK Berikutnya (${queueIndex + 2}/${queueTotal})`
                  : 'Simpan & Scan LJK Berikutnya'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
