import React, { useState } from 'react';
import { ShieldCheck, Power, RefreshCw, Lock, CheckCircle2, Info } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { isExamSupervisorModeActive, isUserAdminOrOperator } from '../types';

interface ExamModeMasterSwitchPanelProps {
  compact?: boolean;
}

/**
 * Panel Kontrol Khusus (Master Switch) Pengaturan Mode Ujian / Pengawas CBT.
 * HANYA dapat dilihat dan diakses oleh role Admin dan Operator.
 * Terpisah secara tegas dari Menu Operasional Pengawas Ujian.
 */
export const ExamModeMasterSwitchPanel: React.FC<ExamModeMasterSwitchPanelProps> = ({
  compact = false,
}) => {
  const { state, currentUser, updateSchoolInfo, showToast } = useApp();
  const [isUpdating, setIsUpdating] = useState(false);

  // Strict RBAC guard: Guru Mapel, Kepsek, Siswa, dll TIDAK BOLEH melihat panel ini di DOM
  if (!isUserAdminOrOperator(currentUser)) {
    return null;
  }

  const isModeActive = isExamSupervisorModeActive(state?.schoolInfo);

  const handleToggleExamMode = async () => {
    if (isUpdating) return;
    setIsUpdating(true);
    try {
      const nextMode = !isModeActive;
      const prevConfig = state?.schoolInfo?.cbtSupervisorConfig || {
        allowUnlock: true,
        allowAttendance: true,
        allowBeritaAcara: true,
        allowTimeCompensation: true,
        allowForceSubmit: true,
        allowResetSession: true,
        requireProctorPinForUnlock: true,
      };

      await updateSchoolInfo({
        globalProctorMode: nextMode,
        cbtSupervisorConfig: {
          ...prevConfig,
          globalSupervisorActive: nextMode,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser?.nama || 'Admin/Operator',
        },
      });

      showToast(
        nextMode ? 'Mode Ujian / Pengawas CBT: AKTIF' : 'Mode Ujian / Pengawas CBT: NONAKTIF',
        nextMode
          ? 'Menu Pengawas Ujian CBT kini otomatis muncul secara real-time di akun Admin, Operator, dan Guru Mapel.'
          : 'Menu Pengawas Ujian CBT langsung disembunyikan dan rute pengawas dikunci otomatis dari seluruh akun.',
        nextMode ? 'success' : 'info'
      );
    } catch (err) {
      console.error('[ExamModeMasterSwitch] Gagal mengubah status Mode Ujian:', err);
      showToast(
        'Gagal Memperbarui Mode Ujian',
        'Terjadi kendala saat menyimpan perubahan status Mode Ujian.',
        'error'
      );
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <div
      className={`rounded-3xl border-2 shadow-sm transition-all relative overflow-hidden ${
        compact ? 'p-4 sm:p-5 space-y-3' : 'p-5 sm:p-6 space-y-4'
      } ${
        isModeActive
          ? 'bg-gradient-to-r from-emerald-50/95 via-teal-50/80 to-white border-emerald-400 ring-2 ring-emerald-500/15'
          : 'bg-gradient-to-r from-slate-50 via-white to-slate-100/80 border-slate-300'
      }`}
    >
      <div
        className={`absolute top-0 left-0 right-0 h-1.5 ${
          isModeActive
            ? 'bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-600'
            : 'bg-gradient-to-r from-slate-400 via-slate-500 to-slate-600'
        }`}
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <div
            className={`w-11 h-11 sm:w-12 sm:h-12 rounded-2xl flex items-center justify-center shrink-0 border shadow-xs transition-colors ${
              isModeActive
                ? 'bg-emerald-600 text-white border-emerald-500'
                : 'bg-slate-200 text-slate-600 border-slate-300'
            }`}
          >
            {isModeActive ? <ShieldCheck className="w-6 h-6" /> : <Lock className="w-5 h-5" />}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span
                className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                  isModeActive
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                    : 'bg-slate-200 text-slate-700 border-slate-300'
                }`}
              >
                {isModeActive ? '● MODE UJIAN: AKTIF (ON)' : '○ MODE UJIAN: NONAKTIF (OFF)'}
              </span>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                Khusus Admin &amp; Operator
              </span>
            </div>

            <h3 className="text-sm sm:text-base font-black text-slate-900 leading-tight">
              Saklar Pengaturan Mode Ujian &amp; Menu Pengawas CBT
            </h3>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              {isModeActive
                ? 'Sesi ujian aktif: Menu operasional Pengawas Ujian CBT terbuka dan tampil real-time di navigasi seluruh akun berwenang.'
                : 'Mode KBM reguler (default aman): Menu Pengawas Ujian CBT tidak dirender di navigasi Guru Mapel, Admin, maupun Operator.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0 self-start sm:self-center">
          <button
            type="button"
            disabled={isUpdating}
            onClick={handleToggleExamMode}
            className={`px-4 py-2.5 rounded-xl font-black text-xs transition-all shadow-sm cursor-pointer flex items-center gap-2 active:scale-95 disabled:opacity-60 ${
              isModeActive
                ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-rose-600/20'
                : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-600/20'
            }`}
          >
            {isUpdating ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Power className="w-4 h-4" />
            )}
            <span>{isModeActive ? 'Matikan Mode Ujian' : 'Aktifkan Mode Ujian'}</span>
          </button>
        </div>
      </div>

      {!compact && (
        <div className="p-3 rounded-2xl bg-white/90 border border-slate-200/90 text-[11.5px] text-slate-600 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-medium">
            {isModeActive ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <Info className="w-4 h-4 text-slate-500 shrink-0" />
            )}
            <span>
              {isModeActive
                ? 'Matikan kembali saklar ini setelah ujian selesai agar menu pengawas otomatis hilang dari semua akun.'
                : 'Aktifkan saklar ini hanya saat pelaksanaan ujian CBT berlangsung.'}
            </span>
          </span>
          {state?.schoolInfo?.cbtSupervisorConfig?.updatedBy && (
            <span className="text-[10.5px] font-mono text-slate-500 shrink-0">
              Terakhir diubah: {state.schoolInfo.cbtSupervisorConfig.updatedBy}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
