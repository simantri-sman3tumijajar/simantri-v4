import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  ShieldAlert,
  Lock,
  Clock,
  Camera,
  ChevronRight,
  ChevronLeft,
  CheckCircle2,
  KeyRound,
  Activity,
  Timer,
  AlertTriangle,
  Wifi,
  WifiOff,
  MapPin,
  Fingerprint,
  Eye,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { CbtQuestionItem, CbtViolationLog, CbtStudentAnswerState } from '../types/cbtSecurity';
import { useMobileLockdown } from '../hooks/useMobileLockdown';
import { useLightweightProctorAI } from '../hooks/useLightweightProctorAI';
import { useZeroCaptureGuard } from '../hooks/useZeroCaptureGuard';
import { generateDeterministicStudentExam, RandomizedQuestion } from '../utils/questionRandomizer';
import {
  verifyStudentGeofence,
  detectVpnOrProxyAnomaly,
  generateDeviceFingerprint,
  startContinuousGeofenceWatch,
  verifyServerNetworkIntegrity,
  verifyIpPrefixRestriction,
} from '../utils/accessNetworkSecurity';
import { saveAnswerOfflineFirst, loadAllSavedAnswers, saveExamResumeState, loadExamResumeState, drainSyncQueue } from '../utils/offlineExamStorage';
import { CbtDynamicMovingWatermark } from './CbtDynamicMovingWatermark';
import { CbtInstantPrivacyOverlay } from './CbtInstantPrivacyOverlay';
import { CbtCanvasQuestionRenderer } from './CbtCanvasQuestionRenderer';
import { upsertStoreRecord, subscribeStoreRecord, subscribeStoreCollection } from '../utils/localRealtimeStore';

export interface CbtMobileSecureExamContainerProps {
  examId: string;
  examTitle: string;
  studentId: string;
  studentName: string;
  nisn: string;
  participantNumber?: string;
  className: string;
  rawQuestions: CbtQuestionItem[];
  durationMinutes?: number;
  proctorPin?: string;
  schoolLatitude?: number;
  schoolLongitude?: number;
  maxRadiusMeters?: number;
  onFinishExam?: (finalAnswers: Record<string, CbtStudentAnswerState>) => void;
  onExit?: () => void;
}

export const CbtMobileSecureExamContainer: React.FC<CbtMobileSecureExamContainerProps> = ({
  examId,
  examTitle,
  studentId,
  studentName,
  nisn,
  participantNumber,
  className,
  rawQuestions,
  durationMinutes = 60,
  proctorPin = '482910',
  schoolLatitude = -4.48492,
  schoolLongitude = 105.15823,
  maxRadiusMeters = 250,
  onFinishExam,
}) => {
  // 1. Pilar 3: Seeded Deterministic Randomization
  const randomizedExam: RandomizedQuestion[] = useMemo(() => {
    return generateDeterministicStudentExam(rawQuestions, studentId, examId, true);
  }, [rawQuestions, studentId, examId]);

  // State Management
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [answers, setAnswers] = useState<Record<string, CbtStudentAnswerState>>({});
  const [remainingSeconds, setRemainingSeconds] = useState<number>(durationMinutes * 60);
  const [questionSecondsLeft, setQuestionSecondsLeft] = useState<number>(90);
  const [expiredQuestionIds, setExpiredQuestionIds] = useState<Record<string, boolean>>({});
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);
  const [violationLogs, setViolationLogs] = useState<CbtViolationLog[]>([]);
  const [showLogDrawer, setShowLogDrawer] = useState<boolean>(false);
  const [networkAlert, setNetworkAlert] = useState<string | null>(null);

  // Live Proctor PIN Sync & Single Session Lock
  const [liveProctorPin, setLiveProctorPin] = useState<string>(proctorPin);
  const [concurrentConflictReason, setConcurrentConflictReason] = useState<string | null>(null);
  const sessionTokenRef = useRef<string>(
    `cbt_sess_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  );
  const lastGeoViolationAtRef = useRef<number>(0);

  // Supervisor PIN Input State for Locked Screen
  const [enteredPin, setEnteredPin] = useState<string>('');
  const [pinError, setPinError] = useState<string | null>(null);

  // Pilar 4: Device Fingerprint & Security Verification States
  const [fingerprint, setFingerprint] = useState<any>(null);
  const [verifiedIp, setVerifiedIp] = useState<string>('0.0.0.0');
  const [geofenceStatus, setGeofenceStatus] = useState<string>('Memverifikasi GPS...');
  const [vpnStatus, setVpnStatus] = useState<string>('Memeriksa Tunneling...');

  // 2. Pilar 1: Mobile Browser Lockdown Hook
  const {
    strikeCount,
    lockState,
    setLockState,
    isPrivacyOverlayActive,
    setIsPrivacyOverlayActive,
    lastViolation,
    enterFullscreen,
    unlockBySupervisor,
    registerViolation,
  } = useMobileLockdown({
    examId,
    studentId,
    studentName,
    nisn,
    maxStrikesBeforeLock: 3,
    maxStrikesTotal: 6,
    onViolationLogged: (v) => {
      setViolationLogs((prev) => [v, ...prev.slice(0, 49)]);
    },
    onLocked: (_state, reason) => {
      saveExamResumeState({
        examId,
        studentId,
        currentQuestionIndex: currentIndex,
        remainingSeconds,
        isLocked: true,
        lockReason: reason,
        strikeCount,
        lastActiveTimestamp: Date.now(),
      });
    },
  });

  // 3. Zero-Capture Blackout, Gyroscope Angle & Dead-Man's Switch Engine
  const [requireTouchHold, setRequireTouchHold] = useState<boolean>(true);
  const {
    isBlackoutActive,
    blackoutReason,
    isTouchHoldRevealed,
    isGyroAngleViolation,
    triggerInstantBlackout,
    clearBlackout,
    handleHoldStart,
    handleHoldEnd,
  } = useZeroCaptureGuard({
    enabled: lockState !== 'BLOCKED_PERMANENT',
    requireTouchHold,
    enableGyroLock: true,
    onViolation: (vType, reason, severity) => {
      registerViolation(vType, reason, severity);
    },
  });

  // 4. Lightweight Front Camera AI Proctor Hook (Client-Side Edge Pixel Check)
  const { videoRef, aiStatus } = useLightweightProctorAI({
    examId,
    studentId,
    config: {
      scanIntervalMs: 1500,
      faceMissingGracePeriodSec: 3,
      maxAllowedGazeAngleDeg: 35,
      captureViolationSnapshot: true,
      snapshotQuality: 0.35,
    },
    onAIViolation: (v) => {
      if (v.type === 'SECONDARY_DEVICE' || v.type === 'FACE_LOST') {
        triggerInstantBlackout(v.description);
      }
      registerViolation(v.type, v.description, v.severity);
      setViolationLogs((prev) => [v, ...prev.slice(0, 49)]);
    },
  });

  // Active question in memory (One Question Per Screen)
  const activeQuestion = randomizedExam[currentIndex];
  const isExamFrozen =
    aiStatus.faceMissingExceedsGrace &&
    lockState !== 'LOCKED_PROCTOR_PIN' &&
    lockState !== 'BLOCKED_PERMANENT';
  const isActiveQuestionExpired = Boolean(
    activeQuestion && expiredQuestionIds[activeQuestion.originalId]
  );

  // Sync live 6-digit Proctor PIN from local real-time store
  useEffect(() => {
    setLiveProctorPin(proctorPin);
  }, [proctorPin]);

  useEffect(() => {
    try {
      const unsub = subscribeStoreRecord<Record<string, any>>('exam_settings', 'security_pin', (snap) => {
        if (snap.exists && snap.data) {
          const data = snap.data;
          if (data?.activePin && /^\d{6}$/.test(String(data.activePin))) {
            setLiveProctorPin(String(data.activePin));
          }
        }
      });
      return () => unsub();
    } catch {
      return undefined;
    }
  }, []);

  // Rehydrate answers, fingerprint, geofence & network verification on load
  useEffect(() => {
    let stopGeoWatch: (() => void) | null = null;
    let cancelled = false;

    async function initStorageAndSecurity() {
      const fp = generateDeviceFingerprint();
      if (!cancelled) {
        setFingerprint(fp);
        setVerifiedIp((prev) => (prev === '0.0.0.0' ? fp.visitorId : prev));
      }

      const savedAnswers = await loadAllSavedAnswers(examId, studentId);
      if (!cancelled && savedAnswers && Object.keys(savedAnswers).length > 0) {
        setAnswers(savedAnswers);
      }

      const resume = loadExamResumeState(examId, studentId);
      if (!cancelled && resume) {
        if (resume.isLocked) {
          setLockState('LOCKED_PROCTOR_PIN');
        }
        if (resume.currentQuestionIndex < randomizedExam.length) {
          setCurrentIndex(resume.currentQuestionIndex);
        }
        if (resume.remainingSeconds > 0) {
          setRemainingSeconds(resume.remainingSeconds);
        }
      }

      // Initial Geofence check
      const geo = await verifyStudentGeofence({
        enabled: true,
        schoolLatitude,
        schoolLongitude,
        maxRadiusMeters,
        strictIpValidation: false,
        allowedIpPrefixes: [],
      });
      if (!cancelled) {
        setGeofenceStatus(geo.message);
        if (!geo.allowed && geo.distanceMeters > maxRadiusMeters) {
          lastGeoViolationAtRef.current = Date.now();
          registerViolation('GEOFENCE_BREACH', geo.message, 'high');
        }
      }

      // Continuous watchPosition geofence monitoring
      stopGeoWatch = startContinuousGeofenceWatch(
        {
          enabled: true,
          schoolLatitude,
          schoolLongitude,
          maxRadiusMeters,
          strictIpValidation: false,
          allowedIpPrefixes: [],
        },
        (geoUpdate) => {
          if (cancelled) return;
          setGeofenceStatus(geoUpdate.message);
          if (
            !geoUpdate.allowed &&
            geoUpdate.distanceMeters > maxRadiusMeters &&
            Date.now() - lastGeoViolationAtRef.current > 20000
          ) {
            lastGeoViolationAtRef.current = Date.now();
            registerViolation('GEOFENCE_BREACH', geoUpdate.message, 'high');
          }
        }
      );

      // Client + Server Network & IP verification
      const [vpn, serverNet] = await Promise.all([
        detectVpnOrProxyAnomaly(),
        verifyServerNetworkIntegrity(),
      ]);
      if (cancelled) return;

      if (serverNet.success && serverNet.ipAddress) {
        setVerifiedIp(serverNet.ipAddress);
      }

      const ipCheck = verifyIpPrefixRestriction(serverNet.ipAddress, []);
      const combinedReasons = [
        ...(vpn.isSuspicious ? vpn.reasons : []),
        ...(serverNet.isSuspicious ? serverNet.reasons : []),
        ...(!ipCheck.allowed && ipCheck.reason ? [ipCheck.reason] : []),
      ];

      if (combinedReasons.length > 0) {
        const msg = combinedReasons.join(', ');
        setVpnStatus(`Peringatan: ${msg}`);
        registerViolation('VPN_PROXY_DETECTED', msg, 'high');
      } else {
        setVpnStatus(
          serverNet.success
            ? `Jaringan Terverifikasi (${serverNet.ipAddress})`
            : 'Jaringan Terverifikasi (Normal)'
        );
      }
    }

    initStorageAndSecurity();

    const netPoll = setInterval(async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const serverNet = await verifyServerNetworkIntegrity();
      if (cancelled) return;
      if (serverNet.success && serverNet.ipAddress) {
        setVerifiedIp(serverNet.ipAddress);
      }
      if (serverNet.isSuspicious) {
        const msg = serverNet.reasons.join(', ') || 'Anomali IP/Proxy terdeteksi oleh server.';
        setVpnStatus(`Peringatan: ${msg}`);
        registerViolation('VPN_PROXY_DETECTED', msg, 'high');
      }
    }, 60000);

    return () => {
      cancelled = true;
      stopGeoWatch?.();
      clearInterval(netPoll);
    };
  }, [
    examId,
    studentId,
    randomizedExam.length,
    schoolLatitude,
    schoolLongitude,
    maxRadiusMeters,
    registerViolation,
    setLockState,
  ]);

  // Single Device Session Lock via local real-time store (cbt_sessions/${examId}_${studentId})
  useEffect(() => {
    if (!studentId || !isOnline) return;
    const sessionDocId = `${examId || 'cbt'}_${studentId}`;
    const currentToken = sessionTokenRef.current;

    upsertStoreRecord(
      'cbt_sessions',
      sessionDocId,
      {
        id: sessionDocId,
        examId: examId || 'cbt',
        studentId,
        studentName,
        nisn,
        className,
        sessionToken: currentToken,
        deviceFingerprint: fingerprint?.visitorId || 'pending',
        ipAddress: verifiedIp,
        status: lockState,
        lastHeartbeat: Date.now(),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    ).catch(() => {});

    const unsub = subscribeStoreRecord<Record<string, any>>('cbt_sessions', sessionDocId, (snap) => {
      if (!snap.exists || !snap.data) return;
      const data = snap.data;
      if (data?.sessionToken && data.sessionToken !== currentToken) {
        const conflictMsg = 'Akun dibuka di perangkat/browser lain. Sesi ini dikunci demi keamanan ujian.';
        setConcurrentConflictReason(conflictMsg);
        registerViolation('CONCURRENT_SESSION', conflictMsg, 'critical');
        setLockState('LOCKED_PROCTOR_PIN');
      }
    });

    const heartbeat = setInterval(() => {
      upsertStoreRecord(
        'cbt_sessions',
        sessionDocId,
        {
          lastHeartbeat: Date.now(),
          status: lockState,
          ipAddress: verifiedIp,
        },
        { merge: true }
      ).catch(() => {});
    }, 25000);

    return () => {
      unsub();
      clearInterval(heartbeat);
    };
  }, [examId, studentId, studentName, nisn, className, isOnline, fingerprint, verifiedIp, lockState, registerViolation, setLockState]);

  // Online / Offline Listeners & Sync Queue Auto-Drain
  useEffect(() => {
    const handleOnline = async () => {
      setIsOnline(true);
      setNetworkAlert('Koneksi kembali stabil. Mengunggah sinkronisasi antrean...');
      const result = await drainSyncQueue(async () => true);
      setPendingSyncCount(result.remaining);
      setTimeout(() => setNetworkAlert(null), 3000);
    };

    const handleOffline = () => {
      setIsOnline(false);
      setNetworkAlert('Mode Offline Sementara - Jawaban Tersimpan di Perangkat');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Live Proctor Remote Intervention Listener
  useEffect(() => {
    if (!studentId) return;

    try {
      const unsub = subscribeStoreCollection<Record<string, any>>('cbt_proctor_commands', (_records, changes) => {
        changes.forEach((change) => {
          if (change.type === 'added' || change.type === 'modified') {
            const data = change.data;
            if (data && (data.studentId === studentId || data.studentId === 'ALL')) {
              if (Date.now() - (data.timestamp || 0) > 900000) return;

              if (data.command === 'REMOTE_UNLOCK') {
                setLockState('ACTIVE');
                setConcurrentConflictReason(null);
                setIsPrivacyOverlayActive(false);
                setNetworkAlert('Ujian Anda telah dibuka dari jarak jauh oleh Pengawas.');
                setTimeout(() => setNetworkAlert(null), 4000);
              } else if (data.command === 'PUSH_WARNING_MESSAGE') {
                const msg = data.params?.warningMessage || 'Harap fokus ke layar ujian!';
                setNetworkAlert(`PERINGATAN PENGAWAS: ${msg}`);
                if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
                  try {
                    navigator.vibrate([200, 100, 200]);
                  } catch {}
                }
              } else if (data.command === 'PAUSE_EXAM') {
                setLockState('LOCKED_PROCTOR_PIN');
                setNetworkAlert('Ujian dijeda sementara oleh Pengawas Ruang.');
              } else if (data.command === 'RESUME_EXAM') {
                setLockState('ACTIVE');
                setConcurrentConflictReason(null);
                setIsPrivacyOverlayActive(false);
                setNetworkAlert('Ujian dilanjutkan kembali oleh Pengawas.');
                setTimeout(() => setNetworkAlert(null), 3000);
              } else if (data.command === 'ADD_EXTRA_TIME') {
                const extra = (data.params?.extraMinutes || 10) * 60;
                setRemainingSeconds((prev) => prev + extra);
                setNetworkAlert(`Waktu ujian Anda ditambahkan +${data.params?.extraMinutes || 10} menit.`);
                setTimeout(() => setNetworkAlert(null), 4000);
              } else if (data.command === 'DISQUALIFY') {
                setLockState('BLOCKED_PERMANENT');
                setNetworkAlert(
                  `SESI DIAKHIRI: ${data.params?.disqualificationReason || 'Didiskualifikasi oleh Pengawas.'}`
                );
              }
            }
          }
        });
      });

      return () => unsub();
    } catch (e) {
      console.warn('[CbtMobileContainer] Proctor listener exception:', e);
    }
  }, [studentId, setLockState, setIsPrivacyOverlayActive]);

  // Reset per-question countdown when switching questions
  useEffect(() => {
    if (!activeQuestion) return;
    if (expiredQuestionIds[activeQuestion.originalId]) {
      setQuestionSecondsLeft(0);
    } else {
      setQuestionSecondsLeft(activeQuestion.waktuMaksimalDetik || 90);
    }
  }, [currentIndex, activeQuestion?.originalId, activeQuestion?.waktuMaksimalDetik]);

  // Dual-Timer Countdown: Global Exam Timer + Strict Per-Question Timer
  useEffect(() => {
    if (lockState === 'LOCKED_PROCTOR_PIN' || lockState === 'BLOCKED_PERMANENT' || isExamFrozen) return;

    const timer = setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          onFinishExam?.(answers);
          return 0;
        }
        return prev - 1;
      });

      if (activeQuestion && !expiredQuestionIds[activeQuestion.originalId]) {
        setQuestionSecondsLeft((prev) => {
          if (prev <= 1) {
            setExpiredQuestionIds((map) => ({
              ...map,
              [activeQuestion.originalId]: true,
            }));
            setNetworkAlert(`Batas waktu Soal No. ${activeQuestion.studentQuestionNumber} habis dan terkunci.`);
            setTimeout(() => setNetworkAlert(null), 3000);
            if (currentIndex < randomizedExam.length - 1) {
              setCurrentIndex((idx) => Math.min(randomizedExam.length - 1, idx + 1));
            }
            return 0;
          }
          return prev - 1;
        });
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [
    lockState,
    isExamFrozen,
    answers,
    onFinishExam,
    activeQuestion,
    expiredQuestionIds,
    currentIndex,
    randomizedExam.length,
  ]);

  // Format timers
  const formattedTime = useMemo(() => {
    const hours = Math.floor(remainingSeconds / 3600);
    const mins = Math.floor((remainingSeconds % 3600) / 60);
    const secs = remainingSeconds % 60;
    return `${hours > 0 ? `${hours}:` : ''}${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }, [remainingSeconds]);

  const formattedQuestionTime = useMemo(() => {
    const mins = Math.floor(questionSecondsLeft / 60);
    const secs = questionSecondsLeft % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }, [questionSecondsLeft]);

  // Answer Selection Action
  const handleSelectOption = async (chosenDisplayLabel: 'A' | 'B' | 'C' | 'D' | 'E', originalIndex: number) => {
    if (
      !activeQuestion ||
      lockState === 'LOCKED_PROCTOR_PIN' ||
      lockState === 'BLOCKED_PERMANENT' ||
      isExamFrozen ||
      isActiveQuestionExpired
    ) {
      return;
    }

    const newAnswer: CbtStudentAnswerState = {
      questionId: activeQuestion.originalId,
      selectedOptionOriginalIndex: originalIndex,
      selectedOptionKey: chosenDisplayLabel,
      savedAt: Date.now(),
      isRagu: false,
      timeSpentSeconds: Math.max(0, (activeQuestion.waktuMaksimalDetik || 90) - questionSecondsLeft),
      isSynced: isOnline,
    };

    setAnswers((prev) => ({ ...prev, [activeQuestion.originalId]: newAnswer }));

    await saveAnswerOfflineFirst(examId, studentId, activeQuestion.originalId, newAnswer);

    saveExamResumeState({
      examId,
      studentId,
      currentQuestionIndex: currentIndex,
      remainingSeconds,
      isLocked: false,
      lockReason: '',
      strikeCount,
      lastActiveTimestamp: Date.now(),
    });

    if (!isOnline) {
      setPendingSyncCount((prev) => prev + 1);
    } else {
      try {
        const docId = `${examId || 'cbt'}_${studentId}`;
        upsertStoreRecord(
          'cbt_student_answers',
          docId,
          {
            id: docId,
            examId: examId || 'cbt',
            studentId,
            studentName,
            className,
            currentQuestionIndex: currentIndex,
            remainingSeconds,
            answers: {
              [activeQuestion.originalId]: newAnswer,
            },
            lastAnsweredAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch(() => {});

        upsertStoreRecord(
          'exam_activity_logs',
          `${studentId}_log`,
          {
            id: `${studentId}_log`,
            examId: examId || 'cbt',
            studentId,
            studentName,
            className,
            currentQuestion: currentIndex + 1,
            remainingTimeSeconds: remainingSeconds,
            answeredCount: Object.keys(answers).length + 1,
            lastActiveTimestamp: Date.now(),
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch(() => {});
      } catch {}
    }
  };

  // Supervisor PIN Unlock Submit (validated against live Proctor PIN)
  const handleVerifySupervisorPin = useCallback(() => {
    const res = unlockBySupervisor(enteredPin, liveProctorPin);
    if (res.success) {
      setPinError(null);
      setEnteredPin('');
      setConcurrentConflictReason(null);
      enterFullscreen();
      // Re-claim session token in local store on unlock
      if (isOnline) {
        const sessionDocId = `${examId || 'cbt'}_${studentId}`;
        upsertStoreRecord(
          'cbt_sessions',
          sessionDocId,
          {
            sessionToken: sessionTokenRef.current,
            status: 'ACTIVE',
            lastHeartbeat: Date.now(),
          },
          { merge: true }
        ).catch(() => {});
      }
    } else {
      setPinError(res.message);
    }
  }, [enteredPin, liveProctorPin, unlockBySupervisor, enterFullscreen, isOnline, examId, studentId]);

  const hudBadgeConfig = useMemo(() => {
    if (aiStatus.hudStatus === 'WAJAH_HILANG') {
      return {
        label: 'Peringatan: Wajah Tidak Terlihat',
        cls: 'text-red-400 animate-pulse',
      };
    }
    if (aiStatus.hudStatus === 'OBJEK_MENCURIGAKAN' || aiStatus.hudStatus === 'MULTI_WAJAH') {
      return {
        label: 'Terdeteksi Objek Mencurigakan',
        cls: 'text-amber-300 animate-pulse',
      };
    }
    return {
      label: 'Aman',
      cls: 'text-emerald-400',
    };
  }, [aiStatus.hudStatus]);

  return (
    <div
      className="cbt-lockdown-surface relative min-h-screen bg-slate-100 flex flex-col font-sans select-none overflow-x-hidden touch-manipulation"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Dynamic Moving Watermark: Anti-Photo Protection */}
      <CbtDynamicMovingWatermark
        studentName={studentName}
        nisn={nisn}
        participantNumber={participantNumber || nisn || studentId}
        studentId={studentId}
        ipAddress={verifiedIp}
      />

      {/* Instant 0ms Pure #000000 Zero-Capture Curtain (#security-blackout-curtain) */}
      <CbtInstantPrivacyOverlay
        isActive={isPrivacyOverlayActive || isBlackoutActive}
        isGyroAngleLock={isGyroAngleViolation}
        onRestoreFullscreen={() => {
          clearBlackout();
          enterFullscreen();
        }}
        reason={blackoutReason || lastViolation?.description}
        strikeCount={strikeCount}
      />

      {/* PiP AI Proctor Camera Video Stream */}
      <div className="fixed bottom-3 right-3 z-30 w-28 h-36 rounded-xl overflow-hidden shadow-2xl border-2 border-indigo-500/80 bg-slate-900 pointer-events-auto">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          disablePictureInPicture
          controlsList="nodownload noplaybackrate"
          className="w-full h-full object-cover transform -scale-x-100"
        />
        <div className="absolute top-1 left-1 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-950/85 text-[9px] font-mono font-bold text-emerald-400">
          <Camera className="w-2.5 h-2.5" />
          <span>AI {aiStatus.processingFps} FPS</span>
        </div>
        <div className="absolute bottom-1 inset-x-1 px-1 py-0.5 rounded bg-slate-950/90 text-center text-[8px] font-bold leading-tight">
          <span className={hudBadgeConfig.cls}>{hudBadgeConfig.label}</span>
        </div>
      </div>

      {/* Auto-Freeze Overlay when Face Missing > 3s */}
      {isExamFrozen && (
        <div className="fixed inset-0 z-30 bg-slate-950/80 backdrop-blur-sm flex justify-center p-4 sm:p-6 overflow-y-auto">
          <div className="max-w-sm w-full bg-slate-900 border-2 border-red-500 rounded-2xl p-5 text-center text-white space-y-3 shadow-2xl my-auto max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain">
            <div className="w-12 h-12 rounded-xl bg-red-500/20 text-red-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6 animate-pulse" />
            </div>
            <h3 className="text-sm font-bold text-red-300">
              Pengerjaan Dibekukan Sementara
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              Peringatan: Wajah tidak terlihat di kamera depan selama lebih dari 3 detik. Posisikan wajah Anda kembali menghadap kamera untuk melanjutkan ujian.
            </p>
          </div>
        </div>
      )}

      {/* Top Header: Security, Dual-Timer, Network & Strike Telemetry */}
      <header className="sticky top-0 z-10 bg-slate-900 text-white px-4 py-2.5 shadow-md border-b border-slate-800">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-indigo-600 flex items-center justify-center font-black text-xs shrink-0">
              M
            </div>
            <div className="min-w-0">
              <h1 className="text-xs font-bold leading-tight truncate max-w-[140px] sm:max-w-xs">
                {examTitle}
              </h1>
              <p className="text-[10px] text-slate-400 font-mono truncate">
                {studentName} ({className})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Network indicator */}
            <div
              className={`hidden sm:flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold border ${
                isOnline
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/20 text-amber-300 border-amber-500/30'
              }`}
            >
              {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              <span>{isOnline ? 'Online' : `Antrean (${pendingSyncCount})`}</span>
            </div>

            {/* Global Countdown Timer */}
            <div
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-mono font-bold text-xs ${
                remainingSeconds < 300
                  ? 'bg-red-500/20 text-red-400 border border-red-500/30 animate-pulse'
                  : 'bg-slate-800 text-slate-200 border border-slate-700'
              }`}
              title="Sisa Waktu Total Ujian"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{formattedTime}</span>
            </div>

            {/* Strike Counter Badge */}
            <div
              onClick={() => setShowLogDrawer(true)}
              className={`cursor-pointer flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold border transition-all ${
                strikeCount === 0
                  ? 'bg-slate-800 text-slate-300 border-slate-700'
                  : strikeCount < 3
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : 'bg-red-500/20 text-red-300 border-red-500/40 animate-pulse'
              }`}
            >
              <ShieldAlert className="w-3 h-3" />
              <span>{strikeCount}/6</span>
            </div>
          </div>
        </div>

        {/* Temporary Network Status Flash Notification */}
        {networkAlert && (
          <div className="mt-1.5 px-2 py-1 bg-amber-500/20 border border-amber-500/30 rounded text-[11px] text-amber-200 text-center font-medium">
            {networkAlert}
          </div>
        )}
      </header>

      {/* Main One-Question Container (DOM Isolated + Canvas Question Text) */}
      <main className="flex-1 min-w-0 max-w-2xl w-full mx-auto p-4 flex flex-col justify-between">
        {activeQuestion ? (
          <div className="space-y-4">
            {/* Question Progress, Per-Question Timer & Category */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <span className="px-3 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-700 font-bold text-xs">
                  Soal {activeQuestion.studentQuestionNumber} dari {randomizedExam.length}
                </span>
                <span
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-mono font-bold text-xs border ${
                    isActiveQuestionExpired
                      ? 'bg-red-50 text-red-700 border-red-200'
                      : questionSecondsLeft <= 15
                      ? 'bg-amber-50 text-amber-700 border-amber-300 animate-pulse'
                      : 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                  title="Batas Waktu Per Soal"
                >
                  <Timer className="w-3.5 h-3.5" />
                  <span>{isActiveQuestionExpired ? 'Waktu Habis' : formattedQuestionTime}</span>
                </span>
              </div>
              <span className="text-[11px] text-slate-500 font-medium flex items-center gap-1">
                <MapPin className="w-3 h-3 text-slate-400" />
                {activeQuestion.kategori || 'Umum'}
              </span>
            </div>

            {/* Question & Options Content Rendered via Recycled Optical Strobe Canvas (Dead-Man's Switch) */}
            <div className="bg-slate-950 p-3.5 sm:p-5 rounded-2xl shadow-lg border border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
                <span className="flex items-center gap-1.5 text-emerald-400 font-bold">
                  <Eye className="w-3.5 h-3.5" />
                  {isTouchHoldRevealed ? 'CANVAS TERBUKA (OPTICAL STROBE AKTIF)' : 'BLACKOUT #000000 (ZERO-CAPTURE ARMED)'}
                </span>
                <button
                  type="button"
                  onClick={() => setRequireTouchHold((p) => !p)}
                  className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
                >
                  {requireTouchHold ? 'Mode Tahan Jari' : 'Mode Baca'}
                </button>
              </div>

              {activeQuestion.gambarUrl && isTouchHoldRevealed && (
                <img
                  src={activeQuestion.gambarUrl}
                  alt="Soal"
                  className="max-h-48 rounded-lg object-contain mx-auto pointer-events-none"
                />
              )}
              <CbtCanvasQuestionRenderer
                text={activeQuestion.pertanyaan}
                questionNumber={activeQuestion.studentQuestionNumber}
                options={activeQuestion.options.map((o) => ({ label: o.displayLabel, text: o.text }))}
                selectedOptionLabel={answers[activeQuestion.originalId]?.selectedOptionKey}
                isRevealed={isTouchHoldRevealed}
                opticalStrobeEnabled={true}
              />

              {/* Ergonomic Biometric Touch-Hold Dead-Man's Switch Sensor Bar */}
              {requireTouchHold && (
                <button
                  type="button"
                  onTouchStart={handleHoldStart}
                  onTouchEnd={handleHoldEnd}
                  onTouchCancel={handleHoldEnd}
                  onMouseDown={handleHoldStart}
                  onMouseUp={handleHoldEnd}
                  onMouseLeave={handleHoldEnd}
                  onContextMenu={(e) => e.preventDefault()}
                  className={`w-full py-3.5 px-4 rounded-xl border-2 font-black text-xs tracking-wide uppercase flex items-center justify-center gap-2 transition-none select-none cursor-pointer ${
                    isTouchHoldRevealed
                      ? 'bg-emerald-600 text-white border-emerald-400 shadow-lg shadow-emerald-600/30'
                      : 'bg-slate-900 text-emerald-300 border-emerald-500/50 hover:bg-slate-800'
                  }`}
                >
                  <Fingerprint className="w-4 h-4 shrink-0" />
                  <span>TAHAN JARI DI SINI UNTUK MEMBACA SOAL</span>
                </button>
              )}
            </div>

            {/* Randomized Tactile Answer Key Selectors (Option texts stay strictly inside Canvas above) */}
            <div className="space-y-2">
              <p className="text-[10.5px] font-bold text-slate-500 text-center">
                {requireTouchHold
                  ? 'Tahan tombol sensor di atas untuk membaca soal & pilihan, lalu lepas & pilih huruf jawaban:'
                  : 'Pilih huruf jawaban yang sesuai dengan Canvas di atas:'}
              </p>
              <div className="grid grid-cols-5 gap-2">
                {activeQuestion.options.map((opt) => {
                  const currentAnswer = answers[activeQuestion.originalId];
                  const isSelected = currentAnswer?.selectedOptionOriginalIndex === opt.originalIndex;
                  const isDisabled = isExamFrozen || isActiveQuestionExpired;

                  return (
                    <button
                      key={opt.displayLabel}
                      type="button"
                      disabled={isDisabled}
                      onClick={() => handleSelectOption(opt.displayLabel, opt.originalIndex)}
                      className={`min-h-[48px] rounded-xl border-2 font-black text-sm flex items-center justify-center transition-all disabled:opacity-60 cursor-pointer ${
                        isSelected
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-md shadow-indigo-600/20'
                          : 'bg-white text-slate-800 border-slate-300 hover:border-indigo-400 active:bg-slate-50'
                      }`}
                    >
                      {opt.displayLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <div className="text-center py-12 text-slate-500 text-xs">
            Tidak ada butir soal yang dimuat.
          </div>
        )}

        {/* Bottom Navigation Toolbar */}
        <div className="pt-6 pb-4 flex items-center justify-between gap-3">
          <button
            onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
            disabled={currentIndex === 0 || isExamFrozen}
            className="flex-1 min-w-0 py-3 px-4 rounded-xl border border-slate-300 bg-white text-slate-700 font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-40 active:scale-98 shadow-sm"
          >
            <ChevronLeft className="w-4 h-4 shrink-0" />
            <span>Sebelumnya</span>
          </button>

          {currentIndex < randomizedExam.length - 1 ? (
            <button
              disabled={isExamFrozen}
              onClick={() => setCurrentIndex((prev) => Math.min(randomizedExam.length - 1, prev + 1))}
              className="flex-1 min-w-0 py-3 px-4 rounded-xl bg-indigo-600 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-40 active:scale-98 shadow-md shadow-indigo-600/20"
            >
              <span>Berikutnya</span>
              <ChevronRight className="w-4 h-4 shrink-0" />
            </button>
          ) : (
            <button
              disabled={isExamFrozen}
              onClick={() => onFinishExam?.(answers)}
              className="flex-1 min-w-0 py-3 px-4 rounded-xl bg-emerald-600 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-40 active:scale-98 shadow-md shadow-emerald-600/20"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Kumpulkan Ujian</span>
            </button>
          )}
        </div>
      </main>

      {/* Locked Screen Modal: Proctor PIN Unlock Mechanism (Pilar 5) */}
      <AnimatePresence>
        {(lockState === 'LOCKED_PROCTOR_PIN' || lockState === 'BLOCKED_PERMANENT') && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-md flex justify-center p-4 sm:p-6 select-none overflow-y-auto"
          >
            <div className="max-w-sm w-full bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 text-center space-y-5 text-white shadow-2xl my-auto max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain">
              <div className="w-16 h-16 rounded-2xl mx-auto flex items-center justify-center bg-red-500/10 border border-red-500/30 text-red-400">
                <Lock className="w-8 h-8 animate-pulse" />
              </div>

              <div className="space-y-1">
                <h3 className="text-lg font-bold">
                  {lockState === 'BLOCKED_PERMANENT'
                    ? 'Ujian Diblokir Permanen'
                    : concurrentConflictReason
                    ? 'Konflik Sesi Perangkat Ganda'
                    : 'Ujian Terkunci (Siklus 1)'}
                </h3>
                <p className="text-xs text-slate-400">
                  {lockState === 'BLOCKED_PERMANENT'
                    ? 'Anda telah mencapai batas maksimal 6 pelanggaran keamanan. Hubungi Proktor ruang ujian.'
                    : concurrentConflictReason
                    ? concurrentConflictReason
                    : 'Terdeteksi upaya pelanggaran browser/layar. Masukkan PIN Pengawas untuk membuka kembali ujian Anda.'}
                </p>
              </div>

              {lockState === 'LOCKED_PROCTOR_PIN' && (
                <div className="space-y-3">
                  <div className="relative">
                    <KeyRound className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                    <input
                      type="password"
                      maxLength={6}
                      value={enteredPin}
                      onChange={(e) => setEnteredPin(e.target.value.replace(/\D/g, ''))}
                      placeholder="Masukkan PIN Pengawas (6 digit)"
                      className="w-full pl-9 pr-3 py-3 rounded-xl bg-slate-800 border border-slate-700 text-center text-sm font-mono tracking-widest text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  {pinError && <p className="text-[11px] text-red-400 font-medium">{pinError}</p>}

                  <button
                    onClick={handleVerifySupervisorPin}
                    className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-98 font-bold text-xs text-white shadow-lg shadow-indigo-600/30"
                  >
                    Buka Kunci Ujian
                  </button>
                </div>
              )}

              <p className="text-[10px] text-slate-500">
                Seluruh jawaban yang telah dipilih tetap tersimpan aman di sistem.
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Drawer Log Pelanggaran Real-time (Audit Trail) */}
      <AnimatePresence>
        {showLogDrawer && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-sm flex justify-end overflow-hidden"
          >
            <div className="w-full max-w-md bg-white h-dvh max-h-dvh shadow-2xl flex flex-col p-4 space-y-4 overflow-hidden">
              <div className="flex items-center justify-between pb-3 border-b">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-indigo-600" />
                  <h3 className="text-sm font-bold text-slate-800">
                    Audit Trail & Log Pelanggaran ({violationLogs.length})
                  </h3>
                </div>
                <button
                  onClick={() => setShowLogDrawer(false)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 text-xs font-bold text-slate-600 hover:bg-slate-200"
                >
                  Tutup
                </button>
              </div>

              <div className="text-xs space-y-1.5 p-3 rounded-xl bg-slate-50 border border-slate-200 min-w-0 break-words [overflow-wrap:anywhere]">
                <p>
                  <strong>Status GPS:</strong> {geofenceStatus}
                </p>
                <p>
                  <strong>Status Jaringan / VPN:</strong> {vpnStatus}
                </p>
                <p>
                  <strong>IP Terverifikasi:</strong> {verifiedIp}
                </p>
                <p>
                  <strong>Device Fingerprint:</strong> {fingerprint?.visitorId}
                </p>
              </div>

              <div className="flex-1 min-w-0 min-h-0 overscroll-contain overflow-y-auto space-y-2 pr-1">
                {violationLogs.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-8">
                    Belum ada insiden pelanggaran tercatat.
                  </p>
                ) : (
                  violationLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-3 rounded-xl border border-slate-200 bg-white space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-red-600 font-mono">
                          [{log.type}]
                        </span>
                        <span className="text-slate-400 font-mono">
                          {new Date(log.timestamp).toLocaleTimeString('id-ID')}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700">{log.description}</p>
                      {log.snapshotBase64 && (
                        <img
                          src={log.snapshotBase64}
                          alt="Bukti Snapshot"
                          className="w-24 h-16 rounded border object-cover mt-1"
                        />
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
