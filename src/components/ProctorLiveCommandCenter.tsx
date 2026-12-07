import React, { useState, useEffect, useMemo } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  Activity,
  AlertTriangle,
  RotateCcw,
  Search,
  Filter,
  Lock,
  Unlock,
  KeyRound,
  Send,
  Camera,
  Eye,
  CheckCircle2,
  Clock,
  Wifi,
  WifiOff,
  User,
  Volume2,
  Pause,
  Play,
  FileX,
  ExternalLink,
  Smartphone,
  ChevronRight,
  Layers,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useApp } from '../context/AppContext';
import { isExamSupervisorModeActive, canUserAccessSupervisorPortal } from '../types';
import {
  LiveProctorStudentCardState,
  ProctorCommandPayload,
  ProctorInterventionType,
} from '../types/cbtCommandCenter';
import { CbtViolationLog } from '../types/cbtSecurity';
import { upsertStoreRecord, subscribeStoreRecord } from '../utils/localRealtimeStore';
import { AutoResizeTextarea } from './AutoResizeTextarea';

export const ProctorLiveCommandCenter: React.FC = () => {
  const { state, currentUser, showToast } = useApp();

  // Active Room State
  const [selectedRoom, setSelectedRoom] = useState<string>('Ruang 01 (Lab A)');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'SAFE' | 'WARNING' | 'LOCKED' | 'DISQUALIFIED'>('ALL');

  // Dynamic PIN Generator State
  const [activeProctorPin, setActiveProctorPin] = useState<string>('482910');
  const [pinCopied, setPinCopied] = useState<boolean>(false);

  // Direct Warning Modal State
  const [messageTarget, setMessageTarget] = useState<LiveProctorStudentCardState | null>(null);
  const [warningMessageText, setWarningMessageText] = useState<string>(
    'Harap posisikan wajah di tengah kamera dan jangan menoleh ke samping!'
  );

  // Force Submit / Disqualify Modal State
  const [disqualifyTarget, setDisqualifyTarget] = useState<LiveProctorStudentCardState | null>(null);
  const [disqualifyReason, setDisqualifyReason] = useState<string>(
    'Terbukti membuka aplikasi pencarian jawaban di smartphone'
  );

  // Snapshot Detail Modal
  const [viewSnapshot, setViewSnapshot] = useState<{
    studentName: string;
    type: string;
    time: string;
    base64?: string;
    description: string;
  } | null>(null);

  // Live Student States in Room
  const [students, setStudents] = useState<LiveProctorStudentCardState[]>([
    {
      studentId: '122601001',
      studentName: 'Ahmad Dani Pratama',
      nisn: '0068192841',
      className: 'XII-1',
      seatNumber: '01',
      currentQuestion: 18,
      totalQuestions: 40,
      answeredCount: 17,
      remainingSeconds: 2450,
      connectionStatus: 'ONLINE',
      securityState: 'SAFE',
      strikeCount: 0,
      isPaused: false,
    },
    {
      studentId: '122601002',
      studentName: 'Alya Nuraini Safitri',
      nisn: '0068192842',
      className: 'XII-1',
      seatNumber: '02',
      currentQuestion: 22,
      totalQuestions: 40,
      answeredCount: 20,
      remainingSeconds: 2310,
      connectionStatus: 'ONLINE',
      securityState: 'WARNING',
      strikeCount: 2,
      latestViolationReason: 'Menoleh ke luar layar HP berulang kali',
      latestViolationTime: '08:24:10',
      isPaused: false,
    },
    {
      studentId: '122601003',
      studentName: 'Bagus Tri Pamungkas',
      nisn: '0068192843',
      className: 'XII-1',
      seatNumber: '03',
      currentQuestion: 14,
      totalQuestions: 40,
      answeredCount: 13,
      remainingSeconds: 2600,
      connectionStatus: 'ONLINE',
      securityState: 'LOCKED_WAITING_PROCTOR',
      strikeCount: 3,
      latestViolationReason: 'Pindah tab / membuka aplikasi WhatsApp (Split-Screen terdeteksi)',
      latestViolationTime: '08:31:45',
      isPaused: false,
    },
    {
      studentId: '122601004',
      studentName: 'Bima Satria Yudha',
      nisn: '0068192844',
      className: 'XII-1',
      seatNumber: '04',
      currentQuestion: 11,
      totalQuestions: 40,
      answeredCount: 10,
      remainingSeconds: 2750,
      connectionStatus: 'OFFLINE_LOCAL',
      securityState: 'SAFE',
      strikeCount: 0,
      isPaused: false,
    },
    {
      studentId: '122601005',
      studentName: 'Citra Kirana Lestari',
      nisn: '0068192845',
      className: 'XII-1',
      seatNumber: '05',
      currentQuestion: 30,
      totalQuestions: 40,
      answeredCount: 28,
      remainingSeconds: 1200,
      connectionStatus: 'ONLINE',
      securityState: 'DISQUALIFIED',
      strikeCount: 6,
      latestViolationReason: 'Mencapai batas 6 pelanggaran (Terdeteksi multi-person & HP kedua)',
      latestViolationTime: '08:42:00',
      isPaused: false,
    },
  ]);

  // Real-time Incoming Alert Stream Feed
  const [alertFeed, setAlertFeed] = useState<CbtViolationLog[]>([
    {
      id: 'alert_1',
      timestamp: Date.now() - 60000,
      isoTime: new Date(Date.now() - 60000).toISOString(),
      type: 'APP_SWITCH',
      severity: 'high',
      description: 'Bagus Tri Pamungkas membuka aplikasi lain / recent apps',
      currentQuestionIndex: 14,
      remainingTimeSeconds: 2600,
    },
    {
      id: 'alert_2',
      timestamp: Date.now() - 120000,
      isoTime: new Date(Date.now() - 120000).toISOString(),
      type: 'GAZE_SUSPICIOUS',
      severity: 'medium',
      description: 'Alya Nuraini Safitri menoleh ke samping kanan terus menerus',
      currentQuestionIndex: 22,
      remainingTimeSeconds: 2310,
    },
    {
      id: 'alert_3',
      timestamp: Date.now() - 180000,
      isoTime: new Date(Date.now() - 180000).toISOString(),
      type: 'MULTI_FACE',
      severity: 'critical',
      description: 'Citra Kirana Lestari: Terdeteksi 2 wajah di kamera HP',
      currentQuestionIndex: 30,
      remainingTimeSeconds: 1200,
    },
  ]);

  // Sync dynamic PIN from local real-time store exam_settings/security_pin
  useEffect(() => {
    const unsub = subscribeStoreRecord<Record<string, any>>('exam_settings', 'security_pin', (snap) => {
      if (snap.exists && snap.data) {
        const data = snap.data;
        if (data?.pin && typeof data.pin === 'string') {
          setActiveProctorPin(data.pin);
        } else if (data?.activePin && typeof data.activePin === 'string') {
          setActiveProctorPin(data.activePin);
        }
      }
    });
    return () => unsub();
  }, []);

  // Generate dynamic OTP PIN and broadcast globally to local real-time store exam_settings/security_pin
  const handleGenerateNewPin = async () => {
    const newPin = Math.floor(100000 + Math.random() * 900000).toString();
    setActiveProctorPin(newPin);
    await upsertStoreRecord(
      'exam_settings',
      'security_pin',
      {
        pin: newPin,
        activePin: newPin,
        room: selectedRoom,
        updatedAt: Date.now(),
        updatedBy: currentUser?.nama || 'Proktor',
      },
      { merge: true }
    ).catch(() => {});
    showToast('PIN Pengawas Diperbarui', `PIN baru untuk ruang ini: ${newPin}`, 'info');
  };

  const copyPin = () => {
    navigator.clipboard?.writeText(activeProctorPin);
    setPinCopied(true);
    setTimeout(() => setPinCopied(false), 2000);
    showToast('Disalin', 'PIN Pengawas disalin ke clipboard.', 'success');
  };

  // 1. One-Click Remote Unlock (Real-time Push to Student Mobile)
  const handleRemoteUnlock = async (student: LiveProctorStudentCardState) => {
    setStudents((prev) =>
      prev.map((s) =>
        s.studentId === student.studentId
          ? { ...s, securityState: 'SAFE', latestViolationReason: undefined }
          : s
      )
    );

    try {
      const cmdId = `cmd_unlock_${Date.now()}_${student.studentId}`;
      await upsertStoreRecord('cbt_proctor_commands', cmdId, {
        id: cmdId,
        command: 'REMOTE_UNLOCK',
        examId: 'cbt',
        studentId: student.studentId,
        proctorId: currentUser?.id || 'proctor',
        proctorName: currentUser?.nama || 'Pengawas Ruang',
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        acknowledgedByStudent: false,
      });

      await upsertStoreRecord('exam_activity_logs', `${student.studentId}_log`, {
        isLocked: false,
        isBlocked: false,
        antiCheatColor: 'GREEN',
        securityState: 'SAFE',
        unlockedAt: new Date().toISOString(),
        unlockedBy: currentUser?.nama || 'Proktor',
      }, { merge: true });
    } catch (e) {
      console.warn('[Proctor Command Unlock Warning]:', e);
    }

    showToast(
      'Ujian Terbuka',
      `Layar HP ${student.studentName} telah dibuka dari jarak jauh (Remote Unlock). Perintah aktif terkirim secara real-time.`,
      'success'
    );
  };

  // 2. Pause / Resume Toggle
  const handleTogglePause = async (student: LiveProctorStudentCardState) => {
    const nextPaused = !student.isPaused;
    setStudents((prev) =>
      prev.map((s) => (s.studentId === student.studentId ? { ...s, isPaused: nextPaused } : s))
    );

    try {
      const cmdId = `cmd_pause_${Date.now()}_${student.studentId}`;
      await upsertStoreRecord('cbt_proctor_commands', cmdId, {
        id: cmdId,
        command: nextPaused ? 'PAUSE_EXAM' : 'RESUME_EXAM',
        examId: 'cbt',
        studentId: student.studentId,
        proctorId: currentUser?.id || 'proctor',
        proctorName: currentUser?.nama || 'Pengawas Ruang',
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        acknowledgedByStudent: false,
      });
    } catch (e) {}

    showToast(
      nextPaused ? 'Ujian Dijeda' : 'Ujian Dilanjutkan',
      `Ujian untuk ${student.studentName} ${nextPaused ? 'dijeda sementara via real-time sync.' : 'dilanjutkan kembali.'}`,
      'info'
    );
  };

  // 3. Send Push Warning Message
  const handleSendWarning = async () => {
    if (!messageTarget) return;

    const targetStudentId = messageTarget.studentId;
    const targetStudentName = messageTarget.studentName;

    setStudents((prev) =>
      prev.map((s) =>
        s.studentId === targetStudentId
          ? { ...s, activePushedMessage: warningMessageText }
          : s
      )
    );

    try {
      const cmdId = `cmd_warn_${Date.now()}_${targetStudentId}`;
      await upsertStoreRecord('cbt_proctor_commands', cmdId, {
        id: cmdId,
        command: 'PUSH_WARNING_MESSAGE',
        examId: 'cbt',
        studentId: targetStudentId,
        proctorId: currentUser?.id || 'proctor',
        proctorName: currentUser?.nama || 'Pengawas Ruang',
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        params: {
          warningMessage: warningMessageText,
        },
        acknowledgedByStudent: false,
      });
    } catch (e) {}

    showToast(
      'Pesan Peringatan Terkirim',
      `Peringatan langsung dikirimkan ke layar HP ${targetStudentName}.`,
      'success'
    );
    setMessageTarget(null);
  };

  // 4. Force Submit / Disqualify
  const handleDisqualify = async () => {
    if (!disqualifyTarget) return;

    const targetId = disqualifyTarget.studentId;
    const targetName = disqualifyTarget.studentName;

    setStudents((prev) =>
      prev.map((s) =>
        s.studentId === targetId
          ? {
              ...s,
              securityState: 'DISQUALIFIED',
              latestViolationReason: `Diskualifikasi Pengawas: ${disqualifyReason}`,
            }
          : s
      )
    );

    try {
      const cmdId = `cmd_disq_${Date.now()}_${targetId}`;
      await upsertStoreRecord('cbt_proctor_commands', cmdId, {
        id: cmdId,
        command: 'DISQUALIFY',
        examId: 'cbt',
        studentId: targetId,
        proctorId: currentUser?.id || 'proctor',
        proctorName: currentUser?.nama || 'Pengawas Ruang',
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        params: {
          disqualificationReason: disqualifyReason,
        },
        acknowledgedByStudent: false,
      });

      await upsertStoreRecord('exam_activity_logs', `${targetId}_log`, {
        isBlocked: true,
        isLocked: true,
        antiCheatColor: 'RED',
        securityState: 'DISQUALIFIED',
        incidentReason: disqualifyReason,
        disqualifiedAt: new Date().toISOString(),
        disqualifiedBy: currentUser?.nama || 'Proktor',
      }, { merge: true });
    } catch (e) {}

    showToast(
      'Siswa Didiskualifikasi',
      `${targetName} dikeluarkan dari sesi ujian secara real-time. Berita Acara insiden tercatat.`,
      'error'
    );
    setDisqualifyTarget(null);
  };

  // Summary Metrics
  const metrics = useMemo(() => {
    const total = students.length;
    const safe = students.filter((s) => s.securityState === 'SAFE').length;
    const warning = students.filter((s) => s.securityState === 'WARNING').length;
    const locked = students.filter((s) => s.securityState === 'LOCKED_WAITING_PROCTOR').length;
    const disqualified = students.filter((s) => s.securityState === 'DISQUALIFIED').length;
    return { total, safe, warning, locked, disqualified };
  }, [students]);

  // Filtered Students
  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      const matchSearch =
        s.studentName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.nisn.includes(searchQuery) ||
        (s.seatNumber && s.seatNumber.includes(searchQuery));

      const matchStatus =
        statusFilter === 'ALL'
          ? true
          : statusFilter === 'SAFE'
          ? s.securityState === 'SAFE'
          : statusFilter === 'WARNING'
          ? s.securityState === 'WARNING'
          : statusFilter === 'LOCKED'
          ? s.securityState === 'LOCKED_WAITING_PROCTOR'
          : s.securityState === 'DISQUALIFIED';

      return matchSearch && matchStatus;
    });
  }, [students, searchQuery, statusFilter]);

  const isSupervisorAllowed =
    isExamSupervisorModeActive(state?.schoolInfo) &&
    canUserAccessSupervisorPortal(currentUser, state?.schoolInfo);

  if (!isSupervisorAllowed) {
    return null;
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12 animate-fade-in">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-3xl p-6 sm:p-8 text-white shadow-xl border border-indigo-900/30 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-indigo-400 text-xs font-bold tracking-widest uppercase">
            <Activity className="w-4 h-4 animate-pulse" />
            <span>Pusat Kendali Pengawas Ruang (Proctor Command Center)</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight flex items-center gap-3">
            <span>Live Monitoring & AI Alert Stream</span>
          </h1>
          <p className="text-sm text-slate-300 max-w-2xl">
            Pantau status kartu ujian siswa di browser smartphone, respons alert pelanggaran AI, dan buka kunci ujian (*Remote Unlock*) secara real-time.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-4 shrink-0">
          {/* Dynamic PIN Card */}
          <div className="bg-slate-800/90 border border-slate-700/80 rounded-2xl p-4 flex items-center gap-4 shrink-0 shadow-lg">
          <div>
            <div className="text-[10px] text-slate-400 uppercase font-bold tracking-wider">
              PIN Resume Pengawas
            </div>
            <div className="text-2xl font-mono font-black tracking-widest text-amber-400">
              {activeProctorPin}
            </div>
            <div className="text-[10px] text-slate-400">Input di HP siswa bila terkunci</div>
          </div>
          <div className="flex flex-col gap-1.5">
            <button
              onClick={copyPin}
              className="py-1.5 px-3 rounded-lg bg-slate-700 hover:bg-slate-600 text-white font-bold text-xs transition-all"
            >
              {pinCopied ? 'Tersalin!' : 'Salin PIN'}
            </button>
            <button
              onClick={handleGenerateNewPin}
              className="py-1.5 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs transition-all"
            >
              Acak Baru
            </button>
          </div>
        </div>
      </div>
    </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3.5">
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-sm">
          <span className="text-[11px] font-bold text-slate-400 uppercase">Total Peserta</span>
          <div className="text-2xl font-black text-slate-900 mt-1">{metrics.total}</div>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-emerald-200 shadow-sm bg-emerald-50/20">
          <span className="text-[11px] font-bold text-emerald-600 uppercase">Kondisi Aman</span>
          <div className="text-2xl font-black text-emerald-700 mt-1">{metrics.safe}</div>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-amber-200 shadow-sm bg-amber-50/20">
          <span className="text-[11px] font-bold text-amber-600 uppercase">Peringatan</span>
          <div className="text-2xl font-black text-amber-700 mt-1">{metrics.warning}</div>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-red-200 shadow-sm bg-red-50/20">
          <span className="text-[11px] font-bold text-red-600 uppercase">Terkunci (Locked)</span>
          <div className="text-2xl font-black text-red-700 mt-1 animate-pulse">
            {metrics.locked}
          </div>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-300 shadow-sm bg-slate-50">
          <span className="text-[11px] font-bold text-slate-500 uppercase">Didiskualifikasi</span>
          <div className="text-2xl font-black text-slate-700 mt-1">{metrics.disqualified}</div>
        </div>
      </div>

      {/* Main Split View: Left = Student Grid, Right = AI Alert Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column (2 Cols): Student Grid */}
        <div className="lg:col-span-2 space-y-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Cari siswa, NISN, atau no. kursi..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="py-2 px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 bg-white"
              >
                <option value="ALL">Semua Status</option>
                <option value="SAFE">Aman</option>
                <option value="WARNING">Peringatan</option>
                <option value="LOCKED">Terkunci (Butuh Unlock)</option>
                <option value="DISQUALIFIED">Didiskualifikasi</option>
              </select>
            </div>
          </div>

          {/* High-Density Student Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {filteredStudents.map((student) => {
              const isLocked = student.securityState === 'LOCKED_WAITING_PROCTOR';
              const isWarning = student.securityState === 'WARNING';
              const isDisqualified = student.securityState === 'DISQUALIFIED';

              return (
                <div
                  key={student.studentId}
                  className={`p-4 rounded-2xl border transition-all relative flex flex-col justify-between ${
                    isLocked
                      ? 'bg-red-50/80 border-red-400 shadow-md ring-2 ring-red-400 animate-pulse'
                      : isWarning
                      ? 'bg-amber-50/50 border-amber-300'
                      : isDisqualified
                      ? 'bg-slate-100 border-slate-300 opacity-60'
                      : 'bg-white border-slate-200/90 hover:border-indigo-300 shadow-sm'
                  }`}
                >
                  <div className="space-y-3">
                    {/* Top Row: Seat & Status Badges */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-slate-900 text-white font-mono font-bold text-xs flex items-center justify-center">
                          {student.seatNumber || '—'}
                        </span>
                        <div>
                          <h4 className="font-bold text-slate-900 text-xs leading-tight">
                            {student.studentName}
                          </h4>
                          <span className="text-[10px] text-slate-400 font-mono">
                            {student.className} • {student.nisn}
                          </span>
                        </div>
                      </div>

                      {/* Security State Badge */}
                      <span
                        className={`px-2 py-0.5 rounded-md font-bold text-[10px] uppercase ${
                          isLocked
                            ? 'bg-red-600 text-white'
                            : isWarning
                            ? 'bg-amber-100 text-amber-800 border border-amber-300'
                            : isDisqualified
                            ? 'bg-slate-800 text-white'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {isLocked
                          ? 'Terkunci'
                          : isWarning
                          ? `Strike ${student.strikeCount}`
                          : isDisqualified
                          ? 'Blokir'
                          : 'Aman'}
                      </span>
                    </div>

                    {/* Progress & Telemetry */}
                    <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 text-center text-xs">
                      <div>
                        <span className="text-[9px] text-slate-400 font-bold uppercase block">
                          Progress
                        </span>
                        <span className="font-bold font-mono text-slate-800">
                          {student.currentQuestion}/{student.totalQuestions}
                        </span>
                      </div>
                      <div>
                        <span className="text-[9px] text-slate-400 font-bold uppercase block">
                          Koneksi
                        </span>
                        <span
                          className={`font-bold text-[11px] flex items-center justify-center gap-1 ${
                            student.connectionStatus === 'ONLINE'
                              ? 'text-emerald-600'
                              : 'text-amber-600'
                          }`}
                        >
                          {student.connectionStatus === 'ONLINE' ? (
                            <Wifi className="w-3 h-3" />
                          ) : (
                            <WifiOff className="w-3 h-3" />
                          )}
                          <span>{student.connectionStatus === 'ONLINE' ? 'Online' : 'Offline'}</span>
                        </span>
                      </div>
                      <div>
                        <span className="text-[9px] text-slate-400 font-bold uppercase block">
                          Sisa Waktu
                        </span>
                        <span className="font-bold font-mono text-slate-800">
                          {Math.floor(student.remainingSeconds / 60)}m
                        </span>
                      </div>
                    </div>

                    {/* Incident Notice if any */}
                    {student.latestViolationReason && (
                      <div className="p-2 rounded-lg bg-red-100/70 border border-red-200 text-red-900 text-[11px] leading-tight flex items-start gap-1.5 min-w-0">
                        <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                          <strong>{student.latestViolationTime}:</strong> {student.latestViolationReason}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Bottom Action Toolbar */}
                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 mt-3">
                    {isLocked ? (
                      <button
                        onClick={() => handleRemoteUnlock(student)}
                        className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-bold text-xs text-white shadow-md shadow-emerald-600/30 flex items-center justify-center gap-1.5 active:scale-98"
                      >
                        <Unlock className="w-4 h-4" />
                        <span>Buka Kunci Layar (Remote Unlock)</span>
                      </button>
                    ) : (
                      <>
                        <button
                          onClick={() => setMessageTarget(student)}
                          className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1"
                          title="Kirim Pesan Layar"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Peringatan</span>
                        </button>

                        <button
                          onClick={() => handleTogglePause(student)}
                          className={`p-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 ${
                            student.isPaused
                              ? 'bg-amber-100 text-amber-800 border-amber-300'
                              : 'border-slate-200 hover:bg-slate-100 text-slate-700'
                          }`}
                          title="Pause / Resume Ujian"
                        >
                          {student.isPaused ? (
                            <Play className="w-3.5 h-3.5" />
                          ) : (
                            <Pause className="w-3.5 h-3.5" />
                          )}
                          <span className="hidden sm:inline">
                            {student.isPaused ? 'Lanjut' : 'Jeda'}
                          </span>
                        </button>

                        <button
                          onClick={() => setDisqualifyTarget(student)}
                          className="p-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs font-semibold flex items-center gap-1"
                          title="Diskualifikasi / Force Submit"
                        >
                          <FileX className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Diskualifikasi</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Column (1 Col): Real-Time AI Alert Stream Feed */}
        <div className="bg-white rounded-3xl p-5 border border-slate-200/80 shadow-sm flex flex-col h-[700px]">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <Camera className="w-4 h-4 text-indigo-600" />
              <h3 className="font-bold text-slate-900 text-sm">
                Stream Pelanggaran AI & Layar ({alertFeed.length})
              </h3>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-bold text-[10px] animate-pulse">
              Live Feed
            </span>
          </div>

          <div className="flex-1 min-h-0 min-w-0 overscroll-contain overflow-y-auto space-y-3 pt-3 pr-1">
            {alertFeed.map((alert) => (
              <div
                key={alert.id}
                className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2 hover:bg-slate-100/80 transition-colors min-w-0"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span
                    className={`font-mono font-bold px-2 py-0.5 rounded text-[10px] ${
                      alert.severity === 'critical'
                        ? 'bg-red-600 text-white'
                        : alert.severity === 'high'
                        ? 'bg-red-100 text-red-700'
                        : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    [{alert.type}]
                  </span>
                  <span className="text-slate-400 font-mono text-[11px] shrink-0">
                    {new Date(alert.timestamp).toLocaleTimeString('id-ID')}
                  </span>
                </div>

                <p className="text-xs text-slate-700 font-medium leading-relaxed break-words [overflow-wrap:anywhere]">
                  {alert.description}
                </p>

                {alert.snapshotBase64 ? (
                  <button
                    onClick={() =>
                      setViewSnapshot({
                        studentName: 'Peserta Terdeteksi',
                        type: alert.type,
                        time: new Date(alert.timestamp).toLocaleTimeString('id-ID'),
                        base64: alert.snapshotBase64,
                        description: alert.description,
                      })
                    }
                    className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-600 hover:text-indigo-800"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Lihat Bukti Foto Snapshot</span>
                  </button>
                ) : (
                  <span className="text-[10px] text-slate-400 italic">
                    (Snapshot visual tidak tersedia)
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Modal Kirim Pesan Layar (Direct Warning Push) */}
      {messageTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="max-w-md w-full bg-white rounded-3xl p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 animate-scale-in my-auto max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain">
            <div className="flex items-center gap-3 text-indigo-600 pb-2 border-b border-slate-100">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center font-bold">
                <Send className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-base">Kirim Peringatan Langsung</h3>
                <p className="text-xs text-slate-500">
                  Kepada: {messageTarget.studentName} ({messageTarget.className})
                </p>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                Teks Pesan Layar:
              </label>
              <AutoResizeTextarea
                minRows={3}
                value={warningMessageText}
                onChange={(e) => setWarningMessageText(e.target.value)}
                className="w-full max-w-full min-w-0 p-3 rounded-xl border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setMessageTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                onClick={handleSendWarning}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 font-bold text-xs text-white shadow-lg shadow-indigo-600/30 flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Kirim ke Layar Siswa</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Diskualifikasi / Force Submit */}
      {disqualifyTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="max-w-md w-full bg-white rounded-3xl p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 animate-scale-in my-auto max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain">
            <div className="flex items-center gap-3 text-red-600 pb-2 border-b border-slate-100">
              <div className="w-10 h-10 rounded-xl bg-red-50 flex items-center justify-center font-bold shrink-0">
                <FileX className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-slate-900 text-base">
                  Diskualifikasi & Hentikan Ujian
                </h3>
                <p className="text-xs text-slate-500 break-words">
                  Peserta: {disqualifyTarget.studentName} (Kursi {disqualifyTarget.seatNumber})
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Tindakan ini akan menghentikan ujian siswa seketika dan membuat Berita Acara Pelanggaran resmi. Jawaban yang ada akan dikumpulkan secara paksa.
            </p>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                Alasan Diskualifikasi:
              </label>
              <AutoResizeTextarea
                minRows={2}
                value={disqualifyReason}
                onChange={(e) => setDisqualifyReason(e.target.value)}
                className="w-full max-w-full min-w-0 p-2.5 rounded-xl border border-slate-200 text-xs text-slate-800"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setDisqualifyTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                onClick={handleDisqualify}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 font-bold text-xs text-white shadow-lg shadow-red-600/30 flex items-center gap-1.5"
              >
                <FileX className="w-3.5 h-3.5" />
                <span>Konfirmasi Diskualifikasi</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
