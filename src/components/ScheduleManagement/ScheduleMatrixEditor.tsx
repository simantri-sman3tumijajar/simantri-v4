import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Filter,
  Grid3X3,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  DAY_LABELS,
  DAY_LIST,
  DayOfWeek,
  ScheduleAssignment,
  ScheduleEntry,
  ScheduleTeacherCode,
  ScheduleTimeSlot,
  buildDisplayCode,
  detectScheduleConflicts,
} from '../../types/schedule';
import { saveScheduleEntriesBatch } from '../../services/scheduleFirestoreService';
import { ClassItem } from '../../types';

interface ScheduleMatrixEditorProps {
  configId: string;
  timeSlots: ScheduleTimeSlot[];
  teacherCodes: ScheduleTeacherCode[];
  entries: ScheduleEntry[];
  classes: ClassItem[];
  disabled?: boolean;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}

interface EditingCell {
  day: DayOfWeek;
  slot: ScheduleTimeSlot;
  cls: ClassItem;
}

export const ScheduleMatrixEditor: React.FC<ScheduleMatrixEditorProps> = ({
  configId,
  timeSlots,
  teacherCodes,
  entries,
  classes,
  disabled,
  onNotify,
}) => {
  const [viewMode, setViewMode] = useState<'DAY' | 'FULL'>('DAY');
  const [activeDay, setActiveDay] = useState<DayOfWeek>(1);
  const [highlightTeacherId, setHighlightTeacherId] = useState<string>('');
  const [editingCell, setEditingCell] = useState<EditingCell | null>(null);
  const [codeSearch, setCodeSearch] = useState('');
  const [draftAssignments, setDraftAssignments] = useState<ScheduleAssignment[]>([]);
  const [overrideConflict, setOverrideConflict] = useState(false);
  const [busy, setBusy] = useState(false);

  const entryLookup = useMemo(() => {
    const map = new Map<string, ScheduleEntry>();
    entries.forEach((e) => map.set(`${e.dayOfWeek}__${e.timeSlotId}__${e.classId}`, e));
    return map;
  }, [entries]);

  const conflicts = useMemo(() => detectScheduleConflicts(entries), [entries]);

  const conflictCellMap = useMemo(() => {
    const map = new Map<string, { teacherNames: string[]; classes: string[]; overridden: boolean }>();
    for (const c of conflicts) {
      for (const e of c.entries) {
        const key = `${e.dayOfWeek}__${e.timeSlotId}__${e.classId}`;
        const prev = map.get(key);
        if (prev) {
          if (!prev.teacherNames.includes(c.teacherName)) prev.teacherNames.push(c.teacherName);
          c.classNames.forEach((cn) => {
            if (!prev.classes.includes(cn)) prev.classes.push(cn);
          });
          prev.overridden = prev.overridden && c.isOverridden;
        } else {
          map.set(key, {
            teacherNames: [c.teacherName],
            classes: [...c.classNames],
            overridden: c.isOverridden,
          });
        }
      }
    }
    return map;
  }, [conflicts]);

  const distinctTeachers = useMemo(() => {
    const seen = new Map<string, string>();
    teacherCodes.forEach((tc) => {
      if (!seen.has(tc.teacherId)) seen.set(tc.teacherId, tc.teacherName);
    });
    return Array.from(seen.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [teacherCodes]);

  const daysToRender: DayOfWeek[] = viewMode === 'FULL' ? DAY_LIST : [activeDay];

  const openCellEditor = (day: DayOfWeek, slot: ScheduleTimeSlot, cls: ClassItem) => {
    if (disabled) return;
    if (slot.slotType !== 'KBM' && slot.slotType !== 'PENDALAMAN') return;
    const existing = entryLookup.get(`${day}__${slot.id}__${cls.id}`);
    setEditingCell({ day, slot, cls });
    setDraftAssignments(existing ? existing.assignments.map((a) => ({ ...a })) : []);
    setOverrideConflict(Boolean(existing?.overrideConflict));
    setCodeSearch('');
  };

  const filteredCodes = useMemo(() => {
    const q = codeSearch.trim().toLowerCase();
    if (!q) return teacherCodes;
    return teacherCodes.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.teacherName.toLowerCase().includes(q) ||
        c.subjectName.toLowerCase().includes(q)
    );
  }, [teacherCodes, codeSearch]);

  const toggleDraftCode = (tc: ScheduleTeacherCode) => {
    const exists = draftAssignments.some((a) => a.teacherCodeId === tc.id);
    if (exists) {
      setDraftAssignments((prev) => prev.filter((a) => a.teacherCodeId !== tc.id));
    } else {
      setDraftAssignments((prev) => [
        ...prev,
        {
          teacherCodeId: tc.id,
          code: tc.code,
          teacherId: tc.teacherId,
          teacherName: tc.teacherName,
          subjectId: tc.subjectId,
          subjectName: tc.subjectName,
        },
      ]);
    }
  };

  // Detect live conflicts for current modal draft before saving
  const draftConflicts = useMemo(() => {
    if (!editingCell || draftAssignments.length === 0) return [];
    const found: Array<{ teacherName: string; otherClasses: string[] }> = [];
    for (const a of draftAssignments) {
      const others = entries
        .filter(
          (e) =>
            e.dayOfWeek === editingCell.day &&
            e.timeSlotId === editingCell.slot.id &&
            e.classId !== editingCell.cls.id &&
            e.assignments.some((x) => x.teacherId === a.teacherId)
        )
        .map((e) => e.className);
      if (others.length > 0) {
        found.push({ teacherName: a.teacherName, otherClasses: Array.from(new Set(others)) });
      }
    }
    return found;
  }, [editingCell, draftAssignments, entries]);

  const saveCell = async (copyToNext = false) => {
    if (!editingCell) return;
    if (draftConflicts.length > 0 && !overrideConflict) {
      onNotify(
        'error',
        'Terdeteksi bentrok jadwal guru! Centang "Izinkan Override Admin" jika memang disengaja.'
      );
      return;
    }

    const batchItems: Parameters<typeof saveScheduleEntriesBatch>[0] = [
      {
        configId,
        dayOfWeek: editingCell.day,
        timeSlotId: editingCell.slot.id,
        classId: editingCell.cls.id,
        className: editingCell.cls.nama,
        assignments: draftAssignments,
        overrideConflict: draftConflicts.length > 0 ? overrideConflict : false,
      },
    ];

    if (copyToNext) {
      const kbmSlots = timeSlots
        .filter((s) => s.dayOfWeek === editingCell.day && (s.slotType === 'KBM' || s.slotType === 'PENDALAMAN'))
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const curIdx = kbmSlots.findIndex((s) => s.id === editingCell.slot.id);
      const nextSlot = curIdx >= 0 ? kbmSlots[curIdx + 1] : null;
      if (nextSlot) {
        batchItems.push({
          configId,
          dayOfWeek: editingCell.day,
          timeSlotId: nextSlot.id,
          classId: editingCell.cls.id,
          className: editingCell.cls.nama,
          assignments: draftAssignments,
          overrideConflict,
        });
      }
    }

    setBusy(true);
    try {
      await saveScheduleEntriesBatch(batchItems);
      setEditingCell(null);
      onNotify(
        'success',
        copyToNext && batchItems.length > 1
          ? `Sel ${editingCell.cls.nama} disimpan & disalin ke jam berikutnya.`
          : `Sel ${editingCell.cls.nama} berhasil disimpan.`
      );
    } catch (err: any) {
      onNotify('error', `Gagal menyimpan jadwal: ${err?.message || 'Cek izin akses.'}`);
    } finally {
      setBusy(false);
    }
  };

  const clearCell = async () => {
    if (!editingCell) return;
    setBusy(true);
    try {
      await saveScheduleEntriesBatch([
        {
          configId,
          dayOfWeek: editingCell.day,
          timeSlotId: editingCell.slot.id,
          classId: editingCell.cls.id,
          className: editingCell.cls.nama,
          assignments: [],
        },
      ]);
      setEditingCell(null);
      onNotify('success', `Sel ${editingCell.cls.nama} dikosongkan.`);
    } catch (err: any) {
      onNotify('error', `Gagal mengosongkan sel: ${err?.message || 'Cek izin akses.'}`);
    } finally {
      setBusy(false);
    }
  };

  const unoverriddenConflicts = conflicts.filter((c) => !c.isOverridden);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Grid3X3 className="w-4 h-4 text-slate-700" />
            Matriks Jadwal Pelajaran Interaktif
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Klik sel untuk mengisi kode guru (bisa multi-guru paralel, misal <code className="bg-slate-100 px-1 rounded">23/17a</code>). Bentrok guru otomatis ditandai merah.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-xs">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={highlightTeacherId}
              onChange={(e) => setHighlightTeacherId(e.target.value)}
              className="bg-transparent outline-none text-slate-700 max-w-[190px]"
            >
              <option value="">Sorot Semua Guru</option>
              {distinctTeachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden bg-white text-xs">
            <button
              type="button"
              onClick={() => setViewMode('DAY')}
              className={`px-3 py-1.5 font-medium ${
                viewMode === 'DAY' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              Per Hari
            </button>
            <button
              type="button"
              onClick={() => setViewMode('FULL')}
              className={`px-3 py-1.5 font-medium ${
                viewMode === 'FULL' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              Senin–Jumat Penuh
            </button>
          </div>
        </div>
      </div>

      {/* Conflict Alert Banner */}
      {unoverriddenConflicts.length > 0 && (
        <div className="flex items-start gap-2.5 bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-900">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">
              Terdeteksi {unoverriddenConflicts.length} bentrok jadwal guru aktif!
            </div>
            <ul className="mt-1 space-y-0.5 text-rose-800">
              {unoverriddenConflicts.slice(0, 4).map((c) => {
                const slot = timeSlots.find((s) => s.id === c.timeSlotId);
                return (
                  <li key={c.key}>
                    <strong>{c.teacherName}</strong> — {DAY_LABELS[c.dayOfWeek]}{' '}
                    {slot ? `(${slot.startTime}–${slot.endTime})` : ''}: terjadwal bersamaan di{' '}
                    <strong>{c.classNames.join(', ')}</strong>.
                  </li>
                );
              })}
              {unoverriddenConflicts.length > 4 && (
                <li>...dan {unoverriddenConflicts.length - 4} bentrok lainnya.</li>
              )}
            </ul>
          </div>
        </div>
      )}

      {/* Day Tabs (when in DAY mode) */}
      {viewMode === 'DAY' && (
        <div className="flex flex-wrap gap-1 border-b border-slate-200">
          {DAY_LIST.map((day) => (
            <button
              key={day}
              type="button"
              onClick={() => setActiveDay(day)}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                day === activeDay
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {DAY_LABELS[day]}
            </button>
          ))}
        </div>
      )}

      {/* Matrices */}
      <div className="space-y-6">
        {daysToRender.map((day) => {
          const daySlots = timeSlots
            .filter((s) => s.dayOfWeek === day)
            .sort((a, b) => a.sortOrder - b.sortOrder);

          return (
            <div key={day} className="space-y-2">
              {viewMode === 'FULL' && (
                <h4 className="text-sm font-semibold text-slate-800 uppercase tracking-wide">
                  {DAY_LABELS[day]}
                </h4>
              )}

              <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-slate-900 text-white">
                    <tr>
                      <th className="py-2 px-2 text-center w-10 sticky left-0 bg-slate-900 z-10 border-r border-slate-700">
                        Jam
                      </th>
                      <th className="py-2 px-2 text-center w-24 sticky left-10 bg-slate-900 z-10 border-r border-slate-700">
                        Waktu (WIB)
                      </th>
                      {classes.map((cls) => (
                        <th
                          key={cls.id}
                          className="py-2 px-1.5 text-center min-w-[66px] border-r border-slate-700 font-medium"
                        >
                          {cls.nama}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {daySlots.length === 0 ? (
                      <tr>
                        <td colSpan={classes.length + 2} className="py-8 text-center text-slate-500">
                          Slot waktu hari {DAY_LABELS[day]} belum diatur. Buka tab <strong>Master Slot Waktu</strong> terlebih dahulu.
                        </td>
                      </tr>
                    ) : (
                      daySlots.map((slot) => {
                        const isTeachable = slot.slotType === 'KBM' || slot.slotType === 'PENDALAMAN';
                        if (!isTeachable) {
                          return (
                            <tr key={slot.id} className="bg-slate-100/80 text-slate-600">
                              <td className="py-1.5 px-2 text-center tabular-nums sticky left-0 bg-slate-100 border-r border-slate-200 font-medium">
                                {slot.periodNumber !== null ? slot.periodNumber : '—'}
                              </td>
                              <td className="py-1.5 px-2 text-center tabular-nums whitespace-nowrap sticky left-10 bg-slate-100 border-r border-slate-200 text-[11px]">
                                {slot.startTime}–{slot.endTime}
                              </td>
                              <td
                                colSpan={Math.max(1, classes.length)}
                                className="py-1.5 px-3 text-center font-medium tracking-wide text-slate-700"
                              >
                                {slot.label}
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <tr key={slot.id} className="hover:bg-slate-50/40">
                            <td className="py-2 px-2 text-center font-semibold text-slate-800 tabular-nums sticky left-0 bg-white border-r border-slate-200">
                              {slot.periodNumber !== null ? slot.periodNumber : '—'}
                            </td>
                            <td className="py-2 px-2 text-center text-slate-500 tabular-nums whitespace-nowrap sticky left-10 bg-white border-r border-slate-200 text-[11px]">
                              {slot.startTime}–{slot.endTime}
                            </td>
                            {classes.map((cls) => {
                              const key = `${day}__${slot.id}__${cls.id}`;
                              const entry = entryLookup.get(key);
                              const conflictInfo = conflictCellMap.get(key);
                              const matchesHighlight =
                                !highlightTeacherId ||
                                entry?.assignments.some((a) => a.teacherId === highlightTeacherId);
                              const tooltip = entry
                                ? entry.assignments
                                    .map((a) => `${a.code}: ${a.teacherName} (${a.subjectName})`)
                                    .join('\n') +
                                  (conflictInfo
                                    ? `\n⚠ BENTROK: ${conflictInfo.teacherNames.join(', ')} di ${conflictInfo.classes.join(', ')}`
                                    : '')
                                : `${cls.nama} • ${DAY_LABELS[day]} ${slot.startTime}–${slot.endTime}`;

                              return (
                                <td
                                  key={cls.id}
                                  onClick={() => openCellEditor(day, slot, cls)}
                                  title={tooltip}
                                  className={`py-2 px-1 text-center border-r border-slate-100 transition-colors select-none ${
                                    disabled ? 'cursor-default' : 'cursor-pointer hover:bg-indigo-50'
                                  } ${
                                    conflictInfo && !conflictInfo.overridden
                                      ? 'bg-rose-50 ring-2 ring-inset ring-rose-500 text-rose-900 font-bold'
                                      : highlightTeacherId && entry && matchesHighlight
                                      ? 'bg-indigo-600 text-white font-bold'
                                      : highlightTeacherId && entry && !matchesHighlight
                                      ? 'opacity-25 text-slate-400'
                                      : entry
                                      ? 'text-slate-900 font-semibold'
                                      : 'text-slate-300'
                                  }`}
                                >
                                  {entry ? entry.displayCode : '·'}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </div>

      {/* Cell Editor Modal */}
      {editingCell && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">
                  Isi Jadwal — Kelas {editingCell.cls.nama}
                </h4>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {DAY_LABELS[editingCell.day]} •{' '}
                  {editingCell.slot.periodNumber !== null
                    ? `Jam ke-${editingCell.slot.periodNumber}`
                    : editingCell.slot.label}{' '}
                  ({editingCell.slot.startTime}–{editingCell.slot.endTime} WIB)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCell(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              {/* Selected Assignments */}
              <div>
                <div className="text-xs font-medium text-slate-600 mb-1.5">
                  Kode Terpilih ({draftAssignments.length}) — Tampilan:{' '}
                  <strong className="text-slate-900">
                    {draftAssignments.length > 0 ? buildDisplayCode(draftAssignments) : 'Kosong'}
                  </strong>
                </div>
                {draftAssignments.length === 0 ? (
                  <div className="text-xs text-slate-400 border border-dashed border-slate-300 rounded-lg py-3 text-center">
                    Belum ada guru dipilih. Pilih satu atau lebih kode di bawah (mendukung paralel / team teaching).
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {draftAssignments.map((a) => (
                      <div
                        key={a.teacherCodeId}
                        className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-bold text-slate-900 mr-2 tabular-nums">{a.code}</span>
                          <span className="font-medium text-slate-800">{a.teacherName}</span>
                          <span className="text-slate-500"> — {a.subjectName}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftAssignments((prev) =>
                              prev.filter((x) => x.teacherCodeId !== a.teacherCodeId)
                            )
                          }
                          className="text-rose-500 hover:text-rose-700 p-0.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Draft Conflict Warning */}
              {draftConflicts.length > 0 && (
                <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-900 space-y-2">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="w-4 h-4 text-rose-600" />
                    Bentrok Jadwal Terdeteksi!
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {draftConflicts.map((dc, i) => (
                      <li key={i}>
                        <strong>{dc.teacherName}</strong> sudah mengajar di{' '}
                        <strong>{dc.otherClasses.join(', ')}</strong> pada jam ini.
                      </li>
                    ))}
                  </ul>
                  <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={overrideConflict}
                      onChange={(e) => setOverrideConflict(e.target.checked)}
                      className="rounded border-rose-400"
                    />
                    <span className="font-medium">Izinkan Override Admin (gabung kelas / tim paralel)</span>
                  </label>
                </div>
              )}

              {/* Search & Picker */}
              <div className="space-y-2">
                <input
                  type="text"
                  autoFocus
                  value={codeSearch}
                  onChange={(e) => setCodeSearch(e.target.value)}
                  placeholder="Ketik kode (mis. 17a), nama guru, atau mapel..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
                <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                  {filteredCodes.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400">
                      {teacherCodes.length === 0
                        ? 'Tambahkan kode guru terlebih dahulu di tab Kode Guru & Beban Kerja.'
                        : 'Tidak ditemukan.'}
                    </div>
                  ) : (
                    filteredCodes.map((tc) => {
                      const selected = draftAssignments.some((a) => a.teacherCodeId === tc.id);
                      return (
                        <button
                          key={tc.id}
                          type="button"
                          onClick={() => toggleDraftCode(tc)}
                          className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between transition-colors ${
                            selected ? 'bg-indigo-50 text-indigo-950' : 'hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <div className="truncate">
                            <span className="inline-block w-10 font-bold tabular-nums">{tc.code}</span>
                            <span className="font-medium">{tc.teacherName}</span>
                            <span className="text-slate-500"> — {tc.subjectName}</span>
                          </div>
                          {selected ? (
                            <Check className="w-4 h-4 text-indigo-600 shrink-0" />
                          ) : (
                            <Plus className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={clearCell}
                className="px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-lg disabled:opacity-50"
              >
                Kosongkan Sel
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => saveCell(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Simpan & Salin ke Jam Berikutnya
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => saveCell(false)}
                  className="px-4 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Simpan
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
