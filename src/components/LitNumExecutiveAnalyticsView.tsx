import React, { useState, useMemo } from 'react';
import { useApp } from '../context/AppContext';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid,
  Cell,
  PieChart,
  Pie,
} from 'recharts';
import {
  BookOpen,
  Calculator,
  Award,
  Users,
  TrendingUp,
  Download,
  FileText,
  Search,
  Filter,
  RefreshCw,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Layers,
  Database,
  Printer,
  Sliders,
  Check,
  Info,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import {
  buildUnifiedLitNumDataset,
  UnifiedLitNumStudentProfile,
  LitNumExecutiveStats,
  exportExecutiveLitNumPdfReport,
  exportExecutiveLitNumExcelReport,
  getLitNumCategory,
  LitNumCategory,
  LitNumDomainFilter,
} from '../utils/litnumExecutiveEngine';
import { allocateAccuratePercentages, roundAccuratePercent } from '../utils/masterDataMatcher';
import { calculateNextYearRaporPendidikanEstimation } from '../utils/raportPendidikanEstimator';
import { buildSmartRaporRecommendations } from '../utils/raporRecommendationEngine';
import { TablePagination } from './TablePagination';

export const LitNumExecutiveAnalyticsView: React.FC = () => {
  const { state, currentUser, showToast } = useApp();

  const [activeDomain, setActiveDomain] = useState<LitNumDomainFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTingkat, setSelectedTingkat] = useState<string>('ALL');
  const [selectedClass, setSelectedClass] = useState<string>('ALL');
  const [selectedSource, setSelectedSource] = useState<string>('ALL');
  const [selectedCapaian, setSelectedCapaian] = useState<string>('ALL');

  // Sorting state
  const [sortField, setSortField] = useState<'nama' | 'kelas' | 'nis' | 'literasi' | 'numerasi' | 'combined'>('kelas');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');

  // Pagination state
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(10);

  // Modal Detail Student
  const [inspectStudent, setInspectStudent] = useState<UnifiedLitNumStudentProfile | null>(null);

  // Build unified dataset strictly synced with Master Data Siswa & Kelas
  const { profiles: rawProfiles, stats: initialStats } = useMemo(() => {
    return buildUnifiedLitNumDataset(
      state?.litnumRecords || [],
      state?.assessments || [],
      state?.students || [],
      state?.classes || []
    );
  }, [state?.litnumRecords, state?.assessments, state?.students, state?.classes]);

  const latestRaporDoc = useMemo(() => {
    const docs = [...(state?.raportPendidikanDocs || [])].sort((a, b) => b.tahun - a.tahun);
    return docs.length > 0 ? docs[0] : null;
  }, [state?.raportPendidikanDocs]);

  const estimationSummary = useMemo(
    () =>
      calculateNextYearRaporPendidikanEstimation(
        state?.litnumRecords || [],
        state?.raportPendidikanDocs || [],
        state?.assessments || [],
        state?.students || [],
        state?.classes || [],
        latestRaporDoc?.id
      ),
    [state?.litnumRecords, state?.raportPendidikanDocs, state?.assessments, state?.students, state?.classes, latestRaporDoc?.id]
  );

  const smartRecSummary = useMemo(
    () => buildSmartRaporRecommendations(latestRaporDoc, estimationSummary),
    [latestRaporDoc, estimationSummary]
  );

  const visibleSmartRecs = useMemo(() => {
    const list = smartRecSummary.recommendations;
    if (activeDomain === 'literasi') return list.filter((r) => r.domain === 'literasi' || r.domain === 'pembelajaran');
    if (activeDomain === 'numerasi') return list.filter((r) => r.domain === 'numerasi' || r.domain === 'pembelajaran');
    return list;
  }, [smartRecSummary.recommendations, activeDomain]);

  // Scoped registered students (by Tingkat, Kelas, and Search only — preserves accurate participation denominator)
  const scopedRegisteredProfiles = useMemo(() => {
    return rawProfiles.filter((p) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = p.nama.toLowerCase().includes(q);
        const matchNis = p.nis.toLowerCase().includes(q) || p.nisn.toLowerCase().includes(q);
        const matchClass = p.kelas.toLowerCase().includes(q);
        if (!matchName && !matchNis && !matchClass) return false;
      }
      if (selectedTingkat !== 'ALL' && p.tingkat !== selectedTingkat) return false;
      if (selectedClass !== 'ALL' && p.kelas !== selectedClass) return false;
      return true;
    });
  }, [rawProfiles, searchQuery, selectedTingkat, selectedClass]);

  // Apply full filters (including active domain separation, source, and capaian)
  const filteredProfiles = useMemo(() => {
    return scopedRegisteredProfiles.filter((p) => {
      if (activeDomain === 'literasi' && p.literasiScore === null) return false;
      if (activeDomain === 'numerasi' && p.numerasiScore === null) return false;

      if (selectedSource !== 'ALL' && p.primarySource !== selectedSource) return false;

      if (selectedCapaian !== 'ALL') {
        const domainScore =
          activeDomain === 'literasi'
            ? p.literasiScore
            : activeDomain === 'numerasi'
            ? p.numerasiScore
            : p.combinedAverage;
        const domainCap =
          activeDomain === 'literasi'
            ? p.capaianLiterasi
            : activeDomain === 'numerasi'
            ? p.capaianNumerasi
            : p.overallCapaian;

        if (selectedCapaian === 'MIN_COMPETENCE') {
          if (domainScore === null || domainScore < 70) return false;
        } else if (selectedCapaian === 'NEEDS_SUPPORT') {
          if (domainScore === null || domainScore >= 70) return false;
        } else {
          if (domainCap !== selectedCapaian) return false;
        }
      }

      return true;
    });
  }, [scopedRegisteredProfiles, activeDomain, selectedSource, selectedCapaian]);

  // Sort profiles
  const sortedProfiles = useMemo(() => {
    return [...filteredProfiles].sort((a, b) => {
      let valA: any = 0;
      let valB: any = 0;

      if (sortField === 'nama') {
        valA = a.nama;
        valB = b.nama;
        return sortDirection === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      if (sortField === 'kelas') {
        valA = a.kelas;
        valB = b.kelas;
        return sortDirection === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      if (sortField === 'nis') {
        valA = a.nis;
        valB = b.nis;
        return sortDirection === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      if (sortField === 'literasi') {
        valA = a.literasiScore ?? -1;
        valB = b.literasiScore ?? -1;
      } else if (sortField === 'numerasi') {
        valA = a.numerasiScore ?? -1;
        valB = b.numerasiScore ?? -1;
      } else if (sortField === 'combined') {
        valA = a.combinedAverage ?? -1;
        valB = b.combinedAverage ?? -1;
      }

      if (valA === valB) return a.nama.localeCompare(b.nama);
      return sortDirection === 'asc' ? valA - valB : valB - valA;
    });
  }, [filteredProfiles, sortField, sortDirection]);

  // Pagination calculation (Default 10 per table)
  const isAll = pageSize === -1 || pageSize >= sortedProfiles.length;
  const totalPages = isAll ? 1 : Math.ceil(sortedProfiles.length / pageSize) || 1;
  const paginatedProfiles = useMemo(() => {
    if (isAll) return sortedProfiles;
    const start = (currentPage - 1) * pageSize;
    return sortedProfiles.slice(start, start + pageSize);
  }, [sortedProfiles, currentPage, pageSize, isAll]);

  // Re-calculate stats accurately on active scope + filters
  const activeStats: LitNumExecutiveStats = useMemo(() => {
    const isUnfiltered =
      activeDomain === 'all' &&
      !searchQuery.trim() &&
      selectedTingkat === 'ALL' &&
      selectedClass === 'ALL' &&
      selectedSource === 'ALL' &&
      selectedCapaian === 'ALL';

    if (isUnfiltered) {
      return initialStats;
    }

    const totalRegisteredStudents = scopedRegisteredProfiles.length;
    const tested = filteredProfiles.filter((p) => p.combinedAverage !== null);
    const totalTestedStudents = tested.length;
    const participationRate = totalRegisteredStudents > 0
      ? roundAccuratePercent((totalTestedStudents / totalRegisteredStudents) * 100, 1)
      : 0;

    const litScores = filteredProfiles.map((p) => p.literasiScore).filter((s): s is number => s !== null);
    const numScores = filteredProfiles.map((p) => p.numerasiScore).filter((s): s is number => s !== null);
    const combinedScores = tested.map((p) => p.combinedAverage!).filter((s) => !isNaN(s));

    const avgLiterasiScore = litScores.length > 0 ? roundAccuratePercent(litScores.reduce((a, b) => a + b, 0) / litScores.length, 1) : 0;
    const avgNumerasiScore = numScores.length > 0 ? roundAccuratePercent(numScores.reduce((a, b) => a + b, 0) / numScores.length, 1) : 0;
    const overallAverageScore = combinedScores.length > 0 ? roundAccuratePercent(combinedScores.reduce((a, b) => a + b, 0) / combinedScores.length, 1) : 0;

    let mahirCount = 0;
    let cakapCount = 0;
    let dasarCount = 0;
    let intervensiCount = 0;

    tested.forEach((p) => {
      if (p.overallCapaian === 'Mahir') mahirCount++;
      else if (p.overallCapaian === 'Cakap') cakapCount++;
      else if (p.overallCapaian === 'Dasar') dasarCount++;
      else if (p.overallCapaian === 'Perlu Intervensi Khusus') intervensiCount++;
    });

    const [mahirPercent, cakapPercent, dasarPercent, intervensiPercent] = allocateAccuratePercentages([
      mahirCount,
      cakapCount,
      dasarCount,
      intervensiCount,
    ], 1);

    const minCompetenceCount = mahirCount + cakapCount;
    const minCompetenceRate = totalTestedStudents > 0 ? roundAccuratePercent((minCompetenceCount / totalTestedStudents) * 100, 1) : 0;

    let cbtOnlyCount = 0;
    let excelOnlyCount = 0;
    let dualSyncedCount = 0;
    tested.forEach((p) => {
      if (p.primarySource === 'multi_source_synced') dualSyncedCount++;
      else if (p.primarySource === 'google_form_excel') excelOnlyCount++;
      else cbtOnlyCount++;
    });

    const filteredClassMap = new Map<string, UnifiedLitNumStudentProfile[]>();
    filteredProfiles.forEach((p) => {
      const list = filteredClassMap.get(p.kelas) || [];
      list.push(p);
      filteredClassMap.set(p.kelas, list);
    });
    const classBreakdown = Array.from(filteredClassMap.entries()).map(([kelas, members]) => {
      const testedM = members.filter((m) => m.combinedAverage !== null);
      const l = members.map((m) => m.literasiScore).filter((s): s is number => s !== null);
      const n = members.map((m) => m.numerasiScore).filter((s): s is number => s !== null);
      const c = testedM.map((m) => m.combinedAverage!).filter((s) => !isNaN(s));
      const minComp = testedM.filter((m) => m.meetsMinCompetence).length;
      return {
        kelas,
        totalStudents: members.length,
        testedStudents: testedM.length,
        avgLiterasi: l.length > 0 ? roundAccuratePercent(l.reduce((a, b) => a + b, 0) / l.length, 1) : 0,
        avgNumerasi: n.length > 0 ? roundAccuratePercent(n.reduce((a, b) => a + b, 0) / n.length, 1) : 0,
        avgCombined: c.length > 0 ? roundAccuratePercent(c.reduce((a, b) => a + b, 0) / c.length, 1) : 0,
        minCompetenceRate: testedM.length > 0 ? roundAccuratePercent((minComp / testedM.length) * 100, 1) : 0,
      };
    });

    return {
      totalRegisteredStudents,
      totalTestedStudents,
      participationRate,
      avgLiterasiScore,
      avgNumerasiScore,
      overallAverageScore,
      minCompetenceRate,
      unmatchedRecordsCount: initialStats.unmatchedRecordsCount,
      unmatchedSampleNames: initialStats.unmatchedSampleNames,
      categoryDistribution: {
        mahirCount,
        mahirPercent,
        cakapCount,
        cakapPercent,
        dasarCount,
        dasarPercent,
        intervensiCount,
        intervensiPercent,
      },
      literasiCategories: {
        mahir: filteredProfiles.filter((p) => p.capaianLiterasi === 'Mahir').length,
        cakap: filteredProfiles.filter((p) => p.capaianLiterasi === 'Cakap').length,
        dasar: filteredProfiles.filter((p) => p.capaianLiterasi === 'Dasar').length,
        intervensi: filteredProfiles.filter((p) => p.capaianLiterasi === 'Perlu Intervensi Khusus').length,
      },
      numerasiCategories: {
        mahir: filteredProfiles.filter((p) => p.capaianNumerasi === 'Mahir').length,
        cakap: filteredProfiles.filter((p) => p.capaianNumerasi === 'Cakap').length,
        dasar: filteredProfiles.filter((p) => p.capaianNumerasi === 'Dasar').length,
        intervensi: filteredProfiles.filter((p) => p.capaianNumerasi === 'Perlu Intervensi Khusus').length,
      },
      sourceMetrics: {
        cbtOnlyCount,
        excelOnlyCount,
        dualSyncedCount,
      },
      classBreakdown,
    };
  }, [
    activeDomain,
    searchQuery,
    selectedTingkat,
    selectedClass,
    selectedSource,
    selectedCapaian,
    scopedRegisteredProfiles,
    filteredProfiles,
    initialStats,
  ]);

  // Chart 1: Donut Chart Data for active domain (Literasi, Numerasi, or Gabungan)
  const domainCounts = useMemo(() => {
    if (activeDomain === 'literasi') {
      const { mahir, cakap, dasar, intervensi } = activeStats.literasiCategories;
      const tot = mahir + cakap + dasar + intervensi;
      const [mahirPercent, cakapPercent, dasarPercent, intervensiPercent] = allocateAccuratePercentages([
        mahir,
        cakap,
        dasar,
        intervensi,
      ], 1);
      const minCompetenceRate = tot > 0 ? roundAccuratePercent(((mahir + cakap) / tot) * 100, 1) : 0;
      return {
        testedCount: tot,
        minCompetenceRate,
        mahirCount: mahir,
        mahirPercent,
        cakapCount: cakap,
        cakapPercent,
        dasarCount: dasar,
        dasarPercent,
        intervensiCount: intervensi,
        intervensiPercent,
      };
    }
    if (activeDomain === 'numerasi') {
      const { mahir, cakap, dasar, intervensi } = activeStats.numerasiCategories;
      const tot = mahir + cakap + dasar + intervensi;
      const [mahirPercent, cakapPercent, dasarPercent, intervensiPercent] = allocateAccuratePercentages([
        mahir,
        cakap,
        dasar,
        intervensi,
      ], 1);
      const minCompetenceRate = tot > 0 ? roundAccuratePercent(((mahir + cakap) / tot) * 100, 1) : 0;
      return {
        testedCount: tot,
        minCompetenceRate,
        mahirCount: mahir,
        mahirPercent,
        cakapCount: cakap,
        cakapPercent,
        dasarCount: dasar,
        dasarPercent,
        intervensiCount: intervensi,
        intervensiPercent,
      };
    }
    return {
      testedCount: activeStats.totalTestedStudents,
      minCompetenceRate: activeStats.minCompetenceRate,
      ...activeStats.categoryDistribution,
    };
  }, [activeDomain, activeStats]);

  const pieSpectrumData = useMemo(() => {
    return [
      { name: 'Mahir (85%–100%)', value: domainCounts.mahirCount, pct: domainCounts.mahirPercent, color: '#4f46e5' },
      { name: 'Cakap (70%–84.9%)', value: domainCounts.cakapCount, pct: domainCounts.cakapPercent, color: '#0ea5e9' },
      { name: 'Dasar (40%–69.9%)', value: domainCounts.dasarCount, pct: domainCounts.dasarPercent, color: '#f59e0b' },
      { name: 'Perlu Intervensi (<40%)', value: domainCounts.intervensiCount, pct: domainCounts.intervensiPercent, color: '#ef4444' },
    ].filter((item) => item.value > 0);
  }, [domainCounts]);

  // Chart 2: Per-Class Bar Chart Data
  const barClassData = useMemo(() => {
    // Group active filtered profiles by class
    const map = new Map<string, { litSum: number; litCount: number; numSum: number; numCount: number; combSum: number; combCount: number; count: number }>();
    filteredProfiles.forEach((p) => {
      const entry = map.get(p.kelas) || { litSum: 0, litCount: 0, numSum: 0, numCount: 0, combSum: 0, combCount: 0, count: 0 };
      if (p.literasiScore !== null) {
        entry.litSum += p.literasiScore;
        entry.litCount++;
      }
      if (p.numerasiScore !== null) {
        entry.numSum += p.numerasiScore;
        entry.numCount++;
      }
      if (p.combinedAverage !== null) {
        entry.combSum += p.combinedAverage;
        entry.combCount++;
      }
      entry.count++;
      map.set(p.kelas, entry);
    });

    const result = Array.from(map.entries()).map(([kelas, v]) => ({
      kelas,
      Literasi: v.litCount > 0 ? roundAccuratePercent(v.litSum / v.litCount, 1) : 0,
      Numerasi: v.numCount > 0 ? roundAccuratePercent(v.numSum / v.numCount, 1) : 0,
      Gabungan: v.combCount > 0 ? roundAccuratePercent(v.combSum / v.combCount, 1) : 0,
      Siswa: v.count,
    }));

    result.sort((a, b) => a.kelas.localeCompare(b.kelas));
    return result;
  }, [filteredProfiles]);

  // Handle Sort Toggle
  const handleSort = (field: 'nama' | 'kelas' | 'nis' | 'literasi' | 'numerasi' | 'combined') => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };

  // Export handlers (supporting separated Literasi, Numerasi, or Gabungan)
  const handleExportPDF = async (domain: LitNumDomainFilter = activeDomain) => {
    const label = domain === 'literasi' ? 'Literasi' : domain === 'numerasi' ? 'Numerasi' : 'Literasi & Numerasi';
    showToast(`Menyiapkan PDF ${label}`, 'Mengolah laporan PDF ukuran F4...', 'info');
    try {
      const filterDesc = selectedClass !== 'ALL'
        ? `Kelas ${selectedClass}`
        : selectedTingkat !== 'ALL'
        ? `Tingkat ${selectedTingkat}`
        : 'Seluruh Kelas';
      const baseList = domain === activeDomain ? filteredProfiles : rawProfiles.filter((p) => {
        if (selectedTingkat !== 'ALL' && p.tingkat !== selectedTingkat) return false;
        if (selectedClass !== 'ALL' && p.kelas !== selectedClass) return false;
        if (domain === 'literasi') return p.literasiScore !== null;
        if (domain === 'numerasi') return p.numerasiScore !== null;
        return true;
      });
      await exportExecutiveLitNumPdfReport(baseList, initialStats, state?.schoolInfo, filterDesc, domain, {
        currentUser,
        teachers: state?.teachers || [],
      });
      showToast(`PDF ${label} Siap`, `Laporan ${label} berhasil diunduh.`, 'success');
    } catch (err) {
      console.error('PDF Export Error:', err);
      showToast('Gagal Mengunduh PDF', 'Terjadi kesalahan saat memproses laporan PDF.', 'error');
    }
  };

  const handleExportExcel = (domain: LitNumDomainFilter = activeDomain) => {
    const label = domain === 'literasi' ? 'Literasi' : domain === 'numerasi' ? 'Numerasi' : 'Literasi & Numerasi';
    try {
      const baseList = domain === activeDomain ? filteredProfiles : rawProfiles.filter((p) => {
        if (selectedTingkat !== 'ALL' && p.tingkat !== selectedTingkat) return false;
        if (selectedClass !== 'ALL' && p.kelas !== selectedClass) return false;
        if (domain === 'literasi') return p.literasiScore !== null;
        if (domain === 'numerasi') return p.numerasiScore !== null;
        return true;
      });
      exportExecutiveLitNumExcelReport(baseList, initialStats, state?.schoolInfo, domain);
      showToast(`Excel ${label} Berhasil`, `File Excel laporan ${label} berhasil diunduh.`, 'success');
    } catch (err) {
      console.error('Excel Export Error:', err);
      showToast('Gagal Mengunduh Excel', 'Terjadi kesalahan saat membuat file spreadsheet.', 'error');
    }
  };

  // Render Badge helper
  const renderCapaianBadge = (capaian: LitNumCategory | 'Belum Mengikuti') => {
    switch (capaian) {
      case 'Mahir':
        return <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-black bg-indigo-100 text-indigo-900 border border-indigo-200 shadow-2xs">Mahir</span>;
      case 'Cakap':
        return <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-black bg-sky-100 text-sky-900 border border-sky-200 shadow-2xs">Cakap</span>;
      case 'Dasar':
        return <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-black bg-amber-100 text-amber-900 border border-amber-200 shadow-2xs">Dasar</span>;
      case 'Perlu Intervensi Khusus':
        return <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-black bg-rose-100 text-rose-900 border border-rose-200 shadow-2xs">Perlu Intervensi</span>;
      default:
        return <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-slate-100 text-slate-500 border border-slate-200">Belum Tes</span>;
    }
  };

  const renderSourceBadge = (source: 'cbt_system' | 'google_form_excel' | 'multi_source_synced') => {
    switch (source) {
      case 'multi_source_synced':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-100 text-purple-900 border border-purple-200" title="Data dari CBT SiMantri dan Upload Excel">
            <Sparkles className="w-2.5 h-2.5 text-purple-600" />
            <span>CBT &amp; Excel</span>
          </span>
        );
      case 'google_form_excel':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-200" title="Sumber dari unggahan file Excel">
            <Layers className="w-2.5 h-2.5 text-amber-600" />
            <span>Upload Excel</span>
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-200" title="Sumber dari pengerjaan langsung di CBT SiMantri">
            <ShieldCheck className="w-2.5 h-2.5 text-emerald-600" />
            <span>CBT Live</span>
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. HEADER BANNER & SEPARATED EXPORT CONTROLS */}
      <div className="p-6 sm:p-7 rounded-3xl bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white shadow-xl relative overflow-hidden border border-indigo-800/50">
        <div className="absolute top-0 right-0 p-8 opacity-10 pointer-events-none">
          <Award className="w-64 h-64 text-indigo-300" />
        </div>

        <div className="relative z-10 flex flex-col xl:flex-row xl:items-center justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-3 py-1 rounded-full text-xs font-black bg-amber-400 text-slate-950 uppercase tracking-wide flex items-center gap-1.5 shadow-xs">
                <Award className="w-3.5 h-3.5 text-slate-950" />
                <span>Analisis Literasi &amp; Numerasi</span>
              </span>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-white/10 text-indigo-200 border border-white/20">
                {state?.schoolInfo?.namaSekolah || 'SMAN 3 Tumijajar'}
              </span>
              <span className="px-3 py-1 rounded-full text-xs font-black bg-emerald-500 text-white flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />
                <span>CBT &amp; Excel Terhubung</span>
              </span>
            </div>

            <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
              {activeDomain === 'literasi'
                ? 'Laporan Khusus Literasi Siswa'
                : activeDomain === 'numerasi'
                ? 'Laporan Khusus Numerasi Siswa'
                : 'Laporan Analisis Literasi & Numerasi'}
            </h2>

            <p className="text-xs sm:text-sm text-indigo-200/90 leading-relaxed font-medium">
              Pantau dan unduh laporan hasil Literasi dan Numerasi secara terpisah atau gabungan. Data otomatis tergabung dari CBT SiMantri dan file Excel.
            </p>
          </div>

          {/* Separated Export Actions: PDF & Excel per Domain */}
          <div className="flex flex-col gap-2 w-full xl:w-auto shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-indigo-200 mr-1 flex items-center gap-1">
                <Printer className="w-3.5 h-3.5" /> PDF Resmi:
              </span>
              <button
                type="button"
                onClick={() => handleExportPDF('literasi')}
                className="px-3 py-1.5 bg-indigo-500 hover:bg-indigo-600 text-white font-bold text-xs rounded-xl shadow-xs transition-all cursor-pointer flex-1 sm:flex-initial text-center"
              >
                PDF Literasi
              </button>
              <button
                type="button"
                onClick={() => handleExportPDF('numerasi')}
                className="px-3 py-1.5 bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all cursor-pointer flex-1 sm:flex-initial text-center"
              >
                PDF Numerasi
              </button>
              <button
                type="button"
                onClick={() => handleExportPDF('all')}
                className="px-3 py-1.5 bg-white/15 hover:bg-white/25 text-white font-bold text-xs rounded-xl border border-white/20 transition-all cursor-pointer flex-1 sm:flex-initial text-center"
              >
                PDF Gabungan
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-emerald-200 mr-1 flex items-center gap-1">
                <Download className="w-3.5 h-3.5" /> File Excel:
              </span>
              <button
                type="button"
                onClick={() => handleExportExcel('literasi')}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all cursor-pointer flex-1 sm:flex-initial text-center"
              >
                Excel Literasi
              </button>
              <button
                type="button"
                onClick={() => handleExportExcel('numerasi')}
                className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all cursor-pointer flex-1 sm:flex-initial text-center"
              >
                Excel Numerasi
              </button>
              <button
                type="button"
                onClick={() => handleExportExcel('all')}
                className="px-3 py-1.5 bg-white/15 hover:bg-white/25 text-white font-bold text-xs rounded-xl border border-white/20 transition-all cursor-pointer flex-1 sm:flex-initial text-center"
              >
                Excel Gabungan
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 1B. DOMAIN SEPARATION SWITCHER (GABUNGAN vs LITERASI vs NUMERASI) */}
      <div className="p-2 rounded-2xl bg-white border border-slate-200 shadow-xs flex flex-wrap items-center gap-2">
        <span className="text-xs font-extrabold text-slate-500 px-2">Tampilkan Data:</span>
        <button
          type="button"
          onClick={() => { setActiveDomain('all'); setCurrentPage(1); }}
          className={`px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center justify-center gap-1.5 flex-1 sm:flex-initial ${
            activeDomain === 'all'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <Layers className="w-3.5 h-3.5 shrink-0" />
          <span>Semua (Gabungan)</span>
        </button>
        <button
          type="button"
          onClick={() => { setActiveDomain('literasi'); setCurrentPage(1); }}
          className={`px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center justify-center gap-1.5 flex-1 sm:flex-initial ${
            activeDomain === 'literasi'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'bg-indigo-50 text-indigo-800 hover:bg-indigo-100 border border-indigo-200'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5 shrink-0" />
          <span>Khusus Literasi</span>
        </button>
        <button
          type="button"
          onClick={() => { setActiveDomain('numerasi'); setCurrentPage(1); }}
          className={`px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center justify-center gap-1.5 flex-1 sm:flex-initial ${
            activeDomain === 'numerasi'
              ? 'bg-teal-600 text-white shadow-sm'
              : 'bg-teal-50 text-teal-800 hover:bg-teal-100 border border-teal-200'
          }`}
        >
          <Calculator className="w-3.5 h-3.5 shrink-0" />
          <span>Khusus Numerasi</span>
        </button>
      </div>

      {/* 2. STATISTIC SUMMARY CARDS (ALL RATES IN ACCURATE %) */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${activeDomain === 'all' ? 'lg:grid-cols-3 xl:grid-cols-5' : 'lg:grid-cols-3'} gap-4`}>
        {/* Card 1: Total Peserta */}
        <div className="p-5 rounded-3xl bg-white border border-slate-200/80 shadow-xs hover:shadow-md transition-all flex flex-col justify-between relative overflow-hidden group">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 block">
                {activeDomain === 'literasi'
                  ? 'Peserta Literasi'
                  : activeDomain === 'numerasi'
                  ? 'Peserta Numerasi'
                  : 'Total Peserta Teruji'}
              </span>
              <h3 className="text-3xl font-black text-slate-900 mt-1 font-mono tabular-nums">{domainCounts.testedCount}</h3>
              <span className="text-xs text-slate-500 font-semibold mt-0.5 block">
                dari {activeStats.totalRegisteredStudents} siswa terdaftar
              </span>
            </div>
            <div className="p-3 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-700 shadow-2xs shrink-0">
              <Users className="w-6 h-6" />
            </div>
          </div>
          <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between text-xs">
            <span className="text-slate-600 font-medium">Partisipasi:</span>
            <span className="font-mono font-black text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-200 tabular-nums">
              {activeStats.totalRegisteredStudents > 0
                ? roundAccuratePercent((domainCounts.testedCount / activeStats.totalRegisteredStudents) * 100, 1)
                : 0}%
            </span>
          </div>
        </div>

        {/* Card 2: Literasi (%) */}
        {activeDomain !== 'numerasi' && (
          <div className="p-5 rounded-3xl bg-white border border-slate-200/80 shadow-xs hover:shadow-md transition-all flex flex-col justify-between relative overflow-hidden group">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[11px] font-black uppercase tracking-wider text-sky-700 block">Rata-rata Literasi (%)</span>
                <h3 className="text-3xl font-black text-sky-900 mt-1 font-mono tabular-nums">{activeStats.avgLiterasiScore}%</h3>
                <span className="text-xs text-slate-500 font-semibold mt-0.5 block">
                  Kategori:{' '}
                  <strong>
                    {activeStats.literasiCategories.mahir +
                      activeStats.literasiCategories.cakap +
                      activeStats.literasiCategories.dasar +
                      activeStats.literasiCategories.intervensi >
                    0
                      ? getLitNumCategory(activeStats.avgLiterasiScore)
                      : 'Belum Ada Data'}
                  </strong>
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-sky-50 border border-sky-200 text-sky-700 shadow-2xs shrink-0">
                <BookOpen className="w-6 h-6" />
              </div>
            </div>
            <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between text-xs">
              <span className="text-slate-600 font-medium">Mahir + Cakap:</span>
              <span className="font-mono font-black text-sky-800 bg-sky-50 px-2 py-0.5 rounded-md border border-sky-200 tabular-nums">
                {activeStats.literasiCategories.mahir + activeStats.literasiCategories.cakap} Siswa
              </span>
            </div>
          </div>
        )}

        {/* Card 3: Numerasi (%) */}
        {activeDomain !== 'literasi' && (
          <div className="p-5 rounded-3xl bg-white border border-slate-200/80 shadow-xs hover:shadow-md transition-all flex flex-col justify-between relative overflow-hidden group">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[11px] font-black uppercase tracking-wider text-teal-700 block">Rata-rata Numerasi (%)</span>
                <h3 className="text-3xl font-black text-teal-900 mt-1 font-mono tabular-nums">{activeStats.avgNumerasiScore}%</h3>
                <span className="text-xs text-slate-500 font-semibold mt-0.5 block">
                  Kategori:{' '}
                  <strong>
                    {activeStats.numerasiCategories.mahir +
                      activeStats.numerasiCategories.cakap +
                      activeStats.numerasiCategories.dasar +
                      activeStats.numerasiCategories.intervensi >
                    0
                      ? getLitNumCategory(activeStats.avgNumerasiScore)
                      : 'Belum Ada Data'}
                  </strong>
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-teal-50 border border-teal-200 text-teal-700 shadow-2xs shrink-0">
                <Calculator className="w-6 h-6" />
              </div>
            </div>
            <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between text-xs">
              <span className="text-slate-600 font-medium">Mahir + Cakap:</span>
              <span className="font-mono font-black text-teal-800 bg-teal-50 px-2 py-0.5 rounded-md border border-teal-200 tabular-nums">
                {activeStats.numerasiCategories.mahir + activeStats.numerasiCategories.cakap} Siswa
              </span>
            </div>
          </div>
        )}

        {/* Card 3B: Rata-rata Gabungan LitNum (%) in All Mode */}
        {activeDomain === 'all' && (
          <div className="p-5 rounded-3xl bg-white border border-indigo-200/80 shadow-xs hover:shadow-md transition-all flex flex-col justify-between relative overflow-hidden group">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[11px] font-black uppercase tracking-wider text-indigo-700 block">Rata-rata Gabungan (%)</span>
                <h3 className="text-3xl font-black text-indigo-900 mt-1 font-mono tabular-nums">{activeStats.overallAverageScore}%</h3>
                <span className="text-xs text-slate-500 font-semibold mt-0.5 block">
                  Kategori:{' '}
                  <strong>
                    {activeStats.totalTestedStudents > 0
                      ? getLitNumCategory(activeStats.overallAverageScore)
                      : 'Belum Ada Data'}
                  </strong>
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-700 shadow-2xs shrink-0">
                <TrendingUp className="w-6 h-6" />
              </div>
            </div>
            <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between text-xs">
              <span className="text-slate-600 font-medium">Gabungan Lit + Num:</span>
              <span className="font-mono font-black text-indigo-800 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-200 tabular-nums">
                {activeStats.totalTestedStudents} Siswa
              </span>
            </div>
          </div>
        )}

        {/* Card 4: Kompetensi Minimum Kemendikdasmen (>= 70%) */}
        <div className="p-5 rounded-3xl bg-white border border-slate-200/80 shadow-xs hover:shadow-md transition-all flex flex-col justify-between relative overflow-hidden group">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="text-[11px] font-black uppercase tracking-wider text-emerald-800 block">
                Kompetensi Min. (&ge;70%)
              </span>
              <h3 className="text-3xl font-black text-emerald-700 mt-1 font-mono tabular-nums">
                {domainCounts.minCompetenceRate}%
              </h3>
              <span className="text-xs text-slate-500 font-semibold mt-0.5 block">
                {domainCounts.mahirCount + domainCounts.cakapCount} dari {domainCounts.testedCount} siswa (Mahir + Cakap)
              </span>
            </div>
            <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 shadow-2xs shrink-0">
              <Award className="w-6 h-6" />
            </div>
          </div>
          <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between text-xs">
            <span className="text-slate-600 font-medium">Pendampingan (&lt;70%):</span>
            <span className="font-mono font-black text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200 tabular-nums">
              {domainCounts.dasarCount + domainCounts.intervensiCount} Siswa
            </span>
          </div>
        </div>
      </div>

      {/* 3. SOURCE SUMMARY BANNER & MASTER DATA MATCH STATUS */}
      <div className="p-4 rounded-2xl bg-gradient-to-r from-indigo-50/80 via-white to-sky-50/80 border border-indigo-200/80 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-indigo-600 text-white shrink-0 shadow-xs">
            <Database className="w-4 h-4" />
          </div>
          <div>
            <h4 className="font-extrabold text-slate-900">Tersinkronisasi Otomatis dengan Master Data ({rawProfiles.length} Siswa • {(state?.classes || []).length} Rombel)</h4>
            <p className="text-[11.5px] text-slate-600 leading-snug">
              Data siswa terfilter sesuai Master Data tanpa duplikasi:
              {' '}<strong>{activeStats.sourceMetrics.cbtOnlyCount}</strong> dari CBT SiMantri,
              {' '}<strong>{activeStats.sourceMetrics.excelOnlyCount}</strong> dari Excel,
              {' '}dan <strong>{activeStats.sourceMetrics.dualSyncedCount}</strong> memiliki keduanya.
              {activeStats.unmatchedRecordsCount > 0 && (
                <span className="text-amber-800 font-bold ml-1">
                  ({activeStats.unmatchedRecordsCount} entri unggahan tidak cocok Master Data diisolasi agar tidak melebihi jumlah siswa resmi).
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="px-3 py-1 rounded-full text-[11px] font-bold bg-white text-indigo-900 border border-indigo-200 shadow-2xs">
            {filteredProfiles.length} Siswa Ditampilkan
          </span>
        </div>
      </div>

      {/* 4. INTERACTIVE VISUALIZATION SECTION */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Bar Chart */}
        <div className="lg:col-span-2 p-5 sm:p-6 rounded-3xl bg-white border border-slate-200/90 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h3 className="font-black text-slate-900 text-sm sm:text-base flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-indigo-600" />
                <span>
                  {activeDomain === 'literasi'
                    ? 'Rata-rata Nilai Literasi per Kelas'
                    : activeDomain === 'numerasi'
                    ? 'Rata-rata Nilai Numerasi per Kelas'
                    : 'Perbandingan Nilai Literasi vs Numerasi per Kelas'}
                </span>
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                Nilai rata-rata kelas berdasarkan data yang sedang dipilih.
              </p>
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              <span className="px-2.5 py-1 rounded-lg font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                {barClassData.length} Kelas
              </span>
            </div>
          </div>

          <div className="h-72 w-full pt-2">
            {barClassData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-slate-400 text-xs font-semibold">
                Tidak ada data kelas yang cocok dengan filter aktif.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barClassData} margin={{ top: 10, right: 10, left: -12, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="kelas" tick={{ fontSize: 11, fontWeight: 700, fill: '#475569' }} />
                  <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderRadius: '12px',
                      color: '#ffffff',
                      border: 'none',
                      fontSize: '12px',
                    }}
                    formatter={(val: any, name: any) => [`${val}%`, name]}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '10px' }} />
                  {activeDomain !== 'numerasi' && (
                    <Bar dataKey="Literasi" fill="#4f46e5" radius={[6, 6, 0, 0]} barSize={activeDomain === 'all' ? 14 : 26} />
                  )}
                  {activeDomain !== 'literasi' && (
                    <Bar dataKey="Numerasi" fill="#0d9488" radius={[6, 6, 0, 0]} barSize={activeDomain === 'all' ? 14 : 26} />
                  )}
                  {activeDomain === 'all' && (
                    <Bar dataKey="Gabungan" fill="#f59e0b" radius={[6, 6, 0, 0]} barSize={14} />
                  )}
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Right: Pie/Donut Chart for 4-Spectrum */}
        <div className="p-5 sm:p-6 rounded-3xl bg-white border border-slate-200/90 shadow-sm space-y-4 flex flex-col justify-between">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="font-black text-slate-900 text-sm sm:text-base flex items-center gap-1.5">
              <Award className="w-4 h-4 text-amber-500" />
              <span>
                {activeDomain === 'literasi'
                  ? 'Sebaran Kategori Literasi'
                  : activeDomain === 'numerasi'
                  ? 'Sebaran Kategori Numerasi'
                  : 'Sebaran Kategori Gabungan'}
              </span>
            </h3>
            <p className="text-xs text-slate-500 font-medium">
              4 Kategori: Mahir, Cakap, Dasar, dan Intervensi.
            </p>
          </div>

          <div className="h-56 w-full relative flex items-center justify-center">
            {pieSpectrumData.length === 0 ? (
              <span className="text-xs text-slate-400 font-medium">Belum ada data pengerjaan</span>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieSpectrumData}
                    cx="50%"
                    cy="50%"
                    innerRadius={55}
                    outerRadius={80}
                    paddingAngle={4}
                    dataKey="value"
                  >
                    {pieSpectrumData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderRadius: '12px',
                      color: '#ffffff',
                      border: 'none',
                      fontSize: '11.5px',
                    }}
                    formatter={(val: any, name: any, props: any) => [`${val} Siswa (${props?.payload?.pct ?? 0}%)`, name]}
                  />
                </PieChart>
              </ResponsiveContainer>
            )}

            {/* Center Label for Donut */}
            {domainCounts.testedCount > 0 && (
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-2xl font-black text-slate-900 font-mono leading-none">{domainCounts.testedCount}</span>
                <span className="text-[10px] text-slate-500 uppercase font-bold mt-0.5">Siswa Tes</span>
              </div>
            )}
          </div>

          {/* Spectrum Legend Grid */}
          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-xs">
            <div className="flex items-center gap-2 p-2 rounded-xl bg-indigo-50/70 border border-indigo-100">
              <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 shrink-0" />
              <div className="min-w-0">
                <span className="font-bold text-indigo-950 block text-[11px]">Mahir (85%–100%)</span>
                <span className="text-[10.5px] font-mono font-bold text-indigo-700 tabular-nums">{domainCounts.mahirPercent}% ({domainCounts.mahirCount} org)</span>
              </div>
            </div>

            <div className="flex items-center gap-2 p-2 rounded-xl bg-sky-50/70 border border-sky-100">
              <span className="w-2.5 h-2.5 rounded-full bg-sky-500 shrink-0" />
              <div className="min-w-0">
                <span className="font-bold text-sky-950 block text-[11px]">Cakap (70%–84.9%)</span>
                <span className="text-[10.5px] font-mono font-bold text-sky-700 tabular-nums">{domainCounts.cakapPercent}% ({domainCounts.cakapCount} org)</span>
              </div>
            </div>

            <div className="flex items-center gap-2 p-2 rounded-xl bg-amber-50/70 border border-amber-100">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
              <div className="min-w-0">
                <span className="font-bold text-amber-950 block text-[11px]">Dasar (40%–69.9%)</span>
                <span className="text-[10.5px] font-mono font-bold text-amber-700 tabular-nums">{domainCounts.dasarPercent}% ({domainCounts.dasarCount} org)</span>
              </div>
            </div>

            <div className="flex items-center gap-2 p-2 rounded-xl bg-rose-50/70 border border-rose-100">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />
              <div className="min-w-0">
                <span className="font-bold text-rose-950 block text-[11px]">Intervensi (&lt;40%)</span>
                <span className="text-[10.5px] font-mono font-bold text-rose-700 tabular-nums">{domainCounts.intervensiPercent}% ({domainCounts.intervensiCount} org)</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 4B. SMART PRIORITIZED RECOMMENDATIONS PANEL */}
      {visibleSmartRecs.length > 0 && (
        <div className="p-5 sm:p-6 rounded-3xl bg-gradient-to-br from-amber-50/70 via-white to-indigo-50/40 border border-amber-200 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-amber-200/70 pb-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-200 text-amber-950">
                  REKOMENDASI PRIORITAS SEKOLAH
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-white text-slate-700 border border-slate-200">
                  {smartRecSummary.raporYear
                    ? `Rapor Tahun ${smartRecSummary.raporYear} & Data Terkini`
                    : 'Berdasarkan Data Siswa Terkini'}
                </span>
              </div>
              <h3 className="font-black text-slate-900 text-sm sm:text-base flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-600" />
                <span>Rekomendasi Prioritas &amp; Rencana Tindak Lanjut Sekolah</span>
              </h3>
              <p className="text-xs text-slate-600 font-medium">{smartRecSummary.headlineActionNote}</p>
            </div>
            <span className="text-[11px] font-bold text-amber-900 bg-amber-100 px-3 py-1 rounded-full self-start sm:self-auto shrink-0">
              {visibleSmartRecs.length} Rekomendasi Teratas
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {visibleSmartRecs.slice(0, 6).map((rec) => (
              <div key={rec.id} className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs flex flex-col justify-between space-y-2.5">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${
                        rec.tingkatPrioritas === 'Prioritas Utama'
                          ? 'bg-rose-100 text-rose-800 border border-rose-200'
                          : 'bg-slate-100 text-slate-700 border border-slate-200'
                      }`}
                    >
                      {rec.priorityBadge}
                    </span>
                    <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100">
                      {rec.kategoriLabel}
                    </span>
                  </div>
                  <h4 className="font-black text-xs sm:text-sm text-slate-900 leading-snug">{rec.judulSederhana}</h4>
                  {rec.ringkasanMasalahSederhana && (
                    <p className="text-[11px] text-slate-600 leading-relaxed line-clamp-2">{rec.ringkasanMasalahSederhana}</p>
                  )}
                  {rec.konteksSekolahTerkini && (
                    <p className="text-[10.5px] font-semibold text-amber-900 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200">
                      {rec.konteksSekolahTerkini}
                    </p>
                  )}
                  {rec.langkahPraktis.length > 0 && (
                    <ul className="space-y-1 text-[11px] text-slate-700">
                      {rec.langkahPraktis.slice(0, 2).map((step, sIdx) => (
                        <li key={sIdx} className="flex items-start gap-1.5">
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          <span className="leading-snug">{step}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="pt-2 border-t border-slate-100 text-[10px] text-slate-500 font-semibold">
                  Pelaksana: <strong className="text-slate-700">{rec.targetPihak}</strong>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. DYNAMIC FILTER BAR */}
      <div className="p-4 sm:p-5 rounded-3xl bg-white border border-slate-200/90 shadow-sm space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-indigo-600" />
            <h3 className="font-extrabold text-slate-900 text-xs sm:text-sm">Filter &amp; Pencarian Data Interaktif</h3>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>Ditemukan: <strong>{filteredProfiles.length}</strong> siswa</span>
            {(selectedClass !== 'ALL' || selectedTingkat !== 'ALL' || selectedSource !== 'ALL' || selectedCapaian !== 'ALL' || searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedClass('ALL');
                  setSelectedTingkat('ALL');
                  setSelectedSource('ALL');
                  setSelectedCapaian('ALL');
                  setSearchQuery('');
                  setCurrentPage(1);
                }}
                className="text-rose-600 font-bold hover:underline cursor-pointer ml-1"
              >
                Reset Filter
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {/* Search Input */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Cari NIS, Nama, Kelas..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-500 outline-none"
            />
          </div>

          {/* Filter Tingkat / Fase */}
          <select
            value={selectedTingkat}
            onChange={(e) => {
              setSelectedTingkat(e.target.value);
              setSelectedClass('ALL');
              setCurrentPage(1);
            }}
            className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="ALL">Semua Tingkat / Fase</option>
            <option value="X">Kelas X (Fase E)</option>
            <option value="XI">Kelas XI (Fase F)</option>
            <option value="XII">Kelas XII (Fase F)</option>
          </select>

          {/* Filter Kelas */}
          <select
            value={selectedClass}
            onChange={(e) => {
              setSelectedClass(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="ALL">Semua Rombel Kelas</option>
            {(state?.classes || []).map((c) => (
              <option key={c.id} value={c.nama}>{c.nama}</option>
            ))}
          </select>

          {/* Filter Sumber Data */}
          <select
            value={selectedSource}
            onChange={(e) => {
              setSelectedSource(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="ALL">Semua Sumber Data</option>
            <option value="cbt_system">CBT SiMantri Live</option>
            <option value="google_form_excel">Upload Form Excel</option>
            <option value="multi_source_synced">Sinkronisasi Ganda</option>
          </select>

          {/* Filter Capaian Kemendikdasmen */}
          <select
            value={selectedCapaian}
            onChange={(e) => {
              setSelectedCapaian(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="ALL">Semua Kategori Capaian</option>
            <option value="MIN_COMPETENCE">Mencapai Kompetensi Minimum (&ge;70)</option>
            <option value="NEEDS_SUPPORT">Perlu Pendampingan (&lt;70)</option>
            <option value="Mahir">Mahir (85-100)</option>
            <option value="Cakap">Cakap (70-84)</option>
            <option value="Dasar">Dasar (40-69)</option>
            <option value="Perlu Intervensi Khusus">Perlu Intervensi Khusus (&lt;40)</option>
          </select>
        </div>
      </div>

      {/* 6. TABEL HASIL & REKAPITULASI ANGKA KOMPREHENSIF */}
      <div className="p-5 sm:p-6 rounded-3xl bg-white border border-slate-200/90 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="font-black text-slate-900 text-sm sm:text-base flex items-center gap-2">
              <FileText className="w-4 h-4 text-indigo-600" />
              <span>Tabel Hasil Rekapitulasi Angka &amp; Capaian Siswa</span>
            </h3>
            <p className="text-xs text-slate-500 font-medium">
              Menampilkan {paginatedProfiles.length} dari {sortedProfiles.length} siswa terdaftar.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500 font-semibold">Tampilkan:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setCurrentPage(1);
              }}
              className="px-2.5 py-1 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-800"
            >
              <option value="10">10 per hal</option>
              <option value="25">25 per hal</option>
              <option value="50">50 per hal</option>
              <option value="-1">Semua Data</option>
            </select>
          </div>
        </div>

        {/* Scrollable Table */}
        <div className="overflow-x-auto rounded-2xl border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-100 text-slate-700 font-extrabold uppercase border-b border-slate-200 text-[10.5px]">
              <tr>
                <th className="p-3 w-10 text-center">#</th>
                <th
                  onClick={() => handleSort('nis')}
                  className="p-3 w-28 cursor-pointer hover:bg-slate-200/70 transition-colors"
                >
                  <div className="flex items-center gap-1">
                    <span>NIS / NISN</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400" />
                  </div>
                </th>
                <th
                  onClick={() => handleSort('nama')}
                  className="p-3 cursor-pointer hover:bg-slate-200/70 transition-colors"
                >
                  <div className="flex items-center gap-1">
                    <span>Nama Siswa</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400" />
                  </div>
                </th>
                <th
                  onClick={() => handleSort('kelas')}
                  className="p-3 w-20 cursor-pointer hover:bg-slate-200/70 transition-colors"
                >
                  <div className="flex items-center gap-1">
                    <span>Kelas</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400" />
                  </div>
                </th>
                {activeDomain !== 'numerasi' && (
                  <th
                    onClick={() => handleSort('literasi')}
                    className="p-3 w-24 text-center cursor-pointer hover:bg-slate-200/70 transition-colors"
                  >
                    <div className="flex items-center justify-center gap-1">
                      <span>Skor Lit</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    </div>
                  </th>
                )}
                {activeDomain !== 'literasi' && (
                  <th
                    onClick={() => handleSort('numerasi')}
                    className="p-3 w-24 text-center cursor-pointer hover:bg-slate-200/70 transition-colors"
                  >
                    <div className="flex items-center justify-center gap-1">
                      <span>Skor Num</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    </div>
                  </th>
                )}
                {activeDomain === 'all' && (
                  <th
                    onClick={() => handleSort('combined')}
                    className="p-3 w-24 text-center cursor-pointer hover:bg-slate-200/70 transition-colors"
                  >
                    <div className="flex items-center justify-center gap-1">
                      <span>Rata2</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    </div>
                  </th>
                )}
                <th className="p-3 w-36 text-center">Kategori Capaian</th>
                <th className="p-3 w-32">Sumber Data</th>
                <th className="p-3 w-16 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {paginatedProfiles.length === 0 ? (
                <tr>
                  <td colSpan={10} className="p-8 text-center text-slate-400 font-medium">
                    Tidak ditemukan data hasil yang sesuai kriteria pencarian dan filter aktif.
                  </td>
                </tr>
              ) : (
                paginatedProfiles.map((p, idx) => {
                  const itemIndex = isAll ? idx + 1 : (currentPage - 1) * pageSize + idx + 1;
                  const activeCap =
                    activeDomain === 'literasi'
                      ? p.capaianLiterasi
                      : activeDomain === 'numerasi'
                      ? p.capaianNumerasi
                      : p.overallCapaian;

                  return (
                    <tr key={p.studentId} className="hover:bg-slate-50/80 transition-colors">
                      <td className="p-3 text-center font-mono text-slate-400 font-bold">{itemIndex}</td>
                      <td className="p-3">
                        <span className="font-mono font-bold text-slate-800 block text-[11px]">{p.nis}</span>
                        {p.nisn !== '-' && <span className="text-[10px] text-slate-400 font-mono block">NISN: {p.nisn}</span>}
                      </td>
                      <td className="p-3">
                        <span className="font-extrabold text-slate-900 block">{p.nama}</span>
                        <span className="text-[10.5px] text-slate-500 font-medium">{p.jurusan}</span>
                      </td>
                      <td className="p-3 font-bold text-slate-700 font-mono">{p.kelas}</td>
                      {activeDomain !== 'numerasi' && (
                        <td className="p-3 text-center">
                          {p.literasiScore !== null ? (
                            <span className={`font-mono font-black text-sm tabular-nums ${p.literasiScore >= 70 ? 'text-indigo-700' : p.literasiScore >= 40 ? 'text-amber-600' : 'text-rose-600'}`}>
                              {p.literasiScore}%
                            </span>
                          ) : (
                            <span className="text-slate-300 font-mono">-</span>
                          )}
                        </td>
                      )}
                      {activeDomain !== 'literasi' && (
                        <td className="p-3 text-center">
                          {p.numerasiScore !== null ? (
                            <span className={`font-mono font-black text-sm tabular-nums ${p.numerasiScore >= 70 ? 'text-teal-700' : p.numerasiScore >= 40 ? 'text-amber-600' : 'text-rose-600'}`}>
                              {p.numerasiScore}%
                            </span>
                          ) : (
                            <span className="text-slate-300 font-mono">-</span>
                          )}
                        </td>
                      )}
                      {activeDomain === 'all' && (
                        <td className="p-3 text-center">
                          {p.combinedAverage !== null ? (
                            <span className="font-mono font-black text-sm text-slate-900 bg-slate-100 px-2 py-0.5 rounded-lg border border-slate-200 tabular-nums">
                              {p.combinedAverage}%
                            </span>
                          ) : (
                            <span className="text-slate-300 font-mono">-</span>
                          )}
                        </td>
                      )}
                      <td className="p-3 text-center">
                        {renderCapaianBadge(activeCap)}
                      </td>
                      <td className="p-3">
                        {renderSourceBadge(p.primarySource)}
                      </td>
                      <td className="p-3 text-right">
                        <button
                          type="button"
                          onClick={() => setInspectStudent(p)}
                          className="px-2.5 py-1 text-indigo-700 hover:text-white hover:bg-indigo-600 rounded-lg font-bold text-[11px] border border-indigo-200 hover:border-indigo-600 transition-all cursor-pointer"
                          title="Lihat Detail Nilai Siswa"
                        >
                          Detail
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Standard SiMantri Table Pagination (1, 2, 3, ... N and 10, 25, 50, Semua) */}
        <TablePagination
          currentPage={currentPage}
          totalPages={totalPages}
          pageSize={pageSize}
          totalItems={sortedProfiles.length}
          onPageChange={setCurrentPage}
          onPageSizeChange={setPageSize}
          pageSizeOptions={[10, 25, 50, -1]}
        />
      </div>

      {/* 7. MODAL INSPECT DETAIL SISWA */}
      <AnimatePresence>
        {inspectStudent && (
          <div className="fixed inset-0 z-50 flex justify-center p-3 sm:p-5 bg-slate-950/80 backdrop-blur-md overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="relative w-full max-w-lg rounded-3xl bg-white border border-slate-200 text-slate-900 p-5 sm:p-7 shadow-2xl my-auto max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2.5rem)] flex flex-col overflow-hidden"
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3 shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-700 flex items-center justify-center font-black">
                    <Award className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="text-[10px] font-black uppercase text-indigo-700 tracking-wider">Profil Hasil Asesmen</span>
                    <h3 className="text-base font-black text-slate-900 leading-tight break-words [overflow-wrap:anywhere]">{inspectStudent.nama}</h3>
                    <p className="text-xs text-slate-500 font-mono break-words [overflow-wrap:anywhere]">NIS: {inspectStudent.nis} • Kelas {inspectStudent.kelas} ({inspectStudent.jurusan})</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectStudent(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
                >
                  ✕
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain py-4 space-y-4 pr-0.5">
              {/* Score Breakdown Boxes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-2xl bg-indigo-50/80 border border-indigo-200 space-y-1 min-w-0">
                  <span className="font-extrabold text-indigo-900 block text-[11px] uppercase">Domain Literasi</span>
                  <div className="text-2xl font-black text-indigo-700 font-mono tabular-nums">
                    {inspectStudent.literasiScore !== null ? `${inspectStudent.literasiScore}%` : 'Belum Tes'}
                  </div>
                  <div>{renderCapaianBadge(inspectStudent.capaianLiterasi)}</div>
                </div>

                <div className="p-3 rounded-2xl bg-teal-50/80 border border-teal-200 space-y-1 min-w-0">
                  <span className="font-extrabold text-teal-900 block text-[11px] uppercase">Domain Numerasi</span>
                  <div className="text-2xl font-black text-teal-700 font-mono tabular-nums">
                    {inspectStudent.numerasiScore !== null ? `${inspectStudent.numerasiScore}%` : 'Belum Tes'}
                  </div>
                  <div>{renderCapaianBadge(inspectStudent.capaianNumerasi)}</div>
                </div>
              </div>

              {/* Combined Status & Metadata */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 font-medium">Rata-rata Gabungan LitNum:</span>
                  <strong className="text-sm font-mono font-black text-slate-900 tabular-nums">
                    {inspectStudent.combinedAverage !== null ? `${inspectStudent.combinedAverage}%` : 'Belum Lengkap'}
                  </strong>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-600 font-medium">Kategori Capaian Gabungan:</span>
                  {renderCapaianBadge(inspectStudent.overallCapaian)}
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-600 font-medium">Asal Sumber Data:</span>
                  <span className="font-bold text-slate-800">{inspectStudent.sourceLabel}</span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-600 font-medium">Tanggal Pelaksanaan:</span>
                  <span className="font-mono text-slate-700">{inspectStudent.lastTestDate || '-'}</span>
                </div>
              </div>

              {/* Educational Recommendation */}
              <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-1 text-xs">
                <span className="font-bold text-amber-900 flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-amber-700" />
                  <span>Rekomendasi Tindak Lanjut Akademik:</span>
                </span>
                <p className="text-slate-700 text-[11.5px] leading-relaxed">
                  {inspectStudent.overallCapaian === 'Mahir'
                    ? 'Siswa memiliki penalaran kritis tinggi. Diberdayakan sebagai tutor sebaya serta dipersiapkan untuk seleksi kompetisi sains & olimpiade LitNum sekolah.'
                    : inspectStudent.overallCapaian === 'Cakap'
                    ? 'Siswa mampu menyelesaikan masalah kontekstual dengan baik. Lanjutkan pemberian soal HOTS berbasis studi kasus riil.'
                    : inspectStudent.overallCapaian === 'Dasar'
                    ? 'Siswa memahami konsep dasar namun memerlukan bimbingan latihan terstruktur untuk meningkatkan inferensi dan analisis.'
                    : 'Diperlukan intervensi remedial khusus dan bimbingan 1-on-1 bersama guru pengampu mata pelajaran.'}
                </p>
              </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex justify-end shrink-0">
                <button
                  type="button"
                  onClick={() => setInspectStudent(null)}
                  className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition-all cursor-pointer"
                >
                  Tutup Rincian
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
