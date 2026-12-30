import React, { useState, useEffect, useRef, useCallback } from 'react';
import { upsertStoreRecord, subscribeStoreRecord } from '../utils/localRealtimeStore';
import {
  Camera,
  Check,
  AlertCircle,
  Loader2,
  Send,
  Smartphone,
  Trash2,
  Upload,
  Image as ImageIcon,
  WifiOff,
  RefreshCw,
  Apple,
  Wifi,
  Unlink,
  Video,
  VideoOff,
  Aperture,
  Zap,
  ZapOff,
  ScanEye,
  Focus,
  Sun,
  ShieldCheck,
} from 'lucide-react';
import { compressImageBase64 } from '../utils/imageCompressor';
import { getNetworkSpeedStatus } from '../utils/networkOptimizer';
import {
  ASAS_DEFAULT_ROI,
  ASTS_DEFAULT_ROI,
  FrameQualityMetrics,
  analyzeVideoFrameQuality,
  mapViewportRoiToSourceRoi,
  processVisionCapture,
  validateJpegBase64DataUrl,
  validateVideoElementReady,
} from '../utils/visionPreprocessor';
import {
  blobToDataUrl,
  isPdfDataUrlOrFile,
  preprocessLjkAsasPhoto,
} from '../utils/ljkAsasVisionPreprocessor';

const AUTO_SEND_STORAGE_KEY = 'simantri_hp_auto_send';
const LJK_MODE_STORAGE_KEY = 'simantri_hp_ljk_mode';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const CHUNK_SIZE = 16000; // 16KB safe WebRTC SCTP chunk size

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun4.l.google.com:19302' },
];

interface MobileChannelStatus {
  localBus: boolean;
  api: boolean;
  webrtc: boolean;
}

function getScannerQueryParams(): URLSearchParams {
  if (typeof window === 'undefined') return new URLSearchParams();
  const rawSearch = (window.location.search || '').replace(/&amp;/gi, '&');
  const params = new URLSearchParams(rawSearch);
  if (!params.get('sessionId') && !params.get('target') && window.location.hash) {
    const hashRaw = window.location.hash.replace(/&amp;/gi, '&');
    const hashQuery = hashRaw.includes('?')
      ? hashRaw.slice(hashRaw.indexOf('?'))
      : `?${hashRaw.replace(/^#/, '')}`;
    const hashParams = new URLSearchParams(hashQuery);
    hashParams.forEach((v, k) => {
      if (!params.has(k)) params.set(k, v);
    });
  }
  return params;
}

async function fetchJsonWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 10000
): Promise<{ ok: boolean; status: number; data: any; isHtml?: boolean }> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller ? controller.signal : undefined,
    });
    const rawText = await res.text().catch(() => '');
    let data: any = null;
    let isHtml = false;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        isHtml = /^\s*</.test(rawText);
        data = null;
      }
    }
    return { ok: res.ok, status: res.status, data, isHtml };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const MobileUploadView: React.FC = () => {
  const [status, setStatus] = useState<'connecting' | 'connected' | 'disconnected-by-laptop' | 'disconnected' | 'error'>('connecting');
  const [channels, setChannels] = useState<MobileChannelStatus>({
    localBus: false,
    api: false,
    webrtc: false,
  });
  const [disconnectMessage, setDisconnectMessage] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [capturedImages, setCapturedImages] = useState<string[]>([]);
  const [isCompressing, setIsCompressing] = useState<boolean>(false);
  const [isSending, setIsSending] = useState<boolean>(false);
  const [sentCount, setSentCount] = useState<number>(0);
  const [sendSuccess, setSendSuccess] = useState<boolean>(false);
  const [pipelineStage, setPipelineStage] = useState<
    'idle' | 'compressing' | 'sending' | 'grading' | 'ready' | 'error'
  >('idle');
  const [pipelineLabel, setPipelineLabel] = useState<string>('');
  const [reconnectTick, setReconnectTick] = useState<number>(0);

  const [isLjkMode, setIsLjkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = getScannerQueryParams();
    if (params.get('scanMode') === 'ljk' || params.get('ljkScope') === 'full') return true;
    return localStorage.getItem(LJK_MODE_STORAGE_KEY) === 'true';
  });

  const [ljkFrameScope, setLjkFrameScope] = useState<'full' | 'bottom'>(() => {
    if (typeof window === 'undefined') return 'bottom';
    const params = getScannerQueryParams();
    return params.get('ljkScope') === 'full' ? 'full' : 'bottom';
  });

  const [autoSendAfterCapture, setAutoSendAfterCapture] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const stored = localStorage.getItem(AUTO_SEND_STORAGE_KEY);
    if (stored !== null) return stored === 'true';
    const params = getScannerQueryParams();
    // In LJK OMR mode, default to instant auto-send so each snapped sheet beams straight to AI Vision
    return params.get('scanMode') === 'ljk' || params.get('ljkScope') === 'full';
  });

  // Live rear-camera viewfinder state (getUserMedia + hardware controls + quality sensor)
  const [liveCameraActive, setLiveCameraActive] = useState<boolean>(false);
  const [cameraStarting, setCameraStarting] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState<boolean>(false);
  const [torchOn, setTorchOn] = useState<boolean>(false);
  const [hwZoomRange, setHwZoomRange] = useState<{ min: number; max: number } | null>(null);
  const [zoomValue, setZoomValue] = useState<number>(1);
  const [tapFocusPoint, setTapFocusPoint] = useState<{ x: number; y: number } | null>(null);
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState<boolean>(false);
  const [quality, setQuality] = useState<FrameQualityMetrics>({
    brightness: 120,
    sharpness: 0,
    isLowLight: false,
    isBlurry: true,
    isReadyToCapture: false,
    lightWarning: null,
    focusLabel: 'Menyiapkan kamera...',
  });

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const roiBoxRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const qualityTimerRef = useRef<number | null>(null);
  const stableStreakRef = useRef<number>(0);
  const autoCaptureCooldownRef = useRef<number>(0);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const lastSignalIdRef = useRef<number>(0);
  const signalPollTimerRef = useRef<any>(null);
  const isDisconnectedByLaptopRef = useRef<boolean>(false);
  const hasJoinedOnceRef = useRef<boolean>(false);
  const statusRef = useRef<'connecting' | 'connected' | 'disconnected-by-laptop' | 'disconnected' | 'error'>('connecting');
  const heartbeatTimerRef = useRef<any>(null);
  const handshakeWatchdogRef = useRef<any>(null);
  const pendingAckResolversRef = useRef<Map<string, () => void>>(new Map());
  const channelsRef = useRef<MobileChannelStatus>({ localBus: false, api: false, webrtc: false });

  statusRef.current = status;

  const searchParams = getScannerQueryParams();
  const targetId = (searchParams.get('sessionId') || searchParams.get('target') || '').trim();
  const isShortBridgeCode = /^[A-Z0-9]{4,12}$/i.test(targetId) && targetId.length <= 10;
  const queryTargetMode = (searchParams.get('targetMode') || '').trim().toLowerCase();
  const bridgeTargetMode: 'ljk' | 'vision' | 'auto' =
    queryTargetMode === 'ljk' || queryTargetMode === 'asas'
      ? 'ljk'
      : queryTargetMode === 'vision' || queryTargetMode === 'asts'
      ? 'vision'
      : searchParams.get('scanMode') === 'ljk'
      ? 'ljk'
      : 'auto';

  const updateChannelFlag = useCallback((key: keyof MobileChannelStatus, value: boolean) => {
    channelsRef.current = { ...channelsRef.current, [key]: value };
    setChannels({ ...channelsRef.current });
    if (value && (key === 'api' || key === 'webrtc') && !isDisconnectedByLaptopRef.current) {
      hasJoinedOnceRef.current = true;
      if (handshakeWatchdogRef.current) {
        clearTimeout(handshakeWatchdogRef.current);
        handshakeWatchdogRef.current = null;
      }
      setStatus('connected');
      setErrorMsg('');
    }
  }, []);

  const stopLiveCamera = useCallback(() => {
    if (qualityTimerRef.current !== null) {
      window.clearInterval(qualityTimerRef.current);
      qualityTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
    setHwZoomRange(null);
    setZoomValue(1);
    setLiveCameraActive(false);
  }, []);

  const closeRtcConnection = useCallback(() => {
    if (signalPollTimerRef.current) {
      clearTimeout(signalPollTimerRef.current);
      signalPollTimerRef.current = null;
    }
    if (dcRef.current) {
      try {
        dcRef.current.onopen = null;
        dcRef.current.onclose = null;
        dcRef.current.onmessage = null;
        dcRef.current.onerror = null;
        dcRef.current.close();
      } catch {}
      dcRef.current = null;
    }
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {}
      pcRef.current = null;
    }
  }, []);

  const applyCameraTrackCaps = useCallback(async (stream: MediaStream) => {
    const track = stream.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') return;
    try {
      const caps: any = track.getCapabilities();
      if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
        await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] }).catch(() => {});
      }
      setTorchSupported(Boolean(caps.torch));
      if (caps.zoom && typeof caps.zoom.max === 'number') {
        setHwZoomRange({ min: caps.zoom.min || 1, max: caps.zoom.max });
      } else {
        setHwZoomRange(null);
      }
    } catch {}
  }, []);

  const startLiveCamera = useCallback(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Kamera langsung browser tidak didukung pada perangkat ini. Gunakan tombol "Kamera Sistem" di bawah.');
      return;
    }
    setCameraStarting(true);
    setCameraError('');
    try {
      stopLiveCamera();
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
      await applyCameraTrackCaps(stream);
      setLiveCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      setCameraError('Izin kamera ditolak atau sedang dipakai aplikasi lain. Anda tetap bisa memotret memakai "Kamera Sistem".');
      setLiveCameraActive(false);
    } finally {
      setCameraStarting(false);
    }
  }, [stopLiveCamera, applyCameraTrackCaps]);

  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as any] });
      setTorchOn(next);
    } catch {}
  }, [torchOn, torchSupported]);

  const handleSetZoom = useCallback(async (targetZoom: number) => {
    setZoomValue(targetZoom);
    const track = streamRef.current?.getVideoTracks()[0];
    if (track && hwZoomRange) {
      const clamped = Math.max(hwZoomRange.min, Math.min(hwZoomRange.max, targetZoom));
      await track.applyConstraints({ advanced: [{ zoom: clamped } as any] }).catch(() => {});
    }
  }, [hwZoomRange]);

  const handleTapFocus = useCallback(async (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const xPct = Math.max(10, Math.min(90, ((e.clientX - rect.left) / rect.width) * 100));
    const yPct = Math.max(10, Math.min(90, ((e.clientY - rect.top) / rect.height) * 100));
    setTapFocusPoint({ x: xPct, y: yPct });
    setTimeout(() => setTapFocusPoint(null), 950);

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
          if (mode === 'single-shot' && caps.focusMode.includes('continuous')) {
            setTimeout(() => {
              track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] }).catch(() => {});
            }, 600);
          }
        }
      }
    } catch {}
  }, []);

  const toggleAutoSend = () => {
    setAutoSendAfterCapture((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(AUTO_SEND_STORAGE_KEY, String(next));
      } catch {}
      return next;
    });
  };

  const toggleLjkMode = () => {
    setIsLjkMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LJK_MODE_STORAGE_KEY, String(next));
      } catch {}
      return next;
    });
  };

  useEffect(() => {
    if (!targetId) {
      setStatus('error');
      setErrorMsg('ID Sesi tidak ditemukan di tautan URL. Silakan scan ulang QR Code dari layar Laptop/PC.');
      return;
    }

    let isMounted = true;
    isDisconnectedByLaptopRef.current = false;
    hasJoinedOnceRef.current = false;
    lastSignalIdRef.current = 0;
    channelsRef.current = { localBus: false, api: false, webrtc: false };
    setChannels({ localBus: false, api: false, webrtc: false });
    setStatus('connecting');
    setErrorMsg('');

    const deviceInfo = `${navigator.userAgent} (${window.screen.width}x${window.screen.height})`;
    const mountTime = Date.now();

    const writeLocalBusAlive = async (): Promise<boolean> => {
      if (!targetId || isDisconnectedByLaptopRef.current) return false;
      try {
        await upsertStoreRecord(
          'mobile_scanner_sessions',
          targetId,
          {
            roomId: targetId,
            status: 'connected',
            deviceInfo,
            lastPingMobile: Date.now(),
            expiresAt: Date.now() + SESSION_TTL_MS,
            disconnectMessage: '',
          },
          { merge: true }
        );
        if (isMounted) updateChannelFlag('localBus', true);
        return true;
      } catch {
        return false;
      }
    };

    let lastJoinFailureInfo: { status: number; isHtml?: boolean } = { status: 0 };

    const pingApiStatus = async (isInitialJoin: boolean): Promise<boolean> => {
      if (!targetId || isDisconnectedByLaptopRef.current) return false;

      let result: { ok: boolean; status: number; data: any; isHtml?: boolean };

      if (isInitialJoin) {
        result = await fetchJsonWithTimeout(
          '/api/mobile-sync/session/join',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ roomId: targetId, deviceInfo }),
          },
          10000
        );

        // Fallback via GET ?action=join if POST was blocked/altered by proxy, redirect, or in-app browser
        if (!result.ok || !result.data?.success) {
          const getJoinRes = await fetchJsonWithTimeout(
            `/api/mobile-sync/session/${encodeURIComponent(targetId)}/status?client=mobile&action=join&deviceInfo=${encodeURIComponent(deviceInfo.slice(0, 140))}&_t=${Date.now()}`,
            { cache: 'no-store' },
            10000
          );
          if (getJoinRes.ok && getJoinRes.data?.success) {
            result = getJoinRes;
          }
        }
      } else {
        const autoJoinFlag = !hasJoinedOnceRef.current ? '&action=join' : '';
        result = await fetchJsonWithTimeout(
          `/api/mobile-sync/session/${encodeURIComponent(targetId)}/status?client=mobile${autoJoinFlag}&_t=${Date.now()}`,
          { cache: 'no-store' },
          9000
        );
      }

      lastJoinFailureInfo = { status: result.status, isHtml: result.isHtml };

      if (!result.ok || !result.data) return false;
      const data = result.data;
      if (data?.status === 'disconnected-by-laptop' && !isInitialJoin && hasJoinedOnceRef.current) {
        if (isMounted) {
          isDisconnectedByLaptopRef.current = true;
          setStatus('disconnected-by-laptop');
          setDisconnectMessage(
            data.message ||
              data.disconnectMessage ||
              'Koneksi ke perangkat HP Android / Tablet telah diputuskan oleh Guru dari Laptop/PC.'
          );
          stopLiveCamera();
          closeRtcConnection();
        }
        return false;
      }
      if (data?.success && isMounted) {
        updateChannelFlag('api', true);
        return true;
      }
      return false;
    };

    // Watchdog: allow generous 22s for cellular 4G retries + GET fallback before displaying timeout prompt
    handshakeWatchdogRef.current = setTimeout(() => {
      if (!isMounted || isDisconnectedByLaptopRef.current) return;
      if (!channelsRef.current.api && !channelsRef.current.webrtc) {
        setStatus('error');
        setErrorMsg(
          lastJoinFailureInfo.isHtml || lastJoinFailureInfo.status === 401 || lastJoinFailureInfo.status === 403
            ? 'Tautan dibuka pada halaman berautentikasi/terbatas. Buka langsung di Chrome/Safari pada domain publik SiMantri atau hubungkan ke jaringan yang sama.'
            : 'Koneksi ke server/laptop terlalu lama (timeout). Pastikan internet HP aktif atau scan ulang QR Code dari Laptop.'
        );
      }
    }, 22000);

    // Native WebRTC RTCPeerConnection + RTCDataChannel signaled through /api/mobile-sync/session/:roomId/signal
    const postSignal = async (type: string, payload: any) => {
      await fetchJsonWithTimeout(
        `/api/mobile-sync/session/${encodeURIComponent(targetId)}/signal`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: 'mobile', type, payload }),
        },
        7000
      );
    };

    let webrtcStarted = false;
    const startNativeWebRtc = async () => {
      if (webrtcStarted) return;
      if (typeof RTCPeerConnection === 'undefined' || !isMounted || isDisconnectedByLaptopRef.current) return;
      webrtcStarted = true;
      closeRtcConnection();

      try {
        const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
        pcRef.current = pc;

        const dc = pc.createDataChannel('simantri-ljk', { ordered: true });
        dcRef.current = dc;

        dc.onopen = () => {
          if (!isMounted || isDisconnectedByLaptopRef.current) return;
          updateChannelFlag('webrtc', true);
        };

        dc.onclose = () => {
          if (isMounted) {
            channelsRef.current = { ...channelsRef.current, webrtc: false };
            setChannels({ ...channelsRef.current });
          }
        };

        dc.onerror = () => {
          if (isMounted) {
            channelsRef.current = { ...channelsRef.current, webrtc: false };
            setChannels({ ...channelsRef.current });
          }
        };

        dc.onmessage = (ev) => {
          let data: any = null;
          try {
            data = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
          } catch {
            return;
          }
          if (!data) return;
          if (data.type === 'PHOTO_ACK' && data.batchId) {
            const resolver = pendingAckResolversRef.current.get(String(data.batchId));
            if (resolver) {
              pendingAckResolversRef.current.delete(String(data.batchId));
              resolver();
            }
            return;
          }
          if (data.type === 'DISCONNECT_FROM_LAPTOP' && isMounted) {
            isDisconnectedByLaptopRef.current = true;
            setStatus('disconnected-by-laptop');
            setDisconnectMessage(
              data.message || 'Koneksi ke perangkat HP Android / Tablet telah diputuskan oleh Guru dari Laptop/PC.'
            );
            stopLiveCamera();
            closeRtcConnection();
          }
        };

        pc.onicecandidate = (ev) => {
          if (ev.candidate && isMounted && !isDisconnectedByLaptopRef.current) {
            postSignal('ice', ev.candidate.toJSON()).catch(() => {});
          }
        };

        pc.onconnectionstatechange = () => {
          if (pcRef.current !== pc || !isMounted) return;
          if (pc.connectionState === 'connected') {
            updateChannelFlag('webrtc', true);
          } else if (
            pc.connectionState === 'failed' ||
            pc.connectionState === 'disconnected' ||
            pc.connectionState === 'closed'
          ) {
            channelsRef.current = { ...channelsRef.current, webrtc: false };
            setChannels({ ...channelsRef.current });
          }
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await postSignal('offer', { type: offer.type, sdp: offer.sdp });

        const pendingIceFromLaptop: RTCIceCandidateInit[] = [];
        let answerApplied = false;
        let pollAttempts = 0;

        const pollSignals = async () => {
          if (!isMounted || isDisconnectedByLaptopRef.current || pcRef.current !== pc) return;
          pollAttempts += 1;

          const res = await fetchJsonWithTimeout(
            `/api/mobile-sync/session/${encodeURIComponent(targetId)}/signals?for=mobile&since=${lastSignalIdRef.current}&_t=${Date.now()}`,
            { cache: 'no-store' },
            7000
          );

          if (res.ok && res.data?.success && Array.isArray(res.data.signals)) {
            const maxId = Number(res.data.maxId);
            if (!Number.isNaN(maxId) && maxId > 0 && maxId < lastSignalIdRef.current) {
              lastSignalIdRef.current = 0;
            }
            if (Number(res.data.lastId) > lastSignalIdRef.current) {
              lastSignalIdRef.current = Number(res.data.lastId);
            }
            for (const sig of res.data.signals) {
              if (sig.type === 'answer' && sig.payload && !answerApplied) {
                try {
                  await pc.setRemoteDescription(new RTCSessionDescription(sig.payload));
                  answerApplied = true;
                  for (const ice of pendingIceFromLaptop) {
                    try {
                      await pc.addIceCandidate(new RTCIceCandidate(ice));
                    } catch {}
                  }
                  pendingIceFromLaptop.length = 0;
                } catch {}
              } else if (sig.type === 'ice' && sig.payload) {
                if (answerApplied && pc.remoteDescription) {
                  try {
                    await pc.addIceCandidate(new RTCIceCandidate(sig.payload));
                  } catch {}
                } else {
                  pendingIceFromLaptop.push(sig.payload);
                }
              }
            }
          }

          // Keep polling during handshake (1s for first 15 tries, then 2s up to 45 tries)
          if (
            isMounted &&
            !isDisconnectedByLaptopRef.current &&
            pcRef.current === pc &&
            dcRef.current?.readyState !== 'open' &&
            pollAttempts < 45
          ) {
            signalPollTimerRef.current = setTimeout(pollSignals, pollAttempts < 15 ? 1000 : 2000);
          }
        };

        pollSignals();
      } catch {
        // Relay API continues seamlessly if browser restricts WebRTC
      }
    };

    // 1. Join Relay API (POST + GET fallback with exponential retries) & initiate Native WebRTC DataChannel
    const joinChannels = async () => {
      const retryDelays = [0, 1000, 2200];
      let connectedViaApi = false;

      await writeLocalBusAlive();

      for (let i = 0; i < retryDelays.length; i++) {
        if (!isMounted || isDisconnectedByLaptopRef.current) return;
        if (retryDelays[i] > 0) {
          await new Promise((r) => setTimeout(r, retryDelays[i]));
          if (!isMounted || isDisconnectedByLaptopRef.current) return;
        }
        const ok = await pingApiStatus(true);
        if (!isMounted || isDisconnectedByLaptopRef.current) return;
        if (ok) {
          connectedViaApi = true;
          startNativeWebRtc();
          break;
        }
      }

      if (!connectedViaApi && !channelsRef.current.webrtc && isMounted && !isDisconnectedByLaptopRef.current) {
        if (handshakeWatchdogRef.current) {
          clearTimeout(handshakeWatchdogRef.current);
          handshakeWatchdogRef.current = null;
        }
        setStatus('error');
        setErrorMsg(
          lastJoinFailureInfo.isHtml || lastJoinFailureInfo.status === 401 || lastJoinFailureInfo.status === 403
            ? 'Tautan terbuka di halaman yang membutuhkan login/portal jaringan. Pastikan QR dibuka melalui Chrome/Safari pada domain resmi SiMantri.'
            : 'Gagal menghubungi server sinkronisasi. Pastikan internet HP aktif — sistem tetap mencoba menyambung otomatis atau tekan Coba Hubungkan Ulang.'
        );
      }
    };

    joinChannels();

    // 2. Self-healing local realtime bus listener
    let unsubLocalBus: (() => void) | null = null;
    try {
      unsubLocalBus = subscribeStoreRecord<Record<string, any>>('mobile_scanner_sessions', targetId, (snap) => {
        if (!isMounted || !snap.exists || !snap.data) return;
        const data = snap.data;

        if (
          data.status === 'disconnected-by-laptop' &&
          (hasJoinedOnceRef.current || Number(data.updatedAt || 0) > mountTime)
        ) {
          isDisconnectedByLaptopRef.current = true;
          setStatus('disconnected-by-laptop');
          setDisconnectMessage(
            data.disconnectMessage || 'Koneksi ke perangkat HP Android / Tablet telah diputuskan oleh Guru dari Laptop/PC.'
          );
          stopLiveCamera();
          closeRtcConnection();
          return;
        }

        if (data.status === 'waiting' && hasJoinedOnceRef.current && !isDisconnectedByLaptopRef.current) {
          writeLocalBusAlive();
        }
      });
    } catch {}

    // 3. Dual Heartbeat + Auto-Recovery: every 4.5s while trying to recover from error, every 10s once connected
    let heartbeatRunning = false;
    const runHeartbeat = async () => {
      if (!isMounted || isDisconnectedByLaptopRef.current || heartbeatRunning) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      heartbeatRunning = true;
      try {
        const [apiRecovered] = await Promise.all([
          pingApiStatus(!hasJoinedOnceRef.current),
          writeLocalBusAlive(),
        ]);
        if (apiRecovered && !webrtcStarted && isMounted && !isDisconnectedByLaptopRef.current) {
          startNativeWebRtc();
        }
      } finally {
        heartbeatRunning = false;
      }
    };

    const scheduleHeartbeat = () => {
      if (!isMounted) return;
      const delay = statusRef.current === 'error' ? 4500 : 10000;
      heartbeatTimerRef.current = setTimeout(async () => {
        await runHeartbeat();
        scheduleHeartbeat();
      }, delay);
    };
    scheduleHeartbeat();

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible' && !isDisconnectedByLaptopRef.current) {
        runHeartbeat();
      }
    };
    const handleOnline = () => {
      if (!isDisconnectedByLaptopRef.current) {
        runHeartbeat();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('online', handleOnline);

    return () => {
      isMounted = false;
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('online', handleOnline);
      if (handshakeWatchdogRef.current) {
        clearTimeout(handshakeWatchdogRef.current);
        handshakeWatchdogRef.current = null;
      }
      if (heartbeatTimerRef.current) {
        clearTimeout(heartbeatTimerRef.current);
        heartbeatTimerRef.current = null;
      }
      pendingAckResolversRef.current.clear();
      unsubLocalBus?.();
      stopLiveCamera();
      closeRtcConnection();
    };
  }, [targetId, reconnectTick, stopLiveCamera, closeRtcConnection, updateChannelFlag]);

  const sendViaWebRtcChunked = useCallback(async (images: string[]): Promise<boolean> => {
    const dc = dcRef.current;
    if (!dc || dc.readyState !== 'open') return false;

    const batchId = `p2p_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const serialized = JSON.stringify(images);
    const totalChunks = Math.ceil(serialized.length / CHUNK_SIZE);

    return new Promise<boolean>((resolve) => {
      const timeout = setTimeout(() => {
        pendingAckResolversRef.current.delete(batchId);
        resolve(false);
      }, 4000);

      pendingAckResolversRef.current.set(batchId, () => {
        clearTimeout(timeout);
        resolve(true);
      });

      const pumpChunks = async () => {
        try {
          dc.send(JSON.stringify({ type: 'CHUNK_START', batchId, totalChunks }));
          for (let i = 0; i < totalChunks; i++) {
            if (dc.readyState !== 'open') {
              throw new Error('DC_CLOSED');
            }
            // Backpressure guard so large LJK HD batches never overflow WebRTC buffer
            while (dc.bufferedAmount > 256 * 1024) {
              await new Promise((r) => setTimeout(r, 25));
              if (dc.readyState !== 'open') throw new Error('DC_CLOSED');
            }
            const slice = serialized.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
            dc.send(JSON.stringify({ type: 'CHUNK_DATA', batchId, index: i, chunk: slice }));
          }
          dc.send(JSON.stringify({ type: 'CHUNK_END', batchId }));
        } catch {
          clearTimeout(timeout);
          pendingAckResolversRef.current.delete(batchId);
          resolve(false);
        }
      };

      pumpChunks();
    });
  }, []);

  const uploadViaEdgeRelayWithRetry = useCallback(
    async (images: string[]): Promise<boolean> => {
      for (let attempt = 1; attempt <= 3; attempt++) {
        const result = await fetchJsonWithTimeout(
          `/api/mobile-sync/session/${encodeURIComponent(targetId)}/upload`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ images }),
          },
          20000
        );
        if (result.status === 409 && result.data?.status === 'disconnected-by-laptop') {
          isDisconnectedByLaptopRef.current = true;
          setStatus('disconnected-by-laptop');
          setDisconnectMessage(
            result.data.message || 'Koneksi ke perangkat HP Android / Tablet telah diputuskan oleh Guru dari Laptop/PC.'
          );
          return false;
        }
        if (result.ok && result.data?.success) {
          updateChannelFlag('api', true);
          return true;
        }
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 800 * attempt));
        }
      }
      return false;
    },
    [targetId, updateChannelFlag]
  );

  const uploadViaLocalBusBatches = useCallback(
    async (images: string[]): Promise<boolean> => {
      if (images.length === 0) return false;
      try {
        const results = await Promise.all(
          images.map(async (img, idx) => {
            const batchId = `batch_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`;
            try {
              await upsertStoreRecord(`mobile_scanner_sessions/${targetId}/batches`, batchId, {
                images: [img],
                createdAt: Date.now(),
              });
              return true;
            } catch {
              return false;
            }
          })
        );
        await upsertStoreRecord(
          'mobile_scanner_sessions',
          targetId,
          {
            status: 'connected',
            lastPingMobile: Date.now(),
            lastImageSentAt: Date.now(),
          },
          { merge: true }
        );
        const anyOk = results.some(Boolean);
        if (anyOk) updateChannelFlag('localBus', true);
        return anyOk;
      } catch {
        return false;
      }
    },
    [targetId, updateChannelFlag]
  );

  const generatePhotoUuid = (): string => {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
      }
    } catch {}
    return `photo-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  };

  const ensureSafeBridgePayload = async (dataUrl: string): Promise<string> => {
    if (!dataUrl || !dataUrl.startsWith('data:image/')) return dataUrl;
    if (dataUrl.length <= 1_800_000) return dataUrl;
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxSide = 1600;
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          const scale = Math.min(1, maxSide / Math.max(w, h));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve(dataUrl);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const q86 = canvas.toDataURL('image/jpeg', 0.86);
          resolve(q86.length < dataUrl.length ? q86 : dataUrl);
        } catch {
          resolve(dataUrl);
        }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  };

  const pollBridgePhotoStatus = useCallback((roomCode: string, photoId: string) => {
    let attempts = 0;
    const maxAttempts = 25;
    const tick = async () => {
      attempts += 1;
      try {
        const res = await fetch(
          `/api/mobile-sync/session/${encodeURIComponent(roomCode)}/uploads/${encodeURIComponent(photoId)}/status?_t=${Date.now()}`,
          { cache: 'no-store', headers: { Accept: 'application/json' } }
        );
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        const st = String(json?.status || '');
        if (st === 'processed') {
          setPipelineStage('ready');
          setPipelineLabel('Selesai dikoreksi di laptop • Siap foto berikutnya!');
          window.setTimeout(() => {
            setPipelineStage((curr) => (curr === 'ready' ? 'idle' : curr));
          }, 5000);
          return;
        }
        if (st === 'error') {
          setPipelineStage('error');
          setPipelineLabel('Diterima laptop, namun perlu cek ulang di layar guru.');
          return;
        }
        if (st === 'processing') {
          setPipelineStage('grading');
          setPipelineLabel('Diterima laptop & sedang dikoreksi AI...');
        }
      } catch {}
      if (attempts < maxAttempts) {
        window.setTimeout(() => void tick(), 2000);
      }
    };
    window.setTimeout(() => void tick(), 1200);
  }, []);

  const uploadViaBridgeShortCode = useCallback(
    async (images: string[]): Promise<boolean> => {
      if (!isShortBridgeCode || images.length === 0) return false;
      const roomCode = targetId.toUpperCase();
      let okCount = 0;
      let lastPhotoId = '';

      for (let i = 0; i < images.length; i++) {
        const safeDataUrl = await ensureSafeBridgePayload(images[i]);
        const photoId = generatePhotoUuid();
        lastPhotoId = photoId;
        const res = await fetchJsonWithTimeout(
          '/api/mobile-sync/upload',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              Accept: 'application/json',
            },
            body: JSON.stringify({
              roomId: roomCode,
              roomCode,
              sessionId: roomCode,
              photoId,
              targetMode: isLjkMode ? 'ljk' : bridgeTargetMode,
              status: 'pending',
              title: isLjkMode ? `LJK Siswa #${sentCount + i + 1}` : `Lembar Jawaban #${sentCount + i + 1}`,
              teacherName: 'Kamera HP',
              imageDataUrl: safeDataUrl,
              uploadedAt: Date.now(),
              timestamp: Date.now(),
            }),
          },
          25000
        );
        if (res.ok && (res.data?.ok || res.data?.success)) {
          okCount += 1;
          updateChannelFlag('api', true);
        }
      }

      if (okCount > 0 && lastPhotoId) {
        setPipelineStage('grading');
        setPipelineLabel('Diterima laptop & sedang dikoreksi AI...');
        pollBridgePhotoStatus(roomCode, lastPhotoId);
        return true;
      }
      return false;
    },
    [bridgeTargetMode, isLjkMode, isShortBridgeCode, pollBridgePhotoStatus, sentCount, targetId, updateChannelFlag]
  );

  const sendImageListToLaptop = useCallback(
    async (imagesToSend: string[], clearStagingOnSuccess: boolean) => {
      if (imagesToSend.length === 0 || isDisconnectedByLaptopRef.current) {
        setErrorMsg('Belum ada foto yang dipilih atau sesi telah diputuskan oleh Guru.');
        return;
      }

      setIsSending(true);
      setErrorMsg('');
      setPipelineStage('sending');
      setPipelineLabel(`Mengirim ${imagesToSend.length} foto ke laptop...`);

      try {
        // Short-code persistent bridge mode (ReceivePhonePhotoModal -> MobilePhotoBridgeContext -> Auto-Grade)
        if (isShortBridgeCode) {
          const bridgeOk = await uploadViaBridgeShortCode(imagesToSend);
          if (bridgeOk) {
            setSentCount((prev) => prev + imagesToSend.length);
            setSendSuccess(true);
            if (clearStagingOnSuccess) setCapturedImages([]);
            window.setTimeout(() => setSendSuccess(false), 4500);
            return;
          }
          // Fall through to legacy relay if short-code session wasn't initialized there
        }

        const localBusPromise = uploadViaLocalBusBatches(imagesToSend);

        // Prefer chunked Native WebRTC P2P transfer with ACK; auto-fallback to HTTPS Relay API if P2P unavailable
        const webrtcOk = await sendViaWebRtcChunked(imagesToSend);
        const edgeOk = webrtcOk ? false : await uploadViaEdgeRelayWithRetry(imagesToSend);
        await localBusPromise;

        if (edgeOk || webrtcOk) {
          setSentCount((prev) => prev + imagesToSend.length);
          setSendSuccess(true);
          setPipelineStage('ready');
          setPipelineLabel('Foto diterima laptop • Siap foto berikutnya!');
          if (clearStagingOnSuccess) {
            setCapturedImages([]);
          }
          setTimeout(() => setSendSuccess(false), 4500);
        } else {
          if (!clearStagingOnSuccess) {
            setCapturedImages((prev) => [...prev, ...imagesToSend]);
          }
          setPipelineStage('error');
          setPipelineLabel('Gagal mengirim foto. Periksa koneksi internet.');
          throw new Error('Server relay tidak merespons. Pastikan internet aktif lalu tekan Kirim Semua kembali.');
        }
      } catch (err: any) {
        setPipelineStage('error');
        setErrorMsg(`Gagal mengirim data foto: ${err.message || 'Kesalahan jaringan'}`);
      } finally {
        setIsSending(false);
      }
    },
    [isShortBridgeCode, sendViaWebRtcChunked, uploadViaBridgeShortCode, uploadViaEdgeRelayWithRetry, uploadViaLocalBusBatches]
  );

  const handleCaptureLiveFrame = useCallback(async () => {
    const video = videoRef.current;
    if (!validateVideoElementReady(video)) {
      setCameraError('Kamera sedang bersiap, tunggu 1 detik...');
      window.setTimeout(() => {
        setCameraError((prev) => (prev === 'Kamera sedang bersiap, tunggu 1 detik...' ? '' : prev));
      }, 2500);
      return;
    }
    setCameraError('');
    setIsCompressing(true);
    setPipelineStage('compressing');
    setPipelineLabel('Mengompresi gambar tajam untuk AI...');
    setSendSuccess(false);
    try {
      let finalImg = '';

      if (isLjkMode && ljkFrameScope === 'full') {
        const vw = video!.videoWidth || 1280;
        const vh = video!.videoHeight || 960;
        const rawCanvas = document.createElement('canvas');
        rawCanvas.width = vw;
        rawCanvas.height = vh;
        const rawCtx = rawCanvas.getContext('2d');
        if (!rawCtx) throw new Error('Kanvas kamera tidak tersedia.');

        const softwareDigitalZoom = !hwZoomRange && zoomValue > 1 ? zoomValue : 1;
        if (softwareDigitalZoom > 1) {
          const cropW = vw / softwareDigitalZoom;
          const cropH = vh / softwareDigitalZoom;
          const sx = (vw - cropW) / 2;
          const sy = (vh - cropH) / 2;
          rawCtx.drawImage(video!, sx, sy, cropW, cropH, 0, 0, vw, vh);
        } else {
          rawCtx.drawImage(video!, 0, 0, vw, vh);
        }

        const rawDataUrl = rawCanvas.toDataURL('image/jpeg', 0.90);
        const preprocessed = await preprocessLjkAsasPhoto(rawDataUrl, {
          maxDimension: 1800,
          jpegQuality: 0.88,
        });
        finalImg = preprocessed.originalDataUrl || preprocessed.enhancedDataUrl;
      } else {
        const targetMode = isLjkMode ? 'ASAS' : 'ASTS';
        const viewportRoi = isLjkMode ? ASAS_DEFAULT_ROI : ASTS_DEFAULT_ROI;
        const softwareDigitalZoom = hwZoomRange ? 1 : zoomValue;

        const processed = await processVisionCapture(video!, {
          mode: targetMode,
          roi: viewportRoi,
          roiElement: roiBoxRef.current,
          applyRoiCrop: true,
          safetyPaddingRatio: 0.09,
          maxDimension: 2048,
          jpegQuality: 0.94,
          digitalZoom: softwareDigitalZoom,
        });

        finalImg = processed.roiImageBase64;
      }

      if (!validateJpegBase64DataUrl(finalImg, 1000)) {
        throw new Error('Hasil foto terlalu kecil atau kosong. Coba potret ulang.');
      }

      if (autoSendAfterCapture) {
        await sendImageListToLaptop([finalImg], false);
      } else {
        setCapturedImages((prev) => [...prev, finalImg]);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menangkap frame kamera langsung.');
    } finally {
      setIsCompressing(false);
    }
  }, [isLjkMode, ljkFrameScope, hwZoomRange, zoomValue, autoSendAfterCapture, sendImageListToLaptop]);

  // Real-time Brightness-Agnostic Clarity & Stability Quality Sensor & Auto-Capture (~0.6s)
  useEffect(() => {
    if (!liveCameraActive) {
      if (qualityTimerRef.current !== null) {
        window.clearInterval(qualityTimerRef.current);
        qualityTimerRef.current = null;
      }
      return;
    }

    const roi = isLjkMode
      ? ljkFrameScope === 'full'
        ? { x: 0.04, y: 0.04, w: 0.92, h: 0.92 }
        : ASAS_DEFAULT_ROI
      : ASTS_DEFAULT_ROI;
    qualityTimerRef.current = window.setInterval(() => {
      const video = videoRef.current;
      if (!validateVideoElementReady(video)) return;
      const metrics = analyzeVideoFrameQuality(video!, roi, roiBoxRef.current);
      setQuality(metrics);

      if (autoCaptureEnabled && !isCompressing && !isSending) {
        const now = Date.now();
        if (metrics.isReadyToCapture && now - autoCaptureCooldownRef.current > 2400) {
          stableStreakRef.current += 1;
          if (stableStreakRef.current >= 4) {
            stableStreakRef.current = 0;
            autoCaptureCooldownRef.current = now;
            handleCaptureLiveFrame();
          }
        } else if (!metrics.isReadyToCapture) {
          stableStreakRef.current = 0;
        }
      } else {
        stableStreakRef.current = 0;
      }
    }, 150);

    return () => {
      if (qualityTimerRef.current !== null) {
        window.clearInterval(qualityTimerRef.current);
        qualityTimerRef.current = null;
      }
    };
  }, [liveCameraActive, isLjkMode, ljkFrameScope, autoCaptureEnabled, isCompressing, isSending, handleCaptureLiveFrame]);

  const handleCaptureMultiple = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setIsCompressing(true);
    setSendSuccess(false);

    try {
      const newImages: string[] = [];
      for (const file of files) {
        if (isPdfDataUrlOrFile(file)) {
          const pdfUrl = await blobToDataUrl(file);
          if (pdfUrl) newImages.push(pdfUrl);
        } else if (isLjkMode && ljkFrameScope === 'full') {
          const proc = await preprocessLjkAsasPhoto(file, {
            maxDimension: 2048,
            jpegQuality: 0.94,
          });
          if (proc.originalDataUrl) newImages.push(proc.originalDataUrl);
        } else if (isLjkMode) {
          const proc = await processVisionCapture(file, {
            mode: 'ASAS',
            applyRoiCrop: false,
            maxDimension: 2048,
            jpegQuality: 0.94,
          });
          if (proc.optimizedDataUrl) newImages.push(proc.optimizedDataUrl);
        } else {
          const compressed = await compressImageBase64(file);
          if (compressed) newImages.push(compressed);
        }
      }

      if (newImages.length > 0) {
        if (autoSendAfterCapture) {
          await sendImageListToLaptop(newImages, false);
        } else {
          setCapturedImages((prev) => [...prev, ...newImages]);
        }
      }
    } catch {
      setErrorMsg('Gagal memproses berkas foto.');
    } finally {
      setIsCompressing(false);
      e.target.value = '';
    }
  };

  const handleRemovePhoto = (index: number) => {
    setCapturedImages((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSendAll = async () => {
    await sendImageListToLaptop(capturedImages, true);
  };

  const handleDisconnectFromHp = async () => {
    setIsSending(true);
    stopLiveCamera();
    closeRtcConnection();
    try {
      await fetch(`/api/mobile-sync/session/${encodeURIComponent(targetId)}/disconnect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          by: 'mobile',
          message: 'Koneksi ke Laptop telah diputuskan langsung oleh pengguna HP.',
        }),
      });
    } catch {}

    if (targetId) {
      upsertStoreRecord(
        'mobile_scanner_sessions',
        targetId,
        {
          status: 'disconnected-by-mobile',
          disconnectMessage: 'Koneksi ke Laptop telah diputuskan langsung oleh pengguna HP.',
          updatedAt: Date.now(),
        },
        { merge: true }
      ).catch(() => {});
    }

    isDisconnectedByLaptopRef.current = true;
    setStatus('disconnected');
    setDisconnectMessage('Koneksi telah diputuskan langsung dari perangkat HP.');
    setIsSending(false);
  };

  const isScannerReady = status === 'connected';

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col justify-between py-5 px-4 text-white relative overflow-hidden">
      <div className="absolute -top-40 -right-40 w-80 h-80 rounded-full bg-indigo-600/20 blur-3xl pointer-events-none" />
      <div className="absolute -bottom-40 -left-40 w-80 h-80 rounded-full bg-sky-600/20 blur-3xl pointer-events-none" />

      {/* Header */}
      <div className="text-center relative z-10 max-w-md mx-auto w-full">
        <div className="inline-flex p-2.5 rounded-2xl bg-indigo-600/20 text-indigo-400 border border-indigo-500/30 mb-2">
          <Smartphone className="w-6 h-6" />
        </div>
        <div className="flex items-center justify-center gap-1.5 flex-wrap mb-1">
          <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[10px] font-extrabold uppercase tracking-wider">
            <Apple className="w-3 h-3 text-white shrink-0" />
            <span>iPhone (iOS) &amp; Android</span>
          </div>
          <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-500/40 text-indigo-300 text-[10px] font-extrabold uppercase tracking-wider">
            <Wifi className="w-3 h-3 text-indigo-400 shrink-0" />
            <span>{getNetworkSpeedStatus().speedLabel}</span>
          </div>
        </div>
        <h1 className="text-lg font-black bg-gradient-to-r from-indigo-300 via-white to-sky-300 bg-clip-text text-transparent">
          {isLjkMode ? 'Scanner LJK OMR (Kamera HP WebRTC)' : 'Kamera HP & Tablet Lembar Jawaban'}
        </h1>
        <p className="text-[11px] text-slate-400 mt-1">
          {isLjkMode
            ? 'Resolusi 1600px + peningkat kontras pensil 2B aktif — potret LJK langsung masuk ke AI Vision laptop.'
            : 'Sesi aktif 12 jam lintas perangkat — mendukung kamera langsung maupun upload galeri.'}
        </p>
      </div>

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col justify-center items-center my-4 relative z-10 max-w-md mx-auto w-full">
        {/* Status Badges */}
        <div className="mb-3 w-full flex flex-col items-center">
          {status === 'connecting' && (
            <div className="flex flex-col items-center gap-2">
              <span className="flex items-center gap-1.5 px-3.5 py-1.5 bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-black rounded-full shadow-xs">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                Menghubungkan ke Laptop...
              </span>
            </div>
          )}

          {status === 'connected' && (
            <div className="flex flex-col items-center gap-2">
              <span className="flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-black rounded-full shadow-xs">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                Terhubung ke Laptop • Siap Memotret!
              </span>

              {/* Verified Live Transmission Channel Indicators */}
              <div className="flex items-center justify-center gap-1.5 flex-wrap">
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                    channels.webrtc
                      ? 'bg-indigo-950/80 border-indigo-500/60 text-indigo-300'
                      : 'bg-slate-900 border-slate-700 text-slate-500'
                  }`}
                >
                  WebRTC P2P {channels.webrtc ? '✓' : '…'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                    channels.api
                      ? 'bg-sky-950/80 border-sky-600/50 text-sky-300'
                      : 'bg-slate-900 border-slate-700 text-slate-500'
                  }`}
                >
                  Relay API {channels.api ? '✓' : '…'}
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap justify-center mt-0.5">
                <button
                  type="button"
                  onClick={toggleAutoSend}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition-all cursor-pointer ${
                    autoSendAfterCapture
                      ? 'bg-indigo-600 border-indigo-400 text-white shadow-sm'
                      : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <Zap className={`w-3.5 h-3.5 ${autoSendAfterCapture ? 'text-amber-300' : 'text-slate-400'}`} />
                  <span>{autoSendAfterCapture ? 'Kirim Otomatis: AKTIF' : 'Kirim Otomatis: Nonaktif'}</span>
                </button>

                <button
                  type="button"
                  onClick={toggleLjkMode}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition-all cursor-pointer ${
                    isLjkMode
                      ? 'bg-emerald-600 border-emerald-400 text-white shadow-sm'
                      : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                  }`}
                  title="Aktifkan resolusi 1600px+ & panduan presisi LJK"
                >
                  <ScanEye className={`w-3.5 h-3.5 ${isLjkMode ? 'text-emerald-100' : 'text-slate-400'}`} />
                  <span>{isLjkMode ? 'Mode LJK OMR HD: AKTIF' : 'Mode LJK OMR HD'}</span>
                </button>

                {isLjkMode && (
                  <button
                    type="button"
                    onClick={() => setLjkFrameScope((s) => (s === 'full' ? 'bottom' : 'full'))}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition-all cursor-pointer ${
                      ljkFrameScope === 'full'
                        ? 'bg-sky-600 border-sky-400 text-white shadow-sm'
                        : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                    }`}
                    title="Pilih bingkai A4 penuh (4 sudut fiducial + identitas) atau khusus blok bawah 5x10"
                  >
                    <span>{ljkFrameScope === 'full' ? 'Bingkai: Full A4 (4 Sudut)' : 'Bingkai: Blok Bawah 5×10'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleDisconnectFromHp}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-950/80 hover:bg-rose-900 border border-rose-800/60 text-rose-300 text-[11px] font-extrabold rounded-xl transition-all cursor-pointer shadow-sm active:scale-95"
                >
                  <Unlink className="w-3.5 h-3.5 text-rose-400" />
                  <span>Putuskan</span>
                </button>
              </div>
            </div>
          )}

          {status === 'disconnected-by-laptop' && (
            <span className="flex items-center gap-1.5 px-3.5 py-1.5 bg-rose-600/30 border border-rose-500 text-rose-300 text-xs font-black rounded-full shadow-sm">
              <WifiOff className="w-4 h-4 text-rose-400" />
              Koneksi Diputuskan oleh Laptop
            </span>
          )}
          {status === 'disconnected' && (
            <div className="flex flex-col items-center gap-2">
              <span className="flex items-center gap-1.5 px-3 py-1 bg-rose-500/20 border border-rose-500/40 text-rose-300 text-xs font-bold rounded-full">
                <AlertCircle className="w-3.5 h-3.5" />
                Koneksi Terputus
              </span>
              {targetId && (
                <button
                  type="button"
                  onClick={() => setReconnectTick((t) => t + 1)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-extrabold cursor-pointer shadow-md"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Hubungkan Kembali</span>
                </button>
              )}
            </div>
          )}
          {status === 'error' && (
            <div className="flex flex-col items-center gap-2">
              <span className="flex items-center gap-1.5 px-3 py-1 bg-rose-600/30 border border-rose-600/50 text-rose-400 text-xs font-bold rounded-full">
                <AlertCircle className="w-3.5 h-3.5" />
                Koneksi Belum Terhubung
              </span>
              {targetId && (
                <button
                  type="button"
                  onClick={() => setReconnectTick((t) => t + 1)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-extrabold cursor-pointer shadow-md"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Coba Hubungkan Ulang</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Explicit Disconnect Warning */}
        {status === 'disconnected-by-laptop' && (
          <div className="p-4 bg-rose-950/90 border-2 border-rose-600/70 rounded-3xl text-left text-xs text-rose-200 mb-4 w-full shadow-xl space-y-2">
            <div className="flex items-center gap-2.5 text-rose-300 font-extrabold text-sm">
              <div className="p-1.5 bg-rose-600/30 rounded-xl border border-rose-500/30 text-rose-400">
                <WifiOff className="w-5 h-5" />
              </div>
              <span>Koneksi Diputuskan dari Laptop</span>
            </div>
            <p className="text-[11px] text-rose-200/90 leading-relaxed">
              {disconnectMessage || 'Guru di perangkat Laptop/PC telah menekan tombol "Putuskan Koneksi ke HP".'}
            </p>
            <div className="pt-2 border-t border-rose-800/60 text-[10px] text-rose-300">
              <b>Petunjuk:</b> Silakan buka QR Code di Laptop dan pindai ulang dengan kamera HP ini untuk memulai sesi baru.
            </div>
          </div>
        )}

        {/* Generic Error Banner */}
        {errorMsg && status !== 'disconnected-by-laptop' && (
          <div className="p-3 bg-rose-950/80 border border-rose-800/50 rounded-2xl text-xs text-rose-300 mb-3 w-full flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="flex-1 text-left">
              <h4 className="font-bold">Informasi Koneksi</h4>
              <p className="mt-0.5 text-rose-400/90 text-[11px]">{errorMsg}</p>
            </div>
            <button
              type="button"
              onClick={() => setReconnectTick((t) => t + 1)}
              className="p-1.5 bg-rose-900/60 hover:bg-rose-800 text-rose-200 rounded-lg text-[10px] shrink-0 font-bold cursor-pointer"
              title="Hubungkan Ulang"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Camera Error Hint */}
        {cameraError && (
          <div className="p-3 bg-amber-950/70 border border-amber-700/60 rounded-2xl text-[11px] text-amber-200 mb-3 w-full">
            {cameraError}
          </div>
        )}

        {/* Live Pipeline Stage Feedback */}
        {pipelineStage !== 'idle' && (
          <div
            className={`p-3 rounded-2xl border text-center text-xs font-bold mb-3 w-full flex items-center justify-center gap-2 ${
              pipelineStage === 'ready'
                ? 'bg-emerald-950/90 border-emerald-600/60 text-emerald-300'
                : pipelineStage === 'error'
                ? 'bg-rose-950/90 border-rose-600/60 text-rose-300'
                : 'bg-indigo-950/90 border-indigo-500/60 text-indigo-200'
            }`}
          >
            {(pipelineStage === 'compressing' ||
              pipelineStage === 'sending' ||
              pipelineStage === 'grading') && (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            )}
            {pipelineStage === 'ready' && <Check className="w-3.5 h-3.5 shrink-0" />}
            {pipelineStage === 'error' && <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
            <span>{pipelineLabel}</span>
          </div>
        )}

        {/* Success Alert */}
        {sendSuccess && (
          <div className="p-3.5 bg-emerald-950/90 border border-emerald-800/60 rounded-2xl text-center text-xs text-emerald-300 mb-3 w-full">
            <div className="flex items-center justify-center gap-2 mb-1">
              <div className="p-1 rounded-full bg-emerald-600 text-white">
                <Check className="w-3.5 h-3.5" />
              </div>
              <h4 className="font-extrabold text-sm">Foto Berhasil Terkirim ke Laptop!</h4>
            </div>
            <p className="text-emerald-400/90 text-[11px]">
              Total {sentCount} foto telah tersinkronisasi ke lembar kerja guru.
            </p>
          </div>
        )}

        {isScannerReady && (
          <div className="w-full space-y-3">
            {/* Live HTML5 Rear Camera Viewfinder with Quality Sensor & ROI Overlay */}
            {liveCameraActive && (
              <div className="w-full bg-black border-2 border-indigo-500/50 rounded-3xl overflow-hidden shadow-2xl relative">
                {/* Quality & Sensor Bar */}
                <div className="px-3 py-2 bg-slate-950/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span
                    className={`inline-flex items-center gap-1.5 font-extrabold ${
                      quality.isReadyToCapture
                        ? 'text-emerald-300'
                        : quality.isBlurry
                          ? 'text-amber-300'
                          : 'text-sky-300'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>{quality.focusLabel}</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    {torchSupported && (
                      <button
                        type="button"
                        onClick={toggleTorch}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer ${
                          torchOn
                            ? 'bg-amber-500 border-amber-400 text-slate-950'
                            : 'bg-slate-800 border-slate-700 text-slate-200'
                        }`}
                      >
                        {torchOn ? <Zap className="w-3 h-3" /> : <ZapOff className="w-3 h-3" />}
                        <span>{torchOn ? 'Flash ON' : 'Flash'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setAutoCaptureEnabled((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer ${
                        autoCaptureEnabled
                          ? 'bg-emerald-600 border-emerald-400 text-white'
                          : 'bg-slate-800 border-slate-700 text-slate-300'
                      }`}
                    >
                      <Sun className="w-3 h-3" />
                      <span>{autoCaptureEnabled ? 'Auto-Capture ON' : 'Auto'}</span>
                    </button>
                  </div>
                </div>

                {/* Video Viewport (Click/Tap to Focus) */}
                <div
                  onClick={handleTapFocus}
                  className={`relative w-full bg-black flex items-center justify-center overflow-hidden cursor-crosshair ${
                    isLjkMode && ljkFrameScope === 'full' ? 'aspect-[3/4] max-h-[68dvh]' : 'aspect-[4/3] max-h-[60dvh]'
                  }`}
                >
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    style={
                      !hwZoomRange && zoomValue > 1
                        ? { transform: `scale(${zoomValue})`, transformOrigin: 'center center' }
                        : undefined
                    }
                    className="w-full h-full object-cover bg-black"
                  />

                  {/* Tap-to-Focus Reticle */}
                  {tapFocusPoint && (
                    <div
                      style={{ left: `${tapFocusPoint.x}%`, top: `${tapFocusPoint.y}%` }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-14 h-14 rounded-full border-2 border-amber-400 shadow-[0_0_0_2px_rgba(0,0,0,0.5)] pointer-events-none flex items-center justify-center"
                    >
                      <Focus className="w-5 h-5 text-amber-300" />
                    </div>
                  )}

                  {/* ROI Overlay */}
                  {isLjkMode && ljkFrameScope === 'full' ? (
                    <div className="absolute inset-0 pointer-events-none overflow-hidden">
                      <div
                        ref={roiBoxRef}
                        style={{
                          boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.52)',
                        }}
                        className={`absolute inset-[4%] border-2 rounded-xl transition-colors ${
                          quality.isReadyToCapture ? 'border-emerald-400' : 'border-sky-300/90'
                        }`}
                      >
                        {/* 4 Corner Fiducial Circle Targets */}
                        <span className="absolute -top-2 -left-2 w-5 h-5 rounded-full border-2 border-emerald-400 bg-slate-950/70 flex items-center justify-center">
                          <span className="w-2 h-2 rounded-full bg-emerald-400" />
                        </span>
                        <span className="absolute -top-2 -right-2 w-5 h-5 rounded-full border-2 border-emerald-400 bg-slate-950/70 flex items-center justify-center">
                          <span className="w-2 h-2 rounded-full bg-emerald-400" />
                        </span>
                        <span className="absolute -bottom-2 -left-2 w-5 h-5 rounded-full border-2 border-emerald-400 bg-slate-950/70 flex items-center justify-center">
                          <span className="w-2 h-2 rounded-full bg-emerald-400" />
                        </span>
                        <span className="absolute -bottom-2 -right-2 w-5 h-5 rounded-full border-2 border-emerald-400 bg-slate-950/70 flex items-center justify-center">
                          <span className="w-2 h-2 rounded-full bg-emerald-400" />
                        </span>

                        <div className="absolute top-2 inset-x-3 flex justify-center">
                          <span className="px-2 py-0.5 rounded bg-slate-950/80 text-emerald-200 text-[9px] font-bold text-center">
                            Sejajarkan 4 bulatan hitam sudut LJK ke target
                          </span>
                        </div>
                        <div className="absolute top-[60%] inset-x-2 border-t border-dashed border-amber-300/60 flex justify-center">
                          <span className="-mt-2 px-1.5 py-0.5 rounded bg-slate-950/75 text-amber-200 text-[8px] font-bold">
                            Area Blok Jawaban (1–50)
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : isLjkMode ? (
                    <div className="absolute inset-0 pointer-events-none overflow-hidden">
                      <div
                        ref={roiBoxRef}
                        style={{
                          bottom: '12%',
                          boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.58)',
                        }}
                        className={`absolute left-[3%] w-[94%] aspect-[3.35/1] max-h-[72%] border-2 rounded-xl transition-colors ${
                          quality.isReadyToCapture ? 'border-emerald-400' : 'border-sky-300/90'
                        }`}
                      >
                        <div className="absolute top-[9%] inset-x-1 border-t border-dashed border-amber-300/80 flex justify-center">
                          <span className="-mt-2 px-1.5 py-0.5 rounded bg-slate-950/80 text-amber-200 text-[8px] font-bold whitespace-nowrap">
                            Sejajarkan garis atas kotak JAWABAN di sini
                          </span>
                        </div>
                        <div className="absolute inset-0 grid grid-cols-5">
                          {['1-10', '11-20', '21-30', '31-40', '41-50'].map((rangeLabel, colIdx) => (
                            <div
                              key={rangeLabel}
                              className={`h-full flex items-end justify-center pb-0.5 ${
                                colIdx < 4 ? 'border-r border-emerald-300/35' : ''
                              }`}
                            >
                              <span className="px-1 rounded bg-slate-950/65 text-emerald-200 text-[8px] font-mono font-bold">
                                {rangeLabel}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="absolute inset-0 pointer-events-none">
                      <div
                        ref={roiBoxRef}
                        style={{
                          left: `${ASTS_DEFAULT_ROI.x * 100}%`,
                          top: `${ASTS_DEFAULT_ROI.y * 100}%`,
                          width: `${ASTS_DEFAULT_ROI.w * 100}%`,
                          height: `${ASTS_DEFAULT_ROI.h * 100}%`,
                        }}
                        className="absolute border border-indigo-400/60 rounded-xl"
                      >
                        <span className="absolute -top-1 -left-1 w-4 h-4 border-t-2 border-l-2 border-indigo-400 rounded-tl-md" />
                        <span className="absolute -top-1 -right-1 w-4 h-4 border-t-2 border-r-2 border-indigo-400 rounded-tr-md" />
                        <span className="absolute -bottom-1 -left-1 w-4 h-4 border-b-2 border-l-2 border-indigo-400 rounded-bl-md" />
                        <span className="absolute -bottom-1 -right-1 w-4 h-4 border-b-2 border-r-2 border-indigo-400 rounded-br-md" />
                      </div>
                    </div>
                  )}
                </div>

                {/* Bottom Camera Controls: Zoom & Shutter */}
                <div className="p-3 bg-slate-950/95 border-t border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-center gap-1.5">
                    {[1, 1.5, 2, 2.5].map((z) => (
                      <button
                        key={z}
                        type="button"
                        onClick={() => handleSetZoom(z)}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer ${
                          Math.abs(zoomValue - z) < 0.1
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {z}x
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={stopLiveCamera}
                      className="px-3 py-2 rounded-xl bg-slate-800/90 text-slate-200 text-xs font-bold flex items-center gap-1.5 border border-slate-700 cursor-pointer"
                    >
                      <VideoOff className="w-4 h-4" />
                      <span>Tutup</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCaptureLiveFrame}
                      disabled={isCompressing || isSending}
                      className="flex-1 px-5 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white text-xs font-black shadow-lg flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {isCompressing || isSending ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Aperture className="w-5 h-5" />
                      )}
                      <span>
                        {autoSendAfterCapture
                          ? `Jepret & Kirim (${sentCount})`
                          : `Jepret Lembar (${capturedImages.length})`}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Captured Images Staging & Send Queue */}
            {capturedImages.length > 0 && (
              <div className="w-full bg-slate-900 border border-slate-800 rounded-3xl p-4 flex flex-col space-y-3 shadow-2xl">
                <div className="flex items-center justify-between text-xs pb-2 border-b border-slate-800">
                  <span className="font-bold text-slate-200 flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4 text-indigo-400" />
                    <span>{capturedImages.length} Lembar Siap Dikirim</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setCapturedImages([])}
                    className="text-[10px] text-rose-400 hover:text-rose-300 bg-rose-950/50 px-2 py-0.5 rounded-lg border border-rose-800/50 cursor-pointer"
                  >
                    Hapus Semua
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2 max-h-56 overflow-y-auto p-1">
                  {capturedImages.map((img, idx) => (
                    <div key={idx} className="relative aspect-3/4 rounded-xl overflow-hidden border border-slate-700 bg-black">
                      <img src={img} alt={`Lembar ${idx + 1}`} className="w-full h-full object-cover" />
                      <span className="absolute bottom-1 left-1 px-1.5 py-0.5 bg-slate-900/80 rounded text-[9px] font-black">
                        #{idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemovePhoto(idx)}
                        className="absolute top-1 right-1 p-1 bg-rose-600 text-white rounded-md cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleSendAll}
                  disabled={isSending}
                  className="w-full flex items-center justify-center gap-2 py-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-600/30 text-white rounded-2xl text-xs font-black shadow-lg shadow-indigo-600/20 transition-colors cursor-pointer"
                >
                  {isSending ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Mengirim ke Laptop...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      <span>Kirim Semua ke Laptop ({capturedImages.length})</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Camera & Gallery Triggers */}
            <div className="grid grid-cols-1 gap-2.5">
              {!liveCameraActive && (
                <button
                  type="button"
                  onClick={startLiveCamera}
                  disabled={cameraStarting}
                  className="w-full flex items-center justify-center gap-2 py-3.5 px-4 bg-indigo-600 hover:bg-indigo-500 text-white rounded-2xl text-xs font-black shadow-lg cursor-pointer transition-all active:scale-98"
                >
                  {cameraStarting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Membuka Kamera Belakang...</span>
                    </>
                  ) : (
                    <>
                      <Video className="w-4 h-4" />
                      <span>{isLjkMode ? 'Buka Kamera LJK (Bingkai 4 Sudut)' : 'Buka Kamera Langsung (Viewfinder)'}</span>
                    </>
                  )}
                </button>
              )}

              <label className="w-full flex items-center justify-center gap-2 py-3.5 px-4 bg-slate-900 hover:bg-slate-800 text-indigo-300 border border-indigo-500/30 rounded-2xl text-xs font-extrabold cursor-pointer transition-colors">
                {isCompressing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4 text-indigo-400" />}
                <span>Ambil Foto via Kamera Sistem (Bawaan HP)</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  multiple
                  onChange={handleCaptureMultiple}
                  className="hidden"
                  disabled={isCompressing || isSending}
                />
              </label>

              <label className="w-full flex items-center justify-center gap-2 py-3.5 px-4 bg-slate-900 hover:bg-slate-800 text-sky-300 border border-sky-500/30 rounded-2xl text-xs font-extrabold cursor-pointer transition-colors">
                {isCompressing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4 text-sky-400" />}
                <span>Pilih Foto / PDF Scan dari Galeri</span>
                <input
                  type="file"
                  accept="image/*,.pdf,application/pdf"
                  multiple
                  onChange={handleCaptureMultiple}
                  className="hidden"
                  disabled={isCompressing || isSending}
                />
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Footer Room Info */}
      <div className="text-center text-[10px] text-slate-500 relative z-10 pt-2 border-t border-slate-800/70 max-w-md mx-auto w-full">
        <span>Room ID: <strong className="font-mono text-slate-300">{targetId || '—'}</strong> • Terkirim: <strong className="text-emerald-400">{sentCount}</strong></span>
      </div>
    </div>
  );
};
