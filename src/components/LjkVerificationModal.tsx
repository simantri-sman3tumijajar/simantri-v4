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
  Eye,
  Filter,
  Sparkles,
} from 'lucide-react';
import { AsasMarkStyle, AsasVisionAnswerItem, Student, VisionPrecisionMode } from '../types';
import {
  formatScoreDisplay,
  gradePaperSequence,
  sanitizeMasterKeySequence,
} from '../utils/unifiedGradeSync';
import { StudentNameMatchResult } from '../utils/ljkMatcher';
import { useDeviceDetector } from '../hooks/useDeviceDetector';

export type LjkAnswerValue = 'A' | 'B' | 'C' | 'D' | 'E' | 'KOSONG' | 'GANDA' | 'RAGU';

export interface LjkScanPayload {
  id: string;
  imageDataUrl: string;
  originalImageDataUrl?: string;
  recoveryStage?: 1 | 2 | 3;
  usedSliceBooster?: boolean;
  usedModel?: string;
  precisionMode?: VisionPrecisionMode;
  kualitasGambar?: 'BAIK' | 'CUKUP' | 'BURUK' | 'KURANG';
  peringatanUmum?: string;
  identitas?: {
    nama?: string;
    kelas?: string;
    nomor_peserta?: string;
  };
  totalTerdeteksi?: number;
  hasilJawaban?: AsasVisionAnswerItem[];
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

const ZOOM_LEVELS = [100, 150, 200, 300] as const;

function formatMarkStyle(style?: AsasMarkStyle): string {
  switch (style) {
    case 'BULATAN_PENUH':
      return 'Penuh';
    case 'ARSIRAN_SEBAGIAN':
      return 'Arsiran';
    case 'SILANG':
      return 'Silang (X)';
    case 'CENTANG':
      return 'Centang (✓)';
    case 'LAINNYA':
      return 'Tanda Lain';
    case 'TIDAK_ADA':
      return 'Kosong';
    default:
      return '';
  }
}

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
  const { capabilities } = useDeviceDetector();
  const [zoomPercent, setZoomPercent] = useState<number>(150);
  const [imageLayer, setImageLayer] = useState<'optimized' | 'original'>('optimized');
  const [showPhotoPanelMobile, setShowPhotoPanelMobile] = useState<boolean>(true);
  const [onlyFlaggedFilter, setOnlyFlaggedFilter] = useState<boolean>(false);

  const activeCount = Math.max(1, Math.min(50, questionCount || 40));
  const cleanMasterKey = useMemo(
    () => sanitizeMasterKeySequence(masterKeyString).slice(0, activeCount).padEnd(activeCount, 'A'),
    [masterKeyString, activeCount]
  );

  // Lookup per-nomor metadata from AI Vision response
  const daftarJawaban = useMemo(
    () => (Array.isArray(scan?.hasilJawaban) ? scan.hasilJawaban : []),
    [scan?.hasilJawaban]
  );

  const visionItemMap = useMemo(() => {
    const map = new Map<number, AsasVisionAnswerItem>();
    for (const item of daftarJawaban) {
      if (item && Number.isFinite(item.nomor)) {
        map.set(item.nomor, item);
      }
    }
    return map;
  }, [daftarJawaban]);

  // Convert current scan.jawaban map into a 1-char-per-question sequence for grading preview
  const sequence = useMemo(() => {
    if (!scan) return '';
    return Array.from({ length: activeCount }, (_, idx) => {
      const val = scan.jawaban[String(idx + 1)] || 'KOSONG';
      if (val === 'GANDA') return 'G';
      if (val === 'KOSONG' || val === 'RAGU') return '-';
      return val;
    }).join('');
  }, [scan, activeCount]);

  const graded = useMemo(
    () => gradePaperSequence(sequence, cleanMasterKey, bobotMaksimal || 100, 2),
    [sequence, cleanMasterKey, bobotMaksimal]
  );

  // Organize columns by 10s (1-10, 11-20, 21-30, 31-40, 41-50)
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

  // Count flagged / MEDIUM-LOW confidence / GANDA / RAGU / missing items
  const flaggedNumbers = useMemo(() => {
    const set = new Set<number>(scan?.nomor_meragukan || []);
    if (scan) {
      for (let n = 1; n <= activeCount; n++) {
        const val = scan.jawaban[String(n)] || 'KOSONG';
        const meta = visionItemMap.get(n);
        if (
          !meta ||
          val === 'GANDA' ||
          val === 'RAGU' ||
          meta?.confidenceLevel === 'MEDIUM' ||
          meta?.confidenceLevel === 'LOW' ||
          meta?.needsReview ||
          (typeof meta?.confidence === 'number' && meta.confidence < 80)
        ) {
          set.add(n);
        }
      }
    }
    return set;
  }, [scan, activeCount, visionItemMap]);

  const sortedFlaggedList = useMemo(
    () => Array.from(flaggedNumbers).sort((a, b) => a - b),
    [flaggedNumbers]
  );

  if (!isOpen || !scan) return null;

  const selectedStudent = classStudents.find((s) => s.id === scan.selectedStudentId) || null;
  const isTuntas = graded.nilaiAkhir >= (kktp || 75);
  const hasNextInQueue = queueIndex < queueTotal - 1;
  const hasIdentityOcr = Boolean(scan.nama_terbaca_mentah || scan.nomor_peserta);

  const kualitas = scan.kualitasGambar;
  const isBadQuality = kualitas === 'BURUK' || kualitas === 'KURANG';
  const kualitasBadgeCls =
    kualitas === 'BAIK'
      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
      : kualitas === 'CUKUP'
        ? 'bg-amber-500/20 text-amber-200 border-amber-400/40'
        : isBadQuality
          ? 'bg-rose-500/25 text-rose-200 border-rose-400/50'
          : 'bg-slate-800 text-slate-300 border-slate-700';

  const activePhotoSrc =
    imageLayer === 'original' && scan.originalImageDataUrl
      ? scan.originalImageDataUrl
      : scan.imageDataUrl;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex justify-center p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Verifikasi Cepat Hasil Scan LJK"
    >
      <div className="w-full max-w-[1520px] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col my-auto max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)]">
        {/* Modal Header */}
        <div className="px-4 sm:px-6 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <ScanEye className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold text-white break-words">
                  Verifikasi Hasil Scan LJK 5×10 (Gemini AI Vision)
                </h3>
                {kualitas && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold ${kualitasBadgeCls}`}
                  >
                    Kualitas: {kualitas}
                  </span>
                )}
                {scan.precisionMode && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-indigo-400/40 bg-indigo-500/20 text-indigo-200 text-[11px] font-bold">
                    <Sparkles className="w-3 h-3" />
                    {scan.precisionMode === 'super_teliti' ? 'Mode Super Teliti' : 'Mode Cepat'}
                  </span>
                )}
                {scan.recoveryStage && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold ${
                      scan.recoveryStage === 3
                        ? 'border-fuchsia-400/50 bg-fuchsia-500/20 text-fuchsia-200'
                        : scan.recoveryStage === 2
                          ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                          : 'border-emerald-400/40 bg-emerald-500/20 text-emerald-200'
                    }`}
                  >
                    {scan.recoveryStage === 3
                      ? 'Tahap 3 · Super Teliti Dual-Image'
                      : scan.recoveryStage === 2
                        ? 'Tahap 2 · Auto Full-Frame'
                        : 'Tahap 1 · ROI 5×10 Presisi'}
                  </span>
                )}
                {scan.usedSliceBooster && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-cyan-400/50 bg-cyan-500/20 text-cyan-200 text-[11px] font-bold">
                    Auto-Slice 5×10
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-300 break-words [overflow-wrap:anywhere] mt-0.5">
                {scan.catatan_kualitas_gambar ||
                  'Periksa item berwarna kuning/merah di samping foto LJK sebelum menyimpan nilai ke SiMantri.'}
                {scan.usedModel ? ` · ${scan.usedModel}` : ''}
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

        {/* Modal Body: Responsive Split Screen on lg+ */}
        <div className="flex-1 min-w-0 min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-5 bg-slate-50">
          {/* Empty detection guidance banner (never crash when 0 answers detected) */}
          {daftarJawaban.length === 0 && !Object.values(scan.jawaban || {}).some((v) => v !== 'KOSONG') && (
            <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 flex items-start gap-2.5 text-xs text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <span className="font-bold">Pola Bulatan Belum Terdeteksi: </span>
                <span>
                  Pola bulatan jawaban tidak terdeteksi di area kotak. Pastikan blok A–E berada di dalam bingkai dan cahaya cukup, lalu coba pindai ulang.
                </span>
              </div>
            </div>
          )}

          {/* General Warning Banner if AI reported issues or low image quality */}
          {(scan.peringatanUmum || isBadQuality) && (
            <div
              className={`mb-4 rounded-xl border p-3 flex items-start gap-2.5 text-xs ${
                isBadQuality
                  ? 'bg-rose-50 border-rose-300 text-rose-900'
                  : 'bg-amber-50 border-amber-300 text-amber-900'
              }`}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <span className="font-bold">Catatan Pemindaian AI Vision: </span>
                <span className="break-words">
                  {scan.peringatanUmum ||
                    'Kualitas gambar kurang ideal. Mohon periksa kembali jawaban dengan tanda kuning/merah di grid.'}
                </span>
              </div>
            </div>
          )}

          {/* Mobile Photo Panel Toggle */}
          <div className="lg:hidden mb-3 flex items-center justify-between gap-2 bg-white rounded-xl border border-slate-200 px-3 py-2">
            <span className="text-xs font-bold text-slate-700">Foto Cropped LJK (Bisa Di-Zoom)</span>
            <button
              type="button"
              onClick={() => setShowPhotoPanelMobile((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>{showPhotoPanelMobile ? 'Sembunyikan Foto' : 'Tampilkan Foto'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* LEFT PANEL (4 cols on xl, 5 on lg): Sticky Zoomable & Pannable Cropped LJK Photo */}
            <div
              className={`lg:col-span-5 xl:col-span-4 min-w-0 lg:sticky lg:top-0 bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden flex flex-col ${
                showPhotoPanelMobile ? 'block' : 'hidden lg:flex'
              }`}
            >
              <div className="px-3 py-2.5 bg-slate-950/70 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-slate-200">Foto LJK</span>
                  {scan.originalImageDataUrl && (
                    <div className="inline-flex rounded-lg bg-slate-800 p-0.5 border border-slate-700">
                      <button
                        type="button"
                        onClick={() => setImageLayer('optimized')}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold cursor-pointer ${
                          imageLayer === 'optimized'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Teroptimasi
                      </button>
                      <button
                        type="button"
                        onClick={() => setImageLayer('original')}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold cursor-pointer ${
                          imageLayer === 'original'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Asli
                      </button>
                    </div>
                  )}
                </div>

                {/* Zoom Controls */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setZoomPercent((z) => Math.max(100, z - 50))}
                    disabled={zoomPercent <= 100}
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 cursor-pointer"
                    title="Perkecil"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  {ZOOM_LEVELS.map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => setZoomPercent(z)}
                      className={`px-2 py-1 rounded-md text-[11px] font-bold tabular-nums cursor-pointer ${
                        zoomPercent === z
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {z}%
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setZoomPercent((z) => Math.min(300, z + 50))}
                    disabled={zoomPercent >= 300}
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 cursor-pointer"
                    title="Perbesar"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="relative bg-black h-[300px] sm:h-[380px] lg:h-[calc(100dvh-16rem)] overflow-auto p-2 flex items-start justify-start">
                <img
                  src={activePhotoSrc}
                  alt={`Foto LJK ${selectedStudent?.nama || scan.nama_terbaca_mentah || 'Siswa'}`}
                  style={{ width: `${zoomPercent}%` }}
                  className="max-w-none h-auto rounded-lg select-none"
                />
              </div>
              <div className="px-3 py-1.5 bg-slate-950/60 border-t border-slate-800 text-[11px] text-slate-400 flex items-center justify-between gap-2">
                <span>Geser foto untuk memeriksa detail bulatan / silang / coretan siswa.</span>
                {typeof scan.totalTerdeteksi === 'number' && (
                  <span className="font-mono text-slate-300 shrink-0">
                    Terbaca: {scan.totalTerdeteksi}/{activeCount}
                  </span>
                )}
              </div>
            </div>

            {/* RIGHT PANEL (8 cols on xl, 7 on lg): Student Match, Score Strip & 5-Column LJK Grid */}
            <div className="lg:col-span-7 xl:col-span-8 min-w-0 space-y-4">
              {/* 1. Student Selector & Optional OCR Identity */}
              <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-500">
                        Siswa Terpilih (Database Kelas)
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                          selectedStudent
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-300'
                        }`}
                      >
                        {selectedStudent ? (
                          <UserCheck className="w-3 h-3 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                        )}
                        <span>
                          {hasIdentityOcr
                            ? scan.matchResult.statusLabel
                            : selectedStudent
                              ? 'Siswa Dipilih'
                              : 'Pilih Siswa'}
                        </span>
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

                  {/* OCR Identity Summary (only detailed when full LJK header was scanned) */}
                  <div className="min-w-0 bg-slate-50 rounded-xl border border-slate-200 p-3">
                    {hasIdentityOcr ? (
                      <>
                        <span className="text-[11px] font-semibold text-slate-500 block">
                          Identitas Terbaca dari Header LJK
                        </span>
                        <div className="text-sm font-extrabold text-slate-900 font-mono tracking-wide mt-0.5 break-all">
                          {scan.nama_terbaca_mentah || '(Tidak terbaca)'}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                          <span>
                            No. Peserta:{' '}
                            <strong className="font-mono text-slate-900">
                              {scan.nomor_peserta || scan.identitas?.nomor_peserta || '-'}
                            </strong>
                          </span>
                          {scan.identitas?.kelas && (
                            <span>
                              Kelas: <strong>{scan.identitas.kelas}</strong>
                            </span>
                          )}
                          {scan.kode_soal && scan.kode_soal !== 'KOSONG' && (
                            <span>
                              Kode: <strong>{scan.kode_soal}</strong>
                            </span>
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="text-xs text-slate-600 space-y-1">
                        <div className="font-bold text-slate-800">Mode Area Bawah LJK (ROI)</div>
                        <p className="text-[11px] text-slate-500 leading-relaxed">
                          AI memfokuskan pembacaan 100% pada grid jawaban nomor 1–{activeCount}. Pastikan nama siswa di kolom kiri sudah sesuai.
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Top 3 Fuzzy Candidates Quick-Pick if available */}
                {scan.matchResult?.topCandidates?.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-100">
                    <span className="text-[11px] font-semibold text-slate-500 block">
                      Kandidat Nama Terdekat (Klik 1x untuk ganti cepat):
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
                            <div className="text-xs font-bold break-words [overflow-wrap:anywhere]">
                              {cand.student.nama}
                            </div>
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

              {/* 2. Live Score Breakdown Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2">
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-emerald-800">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Benar</span>
                  </div>
                  <div className="text-lg font-extrabold text-emerald-900 tabular-nums mt-0.5">
                    {graded.jumlahBenar}
                  </div>
                </div>

                <div className="bg-rose-50 border border-rose-200 rounded-xl p-2.5">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-rose-800">
                    <XCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>Salah</span>
                  </div>
                  <div className="text-lg font-extrabold text-rose-900 tabular-nums mt-0.5">
                    {graded.jumlahSalah}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-2.5">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-600">
                    <Minus className="w-3.5 h-3.5 shrink-0" />
                    <span>Kosong</span>
                  </div>
                  <div className="text-lg font-extrabold text-slate-800 tabular-nums mt-0.5">
                    {graded.jumlahKosong}
                  </div>
                </div>

                <div className="bg-amber-50 border border-amber-300 rounded-xl p-2.5">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Perlu Tinjau</span>
                  </div>
                  <div className="text-lg font-extrabold text-amber-900 tabular-nums mt-0.5">
                    {flaggedNumbers.size}
                    <span className="text-[10px] font-semibold text-amber-700 ml-1">
                      ({graded.jumlahGanda} ganda)
                    </span>
                  </div>
                </div>

                <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-2.5">
                  <div className="text-[11px] font-semibold text-indigo-800">Skor Mentah</div>
                  <div className="text-base font-extrabold text-indigo-950 tabular-nums mt-0.5">
                    {formatScoreDisplay(graded.skorMentah)}/{formatScoreDisplay(graded.skorMaksimal)}
                  </div>
                </div>

                <div
                  className={`rounded-xl p-2.5 border ${
                    isTuntas
                      ? 'bg-emerald-600 border-emerald-700 text-white'
                      : 'bg-rose-600 border-rose-700 text-white'
                  }`}
                >
                  <div className="text-[11px] font-semibold opacity-90">Nilai Akhir</div>
                  <div className="flex items-baseline gap-1.5 mt-0.5">
                    <span className="text-xl font-black tabular-nums">
                      {formatScoreDisplay(graded.nilaiAkhir)}
                    </span>
                    <span className="text-[10px] font-bold opacity-95">
                      {isTuntas ? 'Tuntas' : 'Remidi'}
                    </span>
                  </div>
                </div>
              </div>

              {/* 3. Interactive Answer Grid */}
              <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <div className="min-w-0">
                    <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                      Grid 5 Kolom Verifikasi LJK (1–10 | 11–20 | 21–30 | 31–40 | 41–50)
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Susunan 5 kolom mencerminkan fisik kertas LJK (item kuning/merah memiliki keyakinan &lt;80% atau ganda). Klik A–E untuk koreksi instan.
                    </p>
                  </div>

                  {/* Quick Flagged Filter Toggle */}
                  <button
                    type="button"
                    onClick={() => setOnlyFlaggedFilter((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer shrink-0 transition-colors ${
                      onlyFlaggedFilter
                        ? 'bg-amber-600 border-amber-700 text-white'
                        : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                    }`}
                  >
                    <Filter className="w-3.5 h-3.5" />
                    <span>
                      {onlyFlaggedFilter
                        ? `Menampilkan Ragu (${flaggedNumbers.size})`
                        : `Filter Perlu Tinjau (${flaggedNumbers.size})`}
                    </span>
                  </button>
                </div>

                {/* Sorotan Cepat di Bagian Atas untuk Nomor dengan needsReview: true */}
                {sortedFlaggedList.length > 0 && (
                  <div className="p-3 rounded-xl bg-amber-50/90 border border-amber-300 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-950">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>
                          Sorotan Perlu Tinjau ({sortedFlaggedList.length} Butir) — Ketuk Langsung Tanpa Scroll
                        </span>
                      </div>
                      <span className="text-[10px] font-semibold text-amber-800">
                        Bandingkan dengan foto zoom di samping, lalu klik Simpan Nilai
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                      {sortedFlaggedList.map((nomor) => {
                        const currentVal: LjkAnswerValue = scan.jawaban[String(nomor)] || 'KOSONG';
                        const keyChar = cleanMasterKey[nomor - 1] || 'A';
                        const meta = visionItemMap.get(nomor);
                        const isTopRed =
                          meta?.confidenceLevel === 'LOW' ||
                          currentVal === 'GANDA' ||
                          currentVal === 'RAGU' ||
                          (typeof meta?.confidence === 'number' && meta.confidence < 65);
                        return (
                          <div
                            key={`top-flag-${nomor}`}
                            title={meta?.catatan || undefined}
                            className={`p-2 rounded-lg bg-white border shadow-2xs space-y-1.5 ${
                              isTopRed ? 'border-rose-400 ring-1 ring-rose-200' : 'border-amber-300'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1 text-[11px]">
                              <div
                                className={`flex items-center gap-1.5 font-extrabold ${
                                  isTopRed ? 'text-rose-950' : 'text-amber-950'
                                }`}
                              >
                                <span
                                  className={`px-1.5 py-0.5 rounded tabular-nums ${
                                    isTopRed
                                      ? 'bg-rose-200 text-rose-950'
                                      : 'bg-amber-200 text-amber-950'
                                  }`}
                                >
                                  #{nomor}
                                </span>
                                <span className="text-[10px] font-mono text-slate-600">
                                  {currentVal === 'RAGU'
                                    ? 'RAGU'
                                    : currentVal === 'GANDA'
                                      ? 'GANDA'
                                      : meta?.confidenceLevel ||
                                        (typeof meta?.confidence === 'number'
                                          ? `${Math.round(meta.confidence)}%`
                                          : 'Cek')}
                                </span>
                                {meta?.catatan && (
                                  <span className="text-[10px] font-normal italic text-slate-600 truncate max-w-[150px]">
                                    {meta.catatan}
                                  </span>
                                )}
                              </div>
                              <span className="text-[10px] font-mono font-bold text-indigo-700 shrink-0">
                                Kunci: {keyChar}
                              </span>
                            </div>
                            <div className="grid grid-cols-6 gap-1">
                              {OPTIONS.map((opt) => {
                                const selected = currentVal === opt.value;
                                let btnCls = 'bg-slate-50 hover:bg-slate-200 text-slate-700 border-slate-300';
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
                                    key={`top-${nomor}-${opt.value}`}
                                    type="button"
                                    onClick={() => onUpdateAnswer(scan.id, nomor, opt.value)}
                                    className={`h-7 rounded-md border text-[11px] font-extrabold transition-colors cursor-pointer ${btnCls}`}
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
                  </div>
                )}

                {onlyFlaggedFilter && flaggedNumbers.size === 0 ? (
                  <div className="py-8 text-center text-xs text-emerald-700 bg-emerald-50 rounded-xl border border-emerald-200 font-semibold">
                    Tidak ada nomor yang ditandai ragu atau bermasalah. Semua jawaban terbaca jelas!
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2">
                    {columns.map((colNums, colIdx) => {
                      const visibleNums = onlyFlaggedFilter
                        ? colNums.filter((n) => flaggedNumbers.has(n))
                        : colNums;
                      if (visibleNums.length === 0) return null;

                      return (
                        <div
                          key={colIdx}
                          className="bg-slate-50 rounded-xl border border-slate-200 p-1.5 space-y-1.5 min-w-0"
                        >
                          <div className="text-[10px] font-extrabold text-slate-700 px-1.5 py-1 border-b border-slate-200 flex items-center justify-between bg-white rounded-t-lg">
                            <span>Kolom {colIdx + 1}</span>
                            <span className="font-mono tabular-nums text-indigo-700">
                              {colNums[0]}–{colNums[colNums.length - 1]}
                            </span>
                          </div>

                          {visibleNums.map((nomor) => {
                            const currentVal: LjkAnswerValue = scan.jawaban[String(nomor)] || 'KOSONG';
                            const keyChar = cleanMasterKey[nomor - 1] || 'A';
                            const meta = visionItemMap.get(nomor);
                            const conf = meta?.confidence;
                            const confTier =
                              meta?.confidenceLevel ||
                              (typeof conf === 'number'
                                ? conf >= 82
                                  ? 'HIGH'
                                  : conf >= 65
                                    ? 'MEDIUM'
                                    : 'LOW'
                                : 'HIGH');

                            const isRedFlag =
                              confTier === 'LOW' ||
                              (typeof conf === 'number' && conf < 65) ||
                              currentVal === 'GANDA' ||
                              currentVal === 'RAGU' ||
                              (isBadQuality && flaggedNumbers.has(nomor));

                            const isYellowFlag =
                              !isRedFlag &&
                              (confTier === 'MEDIUM' ||
                                flaggedNumbers.has(nomor) ||
                                Boolean(meta?.needsReview) ||
                                (typeof conf === 'number' && conf < 80));

                            const isDoubtful = isRedFlag || isYellowFlag;
                            const isBlank = currentVal === 'KOSONG';
                            const isCorrect =
                              !isBlank &&
                              currentVal !== 'GANDA' &&
                              currentVal !== 'RAGU' &&
                              currentVal === keyChar;

                            let rowStyle = 'bg-white border-slate-200 text-slate-800';
                            if (isRedFlag) {
                              rowStyle =
                                'bg-rose-50 border-rose-400 text-rose-950 ring-1 ring-rose-300';
                            } else if (isYellowFlag) {
                              rowStyle =
                                'bg-amber-100/90 border-amber-400 text-amber-950 ring-1 ring-amber-400';
                            } else if (isBlank) {
                              rowStyle = 'bg-slate-100 border-slate-200 text-slate-600';
                            } else if (isCorrect) {
                              rowStyle = 'bg-emerald-50 border-emerald-300 text-emerald-950';
                            } else {
                              rowStyle = 'bg-rose-50/70 border-rose-200 text-rose-950';
                            }

                            const markLabel = formatMarkStyle(meta?.jenisTanda);
                            const tooltipText =
                              meta?.catatan ||
                              (isRedFlag
                                ? 'Keyakinan RENDAH / Ganda / Ragu — cek foto asli.'
                                : isYellowFlag
                                  ? 'Keyakinan SEDANG / kemungkinan bekas ralat — mohon verifikasi.'
                                  : '');

                            return (
                              <div
                                key={nomor}
                                title={tooltipText || undefined}
                                className={`rounded-lg border p-1.5 space-y-1 transition-colors ${rowStyle}`}
                              >
                                <div className="flex items-center justify-between gap-1 text-[11px] px-0.5">
                                  <span className="font-bold tabular-nums flex items-center gap-1 min-w-0">
                                    <span>#{nomor}</span>
                                    {isDoubtful && (
                                      <span
                                        className={`inline-flex items-center gap-0.5 text-[10px] font-extrabold ${
                                          isRedFlag ? 'text-rose-800' : 'text-amber-900'
                                        }`}
                                        title={tooltipText || 'Perlu dicek guru'}
                                      >
                                        <AlertTriangle className="w-3 h-3 shrink-0" />
                                        <span>
                                          {currentVal === 'GANDA'
                                            ? 'GANDA'
                                            : currentVal === 'RAGU'
                                              ? 'RAGU'
                                              : isRedFlag
                                                ? 'LOW'
                                                : 'MEDIUM'}
                                        </span>
                                      </span>
                                    )}
                                    {!isDoubtful &&
                                      !isBlank &&
                                      (isCorrect ? (
                                        <Check className="w-3 h-3 text-emerald-700 shrink-0" />
                                      ) : (
                                        <X className="w-3 h-3 text-rose-700 shrink-0" />
                                      ))}
                                    {typeof conf === 'number' && (
                                      <span
                                        className={`text-[10px] font-mono px-1 rounded ${
                                          confTier === 'HIGH' && conf >= 80
                                            ? 'bg-emerald-100 text-emerald-800'
                                            : !isRedFlag
                                              ? 'bg-amber-200/80 text-amber-900'
                                              : 'bg-rose-200 text-rose-900'
                                        }`}
                                      >
                                        {Math.round(conf)}%
                                      </span>
                                    )}
                                  </span>
                                  <span className="text-[10px] font-bold text-indigo-800 font-mono shrink-0">
                                    Kunci: {keyChar}
                                  </span>
                                </div>

                                {(markLabel || meta?.catatan) && (
                                  <div className="px-0.5 text-[10px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-tight">
                                    {markLabel && (
                                      <span className="font-semibold text-slate-700">
                                        Tanda: {markLabel}
                                      </span>
                                    )}
                                    {meta?.catatan && (
                                      <span className="italic text-slate-600 break-words">
                                        {meta.catatan}
                                      </span>
                                    )}
                                  </div>
                                )}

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
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-4 sm:px-6 py-3 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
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
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <Save className="w-4 h-4 shrink-0" />
              )}
              <span>Simpan Nilai ke SiMantri</span>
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
                  : capabilities.allowDirectCameraScan
                  ? 'Simpan & Scan LJK Berikutnya'
                  : 'Simpan & Terima LJK Berikutnya'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
