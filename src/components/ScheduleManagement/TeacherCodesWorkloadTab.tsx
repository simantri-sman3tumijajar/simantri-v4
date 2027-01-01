import React, { useMemo, useState } from 'react';
import { Plus, Trash2, Save, Calculator, Search } from 'lucide-react';
import {
  ScheduleEntry,
  ScheduleTeacherCode,
  ScheduleTimeSlot,
  computeWorkloadSummary,
  sanitizeFirestoreId,
} from '../../types/schedule';
import { deleteTeacherCode, saveTeacherCode } from '../../services/scheduleFirestoreService';
import { ClassItem, SubjectItem, Teacher } from '../../types';

interface TeacherCodesWorkloadTabProps {
  configId: string;
  teacherCodes: ScheduleTeacherCode[];
  entries: ScheduleEntry[];
  timeSlots: ScheduleTimeSlot[];
  teachers: Teacher[];
  subjects: SubjectItem[];
  classes: ClassItem[];
  targetJpPerClass: number;
  disabled?: boolean;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}

export const TeacherCodesWorkloadTab: React.FC<TeacherCodesWorkloadTabProps> = ({
  configId,
  teacherCodes,
  entries,
  timeSlots,
  teachers,
  subjects,
  classes,
  targetJpPerClass,
  disabled,
  onNotify,
}) => {
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingCodeId, setEditingCodeId] = useState<string | null>(null);
  const [tmDraft, setTmDraft] = useState<Record<string, { tm: string; tb: string; note: string }>>({});

  const [form, setForm] = useState({
    baseNumber: '1',
    subCode: '',
    teacherId: '',
    subjectId: '',
    subjectName: '',
    tmHours: '0',
    tbHours: '0',
    tmNote: '',
  });

  const classNames = useMemo(() => classes.map((c) => c.nama), [classes]);

  const { teacherSummaries, classTotals, grandTotalJm } = useMemo(
    () => computeWorkloadSummary(teacherCodes, entries, timeSlots, classNames),
    [teacherCodes, entries, timeSlots, classNames]
  );

  const filteredSummaries = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return teacherSummaries;
    return teacherSummaries.filter(
      (ts) =>
        ts.teacherName.toLowerCase().includes(q) ||
        ts.rows.some(
          (r) =>
            r.codeItem.code.toLowerCase().includes(q) ||
            r.codeItem.subjectName.toLowerCase().includes(q)
        )
    );
  }, [teacherSummaries, search]);

  const suggestNextBaseNumber = () => {
    const maxNum = teacherCodes.reduce((m, c) => (c.baseNumber > m ? c.baseNumber : m), 0);
    return String(maxNum + 1);
  };

  const openAdd = () => {
    setEditingCodeId(null);
    setForm({
      baseNumber: suggestNextBaseNumber(),
      subCode: '',
      teacherId: teachers[0]?.id || '',
      subjectId: subjects[0]?.id || '',
      subjectName: subjects[0]?.nama || '',
      tmHours: '0',
      tbHours: '0',
      tmNote: '',
    });
    setShowAddForm(true);
  };

  const openEdit = (item: ScheduleTeacherCode) => {
    setEditingCodeId(item.id);
    setForm({
      baseNumber: String(item.baseNumber),
      subCode: item.subCode || '',
      teacherId: item.teacherId,
      subjectId: item.subjectId || '',
      subjectName: item.subjectName,
      tmHours: String(item.tmHours || 0),
      tbHours: String(item.tbHours || 0),
      tmNote: item.tmNote || '',
    });
    setShowAddForm(true);
  };

  const handleTeacherChange = (teacherId: string) => {
    const existingForTeacher = teacherCodes.find((c) => c.teacherId === teacherId);
    setForm((f) => ({
      ...f,
      teacherId,
      baseNumber: !editingCodeId && existingForTeacher ? String(existingForTeacher.baseNumber) : f.baseNumber,
    }));
  };

  const handleSubjectChange = (subjectId: string) => {
    const s = subjects.find((x) => x.id === subjectId);
    setForm((f) => ({
      ...f,
      subjectId,
      subjectName: s?.nama || f.subjectName,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const teacher = teachers.find((t) => t.id === form.teacherId);
    if (!teacher) {
      onNotify('error', 'Pilih guru terlebih dahulu.');
      return;
    }
    const baseNumber = Number(form.baseNumber);
    if (!baseNumber || baseNumber < 1) {
      onNotify('error', 'Nomor kode guru harus berupa angka positif (contoh: 1, 4, 17, 23).');
      return;
    }
    if (!form.subjectName.trim()) {
      onNotify('error', 'Nama mata pelajaran wajib diisi.');
      return;
    }
    const subCode = form.subCode.trim().toLowerCase().slice(0, 6);
    const fullCode = `${Math.round(baseNumber)}${subCode}`;

    // Check duplicate code within config
    const dup = teacherCodes.find(
      (c) => c.id !== editingCodeId && c.code.toLowerCase() === fullCode.toLowerCase()
    );
    if (dup) {
      onNotify('error', `Kode "${fullCode}" sudah digunakan oleh ${dup.teacherName} (${dup.subjectName}).`);
      return;
    }

    setBusy(true);
    try {
      const id =
        editingCodeId || sanitizeFirestoreId(`${configId}_code_${fullCode}_${Date.now().toString(36)}`);
      await saveTeacherCode({
        id,
        configId,
        baseNumber: Math.round(baseNumber),
        subCode,
        code: fullCode,
        teacherId: teacher.id,
        teacherName: teacher.nama,
        subjectId: form.subjectId,
        subjectName: form.subjectName.trim(),
        tmHours: Math.max(0, Number(form.tmHours) || 0),
        tbHours: Math.max(0, Number(form.tbHours) || 0),
        tmNote: form.tmNote.trim(),
      });
      setShowAddForm(false);
      setEditingCodeId(null);
      onNotify('success', `Kode guru ${fullCode} (${teacher.nama}) berhasil disimpan.`);
    } catch (err: any) {
      onNotify('error', `Gagal menyimpan kode guru: ${err?.message || 'Cek izin akses.'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveInlineTmTb = async (codeItem: ScheduleTeacherCode) => {
    const draft = tmDraft[codeItem.id];
    if (!draft) return;
    setBusy(true);
    try {
      await saveTeacherCode({
        id: codeItem.id,
        configId: codeItem.configId,
        baseNumber: codeItem.baseNumber,
        subCode: codeItem.subCode,
        code: codeItem.code,
        teacherId: codeItem.teacherId,
        teacherName: codeItem.teacherName,
        subjectId: codeItem.subjectId,
        subjectName: codeItem.subjectName,
        tmHours: Math.max(0, Number(draft.tm) || 0),
        tbHours: Math.max(0, Number(draft.tb) || 0),
        tmNote: draft.note.trim(),
      });
      setTmDraft((prev) => {
        const next = { ...prev };
        delete next[codeItem.id];
        return next;
      });
      onNotify('success', `TM/TB kode ${codeItem.code} diperbarui.`);
    } catch (err: any) {
      onNotify('error', `Gagal menyimpan TM/TB: ${err?.message || 'Cek izin akses.'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (item: ScheduleTeacherCode) => {
    setBusy(true);
    try {
      await deleteTeacherCode(item.id);
      onNotify('success', `Kode ${item.code} dihapus.`);
    } catch (err: any) {
      onNotify('error', `Gagal menghapus kode: ${err?.message || 'Cek izin akses.'}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Calculator className="w-4 h-4 text-slate-700" />
            Kode Guru & Rekap Beban Kerja Live (JM / TM / TB / JK)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Gunakan nomor kode (1, 4, 17, 23) dan sub-kode mapel (a, b, c). <strong>JM</strong> terhitung otomatis dari matriks jadwal; <strong>JK = JM + TM + TB</strong>.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari kode / guru / mapel..."
              className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg w-52"
            />
          </div>
          <button
            type="button"
            disabled={busy || disabled}
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            Tambah Kode Guru
          </button>
        </div>
      </div>

      {/* Add / Edit Form */}
      {showAddForm && (
        <form onSubmit={handleSubmit} className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            {editingCodeId ? 'Ubah Pemetaan Kode Guru' : 'Tambah Pemetaan Kode Guru & Mapel'}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Guru (Master GTK)</label>
              <select
                required
                value={form.teacherId}
                onChange={(e) => handleTeacherChange(e.target.value)}
                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
              >
                <option value="">-- Pilih Guru --</option>
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.nama}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-slate-600 mb-1">Nomor Kode</label>
                <input
                  type="number"
                  min={1}
                  max={999}
                  required
                  value={form.baseNumber}
                  onChange={(e) => setForm((f) => ({ ...f, baseNumber: e.target.value }))}
                  className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Sub-Kode (a/b/c)</label>
                <input
                  type="text"
                  maxLength={6}
                  value={form.subCode}
                  onChange={(e) => setForm((f) => ({ ...f, subCode: e.target.value.toLowerCase() }))}
                  placeholder="opsional"
                  className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Mata Pelajaran</label>
              <select
                value={form.subjectId}
                onChange={(e) => handleSubjectChange(e.target.value)}
                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
              >
                <option value="">-- Pilih / Ketik Manual --</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nama}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Nama Tampilan Mapel</label>
              <input
                type="text"
                required
                value={form.subjectName}
                onChange={(e) => setForm((f) => ({ ...f, subjectName: e.target.value }))}
                placeholder="mis. Matematika (Lanjut)"
                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">TM (Tugas Tambahan, JP)</label>
              <input
                type="number"
                min={0}
                max={60}
                step="0.5"
                value={form.tmHours}
                onChange={(e) => setForm((f) => ({ ...f, tmHours: e.target.value }))}
                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">TB (Tambahan Lain / Piket, JP)</label>
              <input
                type="number"
                min={0}
                max={60}
                step="0.5"
                value={form.tbHours}
                onChange={(e) => setForm((f) => ({ ...f, tbHours: e.target.value }))}
                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-600 mb-1">Keterangan TM (mis. Wali Kelas / Kepala Lab)</label>
              <input
                type="text"
                value={form.tmNote}
                onChange={(e) => setForm((f) => ({ ...f, tmNote: e.target.value }))}
                placeholder="Opsional"
                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowAddForm(false);
                setEditingCodeId(null);
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busy || disabled}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              Simpan Kode
            </button>
          </div>
        </form>
      )}

      {/* Workload Matrix Table */}
      <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
        <table className="w-full text-xs text-left border-collapse">
          <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider border-b border-slate-200">
            <tr>
              <th className="py-2.5 px-2.5 text-center w-14 sticky left-0 bg-slate-50 z-10 border-r border-slate-200">
                Kode
              </th>
              <th className="py-2.5 px-3 min-w-[210px] sticky left-14 bg-slate-50 z-10 border-r border-slate-200">
                Guru & Mata Pelajaran
              </th>
              {classNames.map((cn) => (
                <th key={cn} className="py-2.5 px-1.5 text-center min-w-[44px] border-r border-slate-100">
                  {cn}
                </th>
              ))}
              <th className="py-2.5 px-2 text-center w-12 bg-slate-100 font-semibold text-slate-800">JM</th>
              <th className="py-2.5 px-2 text-center w-16 bg-slate-100 font-semibold text-slate-800">TM</th>
              <th className="py-2.5 px-2 text-center w-16 bg-slate-100 font-semibold text-slate-800">TB</th>
              <th className="py-2.5 px-2 text-center w-12 bg-slate-900 text-white font-semibold">JK</th>
              <th className="py-2.5 px-2 text-right w-24">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredSummaries.length === 0 ? (
              <tr>
                <td colSpan={classNames.length + 7} className="py-10 text-center text-slate-500 text-sm">
                  {teacherCodes.length === 0
                    ? 'Belum ada kode guru yang didaftarkan. Klik "Tambah Kode Guru" untuk mulai memetakan guru dan mata pelajaran.'
                    : 'Tidak ada kode guru yang cocok dengan pencarian.'}
                </td>
              </tr>
            ) : (
              filteredSummaries.map((ts) => (
                <React.Fragment key={ts.teacherId}>
                  {ts.rows.map((r, idx) => {
                    const item = r.codeItem;
                    const draft = tmDraft[item.id];
                    const showTmTbInputs = draft !== undefined;
                    return (
                      <tr key={item.id} className="hover:bg-slate-50/80">
                        <td className="py-2 px-2.5 text-center font-bold text-slate-900 tabular-nums sticky left-0 bg-white border-r border-slate-200">
                          {item.code}
                        </td>
                        <td className="py-2 px-3 sticky left-14 bg-white border-r border-slate-200">
                          <div className="font-medium text-slate-900 leading-tight">{item.teacherName}</div>
                          <div className="text-[11px] text-slate-500">
                            {item.subjectName}
                            {item.tmNote ? ` • ${item.tmNote}` : ''}
                          </div>
                        </td>
                        {classNames.map((cn) => {
                          const val = r.perClass[cn];
                          return (
                            <td
                              key={cn}
                              className={`py-2 px-1.5 text-center tabular-nums border-r border-slate-100 ${
                                val ? 'font-semibold text-slate-900 bg-slate-50/50' : 'text-slate-300'
                              }`}
                            >
                              {val || ''}
                            </td>
                          );
                        })}
                        <td className="py-2 px-2 text-center font-semibold text-slate-800 bg-slate-50 tabular-nums">
                          {r.jm}
                        </td>
                        <td className="py-2 px-1 text-center bg-slate-50 tabular-nums">
                          {showTmTbInputs ? (
                            <input
                              type="number"
                              min={0}
                              max={60}
                              step="0.5"
                              value={draft.tm}
                              onChange={(e) =>
                                setTmDraft((p) => ({
                                  ...p,
                                  [item.id]: { ...draft, tm: e.target.value },
                                }))
                              }
                              className="w-12 px-1 py-0.5 text-center border border-slate-300 rounded bg-white"
                            />
                          ) : (
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() =>
                                setTmDraft((p) => ({
                                  ...p,
                                  [item.id]: {
                                    tm: String(item.tmHours || 0),
                                    tb: String(item.tbHours || 0),
                                    note: item.tmNote || '',
                                  },
                                }))
                              }
                              className="text-slate-700 hover:underline disabled:no-underline"
                              title="Klik untuk ubah TM/TB"
                            >
                              {item.tmHours || 0}
                            </button>
                          )}
                        </td>
                        <td className="py-2 px-1 text-center bg-slate-50 tabular-nums">
                          {showTmTbInputs ? (
                            <input
                              type="number"
                              min={0}
                              max={60}
                              step="0.5"
                              value={draft.tb}
                              onChange={(e) =>
                                setTmDraft((p) => ({
                                  ...p,
                                  [item.id]: { ...draft, tb: e.target.value },
                                }))
                              }
                              className="w-12 px-1 py-0.5 text-center border border-slate-300 rounded bg-white"
                            />
                          ) : (
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() =>
                                setTmDraft((p) => ({
                                  ...p,
                                  [item.id]: {
                                    tm: String(item.tmHours || 0),
                                    tb: String(item.tbHours || 0),
                                    note: item.tmNote || '',
                                  },
                                }))
                              }
                              className="text-slate-700 hover:underline disabled:no-underline"
                              title="Klik untuk ubah TM/TB"
                            >
                              {item.tbHours || 0}
                            </button>
                          )}
                        </td>
                        <td className="py-2 px-2 text-center font-bold text-slate-900 bg-slate-100 tabular-nums">
                          {idx === 0 ? ts.totalJk : <span className="text-slate-300">″</span>}
                        </td>
                        <td className="py-2 px-2 text-right whitespace-nowrap">
                          {showTmTbInputs ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSaveInlineTmTb(item)}
                              className="px-2 py-0.5 rounded bg-slate-900 text-white text-[11px] font-medium hover:bg-slate-800"
                            >
                              Simpan
                            </button>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={busy || disabled}
                                onClick={() => openEdit(item)}
                                className="px-1.5 py-0.5 text-[11px] text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded disabled:opacity-40"
                              >
                                Ubah
                              </button>
                              <button
                                type="button"
                                disabled={busy || disabled}
                                onClick={() => handleDelete(item)}
                                className="p-1 text-rose-500 hover:bg-rose-50 rounded disabled:opacity-40"
                                title="Hapus kode"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </React.Fragment>
              ))
            )}
          </tbody>
          <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-semibold text-slate-800">
            <tr>
              <td
                colSpan={2}
                className="py-2.5 px-3 sticky left-0 bg-slate-100 border-r border-slate-200"
              >
                TOTAL JP PER KELAS (Target: {targetJpPerClass} JP)
              </td>
              {classNames.map((cn) => {
                const total = classTotals[cn] || 0;
                const match = total === targetJpPerClass;
                const over = total > targetJpPerClass;
                return (
                  <td
                    key={cn}
                    title={`Target ${targetJpPerClass} JP — Saat ini ${total} JP`}
                    className={`py-2.5 px-1.5 text-center tabular-nums border-r border-slate-200 ${
                      total === 0
                        ? 'text-slate-400'
                        : match
                        ? 'text-emerald-700 bg-emerald-50'
                        : over
                        ? 'text-rose-700 bg-rose-50'
                        : 'text-amber-700 bg-amber-50'
                    }`}
                  >
                    {total}
                  </td>
                );
              })}
              <td className="py-2.5 px-2 text-center tabular-nums">{grandTotalJm}</td>
              <td colSpan={4} className="py-2.5 px-3 text-[11px] font-normal text-slate-500">
                Hijau = sesuai target • Kuning = kurang • Merah = melebihi
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
};
