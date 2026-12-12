import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Zap,
  ZapOff,
  ZoomIn,
  Focus,
  RefreshCw,
  Upload,
  X,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Trash2,
  Plus,
  Loader2,
  Eye,
  ScanLine,
  Sun,
  ShieldCheck,
} from 'lucide-react';
import {
  ASAS_DEFAULT_ROI,
  ASTS_DEFAULT_ROI,
  FrameQualityMetrics,
  NormalizedRoi,
  ProcessedVisionCapture,
  VisionScanMode,
  analyzeVideoFrameQuality,
  processVisionCapture,
  resetFrameStabilitySensor,
  validateJpegBase64DataUrl,
  validateVideoElementReady,
} from '../utils/visionPreprocessor';
import { useDeviceDetector } from '../hooks/useDeviceDetector';

export interface SmartVisionCapturePage {
  id: string;
  originalDataUrl: string;
  optimizedDataUrl: string;
  roiImageBase64: string;
  fullFrameBase64: string;
  metrics: FrameQualityMetrics;
  width: number;
  height: number;
}

export interface SmartVisionSubmitPayload {
  mode: VisionScanMode;
  pages: SmartVisionCapturePage[];
  sendOriginalAndOptimized: boolean;
}

interface SmartVisionScannerProps {
  isOpen: boolean;
  mode: VisionScanMode;
  studentName?: string;
  subjectName?: string;
  questionCount?: number;
  onConfirmCapture: (payload: SmartVisionSubmitPayload) => void;
  onClose: () => void;
}

const ZOOM_PRESETS = [1, 1.5, 2, 2.5];

export const SmartVisionScanner: React.FC<SmartVisionScannerProps> = ({
  isOpen,
  mode,
  studentName,
  subjectName,
  questionCount = 40,
  onConfirmCapture,
  onClose,
}) => {
  const { capabilities } = useDeviceDetector();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const roiBoxRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const qualityTimerRef = useRef<number | null>(null);
  const stableFrameStreakRef = useRef<number>(0);
  const autoCaptureCooldownRef = useRef<number>(0);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [cameraStatus, setCameraStatus] = useState<'starting' | 'active' | 'error'>('starting');
  const [cameraError, setCameraError] = useState<string>('');
  const [captureNotice, setCaptureNotice] = useState<string>('');

  // Hardware capability states
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [hwZoomRange, setHwZoomRange] = useState<{ min: number; max: number; step: number } | null>(null);
  const [zoomValue, setZoomValue] = useState<number>(1);
  const [tapFocusPoint, setTapFocusPoint] = useState<{ x: number; y: number } | null>(null);
  const [refocusing, setRefocusing] = useState(false);

  // Real-time Quality Sensor state
  const [quality, setQuality] = useState<FrameQualityMetrics>({
    brightness: 125,
    sharpness: 0,
    motionDiff: 99,
    isStable: false,
    isLowLight: false,
    isBlurry: true,
    isReadyToCapture: false,
    lightWarning: null,
    focusLabel: 'Menyiapkan kamera...',
  });
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState(mode === 'ASAS');
  const [autoCaptureProgress, setAutoCaptureProgress] = useState(0);
  const [isProcessingFrame, setIsProcessingFrame] = useState(false);
  const [flashShutterEffect, setFlashShutterEffect] = useState(false);

  // Captured pages + options
  const [capturedPages, setCapturedPages] = useState<SmartVisionCapturePage[]>([]);
  const [previewTab, setPreviewTab] = useState<'optimized' | 'original'>('optimized');
  const [sendOriginalAndOptimized, setSendOriginalAndOptimized] = useState<boolean>(true);
  const [asasRoiPreset, setAsasRoiPreset] = useState<'bottom' | 'wide'>('bottom');
  const [applyCropOnGallery, setApplyCropOnGallery] = useState<boolean>(false);

  const activeRoi: NormalizedRoi = useMemo(() => {
    if (mode === 'ASTS') return ASTS_DEFAULT_ROI;
    return asasRoiPreset === 'bottom'
      ? ASAS_DEFAULT_ROI
      : { x: 0.03, y: 0.34, w: 0.94, h: 0.36 };
  }, [mode, asasRoiPreset]);

  const stopCameraTracks = useCallback(() => {
    if (qualityTimerRef.current !== null) {
      window.clearInterval(qualityTimerRef.current);
      qualityTimerRef.current = null;
    }
    resetFrameStabilitySensor();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
    setHwZoomRange(null);
    stableFrameStreakRef.current = 0;
    setAutoCaptureProgress(0);
  }, []);

  const syncTrackCapabilities = useCallback((stream: MediaStream) => {
    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) return;

    try {
      const caps: any = typeof videoTrack.getCapabilities === 'function' ? videoTrack.getCapabilities() : {};
      setTorchSupported(Boolean(caps?.torch));

      if (caps?.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > caps.zoom.min) {
        setHwZoomRange({
          min: Math.max(1, Number(caps.zoom.min || 1)),
          max: Math.min(4, Number(caps.zoom.max || 2.5)),
          step: Number(caps.zoom.step || 0.1),
        });
      } else {
        setHwZoomRange(null);
      }

      // Aktifkan autofocus kontinu jika perangkat mendukung
      const focusModes: string[] = Array.isArray(caps?.focusMode) ? caps.focusMode : [];
      if (focusModes.includes('continuous') && typeof videoTrack.applyConstraints === 'function') {
        videoTrack
          .applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] })
          .catch(() => {});
      }
    } catch {
      // Safe fallback when browser hides hardware capabilities
    }
  }, []);

  const startCameraStream = useCallback(async () => {
    if (!isOpen || !capabilities.allowDirectCameraScan) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraStatus('error');
      setCameraError(
        'Browser atau perangkat ini tidak mendukung akses kamera WebRTC langsung. Gunakan tombol Unggah Foto / Galeri di bawah.'
      );
      return;
    }

    stopCameraTracks();
    setCameraStatus('starting');
    setCameraError('');

    try {
      const videoConstraints: MediaTrackConstraints = activeDeviceId
        ? {
            deviceId: { exact: activeDeviceId },
            width: { ideal: 1920, min: 1280 },
            height: { ideal: 1080, min: 720 },
          }
        : {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920, min: 1280 },
            height: { ideal: 1080, min: 720 },
          };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
      } catch {
        // Fallback constraints untuk kamera laptop / Android yang tidak menerima min 1280x720
        stream = await navigator.mediaDevices.getUserMedia({
          video: activeDeviceId
            ? { deviceId: { exact: activeDeviceId } }
            : { facingMode: { ideal: facingMode } },
          audio: false,
        });
      }

      streamRef.current = stream;
      syncTrackCapabilities(stream);

      if (navigator.mediaDevices.enumerateDevices) {
        navigator.mediaDevices
          .enumerateDevices()
          .then((devs) => {
            const vids = devs.filter((d) => d.kind === 'videoinput');
            setVideoDevices(vids);
          })
          .catch(() => {});
      }

      setCameraStatus('active');
      window.setTimeout(() => {
        if (videoRef.current && streamRef.current === stream) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch (err: any) {
      setCameraStatus('error');
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(
          'Izin akses kamera ditolak. Izinkan kamera di pengaturan browser atau unggah foto lembar jawaban dari Galeri.'
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setCameraError(
          'Perangkat kamera tidak ditemukan. Anda tetap dapat mengunggah foto dari penyimpanan atau kamera sistem.'
        );
      } else {
        setCameraError(
          'Kamera sedang digunakan aplikasi lain atau tidak merespons. Coba tutup aplikasi lain atau unggah dari Galeri.'
        );
      }
    }
  }, [isOpen, capabilities.allowDirectCameraScan, activeDeviceId, facingMode, stopCameraTracks, syncTrackCapabilities]);

  // Lifecycle management & guaranteed cleanup
  useEffect(() => {
    if (!isOpen || !capabilities.allowDirectCameraScan) {
      stopCameraTracks();
      return;
    }
    setCapturedPages([]);
    setZoomValue(1);
    setAutoCaptureEnabled(mode === 'ASAS');
    startCameraStream();

    return () => {
      stopCameraTracks();
    };
  }, [isOpen, mode, capabilities.allowDirectCameraScan, startCameraStream, stopCameraTracks]);

  // Toggle Torch / Flash
  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const nextState = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: nextState } as any] });
      setTorchOn(nextState);
    } catch {
      setTorchSupported(false);
    }
  };

  // Zoom Change (Hardware first, software fallback)
  const handleZoomChange = async (nextZoom: number) => {
    const clamped = Math.max(1, Math.min(2.5, Number(nextZoom.toFixed(2))));
    setZoomValue(clamped);
    const track = streamRef.current?.getVideoTracks()[0];
    if (track && hwZoomRange && typeof track.applyConstraints === 'function') {
      const targetHw = Math.max(hwZoomRange.min, Math.min(hwZoomRange.max, clamped));
      try {
        await track.applyConstraints({ advanced: [{ zoom: targetHw } as any] });
      } catch {}
    }
  };

  // Tap-to-Focus / Refocus
  const handleRefocus = async (normX = 0.5, normY = 0.5) => {
    setTapFocusPoint({ x: normX * 100, y: normY * 100 });
    setRefocusing(true);
    window.setTimeout(() => setTapFocusPoint(null), 950);

    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || typeof track.applyConstraints !== 'function') {
      window.setTimeout(() => setRefocusing(false), 350);
      return;
    }
    try {
      const caps: any = typeof track.getCapabilities === 'function' ? track.getCapabilities() : {};
      const focusModes: string[] = Array.isArray(caps?.focusMode) ? caps.focusMode : [];
      const adv: any = {};
      if (focusModes.includes('single-shot')) {
        adv.focusMode = 'single-shot';
      } else if (focusModes.includes('continuous')) {
        adv.focusMode = 'continuous';
      }
      if (caps?.pointsOfInterest) {
        adv.pointsOfInterest = [{ x: normX, y: normY }];
      }
      if (Object.keys(adv).length > 0) {
        await track.applyConstraints({ advanced: [adv] });
      }
      if (focusModes.includes('continuous') && adv.focusMode === 'single-shot') {
        window.setTimeout(() => {
          track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] }).catch(() => {});
        }, 700);
      }
    } catch {}
    window.setTimeout(() => setRefocusing(false), 400);
  };

  const handleSwitchCamera = () => {
    if (videoDevices.length > 1) {
      const currentIdx = videoDevices.findIndex((d) => d.deviceId === activeDeviceId);
      const nextIdx = (currentIdx + 1) % videoDevices.length;
      setActiveDeviceId(videoDevices[nextIdx].deviceId);
    } else {
      setActiveDeviceId(null);
      setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
    }
  };

  // Capture current video frame with Smart 5x10 ROI Crop & 2048px High-Res Export
  const handleCaptureFrame = useCallback(async (triggerSource: 'auto' | 'manual' = 'manual') => {
    const video = videoRef.current;
    if (isProcessingFrame) return;

    if (!validateVideoElementReady(video)) {
      setCaptureNotice('Kamera sedang bersiap, tunggu 1 detik...');
      window.setTimeout(() => {
        setCaptureNotice((prev) =>
          prev === 'Kamera sedang bersiap, tunggu 1 detik...' ? '' : prev
        );
      }, 2500);
      return;
    }

    setCaptureNotice('');
    setIsProcessingFrame(true);
    setFlashShutterEffect(true);
    window.setTimeout(() => setFlashShutterEffect(false), 180);

    try {
      const softwareDigitalZoom = hwZoomRange ? 1 : zoomValue;
      const processed: ProcessedVisionCapture = await processVisionCapture(video!, {
        mode,
        roi: activeRoi,
        roiElement: roiBoxRef.current,
        applyRoiCrop: true,
        safetyPaddingRatio: 0.09,
        maxDimension: 2048,
        jpegQuality: 0.94,
        digitalZoom: softwareDigitalZoom,
      });

      if (!validateJpegBase64DataUrl(processed.roiImageBase64, 1000)) {
        throw new Error('Hasil potongan gambar terlalu kecil atau kosong. Coba potret ulang.');
      }

      const pageItem: SmartVisionCapturePage = {
        id: `cap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        originalDataUrl: processed.originalDataUrl,
        optimizedDataUrl: processed.optimizedDataUrl,
        roiImageBase64: processed.roiImageBase64,
        fullFrameBase64: processed.fullFrameBase64,
        metrics: processed.metrics,
        width: processed.width,
        height: processed.height,
      };

      stableFrameStreakRef.current = 0;
      setAutoCaptureProgress(0);
      autoCaptureCooldownRef.current = Date.now() + 2600;

      if (mode === 'ASAS') {
        setCapturedPages([pageItem]);
        if (triggerSource === 'auto') {
          stopCameraTracks();
          onConfirmCapture({
            mode: 'ASAS',
            pages: [pageItem],
            sendOriginalAndOptimized,
          });
          return;
        }
      } else {
        setCapturedPages((prev) => [...prev, pageItem]);
      }
    } catch (err: any) {
      setCaptureNotice(err?.message || 'Gagal memproses tangkapan kamera.');
    } finally {
      setIsProcessingFrame(false);
    }
  }, [
    activeRoi,
    hwZoomRange,
    isProcessingFrame,
    mode,
    onConfirmCapture,
    sendOriginalAndOptimized,
    stopCameraTracks,
    zoomValue,
  ]);

  // Real-time Brightness-Agnostic Clarity & Stability Loop (0.6s stable trigger = 4 x 150ms)
  useEffect(() => {
    if (!isOpen || cameraStatus !== 'active') return;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!validateVideoElementReady(video)) return;

      const metrics = analyzeVideoFrameQuality(video!, activeRoi, roiBoxRef.current);
      setQuality(metrics);

      const canAutoSnap =
        autoCaptureEnabled &&
        !isProcessingFrame &&
        Date.now() > autoCaptureCooldownRef.current &&
        (mode === 'ASTS' || capturedPages.length === 0);

      if (canAutoSnap && metrics.isReadyToCapture) {
        stableFrameStreakRef.current += 1;
        const pct = Math.min(100, Math.round((stableFrameStreakRef.current / 4) * 100));
        setAutoCaptureProgress(pct);
        if (stableFrameStreakRef.current >= 4) {
          handleCaptureFrame('auto');
        }
      } else {
        stableFrameStreakRef.current = 0;
        setAutoCaptureProgress(0);
      }
    }, 150);

    qualityTimerRef.current = timer;
    return () => {
      window.clearInterval(timer);
      qualityTimerRef.current = null;
    };
  }, [
    isOpen,
    cameraStatus,
    activeRoi,
    autoCaptureEnabled,
    isProcessingFrame,
    mode,
    capturedPages.length,
    handleCaptureFrame,
  ]);

  // Gallery / File Upload Fallback
  const handleGalleryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setIsProcessingFrame(true);
    try {
      const processedPages: SmartVisionCapturePage[] = [];
      for (const file of files) {
        const processed = await processVisionCapture(file, {
          mode,
          roi: activeRoi,
          applyRoiCrop: applyCropOnGallery,
          safetyPaddingRatio: 0.09,
          maxDimension: 2048,
          jpegQuality: 0.94,
        });
        processedPages.push({
          id: `gal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          originalDataUrl: processed.originalDataUrl,
          optimizedDataUrl: processed.optimizedDataUrl,
          roiImageBase64: processed.roiImageBase64,
          fullFrameBase64: processed.fullFrameBase64,
          metrics: processed.metrics,
          width: processed.width,
          height: processed.height,
        });
      }
      if (processedPages.length > 0) {
        if (mode === 'ASAS') {
          setCapturedPages([processedPages[0]]);
        } else {
          setCapturedPages((prev) => [...prev, ...processedPages]);
        }
      }
    } catch (err: any) {
      setCameraError('Gagal memproses file foto: ' + (err?.message || 'Format tidak didukung'));
    } finally {
      setIsProcessingFrame(false);
      e.target.value = '';
    }
  };

  const handleConfirm = () => {
    if (capturedPages.length === 0) return;
    stopCameraTracks();
    onConfirmCapture({
      mode,
      pages: capturedPages,
      sendOriginalAndOptimized,
    });
  };

  if (!isOpen || !capabilities.allowDirectCameraScan) return null;

  const isAsas = mode === 'ASAS';
  const latestPage = capturedPages[capturedPages.length - 1] || null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex justify-center p-2 sm:p-4 overflow-y-auto overscroll-contain"
      role="dialog"
      aria-modal="true"
      aria-label={isAsas ? 'Scanner LJK ASAS WebRTC' : 'Scanner Lembar Esai ASTS WebRTC'}
    >
      <div className="w-full max-w-5xl bg-slate-900 text-white rounded-3xl border border-slate-700/80 shadow-2xl overflow-hidden flex flex-col my-auto max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)]">
        {/* Header Bar */}
        <div className="px-4 sm:px-5 py-3 bg-slate-950 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isAsas ? 'bg-sky-600 text-white' : 'bg-indigo-600 text-white'
              }`}
            >
              <ScanLine className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-xs sm:text-sm font-extrabold text-white">
                  {isAsas
                    ? `Kamera AI Vision — Scan Blok Jawaban LJK ASAS (${questionCount} Soal)`
                    : 'Kamera AI Vision — Scan Lembar Uraian / Esai ASTS'}
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  WebRTC HD
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {studentName ? `Siswa: ${studentName}` : 'Pilih siswa setelah/sebelum pindai'}
                {subjectName ? ` • ${subjectName}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              stopCameraTracks();
              onClose();
            }}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer shrink-0"
            aria-label="Tutup kamera"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Main Scrollable Workspace */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left 7 Cols: Live Camera Viewfinder with Adaptive ROI Overlay */}
          <div className="lg:col-span-7 space-y-3 min-w-0">
            {/* Real-Time Clarity & Stability Sensor Strip (Brightness-Agnostic) */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-slate-950/90 border border-slate-800 text-[11px]">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-extrabold border ${
                    quality.isReadyToCapture
                      ? 'bg-emerald-500/25 text-emerald-300 border-emerald-400/60'
                      : quality.isBlurry
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        : 'bg-sky-500/20 text-sky-300 border-sky-400/40'
                  }`}
                >
                  {quality.isReadyToCapture ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-300" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{quality.focusLabel}</span>
                </span>

                <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                  Ketajaman: {quality.sharpness}% · Stabilitas: {quality.isStable ? 'OK' : 'Gerak'} · Cahaya: {Math.round((quality.brightness / 255) * 100)}%
                </span>
              </div>

              {quality.lightWarning && (
                <button
                  type="button"
                  onClick={torchSupported ? handleToggleTorch : undefined}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-800 text-amber-200 border border-amber-400/30 font-bold text-[10px] cursor-pointer"
                >
                  <Sun className="w-3.5 h-3.5 text-amber-300" />
                  <span>{quality.lightWarning}</span>
                </button>
              )}
            </div>

            {captureNotice && (
              <div className="px-3 py-2 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-200 text-xs font-bold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                <span>{captureNotice}</span>
              </div>
            )}

            {/* Video Container (Dynamic Portrait/Landscape Support — Never clips Kolom 1 or Kolom 5) */}
            <div className="relative w-full bg-black rounded-3xl overflow-hidden border-2 border-slate-700 shadow-2xl flex items-center justify-center min-h-[260px] sm:min-h-[360px]">
              {cameraStatus === 'starting' && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-slate-950/85 gap-2 text-xs text-slate-300">
                  <Loader2 className="w-7 h-7 animate-spin text-indigo-400" />
                  <span>Menginisialisasi kamera belakang HD (1080p)...</span>
                </div>
              )}

              {cameraStatus === 'error' ? (
                <div className="p-6 text-center space-y-3 max-w-md">
                  <Camera className="w-10 h-10 text-amber-400 mx-auto" />
                  <h4 className="text-sm font-bold text-white">Kamera Langsung Tidak Tersedia</h4>
                  <p className="text-xs text-slate-300 leading-relaxed">{cameraError}</p>
                  <div className="flex flex-wrap justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={startCameraStream}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-bold cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Coba Buka Kamera Lagi</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  className="relative w-full aspect-[4/3] sm:aspect-video max-h-[60dvh] flex items-center justify-center cursor-crosshair select-none overflow-hidden bg-black"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
                    handleRefocus(nx, ny);
                  }}
                >
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    className="w-full h-full object-cover transition-transform duration-150"
                    style={
                      !hwZoomRange && zoomValue > 1
                        ? { transform: `scale(${zoomValue})`, transformOrigin: 'center center' }
                        : undefined
                    }
                  />

                  {/* Adaptive ROI Overlay */}
                  <div className="absolute inset-0 pointer-events-none overflow-hidden">
                    {isAsas ? (
                      /* ASAS Mode: Bingkai 5x10 Aspek ~3.35:1 + Garis Patokan Atas + 4 Pemisah Kolom */
                      <div
                        ref={roiBoxRef}
                        className={`absolute left-[3%] w-[94%] aspect-[3.35/1] max-h-[74%] rounded-xl border-2 transition-colors duration-200 ${
                          quality.isReadyToCapture ? 'border-emerald-400' : 'border-sky-300/90'
                        }`}
                        style={{
                          top: asasRoiPreset === 'bottom' ? undefined : '50%',
                          bottom: asasRoiPreset === 'bottom' ? '10%' : undefined,
                          transform: asasRoiPreset === 'bottom' ? undefined : 'translateY(-50%)',
                          boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.72)',
                        }}
                      >
                        {/* Corner Markers */}
                        <span className="absolute -top-1.5 -left-1.5 w-4 h-4 border-t-4 border-l-4 border-emerald-300 rounded-tl-md" />
                        <span className="absolute -top-1.5 -right-1.5 w-4 h-4 border-t-4 border-r-4 border-emerald-300 rounded-tr-md" />
                        <span className="absolute -bottom-1.5 -left-1.5 w-4 h-4 border-b-4 border-l-4 border-emerald-300 rounded-bl-md" />
                        <span className="absolute -bottom-1.5 -right-1.5 w-4 h-4 border-b-4 border-r-4 border-emerald-300 rounded-br-md" />

                        {/* Garis Patokan Atas Kotak JAWABAN */}
                        <div className="absolute top-[9%] inset-x-1 border-t border-dashed border-amber-300/80 flex justify-center">
                          <span className="-mt-2.5 px-2 py-0.5 rounded bg-slate-950/80 text-amber-200 text-[9px] sm:text-[10px] font-bold tracking-tight whitespace-nowrap">
                            Sejajarkan garis atas kotak JAWABAN di sini
                          </span>
                        </div>

                        {/* 4 Garis Pemisah Vertikal Semi-Transparan untuk 5 Zona Kolom */}
                        <div className="absolute inset-0 grid grid-cols-5">
                          {[
                            '1-10',
                            '11-20',
                            '21-30',
                            '31-40',
                            '41-50',
                          ].map((rangeLabel, colIdx) => (
                            <div
                              key={rangeLabel}
                              className={`relative h-full flex items-end justify-center pb-1 ${
                                colIdx < 4 ? 'border-r border-emerald-300/35' : ''
                              }`}
                            >
                              <span className="px-1.5 py-0.5 rounded bg-slate-950/65 text-emerald-200/90 text-[9px] font-mono font-bold">
                                {rangeLabel}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      /* ASTS Mode: Bingkai Kertas A4/F4 Penuh dengan Panduan Sudut */
                      <div
                        ref={roiBoxRef}
                        className="absolute rounded-xl border border-indigo-300/70"
                        style={{
                          left: `${activeRoi.x * 100}%`,
                          top: `${activeRoi.y * 100}%`,
                          width: `${activeRoi.w * 100}%`,
                          height: `${activeRoi.h * 100}%`,
                          boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.48)',
                        }}
                      >
                        <span className="absolute -top-1 -left-1 w-6 h-6 border-t-4 border-l-4 border-indigo-400 rounded-tl-md" />
                        <span className="absolute -top-1 -right-1 w-6 h-6 border-t-4 border-r-4 border-indigo-400 rounded-tr-md" />
                        <span className="absolute -bottom-1 -left-1 w-6 h-6 border-b-4 border-l-4 border-indigo-400 rounded-bl-md" />
                        <span className="absolute -bottom-1 -right-1 w-6 h-6 border-b-4 border-r-4 border-indigo-400 rounded-br-md" />
                        <div className="absolute top-2 inset-x-0 flex justify-center">
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-950/80 border border-indigo-400/50 text-indigo-200 text-[10px] font-bold">
                            Posisikan seluruh lembar esai A4/F4 di dalam bingkai sudut
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Tap-to-focus animation ring */}
                  {tapFocusPoint && (
                    <div
                      className="absolute w-14 h-14 -ml-7 -mt-7 rounded-full border-2 border-emerald-400 pointer-events-none animate-ping"
                      style={{ left: `${tapFocusPoint.x}%`, top: `${tapFocusPoint.y}%` }}
                    />
                  )}

                  {/* Shutter flash feedback */}
                  {flashShutterEffect && (
                    <div className="absolute inset-0 bg-white/75 pointer-events-none z-30" />
                  )}

                  {/* Auto-Capture progress bar */}
                  {autoCaptureEnabled && autoCaptureProgress > 0 && (
                    <div className="absolute bottom-2 inset-x-4 z-20 bg-slate-950/85 rounded-full p-1 border border-emerald-400/50">
                      <div
                        className="h-1.5 rounded-full bg-emerald-400 transition-all duration-150"
                        style={{ width: `${autoCaptureProgress}%` }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Hardware Controls & Capture Action Bar */}
            <div className="p-3 rounded-2xl bg-slate-950/90 border border-slate-800 space-y-3">
              {/* Top Row: Torch, Refocus, Switch Camera, ASAS ROI size */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleToggleTorch}
                    disabled={!torchSupported || cameraStatus !== 'active'}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer disabled:opacity-40 ${
                      torchOn
                        ? 'bg-amber-500 text-slate-950 border-amber-400'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                    }`}
                    title={
                      torchSupported
                        ? 'Nyalakan/matikan lampu Flash perangkat'
                        : 'Flash tidak didukung kamera ini (tetap aman dengan optimasi cahaya AI)'
                    }
                  >
                    {torchOn ? <Zap className="w-3.5 h-3.5" /> : <ZapOff className="w-3.5 h-3.5" />}
                    <span>{torchOn ? 'Flash Aktif' : 'Flash'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleRefocus(0.5, isAsas ? 0.68 : 0.5)}
                    disabled={cameraStatus !== 'active'}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer disabled:opacity-40"
                    title="Ketuk layar kamera atau klik ini untuk memfokuskan lensa ulang"
                  >
                    <Focus className={`w-3.5 h-3.5 ${refocusing ? 'text-emerald-400 animate-spin' : ''}`} />
                    <span>Fokus Ulang</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
                    title="Ganti antara kamera belakang dan kamera depan"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Ganti Kamera</span>
                  </button>
                </div>

                {isAsas && (
                  <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setAsasRoiPreset('bottom')}
                      className={`px-2 py-1 rounded-lg font-bold cursor-pointer ${
                        asasRoiPreset === 'bottom'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      ROI Bawah LJK
                    </button>
                    <button
                      type="button"
                      onClick={() => setAsasRoiPreset('wide')}
                      className={`px-2 py-1 rounded-lg font-bold cursor-pointer ${
                        asasRoiPreset === 'wide'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      ROI Lebih Tinggi
                    </button>
                  </div>
                )}
              </div>

              {/* Middle Row: Zoom Slider & Quick Presets (1x - 2.5x) */}
              <div className="flex flex-wrap items-center gap-2.5 pt-1 border-t border-slate-800/80">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-300 shrink-0">
                  <ZoomIn className="w-3.5 h-3.5 text-sky-400" />
                  <span>Zoom {zoomValue.toFixed(1)}x</span>
                </span>
                <input
                  type="range"
                  min={1}
                  max={2.5}
                  step={0.1}
                  value={zoomValue}
                  onChange={(e) => handleZoomChange(Number(e.target.value))}
                  className="flex-1 min-w-[110px] accent-indigo-500 cursor-pointer"
                />
                <div className="flex items-center gap-1">
                  {ZOOM_PRESETS.map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => handleZoomChange(z)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer transition-colors ${
                        Math.abs(zoomValue - z) < 0.08
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                      }`}
                    >
                      {z}x
                    </button>
                  ))}
                </div>
              </div>

              {/* Bottom Row: Auto-Capture Toggle & Primary Capture Shutter */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-800/80">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoCaptureEnabled}
                    onChange={(e) => setAutoCaptureEnabled(e.target.checked)}
                    className="w-4 h-4 accent-emerald-500 rounded cursor-pointer"
                  />
                  <span>Auto-Capture saat Fokus Stabil</span>
                </label>

                <button
                  type="button"
                  onClick={() => handleCaptureFrame('manual')}
                  disabled={cameraStatus !== 'active' || isProcessingFrame}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black text-xs sm:text-sm shadow-lg shadow-emerald-600/30 cursor-pointer disabled:opacity-45 active:scale-95 transition-all"
                >
                  {isProcessingFrame ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Mengoptimalkan Gambar...</span>
                    </>
                  ) : (
                    <>
                      <Camera className="w-4 h-4" />
                      <span>
                        {isAsas
                          ? capturedPages.length > 0
                            ? 'Potret Ulang Area LJK'
                            : 'Ambil Gambar LJK'
                          : capturedPages.length > 0
                          ? `Tambah Halaman (#${capturedPages.length + 1})`
                          : 'Ambil Gambar Halaman 1'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Fallback Gallery / File Upload */}
            <div className="p-3 rounded-2xl bg-slate-950/70 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={applyCropOnGallery}
                  onChange={(e) => setApplyCropOnGallery(e.target.checked)}
                  className="w-3.5 h-3.5 accent-indigo-500 rounded cursor-pointer"
                />
                <span>Potong otomatis area ROI saat unggah dari Galeri</span>
              </label>

              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-xs font-bold cursor-pointer transition-colors">
                <Upload className="w-3.5 h-3.5" />
                <span>Unggah Foto dari Galeri / File</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple={!isAsas}
                  onChange={handleGalleryUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {/* Right 5 Cols: Pre-Processed Preview & Multi-Page Staging */}
          <div className="lg:col-span-5 space-y-3 min-w-0">
            <div className="p-4 rounded-3xl bg-slate-950/90 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-extrabold text-white flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-emerald-400" />
                    <span>
                      {isAsas
                        ? 'Hasil Crop ROI & Optimasi Cahaya LJK'
                        : `Antrean Lembar Esai (${capturedPages.length} Halaman)`}
                    </span>
                  </h4>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {isAsas
                      ? 'Hanya area blok jawaban bawah LJK yang dikirim agar akurasi pembacaan maksimal.'
                      : 'Potret semua halaman jawaban siswa sebelum dikirim dalam 1 batch analisis.'}
                  </p>
                </div>

                {capturedPages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCapturedPages([])}
                    className="px-2.5 py-1 rounded-lg bg-rose-950/70 hover:bg-rose-900 text-rose-300 border border-rose-800/60 text-[10px] font-bold cursor-pointer shrink-0"
                  >
                    Reset
                  </button>
                )}
              </div>

              {latestPage ? (
                <div className="space-y-3">
                  {/* Preview Mode Switcher: Optimized vs Original */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setPreviewTab('optimized')}
                        className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                          previewTab === 'optimized'
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Teroptimasi (AI Ready)
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewTab('original')}
                        className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                          previewTab === 'original'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Asli (Cropped)
                      </button>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400">
                      {latestPage.width}×{latestPage.height}px
                    </span>
                  </div>

                  {/* Active Preview Image */}
                  <div className="relative rounded-2xl overflow-hidden bg-black border border-slate-700 flex items-center justify-center max-h-64">
                    <img
                      src={
                        previewTab === 'optimized'
                          ? latestPage.optimizedDataUrl
                          : latestPage.originalDataUrl
                      }
                      alt="Pratinjau Hasil Crop & Optimasi"
                      className="max-h-64 w-auto object-contain"
                    />
                  </div>

                  {/* Captured Metrics Summary */}
                  <div className="flex flex-wrap items-center gap-2 text-[10px]">
                    <span
                      className={`px-2 py-0.5 rounded-md font-bold border ${
                        latestPage.metrics.isBlurry
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                          : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      }`}
                    >
                      Ketajaman: {latestPage.metrics.sharpness}%
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md font-bold border ${
                        latestPage.metrics.isLowLight
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                          : 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                      }`}
                    >
                      Pencahayaan: {Math.round((latestPage.metrics.brightness / 255) * 100)}%
                    </span>
                  </div>

                  {/* Multi-page ASTS Queue Thumbnails */}
                  {!isAsas && capturedPages.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-bold text-slate-300">
                        <span>Halaman Tertangkap ({capturedPages.length})</span>
                        <span className="text-[10px] text-slate-400">Klik tombol Ambil Gambar lagi untuk + halaman</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 max-h-36 overflow-y-auto p-1 bg-slate-900 rounded-xl border border-slate-800">
                        {capturedPages.map((pg, idx) => (
                          <div key={pg.id} className="relative rounded-lg overflow-hidden border border-slate-700 bg-black aspect-3/4">
                            <img
                              src={pg.optimizedDataUrl}
                              alt={`Hal ${idx + 1}`}
                              className="w-full h-full object-cover"
                            />
                            <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-slate-950/85 text-[9px] font-extrabold text-white">
                              Hal {idx + 1}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setCapturedPages((prev) => prev.filter((item) => item.id !== pg.id))
                              }
                              className="absolute top-1 right-1 p-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
                              title="Hapus halaman ini"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Option: Send Original + Optimized */}
                  <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-slate-900 border border-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={sendOriginalAndOptimized}
                      onChange={(e) => setSendOriginalAndOptimized(e.target.checked)}
                      className="w-4 h-4 mt-0.5 accent-indigo-500 rounded cursor-pointer shrink-0"
                    />
                    <div className="text-[11px] leading-relaxed">
                      <span className="font-bold text-slate-100 block">
                        Kirim Gambar Asli + Teroptimasi ke Gemini AI
                      </span>
                      <span className="text-slate-400">
                        Sangat direkomendasikan saat foto redup, berbayang, atau arsiran pensil sangat tipis agar AI memverifikasi silang keduanya.
                      </span>
                    </div>
                  </label>

                  {/* Final Confirm Action */}
                  <button
                    type="button"
                    onClick={handleConfirm}
                    className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-indigo-600 to-sky-600 hover:from-indigo-500 hover:to-sky-500 text-white font-black text-xs sm:text-sm shadow-lg shadow-indigo-600/30 flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-98"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>
                      {isAsas
                        ? 'Pindai Blok Jawaban LJK dengan Gemini Vision'
                        : `Analisis ${capturedPages.length} Halaman Esai dengan Gemini Vision`}
                    </span>
                  </button>
                </div>
              ) : (
                <div className="py-12 px-4 text-center rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 space-y-2">
                  <Eye className="w-8 h-8 text-slate-500 mx-auto" />
                  <p className="text-xs font-bold text-slate-300">Belum Ada Foto Diambil</p>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    {isAsas
                      ? 'Sejajarkan kotak jawaban A–E di bagian bawah LJK ke dalam kotak hijau, lalu tekan "Ambil Gambar LJK".'
                      : 'Arahkan kamera ke lembar esai siswa lalu tekan "Ambil Gambar Halaman 1". Anda dapat menambahkan beberapa halaman sebelum analisis.'}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
