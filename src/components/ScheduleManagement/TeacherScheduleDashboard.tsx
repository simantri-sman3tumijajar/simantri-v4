import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileDown,
  ShieldCheck,
} from 'lucide-react';
import {
  DAY_LABELS,
  DAY_LIST,
  DayOfWeek,
  ScheduleConfig,
  ScheduleEntry,
  ScheduleNotification,
  ScheduleSupportDuty,
  ScheduleTimeSlot,
  getCurrentWibParts,
  getSlotLiveStatus,
} from '../../types/schedule';
import {
  requestBrowserNotificationPermission,
  showBrowserTeachingNotification,
} from '../../services/scheduleFirestoreService';
import { exportTeacherSchedulePdf } from '../../utils/schedulePdfExport';

interface TeacherScheduleDashboardProps {
  config: ScheduleConfig;
  timeSlots: ScheduleTimeSlot[];
  entries: ScheduleEntry[];
  duties: ScheduleSupportDuty[];
  notifications: ScheduleNotification[];
  teacherId: string;
  teacherName: string;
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

export const TeacherScheduleDashboard: React.FC<TeacherScheduleDashboardProps> = ({
  config,
  timeSlots,
  entries,
  duties,
  notifications,
  teacherId,
  teacherName,
  onOpenAbsensiMapel,
}) => {
  const [now, setNow] = useState(() => new Date());
  const [viewMode, setViewMode] = useState<'TODAY' | 'WEEK'>('TODAY');
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.permission;
  });

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const wib = useMemo(() => getCurrentWibParts(now), [now]);
  const todayDay: DayOfWeek = wib.dayOfWeek >= 1 && wib.dayOfWeek <= 5 ? (wib.dayOfWeek as DayOfWeek) : 1;
  const isWeekend = wib.dayOfWeek > 5;

  const slotMap = useMemo(() => {
    const map = new Map<string, ScheduleTimeSlot>();
    timeSlots.forEach((s) => map.set(s.id, s));
    return map;
  }, [timeSlots]);

  const myEntries = useMemo(
    () => entries.filter((e) => e.assignments.some((a) => a.teacherId === teacherId)),
    [entries, teacherId]
  );

  const todayTeaching = useMemo(() => {
    if (isWeekend) return [];
    return myEntries
      .filter((e) => e.dayOfWeek === todayDay)
      .map((entry) => {
        const slot = slotMap.get(entry.timeSlotId);
        const myAssignments = entry.assignments.filter((a) => a.teacherId === teacherId);
        return slot ? { entry, slot, myAssignments, status: getSlotLiveStatus(slot, wib) } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a!.slot.sortOrder - b!.slot.sortOrder) as Array<{
      entry: ScheduleEntry;
      slot: ScheduleTimeSlot;
      myAssignments: ScheduleEntry['assignments'];
      status: 'UPCOMING' | 'ONGOING' | 'DONE';
    }>;
  }, [myEntries, todayDay, isWeekend, slotMap, teacherId, wib]);

  const todayDuties = useMemo(() => {
    if (isWeekend) return [];
    return duties.filter((d) => d.dayOfWeek === todayDay && d.memberIds.includes(teacherId));
  }, [duties, todayDay, isWeekend, teacherId]);

  const totalWeeklyJp = useMemo(() => {
    return myEntries.filter((e) => {
      const slot = slotMap.get(e.timeSlotId);
      return slot && (slot.slotType === 'KBM' || slot.slotType === 'PENDALAMAN');
    }).length;
  }, [myEntries, slotMap]);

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

  const handleEnableBrowserNotif = async () => {
    const res = await requestBrowserNotificationPermission();
    setNotifPermission(res);
    if (res === 'granted') {
      showBrowserTeachingNotification(
        'Notifikasi Mengajar Aktif',
        `Pengingat jadwal untuk ${teacherName} telah diaktifkan di browser ini.`
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Live WIB Header Strip */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
            Jadwal Mengajar Saya • WIB (Asia/Jakarta)
          </p>
          <h3 className="text-xl font-semibold text-slate-900 mt-1">{teacherName}</h3>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 mt-1.5">
            <span>{wib.dateLabel}</span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {wib.timeStr} WIB
            </span>
            <span className="tabular-nums">Total Beban: <strong>{totalWeeklyJp} JP/minggu</strong></span>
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
              Aktifkan Notifikasi Browser
            </button>
          ) : notifPermission === 'granted' ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Notifikasi Aktif
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-slate-400 border border-slate-200 rounded-lg">
              <BellOff className="w-3.5 h-3.5" />
              Notifikasi Tidak Didukung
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
      <div className="flex items-center gap-1 border-b border-slate-200">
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
          <span className="ml-1 text-xs tabular-nums text-slate-400">{todayTeaching.length}</span>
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
          Mingguan (Senin–Jumat)
          <span className="ml-1 text-xs tabular-nums text-slate-400">{totalWeeklyJp}</span>
        </button>
      </div>

      {/* TODAY VIEW */}
      {viewMode === 'TODAY' && (
        <div className="space-y-2.5">
          {isWeekend ? (
            <div className="py-12 text-center border border-dashed border-slate-300 rounded-lg text-slate-500 text-sm">
              Hari ini akhir pekan — tidak ada jadwal KBM reguler. Lihat tab <strong>Mingguan</strong> untuk memeriksa jadwal pekan depan.
            </div>
          ) : todayTeaching.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-slate-300 rounded-lg text-slate-500 text-sm">
              Tidak ada jam mengajar terjadwal hari {DAY_LABELS[todayDay]}.
            </div>
          ) : (
            todayTeaching.map(({ entry, slot, myAssignments, status }) => {
              const firstAssign = myAssignments[0];
              const isOngoing = status === 'ONGOING';
              const isDone = status === 'DONE';
              return (
                <div
                  key={entry.id}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-4 py-3.5 rounded-lg border transition-colors ${
                    isOngoing
                      ? 'bg-emerald-50/70 border-emerald-300'
                      : isDone
                      ? 'bg-slate-50/60 border-slate-200 opacity-75'
                      : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="flex items-start gap-4">
                    <div className="min-w-[96px] tabular-nums">
                      <div className="text-sm font-semibold text-slate-900">
                        {slot.startTime}–{slot.endTime}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {slot.periodNumber !== null ? `Jam ke-${slot.periodNumber}` : slot.label}
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          Kelas {entry.className}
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
                        {myAssignments.map((a) => `${a.code} — ${a.subjectName}`).join(' / ')}
                      </div>
                    </div>
                  </div>

                  {firstAssign && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenAbsensiMapel({
                          classId: entry.classId,
                          className: entry.className,
                          subjectId: firstAssign.subjectId,
                          subjectName: firstAssign.subjectName,
                          periodNumber: slot.periodNumber !== null ? String(slot.periodNumber) : '',
                          dayLabel: DAY_LABELS[todayDay],
                          startTime: slot.startTime,
                          endTime: slot.endTime,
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
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* WEEKLY VIEW */}
      {viewMode === 'WEEK' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
          {DAY_LIST.map((day) => {
            const list = myEntries
              .filter((e) => e.dayOfWeek === day)
              .map((entry) => ({ entry, slot: slotMap.get(entry.timeSlotId) }))
              .filter((x): x is { entry: ScheduleEntry; slot: ScheduleTimeSlot } => Boolean(x.slot))
              .sort((a, b) => a.slot.sortOrder - b.slot.sortOrder);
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
                    isToday ? 'bg-slate-900 text-white' : 'bg-slate-50 text-slate-800 border-b border-slate-200'
                  }`}
                >
                  <span>{DAY_LABELS[day]}</span>
                  <span className="tabular-nums opacity-75">{list.length} JP</span>
                </div>

                <div className="p-3 space-y-2">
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
                    list.map(({ entry, slot }) => {
                      const myA = entry.assignments.filter((a) => a.teacherId === teacherId);
                      return (
                        <div
                          key={entry.id}
                          className="border-b border-slate-100 last:border-b-0 pb-2 last:pb-0"
                        >
                          <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                            <span>
                              {slot.periodNumber !== null ? `Jam ${slot.periodNumber}` : slot.label}
                            </span>
                            <span>
                              {slot.startTime}–{slot.endTime}
                            </span>
                          </div>
                          <div className="text-xs font-semibold text-slate-900 mt-0.5">
                            {entry.className}
                          </div>
                          <div className="text-[11px] text-slate-600 truncate">
                            {myA.map((a) => `${a.code} • ${a.subjectName}`).join(', ')}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Recent Schedule Notifications */}
      <div className="border-t border-slate-200 pt-5 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Bell className="w-4 h-4 text-slate-700" />
            Notifikasi Perubahan Jadwal
          </h4>
          <span className="text-xs text-slate-400 tabular-nums">
            Versi Aktif: v{config.scheduleVersion}
          </span>
        </div>

        {myNotifications.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 border border-dashed border-slate-200 rounded-lg text-center">
            Belum ada pembaruan jadwal yang diterbitkan.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
            {myNotifications.slice(0, 6).map((n) => (
              <div key={n.id} className="px-4 py-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{n.title}</span>
                  <span className="text-slate-400 tabular-nums shrink-0">v{n.scheduleVersion}</span>
                </div>
                <p className="text-slate-600 mt-0.5">{n.message}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
