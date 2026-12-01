import { useState, useEffect, useRef, useCallback } from 'react';
import { CbtViolationType } from '../types/cbtSecurity';

export interface UseZeroCaptureGuardProps {
  enabled: boolean;
  requireTouchHold?: boolean;
  enableGyroLock?: boolean;
  onViolation?: (type: CbtViolationType, reason: string, severity?: 'low' | 'medium' | 'high' | 'critical') => void;
}

export interface ZeroCaptureGuardState {
  isBlackoutActive: boolean;
  blackoutReason: string;
  isTouchHoldRevealed: boolean;
  isGyroAngleViolation: boolean;
  isGyroSupported: boolean;
  currentBeta: number | null;
  currentGamma: number | null;
  triggerInstantBlackout: (reason: string, violationType?: CbtViolationType) => void;
  clearBlackout: () => void;
  handleHoldStart: (e?: React.TouchEvent | React.MouseEvent | React.PointerEvent) => void;
  handleHoldEnd: () => void;
}

function forceImmediateBodyBlackout(active: boolean) {
  if (typeof document === 'undefined') return;
  try {
    if (active) {
      document.body.style.backgroundColor = '#000000';
      const curtain = document.getElementById('security-blackout-curtain');
      if (curtain) {
        curtain.style.display = 'flex';
        curtain.style.opacity = '1';
      }
    } else {
      document.body.style.backgroundColor = '';
    }
  } catch {
    // Graceful no-op on restricted contexts
  }
}

export function poisonClipboardSafe(): void {
  if (typeof navigator === 'undefined') return;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText('').catch(() => {});
    }
  } catch {
    // Ignore permission errors silently
  }
}

/**
 * Ultra-Strict Zero-Capture & Anti-External Camera Edge Guard Hook
 * - 0ms GPU Blackout Curtain + Frame-0 body=#000000 interrupt
 * - Multi-Touch (2+ / 3-finger swipe) assassin
 * - Biometric Touch-Hold Dead-Man's Switch state
 * - Gyroscope Viewing-Angle Blackout Lock (feature-detected, non-blocking on non-gyro laptops)
 * - Clipboard Poisoning & getDisplayMedia capture trap
 * - Scoped body.cbt-exam-active print block
 */
export function useZeroCaptureGuard({
  enabled,
  requireTouchHold = true,
  enableGyroLock = true,
  onViolation,
}: UseZeroCaptureGuardProps): ZeroCaptureGuardState {
  const [isBlackoutActive, setIsBlackoutActive] = useState<boolean>(false);
  const [blackoutReason, setBlackoutReason] = useState<string>('');
  const [isTouchHoldRevealed, setIsTouchHoldRevealed] = useState<boolean>(!requireTouchHold);
  const [isGyroAngleViolation, setIsGyroAngleViolation] = useState<boolean>(false);
  const [isGyroSupported, setIsGyroSupported] = useState<boolean>(false);
  const [currentBeta, setCurrentBeta] = useState<number | null>(null);
  const [currentGamma, setCurrentGamma] = useState<number | null>(null);

  const onViolationRef = useRef(onViolation);
  onViolationRef.current = onViolation;

  const isBlackoutRef = useRef(false);
  isBlackoutRef.current = isBlackoutActive;

  const gyroConfirmedRef = useRef(false);
  const gyroViolationCountRef = useRef(0);

  const triggerInstantBlackout = useCallback(
    (reason: string, violationType?: CbtViolationType) => {
      if (!enabled) return;
      forceImmediateBodyBlackout(true);
      setIsTouchHoldRevealed(false);
      setIsBlackoutActive(true);
      setBlackoutReason(reason);
      poisonClipboardSafe();

      if (violationType) {
        onViolationRef.current?.(violationType, reason, 'high');
      }
    },
    [enabled]
  );

  const clearBlackout = useCallback(() => {
    forceImmediateBodyBlackout(false);
    setIsBlackoutActive(false);
    setBlackoutReason('');
  }, []);

  // Touch-Hold Dead-Man's Switch Handlers
  const handleHoldStart = useCallback(
    (e?: React.TouchEvent | React.MouseEvent | React.PointerEvent) => {
      if (!enabled) return;
      if (e && 'touches' in e && e.touches) {
        if (e.touches.length > 1) {
          triggerInstantBlackout(
            `Terdeteksi gestur ${e.touches.length} jari bersamaan saat membaca soal (Anti-Screenshot 3-Jari).`,
            'SCREENSHOT_ATTEMPT'
          );
          return;
        }
      }
      if (e && 'button' in e && typeof e.button === 'number' && e.button !== 0 && !('touches' in e)) {
        return;
      }
      setIsTouchHoldRevealed(true);
    },
    [enabled, triggerInstantBlackout]
  );

  const handleHoldEnd = useCallback(() => {
    if (!requireTouchHold) return;
    setIsTouchHoldRevealed(false);
  }, [requireTouchHold]);

  useEffect(() => {
    if (!requireTouchHold) {
      setIsTouchHoldRevealed(true);
    } else if (!enabled) {
      setIsTouchHoldRevealed(false);
    }
  }, [requireTouchHold, enabled]);

  // Scoped body class for print blocking & surface CSS
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (enabled) {
      document.body.classList.add('cbt-exam-active');
      return () => {
        document.body.classList.remove('cbt-exam-active');
        forceImmediateBodyBlackout(false);
      };
    } else {
      document.body.classList.remove('cbt-exam-active');
      forceImmediateBodyBlackout(false);
    }
  }, [enabled]);

  // Global Hardware Interrupts, Multi-Touch Assassin, Clipboard Poisoning & Print/Capture Block
  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof document === 'undefined') return;

    const handleVisibilityChange = () => {
      if (document.hidden) {
        triggerInstantBlackout('Layar ujian kehilangan visibilitas (App Switch / Recent Apps / Screen Off).', 'APP_SWITCH');
      }
    };

    const handleBlur = () => {
      triggerInstantBlackout('Fokus sistem hilang (Notifikasi / Control Center / Floating App / Hardware Interrupt).', 'PAGE_BLUR');
    };

    const handlePageHide = () => {
      triggerInstantBlackout('Halaman disembunyikan dari layar perangkat.', 'APP_SWITCH');
    };

    const handleBeforePrint = (e: Event) => {
      try {
        e.preventDefault();
      } catch {}
      triggerInstantBlackout('Upaya mencetak atau Save-as-PDF lembar soal diblokir sistem.', 'SCREENSHOT_ATTEMPT');
    };

    const handleTouchStartOrMove = (e: TouchEvent) => {
      if (e.touches && e.touches.length > 1) {
        try {
          if (e.cancelable) e.preventDefault();
        } catch {}
        triggerInstantBlackout(
          `Terdeteksi sentuhan multi-jari (${e.touches.length} jari) - Perangkap Anti-Screenshot & Zoom.`,
          'SCREENSHOT_ATTEMPT'
        );
      }
    };

    const handleTouchEndGlobal = (e: TouchEvent) => {
      if (requireTouchHold && (!e.touches || e.touches.length === 0)) {
        setIsTouchHoldRevealed(false);
      }
    };

    const handleTouchCancel = () => {
      setIsTouchHoldRevealed(false);
      triggerInstantBlackout('Sentuhan terputus oleh interupsi tombol fisik / gestur sistem (indikasi Screenshot).');
    };

    const handlePointerUpGlobal = () => {
      if (requireTouchHold) {
        setIsTouchHoldRevealed(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const k = (e.key || '').toLowerCase();
      const isModShift = (e.metaKey || e.ctrlKey) && e.shiftKey;
      const isCtrlSavePrint = (e.ctrlKey || e.metaKey) && ['p', 's', 'u', 'c', 'x'].includes(k);
      const isCaptureShortcut =
        e.key === 'PrintScreen' ||
        e.key === 'F12' ||
        e.key === 'Meta' ||
        (e.metaKey && e.shiftKey && ['3', '4', '5', 's'].includes(k)) ||
        (isModShift && ['s', 'i', 'c', 'j', 'r'].includes(k)) ||
        isCtrlSavePrint;

      if (isCaptureShortcut) {
        try {
          e.preventDefault();
          e.stopPropagation();
        } catch {}
        triggerInstantBlackout(`Pintasan keyboard capture/inspect (${e.key}) diblokir pada Frame-0.`, 'SCREENSHOT_ATTEMPT');
      }
    };

    // Guard navigator.mediaDevices.getDisplayMedia against browser screen recording
    let originalGetDisplayMedia: any = null;
    let patchedMediaDevices = false;
    try {
      if (navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function') {
        originalGetDisplayMedia = navigator.mediaDevices.getDisplayMedia;
        navigator.mediaDevices.getDisplayMedia = async () => {
          triggerInstantBlackout('Upaya perekaman layar (getDisplayMedia) diblokir oleh Keamanan Zero-Trust.', 'SCREENSHOT_ATTEMPT');
          throw new DOMException('Screen capture is disabled during SiMantri CBT Exam.', 'NotAllowedError');
        };
        patchedMediaDevices = true;
      }
    } catch {
      // Read-only browser environment
    }

    // Periodic clipboard poisoning while exam active
    poisonClipboardSafe();
    const clipboardInterval = setInterval(poisonClipboardSafe, 4000);

    document.addEventListener('visibilitychange', handleVisibilityChange, { passive: true });
    window.addEventListener('blur', handleBlur);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeprint', handleBeforePrint);
    document.addEventListener('touchstart', handleTouchStartOrMove, { passive: false });
    document.addEventListener('touchmove', handleTouchStartOrMove, { passive: false });
    document.addEventListener('touchend', handleTouchEndGlobal, { passive: true });
    document.addEventListener('touchcancel', handleTouchCancel, { passive: true });
    window.addEventListener('mouseup', handlePointerUpGlobal, { passive: true });
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      clearInterval(clipboardInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeprint', handleBeforePrint);
      document.removeEventListener('touchstart', handleTouchStartOrMove);
      document.removeEventListener('touchmove', handleTouchStartOrMove);
      document.removeEventListener('touchend', handleTouchEndGlobal);
      document.removeEventListener('touchcancel', handleTouchCancel);
      window.removeEventListener('mouseup', handlePointerUpGlobal);
      window.removeEventListener('keydown', handleKeyDown, true);

      if (patchedMediaDevices && navigator.mediaDevices && originalGetDisplayMedia) {
        try {
          navigator.mediaDevices.getDisplayMedia = originalGetDisplayMedia;
        } catch {}
      }
    };
  }, [enabled, requireTouchHold, triggerInstantBlackout]);

  // Gyroscope Viewing-Angle Blackout Lock (Feature-Detected & Safe on Laptops/Gyro-less devices)
  useEffect(() => {
    if (!enabled || !enableGyroLock || typeof window === 'undefined') return;
    if (typeof window.DeviceOrientationEvent === 'undefined') return;

    const handleOrientation = (event: DeviceOrientationEvent) => {
      try {
        const beta = event.beta;
        const gamma = event.gamma;
        if (beta === null || gamma === null || (beta === 0 && gamma === 0)) {
          return;
        }

        if (!gyroConfirmedRef.current) {
          gyroConfirmedRef.current = true;
          setIsGyroSupported(true);
        }

        const roundedBeta = Math.round(beta);
        const roundedGamma = Math.round(gamma);
        setCurrentBeta(roundedBeta);
        setCurrentGamma(roundedGamma);

        // Normal ergonomic hand-held angle: beta 15..85 deg (flat on desk < 15 deg is high camera-snapping risk)
        const isOutOfZone = roundedBeta < 15 || roundedBeta > 85 || Math.abs(roundedGamma) > 65;

        if (isOutOfZone) {
          gyroViolationCountRef.current += 1;
          // Require 2 consecutive ticks (~300ms) so micro-bumps don't flicker
          if (gyroViolationCountRef.current >= 2) {
            setIsGyroAngleViolation(true);
            setIsTouchHoldRevealed(false);
          }
        } else {
          gyroViolationCountRef.current = 0;
          setIsGyroAngleViolation(false);
        }
      } catch {
        // Ignore orientation sensor failures
      }
    };

    try {
      window.addEventListener('deviceorientation', handleOrientation, { passive: true });
    } catch {
      return;
    }

    return () => {
      try {
        window.removeEventListener('deviceorientation', handleOrientation);
      } catch {}
    };
  }, [enabled, enableGyroLock]);

  return {
    isBlackoutActive,
    blackoutReason,
    isTouchHoldRevealed,
    isGyroAngleViolation,
    isGyroSupported,
    currentBeta,
    currentGamma,
    triggerInstantBlackout,
    clearBlackout,
    handleHoldStart,
    handleHoldEnd,
  };
}
