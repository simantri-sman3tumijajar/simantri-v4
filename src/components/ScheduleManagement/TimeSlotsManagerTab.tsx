import React, { useMemo, useState } from 'react';
import {
  Clock,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  Save,
  X,
  Check,
  AlertCircle,
} from 'lucide-react';
import {
  DAY_LABELS,
  DAY_LIST,
  DayOfWeek,
  SLOT_TYPE_LABELS,
  ScheduleSlotType,
  ScheduleTimeSlot,
  parseTimeToMinutes,
  sanitizeId,
} from '../../types/schedule';
import {
  applyDefaultSman3Template,
  deleteTimeSlot,
  reorderTimeSlotsBatch,
  saveTimeSlot,
} from '../../services/scheduleApiService';

interface TimeSlotsManagerTabProps {
  configId: string;
  timeSlots: ScheduleTimeSlot[];
  disabled?: boolean;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}

const SLOT_TYPES: ScheduleSlotType[] = [
  'PEMBIASAAN',
  'KBM',
  'ISTIRAHAT',
  'IBADAH',
  'PENDALAMAN',
  'EKSTRAKURIKULER',
];

const SLOT_TYPE_STYLES: Record<ScheduleSlotType, string> = {
  PEMBIASAAN: 'text-amber-700 bg-amber-50 border-amber-200',
  KBM: 'text-slate-700 bg-slate-100 border-slate-200',
  ISTIRAHAT: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  IBADAH: 'text-teal-700 bg-teal-50 border-teal-200',
  PENDALAMAN: 'text-indigo-700 bg-indigo-50 border-indigo-200',
  EKSTRAKURIKULER: 'text-violet-700 bg-violet-50 border-violet-200',
};

function validateTime(t: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
}

export const TimeSlotsManagerTab: React.FC<TimeSlotsManagerTabProps> = ({
  configId,
  timeSlots,
  disabled,
  onNotify,
}) => {
  const [activeDay, setActiveDay] = useState<DayOfWeek>(1);
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const [form, setForm] = useState<{
    periodNumber: string;
    startTime: string;
    endTime: string;
    slotType: ScheduleSlotType;
    label: string;
  }>({
    periodNumber: '',
    startTime: '07:45',
    endTime: '08:20',
    slotType: 'KBM',
    label: 'KBM Jam ke-',
  });

  const daySlots = useMemo(
    () =>
      timeSlots
        .filter((s) => s.dayOfWeek === activeDay)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.startTime.localeCompare(b.startTime)),
    [timeSlots, activeDay]
  );

  const dayCounts = useMemo(() => {
    const map: Record<DayOfWeek, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    timeSlots.forEach((s) => {
      map[s.dayOfWeek] = (map[s.dayOfWeek] || 0) + 1;
    });
    return map;
  }, [timeSlots]);

  const startAdd = () => {
    const last = daySlots[daySlots.length - 1];
    const nextPeriod =
      daySlots.reduce((max, s) => (s.periodNumber !== null && s.periodNumber > max ? s.periodNumber : max), 0) + 1;
    setEditingId(null);
    setForm({
      periodNumber: String(nextPeriod),
      startTime: last ? last.endTime : '07:00',
      endTime: last ? last.endTime : '07:35',
      slotType: 'KBM',
      label: `KBM Jam ke-${nextPeriod}`,
    });
    setShowAdd(true);
  };

  const startEdit = (slot: ScheduleTimeSlot) => {
    setShowAdd(false);
    setEditingId(slot.id);
    setForm({
      periodNumber: slot.periodNumber === null ? '' : String(slot.periodNumber),
      startTime: slot.startTime,
      endTime: slot.endTime,
      slotType: slot.slotType,
      label: slot.label,
    });
  };

  const handleSaveSlot = async () => {
    if (!validateTime(form.startTime) || !validateTime(form.endTime)) {
      onNotify('error', 'Format jam harus HH:mm (contoh: 07:45).');
      return;
    }
    if (form.startTime >= form.endTime) {
      onNotify('error', 'Waktu selesai harus lebih akhir dari waktu mulai.');
      return;
    }
    if (!form.label.trim()) {
      onNotify('error', 'Label slot waktu wajib diisi.');
      return;
    }
    const parsedPeriod = form.periodNumber.trim() === '' ? null : Number(form.periodNumber);
    if (parsedPeriod !== null && (Number.isNaN(parsedPeriod) || parsedPeriod < 0 || parsedPeriod > 20)) {
      onNotify('error', 'Nomor jam ke harus 0–20 atau dikosongkan untuk istirahat.');
      return;
    }

    setBusy(true);
    try {
      const existing = editingId ? daySlots.find((s) => s.id === editingId) : null;
      const sortOrder = existing ? existing.sortOrder : daySlots.length + 1;
      const slotId =
        existing?.id || sanitizeId(`${configId}_d${activeDay}_s${Date.now().toString(36)}`);
      await saveTimeSlot({
        id: slotId,
        slotId,
        configId,
        dayOfWeek: activeDay,
        dayName: DAY_LABELS[activeDay],
        periodNumber: parsedPeriod,
        hasPeriodNumber: parsedPeriod !== null,
        sortOrder,
        orderIndex: sortOrder,
        startTime: form.startTime,
        endTime: form.endTime,
        startMinutes: parseTimeToMinutes(form.startTime),
        endMinutes: parseTimeToMinutes(form.endTime),
        slotType: form.slotType,
        label: form.label.trim(),
        isTeachingSlot: form.slotType === 'KBM' || form.slotType === 'PENDALAMAN',
      });
      setEditingId(null);
      setShowAdd(false);
      onNotify('success', `Slot waktu hari ${DAY_LABELS[activeDay]} berhasil disimpan ke server SiMantri.`);
    } catch (err: any) {
      onNotify('error', `Gagal menyimpan slot waktu: ${err?.message || 'Cek koneksi server.'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (slot: ScheduleTimeSlot) => {
    setBusy(true);
    try {
      await deleteTimeSlot(slot.id);
      onNotify('success', `Slot "${slot.label}" dihapus.`);
    } catch (err: any) {
      onNotify('error', `Gagal menghapus slot: ${err?.message || 'Cek izin akses.'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleMove = async (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= daySlots.length) return;
    const next = [...daySlots];
    const tmp = next[index];
    next[index] = next[targetIdx];
    next[targetIdx] = tmp;
    setBusy(true);
    try {
      await reorderTimeSlotsBatch(next);
      onNotify('success', 'Urutan slot diperbarui.');
    } catch (err: any) {
      onNotify('error', `Gagal mengurutkan slot: ${err?.message || 'Cek izin akses.'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleApplyTemplate = async () => {
    setBusy(true);
    setConfirmReset(false);
    try {
      await applyDefaultSman3Template(configId);
      onNotify(
        'success',
        'Template default SMAN 3 Tumijajar (Senin–Jumat, WIB) berhasil dimuat ke server SiMantri.'
      );
    } catch (err: any) {
      onNotify('error', `Gagal memuat template: ${err?.message || 'Cek koneksi server.'}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-700" />
            Master Slot Waktu Dinamis (WIB / Asia/Jakarta)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Atur struktur jam pembiasaan, KBM, istirahat, ibadah, pendalaman, dan ekstrakurikuler per hari Senin–Jumat.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {confirmReset ? (
            <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg text-xs text-amber-900">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Ganti semua slot Senin–Jumat dengan default SMAN 3?</span>
              <button
                type="button"
                disabled={busy || disabled}
                onClick={handleApplyTemplate}
                className="px-2.5 py-1 rounded bg-amber-600 text-white font-medium hover:bg-amber-700 disabled:opacity-50"
              >
                Ya, Terapkan
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="px-2 py-1 rounded border border-amber-300 hover:bg-amber-100"
              >
                Batal
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy || disabled}
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Muat Template Default SMAN 3 Tumijajar
            </button>
          )}

          <button
            type="button"
            disabled={busy || disabled}
            onClick={startAdd}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            Tambah Slot {DAY_LABELS[activeDay]}
          </button>
        </div>
      </div>

      {/* Day Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {DAY_LIST.map((day) => {
          const active = day === activeDay;
          return (
            <button
              key={day}
              type="button"
              onClick={() => {
                setActiveDay(day);
                setEditingId(null);
                setShowAdd(false);
              }}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
                active
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {DAY_LABELS[day]}
              <span className="ml-2 text-xs tabular-nums text-slate-400">{dayCounts[day]}</span>
            </button>
          );
        })}
      </div>

      {/* Add Form */}
      {showAdd && (
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            Slot Baru — Hari {DAY_LABELS[activeDay]}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Jam Ke (kosong=istirahat)</label>
              <input
                type="number"
                min={0}
                max={20}
                value={form.periodNumber}
                onChange={(e) => setForm((f) => ({ ...f, periodNumber: e.target.value }))}
                placeholder="mis. 1"
                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Mulai (WIB)</label>
              <input
                type="time"
                value={form.startTime}
                onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))}
                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Selesai (WIB)</label>
              <input
                type="time"
                value={form.endTime}
                onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))}
                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Tipe Slot</label>
              <select
                value={form.slotType}
                onChange={(e) => setForm((f) => ({ ...f, slotType: e.target.value as ScheduleSlotType }))}
                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
              >
                {SLOT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {SLOT_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-600 mb-1">Label Slot</label>
              <input
                type="text"
                value={form.label}
                onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))}
                placeholder="Contoh: KBM Jam ke-1 / SAPA / SHOLAT JUM'AT"
                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={busy || disabled}
              onClick={handleSaveSlot}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              Simpan Slot
            </button>
          </div>
        </div>
      )}

      {/* Slots Table */}
      <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 text-xs uppercase tracking-wider border-b border-slate-200">
            <tr>
              <th className="py-2.5 px-3 w-12 text-center">Urut</th>
              <th className="py-2.5 px-3 w-20 text-center">Jam Ke</th>
              <th className="py-2.5 px-3 w-36">Waktu (WIB)</th>
              <th className="py-2.5 px-3 w-36">Jenis</th>
              <th className="py-2.5 px-3">Label</th>
              <th className="py-2.5 px-3 w-36 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {daySlots.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 px-4 text-center text-slate-500 text-sm">
                  Belum ada slot waktu untuk hari {DAY_LABELS[activeDay]}. Klik{' '}
                  <strong className="text-slate-700">Muat Template Default SMAN 3 Tumijajar</strong> atau tambah manual.
                </td>
              </tr>
            ) : (
              daySlots.map((slot, idx) => {
                const isEditing = editingId === slot.id;
                if (isEditing) {
                  return (
                    <tr key={slot.id} className="bg-indigo-50/40">
                      <td className="py-2 px-3 text-center text-xs text-slate-500 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min={0}
                          max={20}
                          value={form.periodNumber}
                          onChange={(e) => setForm((f) => ({ ...f, periodNumber: e.target.value }))}
                          className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded tabular-nums text-center"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <div className="flex items-center gap-1">
                          <input
                            type="time"
                            value={form.startTime}
                            onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))}
                            className="px-1.5 py-1 text-xs bg-white border border-slate-300 rounded tabular-nums"
                          />
                          <span className="text-slate-400">–</span>
                          <input
                            type="time"
                            value={form.endTime}
                            onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))}
                            className="px-1.5 py-1 text-xs bg-white border border-slate-300 rounded tabular-nums"
                          />
                        </div>
                      </td>
                      <td className="py-2 px-2">
                        <select
                          value={form.slotType}
                          onChange={(e) =>
                            setForm((f) => ({ ...f, slotType: e.target.value as ScheduleSlotType }))
                          }
                          className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                        >
                          {SLOT_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {SLOT_TYPE_LABELS[t]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="text"
                          value={form.label}
                          onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))}
                          className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                        />
                      </td>
                      <td className="py-2 px-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={handleSaveSlot}
                            className="p-1.5 rounded bg-slate-900 text-white hover:bg-slate-800"
                            title="Simpan"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="p-1.5 rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                            title="Batal"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr key={slot.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 text-center text-xs text-slate-400 tabular-nums">
                      {idx + 1}
                    </td>
                    <td className="py-2.5 px-3 text-center font-medium text-slate-800 tabular-nums">
                      {slot.periodNumber !== null ? slot.periodNumber : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 tabular-nums whitespace-nowrap">
                      {slot.startTime}–{slot.endTime}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-block px-2 py-0.5 text-[11px] font-medium border rounded ${SLOT_TYPE_STYLES[slot.slotType]}`}
                      >
                        {SLOT_TYPE_LABELS[slot.slotType]}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-900 font-medium">{slot.label}</td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={busy || disabled || idx === 0}
                          onClick={() => handleMove(idx, -1)}
                          className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30"
                          title="Naikkan"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy || disabled || idx === daySlots.length - 1}
                          onClick={() => handleMove(idx, 1)}
                          className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30"
                          title="Turunkan"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy || disabled}
                          onClick={() => startEdit(slot)}
                          className="px-2 py-1 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded disabled:opacity-40"
                        >
                          Ubah
                        </button>
                        <button
                          type="button"
                          disabled={busy || disabled}
                          onClick={() => handleDelete(slot)}
                          className="p-1 rounded text-rose-500 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-40"
                          title="Hapus"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
