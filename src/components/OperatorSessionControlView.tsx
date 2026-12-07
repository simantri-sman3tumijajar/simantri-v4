import React, { useState, useEffect, useMemo } from 'react';
import {
  RotateCcw,
  Smartphone,
  Wifi,
  WifiOff,
  Clock,
  KeyRound,
  RefreshCw,
  Search,
  Filter,
  AlertTriangle,
  CheckCircle2,
  Lock,
  Unlock,
  Layers,
  Send,
  Zap,
  UserCheck,
  UserX,
  FileCheck,
} from 'lucide-react';
import { upsertStoreRecord } from '../utils/localRealtimeStore';
import { useApp } from '../context/AppContext';
import { OperatorDeviceSessionRecord, ExamRoomScheduleToken } from '../types/cbtCommandCenter';

export const OperatorSessionControlView: React.FC = () => {
  const { currentUser, showToast, state } = useApp();

  // Search & Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRoom, setSelectedRoom] = useState<string>('ALL');
  const [filterSyncStatus, setFilterSyncStatus] = useState<'ALL' | 'ONLINE' | 'PENDING_OFFLINE'>('ALL');

  // Token Generator State
  const [activeToken, setActiveToken] = useState<string>('ASAJ26');
  const [tokenRollingMode, setTokenRollingMode] = useState<'STATIC' | 'ROLLING_15_MIN'>('ROLLING_15_MIN');
  const [lastTokenGeneratedAt, setLastTokenGeneratedAt] = useState<string>(new Date().toLocaleTimeString('id-ID'));

  // Reset Device Modal State
  const [unbindTarget, setUnbindTarget] = useState<OperatorDeviceSessionRecord | null>(null);
  const [unbindReason, setUnbindReason] = useState<string>('HP Siswa Mati Total / Rusak');
  const [isProcessingUnbind, setIsProcessingUnbind] = useState<boolean>(false);

  // Time Compensation Modal State
  const [timeTarget, setTimeTarget] = useState<OperatorDeviceSessionRecord | 'ALL' | null>(null);
  const [extraMinutes, setExtraMinutes] = useState<number>(10);

  // Live Mock / Real-Time Sessions
  const [sessions, setSessions] = useState<OperatorDeviceSessionRecord[]>([
    {
      id: 'ASAJ2026_122601001',
      examId: 'ASAJ2026',
      studentId: '122601001',
      studentName: 'Ahmad Dani Pratama',
      nisn: '0068192841',
      className: 'XII-1',
      sessionToken: 'sess_token_98fa01',
      deviceFingerprint: 'DEV-A84F2B',
      deviceModel: 'Samsung Galaxy A54 (Android 14)',
      ipAddress: '192.168.1.45',
      isDeviceBound: true,
      isSessionLocked: false,
      unbindHistory: [],
      connectionStatus: 'ONLINE',
      localPendingSyncCount: 0,
      lastHeartbeat: Date.now() - 3000,
      timeCompensationMinutes: 0,
    },
    {
      id: 'ASAJ2026_122601002',
      examId: 'ASAJ2026',
      studentId: '122601002',
      studentName: 'Alya Nuraini Safitri',
      nisn: '0068192842',
      className: 'XII-1',
      sessionToken: 'sess_token_77ca12',
      deviceFingerprint: 'DEV-F719C4',
      deviceModel: 'Xiaomi Redmi Note 12 (MIUI 14)',
      ipAddress: '192.168.1.72',
      isDeviceBound: true,
      isSessionLocked: false,
      unbindHistory: [],
      connectionStatus: 'OFFLINE_LOCAL',
      localPendingSyncCount: 3, // 3 jawaban masih antre di IndexedDB
      lastHeartbeat: Date.now() - 45000,
      timeCompensationMinutes: 0,
    },
    {
      id: 'ASAJ2026_122601005',
      examId: 'ASAJ2026',
      studentId: '122601005',
      studentName: 'Dimas Aditya Saputra',
      nisn: '0068192845',
      className: 'XII-2',
      sessionToken: 'sess_token_33bc89',
      deviceFingerprint: 'DEV-88B110',
      deviceModel: 'Infinix Hot 30 (Android 13)',
      ipAddress: '192.168.1.104',
      isDeviceBound: true,
      isSessionLocked: true,
      unbindHistory: [
        {
          unbindTimestamp: '08:15:30',
          operatorId: 'operator_01',
          operatorName: 'Operator Lab CBT',
          reason: 'Baterai HP Drop / Ganti ke HP Cadangan',
          previousFingerprint: 'DEV-7700AA',
        },
      ],
      connectionStatus: 'ONLINE',
      localPendingSyncCount: 0,
      lastHeartbeat: Date.now() - 5000,
      timeCompensationMinutes: 5,
    },
  ]);

  // Generate Rolling Token
  const generateNewToken = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let token = '';
    for (let i = 0; i < 6; i++) {
      token += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    setActiveToken(token);
    setLastTokenGeneratedAt(new Date().toLocaleTimeString('id-ID'));
    showToast('Token Baru Dirilis', `Token ujian berhasil diperbarui: ${token}`, 'success');
  };

  // Force Unbind Action (Reset Kunci Perangkat Tanpa Hapus Jawaban)
  const handleForceUnbindDevice = async () => {
    if (!unbindTarget) return;
    setIsProcessingUnbind(true);

    try {
      const newHistoryItem = {
        unbindTimestamp: new Date().toLocaleTimeString('id-ID'),
        operatorId: currentUser?.id || 'operator',
        operatorName: currentUser?.nama || 'Operator CBT',
        reason: unbindReason,
        previousFingerprint: unbindTarget.deviceFingerprint,
      };

      setSessions((prev) =>
        prev.map((s) => {
          if (s.studentId === unbindTarget.studentId) {
            return {
              ...s,
              isDeviceBound: false,
              deviceFingerprint: '',
              sessionToken: `sess_reset_${Date.now()}`,
              isSessionLocked: false,
              unbindHistory: [newHistoryItem, ...s.unbindHistory],
            };
          }
          return s;
        })
      );

      try {
        await upsertStoreRecord('cbt_sessions', `${unbindTarget.examId}_${unbindTarget.studentId}`, {
          isDeviceBound: false,
          deviceFingerprint: '',
          isSessionLocked: false,
          lastUnboundAt: new Date().toISOString(),
          lastUnboundBy: currentUser?.nama || 'Operator CBT',
          unbindReason,
        }, { merge: true });

        await upsertStoreRecord('exam_activity_logs', `${unbindTarget.studentId}_log`, {
          isLocked: false,
          isBlocked: false,
          deviceResetAt: new Date().toISOString(),
          deviceResetBy: currentUser?.nama || 'Operator CBT',
        }, { merge: true });
      } catch (e) {}

      showToast(
        'Sesi Perangkat Berhasil Direset',
        `Kunci HP ${unbindTarget.studentName} telah dibuka. Siswa dapat login menggunakan HP cadangan. Seluruh jawaban sebelumnya tetap utuh.`,
        'success'
      );
      setUnbindTarget(null);
    } catch (e: any) {
      showToast('Gagal Reset', e.message || 'Terjadi kesalahan.', 'error');
    } finally {
      setIsProcessingUnbind(false);
    }
  };

  // Add Time Compensation
  const handleApplyExtraTime = async () => {
    if (!timeTarget) return;

    if (timeTarget === 'ALL') {
      setSessions((prev) =>
        prev.map((s) => ({
          ...s,
          timeCompensationMinutes: s.timeCompensationMinutes + extraMinutes,
        }))
      );

      try {
        for (const s of sessions) {
          upsertStoreRecord('exam_activity_logs', `${s.studentId}_log`, {
            extendedMinutesTotal: extraMinutes,
            warningMessage: `Kompensasi Waktu: Ditambahkan +${extraMinutes} menit oleh Operator (${currentUser?.nama || 'Operator'}).`,
            updatedAt: new Date().toISOString(),
          }, { merge: true }).catch(() => {});
        }
      } catch (e) {}

      showToast(
        'Kompensasi Waktu Diterapkan',
        `Ditambahkan +${extraMinutes} menit untuk seluruh peserta di ruangan ini via real-time stream.`,
        'success'
      );
    } else {
      setSessions((prev) =>
        prev.map((s) =>
          s.studentId === timeTarget.studentId
            ? { ...s, timeCompensationMinutes: s.timeCompensationMinutes + extraMinutes }
            : s
        )
      );

      try {
        await upsertStoreRecord('exam_activity_logs', `${timeTarget.studentId}_log`, {
          extendedMinutesTotal: extraMinutes,
          warningMessage: `Kompensasi Waktu: Ditambahkan +${extraMinutes} menit oleh Operator (${currentUser?.nama || 'Operator'}).`,
          updatedAt: new Date().toISOString(),
        }, { merge: true });
      } catch (e) {}

      showToast(
        'Kompensasi Waktu Berhasil',
        `Ditambahkan +${extraMinutes} menit untuk siswa ${timeTarget.studentName}.`,
        'success'
      );
    }
    setTimeTarget(null);
  };

  // Check pending offline syncs before closing room session
  const totalPendingAnswers = useMemo(() => {
    return sessions.reduce((acc, s) => acc + s.localPendingSyncCount, 0);
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      const matchSearch =
        s.studentName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.nisn.includes(searchQuery) ||
        s.className.toLowerCase().includes(searchQuery.toLowerCase());

      const matchSync =
        filterSyncStatus === 'ALL'
          ? true
          : filterSyncStatus === 'ONLINE'
          ? s.connectionStatus === 'ONLINE' && s.localPendingSyncCount === 0
          : s.localPendingSyncCount > 0 || s.connectionStatus === 'OFFLINE_LOCAL';

      return matchSearch && matchSync;
    });
  }, [sessions, searchQuery, filterSyncStatus]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12 animate-fade-in">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 rounded-3xl p-6 sm:p-8 text-white shadow-xl border border-blue-900/30 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-cyan-400 text-xs font-bold tracking-widest uppercase">
            <Zap className="w-4 h-4" />
            <span>Pusat Kendali Operasional CBT • Operator Sekolah</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
            Manajemen Sesi & Ketahanan Teknis
          </h1>
          <p className="text-sm text-slate-300 max-w-2xl">
            Pantau keterikatan perangkat (Single-Device Lock), tangani reset HP siswa yang rusak/habis baterai, rilis token bergilir, dan audit antrean offline sebelum penutupan sesi.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-4 shrink-0">
          {/* Rolling Token Card */}
          <div className="bg-slate-800/90 border border-slate-700/80 rounded-2xl p-4 flex items-center gap-4 shrink-0 shadow-lg">
          <div>
            <div className="text-[10px] text-slate-400 uppercase font-bold tracking-wider">
              Token Rilis Ujian
            </div>
            <div className="text-2xl font-mono font-black tracking-widest text-emerald-400">
              {activeToken}
            </div>
            <div className="text-[10px] text-slate-400">
              Dirilis: {lastTokenGeneratedAt}
            </div>
          </div>
          <button
            onClick={generateNewToken}
            className="p-3 rounded-xl bg-blue-600 hover:bg-blue-500 active:scale-95 text-white transition-all shadow-md shadow-blue-600/30"
            title="Generate Token Baru"
          >
            <RefreshCw className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>

      {/* Audit Antrean Offline Banner */}
      {totalPendingAnswers > 0 && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border-2 border-amber-500/30 text-amber-900 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-6 h-6 text-amber-600 shrink-0" />
            <div>
              <h4 className="font-bold text-sm text-amber-900">
                Peringatan: Terdapat {totalPendingAnswers} Butir Jawaban Belum Tersinkronkan!
              </h4>
              <p className="text-xs text-amber-800">
                Ada beberapa HP siswa yang sempat offline dan menyimpan jawaban di IndexedDB lokal. Harap pastikan HP siswa terhubung ke Wi-Fi agar antrean terkirim sebelum ujian ditutup resmi.
              </p>
            </div>
          </div>
          <button
            onClick={() => setFilterSyncStatus('PENDING_OFFLINE')}
            className="px-4 py-2 bg-amber-600 text-white rounded-xl font-bold text-xs shrink-0 hover:bg-amber-700 shadow-md"
          >
            Filter Siswa Tertunda
          </button>
        </div>
      )}

      {/* Main Controls & Table */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
          {/* Search */}
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Cari siswa, NISN, atau kelas..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {/* Filter Sync Status */}
            <select
              value={filterSyncStatus}
              onChange={(e) => setFilterSyncStatus(e.target.value as any)}
              className="py-2 px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 bg-white"
            >
              <option value="ALL">Semua Status Koneksi</option>
              <option value="ONLINE">Hanya Online & Tersinkron</option>
              <option value="PENDING_OFFLINE">Ada Antrean Offline</option>
            </select>

            {/* Mass Extra Time Button */}
            <button
              onClick={() => setTimeTarget('ALL')}
              className="py-2 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs flex items-center gap-1.5 transition-all shadow-sm"
            >
              <Clock className="w-4 h-4" />
              <span>+ Tambah Waktu Masal</span>
            </button>
          </div>
        </div>

        {/* Student Session Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200">
              <tr>
                <th className="py-3 px-4">Peserta Ujian</th>
                <th className="py-3 px-4">Perangkat & Model</th>
                <th className="py-3 px-4">Sidik Jari / Token Sesi</th>
                <th className="py-3 px-4 text-center">Status Koneksi</th>
                <th className="py-3 px-4 text-center">Antrean Offline</th>
                <th className="py-3 px-4 text-center">Kompensasi</th>
                <th className="py-3 px-4 text-right">Aksi Operator</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {filteredSessions.map((s) => (
                <tr key={s.studentId} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-3 px-4">
                    <div className="font-bold text-slate-900">{s.studentName}</div>
                    <div className="text-[11px] text-slate-400 font-mono">
                      {s.className} • NISN: {s.nisn}
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                      <Smartphone className="w-3.5 h-3.5 text-slate-400" />
                      <span>{s.deviceModel}</span>
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono">IP: {s.ipAddress}</div>
                  </td>
                  <td className="py-3 px-4 font-mono text-[11px]">
                    <div className="font-bold text-indigo-700">
                      {s.isDeviceBound ? s.deviceFingerprint : '(Telah Direset - Belum Terikat)'}
                    </div>
                    <div className="text-slate-400 break-all max-w-[180px] text-[10px]">
                      {s.sessionToken}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-center">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold ${
                        s.connectionStatus === 'ONLINE'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {s.connectionStatus === 'ONLINE' ? (
                        <Wifi className="w-3 h-3" />
                      ) : (
                        <WifiOff className="w-3 h-3" />
                      )}
                      <span>{s.connectionStatus}</span>
                    </span>
                  </td>
                  <td className="py-3 px-4 text-center font-bold font-mono">
                    {s.localPendingSyncCount > 0 ? (
                      <span className="text-amber-600 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
                        {s.localPendingSyncCount} Jawaban
                      </span>
                    ) : (
                      <span className="text-emerald-600">0 (Sinkron)</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-center font-bold text-slate-700 font-mono">
                    {s.timeCompensationMinutes > 0 ? `+${s.timeCompensationMinutes} mnt` : '-'}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => setTimeTarget(s)}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 transition-all"
                        title="Tambah Waktu Individu"
                      >
                        <Clock className="w-3.5 h-3.5" />
                      </button>

                      <button
                        onClick={() => setUnbindTarget(s)}
                        className="py-1.5 px-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-white font-bold text-[11px] flex items-center gap-1 active:scale-95 transition-all shadow-sm shadow-red-600/20"
                        title="Lepas Kunci Perangkat (Ganti HP)"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reset Perangkat</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Reset Perangkat (Force Unbind Device) */}
      {unbindTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="max-w-md w-full bg-white rounded-3xl p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 animate-scale-in my-auto max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain">
            <div className="flex items-center gap-3 text-red-600 pb-2 border-b border-slate-100">
              <div className="w-10 h-10 rounded-xl bg-red-50 flex items-center justify-center font-bold">
                <RotateCcw className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-base">Reset Kunci Perangkat Siswa</h3>
                <p className="text-xs text-slate-500">Force Unbind Device Fingerprint</p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
              <p>
                <strong>Nama Siswa:</strong> {unbindTarget.studentName} ({unbindTarget.className})
              </p>
              <p>
                <strong>Perangkat Lama:</strong> {unbindTarget.deviceModel} ({unbindTarget.deviceFingerprint})
              </p>
              <p className="text-emerald-700 font-medium pt-1">
                ✓ Seluruh jawaban yang tersimpan di server tetap aman dan tidak akan terhapus.
              </p>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                Alasan Penggantian Perangkat (Wajib Diisi untuk Audit Log):
              </label>
              <select
                value={unbindReason}
                onChange={(e) => setUnbindReason(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 bg-white"
              >
                <option value="HP Siswa Mati Total / Baterai Habis">
                  HP Siswa Mati Total / Baterai Habis
                </option>
                <option value="Layar HP Rusak / Tidak Responsif">
                  Layar HP Rusak / Tidak Responsif
                </option>
                <option value="Koneksi Wi-Fi Perangkat Lama Bermasalah">
                  Koneksi Wi-Fi Perangkat Lama Bermasalah
                </option>
                <option value="Pindah ke HP Cadangan Sekolah">Pindah ke HP Cadangan Sekolah</option>
              </select>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setUnbindTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                onClick={handleForceUnbindDevice}
                disabled={isProcessingUnbind}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 font-bold text-xs text-white shadow-lg shadow-red-600/30 flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{isProcessingUnbind ? 'Mereset...' : 'Konfirmasi Buka Kunci HP'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Tambah Waktu Kompensasi */}
      {timeTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="max-w-sm w-full bg-white rounded-3xl p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 animate-scale-in my-auto max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain">
            <div className="flex items-center gap-3 text-indigo-600 pb-2 border-b border-slate-100">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center font-bold">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-base">Kompensasi Waktu Teknis</h3>
                <p className="text-xs text-slate-500">
                  {timeTarget === 'ALL'
                    ? 'Diterapkan ke Seluruh Siswa'
                    : `Siswa: ${timeTarget.studentName}`}
                </p>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                Pilih Durasi Tambahan:
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[5, 10, 15].map((m) => (
                  <button
                    key={m}
                    onClick={() => setExtraMinutes(m)}
                    className={`py-2 rounded-xl font-bold text-xs border transition-all ${
                      extraMinutes === m
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-md'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    +{m} Menit
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setTimeTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                onClick={handleApplyExtraTime}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 font-bold text-xs text-white shadow-lg shadow-indigo-600/30"
              >
                Terapkan Kompensasi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
