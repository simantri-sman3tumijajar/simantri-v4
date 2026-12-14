import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  ImagePlus,
  Loader2,
  Palette,
  Plus,
  Printer,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  DEFAULT_LJK_ASAS_LOGO_URL,
  DEFAULT_LJK_ASAS_SUBJECTS,
  LJK_ASAS_THEME_PRESETS,
  LjkAsasTemplateConfig,
  canManageLjkAsasDesign,
  createDefaultLjkAsasTemplateConfig,
  normalizeHexColor,
  normalizeLjkAsasTemplateConfig,
} from '../../types/ljkAsas';
import { LjkAsasSheetA4 } from './LjkAsasSheetA4';
import { exportLjkAsasA4Pdf } from '../../utils/ljkAsasPdfExporter';

export const LjkAsasDesignerView: React.FC = () => {
  const { state, currentUser, updateSchoolInfo, showToast } = useApp();
  const isAuthorized = canManageLjkAsasDesign(currentUser);

  const [config, setConfig] = useState<LjkAsasTemplateConfig>(() =>
    normalizeLjkAsasTemplateConfig(state?.schoolInfo?.ljkAsasTemplateConfig, state?.schoolInfo)
  );
  const [newSubjectName, setNewSubjectName] = useState('');
  const [newProdiName, setNewProdiName] = useState('');
  const [newKodeName, setNewKodeName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isPrintPortalActive, setIsPrintPortalActive] = useState(false);

  // Live preview responsive scaler (matches 210mm = 793.7px at 96dpi cleanly without overflow)
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const [previewScale, setPreviewScale] = useState(0.76);

  useEffect(() => {
    setConfig(
      normalizeLjkAsasTemplateConfig(state?.schoolInfo?.ljkAsasTemplateConfig, state?.schoolInfo)
    );
  }, [state?.schoolInfo?.ljkAsasTemplateConfig, state?.schoolInfo?.namaSekolah]);

  useEffect(() => {
    const updateScale = () => {
      const el = previewContainerRef.current;
      if (!el) return;
      const availW = Math.max(280, el.clientWidth - 32);
      const sheetPxW = 794; // 210mm @ 96dpi
      const next = Math.min(0.95, Math.max(0.32, availW / sheetPxW));
      setPreviewScale(Number(next.toFixed(3)));
    };
    updateScale();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateScale) : null;
    if (ro && previewContainerRef.current) ro.observe(previewContainerRef.current);
    window.addEventListener('resize', updateScale);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateScale);
    };
  }, []);

  if (!isAuthorized) {
    return (
      <div className="bg-white border border-rose-200 rounded-2xl p-8 text-center max-w-xl mx-auto my-8">
        <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-slate-900">Akses Ditolak (Khusus Admin &amp; Operator)</h2>
        <p className="text-sm text-slate-600 mt-2">
          Fitur Desain &amp; Pengaturan Template Cetak LJK ASAS hanya tersedia untuk akun Admin atau Operator siMantri.
          Silakan gunakan menu Koreksi LJK ASAS (AI) untuk memindai lembar jawaban siswa.
        </p>
      </div>
    );
  }

  const handleSaveTemplate = async () => {
    setIsSaving(true);
    try {
      const nextConfig: LjkAsasTemplateConfig = {
        ...config,
        themeHex: normalizeHexColor(config.themeHex),
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser?.nama || currentUser?.username || 'Admin/Operator',
      };
      const ok = await updateSchoolInfo({ ljkAsasTemplateConfig: nextConfig });
      if (ok) {
        showToast(
          'Template LJK ASAS Disimpan',
          'Konfigurasi warna, judul, mata pelajaran, dan grid LJK langsung aktif untuk cetak & koreksi Gemini AI Vision.',
          'success'
        );
      } else {
        showToast('Gagal Menyimpan', 'Tidak dapat menyimpan konfigurasi LJK ke penyimpanan.', 'error');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownloadPdf = async () => {
    setIsExportingPdf(true);
    try {
      await exportLjkAsasA4Pdf(config);
      showToast('PDF LJK A4 Berhasil Dibuat', 'File LJK A4 presisi siap cetak telah diunduh.', 'success');
    } catch (err: any) {
      showToast('Gagal Ekspor PDF', err?.message || 'Gagal merender dokumen PDF A4.', 'error');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handlePrintA4 = () => {
    setIsPrintPortalActive(true);
    document.body.classList.add('printing-ljk-a4');

    const cleanup = () => {
      document.body.classList.remove('printing-ljk-a4');
      setIsPrintPortalActive(false);
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);

    window.setTimeout(() => {
      window.print();
      // Safeguard cleanup in case browser suppresses afterprint event
      window.setTimeout(cleanup, 1200);
    }, 150);
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      showToast('File Terlalu Besar', 'Maksimal ukuran file logo adalah 2 MB.', 'warning');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setConfig((prev) => ({ ...prev, logoUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleAddSubject = () => {
    const clean = newSubjectName.trim();
    if (!clean) return;
    setConfig((prev) => ({
      ...prev,
      mataPelajaran: [...prev.mataPelajaran, clean],
    }));
    setNewSubjectName('');
  };

  const handleUpdateSubject = (index: number, value: string) => {
    setConfig((prev) => {
      const next = [...prev.mataPelajaran];
      next[index] = value;
      return { ...prev, mataPelajaran: next };
    });
  };

  const handleRemoveSubject = (index: number) => {
    setConfig((prev) => {
      if (prev.mataPelajaran.length <= 1) return prev;
      return {
        ...prev,
        mataPelajaran: prev.mataPelajaran.filter((_, idx) => idx !== index),
      };
    });
  };

  const handleMoveSubject = (index: number, delta: -1 | 1) => {
    setConfig((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.mataPelajaran.length) return prev;
      const next = [...prev.mataPelajaran];
      const temp = next[index];
      next[index] = next[target];
      next[target] = temp;
      return { ...prev, mataPelajaran: next };
    });
  };

  const handleAddTag = (field: 'progStudiList' | 'kodeSoalList', value: string, clearFn: () => void) => {
    const clean = value.trim();
    if (!clean) return;
    setConfig((prev) => {
      if (prev[field].includes(clean)) return prev;
      return { ...prev, [field]: [...prev[field], clean].slice(0, 4) };
    });
    clearFn();
  };

  const handleRemoveTag = (field: 'progStudiList' | 'kodeSoalList', value: string) => {
    setConfig((prev) => {
      if (prev[field].length <= 1) return prev;
      return { ...prev, [field]: prev[field].filter((x) => x !== value) };
    });
  };

  const handleResetDefault = () => {
    const def = createDefaultLjkAsasTemplateConfig(state?.schoolInfo);
    setConfig(def);
    showToast('Direset ke Standar', 'Desain LJK ASAS dikembalikan ke pengaturan default referensi.', 'info');
  };

  return (
    <div className="space-y-4">
      {/* Top Action Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-xs text-slate-500 font-medium">
            Manajemen Bank Soal / Desain &amp; Cetak LJK ASAS Standar A4
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 mt-0.5">
            Desainer LJK Komputer ASAS (210mm × 297mm)
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            4 titik jangkar hitam pekat (#000000) selalu dipertahankan di luar bingkai sebagai acuan kalibrasi Gemini AI Vision.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleResetDefault}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Default</span>
          </button>

          <button
            type="button"
            onClick={handlePrintA4}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5 text-slate-700" />
            <span>Cetak A4</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={isExportingPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-900 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0"
          >
            {isExportingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            <span>Simpan PDF A4</span>
          </button>

          <button
            type="button"
            onClick={handleSaveTemplate}
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold whitespace-nowrap shrink-0"
          >
            {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>Simpan Konfigurasi Template LJK</span>
          </button>
        </div>
      </div>

      {/* Split Workspace: Controls (Left) + Live A4 Preview (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-[420px_minmax(0,1fr)] gap-4 items-start">
        {/* Panel Pengaturan Dinamis */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-5">
          {/* 1. Identitas Ujian & Logo */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900">1. Identitas Ujian &amp; Logo Sekolah</h3>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">Judul Ujian Baris 1</label>
              <input
                type="text"
                value={config.judulBaris1}
                onChange={(e) => setConfig((prev) => ({ ...prev, judulBaris1: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 focus:border-indigo-500 focus:outline-none font-semibold"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">Judul Ujian Baris 2 / Tahun Ajaran</label>
              <input
                type="text"
                value={config.judulBaris2}
                onChange={(e) => setConfig((prev) => ({ ...prev, judulBaris2: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 focus:border-indigo-500 focus:outline-none font-semibold"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700">Nama Asal Sekolah (Opsional)</label>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.showAsalSekolahPrefill}
                    onChange={(e) => setConfig((prev) => ({ ...prev, showAsalSekolahPrefill: e.target.checked }))}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span>Cetak otomatis di LJK</span>
                </label>
              </div>
              <input
                type="text"
                value={config.asalSekolah}
                onChange={(e) => setConfig((prev) => ({ ...prev, asalSekolah: e.target.value }))}
                placeholder="Kosongkan agar ditulis tangan oleh peserta"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="pt-1 flex items-center gap-3">
              <div className="w-14 h-14 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center p-1.5 shrink-0">
                <img
                  src={config.logoUrl || DEFAULT_LJK_ASAS_LOGO_URL}
                  alt="Logo LJK"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    const target = e.currentTarget;
                    if (!target.dataset.fallbackApplied) {
                      target.dataset.fallbackApplied = '1';
                      target.src = '/assets/ljk-asas-logo.png';
                    }
                  }}
                  className="max-w-full max-h-full object-contain"
                />
              </div>
              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer">
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span>Ganti Logo</span>
                    <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
                  </label>
                  {config.logoUrl !== DEFAULT_LJK_ASAS_LOGO_URL && (
                    <button
                      type="button"
                      onClick={() => setConfig((prev) => ({ ...prev, logoUrl: DEFAULT_LJK_ASAS_LOGO_URL }))}
                      className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 underline"
                    >
                      Pakai Logo Default Sekolah
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">Default terhubung ke logo sekolah resmi.</p>
              </div>
            </div>
          </div>

          <hr className="border-slate-100" />

          {/* 2. Warna Tema Cetak LJK */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Palette className="w-4 h-4 text-slate-600" />
                <span>2. Warna Tinta Cetak LJK (OMR)</span>
              </h3>
              <span className="font-mono text-xs font-semibold text-slate-600 uppercase">{config.themeHex}</span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {LJK_ASAS_THEME_PRESETS.map((preset) => {
                const active = config.themePreset === preset.id && config.themeHex.toLowerCase() === preset.hex.toLowerCase();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      setConfig((prev) => ({
                        ...prev,
                        themePreset: preset.id,
                        themeHex: preset.hex,
                      }))
                    }
                    className={`flex items-center gap-2 p-2 rounded-xl border text-left transition-colors ${
                      active
                        ? 'border-slate-900 bg-slate-50'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <span
                      style={{ backgroundColor: preset.hex }}
                      className="w-4 h-4 rounded-full shrink-0 flex items-center justify-center"
                    >
                      {active && <Check className="w-2.5 h-2.5 text-white" />}
                    </span>
                    <span className="text-[11px] font-semibold text-slate-800 truncate">{preset.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">Warna Kustom (HEX):</label>
              <input
                type="color"
                value={normalizeHexColor(config.themeHex)}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    themePreset: 'custom',
                    themeHex: e.target.value,
                  }))
                }
                className="w-9 h-8 rounded border border-slate-200 cursor-pointer p-0.5 bg-white shrink-0"
              />
              <input
                type="text"
                value={config.themeHex}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    themePreset: 'custom',
                    themeHex: e.target.value,
                  }))
                }
                className="flex-1 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none uppercase"
              />
            </div>
          </div>

          <hr className="border-slate-100" />

          {/* 3. Opsi Grid Soal, Prodi & Kode Soal */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900">3. Grid Soal, Program Studi &amp; Kode</h3>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">Jumlah Soal PG</label>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
                  {([30, 40, 50] as const).map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => setConfig((prev) => ({ ...prev, jumlahSoal: cnt }))}
                      className={`py-1.5 rounded-lg text-xs font-bold tabular-nums ${
                        config.jumlahSoal === cnt
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {cnt}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">Pilihan Opsi</label>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
                  {(['A-E', 'A-D'] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setConfig((prev) => ({ ...prev, opsiJawaban: opt }))}
                      className={`py-1.5 rounded-lg text-xs font-bold ${
                        config.opsiJawaban === opt
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Program Studi */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">Prog Studi (maks 4)</label>
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={newProdiName}
                    onChange={(e) => setNewProdiName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddTag('progStudiList', newProdiName, () => setNewProdiName(''))}
                    placeholder="Tambah prodi..."
                    className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddTag('progStudiList', newProdiName, () => setNewProdiName(''))}
                    className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {config.progStudiList.map((item) => (
                    <span
                      key={item}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 text-[11px] font-semibold"
                    >
                      <span>{item}</span>
                      {config.progStudiList.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveTag('progStudiList', item)}
                          className="text-slate-400 hover:text-rose-600"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </div>

              {/* Kode Soal */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">Kode Soal (maks 4)</label>
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={newKodeName}
                    onChange={(e) => setNewKodeName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddTag('kodeSoalList', newKodeName, () => setNewKodeName(''))}
                    placeholder="Mis. C"
                    className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddTag('kodeSoalList', newKodeName, () => setNewKodeName(''))}
                    className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {config.kodeSoalList.map((item) => (
                    <span
                      key={item}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 text-[11px] font-semibold"
                    >
                      <span>{item}</span>
                      {config.kodeSoalList.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveTag('kodeSoalList', item)}
                          className="text-slate-400 hover:text-rose-600"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <hr className="border-slate-100" />

          {/* 4. CRUD Mata Pelajaran (Auto-Balancing 3 Kolom) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                4. Daftar Mata Pelajaran ({config.mataPelajaran.length})
              </h3>
              <button
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, mataPelajaran: [...DEFAULT_LJK_ASAS_SUBJECTS] }))}
                className="text-[11px] font-semibold text-indigo-600 hover:underline"
              >
                Reset 18 Mapel
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newSubjectName}
                onChange={(e) => setNewSubjectName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddSubject()}
                placeholder="Tambah nama mata pelajaran..."
                className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-200 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddSubject}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah</span>
              </button>
            </div>

            <div className="max-h-64 overflow-y-auto pr-1 space-y-1.5 border border-slate-100 rounded-xl p-2 bg-slate-50/50">
              {config.mataPelajaran.map((subj, idx) => (
                <div key={idx} className="flex items-center gap-1.5 bg-white p-1.5 rounded-lg border border-slate-200">
                  <span className="w-5 text-center text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                    {idx + 1}
                  </span>
                  <input
                    type="text"
                    value={subj}
                    onChange={(e) => handleUpdateSubject(idx, e.target.value)}
                    className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-transparent hover:border-slate-200 focus:border-indigo-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleMoveSubject(idx, -1)}
                    disabled={idx === 0}
                    className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                    title="Naikkan urutan"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMoveSubject(idx, 1)}
                    disabled={idx === config.mataPelajaran.length - 1}
                    className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                    title="Turunkan urutan"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveSubject(idx)}
                    disabled={config.mataPelajaran.length <= 1}
                    className="p-1 text-slate-400 hover:text-rose-600 disabled:opacity-30"
                    title="Hapus mapel"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Panel Live Preview A4 */}
        <div
          ref={previewContainerRef}
          className="bg-slate-100 border border-slate-200 rounded-2xl p-4 flex flex-col items-center overflow-hidden min-h-[540px]"
        >
          <div className="w-full flex items-center justify-between text-xs text-slate-600 mb-3">
            <span className="font-semibold">
              Pratinjau Real-Time Kertas A4 (210 mm × 297 mm) · {config.jumlahSoal} Soal ({config.opsiJawaban})
            </span>
            <span className="font-mono tabular-nums text-slate-500">
              Skala {Math.round(previewScale * 100)}%
            </span>
          </div>

          <div
            style={{
              width: `${Math.round(794 * previewScale)}px`,
              height: `${Math.round(1123 * previewScale)}px`,
            }}
            className="relative shadow-lg bg-white overflow-hidden"
          >
            <div
              style={{
                transform: `scale(${previewScale})`,
                transformOrigin: 'top left',
                width: '210mm',
                height: '297mm',
              }}
            >
              <LjkAsasSheetA4 config={config} />
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated A4 Print Portal (rendered into document.body during print so exact 1 page A4 prints cleanly) */}
      {isPrintPortalActive &&
        typeof document !== 'undefined' &&
        createPortal(
          <div id="ljk-a4-print-portal">
            <LjkAsasSheetA4 config={config} />
          </div>,
          document.body
        )}
    </div>
  );
};
