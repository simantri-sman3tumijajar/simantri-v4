import React, { useState, useRef, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { useLanguage } from '../context/LanguageContext';
import {
  Calendar,
  Sparkles,
  Settings,
  LogOut,
  User,
  Menu,
  MessageSquarePlus,
  HeartHandshake,
  Wrench,
  FolderCog,
  GraduationCap,
  PanelLeftOpen,
  ChevronDown,
  ArrowRightLeft,
  ShieldCheck,
  Laptop,
  LayoutDashboard,
  BookOpen,
  Cloud,
  RefreshCw,
  Calculator,
  UserCheck,
  WifiOff,
  AlertTriangle,
  CheckCircle2,
  History,
  RotateCcw,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { PWAInstallButton } from './PWAInstallButton';
import { NotificationBellDropdown } from './NotificationBellDropdown';
import { FeedbackModal } from './FeedbackModal';
import { resolveProfilePhotoSrc } from '../utils/imageCompressor';
import { canAccessKesiswaanPath, getCanonicalAttendanceView } from '../utils/urlRouter';
import { APP_VERSION_BADGE } from '../constants/version';

interface HeaderProps {
  onOpenMobileMenu: () => void;
  sidebarHidden?: boolean;
  onToggleSidebar?: () => void;
  onOpenSettings: () => void;
  onOpenDeepLearningGuide: () => void;
  onOpenProfileModal: () => void;
  onInitiateLogout: () => void;
  onInitiateChangeModule?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  onOpenMobileMenu,
  sidebarHidden = false,
  onToggleSidebar,
  onOpenSettings,
  onOpenDeepLearningGuide,
  onOpenProfileModal,
  onInitiateLogout,
  onInitiateChangeModule,
}) => {
  const {
    state,
    currentUser,
    currentView,
    setCurrentView,
    selectedModule,
    setSelectedModule,
    setActiveLitNumTab,
    toggleTeacherOnlineStatus,
    showToast,
    isOnline,
    isSyncing,
    lastSyncTime,
    syncUiStatus,
    pendingMutationCount,
    failedMutationCount,
    forceCloudSync,
    rollingSnapshots,
    restoreRollingSnapshot,
  } = useApp();
  const { t } = useLanguage();
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showSyncPopover, setShowSyncPopover] = useState(false);
  const [confirmRestoreSnapshotId, setConfirmRestoreSnapshotId] = useState<string | null>(null);
  const [isRestoringSnapshot, setIsRestoringSnapshot] = useState(false);
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const syncPopoverRef = useRef<HTMLDivElement>(null);

  // Close profile dropdown menu & sync popover when clicking anywhere outside
  useEffect(() => {
    if (!showProfileMenu && !showSyncPopover) return;

    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setShowProfileMenu(false);
      }
      if (syncPopoverRef.current && !syncPopoverRef.current.contains(event.target as Node)) {
        setShowSyncPopover(false);
        setConfirmRestoreSnapshotId(null);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [showProfileMenu, showSyncPopover]);

  if (!state || !currentUser) return null;

  const liveUser = (state.teachers || []).find((t) => t.id === currentUser.id) || currentUser;
  const livePhotoSrc = resolveProfilePhotoSrc(liveUser.fotoUrl, liveUser.fotoUpdatedAt);
  const livePhotoKey = `${liveUser.id}_${liveUser.fotoUpdatedAt || (liveUser.fotoUrl ? liveUser.fotoUrl.slice(-24) : 'none')}`;
  const isSelfOnline = isOnline && currentUser.status !== 'offline';
  const hasKesiswaanAccess = canAccessKesiswaanPath(liveUser);

  const school = state.schoolInfo;
  const newFeedbackCount = state.feedbacks?.filter((f) => f.status === 'Baru').length || 0;
  const isAdminOrOperator = currentUser.role === 'admin' || currentUser.role === 'operator';
  const isGuruBK = Boolean(
    currentUser.isGuruBK ||
    currentUser.mataPelajaran?.some(
      (m) => m.toLowerCase().includes('bimbingan konseling') || m.toLowerCase() === 'bk'
    )
  );

  const flashBroadcasts = (state.announcements || []).filter(
    (a) => a.isActive !== false && Boolean(a.isFlashBroadcast)
  );

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/90 shadow-2xs">
      {/* Top Urgent Flash Broadcast Alert Bar */}
      {flashBroadcasts.length > 0 && (
        <div className="bg-gradient-to-r from-rose-600 via-red-600 to-amber-600 text-white px-3 sm:px-4 py-2 text-xs font-black shadow-md flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3 border-b border-rose-700 animate-pulse min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="px-2 py-0.5 rounded-md bg-white text-rose-950 font-black text-[10px] uppercase tracking-wider shrink-0 shadow-2xs">
              PENGUMUMAN MENDESAK
            </span>
            <span className="text-white font-bold break-words [overflow-wrap:anywhere] line-clamp-2">
              {flashBroadcasts[0].judul} &mdash; {flashBroadcasts[0].isi}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setSelectedModule('manajemen-data');
              setCurrentView('announcements');
            }}
            className="px-2.5 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-white font-black text-[11px] underline shrink-0 cursor-pointer transition-all"
          >
            Lihat Detail
          </button>
        </div>
      )}

      <div className="max-w-7xl mx-auto px-3 sm:px-5 lg:px-6 xl:px-8">
        <div className="flex items-center justify-between h-15 sm:h-16 gap-2 sm:gap-3 min-w-0">
          {/* SISI KIRI: Navigasi Sidebar, Logo Sekolah, dan Identitas Brand Bersih */}
          <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 flex-1">
            {/* Tombol Buka Menu di Mobile */}
            <button
              onClick={onOpenMobileMenu}
              className="lg:hidden p-2 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors focus:outline-hidden shrink-0"
              aria-label="Buka Menu Navigasi"
              title="Buka Menu Navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Tombol Buka Sidebar di Desktop (hanya tampil jika sidebar sedang disembunyikan) */}
            {sidebarHidden && onToggleSidebar && (
              <button
                onClick={onToggleSidebar}
                className="hidden lg:flex p-2 rounded-xl text-slate-600 hover:text-indigo-600 hover:bg-indigo-50 border border-slate-200/80 transition-colors focus:outline-hidden shrink-0"
                aria-label="Tampilkan Bilah Samping"
                title="Tampilkan Bilah Samping (Sidebar)"
              >
                <PanelLeftOpen className="w-4 h-4 text-slate-700" />
              </button>
            )}

            {/* Logo Sekolah SMAN 3 Tumijajar - Rapi & Proporsional (Klik untuk ke Beranda Modul Aktif) */}
            <button
              type="button"
              onClick={() => {
                if (selectedModule === 'litnum') {
                  setActiveLitNumTab('analytics');
                  setCurrentView('litnum-management');
                } else if (selectedModule === 'rekap-nilai') {
                  setCurrentView('rekap-nilai-dashboard');
                } else if (selectedModule === 'manajemen-ujian') {
                  setCurrentView('exam-management');
                } else if (selectedModule === 'bk-hebat') {
                  setCurrentView('bimbingan-konseling');
                } else if (selectedModule === 'tugas') {
                  setCurrentView('tugas');
                } else if (selectedModule === 'kesiswaan') {
                  setCurrentView(getCanonicalAttendanceView(liveUser));
                } else if (selectedModule === 'manajemen-data') {
                  setCurrentView('students');
                } else if (selectedModule === 'sumatif') {
                  setCurrentView('assessments');
                } else {
                  setCurrentView('students');
                }
              }}
              className="flex items-center gap-2 sm:gap-3 text-left cursor-pointer group min-w-0 max-w-full"
              title="Kembali ke Menu Modul Aktif"
            >
              <div className="relative flex items-center justify-center shrink-0">
                <div className="w-8.5 h-8.5 sm:w-9.5 sm:h-9.5 rounded-xl bg-slate-50 border border-slate-200/80 p-1 flex items-center justify-center shadow-2xs group-hover:scale-105 group-hover:border-indigo-400 transition-all">
                  <img
                    src={school.logoSekolahUrl || 'https://iili.io/onSzezG.png'}
                    alt={school.namaSekolah || 'Logo SMAN 3 Tumijajar'}
                    className="w-full h-full object-contain"
                    onError={(e) => {
                      (e.target as HTMLImageElement).src = 'https://iili.io/onSzezG.png';
                    }}
                  />
                </div>
              </div>

              {/* Judul Utama & Indikator Modul Aktif Ringkas */}
              <div className="min-w-0 flex flex-col justify-center">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-sm sm:text-base font-extrabold text-slate-900 group-hover:text-indigo-600 transition-colors tracking-tight leading-tight shrink-0">
                    SiMantri
                  </span>

                  {/* Badge Konteks Modul Aktif (Rapi & Minimalis) */}
                  {selectedModule === 'rekap-nilai' ? (
                    <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200/80 shrink-0">
                      <Calculator className="w-3 h-3 text-emerald-600" />
                      <span>Rekap Nilai &amp; Leger</span>
                    </span>
                  ) : selectedModule === 'manajemen-ujian' ? (
                    <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-cyan-50 text-cyan-800 border border-cyan-200/80 shrink-0">
                      <Laptop className="w-3 h-3 text-cyan-600" />
                      <span>Manajemen Ujian</span>
                    </span>
                  ) : selectedModule === 'manajemen-data' ? (
                    <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200/80 shrink-0">
                      <FolderCog className="w-3 h-3 text-emerald-600" />
                      <span>Manajemen Data</span>
                    </span>
                  ) : selectedModule === 'bk-hebat' ? (
                    <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-purple-50 text-purple-800 border border-purple-200/80 shrink-0">
                      <HeartHandshake className="w-3 h-3 text-purple-600" />
                      <span>Layanan BK Hebat</span>
                    </span>
                  ) : selectedModule === 'litnum' ? (
                    <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-amber-50 text-amber-900 border border-amber-300 shrink-0">
                      <BookOpen className="w-3 h-3 text-amber-600" />
                      <span>Pengolahan LitNum</span>
                    </span>
                  ) : selectedModule === 'kesiswaan' ? (
                    <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-rose-50 text-rose-800 border border-rose-200/80 shrink-0">
                      <UserCheck className="w-3 h-3 text-rose-600" />
                      <span>{hasKesiswaanAccess ? 'Kesiswaan & Presensi' : 'Presensi Siswa'}</span>
                    </span>
                  ) : selectedModule === 'tugas' ? (
                    <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-amber-50 text-amber-900 border border-amber-300 shrink-0">
                      <BookOpen className="w-3 h-3 text-amber-600" />
                      <span>Tugas Harian</span>
                    </span>
                  ) : selectedModule === 'sumatif' ? (
                    <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/80 shrink-0">
                      <GraduationCap className="w-3 h-3 text-indigo-600" />
                      <span>Modul Asesmen</span>
                    </span>
                  ) : null}

                  {/* Indikator Mode Maintenance (hanya jika aktif dan untuk admin) */}
                  {school.maintenanceMode && currentUser.role === 'admin' && (
                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenSettings();
                      }}
                      className="px-2 py-0.5 rounded-full text-[9px] font-black bg-amber-500 text-slate-950 border border-amber-400 animate-pulse flex items-center gap-1 cursor-pointer shrink-0"
                      title="Mode Pemeliharaan Aktif! Klik untuk Kelola di Pengaturan"
                    >
                      <Wrench className="w-2.5 h-2.5 text-slate-950" />
                      <span className="hidden md:inline">MAINTENANCE</span>
                    </span>
                  )}
                </div>

                {/* Sub-label Nama Sekolah */}
                <p className="text-[10px] sm:text-[11px] text-slate-500 font-medium leading-tight truncate mt-0.5">
                  {school.namaSekolah || 'SMAN 3 Tumijajar'}
                </p>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Indikator Tahun Pelajaran (Hanya di layar besar agar tidak memadati layar kecil/tablet) */}
            <div className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200/80 shrink-0">
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <span>
                T.P {school.tahunAjaranAktif} ({school.semesterAktif})
              </span>
            </div>

            {/* Indikator Status Penyimpanan Offline-First & Sinkronisasi Real-Time */}
            <div className="relative flex items-center gap-1.5 shrink-0" ref={syncPopoverRef}>
              <button
                type="button"
                onClick={() => setShowSyncPopover((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer shrink-0 ${
                  syncUiStatus === 'offline_local'
                    ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                    : syncUiStatus === 'sync_error'
                    ? 'bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100'
                    : syncUiStatus === 'syncing' || isSyncing
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                }`}
                title={
                  syncUiStatus === 'offline_local'
                    ? `Mode Offline (Tersimpan Lokal${pendingMutationCount > 0 ? ` • ${pendingMutationCount} antrean` : ''})`
                    : syncUiStatus === 'sync_error'
                    ? 'Perlu Sinkronisasi Ulang — Klik untuk detail'
                    : syncUiStatus === 'syncing' || isSyncing
                    ? 'Menyinkronkan data ke server...'
                    : `Online & Tersimpan${lastSyncTime ? ` (${lastSyncTime})` : ''}`
                }
              >
                {syncUiStatus === 'offline_local' ? (
                  <WifiOff className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                ) : syncUiStatus === 'sync_error' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                ) : syncUiStatus === 'syncing' || isSyncing ? (
                  <RefreshCw className="w-3.5 h-3.5 text-indigo-600 animate-spin shrink-0" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                )}
                <span className="hidden sm:inline whitespace-nowrap">
                  {syncUiStatus === 'offline_local'
                    ? 'Mode Offline (Tersimpan Lokal)'
                    : syncUiStatus === 'sync_error'
                    ? 'Perlu Sinkronisasi Ulang'
                    : syncUiStatus === 'syncing' || isSyncing
                    ? 'Menyinkronkan...'
                    : 'Online & Tersimpan'}
                </span>
                {pendingMutationCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-white/80 text-[10px] font-black border border-current/20 leading-none">
                    {pendingMutationCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => void forceCloudSync()}
                disabled={!isOnline || isSyncing}
                className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all shrink-0 ${
                  !isOnline
                    ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                    : syncUiStatus === 'sync_error' || pendingMutationCount > 0
                    ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700 cursor-pointer shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 cursor-pointer'
                }`}
                title={isOnline ? 'Sinkronkan Semua Data Sekarang' : 'Perangkat sedang offline — data aman tersimpan lokal'}
              >
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
                <span className="hidden lg:inline whitespace-nowrap">Sinkronkan Sekarang</span>
              </button>

              <AnimatePresence>
                {showSyncPopover && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 8, scale: 0.97 }}
                    transition={{ duration: 0.15, ease: 'easeOut' }}
                    className="absolute right-0 top-full mt-2 w-[min(21rem,calc(100vw-1rem))] max-h-[calc(100dvh-5rem)] overflow-y-auto overscroll-contain rounded-2xl bg-white border border-slate-200 shadow-2xl p-3 z-50 text-slate-700 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100">
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                          <Cloud className="w-4 h-4 text-indigo-600 shrink-0" />
                          <span>Status Penyimpanan &amp; Sinkronisasi</span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {syncUiStatus === 'offline_local'
                            ? 'Perangkat offline. Seluruh perubahan disimpan aman di IndexedDB lokal.'
                            : syncUiStatus === 'sync_error'
                            ? 'Sebagian antrean perubahan perlu disinkronkan ulang ke server.'
                            : syncUiStatus === 'syncing' || isSyncing
                            ? 'Sedang mengirim pembaruan lokal ke server sekolah...'
                            : 'Data lokal (IndexedDB) dan server sekolah dalam kondisi sinkron.'}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div className="p-2 rounded-xl bg-slate-50 border border-slate-100">
                        <div className="text-slate-400 font-medium">Antrean Outbox</div>
                        <div className="font-black text-slate-800 mt-0.5">
                          {pendingMutationCount} pending{failedMutationCount > 0 ? ` • ${failedMutationCount} gagal` : ''}
                        </div>
                      </div>
                      <div className="p-2 rounded-xl bg-slate-50 border border-slate-100">
                        <div className="text-slate-400 font-medium">Sinkron Terakhir</div>
                        <div className="font-black text-slate-800 mt-0.5 truncate">
                          {lastSyncTime || 'Tersimpan Lokal'}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void forceCloudSync()}
                      disabled={!isOnline || isSyncing}
                      className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                        !isOnline || isSyncing
                          ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                          : 'bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer shadow-xs'
                      }`}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                      <span>{isSyncing ? 'Menyinkronkan...' : 'Sinkronkan Sekarang'}</span>
                    </button>

                    {rollingSnapshots && rollingSnapshots.length > 0 && (
                      <div className="pt-2 border-t border-slate-100 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                          <span className="flex items-center gap-1.5">
                            <History className="w-3.5 h-3.5 text-slate-500" />
                            <span>Cadangan Lokal Otomatis ({rollingSnapshots.length})</span>
                          </span>
                        </div>
                        <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
                          {rollingSnapshots.map((snap) => (
                            <div
                              key={snap.id}
                              className="p-2 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2 text-[10.5px]"
                            >
                              <div className="min-w-0">
                                <div className="font-bold text-slate-800 truncate">
                                  {new Date(snap.createdAtMs).toLocaleString('id-ID', {
                                    day: '2-digit',
                                    month: 'short',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </div>
                                <div className="text-slate-500 truncate">
                                  {snap.sheetCount} leger • {snap.studentCount} siswa
                                </div>
                              </div>
                              {confirmRestoreSnapshotId === snap.id ? (
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    disabled={isRestoringSnapshot}
                                    onClick={async () => {
                                      setIsRestoringSnapshot(true);
                                      try {
                                        await restoreRollingSnapshot(snap.id);
                                        setConfirmRestoreSnapshotId(null);
                                        setShowSyncPopover(false);
                                      } finally {
                                        setIsRestoringSnapshot(false);
                                      }
                                    }}
                                    className="px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
                                  >
                                    {isRestoringSnapshot ? '...' : 'Ya'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRestoreSnapshotId(null)}
                                    className="px-1.5 py-1 rounded-lg bg-slate-200 text-slate-700 font-bold cursor-pointer"
                                  >
                                    Batal
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmRestoreSnapshotId(snap.id)}
                                  className="px-2 py-1 rounded-lg bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold flex items-center gap-1 cursor-pointer shrink-0"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Pulihkan</span>
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Lonceng Notifikasi Real-Time Selektif & Anti-Spam */}
            <NotificationBellDropdown />

            {/* Profil Pengguna & Pusat Akses Lengkap Terpadu */}
            <div className="relative" ref={profileMenuRef}>
              <button
                onClick={() => setShowProfileMenu((prev) => !prev)}
                className="flex items-center gap-2 p-1 sm:px-2.5 sm:py-1.5 rounded-2xl hover:bg-slate-100 transition-colors border border-transparent hover:border-slate-200 cursor-pointer"
                aria-expanded={showProfileMenu}
                title="Buka Menu Profil & Pengaturan Akun"
              >
                {/* Foto Profil dengan Ring Status Sesi */}
                <div className="relative w-8 h-8 sm:w-9 sm:h-9 rounded-full shrink-0 aspect-square border-2 border-indigo-500/30 overflow-hidden bg-slate-100 flex items-center justify-center shadow-2xs">
                  {livePhotoSrc ? (
                    <img
                      key={`hdr-top-${livePhotoKey}`}
                      src={livePhotoSrc}
                      alt={liveUser.nama}
                      className="w-full h-full rounded-full object-cover object-center aspect-square"
                      onError={(e) => {
                        (e.target as HTMLElement).style.display = 'none';
                      }}
                    />
                  ) : (
                    <User className="w-4 h-4 text-indigo-600" />
                  )}
                  <span
                    className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full ring-2 ring-white ${
                      isSelfOnline ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  />
                </div>

                {/* Nama & Peran Pengguna (Ringkas & Rapi) */}
                <div className="hidden md:block text-left">
                  <div className="text-xs font-bold text-slate-800 line-clamp-1 max-w-[130px]">
                    {currentUser.nama}
                  </div>
                  <div className="text-[10px] text-slate-500 font-medium capitalize flex items-center gap-1">
                    <span
                      className={`inline-block w-1.5 h-1.5 rounded-full ${
                        currentUser.role === 'admin'
                          ? 'bg-purple-600'
                          : currentUser.role === 'operator'
                          ? 'bg-cyan-600'
                          : currentUser.role === 'kepala_sekolah'
                          ? 'bg-amber-600'
                          : isGuruBK
                          ? 'bg-purple-600'
                          : currentUser.isTimKesiswaan
                          ? 'bg-rose-600'
                          : 'bg-emerald-600'
                      }`}
                    />
                    {currentUser.role === 'admin'
                      ? 'Administrator'
                      : currentUser.role === 'operator'
                      ? 'Operator'
                      : currentUser.role === 'kepala_sekolah'
                      ? 'Kepala Sekolah'
                      : isGuruBK
                      ? 'Guru BK'
                      : currentUser.isTimKesiswaan
                      ? 'Tim Kesiswaan'
                      : 'Guru Mapel'}
                  </div>
                </div>

                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${
                    showProfileMenu ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {/* Menu Dropdown Profil Terpadu (Menampung Item Yang Dipindahkan Dari Header) */}
              <AnimatePresence>
                {showProfileMenu && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 8, scale: 0.97 }}
                    transition={{ duration: 0.15, ease: 'easeOut' }}
                    className="absolute right-0 mt-2 w-[min(20rem,calc(100vw-1rem))] max-h-[calc(100dvh-4.5rem)] overflow-y-auto overscroll-contain rounded-2xl bg-white border border-slate-200 shadow-2xl p-2 z-50 text-slate-700"
                  >
                      {/* Kartu Profil Utama */}
                      <div className="p-3 bg-gradient-to-br from-slate-50 to-indigo-50/40 rounded-xl mb-2 border border-slate-100">
                        <div className="flex items-center gap-3">
                          <div className="w-11 h-11 rounded-full shrink-0 aspect-square border-2 border-indigo-500 overflow-hidden bg-slate-100 flex items-center justify-center shadow-xs">
                            {livePhotoSrc ? (
                              <img
                                key={`hdr-menu-${livePhotoKey}`}
                                src={livePhotoSrc}
                                alt={liveUser.nama}
                                className="w-full h-full rounded-full object-cover object-center aspect-square"
                                onError={(e) => {
                                  (e.target as HTMLElement).style.display = 'none';
                                }}
                              />
                            ) : (
                              <User className="w-6 h-6 text-indigo-600" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <h4 className="text-xs font-bold text-slate-900 break-words [overflow-wrap:anywhere]">
                              {currentUser.nama}
                            </h4>
                            <p className="text-[11px] text-slate-500 break-words [overflow-wrap:anywhere]">
                              @{currentUser.username} {currentUser.nip ? `• NIP: ${currentUser.nip}` : ''}
                            </p>
                            <span
                              className={`inline-block mt-1 px-2 py-0.5 text-[9.5px] font-bold rounded-md ${
                                currentUser.role === 'admin'
                                  ? 'bg-purple-100 text-purple-800 border border-purple-200'
                                  : currentUser.role === 'operator'
                                  ? 'bg-cyan-100 text-cyan-800 border border-cyan-200'
                                  : currentUser.role === 'kepala_sekolah'
                                  ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                  : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                              }`}
                            >
                              {currentUser.role === 'admin'
                                ? 'Administrator Utama'
                                : currentUser.role === 'operator'
                                ? 'Operator Sekolah'
                                : currentUser.role === 'kepala_sekolah'
                                ? 'Kepala Sekolah'
                                : 'Guru Mata Pelajaran'}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Info Tahun Ajaran & Konteks Modul Terintegrasi */}
                      <div className="px-3 py-2 bg-slate-50/80 rounded-xl border border-slate-100 mb-2 space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-500 font-medium flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                            <span>Tahun Pelajaran:</span>
                          </span>
                          <span className="font-bold text-slate-800">
                            {school.tahunAjaranAktif} ({school.semesterAktif})
                          </span>
                        </div>

                        {isAdminOrOperator && (
                          <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-200/60">
                            <span className="text-slate-500 font-medium">Modul Aktif:</span>
                            <span className={`font-bold ${
                              selectedModule === 'rekap-nilai'
                                ? 'text-emerald-700'
                                : selectedModule === 'manajemen-ujian'
                                ? 'text-cyan-700'
                                : selectedModule === 'manajemen-data'
                                ? 'text-emerald-700'
                                : selectedModule === 'litnum'
                                ? 'text-amber-800'
                                : selectedModule === 'tugas'
                                ? 'text-amber-800'
                                : selectedModule === 'bk-hebat'
                                ? 'text-purple-700'
                                : selectedModule === 'kesiswaan'
                                ? 'text-rose-700'
                                : 'text-indigo-700'
                            }`}>
                              {selectedModule === 'rekap-nilai'
                                ? 'Rekap Nilai & Leger'
                                : selectedModule === 'manajemen-ujian'
                                ? 'Manajemen Ujian'
                                : selectedModule === 'manajemen-data'
                                ? 'Manajemen Data'
                                : selectedModule === 'litnum'
                                ? 'Pengolahan LitNum'
                                : selectedModule === 'tugas'
                                ? 'Tugas Harian'
                                : selectedModule === 'bk-hebat'
                                ? 'Layanan BK Hebat'
                                : selectedModule === 'kesiswaan'
                                ? hasKesiswaanAccess
                                  ? 'Kesiswaan & Presensi'
                                  : 'Presensi Siswa'
                                : 'Bank Asesmen & Koreksi'}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Tombol Toggle Status Sesi Online / Offline */}
                      <button
                        type="button"
                        onClick={async () => {
                          await toggleTeacherOnlineStatus(currentUser.id);
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-xl mb-1.5 border transition-all cursor-pointer ${
                          isSelfOnline
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                        }`}
                        title="Klik untuk mengubah status sesi akun Anda (Online / Offline)"
                      >
                        <span className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full ${
                              isSelfOnline ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                            }`}
                          />
                          <span>
                            Status Sesi:{' '}
                            <strong className={isSelfOnline ? 'text-emerald-700 font-bold' : 'text-slate-600 font-bold'}>
                              {isSelfOnline ? 'Online (Aktif)' : 'Offline'}
                            </strong>
                          </span>
                        </span>
                        <span className="text-[10px] font-semibold underline text-indigo-600">Ubah</span>
                      </button>

                      {/* DAFTAR MENU & FITUR YANG DIPINDAHKAN DARI HEADER AGAR HEADER TETAP RAPI */}
                      <div className="space-y-0.5 pt-1 border-t border-slate-100">
                        {/* Beranda / Dasbor Utama (Hanya tampil di modul Master Data sesuai instruksi) */}
                        {selectedModule === 'manajemen-data' && (
                          <button
                            onClick={() => {
                              setShowProfileMenu(false);
                              setCurrentView('dashboard');
                            }}
                            className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                              currentView === 'dashboard'
                                ? 'bg-sky-50 text-sky-800'
                                : 'text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <LayoutDashboard className="w-4 h-4 text-sky-600" />
                            <span>Beranda / Dasbor Utama</span>
                          </button>
                        )}

                        {/* Edit Profil & Foto Akun */}
                        <button
                          onClick={() => {
                            setShowProfileMenu(false);
                            onOpenProfileModal();
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                        >
                          <User className="w-4 h-4 text-slate-500" />
                          <span>{t('header.profile', 'Edit Profil & Foto')}</span>
                        </button>

                        {/* Panduan Pembelajaran Mendalam / 7 Jurus Guru BK Hebat */}
                        {isGuruBK ? (
                          <button
                            onClick={() => {
                              setShowProfileMenu(false);
                              onOpenDeepLearningGuide();
                            }}
                            className="w-full flex items-center justify-between px-3 py-2 text-xs font-bold text-purple-950 rounded-lg hover:bg-purple-50 transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-2.5">
                              <HeartHandshake className="w-4 h-4 text-purple-600" />
                              <span>7 Jurus Guru BK Hebat</span>
                            </span>
                            <span className="text-[10px] font-black text-purple-700 bg-purple-100 px-1.5 py-0.5 rounded-md border border-purple-200">
                              Kemendikdasmen
                            </span>
                          </button>
                        ) : (
                          <button
                            onClick={() => {
                              setShowProfileMenu(false);
                              onOpenDeepLearningGuide();
                            }}
                            className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-slate-700 rounded-lg hover:bg-amber-50/80 hover:text-amber-900 transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-2.5">
                              <Sparkles className="w-4 h-4 text-amber-600" />
                              <span>{t('header.deep_learning', 'Pembelajaran Mendalam')}</span>
                            </span>
                            <span className="text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                              8 Dimensi
                            </span>
                          </button>
                        )}

                        {/* Umpan Balik & Aspirasi (Admin ke Pusat Aspirasi, Non-Admin ke Portal Masukan & Saran) */}
                        {(currentUser.role === 'admin' || currentUser.isAdmin) ? (
                          <button
                            onClick={() => {
                              setShowProfileMenu(false);
                              setSelectedModule('manajemen-data');
                              setCurrentView('feedback-center');
                            }}
                            className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-slate-700 rounded-lg hover:bg-indigo-50 transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-2.5">
                              <HeartHandshake className="w-4 h-4 text-indigo-600" />
                              <span>Pusat Aspirasi & Masukan Guru</span>
                            </span>
                            {newFeedbackCount > 0 && (
                              <span className="text-[10px] font-black text-rose-700 bg-rose-100 px-1.5 py-0.5 rounded-full">
                                {newFeedbackCount} Baru
                              </span>
                            )}
                          </button>
                        ) : (
                          <button
                            onClick={() => {
                              setShowProfileMenu(false);
                              setSelectedModule('masukan-saran');
                              setCurrentView('feedback');
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 rounded-lg hover:bg-cyan-50 hover:text-cyan-900 transition-colors cursor-pointer"
                          >
                            <MessageSquarePlus className="w-4 h-4 text-cyan-600" />
                            <span>{t('header.feedback', 'Portal Masukan & Saran')}</span>
                          </button>
                        )}

                        {/* Pengaturan Sekolah (Khusus Administrator) */}
                        {currentUser.role === 'admin' && (
                          <button
                            onClick={() => {
                              setShowProfileMenu(false);
                              onOpenSettings();
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            <Settings className="w-4 h-4 text-slate-500" />
                            <span>{t('header.settings', 'Pengaturan Sekolah & Kop')}</span>
                          </button>
                        )}

                        {/* Ganti Modul / Kembali ke Portal Pilihan */}
                        {currentUser.role !== 'kepala_sekolah' && (
                          <button
                            onClick={() => {
                              setShowProfileMenu(false);
                              if (onInitiateChangeModule) {
                                onInitiateChangeModule();
                              } else {
                                setSelectedModule('portal');
                              }
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-indigo-700 rounded-lg hover:bg-indigo-50 transition-colors cursor-pointer"
                          >
                            <ArrowRightLeft className="w-4 h-4 text-indigo-600" />
                            <span>Kembali ke Portal Modul</span>
                          </button>
                        )}
                      </div>

                      {/* Garis Pemisah & Footer Sistem */}
                      <div className="h-px bg-slate-100 my-1.5" />

                      <div className="px-3 py-1 flex items-center justify-between text-[10px] text-slate-400">
                        <span>SiMantri {APP_VERSION_BADGE}</span>
                        <span>SMAN 3 Tumijajar</span>
                      </div>

                      {/* Tombol Keluar Akun */}
                      <button
                        onClick={() => {
                          setShowProfileMenu(false);
                          onInitiateLogout();
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 mt-1 text-xs font-bold text-rose-600 rounded-lg hover:bg-rose-50 transition-colors cursor-pointer"
                      >
                        <LogOut className="w-4 h-4 text-rose-500" />
                        <span>{t('header.logout', 'Keluar Akun')}</span>
                      </button>
                    </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
      {/* Modal Aspirasi & Masukan Pengguna Real-Time */}
      <FeedbackModal
        isOpen={isFeedbackModalOpen}
        onClose={() => setIsFeedbackModalOpen(false)}
      />
    </header>
  );
};
