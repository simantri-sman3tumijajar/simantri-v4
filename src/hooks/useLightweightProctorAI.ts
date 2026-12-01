import { useState, useEffect, useRef, useCallback } from 'react';
import { CbtViolationLog, CbtProctorAIConfig } from '../types/cbtSecurity';

export interface UseLightweightProctorAIProps {
  examId: string;
  studentId: string;
  config?: Partial<CbtProctorAIConfig>;
  onAIViolation?: (violation: CbtViolationLog) => void;
  enabled?: boolean;
}

export type ProctorHudStatus = 'AMAN' | 'WAJAH_HILANG' | 'OBJEK_MENCURIGAKAN' | 'MULTI_WAJAH';

export interface ProctorAIStatus {
  isCameraActive: boolean;
  cameraError: string | null;
  faceDetected: boolean;
  faceMissingExceedsGrace: boolean;
  faceCount: number;
  gazeStatus: 'CENTER' | 'LOOKING_LEFT' | 'LOOKING_RIGHT' | 'LOOKING_DOWN' | 'UNKNOWN';
  hudStatus: ProctorHudStatus;
  suspiciousDeviceDetected: boolean;
  lastSnapshotBase64: string | null;
  processingFps: number;
}

const DEFAULT_CONFIG: CbtProctorAIConfig = {
  enabled: true,
  scanIntervalMs: 1500, // 1.5 detik per frame (balance cepat & hemat baterai)
  faceMissingGracePeriodSec: 3, // Ketat 3 detik batas wajah hilang
  maxAllowedGazeAngleDeg: 35,
  enableSecondaryDeviceDetection: true,
  captureViolationSnapshot: true,
  snapshotQuality: 0.35,
};

function playWarningBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
    setTimeout(() => ctx.close().catch(() => {}), 350);
  } catch {
    // Audio playback blocked without gesture - ignore silently
  }
}

export function useLightweightProctorAI({
  examId,
  studentId,
  config: userConfig,
  onAIViolation,
  enabled = true,
}: UseLightweightProctorAIProps) {
  const config = { ...DEFAULT_CONFIG, ...userConfig };

  const [aiStatus, setAiStatus] = useState<ProctorAIStatus>({
    isCameraActive: false,
    cameraError: null,
    faceDetected: true,
    faceMissingExceedsGrace: false,
    faceCount: 1,
    gazeStatus: 'CENTER',
    hudStatus: 'AMAN',
    suspiciousDeviceDetected: false,
    lastSnapshotBase64: null,
    processingFps: 0,
  });

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const faceMissingTimerRef = useRef<number | null>(null);
  const gazeOffCenterSinceRef = useRef<number | null>(null);
  const lastScanTimestampRef = useRef<number>(Date.now());
  const isAnalyzingRef = useRef<boolean>(false);

  const startCamera = useCallback(async () => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setAiStatus((prev) => ({ ...prev, cameraError: 'Browser tidak mendukung akses kamera WebRTC.' }));
        return;
      }

      const constraints: MediaStreamConstraints = {
        video: {
          facingMode: 'user',
          width: { ideal: 320, max: 480 },
          height: { ideal: 240, max: 360 },
          frameRate: { ideal: 15, max: 15 },
        },
        audio: false,
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.disablePictureInPicture = true;
        videoRef.current.onloadedmetadata = () => {
          videoRef.current?.play().catch(() => {});
        };
      }

      setAiStatus((prev) => ({ ...prev, isCameraActive: true, cameraError: null }));
    } catch (err: any) {
      console.warn('[ProctorAI] Camera init failed:', err);
      const errMsg =
        err.name === 'NotAllowedError'
          ? 'Izin kamera ditolak oleh siswa. Kamera wajib aktif selama ujian.'
          : 'Kamera tidak ditemukan atau sedang dipakai aplikasi lain.';
      setAiStatus((prev) => ({ ...prev, isCameraActive: false, cameraError: errMsg }));
    }
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setAiStatus((prev) => ({ ...prev, isCameraActive: false }));
  }, []);

  const captureCompressedFrame = useCallback((): string | null => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return null;

    let canvas = canvasRef.current;
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvasRef.current = canvas;
    }

    canvas.width = 240;
    canvas.height = 180;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillRect(0, canvas.height - 24, canvas.width, 24);
    ctx.fillStyle = '#f8fafc';
    ctx.font = '10px sans-serif';
    ctx.fillText(`${studentId} • ${new Date().toLocaleTimeString('id-ID')}`, 8, canvas.height - 8);

    return canvas.toDataURL('image/jpeg', config.snapshotQuality);
  }, [studentId, config.snapshotQuality]);

  const processFrame = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || isAnalyzingRef.current) return;
    isAnalyzingRef.current = true;

    try {
      const now = Date.now();
      const delta = now - lastScanTimestampRef.current;
      lastScanTimestampRef.current = now;
      const calculatedFps = Number((1000 / Math.max(1, delta)).toFixed(1));

      let detectedFacesCount = 0;
      let gazeDir: 'CENTER' | 'LOOKING_LEFT' | 'LOOKING_RIGHT' | 'LOOKING_DOWN' | 'UNKNOWN' = 'CENTER';
      let secondaryDeviceFound = false;

      if ('FaceDetector' in window) {
        try {
          const detector = new (window as any).FaceDetector({ maxDetectedFaces: 3, fastMode: true });
          const faces = await detector.detect(video);
          detectedFacesCount = faces.length;

          if (detectedFacesCount > 0) {
            const primaryFace = faces[0];
            const box = primaryFace.boundingBox;
            const videoCenterX = video.videoWidth / 2;
            const videoCenterY = video.videoHeight / 2;
            const faceCenterX = box.x + box.width / 2;
            const faceCenterY = box.y + box.height / 2;
            const yawRatio = (faceCenterX - videoCenterX) / Math.max(1, video.videoWidth / 2);
            const pitchRatio = (faceCenterY - videoCenterY) / Math.max(1, video.videoHeight / 2);

            if (yawRatio > 0.38) {
              gazeDir = 'LOOKING_RIGHT';
            } else if (yawRatio < -0.38) {
              gazeDir = 'LOOKING_LEFT';
            } else if (pitchRatio > 0.38) {
              gazeDir = 'LOOKING_DOWN';
            } else {
              gazeDir = 'CENTER';
            }
          }
        } catch {
          detectedFacesCount = 1;
        }
      } else {
        let canvas = canvasRef.current;
        if (!canvas) {
          canvas = document.createElement('canvas');
          canvasRef.current = canvas;
        }
        canvas.width = 80;
        canvas.height = 60;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(video, 0, 0, 80, 60);
          const imgData = ctx.getImageData(0, 0, 80, 60);
          const data = imgData.data;

          let skinPixelCount = 0;
          let skinCenterXSum = 0;
          let skinCenterYSum = 0;
          let maxBrightGlare = 0;

          for (let i = 0; i < data.length; i += 4) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];

            if (r > 60 && g > 40 && b > 20 && r > g && r > b && Math.abs(r - g) > 15) {
              skinPixelCount++;
              const pixelIndex = i / 4;
              skinCenterXSum += pixelIndex % 80;
              skinCenterYSum += Math.floor(pixelIndex / 80);
            }

            const brightness = (r + g + b) / 3;
            if (brightness > 242) {
              maxBrightGlare++;
            }
          }

          if (skinPixelCount > 140) {
            detectedFacesCount = 1;
            const avgX = skinCenterXSum / skinPixelCount;
            const avgY = skinCenterYSum / skinPixelCount;
            const yawRatio = (avgX - 40) / 40;
            const pitchRatio = (avgY - 30) / 30;

            if (yawRatio > 0.38) gazeDir = 'LOOKING_RIGHT';
            else if (yawRatio < -0.38) gazeDir = 'LOOKING_LEFT';
            else if (pitchRatio > 0.42) gazeDir = 'LOOKING_DOWN';
            else gazeDir = 'CENTER';
          } else {
            detectedFacesCount = 0;
          }

          if (maxBrightGlare > 75 && config.enableSecondaryDeviceDetection) {
            secondaryDeviceFound = true;
          }
        }
      }

      // Case A: Face Missing (> faceMissingGracePeriodSec = 3s freezes exam)
      let faceMissingExceedsGrace = false;
      if (detectedFacesCount === 0) {
        if (!faceMissingTimerRef.current) {
          faceMissingTimerRef.current = now;
        } else {
          const elapsedSec = (now - faceMissingTimerRef.current) / 1000;
          if (elapsedSec >= config.faceMissingGracePeriodSec) {
            faceMissingExceedsGrace = true;
            playWarningBeep();
            const snapshot = config.captureViolationSnapshot ? captureCompressedFrame() : undefined;
            onAIViolation?.({
              id: `ai_viol_${now}`,
              timestamp: now,
              isoTime: new Date(now).toISOString(),
              type: 'FACE_LOST',
              severity: 'high',
              description: `Wajah siswa tidak terdeteksi di kamera depan selama lebih dari ${config.faceMissingGracePeriodSec} detik.`,
              currentQuestionIndex: 0,
              remainingTimeSeconds: 0,
              snapshotBase64: snapshot || undefined,
            });
          }
        }
      } else {
        faceMissingTimerRef.current = null;
      }

      // Case B: Multi-Person Detected (> 1 Face)
      if (detectedFacesCount > 1) {
        playWarningBeep();
        const snapshot = config.captureViolationSnapshot ? captureCompressedFrame() : undefined;
        onAIViolation?.({
          id: `ai_multi_${now}`,
          timestamp: now,
          isoTime: new Date(now).toISOString(),
          type: 'MULTI_FACE',
          severity: 'critical',
          description: `Terdeteksi lebih dari satu orang (${detectedFacesCount} wajah) di area kamera pengawasan.`,
          currentQuestionIndex: 0,
          remainingTimeSeconds: 0,
          snapshotBase64: snapshot || undefined,
        });
      }

      // Case C: Head Pose / Gaze Off-Center > 3 seconds
      if (gazeDir !== 'CENTER' && detectedFacesCount > 0) {
        if (!gazeOffCenterSinceRef.current) {
          gazeOffCenterSinceRef.current = now;
        } else if ((now - gazeOffCenterSinceRef.current) / 1000 >= 3) {
          playWarningBeep();
          const snapshot = config.captureViolationSnapshot ? captureCompressedFrame() : undefined;
          onAIViolation?.({
            id: `ai_gaze_${now}`,
            timestamp: now,
            isoTime: new Date(now).toISOString(),
            type: 'GAZE_SUSPICIOUS',
            severity: 'medium',
            description: `Pandangan atau arah kepala siswa terdeteksi menoleh ke luar layar HP (${gazeDir}) > 3 detik.`,
            currentQuestionIndex: 0,
            remainingTimeSeconds: 0,
            snapshotBase64: snapshot || undefined,
          });
          gazeOffCenterSinceRef.current = now;
        }
      } else {
        gazeOffCenterSinceRef.current = null;
      }

      // Case D: Secondary Device / Glare Reflection
      if (secondaryDeviceFound) {
        playWarningBeep();
        const snapshot = config.captureViolationSnapshot ? captureCompressedFrame() : undefined;
        onAIViolation?.({
          id: `ai_device_${now}`,
          timestamp: now,
          isoTime: new Date(now).toISOString(),
          type: 'SECONDARY_DEVICE',
          severity: 'high',
          description: 'Terdeteksi pantulan cahaya / indikasi layar smartphone kedua di dekat peserta.',
          currentQuestionIndex: 0,
          remainingTimeSeconds: 0,
          snapshotBase64: snapshot || undefined,
        });
      }

      let hudStatus: ProctorHudStatus = 'AMAN';
      if (detectedFacesCount > 1) hudStatus = 'MULTI_WAJAH';
      else if (detectedFacesCount === 0) hudStatus = 'WAJAH_HILANG';
      else if (secondaryDeviceFound || gazeDir !== 'CENTER') hudStatus = 'OBJEK_MENCURIGAKAN';

      setAiStatus({
        isCameraActive: true,
        cameraError: null,
        faceDetected: detectedFacesCount > 0,
        faceMissingExceedsGrace,
        faceCount: detectedFacesCount,
        gazeStatus: gazeDir,
        hudStatus,
        suspiciousDeviceDetected: secondaryDeviceFound,
        lastSnapshotBase64: null,
        processingFps: calculatedFps,
      });
    } catch (err) {
      console.warn('[ProctorAI] Frame evaluation error:', err);
    } finally {
      isAnalyzingRef.current = false;
    }
  }, [config, captureCompressedFrame, onAIViolation]);

  useEffect(() => {
    if (!enabled) return;

    startCamera();

    timerRef.current = setInterval(() => {
      processFrame();
    }, config.scanIntervalMs);

    return () => {
      stopCamera();
    };
  }, [enabled, config.scanIntervalMs, startCamera, stopCamera, processFrame]);

  return {
    videoRef,
    aiStatus,
    startCamera,
    stopCamera,
    captureCompressedFrame,
  };
}
