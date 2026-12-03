import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Sparkles, Loader2, CheckCircle2, Circle } from 'lucide-react';

export interface ProgressStep {
  title: string;
  description: string;
}

interface AIProgressBarProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  steps?: ProgressStep[];
  activeStepIndex?: number;
  progressPercent: number; // 0 to 100
  estimatedSeconds?: number;
}

const DEFAULT_PROGRESS_STEPS: ProgressStep[] = [
  {
    title: 'Menyiapkan & Memeriksa Berkas',
    description: 'Memvalidasi format gambar atau dokumen yang diunggah',
  },
  {
    title: 'Membaca Konten dengan Gemini AI Vision',
    description: 'Mengekstrak teks, tulisan tangan, maupun struktur butir soal',
  },
  {
    title: 'Mencocokkan Rubrik & Memverifikasi Hasil',
    description: 'Menyelaraskan jawaban, kunci, dan perhitungan skor secara teliti',
  },
  {
    title: 'Menyelesaikan & Menampilkan Data',
    description: 'Menyusun hasil pembacaan agar siap digunakan di SiMantri',
  },
];

export const AIProgressBar: React.FC<AIProgressBarProps> = ({
  isOpen,
  title,
  subtitle,
  steps,
  activeStepIndex,
  progressPercent,
  estimatedSeconds = 5,
}) => {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!isOpen) {
      setElapsed(0);
      return;
    }
    const timer = setInterval(() => {
      setElapsed((prev) => +(prev + 0.1).toFixed(1));
    }, 100);
    return () => clearInterval(timer);
  }, [isOpen]);

  if (!isOpen) return null;

  const currentPercent = Math.min(100, Math.max(0, Math.round(progressPercent)));
  const remainingEstimate = Math.max(1, Math.round(estimatedSeconds - elapsed));
  const resolvedSteps = steps && steps.length > 0 ? steps : DEFAULT_PROGRESS_STEPS;

  const computedActiveIndex = (() => {
    if (typeof activeStepIndex === 'number' && activeStepIndex >= 0) {
      return Math.min(activeStepIndex, resolvedSteps.length - 1);
    }
    if (currentPercent >= 95) return resolvedSteps.length - 1;
    const ratio = currentPercent / 100;
    return Math.min(
      resolvedSteps.length - 1,
      Math.max(0, Math.floor(ratio * resolvedSteps.length))
    );
  })();

  const activeStep = resolvedSteps[computedActiveIndex];

  return (
    <div className="fixed inset-0 z-50 flex justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-md overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 12 }}
        transition={{ duration: 0.22, ease: 'easeOut' }}
        className="bg-slate-900 border border-slate-700/80 rounded-3xl shadow-2xl max-w-lg w-full p-5 sm:p-6 text-white relative overflow-x-hidden overflow-y-auto overscroll-contain my-auto max-h-[calc(100dvh-1.5rem)] flex flex-col"
      >
        {/* Glow ambient background circles */}
        <div className="absolute top-0 right-0 -mr-12 -mt-12 w-48 h-48 rounded-full bg-indigo-500/20 blur-3xl pointer-events-none" />
        <div className="absolute bottom-0 left-0 -ml-12 -mb-12 w-48 h-48 rounded-full bg-cyan-500/20 blur-3xl pointer-events-none" />

        {/* Header: Icon, Judul, Sub-judul, and Timer Badge */}
        <div className="relative z-10 flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-11 h-11 rounded-2xl bg-indigo-600/30 border border-indigo-400/30 flex items-center justify-center text-indigo-300 shadow-md shadow-indigo-600/20 shrink-0">
              <Sparkles className="w-5 h-5 animate-pulse text-indigo-300" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="font-extrabold text-base text-white tracking-tight truncate">
                {title || 'Memproses Dokumen & Analisis AI'}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5 line-clamp-2">
                {subtitle || 'Gemini AI Vision sedang membaca data secara bertahap...'}
              </p>
            </div>
          </div>

          <div className="px-2.5 py-1 bg-indigo-500/20 border border-indigo-400/30 rounded-xl text-xs font-mono font-bold text-indigo-300 shrink-0 tabular-nums">
            {elapsed}s
          </div>
        </div>

        {/* Progress Bar Container */}
        <div className="relative z-10 space-y-2 mb-4">
          <div className="flex justify-between items-center text-xs gap-2">
            <span className="font-bold text-slate-200 flex items-center gap-1.5 min-w-0">
              {currentPercent >= 100 ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400 shrink-0" />
              )}
              <span className="truncate">
                {activeStep?.title || 'Memproses Berkas'} ({currentPercent}%)
              </span>
            </span>
            <span className="text-[11px] font-mono text-cyan-400 font-semibold shrink-0 tabular-nums">
              {currentPercent >= 100 ? 'Selesai' : `Estimasi ~${remainingEstimate}s`}
            </span>
          </div>

          <div className="w-full h-3 bg-slate-800 rounded-full p-0.5 border border-slate-700/80 overflow-hidden relative">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-emerald-400 shadow-md shadow-cyan-500/30"
              initial={{ width: '5%' }}
              animate={{ width: `${Math.max(5, currentPercent)}%` }}
              transition={{ ease: 'easeOut', duration: 0.25 }}
            />
          </div>
        </div>

        {/* Ordered Step-by-Step Progress List */}
        <div className="relative z-10 space-y-2 pt-3 border-t border-slate-800">
          {resolvedSteps.map((step, idx) => {
            const isCompleted = currentPercent >= 100 || idx < computedActiveIndex;
            const isActive = currentPercent < 100 && idx === computedActiveIndex;

            return (
              <div
                key={`${idx}-${step.title}`}
                className={`flex items-start gap-2.5 p-2.5 rounded-2xl border transition-all ${
                  isCompleted
                    ? 'bg-emerald-950/35 border-emerald-500/30'
                    : isActive
                    ? 'bg-indigo-950/60 border-indigo-400/50 shadow-sm shadow-indigo-500/10'
                    : 'bg-slate-800/40 border-slate-800 opacity-60'
                }`}
              >
                <div className="mt-0.5 shrink-0">
                  {isCompleted ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : isActive ? (
                    <Loader2 className="w-4 h-4 text-cyan-400 animate-spin" />
                  ) : (
                    <Circle className="w-4 h-4 text-slate-500" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-xs font-bold leading-snug ${
                        isCompleted
                          ? 'text-emerald-200'
                          : isActive
                          ? 'text-white'
                          : 'text-slate-400'
                      }`}
                    >
                      {idx + 1}. {step.title}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-md shrink-0 whitespace-nowrap ${
                        isCompleted
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : isActive
                          ? 'bg-cyan-500/20 text-cyan-300'
                          : 'bg-slate-800 text-slate-500'
                      }`}
                    >
                      {isCompleted ? 'Selesai' : isActive ? 'Berjalan' : 'Menunggu'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                    {step.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </motion.div>
    </div>
  );
};

