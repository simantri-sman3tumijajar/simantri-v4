/**
 * SiMantri CBT Command Center Types & Real-time Payloads
 * Meliputi definisi untuk Admin (Policy & Geofence), Operator (Session & Device Control), dan Proktor (Live AI Monitor & Intervensi)
 */

import { CbtViolationType } from './cbtSecurity';

// ==============================================================================
// 1. ADMIN: POLICIES, SECURITY & INTEGRITY
// ==============================================================================
export interface AdminExamSecurityPolicy {
  id: string; // e.g. "global_cbt_policy" or specific examId
  examId?: string;
  updatedAt: string;
  updatedBy: string;

  // Toleransi Pelanggaran (Strike Policy)
  maxStrikesBeforeLock: number; // default: 3 (Siklus 1)
  maxStrikesPermanentBlock: number; // default: 6 (Diskualifikasi)
  audioSirenEnabled: boolean;
  instantPrivacyOverlayEnabled: boolean; // Blackout 0ms on blur

  // Sensitivitas AI Proctoring
  aiProctoring: {
    enabled: boolean;
    scanIntervalMs: number; // default: 1800ms
    detectFaceLost: boolean;
    faceLostGracePeriodSec: number; // default: 4 detik
    detectMultiFace: boolean;
    detectSecondaryDevice: boolean;
    detectSuspiciousGaze: boolean;
    maxGazeAngleToleranceDeg: number; // default: 35 derajat
    captureSnapshotOnViolation: boolean;
  };

  // Format Dynamic Moving Watermark
  watermark: {
    enabled: boolean;
    includeStudentName: boolean;
    includeNisn: boolean;
    includeIpAddress: boolean;
    includeTimestamp: boolean;
    opacityPercent: number; // default: 18%
    driftSpeedSeconds: number; // default: 4s
  };

  // Keamanan Tingkat Soal (Question Security)
  questionSecurity: {
    seededRandomization: boolean; // Fisher-Yates per StudentID + ExamID
    shuffleOptions: boolean;      // Acak A, B, C, D, E
    oneQuestionPerScreen: boolean; // DOM Isolation
    timeLimitPerQuestionEnabled: boolean;
    defaultQuestionTimeLimitSec?: number; // e.g. 90 detik
    lockPassedQuestions: boolean; // Forward-only: tidak bisa kembali ke soal lalu
  };

  // Geofencing & Jaringan
  networkSecurity: {
    geofenceEnabled: boolean;
    schoolLatitude: number;
    schoolLongitude: number;
    maxRadiusMeters: number; // default: 250m
    strictIpWhitelistEnabled: boolean;
    allowedIpPrefixes: string[]; // e.g. ["192.168.1.", "182.253."]
    blockVpnAndProxy: boolean;
    enforceTimezoneCheck: boolean;
    targetTimezone: string; // "Asia/Jakarta"
  };
}

export interface StudentIntegrityReportItem {
  studentId: string;
  studentName: string;
  nisn: string;
  className: string;
  examId: string;
  examTitle: string;
  score: number;
  totalQuestions: number;
  integrityScore: number; // 0 - 100% (dihitung dari penalti pelanggaran)
  strikeCount: number;
  appSwitchCount: number;
  aiViolationsCount: number;
  lockdownViolationsCount: number;
  status: 'BERSIH' | 'PERINGATAN_RINGAN' | 'MENCURIGAKAN' | 'TERINDIKASI_CURANG' | 'DIDISKUALIFIKASI';
  violationSnapshots: Array<{
    timestamp: string;
    type: CbtViolationType;
    description: string;
    snapshotBase64?: string;
  }>;
}

// ==============================================================================
// 2. OPERATOR: SESI, DEVICE CONTROL & RECOVERY
// ==============================================================================
export interface OperatorDeviceSessionRecord {
  id: string; // `${examId}_${studentId}`
  examId: string;
  studentId: string;
  studentName: string;
  nisn: string;
  className: string;
  sessionToken: string;
  deviceFingerprint: string;
  deviceModel: string;
  ipAddress: string;
  isDeviceBound: boolean;
  isSessionLocked: boolean;
  unbindHistory: Array<{
    unbindTimestamp: string;
    operatorId: string;
    operatorName: string;
    reason: string;
    previousFingerprint: string;
  }>;
  connectionStatus: 'ONLINE' | 'OFFLINE_LOCAL' | 'SYNCING';
  localPendingSyncCount: number;
  lastHeartbeat: number;
  timeCompensationMinutes: number;
}

export interface ExamRoomScheduleToken {
  roomId: string;
  roomName: string;
  proctorId: string;
  proctorName: string;
  currentToken: string;
  tokenType: 'STATIC' | 'ROLLING_15_MIN' | 'ROLLING_30_MIN';
  lastGeneratedAt: string;
  expiresAt?: string;
  activeStudentCount: number;
}

// ==============================================================================
// 3. PROKTOR: LIVE MONITORING & COMMAND PAYLOADS
// ==============================================================================
export interface LiveProctorStudentCardState {
  studentId: string;
  studentName: string;
  nisn: string;
  className: string;
  seatNumber?: string;
  currentQuestion: number;
  totalQuestions: number;
  answeredCount: number;
  remainingSeconds: number;
  connectionStatus: 'ONLINE' | 'OFFLINE_LOCAL' | 'DISCONNECTED';
  securityState: 'SAFE' | 'WARNING' | 'LOCKED_WAITING_PROCTOR' | 'DISQUALIFIED';
  strikeCount: number;
  latestViolationReason?: string;
  latestViolationTime?: string;
  lastSnapshotBase64?: string;
  isPaused: boolean;
  activePushedMessage?: string;
}

export type ProctorInterventionType =
  | 'REMOTE_UNLOCK'
  | 'GENERATE_DYNAMIC_PIN'
  | 'PUSH_WARNING_MESSAGE'
  | 'PAUSE_EXAM'
  | 'RESUME_EXAM'
  | 'ADD_EXTRA_TIME'
  | 'FORCE_SUBMIT'
  | 'DISQUALIFY';

export interface ProctorCommandPayload {
  id: string;
  command: ProctorInterventionType;
  examId: string;
  studentId: string; // or 'ALL' if room broadcast
  roomId?: string;
  proctorId: string;
  proctorName: string;
  timestamp: number;
  isoTime: string;
  params?: {
    dynamicPin?: string;
    warningMessage?: string;
    extraMinutes?: number;
    disqualificationReason?: string;
  };
  acknowledgedByStudent?: boolean;
}
