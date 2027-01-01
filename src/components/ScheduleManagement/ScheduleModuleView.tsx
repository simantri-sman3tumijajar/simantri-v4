import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Calculator,
  Cloud,
  CloudOff,
  FileDown,
  Grid3X3,
  LogOut,
  RefreshCw,
  Send,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { isUserAdminOrOperator } from '../../types';
import {
  DEFAULT_PEMBUDI_PROGRAMS,
  ScheduleConfig,
  ScheduleEntry,
  ScheduleNotification,
  ScheduleSupportDuty,
  ScheduleTeacherCode,
  ScheduleTimeSlot,
  buildConfigId,
  detectScheduleConflicts,
} from '../../types/schedule';
import {
  FirebaseUser,
  SCHEDULE_FIREBASE_PROJECT_ID,
  SCHEDULE_FIRESTORE_DATABASE_ID,
  onAuthStateChanged,
  scheduleAuth,
  signInScheduleGoogle,
  signOutScheduleGoogle,
  testScheduleFirestoreConnection,
} from '../../services/firebaseScheduleClient';
import {
  ensureActiveScheduleConfig,
  mapEntriesToJadwalMengajar,
  publishScheduleAndNotify,
  showBrowserTeachingNotification,
  subscribeScheduleConfig,
  subscribeScheduleEntries,
  subscribeScheduleNotifications,
  subscribeScheduleSupportDuties,
  subscribeScheduleTeacherCodes,
  subscribeScheduleTimeSlots,
} from '../../services/scheduleFirestoreService';
import {
  exportClassSchedulePdf,
  exportMasterSchedulePdf,
  exportTeacherSchedulePdf,
} from '../../utils/schedulePdfExport';
import { TimeSlotsManagerTab } from './TimeSlotsManagerTab';
import { TeacherCodesWorkloadTab } from './TeacherCodesWorkloadTab';
import { ScheduleMatrixEditor } from './ScheduleMatrixEditor';
import { SupportDutiesTab } from './SupportDutiesTab';
import { TeacherScheduleDashboard } from './TeacherScheduleDashboard';

type ModuleTab = 'MY_SCHEDULE' | 'MATRIX' | 'TIME_SLOTS' | 'TEACHER_CODES' | 'SUPPORT';

export const ScheduleModuleView: React.FC = () => {
  const { state, currentUser, setCurrentView, showToast, saveJadwalMengajarBatch } = useApp();
  const isAdmin = isUserAdminOrOperator(currentUser);

  const [activeTab, setActiveTab] = useState<ModuleTab>(isAdmin ? 'MATRIX' : 'MY_SCHEDULE');
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [cloudReachable, setCloudReachable] = useState<boolean | null>(null);
  const [listenerError, setListenerError] = useState<string | null>(null);

  // Active semester config id derived from SiMantri schoolInfo
  const defaultAcademicYear = state.schoolInfo?.tahunAjaranAktif || '2026/2027';
  const defaultSemester: 'Ganjil' | 'Genap' =
    state.schoolInfo?.semesterAktif === 'Genap' ? 'Genap' : 'Ganjil';
  const configId = useMemo(
    () => buildConfigId(defaultAcademicYear, defaultSemester),
    [defaultAcademicYear, defaultSemester]
  );

  // Real-time Firestore state
  const [config, setConfig] = useState<ScheduleConfig | null>(null);
  const [timeSlots, setTimeSlots] = useState<ScheduleTimeSlot[]>([]);
  const [teacherCodes, setTeacherCodes] = useState<ScheduleTeacherCode[]>([]);
  const [entries, setEntries] = useState<ScheduleEntry[]>([]);
  const [duties, setDuties] = useState<ScheduleSupportDuty[]>([]);
  const [notifications, setNotifications] = useState<ScheduleNotification[]>([]);
  const [initializingConfig, setInitializingConfig] = useState(false);

  // Publish modal state
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [publishTitle, setPublishTitle] = useState('Pembaruan Jadwal Pelajaran');
  const [publishMessage, setPublishMessage] = useState(
    'Jadwal KBM terbaru telah diterbitkan. Silakan periksa jadwal mengajar Anda.'
  );
  const [publishing, setPublishing] = useState(false);
  const [syncingAbsensi, setSyncingAbsensi] = useState(false);

  // Export menu
  const [showPdfMenu, setShowPdfMenu] = useState(false);
  const [pdfClassId, setPdfClassId] = useState<string>('');
  const [pdfTeacherId, setPdfTeacherId] = useState<string>('');

  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const firstNotifSnapshotRef = useRef(true);

  const notify = useCallback(
    (kind: 'success' | 'error' | 'info', msg: string) => {
      const title =
        kind === 'success' ? 'Jadwal Pelajaran' : kind === 'error' ? 'Kendala Jadwal' : 'Informasi';
      showToast(title, msg, kind);
    },
    [showToast]
  );

  // Startup connection test & Auth listener
  useEffect(() => {
    let active = true;
    testScheduleFirestoreConnection().then((ok) => {
      if (active) setCloudReachable(ok);
    });
    const unsubAuth = onAuthStateChanged(scheduleAuth, (user) => {
      if (!active) return;
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return () => {
      active = false;
      unsubAuth();
    };
  }, []);

  // Ensure config doc exists once an authenticated admin opens module
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    let cancelled = false;
    setListenerError(null);

    if (isAdmin) {
      setInitializingConfig(true);
      ensureActiveScheduleConfig({
        academicYear: defaultAcademicYear,
        semester: defaultSemester,
        schoolName: state.schoolInfo?.namaSekolah || 'SMA Negeri 3 Tumijajar',
        principalName: state.schoolInfo?.namaKepalaSekolah || '',
        principalNip: state.schoolInfo?.nipKepalaSekolah || '',
        targetJpPerClass: 47,
      })
        .catch((err) => {
          if (!cancelled) {
            setListenerError(
              err instanceof Error ? err.message : 'Gagal menyiapkan dokumen jadwal di Firestore.'
            );
          }
        })
        .finally(() => {
          if (!cancelled) setInitializingConfig(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    firebaseUser,
    isAdmin,
    configId,
    defaultAcademicYear,
    defaultSemester,
    state.schoolInfo?.namaSekolah,
    state.schoolInfo?.namaKepalaSekolah,
    state.schoolInfo?.nipKepalaSekolah,
  ]);

  // Real-time Firestore listeners (strictly gated on authReady && firebaseUser)
  useEffect(() => {
    if (!authReady || !firebaseUser) {
      setConfig(null);
      setTimeSlots([]);
      setTeacherCodes([]);
      setEntries([]);
      setDuties([]);
      setNotifications([]);
      return;
    }

    const onErr = (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      setListenerError(msg);
    };

    const unsubs = [
      subscribeScheduleConfig(configId, setConfig, onErr),
      subscribeScheduleTimeSlots(configId, setTimeSlots, onErr),
      subscribeScheduleTeacherCodes(configId, setTeacherCodes, onErr),
      subscribeScheduleEntries(configId, setEntries, onErr),
      subscribeScheduleSupportDuties(configId, setDuties, onErr),
      subscribeScheduleNotifications(
        configId,
        (items) => {
          setNotifications(items);
          if (firstNotifSnapshotRef.current) {
            items.forEach((n) => seenNotifIdsRef.current.add(n.id));
            firstNotifSnapshotRef.current = false;
            return;
          }
          items.forEach((n) => {
            if (!seenNotifIdsRef.current.has(n.id)) {
              seenNotifIdsRef.current.add(n.id);
              const forMe =
                !currentUser ||
                !n.targetTeacherIds ||
                n.targetTeacherIds.length === 0 ||
                n.targetTeacherIds.includes(currentUser.id);
              if (forMe) {
                showBrowserTeachingNotification(n.title, n.message);
                notify('info', `${n.title}: ${n.message}`);
              }
            }
          });
        },
        onErr
      ),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, firebaseUser, configId, currentUser, notify]);

  const handleGoogleConnect = async () => {
    setAuthBusy(true);
    setListenerError(null);
    try {
      await signInScheduleGoogle();
      notify('success', 'Terhubung ke Cloud Firestore.');
    } catch (err: any) {
      notify('error', `Gagal login Google: ${err?.message || 'Coba ulangi.'}`);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleDisconnect = async () => {
    setAuthBusy(true);
    try {
      await signOutScheduleGoogle();
      notify('info', 'Koneksi Google Firestore diputus.');
    } finally {
      setAuthBusy(false);
    }
  };

  const activeConfig: ScheduleConfig = useMemo(
    () =>
      config || {
        id: configId,
        academicYear: defaultAcademicYear,
        semester: defaultSemester,
        isActive: true,
        timezone: 'Asia/Jakarta',
        scheduleVersion: 1,
        targetJpPerClass: 47,
        effectiveDate: new Date().toISOString().slice(0, 10),
        principalName: state.schoolInfo?.namaKepalaSekolah || '',
        principalNip: state.schoolInfo?.nipKepalaSekolah || '',
        schoolName: state.schoolInfo?.namaSekolah || 'SMA Negeri 3 Tumijajar',
        pembudiPrograms: DEFAULT_PEMBUDI_PROGRAMS,
        ownerId: firebaseUser?.uid || '',
      },
    [
      config,
      configId,
      defaultAcademicYear,
      defaultSemester,
      state.schoolInfo?.namaKepalaSekolah,
      state.schoolInfo?.nipKepalaSekolah,
      state.schoolInfo?.namaSekolah,
      firebaseUser?.uid,
    ]
  );

  const conflicts = useMemo(() => detectScheduleConflicts(entries), [entries]);
  const activeConflictsCount = conflicts.filter((c) => !c.isOverridden).length;

  const handleSyncToAbsensiMapel = async () => {
    setSyncingAbsensi(true);
    try {
      const mapped = mapEntriesToJadwalMengajar(activeConfig, timeSlots, entries);
      const ok = await saveJadwalMengajarBatch(mapped);
      if (ok) {
        notify(
          'success',
          `${mapped.length} slot mengajar berhasil disinkronkan ke modul Absensi Mata Pelajaran.`
        );
      } else {
        notify('error', 'Sinkronisasi ke Absensi Mapel belum berhasil.');
      }
    } catch (err: any) {
      notify('error', `Gagal sinkronisasi: ${err?.message || 'Cek koneksi.'}`);
    } finally {
      setSyncingAbsensi(false);
    }
  };

  const handlePublish = async () => {
    if (!firebaseUser) {
      notify('error', 'Hubungkan akun Google terlebih dahulu.');
      return;
    }
    setPublishing(true);
    try {
      const affectedIds = Array.from(
        new Set(entries.flatMap((e) => e.teacherIds || []))
      );
      const nextVer = await publishScheduleAndNotify({
        configId: activeConfig.id,
        currentVersion: activeConfig.scheduleVersion,
        title: publishTitle,
        message: publishMessage,
        targetTeacherIds: affectedIds,
        publishedByName: currentUser?.nama || firebaseUser.displayName || 'Admin',
      });
      // Also mirror into Absensi Mata Pelajaran state
      const mapped = mapEntriesToJadwalMengajar(
        { ...activeConfig, scheduleVersion: nextVer },
        timeSlots,
        entries
      );
      if (mapped.length > 0) {
        await saveJadwalMengajarBatch(mapped);
      }
      setShowPublishModal(false);
      notify(
        'success',
        `Jadwal versi v${nextVer} berhasil diterbitkan & notifikasi dikirim ke ${affectedIds.length} guru.`
      );
    } catch (err: any) {
      notify('error', `Gagal menerbitkan jadwal: ${err?.message || 'Pastikan akun adalah Admin.'}`);
    } finally {
      setPublishing(false);
    }
  };

  const handleOpenAbsensiMapel = useCallback(
    (target: {
      classId: string;
      className: string;
      subjectId: string;
      subjectName: string;
      periodNumber: string;
      dayLabel: string;
      startTime: string;
      endTime: string;
    }) => {
      try {
        sessionStorage.setItem('simantri_quick_absensi_target', JSON.stringify(target));
      } catch {}
      setCurrentView('absensi-mapel');
    },
    [setCurrentView]
  );

  // Friendly fallback for non-admin teacher lookup
  const currentTeacherId = currentUser?.id || '';
  const currentTeacherName = currentUser?.nama || firebaseUser?.displayName || 'Guru';

  const tabs: Array<{ id: ModuleTab; label: string; icon: React.ReactNode; adminOnly?: boolean }> = [
    { id: 'MY_SCHEDULE', label: 'Jadwal Mengajar Saya', icon: <UserCheck className="w-4 h-4" /> },
    { id: 'MATRIX', label: 'Matriks Jadwal', icon: <Grid3X3 className="w-4 h-4" />, adminOnly: true },
    { id: 'TIME_SLOTS', label: 'Master Slot Waktu', icon: <CalendarClock className="w-4 h-4" />, adminOnly: true },
    { id: 'TEACHER_CODES', label: 'Kode Guru & Beban Kerja', icon: <Calculator className="w-4 h-4" />, adminOnly: true },
    { id: 'SUPPORT', label: 'Piket, SAPA & Pembudi', icon: <ShieldCheck className="w-4 h-4" />, adminOnly: true },
  ];

  const visibleTabs = tabs.filter((t) => !t.adminOnly || isAdmin);

  return (
    <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
            SMAN 3 Tumijajar • Cloud Firestore Real-Time
          </p>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight mt-1">
            Manajemen Jadwal Pelajaran & Notifikasi Mengajar
          </h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 mt-1.5 tabular-nums">
            <span>
              T.A. <strong>{activeConfig.academicYear}</strong> • Semester{' '}
              <strong>{activeConfig.semester}</strong>
            </span>
            <span>
              Versi Terbit: <strong>v{activeConfig.scheduleVersion}</strong>
            </span>
            <span>
              Slot: <strong>{timeSlots.length}</strong> • Kode Guru:{' '}
              <strong>{teacherCodes.length}</strong> • Terisi: <strong>{entries.length}</strong>
            </span>
            {activeConflictsCount > 0 && (
              <span className="inline-flex items-center gap-1 text-rose-700 font-semibold">
                <AlertTriangle className="w-3.5 h-3.5" />
                {activeConflictsCount} bentrok aktif
              </span>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {firebaseUser && isAdmin && (
            <>
              <button
                type="button"
                disabled={syncingAbsensi || entries.length === 0}
                onClick={handleSyncToAbsensiMapel}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingAbsensi ? 'animate-spin' : ''}`} />
                Sinkron ke Absensi Mapel
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowPdfMenu((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  Cetak PDF Resmi
                </button>
                {showPdfMenu && (
                  <div className="absolute right-0 mt-2 w-72 bg-white border border-slate-200 rounded-xl shadow-xl z-40 p-3 space-y-3 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        exportMasterSchedulePdf({
                          config: activeConfig,
                          timeSlots,
                          teacherCodes,
                          entries,
                          duties,
                          classes: state.classes,
                        });
                        setShowPdfMenu(false);
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800"
                    >
                      Jadwal Induk Lengkap (Landscape)
                    </button>

                    <div className="space-y-1.5 border-t border-slate-100 pt-2">
                      <label className="text-[11px] font-medium text-slate-500">Per Kelas</label>
                      <div className="flex gap-1.5">
                        <select
                          value={pdfClassId}
                          onChange={(e) => setPdfClassId(e.target.value)}
                          className="flex-1 px-2 py-1.5 border border-slate-300 rounded-md"
                        >
                          <option value="">Pilih Kelas</option>
                          {state.classes.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.nama}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!pdfClassId}
                          onClick={() => {
                            const cls = state.classes.find((c) => c.id === pdfClassId);
                            if (cls) {
                              exportClassSchedulePdf({
                                config: activeConfig,
                                timeSlots,
                                entries,
                                classItem: cls,
                              });
                            }
                            setShowPdfMenu(false);
                          }}
                          className="px-2.5 py-1.5 rounded-md border border-slate-300 hover:bg-slate-50 disabled:opacity-40"
                        >
                          Unduh
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5 border-t border-slate-100 pt-2">
                      <label className="text-[11px] font-medium text-slate-500">Per Guru</label>
                      <div className="flex gap-1.5">
                        <select
                          value={pdfTeacherId}
                          onChange={(e) => setPdfTeacherId(e.target.value)}
                          className="flex-1 px-2 py-1.5 border border-slate-300 rounded-md"
                        >
                          <option value="">Pilih Guru</option>
                          {state.teachers.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.nama}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!pdfTeacherId}
                          onClick={() => {
                            const t = state.teachers.find((x) => x.id === pdfTeacherId);
                            if (t) {
                              exportTeacherSchedulePdf({
                                config: activeConfig,
                                timeSlots,
                                entries,
                                duties,
                                teacherId: t.id,
                                teacherName: t.nama,
                              });
                            }
                            setShowPdfMenu(false);
                          }}
                          className="px-2.5 py-1.5 rounded-md border border-slate-300 hover:bg-slate-50 disabled:opacity-40"
                        >
                          Unduh
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowPublishModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800"
              >
                <Send className="w-3.5 h-3.5" />
                Terbitkan & Kirim Notifikasi
              </button>
            </>
          )}

          {firebaseUser && (
            <button
              type="button"
              disabled={authBusy}
              onClick={handleGoogleDisconnect}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg bg-white"
              title={`Terhubung sebagai ${firebaseUser.email || firebaseUser.uid}`}
            >
              <Cloud className="w-3.5 h-3.5 text-emerald-600" />
              <span className="hidden sm:inline max-w-[140px] truncate">
                {firebaseUser.email || 'Cloud'}
              </span>
              <LogOut className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Cloud Auth Gate */}
      {!authReady ? (
        <div className="py-16 text-center text-sm text-slate-500">
          Menghubungkan ke layanan Cloud Firestore...
        </div>
      ) : !firebaseUser ? (
        <div className="border border-slate-200 rounded-xl bg-white p-8 max-w-xl mx-auto text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto">
            <CloudOff className="w-6 h-6 text-slate-600" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold text-slate-900">
              Hubungkan Akun Google untuk Akses Cloud Firestore
            </h2>
            <p className="text-sm text-slate-600">
              Modul Jadwal Pelajaran tersimpan aman dan real-time di Cloud Firebase Firestore (proyek{' '}
              <span className="font-mono text-xs">{SCHEDULE_FIREBASE_PROJECT_ID}</span>) agar dapat langsung dibaca oleh Web SiMantri dan Aplikasi Android SiMantri.
            </p>
          </div>
          {cloudReachable === false && (
            <p className="text-xs text-rose-600">
              Periksa koneksi internet Anda — layanan Cloud Firestore sedang tidak terjangkau.
            </p>
          )}
          <div className="pt-1">
            <button
              type="button"
              disabled={authBusy}
              onClick={handleGoogleConnect}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Cloud className="w-4 h-4" />
              {authBusy ? 'Menghubungkan...' : 'Hubungkan Akun Google'}
            </button>
          </div>
          <p className="text-[11px] text-slate-400">
            Database: <span className="font-mono">{SCHEDULE_FIRESTORE_DATABASE_ID}</span>
          </p>
        </div>
      ) : (
        <>
          {/* Listener Error Warning */}
          {listenerError && (
            <div className="flex items-start gap-2.5 bg-rose-50 border border-rose-200 rounded-lg px-4 py-3 text-xs text-rose-900">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <div className="font-semibold">Akses Cloud Firestore perlu diperiksa</div>
                <p className="mt-0.5 break-all opacity-90">{listenerError}</p>
                <p className="mt-1 text-rose-700">
                  Jika muncul <em>permission-denied</em> saat menyimpan, pastikan UID akun Google Anda terdaftar di koleksi <code className="bg-rose-100 px-1 rounded">admins</code> di Firebase Console.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setListenerError(null)}
                className="text-rose-500 hover:text-rose-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Navigation Tabs */}
          <div className="flex flex-wrap gap-1 border-b border-slate-200">
            {visibleTabs.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
                    active
                      ? 'border-slate-900 text-slate-900'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {t.icon}
                  {t.label}
                </button>
              );
            })}
          </div>

          {/* Active Tab Content */}
          {initializingConfig && !config ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Menyiapkan konfigurasi jadwal semester aktif...
            </div>
          ) : (
            <div className="pt-1">
              {activeTab === 'MY_SCHEDULE' && (
                <TeacherScheduleDashboard
                  config={activeConfig}
                  timeSlots={timeSlots}
                  entries={entries}
                  duties={duties}
                  notifications={notifications}
                  teacherId={currentTeacherId}
                  teacherName={currentTeacherName}
                  onOpenAbsensiMapel={handleOpenAbsensiMapel}
                />
              )}

              {activeTab === 'MATRIX' && isAdmin && (
                <ScheduleMatrixEditor
                  configId={activeConfig.id}
                  timeSlots={timeSlots}
                  teacherCodes={teacherCodes}
                  entries={entries}
                  classes={state.classes}
                  onNotify={notify}
                />
              )}

              {activeTab === 'TIME_SLOTS' && isAdmin && (
                <TimeSlotsManagerTab
                  configId={activeConfig.id}
                  timeSlots={timeSlots}
                  onNotify={notify}
                />
              )}

              {activeTab === 'TEACHER_CODES' && isAdmin && (
                <TeacherCodesWorkloadTab
                  configId={activeConfig.id}
                  teacherCodes={teacherCodes}
                  entries={entries}
                  timeSlots={timeSlots}
                  teachers={state.teachers}
                  subjects={state.subjects}
                  classes={state.classes}
                  targetJpPerClass={activeConfig.targetJpPerClass}
                  onNotify={notify}
                />
              )}

              {activeTab === 'SUPPORT' && isAdmin && (
                <SupportDutiesTab
                  config={activeConfig}
                  duties={duties}
                  teachers={state.teachers}
                  onNotify={notify}
                />
              )}
            </div>
          )}
        </>
      )}

      {/* Publish & Notify Modal */}
      {showPublishModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Terbitkan Jadwal & Kirim Notifikasi
              </h3>
              <button
                type="button"
                onClick={() => setShowPublishModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-sm">
              <p className="text-xs text-slate-600">
                Versi jadwal akan dinaikkan dari <strong>v{activeConfig.scheduleVersion}</strong> ke{' '}
                <strong>v{activeConfig.scheduleVersion + 1}</strong>, disinkronkan ke Absensi Mapel, dan dikirim sebagai notifikasi ke guru terdampak serta Aplikasi Android SiMantri.
              </p>
              {activeConflictsCount > 0 && (
                <div className="text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2">
                  Perhatian: masih terdapat <strong>{activeConflictsCount}</strong> bentrok jadwal yang belum di-override.
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Judul Notifikasi</label>
                <input
                  type="text"
                  value={publishTitle}
                  onChange={(e) => setPublishTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Pesan untuk Guru</label>
                <textarea
                  rows={3}
                  value={publishMessage}
                  onChange={(e) => setPublishMessage(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPublishModal(false)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={publishing || !publishTitle.trim()}
                onClick={handlePublish}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {publishing ? 'Menerbitkan...' : 'Terbitkan Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ScheduleModuleView;
