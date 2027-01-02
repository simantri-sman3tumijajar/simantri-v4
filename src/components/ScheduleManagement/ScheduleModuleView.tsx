import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Calculator,
  CheckCircle2,
  FileDown,
  Grid3X3,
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
  TeacherCompiledSchedule,
  TeacherNotificationPrefs,
  buildConfigId,
  buildPrePublishValidation,
  detectScheduleConflicts,
} from '../../types/schedule';
import {
  fetchScheduleFull,
  mapEntriesToJadwalMengajar,
  publishScheduleAndNotify,
  showBrowserTeachingNotification,
  subscribeScheduleEvents,
} from '../../services/scheduleApiService';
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
  const {
    state,
    currentUser,
    setCurrentView,
    showToast,
    saveClass,
    saveJadwalMengajarBatch,
  } = useApp();
  const isAdmin = isUserAdminOrOperator(currentUser);

  const [activeTab, setActiveTab] = useState<ModuleTab>(isAdmin ? 'MATRIX' : 'MY_SCHEDULE');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [liveConnected, setLiveConnected] = useState(false);

  const defaultAcademicYear = state.schoolInfo?.tahunAjaranAktif || '2026/2027';
  const defaultSemester: 'Ganjil' | 'Genap' =
    state.schoolInfo?.semesterAktif === 'Genap' ? 'Genap' : 'Ganjil';
  const configId = useMemo(
    () => buildConfigId(defaultAcademicYear, defaultSemester),
    [defaultAcademicYear, defaultSemester]
  );

  // Self-contained central server state (NO Google / NO Firestore / NO FCM)
  const [config, setConfig] = useState<ScheduleConfig | null>(null);
  const [timeSlots, setTimeSlots] = useState<ScheduleTimeSlot[]>([]);
  const [teacherCodes, setTeacherCodes] = useState<ScheduleTeacherCode[]>([]);
  const [entries, setEntries] = useState<ScheduleEntry[]>([]);
  const [duties, setDuties] = useState<ScheduleSupportDuty[]>([]);
  const [teachingBlocks, setTeachingBlocks] = useState<TeacherCompiledSchedule[]>([]);
  const [notifications, setNotifications] = useState<ScheduleNotification[]>([]);
  const [notificationPrefsMap, setNotificationPrefsMap] = useState<
    Record<string, TeacherNotificationPrefs>
  >({});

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
  const firstLoadRef = useRef(true);

  const notify = useCallback(
    (kind: 'success' | 'error' | 'info', msg: string) => {
      const title =
        kind === 'success' ? 'Jadwal Pelajaran' : kind === 'error' ? 'Kendala Jadwal' : 'Informasi';
      showToast(title, msg, kind);
    },
    [showToast]
  );

  const loadSnapshot = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setLoadError(null);
      try {
        const snap = await fetchScheduleFull({
          configId,
          academicYear: defaultAcademicYear,
          semester: defaultSemester,
        });
        setConfig(snap.config);
        setTimeSlots(snap.timeSlots || []);
        setTeacherCodes(snap.teacherCodes || []);
        setEntries(snap.entries || []);
        setDuties(snap.duties || []);
        setTeachingBlocks(snap.teachingBlocks || []);
        setNotifications(snap.notifications || []);
        setNotificationPrefsMap(snap.notificationPrefs || {});

        if (firstLoadRef.current) {
          (snap.notifications || []).forEach((n) => seenNotifIdsRef.current.add(n.id));
          firstLoadRef.current = false;
        }
      } catch (err: any) {
        setLoadError(err?.message || 'Gagal memuat jadwal dari server pusat SiMantri.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [configId, defaultAcademicYear, defaultSemester]
  );

  useEffect(() => {
    loadSnapshot(false);
  }, [loadSnapshot]);

  // Real-time self-contained SSE listener with polling fallback
  useEffect(() => {
    const unsub = subscribeScheduleEvents({
      onConnectionChange: (ok) => setLiveConnected(ok),
      onUpdated: (payload) => {
        if (!payload.configId || payload.configId === configId) {
          loadSnapshot(true);
        }
      },
      onPublished: (payload) => {
        loadSnapshot(true);
        const notif = payload.notification;
        if (notif && !seenNotifIdsRef.current.has(notif.id)) {
          seenNotifIdsRef.current.add(notif.id);
          const forMe =
            !currentUser ||
            !notif.targetTeacherIds ||
            notif.targetTeacherIds.length === 0 ||
            notif.targetTeacherIds.includes(currentUser.id);
          if (forMe) {
            showBrowserTeachingNotification(notif.title, notif.message);
            notify('info', `${notif.title}: ${notif.message}`);
          }
        }
      },
      onPrefsUpdated: (payload) => {
        if (payload?.teacherId && payload?.prefs) {
          setNotificationPrefsMap((prev) => ({
            ...prev,
            [payload.teacherId]: payload.prefs,
          }));
        }
      },
    });
    return unsub;
  }, [configId, currentUser, loadSnapshot, notify]);

  const activeConfig: ScheduleConfig = useMemo(
    () =>
      config || {
        id: configId,
        configId,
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
      },
    [
      config,
      configId,
      defaultAcademicYear,
      defaultSemester,
      state.schoolInfo?.namaKepalaSekolah,
      state.schoolInfo?.nipKepalaSekolah,
      state.schoolInfo?.namaSekolah,
    ]
  );

  const conflicts = useMemo(() => detectScheduleConflicts(entries), [entries]);
  const activeConflictsCount = conflicts.filter((c) => !c.isOverridden).length;
  const classNames = useMemo(() => state.classes.map((c) => c.nama), [state.classes]);

  const prePublishValidation = useMemo(
    () =>
      buildPrePublishValidation({
        config: activeConfig,
        timeSlots,
        teacherCodes,
        entries,
        duties,
        classNames,
      }),
    [activeConfig, timeSlots, teacherCodes, entries, duties, classNames]
  );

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
    setPublishing(true);
    try {
      const affectedIds = Array.from(new Set(entries.flatMap((e) => e.teacherIds || [])));
      const result = await publishScheduleAndNotify({
        configId: activeConfig.id,
        title: publishTitle,
        message: publishMessage,
        targetTeacherIds: affectedIds,
        publishedById: currentUser?.id || 'admin',
        publishedByName: currentUser?.nama || 'Admin',
      });

      const mapped = mapEntriesToJadwalMengajar(
        { ...activeConfig, scheduleVersion: result.scheduleVersion },
        timeSlots,
        entries
      );
      if (mapped.length > 0) {
        await saveJadwalMengajarBatch(mapped);
      }

      setShowPublishModal(false);
      await loadSnapshot(true);
      notify(
        'success',
        `Jadwal versi v${result.scheduleVersion} diterbitkan (${result.compiledTeachers} guru disinkronkan untuk Web & Android).`
      );
    } catch (err: any) {
      notify('error', `Gagal menerbitkan jadwal: ${err?.message || 'Cek koneksi server.'}`);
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

  const currentTeacherId = currentUser?.id || '';
  const currentTeacherName = currentUser?.nama || 'Guru';
  const myCompiledSchedule = useMemo(
    () => teachingBlocks.find((b) => b.teacherId === currentTeacherId) || null,
    [teachingBlocks, currentTeacherId]
  );
  const myNotificationPrefs = notificationPrefsMap[currentTeacherId] || null;

  const tabs: Array<{ id: ModuleTab; label: string; icon: React.ReactNode; adminOnly?: boolean }> = [
    { id: 'MY_SCHEDULE', label: 'Jadwal & Notifikasi Saya', icon: <UserCheck className="w-4 h-4" /> },
    { id: 'MATRIX', label: 'Matriks Jadwal', icon: <Grid3X3 className="w-4 h-4" />, adminOnly: true },
    { id: 'TIME_SLOTS', label: 'Master Slot Waktu', icon: <CalendarClock className="w-4 h-4" />, adminOnly: true },
    { id: 'TEACHER_CODES', label: 'Kode Guru & Beban Kerja', icon: <Calculator className="w-4 h-4" />, adminOnly: true },
    { id: 'SUPPORT', label: 'Piket, SAPA, Wali & Pembudi', icon: <ShieldCheck className="w-4 h-4" />, adminOnly: true },
  ];

  const visibleTabs = tabs.filter((t) => !t.adminOnly || isAdmin);

  return (
    <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
            SMAN 3 Tumijajar • Server Pusat SiMantri {liveConnected ? '• Sinkron Langsung' : ''}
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
          <button
            type="button"
            onClick={() => loadSnapshot(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            title="Muat ulang data terbaru"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Muat Ulang
          </button>

          {isAdmin && (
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
                Simpan & Publikasikan
              </button>
            </>
          )}
        </div>
      </div>

      {/* Error Warning */}
      {loadError && (
        <div className="flex items-start gap-2.5 bg-rose-50 border border-rose-200 rounded-lg px-4 py-3 text-xs text-rose-900">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <div className="font-semibold">Gagal terhubung ke server jadwal SiMantri</div>
            <p className="mt-0.5 opacity-90">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => loadSnapshot(false)}
            className="text-rose-700 font-semibold hover:underline shrink-0"
          >
            Coba Lagi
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
      {loading && !config ? (
        <div className="py-16 text-center text-sm text-slate-500">
          Memuat data jadwal pelajaran dari server pusat SiMantri...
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
              compiledSchedule={myCompiledSchedule}
              notificationPrefs={myNotificationPrefs}
              teacherId={currentTeacherId}
              teacherName={currentTeacherName}
              onPrefsUpdated={(prefs) =>
                setNotificationPrefsMap((prev) => ({ ...prev, [prefs.teacherId]: prefs }))
              }
              onNotificationsChanged={() => loadSnapshot(true)}
              onNotify={notify}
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
              classes={state.classes}
              onSaveClass={saveClass}
              onNotify={notify}
            />
          )}
        </div>
      )}

      {/* Pre-Publish Validation & Publish Modal */}
      {showPublishModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-lg overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Simpan & Publikasikan Jadwal
              </h3>
              <button
                type="button"
                onClick={() => setShowPublishModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm overflow-y-auto flex-1">
              <p className="text-xs text-slate-600">
                Versi jadwal akan dinaikkan dari <strong>v{activeConfig.scheduleVersion}</strong> ke{' '}
                <strong>v{activeConfig.scheduleVersion + 1}</strong>, blok jam berurutan otomatis digabung (Smart Block Merging), disinkronkan ke Absensi Mapel, serta dikirim ke Web & Aplikasi Android SiMantri.
              </p>

              {/* Ringkasan Validasi Sebelum Publish */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5 text-xs">
                <div className="font-semibold text-slate-800 uppercase tracking-wide text-[11px]">
                  Ringkasan Validasi Sebelum Publikasi
                </div>
                <div className="grid grid-cols-2 gap-2 tabular-nums">
                  <div className="flex items-center gap-1.5">
                    {prePublishValidation.activeConflicts.length > 0 ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    )}
                    <span>
                      Bentrok aktif: <strong>{prePublishValidation.activeConflicts.length}</strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    <span>
                      Blok mengajar: <strong>{prePublishValidation.totalTeachingBlocks}</strong>
                    </span>
                  </div>
                </div>

                {prePublishValidation.classesBelowTarget.length > 0 && (
                  <div className="text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                    <strong>{prePublishValidation.classesBelowTarget.length} kelas</strong> di bawah target{' '}
                    {activeConfig.targetJpPerClass} JP:{' '}
                    {prePublishValidation.classesBelowTarget
                      .slice(0, 5)
                      .map((c) => `${c.className} (${c.currentJp})`)
                      .join(', ')}
                    {prePublishValidation.classesBelowTarget.length > 5 ? ', ...' : ''}
                  </div>
                )}

                {prePublishValidation.classesAboveTarget.length > 0 && (
                  <div className="text-rose-800 bg-rose-50 border border-rose-200 rounded px-2.5 py-1.5">
                    <strong>{prePublishValidation.classesAboveTarget.length} kelas</strong> melebihi target{' '}
                    {activeConfig.targetJpPerClass} JP:{' '}
                    {prePublishValidation.classesAboveTarget
                      .slice(0, 5)
                      .map((c) => `${c.className} (${c.currentJp})`)
                      .join(', ')}
                  </div>
                )}

                {prePublishValidation.teachersWithoutSchedule.length > 0 && (
                  <div className="text-slate-700 bg-white border border-slate-200 rounded px-2.5 py-1.5">
                    <strong>{prePublishValidation.teachersWithoutSchedule.length} guru</strong> berkode belum masuk matriks:{' '}
                    {prePublishValidation.teachersWithoutSchedule
                      .slice(0, 4)
                      .map((t) => t.teacherName)
                      .join(', ')}
                    {prePublishValidation.teachersWithoutSchedule.length > 4 ? ', ...' : ''}
                  </div>
                )}
              </div>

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
                {publishing ? 'Mempublikasikan...' : 'Simpan & Publikasikan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ScheduleModuleView;
