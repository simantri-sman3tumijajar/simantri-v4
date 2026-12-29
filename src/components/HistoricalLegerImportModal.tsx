import React, { useState, useRef, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Upload,
  X,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  Layers,
  Search,
  CheckSquare,
  Square,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { HistoricalLegerImportRecord } from '../types';
import {
  buildHistoricalLegerRecordFromParsedSheet,
  ParsedHistoricalLegerSheet,
  parseMultiSheetHistoricalLegerWorkbook,
} from '../utils/historicalLegerParser';

export interface HistoricalLegerImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyToCurrentSheet?: (subjectName: string, matchedScores: Map<string, number>) => void;
  onImportSuccess?: (record: HistoricalLegerImportRecord) => void;
  currentSubject?: string;
  currentClass?: string;
}

export const HistoricalLegerImportModal: React.FC<HistoricalLegerImportModalProps> = ({
  isOpen,
  onClose,
  onApplyToCurrentSheet,
  onImportSuccess,
  currentSubject,
  currentClass,
}) => {
  const { state, currentUser, showToast, saveHistoricalLegerRecord } = useApp();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [tahunAjaranAsal, setTahunAjaranAsal] = useState(state.schoolInfo?.tahunAjaranAktif || '2025/2026');
  const [semesterAsal, setSemesterAsal] = useState<'Ganjil' | 'Genap'>(state.schoolInfo?.semesterAktif || 'Ganjil');

  useEffect(() => {
    if (isOpen) {
      if (state.schoolInfo?.tahunAjaranAktif) setTahunAjaranAsal(state.schoolInfo.tahunAjaranAktif);
      if (state.schoolInfo?.semesterAktif) setSemesterAsal(state.schoolInfo.semesterAktif);
    }
  }, [isOpen, state.schoolInfo?.tahunAjaranAktif, state.schoolInfo?.semesterAktif]);
  const [defaultTargetKelas, setDefaultTargetKelas] = useState(currentClass || 'ALL');

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [parsedSheets, setParsedSheets] = useState<ParsedHistoricalLegerSheet[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterView, setFilterView] = useState<'all' | 'matched' | 'unmatched'>('all');
  const [syncToCurrentMapel, setSyncToCurrentMapel] = useState(false);

  const availableClasses = useMemo(() => {
    return (state.classes || []).map((c) => c.nama).sort();
  }, [state.classes]);

  const activeSheet = parsedSheets[activeSheetIdx] || null;
  const parsedRows = activeSheet?.records || [];
  const detectedSubjects = activeSheet?.detectedSubjects || [];

  const totalParsed = parsedRows.length;
  const totalMatched = parsedRows.filter((r) => r.studentId).length;
  const totalUnmatched = totalParsed - totalMatched;
  const matchPercent = totalParsed > 0 ? Math.round((totalMatched / totalParsed) * 100) : 0;

  const selectedSheetsCount = useMemo(
    () => parsedSheets.filter((s) => s.selected).length,
    [parsedSheets]
  );

  const displayRows = useMemo(() => {
    return parsedRows.filter((r) => {
      if (filterView === 'matched' && !r.studentId) return false;
      if (filterView === 'unmatched' && r.studentId) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          r.nama.toLowerCase().includes(q) ||
          (r.nisn && r.nisn.includes(q)) ||
          (r.nis && r.nis.includes(q))
        );
      }
      return true;
    });
  }, [parsedRows, filterView, searchQuery]);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    setSelectedFile(file);
    setIsProcessing(true);

    const reader = new FileReader();
    reader.onerror = () => {
      setIsProcessing(false);
      showToast('Gagal Membaca File', 'Berkas Excel tidak dapat dibaca dari perangkat.', 'error');
    };
    reader.onload = (evt) => {
      try {
        const buffer = evt.target?.result as ArrayBuffer;
        if (!buffer) throw new Error('Berkas Excel kosong atau rusak.');

        const sheets = parseMultiSheetHistoricalLegerWorkbook({
          buffer,
          students: state.students || [],
          availableClasses,
          defaultTahunAjaran: tahunAjaranAsal,
          defaultSemester: semesterAsal,
          defaultTargetClass: defaultTargetKelas,
        });

        setParsedSheets(sheets);
        setActiveSheetIdx(0);
        if (sheets[0]?.tahunAjaranAsal) setTahunAjaranAsal(sheets[0].tahunAjaranAsal);
        if (sheets[0]?.semesterAsal) setSemesterAsal(sheets[0].semesterAsal);

        const totalStudentsAll = sheets.reduce((s, sh) => s + sh.totalStudents, 0);
        const totalMatchedAll = sheets.reduce((s, sh) => s + sh.matchedCount, 0);

        showToast(
          'Workbook Leger Terbaca',
          `Terdeteksi ${sheets.length} sheet (${totalStudentsAll} siswa, ${totalMatchedAll} terhubung otomatis ke Master Data).`,
          'success'
        );
      } catch (err: any) {
        console.error('Error parsing guide/historical leger Excel:', err);
        showToast('Gagal Membaca Excel', err.message || 'Format Excel tidak sesuai.', 'error');
        setParsedSheets([]);
      } finally {
        setIsProcessing(false);
      }
    };

    reader.readAsArrayBuffer(file);
  };

  const handleToggleSheetSelection = (idx: number) => {
    setParsedSheets((prev) =>
      prev.map((sh, i) => (i === idx ? { ...sh, selected: !sh.selected } : sh))
    );
  };

  const handleSelectAllSheets = (selected: boolean) => {
    setParsedSheets((prev) => prev.map((sh) => ({ ...sh, selected })));
  };

  const handleUpdateActiveSheetField = (field: 'kelasAsal' | 'targetKelas', value: string) => {
    setParsedSheets((prev) =>
      prev.map((sh, i) => (i === activeSheetIdx ? { ...sh, [field]: value } : sh))
    );
  };

  const handleCommitLeger = async () => {
    const chosenSheets = parsedSheets.filter((s) => s.selected);
    if (chosenSheets.length === 0) {
      showToast('Belum Ada Sheet Dipilih', 'Silakan unggah file Excel dan centang minimal 1 sheet leger.', 'warning');
      return;
    }

    setIsSaving(true);
    try {
      let firstSaved: HistoricalLegerImportRecord | null = null;
      let savedCount = 0;

      for (const sh of chosenSheets) {
        const rec = buildHistoricalLegerRecordFromParsedSheet({
          parsed: sh,
          sourceFileName: selectedFile?.name || 'leger_panduan.xlsx',
          importedBy: currentUser?.nama || 'Operator',
          tahunAjaranOverride: tahunAjaranAsal,
          semesterOverride: semesterAsal,
        });
        const ok = await saveHistoricalLegerRecord(rec);
        if (ok) {
          savedCount++;
          if (!firstSaved) firstSaved = rec;
        }
      }

      if (syncToCurrentMapel && onApplyToCurrentSheet && currentSubject && activeSheet) {
        const bestMatchSubject =
          activeSheet.detectedSubjects.find(
            (s) =>
              s.toLowerCase().includes(currentSubject.toLowerCase()) ||
              currentSubject.toLowerCase().includes(s.toLowerCase())
          ) || activeSheet.detectedSubjects[0];

        if (bestMatchSubject) {
          const scoreMap = new Map<string, number>();
          activeSheet.records.forEach((r) => {
            const val = r.scores[bestMatchSubject];
            if (r.studentId && val !== null && val !== undefined) {
              scoreMap.set(r.studentId, val);
            }
          });
          onApplyToCurrentSheet(bestMatchSubject, scoreMap);
        }
      }

      if (savedCount > 0 && firstSaved) {
        showToast(
          'Leger Panduan Tersimpan',
          `${savedCount} sheet leger panduan berhasil disimpan ke bank data Penyanding Nilai.`,
          'success'
        );
        if (onImportSuccess) onImportSuccess(firstSaved);
        onClose();
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex justify-center p-2 sm:p-4 bg-slate-950/80 backdrop-blur-md overflow-y-auto">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-5xl w-full h-[calc(100dvh-1rem)] sm:h-[calc(100dvh-2rem)] max-h-[calc(100dvh-1rem)] flex flex-col overflow-hidden my-auto"
        >
          {/* Header */}
          <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300 shrink-0">
                <FileSpreadsheet className="w-6 h-6 text-indigo-400" />
              </div>
              <div className="min-w-0">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 inline-block">
                  Multi-Sheet Guide Leger &amp; Penyanding Nilai
                </span>
                <h3 className="text-base sm:text-lg font-black text-white mt-0.5 break-words">
                  Impor Leger Panduan / Historis (.xlsx / .xls)
                </h3>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 min-w-0 min-h-0 p-4 sm:p-5 overflow-y-auto overscroll-contain space-y-4 bg-slate-50">
            {/* Step 1: Global Config */}
            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs space-y-3">
              <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-indigo-600" />
                <span>1. Parameter Workbook Leger Panduan</span>
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Tahun Ajaran Asal:</label>
                  <input
                    type="text"
                    value={tahunAjaranAsal}
                    onChange={(e) => setTahunAjaranAsal(e.target.value)}
                    placeholder="Contoh: 2025/2026"
                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Semester Asal:</label>
                  <select
                    value={semesterAsal}
                    onChange={(e) => setSemesterAsal(e.target.value as 'Ganjil' | 'Genap')}
                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 outline-none"
                  >
                    <option value="Ganjil">Semester Ganjil</option>
                    <option value="Genap">Semester Genap</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Kelas Sheet Aktif:</label>
                  <input
                    type="text"
                    value={activeSheet?.kelasAsal || (currentClass || 'X.1')}
                    disabled={!activeSheet}
                    onChange={(e) => handleUpdateActiveSheetField('kelasAsal', e.target.value)}
                    placeholder="Otomatis dari sheet..."
                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 outline-none disabled:opacity-60"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Target Siswa Sistem:</label>
                  <select
                    value={activeSheet ? activeSheet.targetKelas : defaultTargetKelas}
                    onChange={(e) => {
                      if (activeSheet) handleUpdateActiveSheetField('targetKelas', e.target.value);
                      else setDefaultTargetKelas(e.target.value);
                    }}
                    className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 outline-none"
                  >
                    <option value="ALL">Semua Siswa Terdaftar (Otomatis)</option>
                    {availableClasses.map((c) => (
                      <option key={c} value={c}>
                        Rombel {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Step 2: Upload Dropzone */}
            <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs space-y-3">
              <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                <Upload className="w-4 h-4 text-indigo-600" />
                <span>2. Pilih File Excel Leger (Mendukung Multi-Sheet &amp; Header 3 Baris)</span>
              </h4>

              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-indigo-200 hover:border-indigo-400 bg-indigo-50/40 hover:bg-indigo-50/80 rounded-2xl p-5 text-center cursor-pointer transition-all flex flex-col items-center justify-center gap-2"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx, .xls"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <div className="w-11 h-11 rounded-2xl bg-indigo-100 text-indigo-600 flex items-center justify-center">
                  <Upload className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-black text-slate-800">
                    {selectedFile ? selectedFile.name : 'Klik disini untuk memilih file Excel Leger'}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Otomatis membaca seluruh sheet kelas (mis. XI.1, XI.2, XII IPA), baris KKTP, absensi S/I/A, dan mencocokkan NISN / NIS / Nama.
                  </p>
                </div>
                {isProcessing && (
                  <span className="text-xs font-bold text-indigo-600 animate-pulse mt-1">
                    Sedang memindai seluruh sheet dan mencocokkan data siswa...
                  </span>
                )}
              </div>
            </div>

            {/* Step 2B: Multi-Sheet Selector Checklist */}
            {parsedSheets.length > 0 && (
              <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider">
                    3. Sheet Terdeteksi ({parsedSheets.length} Sheet — {selectedSheetsCount} Dipilih untuk Diimpor)
                  </h4>
                  <div className="flex items-center gap-2 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => handleSelectAllSheets(true)}
                      className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                    >
                      Pilih Semua
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectAllSheets(false)}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 cursor-pointer"
                    >
                      Batal Pilih Semua
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {parsedSheets.map((sh, idx) => {
                    const isActive = idx === activeSheetIdx;
                    return (
                      <div
                        key={sh.sheetName}
                        onClick={() => setActiveSheetIdx(idx)}
                        className={`p-3 rounded-xl border-2 transition-all cursor-pointer flex items-start gap-2.5 ${
                          isActive
                            ? 'bg-indigo-50/70 border-indigo-500 shadow-xs'
                            : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleSheetSelection(idx);
                          }}
                          className="mt-0.5 text-indigo-600 shrink-0 cursor-pointer"
                          title={sh.selected ? 'Batalkan impor sheet ini' : 'Pilih sheet ini untuk diimpor'}
                        >
                          {sh.selected ? (
                            <CheckSquare className="w-4 h-4 text-indigo-600" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-400" />
                          )}
                        </button>
                        <div className="min-w-0 flex-1 text-xs">
                          <div className="flex items-start justify-between gap-1 min-w-0">
                            <span className="font-black text-slate-900 break-words [overflow-wrap:anywhere]">{sh.sheetName}</span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-white border border-slate-200 text-slate-700 shrink-0">
                              {sh.kelasAsal}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 mt-1">
                            <strong className="text-emerald-700">{sh.matchedCount}/{sh.totalStudents}</strong> siswa cocok •{' '}
                            <strong>{sh.detectedSubjects.length}</strong> mapel
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Step 3: Active Sheet Preview */}
            {activeSheet && (
              <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
                    <span className="text-[10px] text-slate-500 font-bold block">SISWA DI SHEET ({activeSheet.sheetName})</span>
                    <span className="text-xl font-black text-slate-800">{totalParsed}</span>
                  </div>
                  <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 text-center">
                    <span className="text-[10px] text-emerald-700 font-bold block">✓ TERHUBUNG KE SISTEM</span>
                    <span className="text-xl font-black text-emerald-700">{totalMatched} ({matchPercent}%)</span>
                  </div>
                  <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-center">
                    <span className="text-[10px] text-amber-700 font-bold block">BELUM TERHUBUNG</span>
                    <span className="text-xl font-black text-amber-700">{totalUnmatched}</span>
                  </div>
                  <div className="p-3 bg-indigo-50 rounded-xl border border-indigo-200 text-center">
                    <span className="text-[10px] text-indigo-700 font-bold block">MAPEL TERDETEKSI</span>
                    <span className="text-xl font-black text-indigo-700">{detectedSubjects.length}</span>
                  </div>
                </div>

                {/* Detected subjects chips */}
                <div className="flex flex-wrap gap-1.5 text-[10.5px]">
                  {detectedSubjects.map((s) => (
                    <span key={s} className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 font-bold">
                      {s}
                      {activeSheet.subjectKktps[s] ? ` (KKTP ${activeSheet.subjectKktps[s]})` : ''}
                    </span>
                  ))}
                </div>

                {/* Search & Filter */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setFilterView('all')}
                      className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                        filterView === 'all' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Semua ({totalParsed})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterView('matched')}
                      className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                        filterView === 'matched' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      ✓ Terhubung ({totalMatched})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterView('unmatched')}
                      className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                        filterView === 'unmatched' ? 'bg-white text-amber-700 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Belum Terhubung ({totalUnmatched})
                    </button>
                  </div>

                  <div className="relative w-full sm:w-64 min-w-0">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-slate-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Cari nama, NISN, atau NIS..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                    />
                  </div>
                </div>

                {/* Preview Table */}
                <div className="max-h-60 overflow-y-auto border border-slate-200 rounded-xl overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-900 text-white font-bold sticky top-0 z-10 text-[11px]">
                      <tr>
                        <th className="p-2 text-center w-10">No</th>
                        <th className="p-2 w-28">NISN</th>
                        <th className="p-2 w-20">NIS</th>
                        <th className="p-2">Nama Siswa (Excel)</th>
                        <th className="p-2">Koneksi Master Data</th>
                        <th className="p-2 text-center">Rata-rata</th>
                        <th className="p-2 text-center">Rank</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {displayRows.map((r, idx) => (
                        <tr key={idx} className="hover:bg-slate-50 transition-colors">
                          <td className="p-2 text-center font-bold text-slate-500">{r.noUrut || idx + 1}</td>
                          <td className="p-2 font-mono text-slate-600">{r.nisn || '-'}</td>
                          <td className="p-2 font-mono text-slate-600">{r.nis || '-'}</td>
                          <td className="p-2 font-black text-slate-800">{r.nama}</td>
                          <td className="p-2">
                            {r.studentId ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                Cocok via {(r.matchedBy || 'nama').toUpperCase()} ({r.kelasSekarang || 'Aktif'})
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                                <AlertCircle className="w-3 h-3 text-amber-600" />
                                Belum Terhubung
                              </span>
                            )}
                          </td>
                          <td className="p-2 text-center font-bold text-slate-700">
                            {r.averageScore ? r.averageScore.toFixed(1) : '-'}
                          </td>
                          <td className="p-2 text-center font-black text-indigo-700">
                            {r.rank ? `#${r.rank}` : '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {onApplyToCurrentSheet && currentSubject && (
                  <label className="flex items-center gap-2 p-3 bg-indigo-50/60 rounded-xl border border-indigo-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={syncToCurrentMapel}
                      onChange={(e) => setSyncToCurrentMapel(e.target.checked)}
                      className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                    <span className="text-xs font-bold text-indigo-900">
                      Terapkan nilai dari sheet aktif langsung ke lembar nilai ({currentSubject} kelas {currentClass})
                    </span>
                  </label>
                )}
              </div>
            )}
          </div>

          {/* Action Footer */}
          <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-100 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <p className="text-xs text-slate-500 font-medium">
              Seluruh sheet terpilih akan tersimpan sebagai referensi Penyanding Nilai &amp; Riwayat Leger.
            </p>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs transition-colors cursor-pointer"
              >
                Batal
              </button>

              <button
                type="button"
                disabled={selectedSheetsCount === 0 || isSaving}
                onClick={handleCommitLeger}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 text-white font-black text-xs flex items-center gap-2 transition-all shadow-md cursor-pointer active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-300" />
                <span>
                  {isSaving
                    ? 'Menyimpan...'
                    : `Simpan ${selectedSheetsCount} Sheet Leger Panduan`}
                </span>
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
