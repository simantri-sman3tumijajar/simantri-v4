import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Aperture,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  FileText,
  Focus,
  KeyRound,
  Loader2,
  QrCode,
  RefreshCw,
  RotateCw,
  Save,
  ScanEye,
  ShieldAlert,
  Smartphone,
  Trash2,
  Unlink,
  Upload,
  UserCheck,
  Video,
  VideoOff,
  Zap,
  ZapOff,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useMobilePhotoBridge } from '../context/MobilePhotoBridgeContext';
import { useDeviceDetector } from '../hooks/useDeviceDetector';
import {
  LjkAsasFullVisionResult,
  canAccessLjkAsasCorrection,
  filterAssessmentsForLjkAsas,
  matchStudentFromLjkExtraction,
  normalizeLjkAsasTemplateConfig,
} from '../types/ljkAsas';
import { Assessment, Submission } from '../types';
import {
  buildCompactLjkSingleImageDataUrl,
  isPdfDataUrlOrFile,
  preprocessLjkAsasPhoto,
  resizeLjkReferenceDataUrl,
} from '../utils/ljkAsasVisionPreprocessor';
import { webrtcSession, WebRtcStatus, ScannerChannelStates } from '../utils/webrtcManager';
import {
  extractMasterKeyFromAssessment,
  formatScoreDisplay,
  gradePaperSequence,
  resolveExamMethod,
  sanitizeMasterKeySequence,
} from '../utils/unifiedGradeSync';
import { generateBloomDeepLearningCK, sanitizeCapaianKompetensi } from '../utils/capaianKompetensi';

interface LjkQueueItem {
  id: string;
  label: string;
  rawDataUrl: string;
  enhancedDataUrl: string;
  originalDataUrl: string;
  status: 'pending' | 'processing' | 'ready' | 'saved' | 'error';
  errorMsg?: string;
  usedModel?: string;
  result?: LjkAsasFullVisionResult;
  editedChoices: string[];
  selectedStudentId: string;
  matchedBy: 'nomor_peserta' | 'nama' | 'none';
  matchConfidence: number;
  savedAt?: string;
  bridgePhotoId?: string;
}

function choiceFromVisionItem(item?: {
  pilihan?: string | null;
  status?: string;
}): string {
  if (!item) return '-';
  if (item.status === 'RAGU' || item.pilihan === 'RAGU') return '?';
  if (item.status === 'DOUBLE' || item.pilihan === 'DOUBLE') return 'G';
  const ch = String(item.pilihan || '').trim().toUpperCase();
  if (['A', 'B', 'C', 'D', 'E'].includes(ch)) return ch;
  return '-';
}

export const LjkAsasScannerStudio: React.FC = () => {
  const {
    state,
    currentUser,
    saveAssessment,
    upsertUnifiedExamGradesBatch,
    showToast,
  } = useApp();
  const {
    incomingQueue: bridgeIncomingQueue,
    claimQueuedPhotos,
    markPhotoStatus,
    openModal: openBridgeModal,
    isSessionActive: isBridgeActive,
  } = useMobilePhotoBridge();
  const { isMobileOrTablet, isDesktop } = useDeviceDetector();
  const processedBridgeIdsRef = useRef<Set<string>>(new Set());

  const canAccess = canAccessLjkAsasCorrection(currentUser);

  const templateConfig = useMemo(
    () => normalizeLjkAsasTemplateConfig(state?.schoolInfo?.ljkAsasTemplateConfig, state?.schoolInfo),
    [state?.schoolInfo]
  );

  const eligibleAssessments = useMemo(
    () => filterAssessmentsForLjkAsas(state?.assessments || [], currentUser, state?.subjects),
    [state?.assessments, currentUser, state?.subjects]
  );

  const [selectedAssessmentId, setSelectedAssessmentId] = useState<string>('');
  const [selectedClassFilter, setSelectedClassFilter] = useState<string>('ALL');

  useEffect(() => {
    if (eligibleAssessments.length === 0) {
      setSelectedAssessmentId('');
      return;
    }
    if (!selectedAssessmentId || !eligibleAssessments.some((a) => a.id === selectedAssessmentId)) {
      setSelectedAssessmentId(eligibleAssessments[0].id);
    }
  }, [eligibleAssessments, selectedAssessmentId]);

  const activeAssessment: Assessment | null = useMemo(
    () => eligibleAssessments.find((a) => a.id === selectedAssessmentId) || null,
    [eligibleAssessments, selectedAssessmentId]
  );

  const activeSoalCount = useMemo(() => {
    const asmCount = Number(activeAssessment?.jumlahSoal || 0);
    if (asmCount >= 10 && asmCount <= 60) return asmCount;
    return templateConfig.jumlahSoal;
  }, [activeAssessment?.jumlahSoal, templateConfig.jumlahSoal]);

  const activeMasterKey = useMemo(
    () => extractMasterKeyFromAssessment(activeAssessment),
    [activeAssessment]
  );

  const [isEditingKey, setIsEditingKey] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const [isSavingKey, setIsSavingKey] = useState(false);

  useEffect(() => {
    setKeyDraft(activeMasterKey);
    setIsEditingKey(false);
  }, [activeMasterKey, selectedAssessmentId]);

  // Queue & Active Item State
  const [queue, setQueue] = useState<LjkQueueItem[]>([]);
  const [activeQueueId, setActiveQueueId] = useState<string | null>(null);
  const processingRef = useRef<boolean>(false);

  // Split-View Image Controls
  const [viewerZoom, setViewerZoom] = useState<number>(1);
  const [viewerRotation, setViewerRotation] = useState<number>(0);
  const [useEnhancedImage, setUseEnhancedImage] = useState<boolean>(false);
  const [answerFilterMode, setAnswerFilterMode] = useState<'ALL' | 'REVIEW'>('ALL');
  const [isSavingGrade, setIsSavingGrade] = useState<boolean>(false);

  // Desktop HP-to-Laptop WebRTC Bridge State
  const [bridgeStatus, setBridgeStatus] = useState<WebRtcStatus>(() => webrtcSession.getStatus());
  const [bridgeChannels, setBridgeChannels] = useState<ScannerChannelStates>(() => webrtcSession.getChannelStates());
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [bridgeUrl, setBridgeUrl] = useState<string>('');
  const [copiedUrl, setCopiedUrl] = useState<boolean>(false);

  // Mobile Direct Rear Camera State
  const [cameraOpen, setCameraOpen] = useState<boolean>(false);
  const [cameraStarting, setCameraStarting] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState<boolean>(false);
  const [torchOn, setTorchOn] = useState<boolean>(false);
  const [tapFocusPoint, setTapFocusPoint] = useState<{ x: number; y: number } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const activeItem = useMemo(
    () => queue.find((q) => q.id === activeQueueId) || queue[0] || null,
    [queue, activeQueueId]
  );

  // Students list sorted & optionally filtered by class
  const allStudents = useMemo(() => {
    const list = Array.isArray(state?.students) ? [...state.students] : [];
    return list.sort((a, b) => {
      const clsCmp = (a.kelas || '').localeCompare(b.kelas || '');
      if (clsCmp !== 0) return clsCmp;
      return (a.nama || '').localeCompare(b.nama || '');
    });
  }, [state?.students]);

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    allStudents.forEach((s) => {
      if (s.kelas) set.add(s.kelas);
    });
    return Array.from(set).sort();
  }, [allStudents]);

  const filteredStudents = useMemo(() => {
    if (selectedClassFilter === 'ALL') return allStudents;
    return allStudents.filter((s) => s.kelas === selectedClassFilter);
  }, [allStudents, selectedClassFilter]);

  const enqueueImages = useCallback(
    (dataUrls: string[], sourceLabel: string, bridgePhotoIds?: string[]) => {
      if (!dataUrls.length) return;
      const now = Date.now();
      const firstId = `ljk-${now}-0-${Math.random().toString(36).slice(2, 6)}`;
      setQueue((prev) => {
        const baseIdx = prev.length;
        const newItems: LjkQueueItem[] = dataUrls.map((url, i) => ({
          id: i === 0 ? firstId : `ljk-${now}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          label: `${sourceLabel} #${baseIdx + i + 1}`,
          rawDataUrl: url,
          enhancedDataUrl: url,
          originalDataUrl: url,
          status: 'pending',
          editedChoices: Array(activeSoalCount).fill('-'),
          selectedStudentId: '',
          matchedBy: 'none',
          matchConfidence: 0,
          bridgePhotoId: bridgePhotoIds?.[i],
        }));
        return [...prev, ...newItems];
      });
      setActiveQueueId((curr) => curr || firstId);
    },
    [activeSoalCount]
  );

  // Auto-claim incoming photos from global persistent MobilePhotoBridgeContext (zero refresh, zero duplicate)
  useEffect(() => {
    if (!canAccess || bridgeIncomingQueue.length === 0) return;
    const claimed = claimQueuedPhotos('ljk');
    const fresh = claimed.filter((p) => {
      if (!p?.photoId || processedBridgeIdsRef.current.has(p.photoId)) return false;
      processedBridgeIdsRef.current.add(p.photoId);
      return true;
    });
    if (fresh.length === 0) return;

    enqueueImages(
      fresh.map((p) => p.imageDataUrl),
      'HP Bridge',
      fresh.map((p) => p.photoId)
    );
    showToast(
      'Foto LJK Masuk Otomatis',
      `${fresh.length} lembar dari HP langsung masuk ke antrean koreksi AI.`,
      'info'
    );
  }, [canAccess, bridgeIncomingQueue, claimQueuedPhotos, enqueueImages, showToast]);

  // Bridge HP-ke-Laptop Subscription (Desktop only)
  useEffect(() => {
    if (!canAccess || !isDesktop) return;

    webrtcSession.setScanMode('ljk');
    webrtcSession.setLjkScope('full');
    webrtcSession.initSession(false).then(() => {
      setQrDataUrl(webrtcSession.getQrCodeUrl());
      setBridgeUrl(webrtcSession.getMobileUploadUrl());
    });

    const unsub = webrtcSession.subscribe({
      onStatusChange: (st) => {
        setBridgeStatus(st);
        setQrDataUrl(webrtcSession.getQrCodeUrl());
        setBridgeUrl(webrtcSession.getMobileUploadUrl());
      },
      onChannelChange: (ch) => {
        setBridgeChannels(ch);
      },
      onImagesReceived: (imgs) => {
        if (imgs.length > 0) {
          enqueueImages(imgs, 'HP Bridge');
          showToast(
            'Foto LJK Masuk dari HP',
            `${imgs.length} foto LJK diterima ke antrean koreksi Gemini AI Vision.`,
            'info'
          );
        }
      },
      onMobileDisconnect: (reason) => {
        showToast('Kamera HP Terputus', reason, 'warning');
      },
    });

    return () => {
      unsub();
    };
  }, [canAccess, isDesktop, enqueueImages, showToast]);

  // Background Queue Processor (Pre-process + /api/gemini/scan-ljk-asas-full with automatic compact single-image retry)
  const processSingleItem = useCallback(
    async (item: LjkQueueItem) => {
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: 'processing', errorMsg: undefined } : q))
      );

      const postLjkScanRequest = async (payloadBody: Record<string, any>, timeoutMs = 60000) => {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;
        try {
          const response = await fetch('/api/gemini/scan-ljk-asas-full', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payloadBody),
            signal: controller ? controller.signal : undefined,
          });
          const rawText = await response.text().catch(() => '');
          let json: any = null;
          if (rawText) {
            try {
              json = JSON.parse(rawText);
            } catch {
              json = null;
            }
          }

          if (!response.ok || !json?.success || !json?.data || !Array.isArray(json?.data?.jawaban)) {
            const rawMsg = String(json?.message || '').trim();
            const cleanMsg = rawMsg.toLowerCase().includes('acknowledged by cloudflare edge')
              ? 'Endpoint /api/gemini/scan-ljk-asas-full belum diteruskan ke fungsi Gemini Edge Worker. Pastikan folder functions/api/gemini ter-deploy dan GEMINI_API_KEY aktif.'
              : rawMsg ||
                (response.status === 413
                  ? 'Ukuran gambar LJK terlalu besar untuk sekali kirim (HTTP 413).'
                  : response.status === 503
                  ? 'Server AI Vision sedang padat atau batas waktu gateway tercapai (HTTP 503). Silakan coba ulang sesaat lagi.'
                  : response.status >= 500
                  ? `Server AI Vision merespons status HTTP ${response.status}.`
                  : `Gagal menganalisis foto LJK dengan Gemini AI Vision (HTTP ${response.status || '0'}).`);
            const err: any = new Error(cleanMsg);
            err.httpStatus = response.status;
            throw err;
          }
          return json;
        } catch (fetchErr: any) {
          if (fetchErr?.name === 'AbortError') {
            const timeoutErr: any = new Error(
              'Waktu pemindaian Gemini AI Vision habis (timeout). Mencoba ulang dengan mode cepat...'
            );
            timeoutErr.httpStatus = 408;
            throw timeoutErr;
          }
          throw fetchErr;
        } finally {
          if (timer !== null) window.clearTimeout(timer);
        }
      };

      const isAuthOrConfigFailure = (err: any) => {
        const st = Number(err?.httpStatus || 0);
        const msgLower = String(err?.message || '').toLowerCase();
        return (
          st === 401 ||
          st === 403 ||
          msgLower.includes('gemini_api_key') ||
          msgLower.includes('api_key_invalid') ||
          msgLower.includes('permission_denied') ||
          msgLower.includes('acknowledged by cloudflare edge')
        );
      };

      try {
        const pre = await preprocessLjkAsasPhoto(item.rawDataUrl, {
          maxDimension: 1800,
          jpegQuality: 0.90,
        });

        let compactCrossCheckOriginal: string | undefined;
        if (!pre.isPdf) {
          const refImg = await resizeLjkReferenceDataUrl(item.rawDataUrl, 1280, 0.80);
          if (refImg && refImg !== pre.enhancedDataUrl && pre.enhancedDataUrl.length + refImg.length <= 1_750_000) {
            compactCrossCheckOriginal = refImg;
          }
        }

        const payloadTemplate = {
          ...templateConfig,
          jumlahSoal:
            activeSoalCount === 30 || activeSoalCount === 40 || activeSoalCount === 50
              ? activeSoalCount
              : templateConfig.jumlahSoal,
        };

        let json: any = null;
        try {
          json = await postLjkScanRequest(
            {
              imageBase64: pre.enhancedDataUrl,
              originalImageBase64: compactCrossCheckOriginal,
              templateConfig: payloadTemplate,
              fallbackSubjectName: activeAssessment?.mataPelajaran || '',
            },
            60000
          );
        } catch (firstErr: any) {
          if (isAuthOrConfigFailure(firstErr)) {
            throw firstErr;
          }

          // Auto-recovery Percobaan #2: mode cepat 1 citra ringkas (1536px q=0.86) langsung ke gemini-3.5-flash-lite
          await new Promise((r) => setTimeout(r, 700));
          const compactSingle = pre.isPdf
            ? pre.enhancedDataUrl
            : await buildCompactLjkSingleImageDataUrl(item.rawDataUrl, 1536, 0.86);

          try {
            json = await postLjkScanRequest(
              {
                imageBase64: compactSingle,
                templateConfig: payloadTemplate,
                fallbackSubjectName: activeAssessment?.mataPelajaran || '',
                preferredModel: 'gemini-3.5-flash-lite',
                fastMode: true,
              },
              45000
            );
          } catch (secondErr: any) {
            if (isAuthOrConfigFailure(secondErr)) {
              throw secondErr;
            }
            const st2 = Number(secondErr?.httpStatus || 0);
            const isTransient2 = st2 === 0 || st2 >= 500 || st2 === 429 || st2 === 408;
            if (!isTransient2) {
              throw secondErr;
            }

            // Auto-recovery Percobaan #3: payload ultra-ringan (1280px q=0.82) setelah jeda backoff singkat
            await new Promise((r) => setTimeout(r, 1400));
            const ultraLightSingle = pre.isPdf
              ? pre.enhancedDataUrl
              : await buildCompactLjkSingleImageDataUrl(item.rawDataUrl, 1280, 0.82);

            json = await postLjkScanRequest(
              {
                imageBase64: ultraLightSingle,
                templateConfig: payloadTemplate,
                fallbackSubjectName: activeAssessment?.mataPelajaran || '',
                preferredModel: 'gemini-3.5-flash-lite',
                fastMode: true,
              },
              45000
            );
          }
        }

        const extracted: LjkAsasFullVisionResult = json.data;
        const choices = Array.from({ length: activeSoalCount }, (_, idx) => {
          const found = extracted.jawaban?.find((j) => j.nomor === idx + 1);
          return choiceFromVisionItem(found);
        });

        const matchPool = filteredStudents.length > 0 ? filteredStudents : allStudents;
        const matched = matchStudentFromLjkExtraction(
          extracted.nama_peserta,
          extracted.nomor_peserta,
          matchPool
        );

        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id
              ? {
                  ...q,
                  enhancedDataUrl: pre.enhancedDataUrl,
                  originalDataUrl: pre.originalDataUrl,
                  status: 'ready',
                  usedModel: json.usedModel,
                  result: extracted,
                  editedChoices: choices,
                  selectedStudentId: matched.student?.id || '',
                  matchedBy: matched.matchedBy,
                  matchConfidence: matched.confidence,
                }
              : q
          )
        );
        if (item.bridgePhotoId) {
          void markPhotoStatus(item.bridgePhotoId, 'processed', 'Siap diverifikasi di LJK Studio');
        }
      } catch (err: any) {
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id
              ? {
                  ...q,
                  status: 'error',
                  errorMsg: err?.message || 'Gagal memproses lembar LJK.',
                }
              : q
          )
        );
        if (item.bridgePhotoId) {
          void markPhotoStatus(item.bridgePhotoId, 'error', err?.message || 'Gagal memproses lembar LJK.');
        }
      }
    },
    [templateConfig, activeSoalCount, activeAssessment?.mataPelajaran, filteredStudents, allStudents, markPhotoStatus]
  );

  useEffect(() => {
    if (processingRef.current) return;
    const nextPending = queue.find((q) => q.status === 'pending');
    if (!nextPending) return;

    processingRef.current = true;
    processSingleItem(nextPending).finally(() => {
      processingRef.current = false;
    });
  }, [queue, processSingleItem]);

  // Mobile Rear Camera Controls
  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
    setCameraOpen(false);
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const startCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Browser tidak mendukung kamera langsung. Gunakan tombol Unggah / Kamera HP.');
      return;
    }
    setCameraStarting(true);
    setCameraError('');
    try {
      stopCamera();
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920, min: 1280 },
            height: { ideal: 1080, min: 720 },
          },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      }
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      if (track && typeof track.getCapabilities === 'function') {
        try {
          const caps: any = track.getCapabilities();
          setTorchSupported(Boolean(caps.torch));
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] }).catch(() => {});
          }
        } catch {}
      }
      setCameraOpen(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      setCameraError('Izin kamera ditolak atau sedang dipakai aplikasi lain.');
      setCameraOpen(false);
    } finally {
      setCameraStarting(false);
    }
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as any] });
      setTorchOn(next);
    } catch {}
  };

  const handleTapFocus = async (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setTapFocusPoint({
      x: Math.max(10, Math.min(90, ((e.clientX - rect.left) / rect.width) * 100)),
      y: Math.max(10, Math.min(90, ((e.clientY - rect.top) / rect.height) * 100)),
    });
    window.setTimeout(() => setTapFocusPoint(null), 900);

    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') return;
    try {
      const caps: any = track.getCapabilities();
      if (Array.isArray(caps.focusMode)) {
        const mode = caps.focusMode.includes('single-shot')
          ? 'single-shot'
          : caps.focusMode.includes('continuous')
          ? 'continuous'
          : null;
        if (mode) {
          await track.applyConstraints({ advanced: [{ focusMode: mode } as any] }).catch(() => {});
        }
      }
    } catch {}
  };

  const handleSnapCamera = () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      setCameraError('Kamera masih memfokuskan gambar, tunggu sesaat...');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
    enqueueImages([dataUrl], 'Kamera HP');
    showToast('Foto LJK Diambil', 'Langsung diproses oleh Gemini AI Vision.', 'info');
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const urls: string[] = [];
    for (const f of files) {
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => resolve('');
        reader.readAsDataURL(f);
      });
      if (dataUrl) urls.push(dataUrl);
    }
    if (urls.length > 0) {
      enqueueImages(urls, 'Unggahan');
    }
    e.target.value = '';
  };

  const handleSaveMasterKey = async () => {
    if (!activeAssessment) return;
    const clean = sanitizeMasterKeySequence(keyDraft, activeSoalCount);
    if (!clean) {
      showToast('Kunci Tidak Valid', 'Masukkan deret huruf A–E sesuai jumlah soal.', 'warning');
      return;
    }
    setIsSavingKey(true);
    try {
      await saveAssessment({
        ...activeAssessment,
        kunciJawabanMaster: clean,
        metode_ujian: activeAssessment.metode_ujian || 'PAPER',
      });
      setIsEditingKey(false);
      showToast('Kunci Jawaban Disimpan', `${clean.length} kunci jawaban aktif diperbarui.`, 'success');
    } finally {
      setIsSavingKey(false);
    }
  };

  // Compute Grading Result for Active Queue Item
  const activeScoreSummary = useMemo(() => {
    if (!activeItem) return null;
    const keySlice = activeMasterKey.slice(0, activeSoalCount);
    if (!keySlice) return null;
    const studentSeq = activeItem.editedChoices
      .slice(0, keySlice.length)
      .map((c) => (c === '?' ? '-' : c))
      .join('');
    const bobot = Number(activeAssessment?.bobotMaksimal) > 0 ? Number(activeAssessment?.bobotMaksimal) : 100;
    return gradePaperSequence(studentSeq, keySlice, bobot, 2);
  }, [activeItem, activeMasterKey, activeSoalCount, activeAssessment?.bobotMaksimal]);

  const reviewIndices = useMemo(() => {
    if (!activeItem?.result?.jawaban) return new Set<number>();
    const set = new Set<number>();
    activeItem.result.jawaban.forEach((it) => {
      if (
        it.confidence === 'MEDIUM' ||
        it.confidence === 'LOW' ||
        it.confidence_score < 0.80 ||
        it.status === 'ERASED_SMUDGE' ||
        it.status === 'DOUBLE' ||
        it.status === 'RAGU' ||
        it.status === 'EMPTY'
      ) {
        set.add(it.nomor);
      }
    });
    return set;
  }, [activeItem?.result]);

  const handleUpdateChoice = (qIndex: number, choice: string) => {
    if (!activeItem) return;
    setQueue((prev) =>
      prev.map((q) => {
        if (q.id !== activeItem.id) return q;
        const next = [...q.editedChoices];
        next[qIndex] = choice;
        return { ...q, editedChoices: next };
      })
    );
  };

  const handleSelectStudent = (studentId: string) => {
    if (!activeItem) return;
    setQueue((prev) =>
      prev.map((q) =>
        q.id === activeItem.id ? { ...q, selectedStudentId: studentId } : q
      )
    );
  };

  const handleSaveGradeAndNext = async () => {
    if (!activeItem || !activeAssessment) return;
    if (!activeItem.selectedStudentId) {
      showToast('Pilih Siswa', 'Silakan pilih siswa pemilik lembar LJK ini sebelum menyimpan nilai.', 'warning');
      return;
    }
    if (!activeMasterKey) {
      showToast('Kunci Jawaban Kosong', 'Isi Kunci Jawaban Master terlebih dahulu agar nilai bisa dihitung.', 'warning');
      return;
    }

    const student = allStudents.find((s) => s.id === activeItem.selectedStudentId);
    if (!student) {
      showToast('Siswa Tidak Ditemukan', 'Data siswa tidak ditemukan di master data.', 'error');
      return;
    }

    const keySlice = activeMasterKey.slice(0, activeSoalCount);
    const seqStr = activeItem.editedChoices
      .slice(0, keySlice.length)
      .map((c) => (c === '?' ? '-' : c))
      .join('');
    const bobotMax = Number(activeAssessment.bobotMaksimal) > 0 ? Number(activeAssessment.bobotMaksimal) : 100;
    const graded = gradePaperSequence(seqStr, keySlice, bobotMax, 2);
    const kktpVal = Number(activeAssessment.kktp) || 75;
    const isTuntas = graded.nilaiAkhir >= kktpVal;
    const nowIso = new Date().toISOString();
    const metode = resolveExamMethod(activeAssessment.mataPelajaran, activeAssessment, null, state?.subjects);

    setIsSavingGrade(true);
    try {
      const submission: Submission = {
        id: `sub-ljk-${Date.now()}-${student.id}`,
        studentId: student.id,
        studentName: student.nama,
        namaSiswa: student.nama,
        noUrut: student.noUrut,
        nisn: student.nisn || '',
        kelas: student.kelas || '',
        nilaiAkhir: graded.nilaiAkhir,
        nilaiMurni: graded.nilaiAkhir,
        poinPerSoal: graded.poinPerSoal,
        skorMentah: graded.skorMentah,
        skorMaksimal: graded.skorMaksimal,
        jumlahBenar: graded.jumlahBenar,
        jumlahSalah: graded.jumlahSalah,
        jumlahKosong: graded.jumlahKosong,
        jumlahGanda: graded.jumlahGanda,
        tuntas: isTuntas,
        status: 'final',
        isLocked: false,
        statusKoreksi: 'Sudah Dikoreksi (LJK ASAS AI Vision)',
        waktuKoreksi: nowIso.replace('T', ' ').substring(0, 16),
        capaianKompetensi: sanitizeCapaianKompetensi(
          generateBloomDeepLearningCK(graded.nilaiAkhir, kktpVal, activeAssessment.mataPelajaran),
          student.nama,
          isTuntas,
          activeAssessment.mataPelajaran,
          graded.nilaiAkhir
        ),
        studentAnswers: graded.studentAnswers,
        itemScores: graded.itemScores,
        scannedImage: activeItem.originalDataUrl,
        verifiedByTeacher: true,
        verifiedAt: nowIso,
        guruPengampu: currentUser?.nama || activeAssessment.guruPengampu,
        ljkScanMeta: {
          namaTerbacaMentah: activeItem.result?.nama_peserta || '',
          nomorPeserta: activeItem.result?.nomor_peserta || '',
          tanggalLahir: activeItem.result?.tgl_lahir || '',
          programStudi: activeItem.result?.prog_studi || '',
          kodeSoal: activeItem.result?.kode_soal || '',
          kualitasGambar: activeItem.result?.kualitas_gambar || 'BAIK',
          catatanKualitasGambar: activeItem.result?.catatan_umum || '',
          totalTerdeteksi: graded.totalSoal - graded.jumlahKosong,
          nomorMeragukan: Array.from(reviewIndices),
        },
        updatedAtMs: Date.now(),
      };

      const updatedPaperAnswers = {
        ...(activeAssessment.paperAnswers || {}),
        [student.id]: seqStr,
      };

      const ok = await upsertUnifiedExamGradesBatch({
        assessmentId: activeAssessment.id,
        subjectName: activeAssessment.mataPelajaran,
        examKind: activeAssessment.jenis,
        metodeUjian: metode,
        entries: [
          {
            student: {
              id: student.id,
              nama: student.nama,
              nisn: student.nisn,
              kelas: student.kelas,
              noUrut: student.noUrut,
            },
            nilaiAkhir: graded.nilaiAkhir,
            nilaiMurni: graded.nilaiAkhir,
            submission,
            statusNote: 'Sudah Dikoreksi (LJK ASAS AI Vision)',
          },
        ],
        updatedAssessmentFields: {
          paperAnswers: updatedPaperAnswers,
        },
      });

      if (ok) {
        const currentIndex = queue.findIndex((q) => q.id === activeItem.id);
        const nextCandidate = queue.find((q, idx) => idx > currentIndex && q.status !== 'saved') || queue.find((q) => q.id !== activeItem.id && q.status !== 'saved');

        setQueue((prev) =>
          prev.map((q) =>
            q.id === activeItem.id ? { ...q, status: 'saved', savedAt: nowIso } : q
          )
        );
        if (nextCandidate) {
          setActiveQueueId(nextCandidate.id);
        }
      }
    } finally {
      setIsSavingGrade(false);
    }
  };

  if (!canAccess) {
    return (
      <div className="bg-white border border-rose-200 rounded-2xl p-8 text-center max-w-xl mx-auto my-8">
        <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-slate-900">Akses Tidak Tersedia</h2>
        <p className="text-sm text-slate-600 mt-2">
          Akun Anda tidak memiliki peran pengampu mata pelajaran atau operator koreksi ujian.
        </p>
      </div>
    );
  }

  const validOpsi = templateConfig.opsiJawaban === 'A-D' ? ['A', 'B', 'C', 'D'] : ['A', 'B', 'C', 'D', 'E'];

  return (
    <div className="space-y-4">
      {/* Header & Active Assessment Picker */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs text-slate-500 font-medium">
              Koreksi LJK ASAS · Gemini AI Vision ({templateConfig.jumlahSoal} Soal · Opsi {templateConfig.opsiJawaban})
            </div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 mt-0.5 flex items-center gap-2">
              <ScanEye className="w-5 h-5 text-indigo-600 shrink-0" />
              <span>Koreksi LJK ASAS (Scan HP &amp; Bridge Laptop)</span>
            </h1>
            <p className="text-xs text-slate-600 mt-1">
              Terhubung ke Bank Soal &amp; Kunci Jawaban mata pelajaran Anda. Mendukung kalibrasi 4 titik jangkar, verifikasi 1-klik, dan sinkron otomatis ke Rekap Nilai.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0">
              <Upload className="w-3.5 h-3.5 text-indigo-600" />
              <span>Unggah Foto / PDF Scan LJK</span>
              <input
                type="file"
                accept="image/*,.pdf,application/pdf"
                multiple
                onChange={handleFilesSelected}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={() => openBridgeModal({ targetMode: 'ljk', moduleLabel: 'Koreksi LJK ASAS (AI)' })}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer ${
                isBridgeActive
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                  : 'bg-indigo-50 border-indigo-200 text-indigo-700 hover:bg-indigo-100'
              }`}
            >
              {isBridgeActive ? (
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              ) : (
                <Smartphone className="w-3.5 h-3.5" />
              )}
              <span>{isBridgeActive ? 'Sesi HP Aktif' : 'Terima Foto HP'}</span>
            </button>

            {isMobileOrTablet && !cameraOpen && (
              <button
                type="button"
                onClick={startCamera}
                disabled={cameraStarting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold whitespace-nowrap shrink-0"
              >
                {cameraStarting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
                <span>Buka Kamera Belakang (4 Sudut)</span>
              </button>
            )}
          </div>
        </div>

        {/* Assessment & Key Bar */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-3 border-t border-slate-100 items-end">
          <div className="md:col-span-6 space-y-1">
            <label className="block text-xs font-semibold text-slate-700">
              Paket Bank Soal &amp; Kunci Jawaban ({eligibleAssessments.length} tersedia)
            </label>
            {eligibleAssessments.length > 0 ? (
              <select
                value={selectedAssessmentId}
                onChange={(e) => setSelectedAssessmentId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-semibold text-slate-800"
              >
                {eligibleAssessments.map((asm) => (
                  <option key={asm.id} value={asm.id}>
                    [{asm.jenis}] {asm.mataPelajaran} — {asm.judul} (Kelas {asm.kelas} · {asm.jumlahSoal || templateConfig.jumlahSoal} Soal)
                  </option>
                ))}
              </select>
            ) : (
              <div className="px-3 py-2 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-800">
                Belum ada paket soal Pilihan Ganda / ASAS untuk mata pelajaran Anda di Bank Soal.
              </div>
            )}
          </div>

          <div className="md:col-span-3 space-y-1">
            <label className="block text-xs font-semibold text-slate-700">Filter Kelas Siswa</label>
            <select
              value={selectedClassFilter}
              onChange={(e) => setSelectedClassFilter(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-semibold text-slate-800"
            >
              <option value="ALL">Semua Kelas ({allStudents.length} Siswa)</option>
              {classOptions.map((cls) => (
                <option key={cls} value={cls}>
                  Kelas {cls}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-slate-500">Kunci Master Aktif</div>
              <div className="text-xs font-mono font-bold text-slate-900 truncate tabular-nums">
                {activeMasterKey ? `${activeMasterKey.length} nomor terisi` : 'Belum diisi'}
              </div>
            </div>
            {activeAssessment && (
              <button
                type="button"
                onClick={() => setIsEditingKey((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 shrink-0"
              >
                <KeyRound className="w-3 h-3" />
                <span>{isEditingKey ? 'Tutup' : 'Atur Kunci'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Inline Master Key Quick Editor */}
        {isEditingKey && activeAssessment && (
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">
                Edit Deret Kunci Jawaban ({activeAssessment.mataPelajaran} · Target {activeSoalCount} Soal)
              </span>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {sanitizeMasterKeySequence(keyDraft).length} / {activeSoalCount}
              </span>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={keyDraft}
                onChange={(e) => setKeyDraft(sanitizeMasterKeySequence(e.target.value, activeSoalCount))}
                placeholder="Contoh: ABCDEABCDE..."
                className="flex-1 px-3 py-2 text-xs font-mono tracking-widest uppercase rounded-xl border border-slate-200 bg-white"
              />
              <button
                type="button"
                onClick={handleSaveMasterKey}
                disabled={isSavingKey}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shrink-0"
              >
                {isSavingKey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Simpan Kunci</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Acquisition Bar: Desktop HP-to-Laptop QR Bridge OR Mobile Live Viewfinder */}
      {isDesktop && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
          <div className="grid grid-cols-1 lg:grid-cols-[200px_minmax(0,1fr)] gap-4 items-center">
            <div className="flex flex-col items-center justify-center p-3 rounded-xl border border-slate-200 bg-slate-50">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="QR Code Pairing Kamera HP"
                  className="w-40 h-40 object-contain rounded-lg bg-white p-1 border border-slate-200"
                />
              ) : (
                <div className="w-40 h-40 flex items-center justify-center text-slate-400">
                  <QrCode className="w-10 h-10" />
                </div>
              )}
              <span className="text-[11px] font-mono text-slate-500 mt-1.5 tabular-nums">
                Sesi: {webrtcSession.getPeerId() || '—'}
              </span>
            </div>

            <div className="space-y-3 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-indigo-600" />
                    <span>Kirim Foto dari HP ke Laptop (HP-to-Laptop Live Bridge)</span>
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Pindai QR Code di samping memakai kamera HP Android atau iPhone. Setiap jepretan LJK di HP langsung masuk ke daftar verifikasi di bawah.
                  </p>
                </div>

                <div className="text-xs font-semibold">
                  {bridgeStatus === 'connected' ? (
                    <span className="text-emerald-700 inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        HP Terhubung ({bridgeChannels.webrtc ? 'WebRTC P2P' : bridgeChannels.api ? 'Relay Live' : 'Aktif'})
                      </span>
                    </span>
                  ) : (
                    <span className="text-slate-500">Menunggu HP memindai QR Code…</span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {bridgeUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(bridgeUrl).catch(() => {});
                      setCopiedUrl(true);
                      window.setTimeout(() => setCopiedUrl(false), 2000);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700"
                  >
                    {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedUrl ? 'Tautan Disalin' : 'Salin Tautan Scanner HP'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    webrtcSession.setScanMode('ljk');
                    webrtcSession.setLjkScope('full');
                    webrtcSession.initSession(true).then(() => {
                      setQrDataUrl(webrtcSession.getQrCodeUrl());
                      setBridgeUrl(webrtcSession.getMobileUploadUrl());
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Buat QR Baru</span>
                </button>

                {bridgeStatus === 'connected' && (
                  <button
                    type="button"
                    onClick={() => webrtcSession.disconnectMobile()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-700"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span>Putuskan Koneksi HP</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Viewfinder with 4-Corner Fiducial Guide */}
      {isMobileOrTablet && cameraOpen && (
        <div className="bg-slate-950 text-white border border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-slate-800 text-xs">
            <span className="font-semibold text-slate-200">
              Sejajarkan 4 bulatan hitam sudut LJK ke target hijau
            </span>
            <div className="flex items-center gap-1.5">
              {torchSupported && (
                <button
                  type="button"
                  onClick={toggleTorch}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                    torchOn ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-200'
                  }`}
                >
                  {torchOn ? <Zap className="w-3.5 h-3.5" /> : <ZapOff className="w-3.5 h-3.5" />}
                  <span>{torchOn ? 'Flash ON' : 'Flash'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={stopCamera}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 text-[11px] font-semibold"
              >
                <VideoOff className="w-3.5 h-3.5" />
                <span>Tutup</span>
              </button>
            </div>
          </div>

          <div
            onClick={handleTapFocus}
            className="relative w-full aspect-[3/4] max-h-[68dvh] bg-black flex items-center justify-center overflow-hidden"
          >
            <video ref={videoRef} playsInline muted autoPlay className="w-full h-full object-cover" />

            {tapFocusPoint && (
              <div
                style={{ left: `${tapFocusPoint.x}%`, top: `${tapFocusPoint.y}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 w-14 h-14 rounded-full border-2 border-amber-400 pointer-events-none flex items-center justify-center"
              >
                <Focus className="w-5 h-5 text-amber-300" />
              </div>
            )}

            <div className="absolute inset-[5%] border-2 border-emerald-400/80 rounded-xl pointer-events-none">
              <span className="absolute -top-2 -left-2 w-5 h-5 rounded-full border-2 border-emerald-400 bg-slate-950/75 flex items-center justify-center">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
              </span>
              <span className="absolute -top-2 -right-2 w-5 h-5 rounded-full border-2 border-emerald-400 bg-slate-950/75 flex items-center justify-center">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
              </span>
              <span className="absolute -bottom-2 -left-2 w-5 h-5 rounded-full border-2 border-emerald-400 bg-slate-950/75 flex items-center justify-center">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
              </span>
              <span className="absolute -bottom-2 -right-2 w-5 h-5 rounded-full border-2 border-emerald-400 bg-slate-950/75 flex items-center justify-center">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
              </span>
            </div>
          </div>

          <div className="p-3 flex items-center justify-center gap-3 bg-slate-950 border-t border-slate-800">
            <button
              type="button"
              onClick={handleSnapCamera}
              className="w-full max-w-sm py-3 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center justify-center gap-2"
            >
              <Aperture className="w-5 h-5" />
              <span>Potret &amp; Koreksi Lembar LJK</span>
            </button>
          </div>
        </div>
      )}

      {cameraError && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>{cameraError}</span>
        </div>
      )}

      {/* Queue Strip */}
      {queue.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-3 flex items-center gap-2.5 overflow-x-auto">
          {queue.map((item, idx) => {
            const isSelected = activeItem?.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveQueueId(item.id);
                  setViewerZoom(1);
                  setViewerRotation(0);
                }}
                className={`flex items-center gap-2 p-2 rounded-xl border text-left shrink-0 transition-colors ${
                  isSelected ? 'border-slate-900 bg-slate-50' : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                {isPdfDataUrlOrFile(item.originalDataUrl) ? (
                  <div className="w-10 h-12 rounded border border-slate-200 bg-indigo-50 text-indigo-700 flex flex-col items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                    <span className="text-[9px] font-bold">PDF</span>
                  </div>
                ) : (
                  <img
                    src={item.originalDataUrl}
                    alt={item.label}
                    className="w-10 h-12 object-cover rounded border border-slate-200 bg-slate-100 shrink-0"
                  />
                )}
                <div className="min-w-[110px] max-w-[155px]">
                  <div className="text-xs font-bold text-slate-900 truncate">
                    #{idx + 1} · {item.result?.nama_peserta || item.label}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                    {item.status === 'pending' && 'Menunggu antrean...'}
                    {item.status === 'processing' && 'Memindai AI Vision...'}
                    {item.status === 'ready' && 'Siap verifikasi'}
                    {item.status === 'saved' && 'Nilai tersimpan'}
                    {item.status === 'error' && 'Gagal dipindai'}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Empty State or Split-View Verifier */}
      {!activeItem ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
          <ScanEye className="w-10 h-10 text-slate-400 mx-auto" />
          <h3 className="text-base font-bold text-slate-900">Belum Ada Foto LJK di Antrean</h3>
          <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
            {isDesktop
              ? 'Pindai QR Code di atas dengan HP untuk memotret lembar LJK siswa secara langsung, atau klik "Unggah Foto LJK" untuk memilih file foto dari komputer.'
              : 'Klik "Buka Kamera Belakang (4 Sudut)" untuk memotret LJK siswa secara langsung, atau unggah foto dari galeri HP.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* LEFT: Zoomable/Rotatable LJK Image Viewer */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
            <div className="px-3.5 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setViewerZoom((z) => Math.max(0.6, Number((z - 0.25).toFixed(2))))}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700"
                  title="Perkecil"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 text-xs font-mono font-semibold text-slate-700 tabular-nums">
                  {Math.round(viewerZoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setViewerZoom((z) => Math.min(2.75, Number((z + 0.25).toFixed(2))))}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700"
                  title="Perbesar"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewerRotation((r) => (r + 90) % 360)}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 ml-1"
                  title="Putar 90°"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setUseEnhancedImage((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                    useEnhancedImage
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>{useEnhancedImage ? 'Mode Kontras AI' : 'Foto Asli'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => processSingleItem(activeItem)}
                  disabled={activeItem.status === 'processing'}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700"
                  title="Pindai ulang foto ini"
                >
                  <RefreshCw className={`w-3 h-3 ${activeItem.status === 'processing' ? 'animate-spin' : ''}`} />
                  <span>Scan Ulang</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQueue((prev) => prev.filter((q) => q.id !== activeItem.id));
                    setActiveQueueId(null);
                  }}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 text-slate-500 hover:text-rose-600"
                  title="Hapus dari antrean"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="bg-slate-900 h-[520px] overflow-auto flex items-center justify-center p-4">
              {isPdfDataUrlOrFile(activeItem.originalDataUrl) ? (
                <object
                  data={activeItem.originalDataUrl}
                  type="application/pdf"
                  className="w-full h-full rounded-lg bg-white"
                >
                  <div className="text-center text-slate-200 space-y-2 p-6">
                    <FileText className="w-10 h-10 mx-auto text-indigo-300" />
                    <div className="text-sm font-bold">Dokumen PDF Scan LJK</div>
                    <p className="text-xs text-slate-400">
                      {activeItem.label} siap dipindai dan diverifikasi di panel sebelah kanan.
                    </p>
                  </div>
                </object>
              ) : (
                <img
                  src={useEnhancedImage ? activeItem.enhancedDataUrl : activeItem.originalDataUrl}
                  alt="Pratinjau LJK"
                  style={{
                    transform: `scale(${viewerZoom}) rotate(${viewerRotation}deg)`,
                    transformOrigin: 'center center',
                  }}
                  className="max-w-full max-h-full object-contain transition-transform duration-150 bg-white"
                />
              )}
            </div>
          </div>

          {/* RIGHT: Identity Match + Score + Interactive Answer Grid */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
            {activeItem.status === 'processing' || activeItem.status === 'pending' ? (
              <div className="py-16 text-center space-y-3">
                <Loader2 className="w-8 h-8 animate-spin text-indigo-600 mx-auto" />
                <div className="text-sm font-bold text-slate-900">
                  Gemini AI Vision sedang mengkalibrasi 4 titik sudut &amp; membaca LJK…
                </div>
                <p className="text-xs text-slate-500">
                  Mengekstrak Nama Peserta, Nomor Peserta, Mapel, dan seluruh bulatan jawaban.
                </p>
              </div>
            ) : activeItem.status === 'error' ? (
              <div className="p-5 rounded-xl bg-rose-50 border border-rose-200 space-y-3">
                <div className="flex items-start gap-2.5 text-rose-900">
                  <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-bold">Gagal Membaca Lembar LJK</div>
                    <p className="text-xs text-rose-800 mt-1">{activeItem.errorMsg}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => processSingleItem(activeItem)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Coba Pindai Ulang</span>
                </button>
              </div>
            ) : (
              <>
                {/* Global Warning Banner when AI detects blur/glare/issues */}
                {(activeItem.result?.peringatan_global ||
                  activeItem.result?.catatan_umum ||
                  activeItem.result?.kualitas_gambar === 'BURUK' ||
                  activeItem.result?.kualitas_gambar === 'KURANG') && (
                  <div
                    className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                      activeItem.result?.kualitas_gambar === 'BURUK' ||
                      activeItem.result?.kualitas_gambar === 'KURANG'
                        ? 'bg-rose-50 border-rose-300 text-rose-900'
                        : 'bg-amber-50 border-amber-300 text-amber-900'
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <span className="font-bold">Peringatan Pemindaian AI Vision: </span>
                      <span>
                        {activeItem.result?.peringatan_global ||
                          activeItem.result?.catatan_umum ||
                          'Kualitas foto kurang ideal. Periksa nomor yang disorot kuning/merah sebelum menyimpan.'}
                      </span>
                    </div>
                  </div>
                )}

                {/* Identity Extraction & Student Match */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pb-3 border-b border-slate-100">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                      <span>Identitas Terbaca AI</span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                          activeItem.result?.kualitas_gambar === 'BAIK'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : activeItem.result?.kualitas_gambar === 'CUKUP'
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                        }`}
                      >
                        Kualitas: {activeItem.result?.kualitas_gambar || 'BAIK'}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-slate-900">
                      {activeItem.result?.identitas?.nama ||
                        activeItem.result?.nama_peserta ||
                        '(Nama Tidak Terbaca)'}
                    </div>
                    <div className="text-xs text-slate-600 space-x-2 tabular-nums">
                      <span>
                        No: {activeItem.result?.identitas?.nomor_peserta || activeItem.result?.nomor_peserta || '—'}
                      </span>
                      {(activeItem.result?.identitas?.kelas || activeItem.result?.kelas) && (
                        <>
                          <span>·</span>
                          <span>Kelas: {activeItem.result?.identitas?.kelas || activeItem.result?.kelas}</span>
                        </>
                      )}
                      <span>·</span>
                      <span>Tgl: {activeItem.result?.tgl_lahir || '—'}</span>
                      <span>·</span>
                      <span>Mapel: {activeItem.result?.mata_pelajaran || '—'}</span>
                    </div>
                    <div className="text-xs text-slate-500">
                      Prodi: {activeItem.result?.prog_studi || '—'} · Kode Soal: {activeItem.result?.kode_soal || '—'}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-700 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1">
                        <UserCheck className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Pasangkan ke Data Siswa</span>
                      </span>
                      {activeItem.matchedBy !== 'none' && (
                        <span className="text-[11px] text-emerald-700 font-semibold tabular-nums">
                          Cocok ({Math.round(activeItem.matchConfidence * 100)}%)
                        </span>
                      )}
                    </label>
                    <select
                      value={activeItem.selectedStudentId}
                      onChange={(e) => handleSelectStudent(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-semibold text-slate-800"
                    >
                      <option value="">— Pilih Siswa Manual —</option>
                      {(filteredStudents.length > 0 ? filteredStudents : allStudents).map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.kelas} · {st.nama} {st.examParticipantNumber ? `(${st.examParticipantNumber})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Live Score Summary Bar */}
                {activeScoreSummary ? (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div>
                      <div className="text-[11px] text-slate-500">Nilai Akhir</div>
                      <div className="text-xl font-bold text-slate-900 tabular-nums">
                        {formatScoreDisplay(activeScoreSummary.nilaiAkhir)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Benar</div>
                      <div className="text-base font-bold text-emerald-700 tabular-nums">
                        {activeScoreSummary.jumlahBenar}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Salah</div>
                      <div className="text-base font-bold text-rose-700 tabular-nums">
                        {activeScoreSummary.jumlahSalah}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Kosong / Ganda</div>
                      <div className="text-base font-bold text-amber-700 tabular-nums">
                        {activeScoreSummary.jumlahKosong} / {activeScoreSummary.jumlahGanda}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Ketuntasan (KKTP {activeAssessment?.kktp || 75})</div>
                      <div
                        className={`text-xs font-bold mt-1 ${
                          activeScoreSummary.nilaiAkhir >= (activeAssessment?.kktp || 75)
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {activeScoreSummary.nilaiAkhir >= (activeAssessment?.kktp || 75) ? 'TUNTAS' : 'PERLU REMIDI'}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    Kunci Jawaban Master belum diisi pada paket soal ini. Klik &ldquo;Atur Kunci&rdquo; di atas untuk mengaktifkan perhitungan nilai otomatis.
                  </div>
                )}

                {/* Answer Grid Filter & 1-Click Override */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Edit3 className="w-3.5 h-3.5 text-slate-600" />
                      <span>Verifikasi Jawaban Siswa (Klik huruf untuk koreksi 1-klik)</span>
                    </div>

                    <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setAnswerFilterMode('ALL')}
                        className={`px-2.5 py-1 rounded text-[11px] font-semibold tabular-nums ${
                          answerFilterMode === 'ALL'
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Semua ({activeSoalCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setAnswerFilterMode('REVIEW')}
                        className={`px-2.5 py-1 rounded text-[11px] font-semibold tabular-nums ${
                          answerFilterMode === 'REVIEW'
                            ? 'bg-white text-amber-800 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Perlu Review ({reviewIndices.size})
                      </button>
                    </div>
                  </div>

                  <div className="max-h-[340px] overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2 pr-1">
                    {Array.from({ length: activeSoalCount }).map((_, idx) => {
                      const qNum = idx + 1;
                      const visionItem = activeItem.result?.jawaban?.find((j) => j.nomor === qNum);
                      const needsReview = reviewIndices.has(qNum);
                      if (answerFilterMode === 'REVIEW' && !needsReview) return null;

                      const currentChoice = activeItem.editedChoices[idx] || '-';
                      const keyChoice = activeMasterKey[idx] || '';
                      const isCorrect = keyChoice && currentChoice === keyChoice;
                      const isWrong = keyChoice && currentChoice !== '-' && currentChoice !== '?' && currentChoice !== keyChoice;

                      const confTier =
                        visionItem?.confidence ||
                        (typeof visionItem?.confidence_score === 'number'
                          ? visionItem.confidence_score >= 0.82
                            ? 'HIGH'
                            : visionItem.confidence_score >= 0.65
                            ? 'MEDIUM'
                            : 'LOW'
                          : 'HIGH');

                      const isRedHighlight =
                        confTier === 'LOW' ||
                        visionItem?.status === 'DOUBLE' ||
                        visionItem?.status === 'RAGU' ||
                        currentChoice === '?' ||
                        currentChoice === 'G';

                      const isYellowHighlight =
                        !isRedHighlight &&
                        (confTier === 'MEDIUM' || visionItem?.status === 'ERASED_SMUDGE');

                      const tooltipText =
                        visionItem?.catatan ||
                        (isRedHighlight
                          ? 'Keyakinan RENDAH / Ganda / Ragu — wajib cek foto sebelum simpan.'
                          : isYellowHighlight
                          ? 'Keyakinan SEDANG / ada bekas ralat — mohon verifikasi.'
                          : '');

                      return (
                        <div
                          key={qNum}
                          title={tooltipText || undefined}
                          className={`p-2 rounded-xl border flex items-center justify-between gap-2 ${
                            isRedHighlight
                              ? 'border-rose-400 bg-rose-50/90 ring-1 ring-rose-300'
                              : isYellowHighlight
                              ? 'border-amber-400 bg-amber-50/90 ring-1 ring-amber-300'
                              : isCorrect
                              ? 'border-emerald-200 bg-emerald-50/30'
                              : isWrong
                              ? 'border-rose-200 bg-rose-50/30'
                              : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1 text-xs font-bold text-slate-900 tabular-nums">
                              <span>#{qNum}</span>
                              {keyChoice && (
                                <span className="text-[11px] font-mono text-slate-500">Kunci: {keyChoice}</span>
                              )}
                              {visionItem && (
                                <span
                                  className={`px-1 py-0.2 rounded text-[9px] font-extrabold uppercase ${
                                    isRedHighlight
                                      ? 'bg-rose-200 text-rose-900'
                                      : isYellowHighlight
                                      ? 'bg-amber-200 text-amber-950'
                                      : 'bg-emerald-100 text-emerald-800'
                                  }`}
                                >
                                  {currentChoice === '?' || visionItem.status === 'RAGU'
                                    ? 'RAGU'
                                    : currentChoice === 'G' || visionItem.status === 'DOUBLE'
                                    ? 'GANDA'
                                    : confTier}
                                </span>
                              )}
                            </div>
                            {visionItem && (
                              <div className="text-[10px] text-slate-600 leading-tight mt-0.5 break-words">
                                {visionItem.catatan
                                  ? visionItem.catatan
                                  : visionItem.status === 'DOUBLE'
                                  ? 'Terdeteksi jawaban ganda'
                                  : visionItem.status === 'RAGU'
                                  ? 'Buram / silau — belum bisa dipastikan'
                                  : visionItem.status === 'ERASED_SMUDGE'
                                  ? 'Indikasi bekas hapusan / ralat'
                                  : visionItem.status === 'EMPTY'
                                  ? 'Kosong'
                                  : `Yakin ${Math.round(visionItem.confidence_score * 100)}%`}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {validOpsi.map((opt) => (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => handleUpdateChoice(idx, opt)}
                                className={`w-6 h-6 rounded-md text-[11px] font-bold transition-colors ${
                                  currentChoice === opt
                                    ? 'bg-slate-900 text-white'
                                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                {opt}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => handleUpdateChoice(idx, '-')}
                              className={`w-6 h-6 rounded-md text-[11px] font-bold transition-colors ${
                                currentChoice === '-' || currentChoice === '?'
                                  ? 'bg-amber-600 text-white'
                                  : 'bg-white border border-slate-200 text-slate-500 hover:bg-slate-100'
                              }`}
                              title="Tandai kosong"
                            >
                              {currentChoice === '?' ? '?' : '-'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Save Action Footer */}
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-500">
                    {activeItem.status === 'saved'
                      ? 'Lembar ini sudah disimpan ke Rekap Nilai & Analisis Butir Soal.'
                      : 'Periksa nomor bertanda kuning sebelum menyimpan nilai.'}
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveGradeAndNext}
                    disabled={isSavingGrade || !activeItem.selectedStudentId || !activeMasterKey}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shrink-0"
                  >
                    {isSavingGrade ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    <span>
                      {activeItem.status === 'saved'
                        ? 'Perbarui Nilai di Rekap'
                        : 'Simpan ke Rekap Nilai / Analisis Butir Soal'}
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
