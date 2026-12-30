import React from 'react';
import { Smartphone, ScanLine, Sparkles, X } from 'lucide-react';
import { useMobilePhotoBridge } from '../context/MobilePhotoBridgeContext';
import { ReceivePhonePhotoModal } from './ReceivePhonePhotoModal';

/**
 * Global chrome rendered once inside MainAppLayout:
 * - Quick confirmation banner when a photo arrives in 'auto' mode while teacher is on another page.
 * - Global ReceivePhonePhotoModal controlled solely by MobilePhotoBridgeContext.
 */
export const MobilePhotoBridgeChrome: React.FC = () => {
  const {
    pendingRouteBanner,
    dismissRouteBanner,
    routeToCorrectionModule,
    incomingQueue,
  } = useMobilePhotoBridge();

  return (
    <>
      {pendingRouteBanner && (
        <div className="fixed bottom-4 right-4 z-40 max-w-md w-[calc(100vw-2rem)] rounded-2xl bg-slate-900 text-white border border-indigo-400/50 shadow-2xl p-4 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
                <Smartphone className="w-4 h-4 text-emerald-300" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-emerald-300 uppercase tracking-wide">
                  Foto Masuk dari HP ({incomingQueue.length} Antrean)
                </div>
                <div className="text-xs text-slate-200 truncate">
                  {pendingRouteBanner.title} — pilih modul koreksi sekarang:
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={dismissRouteBanner}
              className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer shrink-0"
              aria-label="Tutup pemberitahuan"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => routeToCorrectionModule('ljk', pendingRouteBanner)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <ScanLine className="w-3.5 h-3.5" />
              <span>Koreksi LJK ASAS</span>
            </button>
            <button
              type="button"
              onClick={() => routeToCorrectionModule('vision', pendingRouteBanner)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Vision Massal</span>
            </button>
          </div>
        </div>
      )}
      <ReceivePhonePhotoModal />
    </>
  );
};
