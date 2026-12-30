import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
} from 'react';
import { useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import { useApp } from './AppContext';
import { getPathnameFromView } from '../utils/urlRouter';

export type MobilePhotoTargetMode = 'ljk' | 'vision' | 'auto';
export type MobilePhotoStatus = 'pending' | 'processing' | 'processed' | 'error';

export interface ReceivedPhonePhoto {
  id: string;
  photoId: string;
  sessionId: string;
  roomCode: string;
  teacherId: string;
  teacherName: string;
  title: string;
  targetMode: MobilePhotoTargetMode;
  status: MobilePhotoStatus;
  note?: string;
  imageDataUrl: string;
  uploadedAt: number;
  receivedAt: number;
  processedAt?: number;
  expiresAt: number;
}

export type BridgeSessionStatus = 'idle' | 'creating' | 'active' | 'expired' | 'error';

interface PersistedBridgeSession {
  roomCode: string;
  expiresAt: number;
  defaultTargetMode: MobilePhotoTargetMode;
  moduleLabel?: string;
}

const STORAGE_KEY = 'simantri_mobile_photo_bridge_v1';
const DEFAULT_TTL_MS = 60 * 60 * 1000;

interface MobilePhotoBridgeContextValue {
  roomCode: string;
  sessionId: string;
  expiresAt: number;
  status: BridgeSessionStatus;
  isSessionActive: boolean;
  isOnlineConnected: boolean;
  qrDataUrl: string;
  scannerUrl: string;
  defaultTargetMode: MobilePhotoTargetMode;
  setDefaultTargetMode: (mode: MobilePhotoTargetMode) => void;
  moduleLabel: string;
  errorMsg: string;
  uploads: ReceivedPhonePhoto[];
  incomingQueue: ReceivedPhonePhoto[];
  processingIds: string[];
  latestPhoto: ReceivedPhonePhoto | null;
  pendingRouteBanner: ReceivedPhonePhoto | null;
  dismissRouteBanner: () => void;
  isModalOpen: boolean;
  openModal: (options?: { targetMode?: MobilePhotoTargetMode; moduleLabel?: string }) => void;
  closeModal: () => void;
  createSession: (options?: { targetMode?: MobilePhotoTargetMode; moduleLabel?: string }) => Promise<string>;
  endSession: () => Promise<void>;
  refreshUploads: (codeOverride?: string) => Promise<void>;
  deleteUpload: (photo: ReceivedPhonePhoto) => Promise<boolean>;
  updateLocalPhotoImage: (id: string, nextDataUrl: string) => void;
  markPhotoStatus: (photoId: string, nextStatus: MobilePhotoStatus, note?: string) => Promise<void>;
  claimQueuedPhotos: (target: 'ljk' | 'vision') => ReceivedPhonePhoto[];
  routeToCorrectionModule: (target: 'ljk' | 'vision', photo?: ReceivedPhonePhoto | null) => void;
  trackObjectUrl: (url: string) => string;
  revokeObjectUrl: (url?: string | null) => void;
}

const MobilePhotoBridgeContext = createContext<MobilePhotoBridgeContextValue | null>(null);

function readPersistedSession(): PersistedBridgeSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedBridgeSession;
    if (!parsed?.roomCode || !parsed?.expiresAt || parsed.expiresAt <= Date.now()) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writePersistedSession(session: PersistedBridgeSession | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!session) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    }
  } catch {}
}

function buildScannerUrl(roomCode: string, targetMode: MobilePhotoTargetMode): string {
  if (typeof window === 'undefined' || !roomCode) return '';
  const url = new URL(window.location.origin + '/');
  url.searchParams.set('mode', 'mobile-upload');
  url.searchParams.set('sessionId', roomCode);
  url.searchParams.set('targetMode', targetMode);
  if (targetMode === 'ljk') {
    url.searchParams.set('scanMode', 'ljk');
    url.searchParams.set('ljkScope', 'full');
  }
  return url.toString();
}

function normalizeReceivedItem(raw: any, fallbackRoom: string): ReceivedPhonePhoto | null {
  if (!raw || typeof raw !== 'object') return null;
  const img = String(raw.imageDataUrl || raw.imageData || raw.imageUrl || '').trim();
  if (!img) return null;
  const id = String(raw.id || raw.photoId || '');
  if (!id) return null;
  const photoId = String(raw.photoId || id);
  const rc = String(raw.roomCode || raw.sessionId || fallbackRoom).toUpperCase();
  const modeRaw = String(raw.targetMode || 'auto').toLowerCase();
  const targetMode: MobilePhotoTargetMode =
    modeRaw === 'ljk' || modeRaw === 'asas'
      ? 'ljk'
      : modeRaw === 'vision' || modeRaw === 'asts' || modeRaw === 'essay'
      ? 'vision'
      : 'auto';
  const statusRaw = String(raw.status || 'pending').toLowerCase();
  const status: MobilePhotoStatus =
    statusRaw === 'processing'
      ? 'processing'
      : statusRaw === 'processed' || statusRaw === 'done'
      ? 'processed'
      : statusRaw === 'error' || statusRaw === 'failed'
      ? 'error'
      : 'pending';
  return {
    id,
    photoId,
    sessionId: rc,
    roomCode: rc,
    teacherId: String(raw.teacherId || ''),
    teacherName: String(raw.teacherName || 'Guru SiMantri'),
    title: String(raw.title || 'Dokumen / Lembar Jawaban'),
    targetMode,
    status,
    note: raw.note ? String(raw.note) : undefined,
    imageDataUrl: img,
    uploadedAt: Number(raw.uploadedAt || raw.timestamp || Date.now()),
    receivedAt: Number(raw.receivedAt || Date.now()),
    processedAt: raw.processedAt ? Number(raw.processedAt) : undefined,
    expiresAt: Number(raw.expiresAt || Date.now() + DEFAULT_TTL_MS),
  };
}

export const MobilePhotoBridgeProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const navigate = useNavigate();
  const { currentUser, currentView, setCurrentView, setSelectedModule, showToast } = useApp();

  const initialPersisted = useMemo(() => readPersistedSession(), []);
  const [roomCode, setRoomCode] = useState<string>(() => initialPersisted?.roomCode || '');
  const [expiresAt, setExpiresAt] = useState<number>(() => initialPersisted?.expiresAt || 0);
  const [status, setStatus] = useState<BridgeSessionStatus>(() =>
    initialPersisted?.roomCode ? 'active' : 'idle'
  );
  const [defaultTargetMode, setDefaultTargetModeState] = useState<MobilePhotoTargetMode>(
    () => initialPersisted?.defaultTargetMode || 'auto'
  );
  const [moduleLabel, setModuleLabel] = useState<string>(() => initialPersisted?.moduleLabel || '');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [uploads, setUploads] = useState<ReceivedPhonePhoto[]>([]);
  const [incomingQueue, setIncomingQueue] = useState<ReceivedPhonePhoto[]>([]);
  const [processingIds, setProcessingIds] = useState<string[]>([]);
  const [latestPhoto, setLatestPhoto] = useState<ReceivedPhonePhoto | null>(null);
  const [pendingRouteBanner, setPendingRouteBanner] = useState<ReceivedPhonePhoto | null>(null);
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [isOnlineConnected, setIsOnlineConnected] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // Refs to avoid stale closures in SSE / polling callbacks & guarantee anti-duplication
  const roomCodeRef = useRef<string>(roomCode);
  const currentViewRef = useRef<string>(currentView);
  const defaultTargetModeRef = useRef<MobilePhotoTargetMode>(defaultTargetMode);
  const isModalOpenRef = useRef<boolean>(isModalOpen);
  const processedPhotoIdsRef = useRef<Set<string>>(new Set());
  const seenQueuedIdsRef = useRef<Set<string>>(new Set());
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const sseRef = useRef<EventSource | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const mountedRef = useRef<boolean>(true);
  const isFetchingRef = useRef<boolean>(false);

  roomCodeRef.current = roomCode;
  currentViewRef.current = currentView;
  defaultTargetModeRef.current = defaultTargetMode;
  isModalOpenRef.current = isModalOpen;

  const isSessionActive = Boolean(
    roomCode && status === 'active' && (!expiresAt || expiresAt > Date.now())
  );

  const scannerUrl = useMemo(
    () => (roomCode ? buildScannerUrl(roomCode, defaultTargetMode) : ''),
    [roomCode, defaultTargetMode]
  );

  // Track & revoke temporary Blob/ObjectURLs cleanly so browser memory stays lean
  const trackObjectUrl = useCallback((url: string) => {
    if (url && url.startsWith('blob:')) {
      objectUrlsRef.current.add(url);
    }
    return url;
  }, []);

  const revokeObjectUrl = useCallback((url?: string | null) => {
    if (url && url.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(url);
      } catch {}
      objectUrlsRef.current.delete(url);
    }
  }, []);

  const revokeAllObjectUrls = useCallback(() => {
    objectUrlsRef.current.forEach((u) => {
      try {
        URL.revokeObjectURL(u);
      } catch {}
    });
    objectUrlsRef.current.clear();
  }, []);

  // Generate QR encoding direct scanner URL (contains sessionId + targetMode)
  useEffect(() => {
    if (!roomCode) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    const payload = buildScannerUrl(roomCode, defaultTargetMode) || roomCode;
    QRCode.toDataURL(payload, {
      width: 240,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled && mountedRef.current) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled && mountedRef.current) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [roomCode, defaultTargetMode]);

  const setDefaultTargetMode = useCallback((mode: MobilePhotoTargetMode) => {
    setDefaultTargetModeState(mode);
    defaultTargetModeRef.current = mode;
    if (roomCodeRef.current) {
      writePersistedSession({
        roomCode: roomCodeRef.current,
        expiresAt: expiresAt || Date.now() + DEFAULT_TTL_MS,
        defaultTargetMode: mode,
        moduleLabel,
      });
    }
  }, [expiresAt, moduleLabel]);

  const routeToCorrectionModule = useCallback(
    (target: 'ljk' | 'vision', photo?: ReceivedPhonePhoto | null) => {
      const targetView = target === 'ljk' ? 'ljk-asas-scanner' : 'mass-grading';
      const targetPath = getPathnameFromView(targetView) || (target === 'ljk' ? '/koreksi-ljk-asas' : '/koreksi-massal');

      setPendingRouteBanner(null);
      setIsModalOpen(false);
      setSelectedModule('sumatif');
      setCurrentView(targetView);
      navigate(targetPath);

      if (photo) {
        // Ensure photo sits in queue with resolved target mode for the receiving module
        setIncomingQueue((prev) => {
          const exists = prev.some((p) => p.photoId === photo.photoId);
          if (exists) {
            return prev.map((p) =>
              p.photoId === photo.photoId ? { ...p, targetMode: target } : p
            );
          }
          return [...prev, { ...photo, targetMode: target }];
        });
      }
    },
    [navigate, setCurrentView, setSelectedModule]
  );

  // Smart routing dispatcher for newly arrived pending photos
  const handleNewPendingPhoto = useCallback(
    (photo: ReceivedPhonePhoto) => {
      if (processedPhotoIdsRef.current.has(photo.photoId)) return;
      if (seenQueuedIdsRef.current.has(photo.photoId)) return;
      seenQueuedIdsRef.current.add(photo.photoId);

      setLatestPhoto(photo);
      setIncomingQueue((prev) => {
        if (prev.some((p) => p.photoId === photo.photoId)) return prev;
        return [...prev, photo];
      });

      const activeView = currentViewRef.current;
      const effectiveMode: MobilePhotoTargetMode =
        photo.targetMode && photo.targetMode !== 'auto'
          ? photo.targetMode
          : defaultTargetModeRef.current;

      const alreadyInLjk = activeView === 'ljk-asas-scanner';
      const alreadyInVision = activeView === 'mass-grading';

      if (alreadyInLjk || alreadyInVision) {
        // Automatically collapse QR modal so teacher sees the live grading canvas immediately
        if (isModalOpenRef.current) {
          setIsModalOpen(false);
        }
        showToast(
          'Foto Masuk dari HP!',
          `"${photo.title}" langsung masuk ke antrean koreksi otomatis.`,
          'info'
        );
        return;
      }

      // Teacher is on another page (e.g. Bank Soal, Dashboard): route cleanly via SPA or show banner
      if (effectiveMode === 'ljk') {
        routeToCorrectionModule('ljk', photo);
        showToast(
          'Foto LJK Diterima dari HP',
          'Mengarahkan otomatis ke Koreksi LJK ASAS (AI)...',
          'info'
        );
      } else if (effectiveMode === 'vision') {
        routeToCorrectionModule('vision', photo);
        showToast(
          'Foto Jawaban Diterima dari HP',
          'Mengarahkan otomatis ke Pengoreksian AI Vision...',
          'info'
        );
      } else {
        setPendingRouteBanner(photo);
        showToast(
          'Foto Masuk dari HP',
          `Pilih modul koreksi untuk "${photo.title}" pada banner di atas.`,
          'info'
        );
      }
    },
    [routeToCorrectionModule, showToast]
  );

  const refreshUploads = useCallback(
    async (codeOverride?: string) => {
      const code = String(codeOverride || roomCodeRef.current || '').trim().toUpperCase();
      if (!code || isFetchingRef.current) return;
      isFetchingRef.current = true;
      try {
        const res = await fetch(
          `/api/mobile-sync/session/${encodeURIComponent(code)}?_t=${Date.now()}`,
          {
            cache: 'no-store',
            headers: { Accept: 'application/json' },
          }
        );
        if (!mountedRef.current) return;
        if (res.status === 404) {
          setStatus('expired');
          setErrorMsg('Sesi ruang sudah berakhir atau kedaluwarsa. Buat sesi baru untuk melanjutkan.');
          writePersistedSession(null);
          return;
        }
        const json = await res.json().catch(() => null);
        if (res.ok && json && (json.ok || json.success) && Array.isArray(json.uploads)) {
          const normalized = json.uploads
            .map((item: any) => normalizeReceivedItem(item, code))
            .filter(Boolean) as ReceivedPhonePhoto[];

          setUploads(normalized);
          if (json.expiresAt) {
            const nextExp = Number(json.expiresAt);
            setExpiresAt(nextExp);
            writePersistedSession({
              roomCode: code,
              expiresAt: nextExp,
              defaultTargetMode: defaultTargetModeRef.current,
              moduleLabel,
            });
          }
          setErrorMsg('');
          if (status !== 'active') setStatus('active');

          // Synchronize already-processed items into anti-duplicate set
          for (const item of normalized) {
            if (item.status === 'processed' || item.status === 'error') {
              processedPhotoIdsRef.current.add(item.photoId);
            }
          }

          // Dispatch newly arrived pending photos in chronological order (oldest first for fair batching)
          const pendingChrono = normalized
            .filter((item) => item.status === 'pending')
            .sort((a, b) => a.receivedAt - b.receivedAt);

          for (const item of pendingChrono) {
            if (
              !processedPhotoIdsRef.current.has(item.photoId) &&
              !seenQueuedIdsRef.current.has(item.photoId)
            ) {
              handleNewPendingPhoto(item);
            }
          }
        }
      } catch {
        // Transient network hiccup; auto-reconnect & polling will recover cleanly
      } finally {
        isFetchingRef.current = false;
      }
    },
    [handleNewPendingPhoto, moduleLabel, status]
  );

  const createSession = useCallback(
    async (options?: { targetMode?: MobilePhotoTargetMode; moduleLabel?: string }) => {
      const nextMode = options?.targetMode || defaultTargetModeRef.current || 'auto';
      const nextLabel = options?.moduleLabel ?? moduleLabel;
      setStatus('creating');
      setErrorMsg('');
      setUploads([]);
      setIncomingQueue([]);
      setProcessingIds([]);
      setLatestPhoto(null);
      setPendingRouteBanner(null);
      processedPhotoIdsRef.current.clear();
      seenQueuedIdsRef.current.clear();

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
            module: nextMode,
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json || !(json.ok || json.success) || !json.roomCode) {
          throw new Error(json?.message || `Server merespons HTTP ${res.status}`);
        }
        const nextCode = String(json.roomCode).toUpperCase();
        const nextExp = Number(json.expiresAt) || Date.now() + DEFAULT_TTL_MS;

        roomCodeRef.current = nextCode;
        defaultTargetModeRef.current = nextMode;
        setRoomCode(nextCode);
        setExpiresAt(nextExp);
        setDefaultTargetModeState(nextMode);
        setModuleLabel(nextLabel || '');
        setStatus('active');
        writePersistedSession({
          roomCode: nextCode,
          expiresAt: nextExp,
          defaultTargetMode: nextMode,
          moduleLabel: nextLabel || '',
        });
        return nextCode;
      } catch (err: any) {
        setStatus('error');
        setErrorMsg(err?.message || 'Gagal membuat sesi penerimaan foto.');
        return '';
      }
    },
    [currentUser?.id, moduleLabel]
  );

  const endSession = useCallback(async () => {
    const code = roomCodeRef.current;
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (sseRef.current) {
      sseRef.current.close();
      sseRef.current = null;
    }
    try {
      if (code) {
        await fetch(`/api/mobile-sync/session/${encodeURIComponent(code)}`, {
          method: 'DELETE',
          cache: 'no-store',
        });
      }
    } catch {}
    roomCodeRef.current = '';
    setRoomCode('');
    setExpiresAt(0);
    setQrDataUrl('');
    setUploads([]);
    setIncomingQueue([]);
    setProcessingIds([]);
    setLatestPhoto(null);
    setPendingRouteBanner(null);
    setStatus('idle');
    setErrorMsg('');
    setIsModalOpen(false);
    processedPhotoIdsRef.current.clear();
    seenQueuedIdsRef.current.clear();
    revokeAllObjectUrls();
    writePersistedSession(null);
    showToast('Sesi HP Diakhiri', 'Sesi ditutup dan data foto sementara telah dibersihkan.', 'info');
  }, [revokeAllObjectUrls, showToast]);

  const markPhotoStatus = useCallback(
    async (photoId: string, nextStatus: MobilePhotoStatus, note?: string) => {
      if (!photoId) return;
      if (nextStatus === 'processed' || nextStatus === 'error') {
        processedPhotoIdsRef.current.add(photoId);
        setProcessingIds((prev) => prev.filter((id) => id !== photoId));
        setIncomingQueue((prev) => prev.filter((item) => item.photoId !== photoId && item.id !== photoId));
      } else if (nextStatus === 'processing') {
        setProcessingIds((prev) => (prev.includes(photoId) ? prev : [...prev, photoId]));
        setIncomingQueue((prev) => prev.filter((item) => item.photoId !== photoId && item.id !== photoId));
      }

      setUploads((prev) =>
        prev.map((u) =>
          u.photoId === photoId || u.id === photoId
            ? {
                ...u,
                status: nextStatus,
                note: note ?? u.note,
                processedAt:
                  nextStatus === 'processed' || nextStatus === 'error' ? Date.now() : u.processedAt,
              }
            : u
        )
      );

      const code = roomCodeRef.current;
      if (!code) return;
      try {
        await fetch(
          `/api/mobile-sync/session/${encodeURIComponent(code)}/uploads/${encodeURIComponent(photoId)}`,
          {
            method: 'PATCH',
            cache: 'no-store',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({ status: nextStatus, note }),
          }
        );
      } catch {
        // Non-blocking; local processedPhotoIdsRef already prevents re-processing
      }
    },
    []
  );

  // Atomically claim queued photos matching the active grading module
  const claimQueuedPhotos = useCallback(
    (target: 'ljk' | 'vision'): ReceivedPhonePhoto[] => {
      const matched: ReceivedPhonePhoto[] = [];
      setIncomingQueue((prev) => {
        if (prev.length === 0) return prev;
        const remain: ReceivedPhonePhoto[] = [];
        for (const item of prev) {
          if (processedPhotoIdsRef.current.has(item.photoId)) continue;
          const effMode =
            item.targetMode && item.targetMode !== 'auto'
              ? item.targetMode
              : defaultTargetModeRef.current;
          if (effMode === target || effMode === 'auto') {
            matched.push(item);
          } else {
            remain.push(item);
          }
        }
        return remain;
      });
      if (matched.length > 0) {
        const ids = matched.map((m) => m.photoId);
        setProcessingIds((prev) => Array.from(new Set([...prev, ...ids])));
        setPendingRouteBanner((prev) => (prev && ids.includes(prev.photoId) ? null : prev));
        // Mark 'processing' asynchronously so the phone UI updates immediately
        matched.forEach((m) => {
          void markPhotoStatus(m.photoId, 'processing');
        });
      }
      return matched;
    },
    [markPhotoStatus]
  );

  const deleteUpload = useCallback(
    async (photo: ReceivedPhonePhoto): Promise<boolean> => {
      const code = photo.roomCode || roomCodeRef.current;
      if (!code) return false;
      try {
        const res = await fetch(
          `/api/mobile-sync/session/${encodeURIComponent(code)}/uploads/${encodeURIComponent(photo.id)}`,
          {
            method: 'DELETE',
            cache: 'no-store',
            headers: { Accept: 'application/json' },
          }
        );
        if (res.ok) {
          processedPhotoIdsRef.current.add(photo.photoId);
          setUploads((prev) => prev.filter((u) => u.id !== photo.id));
          setIncomingQueue((prev) => prev.filter((u) => u.id !== photo.id));
          setProcessingIds((prev) => prev.filter((id) => id !== photo.photoId));
          return true;
        }
        return false;
      } catch {
        return false;
      }
    },
    []
  );

  const updateLocalPhotoImage = useCallback((id: string, nextDataUrl: string) => {
    setUploads((prev) =>
      prev.map((u) => (u.id === id ? { ...u, imageDataUrl: nextDataUrl } : u))
    );
    setIncomingQueue((prev) =>
      prev.map((u) => (u.id === id ? { ...u, imageDataUrl: nextDataUrl } : u))
    );
  }, []);

  const openModal = useCallback(
    (options?: { targetMode?: MobilePhotoTargetMode; moduleLabel?: string }) => {
      if (options?.targetMode) {
        setDefaultTargetModeState(options.targetMode);
        defaultTargetModeRef.current = options.targetMode;
      }
      if (options?.moduleLabel) {
        setModuleLabel(options.moduleLabel);
      }
      setIsModalOpen(true);
      if (!roomCodeRef.current || status === 'expired' || status === 'idle' || status === 'error') {
        void createSession(options);
      } else {
        void refreshUploads(roomCodeRef.current);
      }
    },
    [createSession, refreshUploads, status]
  );

  const closeModal = useCallback(() => {
    // Closing modal ONLY hides the dialog; session & listener keep running in background!
    setIsModalOpen(false);
  }, []);

  const dismissRouteBanner = useCallback(() => {
    setPendingRouteBanner(null);
  }, []);

  // PERSISTENT GLOBAL REAL-TIME LISTENER (lives at root — NEVER killed by closing modal or switching routes!)
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      revokeAllObjectUrls();
    };
  }, [revokeAllObjectUrls]);

  useEffect(() => {
    if (!roomCode || status !== 'active') return;

    const connectSse = () => {
      if (sseRef.current) {
        try {
          sseRef.current.close();
        } catch {}
        sseRef.current = null;
      }
      try {
        const es = new EventSource(
          `/api/state/stream?since_ms=${Date.now()}&device_id=bridge_${roomCode}`
        );
        sseRef.current = es;
        es.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (
              data?.type === 'mobile_sync_uploaded' &&
              String(data?.roomCode || data?.sessionId || data?.entityId || '').toUpperCase() ===
                roomCode
            ) {
              void refreshUploads(roomCode);
            }
          } catch {}
        };
        es.onerror = () => {
          // EventSource auto-reconnects; polling fallback guarantees zero missed photos
        };
      } catch {}
    };

    // Immediate bootstrap pull + SSE stream + 3s heartbeat fallback
    void refreshUploads(roomCode);
    connectSse();

    pollTimerRef.current = window.setInterval(() => {
      if (expiresAt && Date.now() >= expiresAt) {
        setStatus('expired');
        writePersistedSession(null);
        return;
      }
      void refreshUploads(roomCode);
    }, 3000);

    // Auto-reconnect & catch missed pending photos when laptop wakes or regains internet
    const handleOnline = () => {
      setIsOnlineConnected(true);
      connectSse();
      void refreshUploads(roomCode);
    };
    const handleOffline = () => {
      setIsOnlineConnected(false);
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshUploads(roomCode);
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      if (sseRef.current) {
        sseRef.current.close();
        sseRef.current = null;
      }
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [roomCode, status, expiresAt, refreshUploads]);

  const value = useMemo<MobilePhotoBridgeContextValue>(
    () => ({
      roomCode,
      sessionId: roomCode,
      expiresAt,
      status,
      isSessionActive,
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
      latestPhoto,
      pendingRouteBanner,
      dismissRouteBanner,
      isModalOpen,
      openModal,
      closeModal,
      createSession,
      endSession,
      refreshUploads,
      deleteUpload,
      updateLocalPhotoImage,
      markPhotoStatus,
      claimQueuedPhotos,
      routeToCorrectionModule,
      trackObjectUrl,
      revokeObjectUrl,
    }),
    [
      roomCode,
      expiresAt,
      status,
      isSessionActive,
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
      latestPhoto,
      pendingRouteBanner,
      dismissRouteBanner,
      isModalOpen,
      openModal,
      closeModal,
      createSession,
      endSession,
      refreshUploads,
      deleteUpload,
      updateLocalPhotoImage,
      markPhotoStatus,
      claimQueuedPhotos,
      routeToCorrectionModule,
      trackObjectUrl,
      revokeObjectUrl,
    ]
  );

  return (
    <MobilePhotoBridgeContext.Provider value={value}>
      {children}
    </MobilePhotoBridgeContext.Provider>
  );
};

export function useMobilePhotoBridge(): MobilePhotoBridgeContextValue {
  const ctx = useContext(MobilePhotoBridgeContext);
  if (!ctx) {
    throw new Error('useMobilePhotoBridge harus digunakan di dalam MobilePhotoBridgeProvider');
  }
  return ctx;
}
