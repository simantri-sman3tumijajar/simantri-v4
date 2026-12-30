import React, { useState } from 'react';
import {
  X,
  Smartphone,
  Copy,
  Check,
  RefreshCw,
  Download,
  RotateCw,
  Trash2,
  CheckCircle2,
  Clock,
  User,
  Loader2,
  AlertCircle,
  ScanLine,
  Sparkles,
  ExternalLink,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  useMobilePhotoBridge,
  ReceivedPhonePhoto,
  MobilePhotoTargetMode,
} from '../context/MobilePhotoBridgeContext';

function formatWibTime(ts: number): string {
  try {
    return (
      new Date(ts).toLocaleTimeString('id-ID', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }) + ' WIB'
    );
  } catch {
    return new Date(ts).toLocaleTimeString('id-ID');
  }
}

async function rotateDataUrl90(dataUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalHeight || img.height;
        canvas.height = img.naturalWidth || img.width;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas tidak tersedia.'));
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(img, -img.width / 2, -img.height / 2);
        resolve(canvas.toDataURL('image/jpeg', 0.9));
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Gagal memproses gambar untuk diputar.'));
    img.src = dataUrl;
  });
}

function getStatusBadge(status: ReceivedPhonePhoto['status']) {
  if (status === 'processed') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
        <CheckCircle2 className="w-3 h-3" />
        Selesai Dikoreksi
      </span>
    );
  }
  if (status === 'processing') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">
        <Loader2 className="w-3 h-3 animate-spin" />
        Sedang Dikoreksi
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
        <AlertCircle className="w-3 h-3" />
        Perlu Cek Ulang
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
      <Clock className="w-3 h-3" />
      Dalam Antrean
    </span>
  );
}

export const ReceivePhonePhotoModal: React.FC = () => {
  const { showToast } = useApp();
  const {
    roomCode,
    expiresAt,
    status,
    isOnlineConnected,
    qrDataUrl,
    scannerUrl,
    defaultTargetMode,
    setDefaultTargetMode,
    moduleLabel,
    errorMsg,
    uploads,
    incomingQueue,
    processingIds,
    isModalOpen,
    closeModal,
    createSession,
    endSession,
    refreshUploads,
    deleteUpload,
    updateLocalPhotoImage,
    routeToCorrectionModule,
  } = useMobilePhotoBridge();

  const [copied, setCopied] = useState<boolean>(false);
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isClosing, setIsClosing] = useState<boolean>(false);

  if (!isModalOpen) return null;

  const isCreating = status === 'creating';
  const remainingMin = expiresAt
    ? Math.max(0, Math.round((expiresAt - Date.now()) / 60000))
    : 60;

  const handleCopyCode = async () => {
    if (!roomCode) return;
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      showToast('Kode Disalin', `Kode ruang ${roomCode} berhasil disalin.`, 'success');
    } catch {
      showToast('Salin Manual', `Kode ruang Anda: ${roomCode}`, 'info');
    }
  };

  const handleDownload = (item: ReceivedPhonePhoto) => {
    const safeTitle = (item.title || 'dokumen')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40);
    const a = document.createElement('a');
    a.href = item.imageDataUrl;
    a.download = `simantri-${safeTitle || 'scan'}-${item.roomCode}.jpg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleRotate = async (item: ReceivedPhonePhoto) => {
    setRotatingId(item.id);
    try {
      const rotated = await rotateDataUrl90(item.imageDataUrl);
      updateLocalPhotoImage(item.id, rotated);
    } catch (err: any) {
      showToast('Gagal Memutar', err?.message || 'Tidak dapat memutar gambar.', 'error');
    } finally {
      setRotatingId(null);
    }
  };

  const handleDelete = async (item: ReceivedPhonePhoto) => {
    setDeletingId(item.id);
    const ok = await deleteUpload(item);
    setDeletingId(null);
    if (!ok) {
      showToast('Gagal Menghapus', 'Tidak dapat menghapus foto dari sesi.', 'error');
    }
  };

  const handleEndSession = async () => {
    setIsClosing(true);
    try {
      await endSession();
    } finally {
      setIsClosing(false);
    }
  };

  const modeOptions: Array<{ id: MobilePhotoTargetMode; label: string; desc: string }> = [
    { id: 'ljk', label: 'Koreksi LJK ASAS', desc: 'Auto-masuk ke LJK Studio' },
    { id: 'vision', label: 'AI Vision Massal', desc: 'Auto-masuk ke Koreksi Massal' },
    { id: 'auto', label: 'Pilih Saat Masuk', desc: 'Tanyakan modul tujuan' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-3 sm:p-5 overflow-y-auto"
      onClick={closeModal}
    >
      <div
        className="w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 bg-gradient-to-r from-indigo-600 to-slate-900 text-white shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold leading-tight truncate">
                Terima Foto dari HP
              </h2>
              <p className="text-xs text-indigo-100 truncate">
                Sesi persisten real-time • tetap aktif walau jendela ini disembunyikan
                {moduleLabel ? ` • ${moduleLabel}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="p-2 rounded-xl hover:bg-white/15 transition-colors cursor-pointer shrink-0"
            aria-label="Sembunyikan jendela (sesi tetap aktif)"
            title="Sembunyikan (Sesi tetap aktif di latar belakang)"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-slate-50/70">
          {/* Mode Selector */}
          <div className="rounded-2xl bg-white border border-slate-200 p-3.5 shadow-2xs space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Tujuan Otomatis Saat Foto Masuk
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {modeOptions.map((opt) => {
                const active = defaultTargetMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDefaultTargetMode(opt.id)}
                    className={`flex flex-col items-start px-3 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                      active
                        ? 'bg-indigo-50 border-indigo-400 text-indigo-900 shadow-2xs'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="text-xs font-extrabold">{opt.label}</span>
                    <span className="text-[10.5px] text-slate-500">{opt.desc}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Room Code + QR Card */}
          <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-4 items-center rounded-2xl bg-white border border-slate-200 p-4 sm:p-5 shadow-2xs">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Kode Ruang Sesi Laptop
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    isOnlineConnected
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border border-rose-200'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isOnlineConnected ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'
                    }`}
                  />
                  {isOnlineConnected ? 'Terhubung Real-Time' : 'Offline — Auto-Reconnect'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {isCreating ? (
                  <div className="flex items-center gap-2 text-slate-600 font-semibold text-sm py-2">
                    <Loader2 className="w-5 h-5 animate-spin text-indigo-600" />
                    <span>Membuat kode ruang...</span>
                  </div>
                ) : (
                  <div className="px-5 py-2.5 rounded-xl bg-indigo-50 border-2 border-indigo-200 font-mono text-2xl sm:text-3xl font-black tracking-[0.22em] text-indigo-900 select-all">
                    {roomCode || '------'}
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleCopyCode}
                  disabled={!roomCode || isCreating}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer"
                >
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{copied ? 'Disalin' : 'Salin Kode'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void createSession({ targetMode: defaultTargetMode })}
                  disabled={isCreating}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${isCreating ? 'animate-spin' : ''}`} />
                  <span>Sesi Baru</span>
                </button>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Pindai QR di samping lewat kamera HP (langsung membuka halaman pemindai) atau ketik
                kode ruang di aplikasi Android SiMantri. Foto yang dikirim langsung tampil &amp;
                otomatis masuk ke antrean koreksi AI tanpa refresh.
              </p>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" />
                  <span>
                    {processingIds.length > 0 || incomingQueue.length > 0
                      ? `${processingIds.length} sedang dikoreksi • ${incomingQueue.length} dalam antrean`
                      : 'Menunggu foto masuk otomatis...'}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  <span>Berlaku ~{remainingMin} menit</span>
                </span>
                {scannerUrl && (
                  <a
                    href={scannerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-indigo-600 hover:underline font-bold"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Buka Link Scanner</span>
                  </a>
                )}
              </div>
            </div>

            {qrDataUrl && (
              <div className="flex flex-col items-center justify-center p-2.5 rounded-xl bg-slate-50 border border-slate-200 mx-auto md:mx-0">
                <img
                  src={qrDataUrl}
                  alt={`QR Code ${roomCode}`}
                  className="w-36 h-36 rounded-lg bg-white"
                />
                <span className="mt-1.5 text-[10px] font-bold text-slate-500 tracking-wider">
                  PINDAI DARI HP
                </span>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Received Photos List */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-800">
                Foto Diterima ({uploads.length})
              </h3>
              {roomCode && (
                <button
                  type="button"
                  onClick={() => void refreshUploads(roomCode)}
                  className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Sinkronkan Ulang</span>
                </button>
              )}
            </div>

            {uploads.length === 0 ? (
              <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-white py-12 px-4 text-center">
                <Smartphone className="w-9 h-9 text-slate-300 mx-auto mb-2.5" />
                <p className="text-sm font-bold text-slate-600">
                  Belum ada foto masuk di sesi ini
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  Foto dari HP akan langsung diarahkan ke modul koreksi tanpa perlu menekan F5.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {uploads.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-xs flex flex-col"
                  >
                    <div className="relative aspect-[4/3] bg-slate-900/5 flex items-center justify-center overflow-hidden">
                      <img
                        src={item.imageDataUrl}
                        alt={item.title}
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <div className="p-3.5 space-y-2.5 flex-1 flex flex-col">
                      <div className="space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <h4 className="text-sm font-extrabold text-slate-900 line-clamp-1">
                            {item.title}
                          </h4>
                          {getStatusBadge(item.status)}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 font-medium">
                          <span className="inline-flex items-center gap-1">
                            <User className="w-3 h-3 text-slate-400" />
                            <span>{item.teacherName}</span>
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3 text-slate-400" />
                            <span>{formatWibTime(item.uploadedAt || item.receivedAt)}</span>
                          </span>
                        </div>
                      </div>

                      <div className="mt-auto pt-2 border-t border-slate-100 grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => routeToCorrectionModule('ljk', item)}
                          className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition-colors cursor-pointer"
                        >
                          <ScanLine className="w-3.5 h-3.5" />
                          <span>LJK ASAS</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => routeToCorrectionModule('vision', item)}
                          className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold transition-colors cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>AI Vision</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownload(item)}
                          className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold transition-colors cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Unduh JPG</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRotate(item)}
                          disabled={rotatingId === item.id}
                          className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <RotateCw
                            className={`w-3.5 h-3.5 ${rotatingId === item.id ? 'animate-spin' : ''}`}
                          />
                          <span>Putar 90°</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(item)}
                          disabled={deletingId === item.id}
                          className="col-span-2 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{deletingId === item.id ? 'Menghapus...' : 'Hapus'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 bg-white border-t border-slate-200 shrink-0">
          <button
            type="button"
            onClick={handleEndSession}
            disabled={isClosing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{isClosing ? 'Mengakhiri Sesi...' : 'Akhiri Sesi & Bersihkan'}</span>
          </button>
          <button
            type="button"
            onClick={closeModal}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            Sembunyikan (Tetap Aktif)
          </button>
        </div>
      </div>
    </div>
  );
};
