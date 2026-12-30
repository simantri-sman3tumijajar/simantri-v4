import React, { useState, useEffect, useCallback, useRef } from 'react';
import QRCode from 'qrcode';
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
} from 'lucide-react';
import { useApp } from '../context/AppContext';

export interface ReceivedPhonePhoto {
  id: string;
  roomCode: string;
  teacherId: string;
  teacherName: string;
  title: string;
  imageDataUrl: string;
  uploadedAt: number;
  receivedAt: number;
  expiresAt: number;
}

interface ReceivePhonePhotoModalProps {
  isOpen: boolean;
  onClose: () => void;
  moduleLabel?: string;
  onUsePhoto?: (imageDataUrl: string, meta: ReceivedPhonePhoto) => void;
}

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
        const out = canvas.toDataURL('image/jpeg', 0.9);
        resolve(out);
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Gagal memproses gambar untuk diputar.'));
    img.src = dataUrl;
  });
}

export const ReceivePhonePhotoModal: React.FC<ReceivePhonePhotoModalProps> = ({
  isOpen,
  onClose,
  moduleLabel,
  onUsePhoto,
}) => {
  const { currentUser, showToast } = useApp();
  const [roomCode, setRoomCode] = useState<string>('');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const [uploads, setUploads] = useState<ReceivedPhonePhoto[]>([]);
  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [isClosing, setIsClosing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [rotatedImages, setRotatedImages] = useState<Record<string, string>>({});
  const activeRoomRef = useRef<string>('');
  const sseRef = useRef<EventSource | null>(null);

  const fetchUploads = useCallback(async (code: string) => {
    if (!code) return;
    try {
      const res = await fetch(
        `/api/mobile-sync/session/${encodeURIComponent(code)}?_t=${Date.now()}`,
        {
          cache: 'no-store',
          headers: { Accept: 'application/json' },
        }
      );
      if (res.status === 404) {
        setErrorMsg('Sesi ruang sudah berakhir. Klik "Sesi Baru" untuk membuat kode baru.');
        return;
      }
      const json = await res.json().catch(() => null);
      if (res.ok && json && (json.ok || json.success) && Array.isArray(json.uploads)) {
        setUploads(json.uploads);
        if (json.expiresAt) setExpiresAt(Number(json.expiresAt));
        setErrorMsg('');
      }
    } catch {
      // Transient network hiccup; polling/SSE will retry calmly
    }
  }, []);

  const createSession = useCallback(async () => {
    setIsCreating(true);
    setErrorMsg('');
    setUploads([]);
    setRotatedImages({});
    try {
      const res = await fetch('/api/mobile-sync/session', {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          teacherId: currentUser?.id || '',
          module: moduleLabel || 'general',
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json || !(json.ok || json.success) || !json.roomCode) {
        throw new Error(json?.message || `Server merespons HTTP ${res.status}`);
      }
      const nextCode = String(json.roomCode).toUpperCase();
      setRoomCode(nextCode);
      activeRoomRef.current = nextCode;
      setExpiresAt(Number(json.expiresAt) || Date.now() + 60 * 60 * 1000);
      try {
        const qr = await QRCode.toDataURL(nextCode, {
          width: 220,
          margin: 1,
          color: { dark: '#0f172a', light: '#ffffff' },
        });
        setQrDataUrl(qr);
      } catch {
        setQrDataUrl('');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal membuat sesi penerimaan foto.');
    } finally {
      setIsCreating(false);
    }
  }, [currentUser?.id, moduleLabel]);

  // Initialize session when modal opens
  useEffect(() => {
    if (!isOpen) return;
    if (!activeRoomRef.current) {
      createSession();
    } else {
      fetchUploads(activeRoomRef.current);
    }
  }, [isOpen, createSession, fetchUploads]);

  // Real-time SSE listener + lightweight 3s polling fallback while open
  useEffect(() => {
    if (!isOpen || !roomCode) return;

    fetchUploads(roomCode);

    try {
      if (sseRef.current) {
        sseRef.current.close();
        sseRef.current = null;
      }
      const es = new EventSource(
        `/api/state/stream?since_ms=${Date.now()}&device_id=receive_photo_modal`
      );
      sseRef.current = es;
      es.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (
            data?.type === 'mobile_sync_uploaded' &&
            String(data?.roomCode || data?.entityId || '').toUpperCase() === roomCode
          ) {
            fetchUploads(roomCode);
          }
        } catch {}
      };
    } catch {}

    const pollId = window.setInterval(() => {
      fetchUploads(roomCode);
    }, 3000);

    return () => {
      window.clearInterval(pollId);
      if (sseRef.current) {
        sseRef.current.close();
        sseRef.current = null;
      }
    };
  }, [isOpen, roomCode, fetchUploads]);

  if (!isOpen) return null;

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
    const src = rotatedImages[item.id] || item.imageDataUrl;
    const safeTitle = (item.title || 'dokumen')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40);
    const a = document.createElement('a');
    a.href = src;
    a.download = `simantri-${safeTitle || 'scan'}-${item.roomCode}.jpg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleRotate = async (item: ReceivedPhonePhoto) => {
    setRotatingId(item.id);
    try {
      const currentSrc = rotatedImages[item.id] || item.imageDataUrl;
      const rotated = await rotateDataUrl90(currentSrc);
      setRotatedImages((prev) => ({ ...prev, [item.id]: rotated }));
    } catch (err: any) {
      showToast('Gagal Memutar', err?.message || 'Tidak dapat memutar gambar.', 'error');
    } finally {
      setRotatingId(null);
    }
  };

  const handleDeleteUpload = async (item: ReceivedPhonePhoto) => {
    setDeletingId(item.id);
    try {
      const res = await fetch(
        `/api/mobile-sync/session/${encodeURIComponent(item.roomCode)}/uploads/${encodeURIComponent(item.id)}`,
        {
          method: 'DELETE',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
        }
      );
      if (res.ok) {
        setUploads((prev) => prev.filter((u) => u.id !== item.id));
        setRotatedImages((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
      } else {
        showToast('Gagal Menghapus', 'Tidak dapat menghapus foto dari sesi.', 'error');
      }
    } catch {
      showToast('Gagal Menghapus', 'Koneksi terputus saat menghapus foto.', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const handleUse = (item: ReceivedPhonePhoto) => {
    const src = rotatedImages[item.id] || item.imageDataUrl;
    if (onUsePhoto) {
      onUsePhoto(src, { ...item, imageDataUrl: src });
      showToast('Foto Digunakan', `"${item.title}" siap digunakan di modul ini.`, 'success');
      onClose();
    } else {
      handleDownload(item);
      showToast(
        'Foto Diunduh',
        `"${item.title}" diunduh ke komputer agar siap diunggah ke modul yang diinginkan.`,
        'info'
      );
    }
  };

  const handleCloseSession = async () => {
    const code = activeRoomRef.current;
    setIsClosing(true);
    try {
      if (code) {
        await fetch(`/api/mobile-sync/session/${encodeURIComponent(code)}`, {
          method: 'DELETE',
          cache: 'no-store',
        });
      }
    } catch {}
    activeRoomRef.current = '';
    setRoomCode('');
    setQrDataUrl('');
    setUploads([]);
    setRotatedImages({});
    setIsClosing(false);
    onClose();
  };

  const remainingMin = expiresAt
    ? Math.max(0, Math.round((expiresAt - Date.now()) / 60000))
    : 60;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-3 sm:p-5 overflow-y-auto"
      onClick={onClose}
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
                Pindai dokumen / lembar jawaban dari Aplikasi Android SiMantri v2.1.0
                {moduleLabel ? ` • ${moduleLabel}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-white/15 transition-colors cursor-pointer shrink-0"
            aria-label="Tutup jendela"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-slate-50/70">
          {/* Room Code + QR Card */}
          <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-4 items-center rounded-2xl bg-white border border-slate-200 p-4 sm:p-5 shadow-2xs">
            <div className="space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Kode Ruang Sesi Laptop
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
                  onClick={createSession}
                  disabled={isCreating}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${isCreating ? 'animate-spin' : ''}`} />
                  <span>Sesi Baru</span>
                </button>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Buka menu <strong>Pindai / Kirim Foto ke Laptop</strong> di aplikasi Android
                SiMantri, masukkan kode ruang di atas atau pindai QR di samping, lalu kirim foto.
              </p>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" />
                  <span>Menunggu foto masuk otomatis...</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  <span>Berlaku ~{remainingMin} menit</span>
                </span>
              </div>
            </div>

            {qrDataUrl && (
              <div className="flex flex-col items-center justify-center p-2.5 rounded-xl bg-slate-50 border border-slate-200 mx-auto md:mx-0">
                <img
                  src={qrDataUrl}
                  alt={`QR Code ${roomCode}`}
                  className="w-32 h-32 rounded-lg bg-white"
                />
                <span className="mt-1.5 text-[10px] font-bold text-slate-500 tracking-wider">
                  PINDAI KODE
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
                  onClick={() => fetchUploads(roomCode)}
                  className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Periksa Ulang</span>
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
                  Foto yang dikirim dari HP Android akan langsung tampil di sini secara otomatis.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {uploads.map((item) => {
                  const previewSrc = rotatedImages[item.id] || item.imageDataUrl;
                  return (
                    <div
                      key={item.id}
                      className="rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-xs flex flex-col"
                    >
                      <div className="relative aspect-[4/3] bg-slate-900/5 flex items-center justify-center overflow-hidden">
                        <img
                          src={previewSrc}
                          alt={item.title}
                          className="w-full h-full object-contain"
                        />
                      </div>
                      <div className="p-3.5 space-y-2.5 flex-1 flex flex-col">
                        <div>
                          <h4 className="text-sm font-extrabold text-slate-900 line-clamp-1">
                            {item.title}
                          </h4>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 font-medium">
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
                            onClick={() => handleUse(item)}
                            className="col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{onUsePhoto ? 'Gunakan di Modul Ini' : 'Pakai / Unduh JPG'}</span>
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
                            onClick={() => handleDeleteUpload(item)}
                            disabled={deletingId === item.id}
                            className="col-span-2 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{deletingId === item.id ? 'Menghapus...' : 'Hapus'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 bg-white border-t border-slate-200 shrink-0">
          <button
            type="button"
            onClick={handleCloseSession}
            disabled={isClosing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{isClosing ? 'Menutup Sesi...' : 'Tutup Sesi & Hapus Sementara'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            Sembunyikan (Tetap Aktif)
          </button>
        </div>
      </div>
    </div>
  );
};
