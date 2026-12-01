/**
 * SiMantri Mobile Web CBT Security Architecture & Contracts
 * Standar Keamanan Ujian Browser Smartphone (Anti-Cheat, AI Proctor, Network & Offline Resilience)
 */

export type CbtViolationType =
  | 'APP_SWITCH'             // Pindah tab / buka aplikasi lain (WhatsApp, Browser lain)
  | 'PAGE_BLUR'               // Hilang fokus window (notifikasi / status bar ditarik)
  | 'SPLIT_SCREEN'           // Deteksi layar terbelah (Split View)
  | 'FLOATING_WINDOW'        // Deteksi jendela mengambang (Floating/PiP)
  | 'FULLSCREEN_EXIT'        // Siswa keluar dari mode layar penuh
  | 'DEVTOOLS_OPEN'          // Deteksi inspect element / debugger
  | 'SCREENSHOT_ATTEMPT'     // Upaya tangkapan layar / tombol fisik shortcut
  | 'FACE_LOST'              // Wajah tidak terdeteksi di kamera depan (> N detik)
  | 'MULTI_FACE'             // Terdeteksi lebih dari satu orang di kamera
  | 'GAZE_SUSPICIOUS'        // Menoleh ke samping / melirik ke luar layar HP berulang kali
  | 'SECONDARY_DEVICE'       // Indikasi perangkat kedua / pantulan layar lain
  | 'GEOFENCE_BREACH'        // Lokasi GPS berada di luar radius sekolah
  | 'IP_RESTRICTION_BREACH'  // Akses dari luar jaringan / Wi-Fi resmi sekolah
  | 'VPN_PROXY_DETECTED'     // Terdeteksi tunneling VPN atau proxy mencurigakan
  | 'CONCURRENT_SESSION';    // Akun dibuka di perangkat/browser kedua

export type CbtExamLockState =
  | 'ACTIVE'                 // Sedang mengerjakan secara normal
  | 'WARNING_PENDING'        // Pelanggaran ringan (peringatan audio/visual)
  | 'LOCKED_PROCTOR_PIN'     // Terkunci Siklus 1: Wajib PIN Pengawas
  | 'BLOCKED_PERMANENT'      // Terkunci Siklus 2: Diskualifikasi / Terblokir total
  | 'OFFLINE_RESILIENT';     // Mode pengerjaan offline (data antre di lokal)

export interface CbtViolationLog {
  id: string;
  timestamp: number;
  isoTime: string;
  type: CbtViolationType;
  severity: 'low' | 'medium' | 'high' | 'critical';
  description: string;
  currentQuestionIndex: number;
  remainingTimeSeconds: number;
  snapshotBase64?: string;   // Bukti foto snapshot kamera depan (terkompresi ~15KB JPEG)
  metadata?: {
    innerWidth?: number;
    innerHeight?: number;
    aspectRatio?: number;
    gazeAngle?: number;
    faceConfidence?: number;
    detectedFacesCount?: number;
    ipAddress?: string;
    geoDistanceMeters?: number;
  };
}

export interface CbtDeviceFingerprint {
  visitorId: string;
  userAgent: string;
  screenResolution: string;
  colorDepth: number;
  hardwareConcurrency: number;
  deviceMemory?: number;
  platform: string;
  timezone: string;
  language: string;
  canvasHash: string;
}

export interface CbtSessionRecord {
  examId: string;
  studentId: string;
  studentName: string;
  nisn: string;
  className: string;
  sessionToken: string;
  deviceFingerprint: CbtDeviceFingerprint;
  ipAddress: string;
  status: CbtExamLockState;
  strikeCount: number;
  maxStrikesAllowed: number;
  currentQuestionIndex: number;
  totalQuestions: number;
  answeredCount: number;
  remainingSeconds: number;
  isOnline: boolean;
  lastHeartbeat: number;
  startedAt: number;
  lastViolations: CbtViolationLog[];
}

export interface CbtGeofenceConfig {
  enabled: boolean;
  schoolLatitude: number;     // Latitude SMAN 3 Tumijajar (e.g. -4.484920)
  schoolLongitude: number;    // Longitude SMAN 3 Tumijajar (e.g. 105.158230)
  maxRadiusMeters: number;    // Toleransi radius (e.g. 250 meter)
  strictIpValidation: boolean;
  allowedIpPrefixes: string[]; // e.g. ["192.168.1.", "10.0.", "182.253."]
}

export interface CbtProctorAIConfig {
  enabled: boolean;
  scanIntervalMs: number;     // Throttling: Rekomendasi 1500 - 2000 ms
  faceMissingGracePeriodSec: number; // Toleransi wajah hilang (e.g. 5 detik)
  maxAllowedGazeAngleDeg: number;   // Toleransi sudut tolehan (e.g. 35 derajat)
  enableSecondaryDeviceDetection: boolean;
  captureViolationSnapshot: boolean; // Simpan bukti visual webcam saat ada pelanggaran
  snapshotQuality: number;   // 0.3 - 0.5 (JPEG kompresi tinggi untuk efisiensi bandwidth)
}

export interface CbtQuestionItem {
  id: string;
  nomor: number;
  pertanyaan: string;
  pilihan: string[];          // Array 5 opsi [A, B, C, D, E]
  kunciJawaban: string;       // Opsi asli (A/B/C/D/E)
  bobotNilai?: number;
  waktuMaksimalDetik?: number;// Batasan waktu spesifik per butir soal (opsional)
  kategori?: string;
  gambarUrl?: string;
}

export interface CbtStudentAnswerState {
  questionId: string;
  selectedOptionOriginalIndex: number; // Indeks opsi yang dipilih sesuai urutan unik siswa
  selectedOptionKey: string;          // Huruf yang dipilih siswa di layarnya ('A'|'B'|'C'|'D'|'E')
  savedAt: number;
  isRagu: boolean;
  timeSpentSeconds: number;
  isSynced: boolean;
}

export interface CbtSyncQueueItem {
  id: string;
  examId: string;
  studentId: string;
  action: 'SAVE_ANSWER' | 'LOG_VIOLATION' | 'HEARTBEAT' | 'SUBMIT_EXAM';
  payload: any;
  createdAt: number;
  retryCount: number;
}
