import { useState, useEffect, useRef, useCallback } from 'react';
import { CbtViolationLog, CbtViolationType, CbtExamLockState } from '../types/cbtSecurity';

export interface UseMobileLockdownProps {
  examId: string;
  studentId: string;
  studentName: string;
  nisn: string;
  maxStrikesBeforeLock?: number; // Default: 3 untuk Cycle 1
  maxStrikesTotal?: number;      // Default: 6 untuk Diskualifikasi Permanen
  onViolationLogged?: (violation: CbtViolationLog) => void;
  onLocked?: (state: CbtExamLockState, reason: string) => void;
  enabled?: boolean;
}

export function useMobileLockdown({
  examId,
  studentId,
  studentName,
  nisn,
  maxStrikesBeforeLock = 3,
  maxStrikesTotal = 6,
  onViolationLogged,
  onLocked,
  enabled = true,
}: UseMobileLockdownProps) {
  const [strikeCount, setStrikeCount] = useState<number>(0);
  const [lockState, setLockState] = useState<CbtExamLockState>('ACTIVE');
  const [isPrivacyOverlayActive, setIsPrivacyOverlayActive] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return Boolean(document.fullscreenElement || (document as any).webkitFullscreenElement);
  });
  const [isSplitScreenDetected, setIsSplitScreenDetected] = useState<boolean>(false);
  const [lastViolation, setLastViolation] = useState<CbtViolationLog | null>(null);

  const initialOrientationRef = useRef<string>('');
  const screenDimensionsRef = useRef<{ width: number; height: number }>({
    width: typeof window !== 'undefined' ? window.innerWidth : 360,
    height: typeof window !== 'undefined' ? window.innerHeight : 640,
  });
  const strikeCountRef = useRef(0);
  strikeCountRef.current = strikeCount;

  const lockStateRef = useRef<CbtExamLockState>('ACTIVE');
  lockStateRef.current = lockState;

  // Track keyboard detection to prevent false positive split screen on mobile
  const isVirtualKeyboardOpenRef = useRef(false);

  // Trigger violation log with debouncing
  const lastViolationTimeRef = useRef<number>(0);

  const registerViolation = useCallback(
    (type: CbtViolationType, description: string, severity: 'low' | 'medium' | 'high' | 'critical' = 'medium') => {
      if (!enabled || lockStateRef.current === 'BLOCKED_PERMANENT') return;

      const now = Date.now();
      // Debounce rapid bursts of the same event within 1200ms
      if (now - lastViolationTimeRef.current < 1200 && lastViolation?.type === type) {
        return;
      }
      lastViolationTimeRef.current = now;

      const newStrikes = strikeCountRef.current + 1;
      setStrikeCount(newStrikes);

      const logItem: CbtViolationLog = {
        id: `viol_${now}_${Math.random().toString(36).substring(2, 7)}`,
        timestamp: now,
        isoTime: new Date(now).toISOString(),
        type,
        severity,
        description,
        currentQuestionIndex: 0,
        remainingTimeSeconds: 0,
        metadata: {
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          aspectRatio: Number((window.innerWidth / Math.max(1, window.innerHeight)).toFixed(2)),
        },
      };

      setLastViolation(logItem);
      onViolationLogged?.(logItem);

      // Determine Lock State Transitions
      if (newStrikes >= maxStrikesTotal) {
        setLockState('BLOCKED_PERMANENT');
        onLocked?.('BLOCKED_PERMANENT', `Telah mencapai batas maksimal ${maxStrikesTotal} kali pelanggaran.`);
      } else if (newStrikes >= maxStrikesBeforeLock && lockStateRef.current === 'ACTIVE') {
        setLockState('LOCKED_PROCTOR_PIN');
        onLocked?.('LOCKED_PROCTOR_PIN', `Mencapai ${newStrikes} kali pelanggaran. Ujian dikunci demi integritas.`);
      } else {
        setLockState('WARNING_PENDING');
      }
    },
    [enabled, maxStrikesBeforeLock, maxStrikesTotal, onViolationLogged, onLocked, lastViolation]
  );

  // Request Fullscreen
  const enterFullscreen = useCallback(async () => {
    try {
      const docEl = document.documentElement as any;
      if (docEl.requestFullscreen) {
        await docEl.requestFullscreen();
      } else if (docEl.webkitRequestFullscreen) {
        await docEl.webkitRequestFullscreen();
      } else if (docEl.mozRequestFullScreen) {
        await docEl.mozRequestFullScreen();
      } else if (docEl.msRequestFullscreen) {
        await docEl.msRequestFullscreen();
      }
      setIsFullscreen(true);
      setIsPrivacyOverlayActive(false);
    } catch (err) {
      console.warn('[Lockdown] Fullscreen request rejected or unavailable:', err);
    }
  }, []);

  // Supervisor Unlock Action
  const unlockBySupervisor = useCallback((pin: string, expectedPin: string = '482910') => {
    if (pin.trim() === expectedPin.trim()) {
      setLockState('ACTIVE');
      setIsPrivacyOverlayActive(false);
      return { success: true, message: 'Kunci ujian berhasil dibuka oleh Pengawas.' };
    }
    return { success: false, message: 'PIN Pengawas tidak valid atau salah.' };
  }, []);

  // 1. Mandatory Fullscreen & App Switching (Visibility & Blur)
  useEffect(() => {
    if (!enabled) return;

    const handleVisibilityChange = () => {
      if (document.hidden) {
        // Instant 0ms Privacy Blackout: Prevents Recent Apps preview from caching exam content
        setIsPrivacyOverlayActive(true);
        registerViolation('APP_SWITCH', 'Siswa meninggalkan layar ujian (membuka aplikasi lain / multi-tasking / recent apps)', 'high');
      } else {
        // Returned to tab: verify fullscreen
        if (!document.fullscreenElement && !(document as any).webkitFullscreenElement) {
          setIsFullscreen(false);
        }
      }
    };

    const handleWindowBlur = () => {
      // Triggered when notification shade is pulled down or floating bubble is touched
      setIsPrivacyOverlayActive(true);
      registerViolation('PAGE_BLUR', 'Fokus layar browser hilang (indikasi tarikan status bar, notifikasi, atau floating window)', 'medium');
    };

    const handleWindowFocus = () => {
      // Kembali ke browser
      if (lockStateRef.current === 'ACTIVE') {
        setIsPrivacyOverlayActive(false);
      }
    };

    const handleFullscreenChange = () => {
      const isFull = Boolean(document.fullscreenElement || (document as any).webkitFullscreenElement);
      setIsFullscreen(isFull);
      if (!isFull && lockStateRef.current === 'ACTIVE') {
        registerViolation('FULLSCREEN_EXIT', 'Siswa keluar dari mode layar penuh (Fullscreen ditutup)', 'medium');
      }
    };

    const handlePageHide = () => {
      setIsPrivacyOverlayActive(true);
      registerViolation('APP_SWITCH', 'Halaman ujian disembunyikan (pagehide / berpindah aplikasi)', 'high');
    };

    document.addEventListener('visibilitychange', handleVisibilityChange, { passive: true });
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
    };
  }, [enabled, registerViolation]);

  // 2. Detection of Split Screen & Floating Windows
  useEffect(() => {
    if (!enabled) return;

    screenDimensionsRef.current = {
      width: window.innerWidth,
      height: window.innerHeight,
    };

    // Virtual Keyboard detector on mobile:
    // If input is focused and window shrinks only vertically while width is intact, it's just a keyboard.
    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        isVirtualKeyboardOpenRef.current = true;
      }
    };
    const handleFocusOut = () => {
      isVirtualKeyboardOpenRef.current = false;
    };

    const checkSplitScreen = () => {
      if (isVirtualKeyboardOpenRef.current) return;
      const activeEl = document.activeElement;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.getAttribute('contenteditable') === 'true')
      ) {
        return;
      }

      const availWidth = window.screen.availWidth || window.innerWidth;
      const availHeight = window.screen.availHeight || window.innerHeight;
      const currentWidth = window.innerWidth;
      const currentHeight = window.innerHeight;

      const widthRatio = currentWidth / Math.max(1, availWidth);
      const heightRatio = currentHeight / Math.max(1, availHeight);

      // Strict 85% Viewport Lockdown Threshold against Split-Screen / Floating App
      if (widthRatio < 0.85 || heightRatio < 0.85) {
        setIsSplitScreenDetected(true);
        setIsPrivacyOverlayActive(true);
        try {
          document.body.style.backgroundColor = '#000000';
        } catch {}
        registerViolation(
          'SPLIT_SCREEN',
          `Terdeteksi layar terbelah / jendela mengambang (Lebar ${(widthRatio * 100).toFixed(0)}%, Tinggi ${(heightRatio * 100).toFixed(0)}% < 85% layar penuh)`,
          'critical'
        );
      } else {
        setIsSplitScreenDetected(false);
      }
    };

    window.addEventListener('focusin', handleFocusIn);
    window.addEventListener('focusout', handleFocusOut);
    window.addEventListener('resize', checkSplitScreen);

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', checkSplitScreen);
    }

    return () => {
      window.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('focusout', handleFocusOut);
      window.removeEventListener('resize', checkSplitScreen);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', checkSplitScreen);
      }
    };
  }, [enabled, registerViolation]);

  // 3. Mitigasi Screenshot, Multi-Touch Trap (2+ Jari), Shortcut, dan Copy-Paste Prevention
  useEffect(() => {
    if (!enabled) return;

    const preventAction = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      return false;
    };

    const handleMultiTouchTrap = (e: TouchEvent) => {
      if (e.touches && e.touches.length >= 2) {
        e.preventDefault();
        setIsPrivacyOverlayActive(true);
        registerViolation(
          'SCREENSHOT_ATTEMPT',
          `Terdeteksi gestur ${e.touches.length} jari bersamaan (perangkap anti-screenshot 3-jari / zoom).`,
          'high'
        );
      }
    };

    const handleTouchCancel = () => {
      // Often triggered on iOS/Android when system power+volume screenshot or gesture interrupts touch
      setIsPrivacyOverlayActive(true);
    };

    const poisonClipboard = () => {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText('').catch(() => {});
        }
      } catch {}
    };

    const handleBeforePrint = (e: Event) => {
      try {
        e.preventDefault();
      } catch {}
      setIsPrivacyOverlayActive(true);
      poisonClipboard();
      registerViolation('SCREENSHOT_ATTEMPT', 'Upaya mencetak / Save-as-PDF lembar soal diblokir.', 'high');
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const k = (e.key || '').toLowerCase();
      if (
        e.key === 'PrintScreen' ||
        e.key === 'F12' ||
        (e.metaKey && e.shiftKey && ['3', '4', '5', 's'].includes(k)) ||
        (e.ctrlKey && e.shiftKey && ['s', 'i', 'c', 'j'].includes(k)) ||
        ((e.ctrlKey || e.metaKey) && ['p', 's', 'u'].includes(k))
      ) {
        e.preventDefault();
        setIsPrivacyOverlayActive(true);
        poisonClipboard();
        registerViolation('SCREENSHOT_ATTEMPT', `Upaya pintasan sistem / screenshot / devtools diblokir (Tombol: ${e.key})`, 'high');
        return false;
      }
    };

    poisonClipboard();
    const clipTimer = setInterval(poisonClipboard, 4000);

    document.addEventListener('contextmenu', preventAction, true);
    document.addEventListener('copy', preventAction, true);
    document.addEventListener('cut', preventAction, true);
    document.addEventListener('paste', preventAction, true);
    document.addEventListener('selectstart', preventAction, true);
    document.addEventListener('dragstart', preventAction, true);
    document.addEventListener('touchstart', handleMultiTouchTrap, { passive: false });
    document.addEventListener('touchmove', handleMultiTouchTrap, { passive: false });
    document.addEventListener('touchcancel', handleTouchCancel, { passive: true });
    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      clearInterval(clipTimer);
      document.removeEventListener('contextmenu', preventAction, true);
      document.removeEventListener('copy', preventAction, true);
      document.removeEventListener('cut', preventAction, true);
      document.removeEventListener('paste', preventAction, true);
      document.removeEventListener('selectstart', preventAction, true);
      document.removeEventListener('dragstart', preventAction, true);
      document.removeEventListener('touchstart', handleMultiTouchTrap);
      document.removeEventListener('touchmove', handleMultiTouchTrap);
      document.removeEventListener('touchcancel', handleTouchCancel);
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [enabled, registerViolation]);

  return {
    strikeCount,
    lockState,
    setLockState,
    isPrivacyOverlayActive,
    setIsPrivacyOverlayActive,
    isFullscreen,
    isSplitScreenDetected,
    lastViolation,
    enterFullscreen,
    unlockBySupervisor,
    registerViolation,
  };
}
