import React, { useState, useMemo, useEffect } from 'react';
import {
  Calendar,
  Clock,
  Search,
  Filter,
  Printer,
  X,
  FileText,
  CheckCircle2,
  AlertCircle,
  Laptop,
  Users,
  ChevronDown,
  Layers,
  Sparkles,
  School,
  ArrowLeft,
  RotateCcw,
  Download,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useApp } from '../context/AppContext';
import { ExamSchedule } from '../types';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

interface PublicExamScheduleModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const INDONESIAN_DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const INDONESIAN_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export const PublicExamScheduleModal: React.FC<PublicExamScheduleModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { state } = useApp();
  const schedules: ExamSchedule[] = useMemo(() => {
    return state.examManagement?.schedules || [];
  }, [state.examManagement?.schedules]);

  const schoolName = state.schoolInfo?.namaSekolah || 'SMA Negeri 3 Tumijajar';
  const schoolAddress = state.schoolInfo?.alamat || 'Jl. Poros Tumijajar, Tulang Bawang Barat, Lampung';

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGrade, setSelectedGrade] = useState<'ALL' | 'X' | 'XI' | 'XII'>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<'ALL' | 'ACTIVE' | 'UPCOMING' | 'FINISHED'>('ALL');

  // Real-time ticking clock for exact status calculation
  const [currentTime, setCurrentTime] = useState<Date>(new Date());
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 10000); // Ticks every 10s
    return () => clearInterval(timer);
  }, []);

  // Format Date in Indonesian: "Senin, 16 November 2026"
  const formatIndonesianFullDate = (dateStr: string): string => {
    if (!dateStr) return '-';
    try {
      const [year, month, day] = dateStr.split('-').map(Number);
      const d = new Date(year, month - 1, day);
      if (isNaN(d.getTime())) return dateStr;
      const dayName = INDONESIAN_DAYS[d.getDay()];
      const monthName = INDONESIAN_MONTHS[d.getMonth()];
      return `${dayName}, ${day} ${monthName} ${year}`;
    } catch {
      return dateStr;
    }
  };

  // Helper to calculate real-time status of a schedule
  const getScheduleStatus = (schedule: ExamSchedule) => {
    if (!schedule.date) return { type: 'UPCOMING', label: 'Akan Datang', badgeClass: 'bg-blue-50 text-blue-700 border-blue-200' };

    try {
      const [year, month, day] = schedule.date.split('-').map(Number);
      const [startH, startM] = (schedule.startTime || '07:30').split(':').map(Number);
      const [endH, endM] = (schedule.endTime || '09:00').split(':').map(Number);

      const start = new Date(year, month - 1, day, startH, startM, 0);
      const end = new Date(year, month - 1, day, endH, endM, 0);

      if (currentTime < start) {
        return {
          type: 'UPCOMING',
          label: 'Akan Datang',
          badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
        };
      } else if (currentTime >= start && currentTime <= end) {
        return {
          type: 'ACTIVE',
          label: 'Sedang Berlangsung',
          badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-300 font-bold animate-pulse',
          isLive: true,
        };
      } else {
        return {
          type: 'FINISHED',
          label: 'Selesai',
          badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
        };
      }
    } catch {
      return { type: 'UPCOMING', label: 'Akan Datang', badgeClass: 'bg-blue-50 text-blue-700 border-blue-200' };
    }
  };

  // Chronologically sorted schedules (Date ASC, Time ASC)
  const sortedSchedules = useMemo(() => {
    return [...schedules].sort((a, b) => {
      const dateA = a.date || '9999-99-99';
      const dateB = b.date || '9999-99-99';
      if (dateA !== dateB) return dateA.localeCompare(dateB);

      const timeA = a.startTime || '00:00';
      const timeB = b.startTime || '00:00';
      return timeA.localeCompare(timeB);
    });
  }, [schedules]);

  // Filtered schedules
  const filteredSchedules = useMemo(() => {
    return sortedSchedules.filter((sch) => {
      // 1. Search Query (Subject, Title, Category)
      const q = searchQuery.toLowerCase().trim();
      const matchSearch =
        !q ||
        (sch.subjectName && sch.subjectName.toLowerCase().includes(q)) ||
        (sch.title && sch.title.toLowerCase().includes(q)) ||
        (sch.category && sch.category.toLowerCase().includes(q));

      // 2. Grade Filter
      let matchGrade = true;
      if (selectedGrade !== 'ALL') {
        const targetList = sch.targetClasses || [];
        if (targetList.length === 0 || targetList.some((c) => c.toLowerCase().includes('semua'))) {
          matchGrade = true;
        } else {
          matchGrade = targetList.some((c) => {
            const upper = c.toUpperCase();
            if (selectedGrade === 'XII') return upper.startsWith('XII') || upper.includes('12');
            if (selectedGrade === 'XI') return upper.startsWith('XI') || upper.includes('11');
            if (selectedGrade === 'X') return upper.startsWith('X.') || upper.startsWith('X-') || upper.includes('10');
            return false;
          });
        }
      }

      // 3. Category Filter
      let matchCategory = true;
      if (selectedCategory !== 'ALL') {
        matchCategory = sch.category === selectedCategory;
      }

      // 4. Status Filter
      let matchStatus = true;
      if (selectedStatus !== 'ALL') {
        const status = getScheduleStatus(sch);
        matchStatus = status.type === selectedStatus;
      }

      return matchSearch && matchGrade && matchCategory && matchStatus;
    });
  }, [sortedSchedules, searchQuery, selectedGrade, selectedCategory, selectedStatus, currentTime]);

  // Group schedules by Date for professional Day Header rendering
  const groupedByDate = useMemo(() => {
    const groups: { [date: string]: ExamSchedule[] } = {};
    filteredSchedules.forEach((sch) => {
      const d = sch.date || 'Tanpa Tanggal';
      if (!groups[d]) groups[d] = [];
      groups[d].push(sch);
    });
    return groups;
  }, [filteredSchedules]);

  // Categories available in current data
  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    schedules.forEach((s) => {
      if (s.category) set.add(s.category);
    });
    return Array.from(set);
  }, [schedules]);

  // Handle PDF Export using jsPDF and autoTable
  const handleExportPDF = () => {
    try {
      const doc = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4',
      });

      // Kop Resmi
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.text(schoolName.toUpperCase(), 148, 14, { align: 'center' });
      doc.setFontSize(11);
      doc.text('JADWAL RESMI PELAKSANAAN UJIAN CBT & ASESMEN SEKOLAH', 148, 20, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.text(schoolAddress, 148, 25, { align: 'center' });
      doc.setLineWidth(0.5);
      doc.line(14, 28, 283, 28);
      doc.setLineWidth(0.2);
      doc.line(14, 29, 283, 29);

      // Metadata Info
      const tanggalCetak = formatIndonesianFullDate(new Date().toISOString().split('T')[0]);
      doc.setFontSize(8);
      doc.text(`Sumber Data: Sistem Informasi SiMantri • Dikelola Resmi oleh Admin & Proktor CBT`, 14, 34);
      doc.text(`Dicetak pada: ${tanggalCetak}`, 283, 34, { align: 'right' });

      // Table Data
      const tableRows: any[] = [];
      let counter = 1;

      Object.entries(groupedByDate).forEach(([dateStr, items]) => {
        const fullDateName = formatIndonesianFullDate(dateStr);
        items.forEach((item) => {
          const status = getScheduleStatus(item);
          const targetText =
            item.targetClasses && item.targetClasses.length > 0
              ? item.targetClasses.join(', ')
              : 'Semua Kelas';

          const sessionLabel =
            item.sessions && item.sessions.length > 0
              ? ` (${item.sessions.length} Sesi Bergilir)`
              : '';

          tableRows.push([
            counter++,
            fullDateName,
            `${item.startTime || '07:30'} - ${item.endTime || '09:00'} WIB${sessionLabel}`,
            item.subjectName || '-',
            `${item.category || 'CBT'} - ${item.title || 'Ujian'}`,
            targetText,
            item.roomName || 'Ruang Lab CBT',
            status.label,
          ]);
        });
      });

      autoTable(doc, {
        startY: 37,
        head: [
          [
            'No',
            'Hari & Tanggal',
            'Waktu Pelaksanaan',
            'Mata Pelajaran',
            'Kategori & Judul Asesmen',
            'Jenjang / Target Kelas',
            'Ruang Ujian',
            'Status',
          ],
        ],
        body: tableRows,
        theme: 'grid',
        headStyles: {
          fillColor: [30, 41, 59], // Slate 800
          textColor: [255, 255, 255],
          fontSize: 8,
          fontStyle: 'bold',
          halign: 'center',
        },
        styles: {
          fontSize: 8,
          cellPadding: 2.5,
          valign: 'middle',
        },
        columnStyles: {
          0: { halign: 'center', cellWidth: 10 },
          1: { cellWidth: 38 },
          2: { halign: 'center', cellWidth: 38 },
          3: { fontStyle: 'bold', cellWidth: 42 },
          4: { cellWidth: 50 },
          5: { cellWidth: 40 },
          6: { halign: 'center', cellWidth: 28 },
          7: { halign: 'center', cellWidth: 23 },
        },
        didDrawPage: (data) => {
          doc.setFontSize(7);
          doc.setTextColor(150);
          doc.text(
            `Halaman ${data.pageNumber} • SiMantri SMAN 3 Tumijajar CBT Public Schedule View`,
            14,
            202
          );
        },
      });

      doc.save(`JADWAL_UJIAN_CBT_${new Date().toISOString().split('T')[0]}.pdf`);
    } catch (e) {
      console.error('Export PDF error:', e);
      window.print();
    }
  };

  // Keyboard shortcut Esc to close
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex justify-center p-2 sm:p-4 md:p-6 overflow-y-auto bg-slate-950/75 backdrop-blur-md select-none">
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 15 }}
          transition={{ duration: 0.22, ease: 'easeOut' }}
          className="relative w-full max-w-6xl my-auto max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-3rem)] bg-white rounded-3xl shadow-2xl border border-slate-200/90 flex flex-col overflow-hidden text-slate-800"
        >
          {/* Top Bar Header Resmi */}
          <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-5 sm:p-6 border-b border-indigo-900/40 shrink-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-indigo-600 to-sky-500 text-white flex items-center justify-center shadow-lg shadow-indigo-600/30 shrink-0 border border-white/20">
                  <Calendar className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/30 border border-indigo-400/40 text-indigo-200 text-[10px] font-black uppercase tracking-wider">
                      Informasi Publik Resmi
                    </span>
                    <span className="text-[11px] text-slate-300 font-mono">
                      Sinkronisasi Real-Time Manajemen Ujian
                    </span>
                  </div>
                  <h2 className="text-lg sm:text-xl md:text-2xl font-black tracking-tight text-white mt-0.5">
                    JADWAL LENGKAP PELAKSANAAN UJIAN CBT
                  </h2>
                  <p className="text-xs text-slate-300 leading-relaxed max-w-2xl mt-0.5 font-medium">
                    {schoolName} • Disusun dan dikelola secara terpusat oleh Admin, Operator, dan Proktor Ujian.
                  </p>
                </div>
              </div>

              {/* Action Buttons in Header */}
              <div className="flex items-center gap-2.5 self-end sm:self-center shrink-0">
                <button
                  type="button"
                  onClick={handleExportPDF}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/20 text-xs font-bold transition-all active:scale-95 shadow-sm"
                  title="Unduh Lembar Jadwal Resmi (PDF)"
                >
                  <Printer className="w-4 h-4 text-indigo-300" />
                  <span className="hidden sm:inline">Cetak / Unduh PDF</span>
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  className="p-2.5 rounded-xl bg-white/10 hover:bg-red-500/80 text-white border border-white/20 transition-all active:scale-95"
                  title="Tutup (Kembali)"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
          </div>

          {/* Search, Filter Toolbar & Stat Badges */}
          <div className="p-4 sm:p-5 bg-slate-50 border-b border-slate-200/80 space-y-3 shrink-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              {/* Search input */}
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Cari mata pelajaran / ujian..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-medium focus:outline-none focus:border-indigo-500 shadow-2xs"
                />
              </div>

              {/* Grade / Jenjang Filter */}
              <div className="relative">
                <select
                  value={selectedGrade}
                  onChange={(e) => setSelectedGrade(e.target.value as any)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:border-indigo-500 shadow-2xs cursor-pointer"
                >
                  <option value="ALL">Semua Jenjang / Kelas</option>
                  <option value="X">Kelas X (Fase E)</option>
                  <option value="XI">Kelas XI (Fase F)</option>
                  <option value="XII">Kelas XII (Fase F)</option>
                </select>
              </div>

              {/* Category Filter */}
              <div className="relative">
                <select
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:border-indigo-500 shadow-2xs cursor-pointer"
                >
                  <option value="ALL">Semua Kategori Ujian</option>
                  {availableCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              {/* Status Filter */}
              <div className="relative">
                <select
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value as any)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:border-indigo-500 shadow-2xs cursor-pointer"
                >
                  <option value="ALL">Semua Status Waktu</option>
                  <option value="ACTIVE">🟢 Sedang Berlangsung (Live)</option>
                  <option value="UPCOMING">🔵 Akan Datang</option>
                  <option value="FINISHED">⚪ Selesai</option>
                </select>
              </div>
            </div>

            {/* Quick summary badges */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 font-medium">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-slate-700">
                  Menampilkan {filteredSchedules.length} dari total {schedules.length} jadwal terdaftar
                </span>
                {(searchQuery || selectedGrade !== 'ALL' || selectedCategory !== 'ALL' || selectedStatus !== 'ALL') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedGrade('ALL');
                      setSelectedCategory('ALL');
                      setSelectedStatus('ALL');
                    }}
                    className="text-indigo-600 hover:text-indigo-800 font-bold underline cursor-pointer ml-1"
                  >
                    Reset Filter
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                  <span className="text-emerald-700 font-bold">Sedang Berlangsung</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-500" />
                  <span className="text-blue-700 font-bold">Akan Datang</span>
                </span>
              </div>
            </div>
          </div>

          {/* Table Container (Scrollable) */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 divide-y divide-slate-100">
            {filteredSchedules.length === 0 ? (
              /* EMPTY STATE */
              <div className="py-16 text-center space-y-3">
                <div className="w-16 h-16 rounded-2xl mx-auto bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 shadow-inner">
                  <Calendar className="w-8 h-8" />
                </div>
                <h3 className="text-base font-bold text-slate-800">
                  {schedules.length === 0
                    ? 'Jadwal Ujian Belum Tersedia'
                    : 'Tidak Ada Jadwal yang Cocok'}
                </h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                  {schedules.length === 0
                    ? 'Jadwal pelaksanaan ujian belum dipublikasikan oleh Admin/Proktor. Silakan cek kembali secara berkala menjelang periode asesmen.'
                    : 'Tidak ditemukan jadwal ujian yang sesuai dengan kriteria filter atau pencarian Anda. Silakan coba atur ulang filter pencarian.'}
                </p>
                {schedules.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedGrade('ALL');
                      setSelectedCategory('ALL');
                      setSelectedStatus('ALL');
                    }}
                    className="px-4 py-2 rounded-xl bg-slate-800 text-white font-bold text-xs hover:bg-slate-700 transition-all cursor-pointer"
                  >
                    Tampilkan Semua Jadwal
                  </button>
                )}
              </div>
            ) : (
              /* GROUPED SCHEDULE TABLE */
              <div className="space-y-6">
                {Object.entries(groupedByDate).map(([dateStr, items], groupIdx) => {
                  const fullDateName = formatIndonesianFullDate(dateStr);

                  return (
                    <div key={dateStr} className="space-y-3">
                      {/* Group Day Header */}
                      <div className="p-3 rounded-2xl bg-gradient-to-r from-slate-100 via-indigo-50/50 to-slate-100 border border-indigo-100 flex items-center justify-between">
                        <div className="flex items-center gap-2.5">
                          <span className="w-7 h-7 rounded-xl bg-indigo-600 text-white font-bold flex items-center justify-center text-xs shadow-xs">
                            {groupIdx + 1}
                          </span>
                          <div>
                            <span className="font-black text-slate-900 text-xs sm:text-sm">
                              {fullDateName}
                            </span>
                            <span className="text-[11px] text-slate-500 ml-2 font-medium">
                              ({items.length} Sesi Mata Pelajaran)
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Desktop / Tablet Responsive Table */}
                      <div className="overflow-x-auto rounded-2xl border border-slate-200/90 shadow-2xs">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="bg-slate-900 text-white font-bold text-[10.5px] uppercase tracking-wider">
                            <tr>
                              <th className="py-3 px-3.5 text-center w-12">No</th>
                              <th className="py-3 px-4">Waktu Pelaksanaan</th>
                              <th className="py-3 px-4">Mata Pelajaran &amp; Paket</th>
                              <th className="py-3 px-4">Jenjang / Target Kelas</th>
                              <th className="py-3 px-4">Ruang Ujian</th>
                              <th className="py-3 px-4 text-center">Status Jadwal</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 font-medium">
                            {items.map((item, itemIdx) => {
                              const status = getScheduleStatus(item);
                              const targetText =
                                item.targetClasses && item.targetClasses.length > 0
                                  ? item.targetClasses.join(', ')
                                  : 'Semua Kelas';

                              const isZebra = itemIdx % 2 === 1;

                              return (
                                <tr
                                  key={item.id || `${dateStr}_${itemIdx}`}
                                  className={`transition-colors hover:bg-indigo-50/40 ${
                                    status.isLive
                                      ? 'bg-emerald-50/40 font-semibold'
                                      : isZebra
                                      ? 'bg-slate-50/60'
                                      : 'bg-white'
                                  }`}
                                >
                                  {/* No */}
                                  <td className="py-3.5 px-3.5 text-center font-mono text-slate-500 text-xs">
                                    {itemIdx + 1}
                                  </td>

                                  {/* Waktu Pelaksanaan */}
                                  <td className="py-3.5 px-4 whitespace-nowrap">
                                    <div className="flex items-center gap-1.5 font-bold text-slate-900">
                                      <Clock className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                                      <span className="font-mono">
                                        {item.startTime || '07:30'} - {item.endTime || '09:00'} WIB
                                      </span>
                                    </div>
                                    <div className="text-[10px] text-slate-500 mt-0.5 flex items-center gap-1">
                                      <span>Durasi: {item.durationMinutes || 90} Menit</span>
                                      {item.sessions && item.sessions.length > 0 && (
                                        <span className="font-bold text-indigo-600">
                                          • {item.sessions.length} Sesi Bergilir
                                        </span>
                                      )}
                                    </div>
                                  </td>

                                  {/* Mata Pelajaran & Nama Ujian */}
                                  <td className="py-3.5 px-4">
                                    <div className="font-bold text-slate-900 text-xs sm:text-sm">
                                      {item.subjectName}
                                    </div>
                                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                      <span className="px-2 py-0.2 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] font-black uppercase">
                                        {item.category || 'CBT'}
                                      </span>
                                      <span className="text-[11px] text-slate-600 truncate max-w-xs">
                                        {item.title}
                                      </span>
                                      {item.paketUjian && (
                                        <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                          Paket {item.paketUjian}
                                        </span>
                                      )}
                                    </div>
                                  </td>

                                  {/* Target Peserta / Kelas */}
                                  <td className="py-3.5 px-4">
                                    <div className="flex items-center gap-1 text-slate-700 font-semibold">
                                      <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                      <span className="text-xs">{targetText}</span>
                                    </div>
                                  </td>

                                  {/* Ruang Ujian */}
                                  <td className="py-3.5 px-4">
                                    <div className="flex items-center gap-1.5 text-slate-700">
                                      <Laptop className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                      <span className="text-xs font-medium">
                                        {item.roomName || 'Ruang Lab CBT / Kelas'}
                                      </span>
                                    </div>
                                  </td>

                                  {/* Status */}
                                  <td className="py-3.5 px-4 text-center whitespace-nowrap">
                                    <span
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-bold border ${status.badgeClass}`}
                                    >
                                      {status.isLive && (
                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                                      )}
                                      <span>{status.label}</span>
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Modal Footer / Navigation */}
          <div className="p-4 sm:p-5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
            <div className="text-[11px] text-slate-500 text-center sm:text-left leading-relaxed">
              <strong>Catatan:</strong> Siswa diharapkan hadir di ruang ujian 15 menit sebelum waktu dimulai. Token rilis akan diumumkan oleh Pengawas Ruang.
            </div>

            <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
              <button
                type="button"
                onClick={onClose}
                className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs shadow-md transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-1.5"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Kembali ke Halaman Utama</span>
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
