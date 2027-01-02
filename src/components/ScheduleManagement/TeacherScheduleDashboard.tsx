import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  CalendarDays,
  Check,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileDown,
  Save,
  Settings2,
  ShieldCheck,
  Timer,
} from 'lucide-react';
import {
  DAY_LABELS,
  DAY_LIST,
  DEFAULT_NOTIFICATION_PREFS,
  DayOfWeek,
  ScheduleConfig,
  ScheduleEntry,
  ScheduleNotification,
  ScheduleSupportDuty,
  ScheduleTimeSlot,
  TeacherCompiledSchedule,
  TeacherNotificationPrefs,
  TeacherTeachingBlock,
  compileTeacherTeachingBlocks,
  getCurrentWibParts,
} from '../../types/schedule';
import {
  markAllNotificationsRead,
  markNotificationRead,
  requestBrowserNotificationPermission,
  saveTeacherNotificationPrefs,
  showBrowserTeachingNotification,
} from '../../services/scheduleApiService';
import { exportTeacherSchedulePdf } from '../../utils/schedulePdfExport';

interface TeacherScheduleDashboardProps {
  config: ScheduleConfig;
  timeSlots: ScheduleTimeSlot[];
  entries: ScheduleEntry[];
  duties: ScheduleSupportDuty[];
  notifications: ScheduleNotification[];
  compiledSchedule?: TeacherCompiledSchedule | null;
  notificationPrefs?: TeacherNotificationPrefs | null;
  teacherId: string;
  teacherName: string;
  onPrefsUpdated: (prefs: TeacherNotificationPrefs) => void;
  onNotificationsChanged: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
  onOpenAbsensiMapel: (target: {
    classId: string;
    className: string;
    subjectId: string;
    subjectName: string;
    periodNumber: string;
    dayLabel: string;
    startTime: string;
    endTime: string;
  }) => void;
}

function formatCountdownText(minutesDiff: number, secondsDiff: number): string {
  if (minutesDiff <= 0 && secondsDiff <= 0) return 'Dimulai sekarang';
  const totalSec = Math.max(0, minutesDiff * 60 + secondsDiff);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours} jam ${mins} menit lagi`;
  if (mins > 0) return `${mins} menit lagi`;
  return `${secs} detik lagi`;
}

export const TeacherScheduleDashboard: React.FC<TeacherScheduleDashboardProps> = ({
  config,
  timeSlots,
  entries,
  duties,
  notifications,
  compiledSchedule,
  notificationPrefs,
  teacherId,
  teacherName,
  onPrefsUpdated,
  onNotificationsChanged,
  onNotify,
  onOpenAbsensiMapel,
}) => {
  const [now, setNow] = useState(() => new Date());
  const [viewMode, setViewMode] = useState<'TODAY' | 'WEEK' | 'PREFS'>('TODAY');
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.permission;
  });

  // Preferences form state
  const initialPrefs = useMemo(
    () => notificationPrefs || DEFAULT_NOTIFICATION_PREFS(teacherId),
    [notificationPrefs, teacherId]
  );
  const [draftPrefs, setDraftPrefs] = useState<TeacherNotificationPrefs>(initialPrefs);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [busyNotif, setBusyNotif] = useState(false);

  // Prevent duplicate local Browser Notifications within the same day
  const firedLocalRemindersRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setDraftPrefs(notificationPrefs || DEFAULT_NOTIFICATION_PREFS(teacherId));
  }, [notificationPrefs, teacherId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const wib = useMemo(() => getCurrentWibParts(now), [now]);
  const todayDay: DayOfWeek = wib.dayOfWeek >= 1 && wib.dayOfWeek <= 5 ? (wib.dayOfWeek as DayOfWeek) : 1;
  const isWeekend = wib.dayOfWeek > 5;

  // Use Smart Merged Blocks (prefer live computed from latest entries so draft edits reflect immediately)
  const myCompiled = useMemo(() => {
    if (entries.length > 0 || !compiledSchedule) {
      const all = compileTeacherTeachingBlocks({
        configId: config.id,
        scheduleVersion: config.scheduleVersion,
        timeSlots,
        entries,
        duties,
      });
      return all.find((c) => c.teacherId === teacherId) || null;
    }
    return compiledSchedule;
  }, [config.id, config.scheduleVersion, timeSlots, entries, duties, compiledSchedule, teacherId]);

  const myBlocks: TeacherTeachingBlock[] = useMemo(() => myCompiled?.blocks || [], [myCompiled]);
  const totalWeeklyJp = myCompiled?.totalWeeklyJp || 0;

  const todayBlocks = useMemo(() => {
    if (isWeekend) return [];
    return myBlocks
      .filter((b) => b.dayOfWeek === todayDay)
      .sort((a, b) => a.startMinutes - b.startMinutes);
  }, [myBlocks, todayDay, isWeekend]);

  const ongoingBlock = useMemo(() => {
    if (isWeekend) return null;
    return (
      todayBlocks.find((b) => wib.minutesNow >= b.startMinutes && wib.minutesNow < b.endMinutes) || null
    );
  }, [todayBlocks, isWeekend, wib.minutesNow]);

  const nextBlock = useMemo(() => {
    if (isWeekend) return null;
    return todayBlocks.find((b) => b.startMinutes > wib.minutesNow) || null;
  }, [todayBlocks, isWeekend, wib.minutesNow]);

  const nextBlockCountdown = useMemo(() => {
    if (!nextBlock) return null;
    const targetSec = nextBlock.startMinutes * 60;
    const nowSec = wib.minutesNow * 60 + wib.secondsNow;
    const diffSec = Math.max(0, targetSec - nowSec);
    return {
      minutes: Math.floor(diffSec / 60),
      seconds: diffSec % 60,
      label: formatCountdownText(Math.floor(diffSec / 60), diffSec % 60),
    };
  }, [nextBlock, wib.minutesNow, wib.secondsNow]);

  const todayDuties = useMemo(() => {
    if (isWeekend) return [];
    return duties.filter((d) => d.dayOfWeek === todayDay && d.memberIds.includes(teacherId));
  }, [duties, todayDay, isWeekend, teacherId]);

  const myNotifications = useMemo(
    () =>
      notifications.filter(
        (n) =>
          !n.targetTeacherIds ||
          n.targetTeacherIds.length === 0 ||
          n.targetTeacherIds.includes(teacherId)
      ),
    [notifications, teacherId]
  );

  const unreadCount = useMemo(
    () => myNotifications.filter((n) => !n.readByUserIds?.includes(teacherId)).length,
    [myNotifications, teacherId]
  );

  // Local Browser Notification API timer (100% self-contained, zero FCM / zero Google)
  useEffect(() => {
    if (notifPermission !== 'granted' || isWeekend || !teacherId) return;
    const lead = draftPrefs.leadMinutes || 10;

    // 1. Teaching block lead-time reminder
    for (const block of todayBlocks) {
      const triggerMin = block.startMinutes - lead;
      if (wib.minutesNow >= triggerMin && wib.minutesNow < block.startMinutes) {
        const key = `${wib.dateIso}_blk_${block.blockId}_l${lead}`;
        if (!firedLocalRemindersRef.current.has(key)) {
          firedLocalRemindersRef.current.add(key);
          showBrowserTeachingNotification(
            `Pengingat Mengajar (${block.startMinutes - wib.minutesNow} menit lagi)`,
            `${block.periodLabel} (${block.startTime}–${block.endTime} WIB) • Kelas ${block.className} — ${block.subjectName}`
          );
        }
      }
    }

    // 2. Morning recap reminder
    if (draftPrefs.morningRecapEnabled && draftPrefs.morningRecapTime) {
      const [rh, rm] = draftPrefs.morningRecapTime.split(':').map((x) => Number(x) || 0);
      const recapMin = rh * 60 + rm;
      if (wib.minutesNow === recapMin && todayBlocks.length > 0) {
        const key = `${wib.dateIso}_recap_${teacherId}`;
        if (!firedLocalRemindersRef.current.has(key)) {
          firedLocalRemindersRef.current.add(key);
          const first = todayBlocks[0];
          showBrowserTeachingNotification(
            `Rekap Jadwal Hari ${DAY_LABELS[todayDay]}`,
            `Anda memiliki ${todayBlocks.length} blok mengajar (${totalWeeklyJp} JP/minggu). Sesi pertama: ${first.startTime} di ${first.className} (${first.subjectName}).`
          );
        }
      }
    }
  }, [
    notifPermission,
    isWeekend,
    teacherId,
    draftPrefs.leadMinutes,
    draftPrefs.morningRecapEnabled,
    draftPrefs.morningRecapTime,
    todayBlocks,
    todayDay,
    totalWeeklyJp,
    wib.dateIso,
    wib.minutesNow,
  ]);

  const handleEnableBrowserNotif = async () => {
    const res = await requestBrowserNotificationPermission();
    setNotifPermission(res);
    if (res === 'granted') {
      showBrowserTeachingNotification(
        'Notifikasi Mengajar Aktif',
        `Pengingat lokal browser untuk ${teacherName} telah diaktifkan (tanpa layanan pihak ketiga).`
      );
      onNotify('success', 'Notifikasi browser berhasil diaktifkan.');
    }
  };

  const handleMarkRead = async (notifId: string) => {
    if (!teacherId) return;
    setBusyNotif(true);
    try {
      await markNotificationRead(notifId, teacherId);
      onNotificationsChanged();
    } catch (err: any) {
      onNotify('error', err?.message || 'Gagal menandai notifikasi dibaca.');
    } finally {
      setBusyNotif(false);
    }
  };

  const handleMarkAllRead = async () => {
    if (!teacherId) return;
    setBusyNotif(true);
    try {
      await markAllNotificationsRead(teacherId);
      onNotificationsChanged();
      onNotify('success', 'Semua notifikasi ditandai sudah dibaca.');
    } catch (err: any) {
      onNotify('error', err?.message || 'Gagal menandai semua notifikasi.');
    } finally {
      setBusyNotif(false);
    }
  };

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teacherId) {
      onNotify('error', 'Akun guru tidak terdeteksi.');
      return;
    }
    setSavingPrefs(true);
    try {
      const saved = await saveTeacherNotificationPrefs(teacherId, {
        morningRecapEnabled: draftPrefs.morningRecapEnabled,
        morningRecapTime: draftPrefs.morningRecapTime,
        leadMinutes: draftPrefs.leadMinutes,
        piketReminderEnabled: draftPrefs.piketReminderEnabled,
        sapaReminderEnabled: draftPrefs.sapaReminderEnabled,
      });
      onPrefsUpdated(saved);
      onNotify('success', 'Preferensi pengingat disimpan & otomatis disinkronkan ke Android SiMantri.');
    } catch (err: any) {
      onNotify('error', err?.message || 'Gagal menyimpan preferensi pengingat.');
    } finally {
      setSavingPrefs(false);
    }
  };

  const getBlockStatus = (b: TeacherTeachingBlock): 'UPCOMING' | 'ONGOING' | 'DONE' => {
    if (b.dayOfWeek < wib.dayOfWeek) return 'DONE';
    if (b.dayOfWeek > wib.dayOfWeek) return 'UPCOMING';
    if (wib.minutesNow < b.startMinutes) return 'UPCOMING';
    if (wib.minutesNow >= b.endMinutes) return 'DONE';
    return 'ONGOING';
  };

  return (
    <div className="space-y-6">
      {/* Live WIB Header Strip */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
            Jadwal & Notifikasi Saya • WIB (Asia/Jakarta)
          </p>
          <h3 className="text-xl font-semibold text-slate-900 mt-1">{teacherName}</h3>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 mt-1.5">
            <span>{wib.dateLabel}</span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {wib.timeStr} WIB
            </span>
            <span className="tabular-nums">
              Total Beban: <strong>{totalWeeklyJp} JP/minggu</strong>
            </span>
            <span className="tabular-nums">
              Blok Mengajar: <strong>{myBlocks.length} sesi</strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {notifPermission !== 'granted' && notifPermission !== 'unsupported' ? (
            <button
              type="button"
              onClick={handleEnableBrowserNotif}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            >
              <Bell className="w-3.5 h-3.5" />
              Aktifkan Pengingat Browser
            </button>
          ) : notifPermission === 'granted' ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Pengingat Lokal Aktif ({draftPrefs.leadMinutes} mnt)
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-slate-400 border border-slate-200 rounded-lg">
              <BellOff className="w-3.5 h-3.5" />
              Browser Tanpa Notifikasi
            </span>
          )}

          <button
            type="button"
            onClick={() =>
              exportTeacherSchedulePdf({
                config,
                timeSlots,
                entries,
                duties,
                teacherId,
                teacherName,
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800"
          >
            <FileDown className="w-3.5 h-3.5" />
            Unduh PDF Jadwal Saya
          </button>
        </div>
      </div>

      {/* Live Ongoing + Next Class Countdown Cards */}
      {!isWeekend && (ongoingBlock || nextBlock) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {ongoingBlock && (
            <div className="border border-emerald-300 bg-emerald-50/70 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
                  Sedang Berlangsung Sekarang
                </div>
                <div className="text-base font-semibold text-slate-900">
                  Kelas {ongoingBlock.className} — {ongoingBlock.subjectName}
                </div>
                <div className="text-xs text-emerald-900 tabular-nums">
                  {ongoingBlock.periodLabel} ({ongoingBlock.startTime}–{ongoingBlock.endTime} WIB)
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onOpenAbsensiMapel({
                    classId: ongoingBlock.classId,
                    className: ongoingBlock.className,
                    subjectId: ongoingBlock.subjectId,
                    subjectName: ongoingBlock.subjectName,
                    periodNumber: ongoingBlock.periodStart !== null ? String(ongoingBlock.periodStart) : '',
                    dayLabel: DAY_LABELS[todayDay],
                    startTime: ongoingBlock.startTime,
                    endTime: ongoingBlock.endTime,
                  })
                }
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 shrink-0"
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                Buka Absensi Mapel
              </button>
            </div>
          )}

          {nextBlock && nextBlockCountdown && (
            <div className="border border-slate-200 bg-white rounded-xl p-4 flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                <Timer className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Hitung Mundur Sesi Berikutnya
                </div>
                <div className="text-sm font-semibold text-slate-900 mt-0.5">
                  <span className="text-indigo-700 tabular-nums">{nextBlockCountdown.label}:</span>{' '}
                  {nextBlock.periodLabel} ({nextBlock.startTime}–{nextBlock.endTime} WIB) — Kelas{' '}
                  {nextBlock.className} — {nextBlock.subjectName}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Today's Extra Duties Banner */}
      {todayDuties.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 bg-indigo-50 border border-indigo-200 rounded-lg px-4 py-3 text-sm text-indigo-950">
          <ShieldCheck className="w-4 h-4 text-indigo-700 shrink-0" />
          <span className="font-medium">Tugas Tambahan Hari Ini ({DAY_LABELS[todayDay]}):</span>
          <span className="font-semibold">
            {todayDuties
              .map((d) => (d.dutyType === 'GURU_PIKET' ? 'Guru Piket Harian' : 'Piket SAPA (Salam Pagi)'))
              .join(' • ')}
          </span>
        </div>
      )}

      {/* View Switcher */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setViewMode('TODAY')}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 ${
            viewMode === 'TODAY'
              ? 'border-slate-900 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Clock className="w-4 h-4" />
          Hari Ini
          <span className="ml-1 text-xs tabular-nums text-slate-400">{todayBlocks.length}</span>
        </button>
        <button
          type="button"
          onClick={() => setViewMode('WEEK')}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 ${
            viewMode === 'WEEK'
              ? 'border-slate-900 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <CalendarDays className="w-4 h-4" />
          Mingguan (Blok Terpadu)
          <span className="ml-1 text-xs tabular-nums text-slate-400">{totalWeeklyJp} JP</span>
        </button>
        <button
          type="button"
          onClick={() => setViewMode('PREFS')}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 ${
            viewMode === 'PREFS'
              ? 'border-slate-900 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Settings2 className="w-4 h-4" />
          Preferensi Pengingat
        </button>
      </div>

      {/* TODAY VIEW (Smart Merged Blocks) */}
      {viewMode === 'TODAY' && (
        <div className="space-y-2.5">
          {isWeekend ? (
            <div className="py-12 text-center border border-dashed border-slate-300 rounded-lg text-slate-500 text-sm">
              Hari ini akhir pekan — tidak ada jadwal KBM reguler. Buka tab <strong>Mingguan</strong> untuk memeriksa jadwal pekan depan.
            </div>
          ) : todayBlocks.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-slate-300 rounded-lg text-slate-500 text-sm">
              Tidak ada jam mengajar terjadwal hari {DAY_LABELS[todayDay]}.
            </div>
          ) : (
            todayBlocks.map((block) => {
              const status = getBlockStatus(block);
              const isOngoing = status === 'ONGOING';
              const isDone = status === 'DONE';
              return (
                <div
                  key={block.blockId}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-4 py-3.5 rounded-lg border transition-colors ${
                    isOngoing
                      ? 'bg-emerald-50/70 border-emerald-300'
                      : isDone
                      ? 'bg-slate-50/60 border-slate-200 opacity-75'
                      : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="flex items-start gap-4">
                    <div className="min-w-[106px] tabular-nums">
                      <div className="text-sm font-semibold text-slate-900">
                        {block.startTime}–{block.endTime}
                      </div>
                      <div className="text-[11px] text-slate-500">{block.periodLabel}</div>
                    </div>

                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          Kelas {block.className}
                        </span>
                        <span
                          className={`text-[11px] font-medium px-1.5 py-0.5 rounded border ${
                            isOngoing
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : isDone
                              ? 'bg-slate-100 text-slate-500 border-slate-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {isOngoing ? 'Sedang Berlangsung' : isDone ? 'Selesai' : 'Akan Datang'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 mt-0.5">
                        {block.code} — {block.subjectName}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onOpenAbsensiMapel({
                        classId: block.classId,
                        className: block.className,
                        subjectId: block.subjectId,
                        subjectName: block.subjectName,
                        periodNumber: block.periodStart !== null ? String(block.periodStart) : '',
                        dayLabel: DAY_LABELS[todayDay],
                        startTime: block.startTime,
                        endTime: block.endTime,
                      })
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg shrink-0 ${
                      isOngoing
                        ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                        : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    Buka Absensi Mapel
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* WEEKLY VIEW (Smart Merged Blocks) */}
      {viewMode === 'WEEK' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
          {DAY_LIST.map((day) => {
            const list = myBlocks
              .filter((b) => b.dayOfWeek === day)
              .sort((a, b) => a.startMinutes - b.startMinutes);
            const dayDuties = duties.filter(
              (d) => d.dayOfWeek === day && d.memberIds.includes(teacherId)
            );
            const isToday = !isWeekend && day === todayDay;

            return (
              <div
                key={day}
                className={`border rounded-lg bg-white overflow-hidden ${
                  isToday ? 'border-slate-900' : 'border-slate-200'
                }`}
              >
                <div
                  className={`px-3 py-2.5 flex items-center justify-between text-xs font-semibold ${
                    isToday
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-50 text-slate-800 border-b border-slate-200'
                  }`}
                >
                  <span>{DAY_LABELS[day]}</span>
                  <span className="tabular-nums opacity-75">{list.length} blok</span>
                </div>

                <div className="p-3 space-y-2.5">
                  {dayDuties.length > 0 && (
                    <div className="text-[11px] bg-indigo-50 text-indigo-800 border border-indigo-200 rounded px-2 py-1 font-medium">
                      {dayDuties
                        .map((d) => (d.dutyType === 'GURU_PIKET' ? 'Guru Piket' : 'Piket SAPA'))
                        .join(' & ')}
                    </div>
                  )}

                  {list.length === 0 ? (
                    <p className="text-xs text-slate-400 py-3 text-center">Kosong</p>
                  ) : (
                    list.map((block) => (
                      <div
                        key={block.blockId}
                        className="border-b border-slate-100 last:border-b-0 pb-2 last:pb-0"
                      >
                        <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                          <span>{block.periodLabel}</span>
                          <span>
                            {block.startTime}–{block.endTime}
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-slate-900 mt-0.5">
                          {block.className}
                        </div>
                        <div className="text-[11px] text-slate-600 truncate">
                          {block.code} • {block.subjectName}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TEACHER NOTIFICATION PREFERENCES (Self-Contained, synced to Android AlarmManager) */}
      {viewMode === 'PREFS' && (
        <form
          onSubmit={handleSavePrefs}
          className="max-w-xl bg-white border border-slate-200 rounded-xl p-5 space-y-5"
        >
          <div>
            <h4 className="text-sm font-semibold text-slate-900">
              Preferensi Pengingat Mengajar (Web & Android SiMantri)
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Tersimpan di server pusat SiMantri tanpa ketergantungan Google/FCM. Aplikasi Android membaca pengaturan ini untuk menjadwalkan alarm lokal otomatis.
            </p>
          </div>

          <div className="space-y-4 text-sm">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={draftPrefs.morningRecapEnabled}
                onChange={(e) =>
                  setDraftPrefs((p) => ({ ...p, morningRecapEnabled: e.target.checked }))
                }
                className="mt-1 rounded border-slate-300"
              />
              <div>
                <div className="font-medium text-slate-900">Rekap Jadwal Pagi Harian</div>
                <div className="text-xs text-slate-500">
                  Kirim ringkasan blok mengajar hari itu setiap pagi.
                </div>
              </div>
            </label>

            {draftPrefs.morningRecapEnabled && (
              <div className="pl-7">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Waktu Rekap Pagi (WIB)
                </label>
                <input
                  type="time"
                  value={draftPrefs.morningRecapTime}
                  onChange={(e) =>
                    setDraftPrefs((p) => ({ ...p, morningRecapTime: e.target.value }))
                  }
                  className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Ingatkan Sebelum Masuk Kelas
              </label>
              <div className="flex gap-2">
                {([5, 10, 15] as Array<5 | 10 | 15>).map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => setDraftPrefs((p) => ({ ...p, leadMinutes: mins }))}
                    className={`px-3.5 py-2 text-xs font-medium rounded-lg border tabular-nums ${
                      draftPrefs.leadMinutes === mins
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {mins} Menit Sebelum
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={draftPrefs.piketReminderEnabled}
                onChange={(e) =>
                  setDraftPrefs((p) => ({ ...p, piketReminderEnabled: e.target.checked }))
                }
                className="mt-1 rounded border-slate-300"
              />
              <div>
                <div className="font-medium text-slate-900">Pengingat Tugas Guru Piket</div>
                <div className="text-xs text-slate-500">
                  Aktifkan pengingat saat terjadwal sebagai Guru Piket Harian.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={draftPrefs.sapaReminderEnabled}
                onChange={(e) =>
                  setDraftPrefs((p) => ({ ...p, sapaReminderEnabled: e.target.checked }))
                }
                className="mt-1 rounded border-slate-300"
              />
              <div>
                <div className="font-medium text-slate-900">Pengingat Tugas Piket SAPA</div>
                <div className="text-xs text-slate-500">
                  Aktifkan pengingat Salam Pagi (07:00 WIB) saat bertugas.
                </div>
              </div>
            </label>
          </div>

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button
              type="submit"
              disabled={savingPrefs}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {savingPrefs ? 'Menyimpan...' : 'Simpan Preferensi Pengingat'}
            </button>
          </div>
        </form>
      )}

      {/* In-App Notification Inbox */}
      <div className="border-t border-slate-200 pt-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Bell className="w-4 h-4 text-slate-700" />
            Kotak Masuk Notifikasi Jadwal
            {unreadCount > 0 && (
              <span className="text-[11px] font-semibold bg-rose-600 text-white px-1.5 py-0.5 rounded tabular-nums">
                {unreadCount} baru
              </span>
            )}
          </h4>
          <div className="flex items-center gap-3">
            {unreadCount > 0 && (
              <button
                type="button"
                disabled={busyNotif}
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:text-indigo-900 disabled:opacity-50"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Tandai Semua Dibaca
              </button>
            )}
            <span className="text-xs text-slate-400 tabular-nums">
              Versi Aktif: v{config.scheduleVersion}
            </span>
          </div>
        </div>

        {myNotifications.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 border border-dashed border-slate-200 rounded-lg text-center">
            Belum ada pembaruan jadwal yang diterbitkan.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
            {myNotifications.slice(0, 8).map((n) => {
              const isRead = Boolean(n.readByUserIds?.includes(teacherId));
              return (
                <div
                  key={n.id}
                  className={`px-4 py-3 text-xs flex items-start justify-between gap-3 ${
                    isRead ? 'bg-white' : 'bg-indigo-50/40'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {!isRead && <span className="w-2 h-2 rounded-full bg-indigo-600 shrink-0" />}
                      <span className="font-semibold text-slate-900">{n.title}</span>
                      <span className="text-slate-400 tabular-nums shrink-0">v{n.scheduleVersion}</span>
                    </div>
                    <p className="text-slate-600 mt-0.5">{n.message}</p>
                  </div>
                  {!isRead && (
                    <button
                      type="button"
                      disabled={busyNotif}
                      onClick={() => handleMarkRead(n.id)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-white text-slate-600 hover:text-slate-900 shrink-0"
                    >
                      <Check className="w-3 h-3" />
                      Dibaca
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
