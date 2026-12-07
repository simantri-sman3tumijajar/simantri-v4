import React, { useState, useEffect } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  Sliders,
  MapPin,
  Wifi,
  Globe,
  Camera,
  Layers,
  Save,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Sparkles,
  FileText,
  UserCheck,
  UserX,
  ExternalLink,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { getStoreRecord, upsertStoreRecord } from '../utils/localRealtimeStore';
import { useApp } from '../context/AppContext';
import { AdminExamSecurityPolicy, StudentIntegrityReportItem } from '../types/cbtCommandCenter';

export const DEFAULT_ADMIN_POLICY: AdminExamSecurityPolicy = {
  id: 'global_cbt_policy',
  updatedAt: new Date().toISOString(),
  updatedBy: 'Admin SiMantri',
  maxStrikesBeforeLock: 3,
  maxStrikesPermanentBlock: 6,
  audioSirenEnabled: true,
  instantPrivacyOverlayEnabled: true,
  aiProctoring: {
    enabled: true,
    scanIntervalMs: 1800,
    detectFaceLost: true,
    faceLostGracePeriodSec: 4,
    detectMultiFace: true,
    detectSecondaryDevice: true,
    detectSuspiciousGaze: true,
    maxGazeAngleToleranceDeg: 35,
    captureSnapshotOnViolation: true,
  },
  watermark: {
    enabled: true,
    includeStudentName: true,
    includeNisn: true,
    includeIpAddress: true,
    includeTimestamp: true,
    opacityPercent: 18,
    driftSpeedSeconds: 4,
  },
  questionSecurity: {
    seededRandomization: true,
    shuffleOptions: true,
    oneQuestionPerScreen: true,
    timeLimitPerQuestionEnabled: false,
    defaultQuestionTimeLimitSec: 90,
    lockPassedQuestions: false,
  },
  networkSecurity: {
    geofenceEnabled: true,
    schoolLatitude: -4.48492,
    schoolLongitude: 105.15823,
    maxRadiusMeters: 250,
    strictIpWhitelistEnabled: false,
    allowedIpPrefixes: ['192.168.1.', '10.0.', '182.253.'],
    blockVpnAndProxy: true,
    enforceTimezoneCheck: true,
    targetTimezone: 'Asia/Jakarta',
  },
};

export const AdminExamSecurityPolicyView: React.FC = () => {
  const { currentUser, showToast } = useApp();
  const [activeTab, setActiveTab] = useState<'POLICY_CONFIG' | 'INTEGRITY_REPORT'>('POLICY_CONFIG');
  const [policy, setPolicy] = useState<AdminExamSecurityPolicy>(DEFAULT_ADMIN_POLICY);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [newIpPrefix, setNewIpPrefix] = useState<string>('');

  // Post-Exam Integrity Report Mock/Live data
  const [integrityReports, setIntegrityReports] = useState<StudentIntegrityReportItem[]>([
    {
      studentId: '122601001',
      studentName: 'Ahmad Dani Pratama',
      nisn: '0068192841',
      className: 'XII-1',
      examId: 'ASAJ2026',
      examTitle: 'Asesmen Akhir Jenjang (ASAJ) Matematika',
      score: 87.5,
      totalQuestions: 40,
      integrityScore: 98,
      strikeCount: 1,
      appSwitchCount: 1,
      aiViolationsCount: 0,
      lockdownViolationsCount: 1,
      status: 'BERSIH',
      violationSnapshots: [],
    },
    {
      studentId: '122601004',
      studentName: 'Bima Satria Yudha',
      nisn: '0068192844',
      className: 'XII-1',
      examId: 'ASAJ2026',
      examTitle: 'Asesmen Akhir Jenjang (ASAJ) Matematika',
      score: 72.0,
      totalQuestions: 40,
      integrityScore: 65,
      strikeCount: 4,
      appSwitchCount: 2,
      aiViolationsCount: 2,
      lockdownViolationsCount: 2,
      status: 'MENCURIGAKAN',
      violationSnapshots: [
        {
          timestamp: '08:24:12',
          type: 'GAZE_SUSPICIOUS',
          description: 'Arah kepala dan mata menoleh ke samping kanan berulang kali',
        },
        {
          timestamp: '08:41:05',
          type: 'SPLIT_SCREEN',
          description: 'Layar terbelah (Split screen terdeteksi)',
        },
      ],
    },
    {
      studentId: '122601009',
      studentName: 'Citra Kirana Lestari',
      nisn: '0068192849',
      className: 'XII-2',
      examId: 'ASAJ2026',
      examTitle: 'Asesmen Akhir Jenjang (ASAJ) Matematika',
      score: 45.0,
      totalQuestions: 40,
      integrityScore: 30,
      strikeCount: 6,
      appSwitchCount: 4,
      aiViolationsCount: 2,
      lockdownViolationsCount: 4,
      status: 'DIDISKUALIFIKASI',
      violationSnapshots: [
        {
          timestamp: '08:15:20',
          type: 'APP_SWITCH',
          description: 'Membuka aplikasi lain (WhatsApp/Chrome)',
        },
        {
          timestamp: '08:35:10',
          type: 'MULTI_FACE',
          description: 'Terdeteksi 2 wajah di kamera depan HP siswa',
        },
      ],
    },
  ]);

  // Load from local real-time store
  useEffect(() => {
    async function loadPolicy() {
      try {
        const snap = await getStoreRecord<Partial<AdminExamSecurityPolicy>>('exam_settings', 'cbt_security_policy');
        if (snap.exists && snap.data) {
          setPolicy({ ...DEFAULT_ADMIN_POLICY, ...snap.data } as AdminExamSecurityPolicy);
        }
      } catch (err) {
        console.warn('Load policy error:', err);
      } finally {
        setIsLoading(false);
      }
    }
    loadPolicy();
  }, []);

  // Save to local real-time store
  const handleSavePolicy = async () => {
    setIsSaving(true);
    try {
      const payload: AdminExamSecurityPolicy = {
        ...policy,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser?.nama || 'Admin SiMantri',
      };
      await upsertStoreRecord('exam_settings', 'cbt_security_policy', payload, { merge: true });
      showToast('Berhasil Menyimpan', 'Kebijakan keamanan ujian CBT diperbarui.', 'success');
    } catch (e: any) {
      showToast('Gagal Menyimpan', e.message || 'Terjadi kesalahan jaringan.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddIpPrefix = () => {
    if (!newIpPrefix.trim()) return;
    const clean = newIpPrefix.trim();
    if (!policy.networkSecurity.allowedIpPrefixes.includes(clean)) {
      setPolicy((prev) => ({
        ...prev,
        networkSecurity: {
          ...prev.networkSecurity,
          allowedIpPrefixes: [...prev.networkSecurity.allowedIpPrefixes, clean],
        },
      }));
    }
    setNewIpPrefix('');
  };

  const handleRemoveIpPrefix = (prefix: string) => {
    setPolicy((prev) => ({
      ...prev,
      networkSecurity: {
        ...prev.networkSecurity,
        allowedIpPrefixes: prev.networkSecurity.allowedIpPrefixes.filter((p) => p !== prefix),
      },
    }));
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12 animate-fade-in">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-3xl p-6 sm:p-8 text-white shadow-xl border border-indigo-900/30 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-indigo-400 text-xs font-bold tracking-widest uppercase">
            <ShieldAlert className="w-4 h-4" />
            <span>Pusat Kendali Keamanan CBT • Administrator</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
            Konfigurasi Kebijakan & Integritas Ujian
          </h1>
          <p className="text-sm text-slate-300 max-w-2xl">
            Atur parameter penguncian browser HP siswa, sensitivitas kecerdasan buatan (AI Proctor), geofencing GPS, pengacakan soal, dan audit pasca-ujian.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => setActiveTab('POLICY_CONFIG')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs transition-all ${
              activeTab === 'POLICY_CONFIG'
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/30'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            Pengaturan Kebijakan
          </button>
          <button
            onClick={() => setActiveTab('INTEGRITY_REPORT')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs transition-all ${
              activeTab === 'INTEGRITY_REPORT'
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/30'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            Laporan Integritas Siswa
          </button>
          {activeTab === 'POLICY_CONFIG' && (
            <button
              onClick={handleSavePolicy}
              disabled={isSaving}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-bold text-xs text-white shadow-lg shadow-emerald-600/30 flex items-center gap-2 active:scale-98 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{isSaving ? 'Menyimpan...' : 'Terapkan Kebijakan'}</span>
            </button>
          )}
        </div>
      </div>

      {activeTab === 'POLICY_CONFIG' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* 1. Toleransi Pelanggaran (Strike Policy) */}
          <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-5">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
              <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center font-bold">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-base">
                  Toleransi Pelanggaran (Strike Policy)
                </h3>
                <p className="text-xs text-slate-500">
                  Ambang batas keluar aplikasi sebelum HP siswa terkunci
                </p>
              </div>
            </div>

            <div className="space-y-4 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Maksimal Strike Kunci Siklus 1 (PIN Pengawas)
                </label>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={1}
                    max={5}
                    value={policy.maxStrikesBeforeLock}
                    onChange={(e) =>
                      setPolicy((p) => ({ ...p, maxStrikesBeforeLock: Number(e.target.value) }))
                    }
                    className="flex-1 min-w-0 accent-indigo-600"
                  />
                  <span className="w-12 text-center py-1 px-2 rounded-lg bg-indigo-50 font-bold text-indigo-700 text-sm">
                    {policy.maxStrikesBeforeLock}x
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Saat mencapai {policy.maxStrikesBeforeLock} kali pindah tab/split screen, ujian terkunci dan membutuhkan PIN Pengawas.
                </p>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Maksimal Strike Diskualifikasi Total (Siklus 2)
                </label>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={4}
                    max={10}
                    value={policy.maxStrikesPermanentBlock}
                    onChange={(e) =>
                      setPolicy((p) => ({ ...p, maxStrikesPermanentBlock: Number(e.target.value) }))
                    }
                    className="flex-1 min-w-0 accent-red-600"
                  />
                  <span className="w-12 text-center py-1 px-2 rounded-lg bg-red-50 font-bold text-red-700 text-sm">
                    {policy.maxStrikesPermanentBlock}x
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Maksimal akumulasi pelanggaran sebelum akun siswa diblokir total secara permanen.
                </p>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                <div>
                  <span className="font-bold text-slate-800 block">Instant Privacy Blackout (0ms)</span>
                  <span className="text-[11px] text-slate-500">
                    Layar langsung menghitam saat tab kehilangan fokus agar tangkapan layar kosong
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={policy.instantPrivacyOverlayEnabled}
                  onChange={(e) =>
                    setPolicy((p) => ({ ...p, instantPrivacyOverlayEnabled: e.target.checked }))
                  }
                  className="w-5 h-5 accent-indigo-600 rounded"
                />
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <span className="font-bold text-slate-800 block">Sirene Peringatan Audio Web</span>
                  <span className="text-[11px] text-slate-500">
                    Bunyikan nada bip peringatan di speaker HP siswa saat melanggar
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={policy.audioSirenEnabled}
                  onChange={(e) =>
                    setPolicy((p) => ({ ...p, audioSirenEnabled: e.target.checked }))
                  }
                  className="w-5 h-5 accent-indigo-600 rounded"
                />
              </div>
            </div>
          </div>

          {/* 2. Sensitivitas AI Proctoring */}
          <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-5">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold">
                <Camera className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-base">
                  Pengawasan Berbasis AI Kamera
                </h3>
                <p className="text-xs text-slate-500">
                  Konfigurasi deteksi kecurangan melalui kamera depan smartphone
                </p>
              </div>
            </div>

            <div className="space-y-3.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">Aktifkan Modul Kamera AI</span>
                <input
                  type="checkbox"
                  checked={policy.aiProctoring.enabled}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      aiProctoring: { ...p.aiProctoring, enabled: e.target.checked },
                    }))
                  }
                  className="w-5 h-5 accent-indigo-600 rounded"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <label className="p-3 rounded-xl border border-slate-200 flex items-center gap-2 cursor-pointer hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={policy.aiProctoring.detectFaceLost}
                    onChange={(e) =>
                      setPolicy((p) => ({
                        ...p,
                        aiProctoring: { ...p.aiProctoring, detectFaceLost: e.target.checked },
                      }))
                    }
                    className="accent-indigo-600"
                  />
                  <span className="font-medium text-slate-700">Wajah Hilang</span>
                </label>

                <label className="p-3 rounded-xl border border-slate-200 flex items-center gap-2 cursor-pointer hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={policy.aiProctoring.detectMultiFace}
                    onChange={(e) =>
                      setPolicy((p) => ({
                        ...p,
                        aiProctoring: { ...p.aiProctoring, detectMultiFace: e.target.checked },
                      }))
                    }
                    className="accent-indigo-600"
                  />
                  <span className="font-medium text-slate-700">Multi-Wajah (&gt;1 Orang)</span>
                </label>

                <label className="p-3 rounded-xl border border-slate-200 flex items-center gap-2 cursor-pointer hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={policy.aiProctoring.detectSuspiciousGaze}
                    onChange={(e) =>
                      setPolicy((p) => ({
                        ...p,
                        aiProctoring: { ...p.aiProctoring, detectSuspiciousGaze: e.target.checked },
                      }))
                    }
                    className="accent-indigo-600"
                  />
                  <span className="font-medium text-slate-700">Menoleh / Lirik Samping</span>
                </label>

                <label className="p-3 rounded-xl border border-slate-200 flex items-center gap-2 cursor-pointer hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={policy.aiProctoring.detectSecondaryDevice}
                    onChange={(e) =>
                      setPolicy((p) => ({
                        ...p,
                        aiProctoring: { ...p.aiProctoring, detectSecondaryDevice: e.target.checked },
                      }))
                    }
                    className="accent-indigo-600"
                  />
                  <span className="font-medium text-slate-700">Layar HP Kedua / Buku</span>
                </label>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Toleransi Durasi Wajah Hilang: {policy.aiProctoring.faceLostGracePeriodSec} Detik
                </label>
                <input
                  type="range"
                  min={2}
                  max={10}
                  value={policy.aiProctoring.faceLostGracePeriodSec}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      aiProctoring: {
                        ...p.aiProctoring,
                        faceLostGracePeriodSec: Number(e.target.value),
                      },
                    }))
                  }
                  className="w-full accent-indigo-600"
                />
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <span className="font-bold text-slate-800">Simpan Foto Bukti Snapshot Pelanggaran</span>
                <input
                  type="checkbox"
                  checked={policy.aiProctoring.captureSnapshotOnViolation}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      aiProctoring: {
                        ...p.aiProctoring,
                        captureSnapshotOnViolation: e.target.checked,
                      },
                    }))
                  }
                  className="w-5 h-5 accent-indigo-600 rounded"
                />
              </div>
            </div>
          </div>

          {/* 3. Keamanan Tingkat Soal (Question Security Engine) */}
          <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-5">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
              <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold">
                <Layers className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-base">
                  Keamanan Tingkat Soal (Question Engine)
                </h3>
                <p className="text-xs text-slate-500">
                  Pengacakan butir soal deterministik dan isolasi elemen DOM
                </p>
              </div>
            </div>

            <div className="space-y-3.5 text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-bold text-slate-800 block">Seeded Randomization (Fisher-Yates)</span>
                  <span className="text-[11px] text-slate-500">
                    Acak nomor urut soal unik per siswa tanpa berubah saat halaman ter-refresh
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={policy.questionSecurity.seededRandomization}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      questionSecurity: { ...p.questionSecurity, seededRandomization: e.target.checked },
                    }))
                  }
                  className="w-5 h-5 accent-indigo-600 rounded"
                />
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <span className="font-bold text-slate-800 block">Acak Urutan Opsi Pilihan (A, B, C, D, E)</span>
                  <span className="text-[11px] text-slate-500">
                    Setiap opsi pilihan jawaban diacak secara deterministik antar siswa
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={policy.questionSecurity.shuffleOptions}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      questionSecurity: { ...p.questionSecurity, shuffleOptions: e.target.checked },
                    }))
                  }
                  className="w-5 h-5 accent-indigo-600 rounded"
                />
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <span className="font-bold text-slate-800 block">Satu Soal Per Layar (DOM Isolation)</span>
                  <span className="text-[11px] text-slate-500">
                    Hanya render 1 soal aktif di DOM untuk mencegah inspeksi DevTools
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={policy.questionSecurity.oneQuestionPerScreen}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      questionSecurity: { ...p.questionSecurity, oneQuestionPerScreen: e.target.checked },
                    }))
                  }
                  className="w-5 h-5 accent-indigo-600 rounded"
                />
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <div>
                  <span className="font-bold text-slate-800 block">Forward-Only: Kunci Soal yang Telah Dilewati</span>
                  <span className="text-[11px] text-slate-500">
                    Siswa tidak dapat kembali ke nomor soal sebelumnya
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={policy.questionSecurity.lockPassedQuestions}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      questionSecurity: { ...p.questionSecurity, lockPassedQuestions: e.target.checked },
                    }))
                  }
                  className="w-5 h-5 accent-indigo-600 rounded"
                />
              </div>
            </div>
          </div>

          {/* 4. Geofencing, IP & Anti-VPN */}
          <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-5">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
                <MapPin className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-base">
                  Geofencing GPS & Jaringan
                </h3>
                <p className="text-xs text-slate-500">
                  Batasi akses fisik ke area radius koordinat SMAN 3 Tumijajar
                </p>
              </div>
            </div>

            <div className="space-y-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">Aktifkan Validasi Geofence GPS</span>
                <input
                  type="checkbox"
                  checked={policy.networkSecurity.geofenceEnabled}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      networkSecurity: { ...p.networkSecurity, geofenceEnabled: e.target.checked },
                    }))
                  }
                  className="w-5 h-5 accent-indigo-600 rounded"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                    Latitude Pusat Sekolah
                  </label>
                  <input
                    type="number"
                    step="0.000001"
                    value={policy.networkSecurity.schoolLatitude}
                    onChange={(e) =>
                      setPolicy((p) => ({
                        ...p,
                        networkSecurity: {
                          ...p.networkSecurity,
                          schoolLatitude: parseFloat(e.target.value) || 0,
                        },
                      }))
                    }
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                    Longitude Pusat Sekolah
                  </label>
                  <input
                    type="number"
                    step="0.000001"
                    value={policy.networkSecurity.schoolLongitude}
                    onChange={(e) =>
                      setPolicy((p) => ({
                        ...p,
                        networkSecurity: {
                          ...p.networkSecurity,
                          schoolLongitude: parseFloat(e.target.value) || 0,
                        },
                      }))
                    }
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Batas Radius Maksimal: {policy.networkSecurity.maxRadiusMeters} Meter
                </label>
                <input
                  type="range"
                  min={50}
                  max={1000}
                  step={25}
                  value={policy.networkSecurity.maxRadiusMeters}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      networkSecurity: {
                        ...p.networkSecurity,
                        maxRadiusMeters: Number(e.target.value),
                      },
                    }))
                  }
                  className="w-full accent-emerald-600"
                />
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                <div>
                  <span className="font-bold text-slate-800 block">Blokir VPN & Tunneling Proxy</span>
                  <span className="text-[11px] text-slate-500">
                    Otomatis tolak siswa yang terdeteksi memakai VPN atau zona waktu palsu
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={policy.networkSecurity.blockVpnAndProxy}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      networkSecurity: { ...p.networkSecurity, blockVpnAndProxy: e.target.checked },
                    }))
                  }
                  className="w-5 h-5 accent-indigo-600 rounded"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Daftar Putih IP Jaringan Sekolah (Prefix)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Contoh: 192.168.1."
                    value={newIpPrefix}
                    onChange={(e) => setNewIpPrefix(e.target.value)}
                    className="flex-1 min-w-0 p-2 rounded-xl border border-slate-200 text-xs font-mono"
                  />
                  <button
                    onClick={handleAddIpPrefix}
                    className="px-3 py-2 bg-slate-800 text-white rounded-xl font-bold text-xs"
                  >
                    Tambah
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {policy.networkSecurity.allowedIpPrefixes.map((pfx) => (
                    <span
                      key={pfx}
                      className="px-2 py-1 rounded-md bg-slate-100 text-slate-700 font-mono text-[11px] flex items-center gap-1.5"
                    >
                      <span>{pfx}</span>
                      <button
                        onClick={() => handleRemoveIpPrefix(pfx)}
                        className="text-red-500 hover:text-red-700 font-bold"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* POST-EXAM INTEGRITY REPORT */
        <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-5">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Laporan Integritas & Audit Pelanggaran Ujian
              </h2>
              <p className="text-xs text-slate-500">
                Peringkat integritas siswa berdasarkan rekaman aktivitas AI, riwayat blur, dan bukti visual.
              </p>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-700 font-bold text-xs">
              Total {integrityReports.length} Peserta Terevaluasi
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4">Nama Siswa / NISN</th>
                  <th className="py-3 px-4">Kelas</th>
                  <th className="py-3 px-4 text-center">Skor Ujian</th>
                  <th className="py-3 px-4 text-center">Indeks Integritas</th>
                  <th className="py-3 px-4 text-center">Total Strike</th>
                  <th className="py-3 px-4 text-center">Status Integritas</th>
                  <th className="py-3 px-4 text-right">Aksi Audit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {integrityReports.map((item) => (
                  <tr key={item.studentId} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-slate-900">{item.studentName}</div>
                      <div className="text-[11px] text-slate-400 font-mono">NISN: {item.nisn}</div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-slate-600">{item.className}</td>
                    <td className="py-3.5 px-4 text-center font-bold text-slate-800">
                      {item.score}
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      <span
                        className={`inline-block px-2.5 py-1 rounded-full font-bold text-[11px] ${
                          item.integrityScore >= 90
                            ? 'bg-emerald-100 text-emerald-800'
                            : item.integrityScore >= 60
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {item.integrityScore}%
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-center font-mono font-bold">
                      {item.strikeCount}x
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      <span
                        className={`px-2.5 py-0.5 rounded-md font-bold text-[10px] uppercase ${
                          item.status === 'BERSIH'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : item.status === 'MENCURIGAKAN'
                            ? 'bg-amber-50 text-amber-700 border border-amber-200'
                            : 'bg-red-50 text-red-700 border border-red-200'
                        }`}
                      >
                        {item.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        onClick={() =>
                          showToast(
                            `Detail Pelanggaran: ${item.studentName}`,
                            `App switches: ${item.appSwitchCount}, AI warnings: ${item.aiViolationsCount}`,
                            'info'
                          )
                        }
                        className="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-[11px] transition-all"
                      >
                        Lihat Bukti Foto ({item.violationSnapshots.length})
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
