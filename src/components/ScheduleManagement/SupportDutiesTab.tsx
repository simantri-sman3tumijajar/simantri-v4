import React, { useEffect, useState } from 'react';
import { ShieldCheck, Save, Sparkles, X, Plus, Users } from 'lucide-react';
import {
  DAY_LABELS,
  DAY_LIST,
  DayOfWeek,
  DEFAULT_PEMBUDI_PROGRAMS,
  PembudiPrograms,
  ScheduleConfig,
  ScheduleSupportDuty,
  SupportDutyType,
} from '../../types/schedule';
import { saveScheduleConfigMeta, saveSupportDuty } from '../../services/scheduleApiService';
import { ClassItem, Teacher } from '../../types';

interface SupportDutiesTabProps {
  config: ScheduleConfig;
  duties: ScheduleSupportDuty[];
  teachers: Teacher[];
  classes: ClassItem[];
  onSaveClass: (cls: ClassItem) => Promise<boolean>;
  disabled?: boolean;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}

export const SupportDutiesTab: React.FC<SupportDutiesTabProps> = ({
  config,
  duties,
  teachers,
  classes,
  onSaveClass,
  disabled,
  onNotify,
}) => {
  const [busy, setBusy] = useState(false);
  const [academicYear, setAcademicYear] = useState(config.academicYear);
  const [semester, setSemester] = useState<'Ganjil' | 'Genap'>(config.semester);
  const [schoolName, setSchoolName] = useState(config.schoolName || 'SMA Negeri 3 Tumijajar');
  const [effectiveDate, setEffectiveDate] = useState(
    config.effectiveDate || new Date().toISOString().slice(0, 10)
  );
  const [targetJpPerClass, setTargetJpPerClass] = useState(String(config.targetJpPerClass || 47));
  const [principalName, setPrincipalName] = useState(config.principalName || '');
  const [principalNip, setPrincipalNip] = useState(config.principalNip || '');
  const [pembudi, setPembudi] = useState<PembudiPrograms>(
    config.pembudiPrograms || DEFAULT_PEMBUDI_PROGRAMS
  );

  // Picker state for adding teachers to Guru Piket / Piket SAPA
  const [pickTarget, setPickTarget] = useState<{ day: DayOfWeek; type: SupportDutyType } | null>(null);
  const [pickTeacherId, setPickTeacherId] = useState('');

  useEffect(() => {
    setAcademicYear(config.academicYear);
    setSemester(config.semester);
    setSchoolName(config.schoolName || 'SMA Negeri 3 Tumijajar');
    setEffectiveDate(config.effectiveDate || new Date().toISOString().slice(0, 10));
    setTargetJpPerClass(String(config.targetJpPerClass || 47));
    setPrincipalName(config.principalName || '');
    setPrincipalNip(config.principalNip || '');
    setPembudi(config.pembudiPrograms || DEFAULT_PEMBUDI_PROGRAMS);
  }, [config]);

  const getDutyMembers = (day: DayOfWeek, type: SupportDutyType) =>
    duties.find((d) => d.dayOfWeek === day && d.dutyType === type)?.members || [];

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await saveScheduleConfigMeta(config.id, {
        academicYear: academicYear.trim(),
        semester,
        isActive: config.isActive,
        targetJpPerClass: Math.max(1, Math.min(80, Number(targetJpPerClass) || 47)),
        effectiveDate,
        principalName: principalName.trim(),
        principalNip: principalNip.trim(),
        schoolName: schoolName.trim() || 'SMA Negeri 3 Tumijajar',
        pembudiPrograms: pembudi,
        scheduleVersion: config.scheduleVersion,
      });
      onNotify('success', 'Metadata jadwal & Program Pembudi berhasil disimpan.');
    } catch (err: any) {
      onNotify('error', `Gagal menyimpan metadata: ${err?.message || 'Cek izin akses.'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleAddDutyMember = async (day: DayOfWeek, type: SupportDutyType, teacherId: string) => {
    const teacher = teachers.find((t) => t.id === teacherId);
    if (!teacher) return;
    const current = getDutyMembers(day, type);
    if (current.some((m) => m.teacherId === teacher.id)) {
      onNotify('info', `${teacher.nama} sudah ada di daftar.`);
      return;
    }
    setBusy(true);
    try {
      await saveSupportDuty(config.id, day, type, [
        ...current,
        { teacherId: teacher.id, teacherName: teacher.nama },
      ]);
      setPickTeacherId('');
      setPickTarget(null);
      onNotify('success', `${teacher.nama} ditambahkan ke tugas hari ${DAY_LABELS[day]}.`);
    } catch (err: any) {
      onNotify('error', `Gagal menambahkan guru piket: ${err?.message || 'Cek izin akses.'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveDutyMember = async (day: DayOfWeek, type: SupportDutyType, teacherId: string) => {
    const next = getDutyMembers(day, type).filter((m) => m.teacherId !== teacherId);
    setBusy(true);
    try {
      await saveSupportDuty(config.id, day, type, next);
      onNotify('success', 'Petugas dihapus.');
    } catch (err: any) {
      onNotify('error', `Gagal menghapus petugas: ${err?.message || 'Cek izin akses.'}`);
    } finally {
      setBusy(false);
    }
  };

  const [savingClassId, setSavingClassId] = useState<string | null>(null);

  const handleWaliKelasChange = async (cls: ClassItem, waliKelas: string) => {
    setSavingClassId(cls.id);
    try {
      const ok = await onSaveClass({ ...cls, waliKelas });
      if (ok) {
        onNotify('success', `Wali Kelas ${cls.nama} diperbarui menjadi ${waliKelas || '—'}.`);
      } else {
        onNotify('error', `Gagal menyimpan Wali Kelas ${cls.nama}.`);
      }
    } catch (err: any) {
      onNotify('error', `Gagal menyimpan Wali Kelas: ${err?.message || 'Cek koneksi.'}`);
    } finally {
      setSavingClassId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Guru Piket & Piket SAPA */}
      <div className="space-y-3">
        <div className="border-b border-slate-200 pb-3">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-slate-700" />
            Jadwal Guru Piket Harian & Piket SAPA (Salam Pagi)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Daftar petugas akan langsung tampil di dashboard guru masing-masing serta di cetakan PDF resmi dan Aplikasi Android SiMantri.
          </p>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 w-28">Hari</th>
                <th className="py-2.5 px-3">Guru Piket Harian</th>
                <th className="py-2.5 px-3">Piket SAPA (Salam Pagi)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {DAY_LIST.map((day) => (
                <tr key={day} className="align-top">
                  <td className="py-3 px-3 font-semibold text-slate-800">{DAY_LABELS[day]}</td>
                  {(['GURU_PIKET', 'PIKET_SAPA'] as SupportDutyType[]).map((dutyType) => {
                    const members = getDutyMembers(day, dutyType);
                    const isPicking = pickTarget?.day === day && pickTarget?.type === dutyType;
                    return (
                      <td key={dutyType} className="py-3 px-3">
                        <div className="space-y-2">
                          {members.length === 0 ? (
                            <span className="text-xs text-slate-400">Belum ada petugas</span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {members.map((m) => (
                                <span
                                  key={m.teacherId}
                                  className="inline-flex items-center gap-1.5 px-2 py-1 text-xs bg-slate-100 text-slate-800 border border-slate-200 rounded-md"
                                >
                                  {m.teacherName}
                                  {!disabled && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleRemoveDutyMember(day, dutyType, m.teacherId)}
                                      className="text-slate-400 hover:text-rose-600"
                                      title="Hapus"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  )}
                                </span>
                              ))}
                            </div>
                          )}

                          {!disabled && (
                            isPicking ? (
                              <div className="flex items-center gap-1.5 max-w-sm">
                                <select
                                  value={pickTeacherId}
                                  onChange={(e) => setPickTeacherId(e.target.value)}
                                  className="flex-1 px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                                >
                                  <option value="">-- Pilih Guru --</option>
                                  {teachers.map((t) => (
                                    <option key={t.id} value={t.id}>
                                      {t.nama}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  disabled={busy || !pickTeacherId}
                                  onClick={() => handleAddDutyMember(day, dutyType, pickTeacherId)}
                                  className="px-2.5 py-1 text-xs rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
                                >
                                  Tambah
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPickTarget(null);
                                    setPickTeacherId('');
                                  }}
                                  className="p-1 text-slate-400 hover:text-slate-700"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  setPickTarget({ day, type: dutyType });
                                  setPickTeacherId('');
                                }}
                                className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:text-indigo-900"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                Tambah Petugas
                              </button>
                            )
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Wali Kelas per Rombel (Synced with SiMantri Master Classes) */}
      <div className="space-y-3 border-t border-slate-200 pt-6">
        <div>
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-700" />
            Penetapan Wali Kelas per Rombel
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Terhubung langsung dengan Master Kelas SiMantri dan otomatis tampil pada dokumen PDF resmi per kelas serta jadwal induk.
          </p>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 w-36">Rombel</th>
                <th className="py-2.5 px-3 w-24">Fase</th>
                <th className="py-2.5 px-3">Wali Kelas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {classes.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-6 text-center text-xs text-slate-400">
                    Belum ada data kelas di Master Data SiMantri.
                  </td>
                </tr>
              ) : (
                classes.map((cls) => (
                  <tr key={cls.id} className="hover:bg-slate-50/60">
                    <td className="py-2.5 px-3 font-semibold text-slate-900">{cls.nama}</td>
                    <td className="py-2.5 px-3 text-xs text-slate-500">{cls.fase}</td>
                    <td className="py-2 px-3">
                      <div className="flex items-center gap-2 max-w-md">
                        <select
                          value={cls.waliKelas || ''}
                          disabled={disabled || savingClassId === cls.id}
                          onChange={(e) => handleWaliKelasChange(cls, e.target.value)}
                          className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md disabled:bg-slate-50"
                        >
                          <option value="">— Belum Ditetapkan —</option>
                          {teachers.map((t) => (
                            <option key={t.id} value={t.nama}>
                              {t.nama}
                            </option>
                          ))}
                          {cls.waliKelas && !teachers.some((t) => t.nama === cls.waliKelas) && (
                            <option value={cls.waliKelas}>{cls.waliKelas}</option>
                          )}
                        </select>
                        {savingClassId === cls.id && (
                          <span className="text-[11px] text-slate-400">Menyimpan...</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Program Pembudi & Metadata Cetak */}
      <form onSubmit={handleSaveMeta} className="space-y-5 border-t border-slate-200 pt-6">
        <div>
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-slate-700" />
            Program Pembudi & Pengaturan Resmi Semester
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Pengaturan ini digunakan pada kop dokumen PDF resmi, tanda tangan Kepala Sekolah, dan target JP per rombel.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nama Satuan Pendidikan</label>
            <input
              type="text"
              value={schoolName}
              onChange={(e) => setSchoolName(e.target.value)}
              disabled={disabled}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg disabled:bg-slate-50"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tahun Ajaran</label>
              <input
                type="text"
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                disabled={disabled}
                placeholder="2026/2027"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg disabled:bg-slate-50 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Semester</label>
              <select
                value={semester}
                onChange={(e) => setSemester(e.target.value as 'Ganjil' | 'Genap')}
                disabled={disabled}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg disabled:bg-slate-50"
              >
                <option value="Ganjil">Ganjil</option>
                <option value="Genap">Genap</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Target JP / Kelas</label>
              <input
                type="number"
                min={1}
                max={80}
                value={targetJpPerClass}
                onChange={(e) => setTargetJpPerClass(e.target.value)}
                disabled={disabled}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg disabled:bg-slate-50 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tanggal Berlaku</label>
              <input
                type="date"
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
                disabled={disabled}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg disabled:bg-slate-50 tabular-nums"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nama Kepala Sekolah</label>
            <input
              type="text"
              value={principalName}
              onChange={(e) => setPrincipalName(e.target.value)}
              disabled={disabled}
              placeholder="Nama lengkap & gelar"
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">NIP Kepala Sekolah</label>
            <input
              type="text"
              value={principalNip}
              onChange={(e) => setPrincipalNip(e.target.value)}
              disabled={disabled}
              placeholder="19xxxxxxxx x x xxx"
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg disabled:bg-slate-50 tabular-nums"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pt-2">
          {DAY_LIST.map((d) => {
            const key = String(d) as '1' | '2' | '3' | '4' | '5';
            return (
              <div key={d}>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pembudi {DAY_LABELS[d]}
                </label>
                <input
                  type="text"
                  value={pembudi[key] || ''}
                  onChange={(e) => setPembudi((p) => ({ ...p, [key]: e.target.value }))}
                  disabled={disabled}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg disabled:bg-slate-50"
                />
              </div>
            );
          })}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Kegiatan Rutin Harian
            </label>
            <input
              type="text"
              value={pembudi.daily || ''}
              onChange={(e) => setPembudi((p) => ({ ...p, daily: e.target.value }))}
              disabled={disabled}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg disabled:bg-slate-50"
            />
          </div>
        </div>

        {!disabled && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              Simpan Metadata & Pembudi
            </button>
          </div>
        )}
      </form>
    </div>
  );
};
