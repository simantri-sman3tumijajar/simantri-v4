import React from 'react';
import { ShieldAlert, Maximize2, AlertTriangle, Smartphone } from 'lucide-react';

interface CbtInstantPrivacyOverlayProps {
  isActive: boolean;
  onRestoreFullscreen: () => void;
  reason?: string;
  strikeCount: number;
  isGyroAngleLock?: boolean;
}

/**
 * Instant 0ms Zero-Capture Blackout Curtain (#security-blackout-curtain)
 * Uses pure #000000 hardware-composited surface (z-index: 999999) with zero CSS transition delay
 * to mask Recent Apps thumbnails, OS screenshots, and external camera angle breaches on Frame-0.
 */
export const CbtInstantPrivacyOverlay: React.FC<CbtInstantPrivacyOverlayProps> = ({
  isActive,
  onRestoreFullscreen,
  reason = 'Layar Ujian Kehilangan Fokus atau Keluar dari Mode Penuh',
  strikeCount,
  isGyroAngleLock = false,
}) => {
  if (!isActive && !isGyroAngleLock) return null;

  return (
    <div
      id="security-blackout-curtain"
      className="fixed inset-0 z-[999999] flex justify-center p-4 sm:p-6 bg-black text-white select-none transition-none cbt-blackout-curtain cbt-lockdown-surface overflow-y-auto overscroll-contain"
      style={{
        backgroundColor: '#000000',
        willChange: 'opacity, transform',
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="max-w-md w-full text-center space-y-5 my-auto py-2">
        <div className="relative mx-auto w-20 h-20 flex items-center justify-center rounded-2xl bg-red-600/15 border-2 border-red-500/40 text-red-400">
          {isGyroAngleLock && !isActive ? (
            <Smartphone className="w-10 h-10 animate-pulse" />
          ) : (
            <ShieldAlert className="w-10 h-10 animate-pulse" />
          )}
          <div className="absolute -top-2 -right-2 px-2.5 py-0.5 rounded-full bg-red-600 text-[10px] font-black text-white uppercase tracking-wider shadow-lg">
            Strike {strikeCount}
          </div>
        </div>

        <div className="space-y-2">
          <h2 className="text-lg sm:text-xl font-black tracking-tight text-red-400 uppercase leading-snug">
            {isGyroAngleLock && !isActive
              ? 'SUDUT BACA TIDAK NORMAL - LAYAR DIKUNCI'
              : 'TERDETEKSI AKTIVITAS MENCURIGAKAN - LAYAR DIKUNCI'}
          </h2>
          <p className="text-xs text-slate-300 leading-relaxed font-medium">
            {isGyroAngleLock && !isActive
              ? 'Pegang HP pada posisi baca normal (tegak 20°–80° menghadap wajah) untuk melihat soal dan mencegah pengambilan gambar dari meja.'
              : 'Layar digelapkan total (#000000) pada Frame-0 untuk melindungi kerahasiaan butir soal dari tangkapan layar, split-screen, multi-touch, atau perpindahan aplikasi.'}
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-neutral-950 border border-neutral-800 text-left space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-400">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Pemicu Keamanan Real-Time:</span>
          </div>
          <p className="text-[11px] text-slate-300 font-mono leading-relaxed">
            {isGyroAngleLock && !isActive
              ? 'Pegang HP pada posisi baca normal untuk melihat soal.'
              : reason}
          </p>
        </div>

        {(!isGyroAngleLock || isActive) && (
          <button
            type="button"
            onClick={onRestoreFullscreen}
            className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 active:scale-95 font-bold text-sm text-white shadow-lg shadow-indigo-600/30 flex items-center justify-center gap-2 cursor-pointer"
          >
            <Maximize2 className="w-4 h-4" />
            <span>Kembalikan Layar Penuh &amp; Lanjutkan</span>
          </button>
        )}

        <p className="text-[10px] text-slate-500 font-medium">
          SiMantri Zero-Trust Mobile Browser CBT • Pelanggaran berulang mengunci sesi ujian otomatis.
        </p>
      </div>
    </div>
  );
};
