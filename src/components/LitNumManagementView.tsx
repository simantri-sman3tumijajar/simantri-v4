import React, { useState, useRef, useEffect } from 'react';
import * as XLSX from 'xlsx';
import { useApp } from '../context/AppContext';
import {
  LayoutDashboard,
  BookOpen,
  Calculator,
  TrendingUp,
  Upload,
  FileSpreadsheet,
  FileText,
  Plus,
  Trash2,
  Edit,
  Save,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  BarChart3,
  PieChart as PieIcon,
  Sparkles,
  Info,
  Calendar,
  Layers,
  Search,
  Filter,
  Download,
  UploadCloud,
  FileCheck,
  RefreshCw,
  Image as ImageIcon,
  Check,
  X,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Eye,
  Sliders,
  Shield,
  ShieldCheck,
  Users,
  ArrowUpRight,
  Target,
  Award,
  Activity,
  Clock,
  Cpu,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, BarChart, Bar, Legend, CartesianGrid, Cell } from 'recharts';
import { FormulaArabicHelper } from './FormulaArabicHelper';
import { QuestionFormattingToolbar } from './QuestionFormattingToolbar';
import { InlineFormattedInput } from './InlineFormattedInput';
import { DynamicQuestionEditor } from './DynamicQuestionEditor';
import { parseRaporPendidikanExcel } from '../utils/raportPendidikanParser';
import {
  parseGoogleFormExcel,
  convertGoogleFormRowsToRecords,
  GoogleFormExcelParseResult,
  ParsedGoogleFormRow,
  DeduplicationStrategy,
  getLitNumCapaian,
  normalizeStudentName,
} from '../utils/googleFormExcelImporter';
import { getScoreDiagnosis } from '../utils/litnumRealtimeHelper';
import { calculateNextYearRaporPendidikanEstimation } from '../utils/raportPendidikanEstimator';
import { buildSmartRaporRecommendations } from '../utils/raporRecommendationEngine';
import {
  reconcileLitNumRecords,
  resolveCanonicalClassName,
  detectGradeLevel,
  createMasterStudentMatcher,
  allocateExactPercentages,
  allocateAccuratePercentages,
  roundAccuratePercent,
} from '../utils/masterDataMatcher';
import { MCQQuestionItem, ReadingPassage, Assessment, LitNumRecord, RaporPendidikanDoc, LitNumScheduleConfig } from '../types';
import {
  DEFAULT_LITNUM_SCHEDULE_CONFIG,
  evaluateLitNumSchedule,
  DAY_NAMES
} from '../utils/litnumScheduleHelper';
import { LitNumExecutiveAnalyticsView } from './LitNumExecutiveAnalyticsView';
import { exportLitNumRekapPdfReport } from '../utils/litnumExecutiveEngine';
import { TablePagination } from './TablePagination';
import { parseExamFileClient } from '../utils/examDocumentParser';
import { AIProgressBar, ProgressStep } from './AIProgressBar';

const LITNUM_BANK_STEPS: ProgressStep[] = [
  { title: 'Membaca Berkas Soal', description: 'Membuka file Word, Excel, PDF, atau gambar yang dipilih' },
  { title: 'Mendeteksi Soal & Wacana', description: 'Mengenali wacana bacaan, soal PG, serta soal uraian' },
  { title: 'Mengekstrak Kunci & Skor', description: 'Menyelaraskan kunci jawaban dan bobot setiap nomor' },
  { title: 'Menampilkan ke Bank Soal LitNum', description: 'Memasang hasil pembacaan ke editor siap terbit' },
];

export const LitNumManagementView: React.FC = () => {
  const {
    state,
    currentUser,
    saveAssessment,
    saveLitNumRecordsBatch,
    deleteLitNumRecord,
    saveRaporPendidikanDoc,
    deleteRaporPendidikanDoc,
    saveLitNumScheduleConfig,
    showToast,
    activeLitNumTab,
    setActiveLitNumTab,
    setSelectedModule,
    setCurrentView,
  } = useApp();

  const isAdmin = currentUser?.role === 'admin' || currentUser?.isAdmin;
  const isOperator = currentUser?.role === 'operator' || currentUser?.isOperator;
  const isKoordinatorUser = Boolean(
    currentUser?.isKoordinatorLitnum ||
    (currentUser?.role as string) === 'koordinator_litnum' ||
    (currentUser?.role as string) === 'koordinator'
  );
  const isKoordinatorOnly = isKoordinatorUser || (!isAdmin && !isOperator);

  const currentSchedule: LitNumScheduleConfig = {
    ...DEFAULT_LITNUM_SCHEDULE_CONFIG,
    ...(state?.litnumScheduleConfig || {})
  };

  const [scheduleState, setScheduleState] = useState<LitNumScheduleConfig>(currentSchedule);
  const liveScheduleEval = evaluateLitNumSchedule(scheduleState);

  const [activeTab, setActiveTab] = useState<'dashboard' | 'analytics' | 'bank_soal' | 'upload_rapor' | 'upload_googleform' | 'rekap'>(
    activeLitNumTab || 'dashboard'
  );
  const [analyticsSubTab, setAnalyticsSubTab] = useState<'visual_dashboard' | 'schedule_estimator'>('visual_dashboard');

  useEffect(() => {
    if (activeLitNumTab && activeLitNumTab !== activeTab) {
      setActiveTab(activeLitNumTab);
    }
  }, [activeLitNumTab]);

  const handleSwitchTab = (tab: 'dashboard' | 'analytics' | 'bank_soal' | 'upload_rapor' | 'upload_googleform' | 'rekap') => {
    setActiveTab(tab);
    setActiveLitNumTab(tab);
    setSelectedModule('litnum');
    setCurrentView('litnum-management');
  };

  // Multi-file Google Form Upload states
  const [googleFormType, setGoogleFormType] = useState<'literasi' | 'numerasi'>('literasi');
  const [parsedFormResults, setParsedFormResults] = useState<GoogleFormExcelParseResult[]>([]);
  const [isParsingForm, setIsParsingForm] = useState(false);
  const [customTestDate, setCustomTestDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [dedupStrategy, setDedupStrategy] = useState<DeduplicationStrategy>('highest_score');
  const [previewFilter, setPreviewFilter] = useState<'clean' | 'duplicates' | 'all' | 'unmatched'>('clean');
  const [previewSearchText, setPreviewSearchText] = useState<string>('');
  const [selectedFileIndex, setSelectedFileIndex] = useState<number>(0);
  const [manualMapModalRow, setManualMapModalRow] = useState<{ fileIdx: number; rowNumber: number; studentName: string } | null>(null);
  const [manualMapStudentSearch, setManualMapStudentSearch] = useState<string>('');
  const [cachedUploadedFiles, setCachedUploadedFiles] = useState<File[]>([]);

  // Rapor Pendidikan Upload states (multi-year, sorted newest year first)
  const sortedRaportDocs = React.useMemo(
    () => [...(state?.raportPendidikanDocs || [])].sort((a, b) => b.tahun - a.tahun),
    [state?.raportPendidikanDocs]
  );

  const [isParsingRapor, setIsParsingRapor] = useState(false);
  const [parsedRaporDoc, setParsedRaporDoc] = useState<RaporPendidikanDoc | null>(() => {
    const docs = [...(state?.raportPendidikanDocs || [])].sort((a, b) => b.tahun - a.tahun);
    return docs.length > 0 ? docs[0] : null;
  });
  const [raporSubTab, setRaporSubTab] = useState<'indikator' | 'rekomendasi' | 'sheets'>('indikator');
  const [indicatorCategoryFilter, setIndicatorCategoryFilter] = useState<string>('all');
  const [indicatorSearchQuery, setIndicatorSearchQuery] = useState<string>('');
  const [selectedScenarioIdx, setSelectedScenarioIdx] = useState<number>(0);
  const [activeSheetPreview, setActiveSheetPreview] = useState<string | null>(null);
  const [editingYear, setEditingYear] = useState<boolean>(false);
  const [customYearInput, setCustomYearInput] = useState<string>('');

  useEffect(() => {
    if (!parsedRaporDoc && sortedRaportDocs.length > 0) {
      setParsedRaporDoc(sortedRaportDocs[0]);
    }
  }, [sortedRaportDocs, parsedRaporDoc]);

  // Bank Soal states
  const [selectedDay, setSelectedDay] = useState<'selasa' | 'rabu'>('selasa'); // Selasa = Literasi, Rabu = Numerasi
  const [assessmentTitle, setAssessmentTitle] = useState('Tes Literasi & Numerasi SMAN 3 Tumijajar');
  const [selectedClass, setSelectedClass] = useState(() => state?.classes?.[0]?.nama || 'X.1');

  useEffect(() => {
    const clsList = state?.classes || [];
    if (clsList.length > 0 && !resolveCanonicalClassName(selectedClass, clsList, true)) {
      setSelectedClass(clsList[0].nama);
    }
  }, [state?.classes, selectedClass]);
  const [readingPassages, setReadingPassages] = useState<ReadingPassage[]>([
    {
      id: 'wacana-1',
      teks: 'Siswa SMAN 3 Tumijajar menggalakkan program literasi digital dan numerasi terapan melalui integrasi modul berbasis masalah kontekstual. Kegiatan ini bertujuan mengasah pemikiran kritis, analisis data kuantitatif, serta pemahaman wacana ilmiah untuk meningkatkan mutu pendidikan nasional.',
      nomorAwal: 1,
      nomorAkhir: 5,
      judul: 'Wacana Utama: Peningkatan Mutu Literasi & Numerasi'
    }
  ]);

  const [questions, setQuestions] = useState<MCQQuestionItem[]>([
    {
      nomor: 1,
      soal: 'Berdasarkan wacana di atas, apa tujuan utama dari penggalangan program literasi digital dan numerasi terapan di SMAN 3 Tumijajar?',
      modelSoal: 'PG',
      pilihan: {
        A: 'Meningkatkan nilai ujian semata tanpa pemahaman',
        B: 'Mengasah pemikiran kritis, analisis data kuantitatif, serta pemahaman wacana ilmiah',
        C: 'Menggantikan seluruh buku teks cetak dengan HP',
        D: 'Mengurangi jam pelajaran di sekolah',
        E: 'Membuat lomba antar kelas di hari Selasa dan Rabu'
      },
      kunci: 'B',
      skor: 20,
      penjelasan: 'Tujuan utama tertera jelas dalam wacana paragraf pertama, yaitu mengasah pemikiran kritis, analisis data kuantitatif, dan pemahaman wacana ilmiah.',
      domainLitNum: 'literasi'
    },
    {
      nomor: 2,
      soal: 'Suatu eksperimen fisika di SMAN 3 Tumijajar mengukur massa balok m = 4 kg dengan percepatan a = 2.5 m/s². Hitunglah gaya total F yang bekerja pada balok tersebut!',
      modelSoal: 'PG',
      pilihan: {
        A: '6.5 N',
        B: '8.0 N',
        C: '10.0 N',
        D: '12.5 N',
        E: '16.0 N'
      },
      kunci: 'C',
      skor: 20,
      penjelasan: 'Menggunakan rumus Hukum II Newton F = m · a = 4 kg × 2.5 m/s² = 10.0 N.',
      domainLitNum: 'numerasi'
    }
  ]);

  const [editingQuestionIndex, setEditingQuestionIndex] = useState<number | null>(null);
  const [activeFormulaTarget, setActiveFormulaTarget] = useState<'soal' | 'penjelasan' | 'pilihan_A' | 'pilihan_B' | 'pilihan_C' | 'pilihan_D' | 'pilihan_E'>('soal');

  // Filter states for rekap & estimator domain focus
  const [rekapFilterClass, setRekapFilterClass] = useState<string>('SEMUA');
  const [rekapFilterType, setRekapFilterType] = useState<'SEMUA' | 'literasi' | 'numerasi' | 'unmatched'>('SEMUA');
  const [rekapSearchText, setRekapSearchText] = useState<string>('');
  const [estimatorDomainFocus, setEstimatorDomainFocus] = useState<'all' | 'literasi' | 'numerasi'>('all');
  const [recomFilter, setRecomFilter] = useState<'all' | 'priority' | 'literasi' | 'numerasi' | 'pembelajaran'>('all');

  // Pagination states for rekap (Default: 10 per halaman)
  const [rekapCurrentPage, setRekapCurrentPage] = useState<number>(1);
  const [rekapPageSize, setRekapPageSize] = useState<number>(10);

  useEffect(() => {
    setRekapCurrentPage(1);
  }, [rekapSearchText, rekapFilterClass, rekapFilterType]);

  const litnumRecords = state?.litnumRecords || [];
  const raportDocs = state?.raportPendidikanDocs || [];

  // Reconcile litnumRecords strictly against Master Data Siswa & Kelas so counts never exceed master roster
  const reconciledLitNum = React.useMemo(
    () => reconcileLitNumRecords(litnumRecords, state?.students || [], state?.classes || []),
    [litnumRecords, state?.students, state?.classes]
  );
  const cleanLitNumRecords = reconciledLitNum.deduplicatedLatestRecords;
  const unmatchedLitNumRecords = reconciledLitNum.unmatchedRecords;

  // Calculate next-period Rapor Pendidikan estimation automatically from selected Rapor + latest CBT & Excel results
  const estimation2026 = React.useMemo(
    () =>
      calculateNextYearRaporPendidikanEstimation(
        litnumRecords,
        raportDocs,
        state?.assessments || [],
        state?.students || [],
        state?.classes || [],
        parsedRaporDoc?.id
      ),
    [litnumRecords, raportDocs, state?.assessments, state?.students, state?.classes, parsedRaporDoc?.id]
  );

  const smartRecommendations = React.useMemo(
    () => buildSmartRaporRecommendations(parsedRaporDoc || sortedRaportDocs[0] || null, estimation2026),
    [parsedRaporDoc, sortedRaportDocs, estimation2026]
  );

  const filteredSmartRecommendations = React.useMemo(() => {
    return smartRecommendations.recommendations.filter((rec) => {
      if (recomFilter === 'priority') return rec.tingkatPrioritas === 'Prioritas Utama';
      if (recomFilter === 'literasi') return rec.domain === 'literasi';
      if (recomFilter === 'numerasi') return rec.domain === 'numerasi';
      if (recomFilter === 'pembelajaran') return rec.domain === 'pembelajaran';
      return true;
    });
  }, [smartRecommendations.recommendations, recomFilter]);

  // File input refs
  const googleFormFileRef = useRef<HTMLInputElement>(null);
  const raporFileRef = useRef<HTMLInputElement>(null);

  // Process uploaded files with given deduplication strategy
  const processUploadedExcelFiles = async (files: File[], strategy: DeduplicationStrategy) => {
    setIsParsingForm(true);
    const results: GoogleFormExcelParseResult[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        const parsed = await parseGoogleFormExcel(
          file,
          googleFormType,
          state?.students || [],
          state?.classes || [],
          strategy
        );
        results.push(parsed);
      } catch (err) {
        console.error('Error parsing Google Form Excel:', file.name, err);
        showToast('Gagal Membaca File', `File ${file.name} tidak dapat dibaca sebagai format Excel yang valid.`, 'error');
      }
    }

    setParsedFormResults(results);
    setSelectedFileIndex(0);
    setIsParsingForm(false);

    if (results.length === 0) {
      showToast(
        'Tidak Ada Data Excel Terbaca',
        'Semua file yang dipilih gagal dibaca atau tidak berisi baris nilai siswa yang valid.',
        'warning'
      );
      return;
    }

    const totalClean = results.reduce((acc, r) => acc + r.uniqueStudentsCount, 0);
    const totalDuplicates = results.reduce((acc, r) => acc + r.duplicateRowsCount, 0);

    showToast(
      'File Excel Berhasil Diterjemahkan',
      `Berhasil memproses ${results.length} file. Terdeteksi ${totalClean} siswa unik, ${totalDuplicates} pengumpulan ganda otomatis tereliminasi rapi.`,
      'success'
    );
  };

  // Handle Multi-File Google Form Upload
  const handleGoogleFormFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const fileList = Array.from(files);
    e.target.value = '';
    setCachedUploadedFiles(fileList);
    await processUploadedExcelFiles(fileList, dedupStrategy);
  };

  // Handle strategy change and re-evaluate
  const handleStrategyChange = async (newStrategy: DeduplicationStrategy) => {
    setDedupStrategy(newStrategy);
    if (cachedUploadedFiles.length > 0) {
      await processUploadedExcelFiles(cachedUploadedFiles, newStrategy);
    }
  };

  // Handle Manual Student Mapping for unmatched or corrected rows
  const handleManualMapStudent = (fileIdx: number, rowNumber: number, targetStudentId: string) => {
    const targetStudent = state?.students?.find((s) => s.id === targetStudentId);
    if (!targetStudent) return;

    setParsedFormResults((prev) => {
      const updated = [...prev];
      const targetRes = { ...updated[fileIdx] };

      targetRes.rows = targetRes.rows.map((row) => {
        if (row.rowNumber === rowNumber) {
          return {
            ...row,
            matchedStudentId: targetStudent.id,
            matchedStudentName: targetStudent.nama,
            matchedClass: targetStudent.kelas,
            matchedNisn: targetStudent.nisn,
            confidence: 'High' as const,
            matchMethod: 'manual' as const,
            matchScorePercent: 100,
          };
        }
        return row;
      });

      targetRes.deduplicatedRows = targetRes.deduplicatedRows.map((row) => {
        if (row.rowNumber === rowNumber) {
          return {
            ...row,
            matchedStudentId: targetStudent.id,
            matchedStudentName: targetStudent.nama,
            matchedClass: targetStudent.kelas,
            matchedNisn: targetStudent.nisn,
            confidence: 'High' as const,
            matchMethod: 'manual' as const,
            matchScorePercent: 100,
          };
        }
        return row;
      });

      targetRes.matchedCount = targetRes.rows.filter((r) => r.matchedStudentId).length;
      targetRes.unmatchedCount = targetRes.rows.filter((r) => !r.matchedStudentId).length;

      updated[fileIdx] = targetRes;
      return updated;
    });

    setManualMapModalRow(null);
    showToast('Pemetaan Disimpan', `Siswa berhasil dihubungkan ke data resmi: ${targetStudent.nama} (${targetStudent.kelas}).`, 'success');
  };

  // Confirm saving Google Form accumulated records into database (Anti-Double Guaranteed)
  const handleSaveAccumulatedFormRecords = async () => {
    if (parsedFormResults.length === 0) return;

    let allNewRecords: LitNumRecord[] = [];
    parsedFormResults.forEach((res) => {
      // Use deduplicated rows only to prevent double data
      const converted = convertGoogleFormRowsToRecords(res, customTestDate, true);
      allNewRecords = [...allNewRecords, ...converted];
    });

    if (allNewRecords.length === 0) {
      showToast('Data Kosong', 'Tidak ada baris nilai yang dapat disimpan.', 'warning');
      return;
    }

    const success = await saveLitNumRecordsBatch(allNewRecords);
    if (success) {
      setParsedFormResults([]);
      setCachedUploadedFiles([]);
      handleSwitchTab('rekap');
    }
  };

  // Handle Official Rapor Pendidikan File Upload
  const handleRaporFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsParsingRapor(true);
    try {
      const parsed = await parseRaporPendidikanExcel(file);
      const docData: RaporPendidikanDoc = {
        id: `rapor-doc-${parsed.tahun}-${Date.now()}`,
        tahun: parsed.tahun,
        candidateYears: parsed.candidateYears,
        namaSekolah: parsed.namaSekolah,
        npsn: parsed.npsn,
        fileName: file.name,
        uploadedAt: new Date().toISOString(),
        uploadedBy: currentUser?.nama || 'Operator LitNum',
        skorLiterasi: parsed.skorLiterasi,
        capaianLiterasi: parsed.capaianLiterasi,
        literasiMahirPercent: parsed.literasiMahirPercent,
        literasiCakapPercent: parsed.literasiCakapPercent,
        literasiDasarPercent: parsed.literasiDasarPercent,
        literasiPerluIntervensiPercent: parsed.literasiPerluIntervensiPercent,
        skorNumerasi: parsed.skorNumerasi,
        capaianNumerasi: parsed.capaianNumerasi,
        numerasiMahirPercent: parsed.numerasiMahirPercent,
        numerasiCakapPercent: parsed.numerasiCakapPercent,
        numerasiDasarPercent: parsed.numerasiDasarPercent,
        numerasiPerluIntervensiPercent: parsed.numerasiPerluIntervensiPercent,
        indicators: parsed.indicators,
        rekomendasi: parsed.rekomendasi,
        sheetNames: parsed.sheetNames,
        sheetSummaries: parsed.sheetSummaries,
        rawSummary: parsed.rawSummary
      };

      setParsedRaporDoc(docData);
      await saveRaporPendidikanDoc(docData);
      showToast(
        'Rapor Pendidikan Terdeteksi',
        `Berhasil membaca Rapor Pendidikan Kemendikdasmen Tahun ${parsed.tahun} secara lengkap (${parsed.indicators.length} indikator & ${parsed.rekomendasi?.length || 0} rekomendasi dari ${parsed.sheetNames.length} sheet).`,
        'success'
      );
    } catch (err) {
      console.error('Error parsing Rapor Pendidikan Excel:', err);
      showToast('Gagal Membaca File Rapor', 'Pastikan file yang diunggah berupa file Excel resmi RAPOR-PBD dari Kemendikdasmen.', 'error');
    } finally {
      setIsParsingRapor(false);
      if (e.target) e.target.value = '';
    }
  };

  const handleUpdateRaporYear = async (newYear: number) => {
    if (!parsedRaporDoc || isNaN(newYear) || newYear < 2020 || newYear > 2039) return;
    const updated: RaporPendidikanDoc = {
      ...parsedRaporDoc,
      tahun: newYear
    };
    setParsedRaporDoc(updated);
    await saveRaporPendidikanDoc(updated);
    setEditingYear(false);
    showToast('Tahun Rapor Diperbarui', `Tahun Rapor Pendidikan telah diset ke Tahun ${newYear}.`, 'success');
  };

  const handleDeleteRaporDoc = async (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!window.confirm('Hapus dokumen Rapor Pendidikan ini?')) return;
    await deleteRaporPendidikanDoc(id);
    const remaining = sortedRaportDocs.filter((d) => d.id !== id);
    setParsedRaporDoc(remaining.length > 0 ? remaining[0] : null);
    showToast('Rapor Dihapus', 'Dokumen Rapor Pendidikan berhasil dihapus.', 'info');
  };

  // Insert formula symbol to active question input
  const handleInsertFormulaSymbol = (val: string) => {
    if (editingQuestionIndex === null) return;

    const updated = [...questions];
    const q = { ...updated[editingQuestionIndex] };

    if (activeFormulaTarget === 'soal') {
      q.soal += val;
    } else if (activeFormulaTarget === 'penjelasan') {
      q.penjelasan = (q.penjelasan || '') + val;
    } else if (activeFormulaTarget.startsWith('pilihan_')) {
      const optKey = activeFormulaTarget.replace('pilihan_', '') as 'A' | 'B' | 'C' | 'D' | 'E';
      q.pilihan = {
        ...q.pilihan,
        [optKey]: q.pilihan[optKey] + val
      };
    }

    updated[editingQuestionIndex] = q;
    setQuestions(updated);
  };

  // Upload Word/Excel/PDF/Photo questions + answer keys into LitNum Bank Soal
  const [isUploadingLitNumBank, setIsUploadingLitNumBank] = useState(false);
  const [litNumBankProgress, setLitNumBankProgress] = useState(0);
  const [litNumBankStepIndex, setLitNumBankStepIndex] = useState(0);

  const handleLitNumBankFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingLitNumBank(true);
    setLitNumBankProgress(15);
    setLitNumBankStepIndex(0);

    const progressTimer = setInterval(() => {
      setLitNumBankProgress((prev) => {
        const next = prev < 88 ? prev + 7 : prev;
        if (next >= 65) setLitNumBankStepIndex(2);
        else if (next >= 32) setLitNumBankStepIndex(1);
        return next;
      });
    }, 300);

    try {
      const clientParsed = await parseExamFileClient(file);
      let finalResult: any = clientParsed.parsed;

      const hasDeterministicQuestions =
        (finalResult?.mcqQuestions?.length ?? 0) + (finalResult?.essayRubrik?.length ?? 0) > 0;

      if (clientParsed.needsVisionAiOnly) {
        setLitNumBankProgress(45);
        setLitNumBankStepIndex(1);
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve((reader.result as string) || '');
          reader.onerror = () => reject(new Error('Gagal membaca berkas.'));
          reader.readAsDataURL(file);
        });
        const res = await fetch('/api/gemini/parse-exam', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: base64,
            fileName: file.name,
            mimeType: file.type || 'application/pdf',
            examType: 'DSMART',
          }),
        });
        const json = await res.json().catch(() => ({ success: false }));
        if (res.ok && json.success && json.result) {
          finalResult = json.result;
        } else {
          showToast('Gagal Membaca Berkas', json.message || 'Gunakan file Word (.docx/.doc) atau Excel (.xlsx) agar pembacaan instan.', 'error');
          return;
        }
      } else if (!hasDeterministicQuestions && clientParsed.extractedText && clientParsed.extractedText.trim().length > 20) {
        setLitNumBankProgress(50);
        setLitNumBankStepIndex(1);
        try {
          const res = await fetch('/api/gemini/parse-exam', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              rawText: clientParsed.extractedText,
              fileName: file.name,
              mimeType: file.type || 'text/plain',
              examType: 'DSMART',
            }),
          });
          const json = await res.json().catch(() => ({ success: false }));
          if (res.ok && json.success && json.result) {
            finalResult = json.result;
          }
        } catch {
          // Keep empty fallback
        }
      }

      setLitNumBankProgress(80);
      setLitNumBankStepIndex(2);

      const domainVal: 'literasi' | 'numerasi' = selectedDay === 'selasa' ? 'literasi' : 'numerasi';
      const parsedMcq: MCQQuestionItem[] = Array.isArray(finalResult?.mcqQuestions)
        ? finalResult.mcqQuestions.map((q: any, i: number) => ({
            nomor: Number(q.nomor) || i + 1,
            soal: String(q.soal || `Soal Nomor ${i + 1}`),
            modelSoal: q.modelSoal || 'PG',
            pilihan: {
              A: q.pilihan?.A ?? '',
              B: q.pilihan?.B ?? '',
              C: q.pilihan?.C ?? '',
              D: q.pilihan?.D ?? '',
              E: q.pilihan?.E ?? '',
            },
            kunci: String(q.kunci || ''),
            kunciMulti: Array.isArray(q.kunciMulti) ? q.kunciMulti : undefined,
            skor: Number(q.skor) || 20,
            penjelasan: q.penjelasan || undefined,
            wacanaId: q.wacanaId || undefined,
            domainLitNum: domainVal,
          }))
        : [];

      const parsedEssayAsUraian: MCQQuestionItem[] = Array.isArray(finalResult?.essayRubrik)
        ? finalResult.essayRubrik.map((er: any, idx: number) => ({
            nomor: parsedMcq.length + idx + 1,
            soal: String(er.soal || `Soal Uraian Nomor ${idx + 1}`),
            modelSoal: 'URAIAN',
            pilihan: { A: '', B: '', C: '', D: '', E: '' },
            kunci: String(er.kunciJawaban || ''),
            skor: Number(er.skorMaks) || 20,
            essayRubrikDesc: String(er.kunciJawaban || ''),
            penjelasan: er.catatanKhususGuru || undefined,
            domainLitNum: domainVal,
          }))
        : [];

      clearInterval(progressTimer);
      setLitNumBankProgress(100);
      setLitNumBankStepIndex(3);

      const combined = [...parsedMcq, ...parsedEssayAsUraian];
      if (combined.length > 0) {
        setQuestions(combined);
        if (Array.isArray(finalResult?.readingPassages) && finalResult.readingPassages.length > 0) {
          setReadingPassages(finalResult.readingPassages);
        }
        await new Promise((r) => setTimeout(r, 200));
        showToast(
          'Bank Soal LitNum Terbaca!',
          `Berhasil mengekstrak ${parsedMcq.length} soal PG & ${parsedEssayAsUraian.length} soal Uraian beserta kunci jawaban dari ${file.name}.`,
          'success'
        );
      } else {
        showToast('Tidak Ada Soal Terbaca', 'Tidak ditemukan butir soal bernomor di dalam file tersebut.', 'warning');
      }
    } catch (err: any) {
      clearInterval(progressTimer);
      showToast('Gagal Mengunggah Soal', err?.message || 'Terjadi kesalahan membaca dokumen.', 'error');
    } finally {
      clearInterval(progressTimer);
      setIsUploadingLitNumBank(false);
      setLitNumBankProgress(0);
      setLitNumBankStepIndex(0);
      e.target.value = '';
    }
  };

  // Save bank soal as an active assessment
  const handleSaveBankSoal = async () => {
    const domainType = selectedDay === 'selasa' ? 'Literasi' : 'Numerasi';
    const newAssessment: Assessment = {
      id: `asm-litnum-${Date.now()}`,
      guruId: currentUser?.id,
      jenis: 'DSMART',
      judul: `Asesmen ${domainType} ${selectedDay === 'selasa' ? 'Selasa' : 'Rabu'} - ${selectedClass}`,
      mataPelajaran: `${domainType} SMAN 3 Tumijajar`,
      kelas: selectedClass,
      fase: detectGradeLevel(selectedClass) === 'X' ? 'Fase E' : 'Fase F',
      tahunAjaran: state?.schoolInfo?.tahunAjaranAktif || '2026/2027',
      semester: state?.schoolInfo?.semesterAktif || 'Ganjil',
      hariTanggal: selectedDay === 'selasa' ? 'Selasa' : 'Rabu',
      pukul: '07:30 - 08:30 WIB',
      waktuMenit: 60,
      guruPengampu: currentUser?.nama || 'Koordinator Literasi Numerasi',
      kktp: 0,
      jumlahSoal: questions.length,
      petunjukUmum: `Asesmen harian ${domainType} SMAN 3 Tumijajar. Bacalah wacana dengan teliti dan pilih jawaban terbaik.`,
      essayRubrik: [],
      mcqQuestions: questions,
      readingPassages: readingPassages,
      submissions: []
    };

    const success = await saveAssessment(newAssessment);
    if (success) {
      showToast('Bank Soal Berhasil Disimpan', `Paket Soal ${domainType} telah diterbitkan dan siap dikerjakan siswa.`, 'success');
    }
  };

  // Prepare real per-class chart data anchored to canonical Master Classes (no phantom classes)
  const chartData = React.useMemo(() => {
    const masterClasses = state?.classes || [];
    const masterStudents = state?.students || [];
    const hasMasterClasses = masterClasses.length > 0;
    const hasMasterStudents = masterStudents.length > 0;
    const matcher = createMasterStudentMatcher(masterStudents, masterClasses);

    const classAnalyticsMap: Record<string, { class: string; litScores: number[]; numScores: number[] }> = {};
    masterClasses.forEach((c) => {
      classAnalyticsMap[c.nama] = { class: c.nama, litScores: [], numScores: [] };
    });

    cleanLitNumRecords.forEach((r) => {
      const cls = resolveCanonicalClassName(r.kelas, masterClasses, hasMasterClasses);
      if (!cls) return;
      if (!classAnalyticsMap[cls]) {
        classAnalyticsMap[cls] = { class: cls, litScores: [], numScores: [] };
      }
      if (typeof r.score === 'number' && !isNaN(r.score)) {
        if (r.type === 'numerasi') classAnalyticsMap[cls].numScores.push(r.score);
        else classAnalyticsMap[cls].litScores.push(r.score);
      }
    });

    (state?.assessments || []).forEach((asm) => {
      const isLitNum =
        asm.jenis === 'DSMART' ||
        (asm.mataPelajaran && (asm.mataPelajaran.toLowerCase().includes('literasi') || asm.mataPelajaran.toLowerCase().includes('numerasi'))) ||
        (asm.judul && (asm.judul.toLowerCase().includes('literasi') || asm.judul.toLowerCase().includes('numerasi')));
      if (!isLitNum || !asm.submissions) return;
      const isNum = asm.mataPelajaran?.toLowerCase().includes('numerasi') || asm.judul?.toLowerCase().includes('numerasi');
      asm.submissions.forEach((sub) => {
        const match = matcher.matchStudent({
          studentId: sub.studentId,
          studentName: sub.studentName || (sub as any).namaSiswa,
          kelas: sub.kelas || asm.kelas,
        });
        if (hasMasterStudents && !match.matched) return;
        const rawCls = match.student?.kelas || sub.kelas || asm.kelas;
        const cls = resolveCanonicalClassName(rawCls, masterClasses, hasMasterClasses);
        if (!cls) return;
        if (!classAnalyticsMap[cls]) {
          classAnalyticsMap[cls] = { class: cls, litScores: [], numScores: [] };
        }
        const rawScore = typeof sub.nilaiAkhir === 'number' ? sub.nilaiAkhir : (sub as any).nilai;
        if (typeof rawScore === 'number' && !isNaN(rawScore)) {
          if (isNum) classAnalyticsMap[cls].numScores.push(rawScore);
          else classAnalyticsMap[cls].litScores.push(rawScore);
        }
      });
    });

    return Object.values(classAnalyticsMap).map((item) => {
      const litAvg = item.litScores.length > 0 ? roundAccuratePercent(item.litScores.reduce((a, b) => a + b, 0) / item.litScores.length, 1) : 0;
      const numAvg = item.numScores.length > 0 ? roundAccuratePercent(item.numScores.reduce((a, b) => a + b, 0) / item.numScores.length, 1) : 0;
      const combAvg =
        item.litScores.length > 0 && item.numScores.length > 0
          ? roundAccuratePercent((litAvg + numAvg) / 2, 1)
          : item.litScores.length > 0
          ? litAvg
          : numAvg;

      return {
        kelas: item.class,
        Literasi: litAvg,
        Numerasi: numAvg,
        Gabungan: combAvg,
      };
    });
  }, [cleanLitNumRecords, state?.assessments, state?.classes, state?.students]);

  // Filtered Rekap List (Master-Data Reconciled, or explicit unmatched inspection)
  const filteredRecords = React.useMemo(() => {
    const sourceList = rekapFilterType === 'unmatched' ? unmatchedLitNumRecords : cleanLitNumRecords;
    const masterClasses = state?.classes || [];
    return sourceList.filter((r) => {
      const canonRecordCls = resolveCanonicalClassName(r.kelas, masterClasses, false) || r.kelas;
      const matchesClass = rekapFilterClass === 'SEMUA' || canonRecordCls === rekapFilterClass;
      const matchesType =
        rekapFilterType === 'SEMUA' || rekapFilterType === 'unmatched' || r.type === rekapFilterType;
      const matchesSearch =
        !rekapSearchText.trim() ||
        r.studentName.toLowerCase().includes(rekapSearchText.toLowerCase()) ||
        canonRecordCls.toLowerCase().includes(rekapSearchText.toLowerCase());

      return matchesClass && matchesType && matchesSearch;
    });
  }, [cleanLitNumRecords, unmatchedLitNumRecords, rekapFilterType, rekapFilterClass, rekapSearchText, state?.classes]);

  const isAllRekap = rekapPageSize === -1 || rekapPageSize >= filteredRecords.length;
  const rekapTotalPages = isAllRekap ? 1 : Math.ceil(filteredRecords.length / rekapPageSize) || 1;
  const paginatedRekapRecords = React.useMemo(() => {
    if (isAllRekap) return filteredRecords;
    const start = (rekapCurrentPage - 1) * rekapPageSize;
    return filteredRecords.slice(start, start + rekapPageSize);
  }, [filteredRecords, rekapCurrentPage, rekapPageSize, isAllRekap]);

  return (
    <div className="space-y-6 pb-16">
      {/* PERSISTENT TOP NAVIGATION BAR FOR LITNUM MODULES */}
      <div className="flex items-center gap-1.5 p-1.5 bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-x-auto no-scrollbar">
        {[
          { id: 'dashboard', label: 'Ringkasan', icon: LayoutDashboard },
          { id: 'analytics', label: 'Analitik & Visualisasi Data', icon: TrendingUp },
          { id: 'rekap', label: 'Rekapitulasi Nilai', icon: Layers },
          { id: 'bank_soal', label: 'Bank Soal LitNum', icon: BookOpen },
          { id: 'upload_googleform', label: 'Impor Form Excel', icon: UploadCloud },
          { id: 'upload_rapor', label: 'Rapor Pendidikan', icon: FileSpreadsheet },
        ].map((tabItem) => {
          const Icon = tabItem.icon;
          const isActive = activeTab === tabItem.id;
          return (
            <button
              key={tabItem.id}
              type="button"
              onClick={() => handleSwitchTab(tabItem.id as any)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                isActive
                  ? 'bg-gradient-to-r from-indigo-600 to-indigo-700 text-white shadow-sm shadow-indigo-600/20'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tabItem.label}</span>
            </button>
          );
        })}
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 12, scale: 0.995 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -10, scale: 0.995 }}
          transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
          className="space-y-6"
        >
      {activeTab === 'dashboard' && (
        <div className="space-y-6">
          {/* Executive Overview Header Card */}
          <div className="p-6 sm:p-7 rounded-3xl bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white shadow-xl relative overflow-hidden border border-indigo-800/50">
            <div className="absolute top-0 right-0 p-8 opacity-10 pointer-events-none">
              <LayoutDashboard className="w-56 h-56 text-indigo-300" />
            </div>

            <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-5">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-3 py-1 rounded-full text-xs font-black bg-amber-400 text-slate-950 uppercase tracking-wide flex items-center gap-1.5 shadow-xs">
                    <Sparkles className="w-3.5 h-3.5 text-slate-950" />
                    <span>RINGKASAN LITERASI &amp; NUMERASI</span>
                  </span>
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-white/10 text-indigo-200 border border-white/20">
                    SMAN 3 Tumijajar
                  </span>
                  <span className={`px-3 py-1 rounded-full text-xs font-black uppercase ${
                    liveScheduleEval.isAllowed ? 'bg-emerald-500 text-white' : 'bg-slate-700 text-slate-300'
                  }`}>
                    {liveScheduleEval.isAllowed ? 'SESI AKTIF HARI INI' : 'SESI DITUTUP JADWAL'}
                  </span>
                </div>

                <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                  Ringkasan Data Literasi &amp; Numerasi
                </h2>
                <p className="text-xs sm:text-sm text-indigo-200 max-w-2xl font-medium leading-relaxed">
                  Menampilkan ringkasan Rapor Pendidikan, hasil tes CBT &amp; Excel, status bank soal, dan perkiraan capaian tahun berikutnya secara terpisah untuk Literasi dan Numerasi.
                </p>
              </div>

              <div className="flex flex-col gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleSwitchTab('bank_soal')}
                  className="px-5 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs shadow-lg hover:scale-[1.02] active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <BookOpen className="w-4 h-4" />
                  <span>Olah Bank Soal &amp; Wacana</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchTab('rekap')}
                  className="px-5 py-2.5 rounded-2xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs border border-white/20 transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <Layers className="w-4 h-4 text-indigo-300" />
                  <span>Lihat Rekap Data Siswa ({cleanLitNumRecords.length})</span>
                </button>
              </div>
            </div>
          </div>

          {/* Metrics Overview Cards (4 Grid Cards) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Card 1: Literasi Rapor Resmi */}
            <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-3 relative overflow-hidden">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-black uppercase tracking-wider text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-lg border border-indigo-200">
                  RAPOR LITERASI RESMI
                </span>
                <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md">
                  <BookOpen className="w-5 h-5" />
                </div>
              </div>
              <div>
                <p className="text-3xl font-black text-slate-900 font-mono tracking-tight tabular-nums">
                  {roundAccuratePercent(parsedRaporDoc?.skorLiterasi ?? estimation2026.baselineLitScore, 1)}%
                </p>
                <p className="text-xs font-extrabold text-emerald-700 mt-1 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{parsedRaporDoc?.capaianLiterasi || estimation2026.baselineLitBand}</span>
                </p>
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500 font-medium">
                <span>Dokumen Rapor:</span>
                <span className="font-bold text-slate-800">
                  {parsedRaporDoc?.tahun
                    ? `Tahun ${parsedRaporDoc.tahun}`
                    : estimation2026.uploadedRaporYear
                    ? `Tahun ${estimation2026.uploadedRaporYear}`
                    : 'Belum Diunggah'}
                </span>
              </div>
            </div>

            {/* Card 2: Numerasi Rapor Resmi */}
            <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-3 relative overflow-hidden">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-black uppercase tracking-wider text-amber-800 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200">
                  RAPOR NUMERASI RESMI
                </span>
                <div className="w-10 h-10 rounded-2xl bg-amber-500 text-white flex items-center justify-center shadow-md">
                  <Calculator className="w-5 h-5" />
                </div>
              </div>
              <div>
                <p className="text-3xl font-black text-slate-900 font-mono tracking-tight tabular-nums">
                  {roundAccuratePercent(parsedRaporDoc?.skorNumerasi ?? estimation2026.baselineNumScore, 1)}%
                </p>
                <p className="text-xs font-extrabold text-sky-700 mt-1 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-sky-600" />
                  <span>{parsedRaporDoc?.capaianNumerasi || estimation2026.baselineNumBand}</span>
                </p>
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500 font-medium">
                <span>Dokumen Rapor:</span>
                <span className="font-bold text-slate-800">
                  {parsedRaporDoc?.tahun
                    ? `Tahun ${parsedRaporDoc.tahun}`
                    : estimation2026.uploadedRaporYear
                    ? `Tahun ${estimation2026.uploadedRaporYear}`
                    : 'Belum Diunggah'}
                </span>
              </div>
            </div>

            {/* Card 3: Total Rekam Hasil Siswa */}
            <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-3 relative overflow-hidden">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-black uppercase tracking-wider text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                  REKAM DATA SISWA
                </span>
                <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-md">
                  <Layers className="w-5 h-5" />
                </div>
              </div>
              <div>
                <p className="text-3xl font-black text-slate-900 font-mono tracking-tight">
                  {estimation2026.totalStudentsEvaluated} <span className="text-sm font-bold text-slate-400">Siswa Teruji</span>
                </p>
                <p className="text-xs font-extrabold text-indigo-700 mt-1">
                  Lit: {reconciledLitNum.uniqueLiterasiStudents.length} • Num: {reconciledLitNum.uniqueNumerasiStudents.length} Siswa
                </p>
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500 font-medium">
                <span>Master Data Siswa:</span>
                <span className="font-bold text-slate-800">{state?.students?.length || 0} Terdaftar • {state?.classes?.length || 0} Kelas</span>
              </div>
            </div>

            {/* Card 4: Proyeksi Estimasi Periode Selanjutnya */}
            <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-3 relative overflow-hidden">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-black uppercase tracking-wider text-purple-800 bg-purple-50 px-2.5 py-1 rounded-lg border border-purple-200">
                  ESTIMASI PERIODE SELANJUTNYA
                </span>
                <div className="w-10 h-10 rounded-2xl bg-purple-600 text-white flex items-center justify-center shadow-md">
                  <TrendingUp className="w-5 h-5" />
                </div>
              </div>
              <div>
                <p className="text-2xl font-black text-slate-900 font-mono tracking-tight">
                  Lit: {estimation2026.literasiProjectedCompetencePercent}%
                </p>
                <p className="text-xs font-extrabold text-purple-700 mt-0.5 font-mono">
                  Num: {estimation2026.numerasiProjectedCompetencePercent}%
                </p>
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500 font-medium">
                <span>
                  {estimation2026.uploadedRaporYear ? `vs Rapor ${estimation2026.uploadedRaporYear}:` : 'Estimasi Gabungan:'}
                </span>
                <span className={`font-bold ${estimation2026.literasiGrowthDelta >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {estimation2026.literasiGrowthDelta >= 0 ? '+' : ''}{estimation2026.literasiGrowthDelta}% Lit • {estimation2026.numerasiGrowthDelta >= 0 ? '+' : ''}{estimation2026.numerasiGrowthDelta}% Num
                </span>
              </div>
            </div>
          </div>

          {/* Section: Dual Summary Panels */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Summary Panel 1: Rapor Pendidikan Kemendikdasmen RI */}
            <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                  <h3 className="font-black text-slate-900 text-base">Capaian Rapor Pendidikan Resmi</h3>
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300">
                  {parsedRaporDoc?.tahun ? `Tahun ${parsedRaporDoc.tahun}` : 'Belum Diunggah'}
                </span>
              </div>

              {parsedRaporDoc ? (
                <div className="space-y-4 text-xs">
                  {/* Literasi Progress Bar */}
                  <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-extrabold text-indigo-950 text-xs">Literasi Membaca (A.1):</span>
                      <span className="font-black text-indigo-700 text-sm font-mono tabular-nums">{roundAccuratePercent(parsedRaporDoc.skorLiterasi, 1)}%</span>
                    </div>
                    <div className="w-full bg-slate-200 rounded-full h-3 overflow-hidden flex shadow-inner">
                      <div style={{ width: `${parsedRaporDoc.literasiMahirPercent}%` }} className="bg-emerald-500 h-full" title={`Mahir: ${parsedRaporDoc.literasiMahirPercent}%`} />
                      <div style={{ width: `${parsedRaporDoc.literasiCakapPercent}%` }} className="bg-sky-500 h-full" title={`Cakap: ${parsedRaporDoc.literasiCakapPercent}%`} />
                      <div style={{ width: `${parsedRaporDoc.literasiDasarPercent}%` }} className="bg-amber-400 h-full" title={`Dasar: ${parsedRaporDoc.literasiDasarPercent}%`} />
                      <div style={{ width: `${parsedRaporDoc.literasiPerluIntervensiPercent}%` }} className="bg-rose-500 h-full" title={`PIK: ${parsedRaporDoc.literasiPerluIntervensiPercent}%`} />
                    </div>
                    <div className="grid grid-cols-2 sm:flex sm:justify-between gap-1 text-[10px] font-bold text-slate-600 pt-1 font-mono tabular-nums">
                      <span className="text-emerald-700">Mahir: {roundAccuratePercent(parsedRaporDoc.literasiMahirPercent, 1)}%</span>
                      <span className="text-sky-700">Cakap: {roundAccuratePercent(parsedRaporDoc.literasiCakapPercent, 1)}%</span>
                      <span className="text-amber-800">Dasar: {roundAccuratePercent(parsedRaporDoc.literasiDasarPercent, 1)}%</span>
                      <span className="text-rose-700">PIK: {roundAccuratePercent(parsedRaporDoc.literasiPerluIntervensiPercent, 1)}%</span>
                    </div>
                  </div>

                  {/* Numerasi Progress Bar */}
                  <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-extrabold text-amber-950 text-xs">Numerasi Sains &amp; Matematika (A.2):</span>
                      <span className="font-black text-amber-800 text-sm font-mono tabular-nums">{roundAccuratePercent(parsedRaporDoc.skorNumerasi, 1)}%</span>
                    </div>
                    <div className="w-full bg-slate-200 rounded-full h-3 overflow-hidden flex shadow-inner">
                      <div style={{ width: `${parsedRaporDoc.numerasiMahirPercent}%` }} className="bg-emerald-500 h-full" title={`Mahir: ${parsedRaporDoc.numerasiMahirPercent}%`} />
                      <div style={{ width: `${parsedRaporDoc.numerasiCakapPercent}%` }} className="bg-sky-500 h-full" title={`Cakap: ${parsedRaporDoc.numerasiCakapPercent}%`} />
                      <div style={{ width: `${parsedRaporDoc.numerasiDasarPercent}%` }} className="bg-amber-400 h-full" title={`Dasar: ${parsedRaporDoc.numerasiDasarPercent}%`} />
                      <div style={{ width: `${parsedRaporDoc.numerasiPerluIntervensiPercent}%` }} className="bg-rose-500 h-full" title={`PIK: ${parsedRaporDoc.numerasiPerluIntervensiPercent}%`} />
                    </div>
                    <div className="grid grid-cols-2 sm:flex sm:justify-between gap-1 text-[10px] font-bold text-slate-600 pt-1 font-mono tabular-nums">
                      <span className="text-emerald-700">Mahir: {roundAccuratePercent(parsedRaporDoc.numerasiMahirPercent, 1)}%</span>
                      <span className="text-sky-700">Cakap: {roundAccuratePercent(parsedRaporDoc.numerasiCakapPercent, 1)}%</span>
                      <span className="text-amber-800">Dasar: {roundAccuratePercent(parsedRaporDoc.numerasiDasarPercent, 1)}%</span>
                      <span className="text-rose-700">PIK: {roundAccuratePercent(parsedRaporDoc.numerasiPerluIntervensiPercent, 1)}%</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 text-center space-y-2">
                  <p className="text-xs text-slate-600 font-medium">Dokumen Rapor Pendidikan resmi belum diunggah.</p>
                  {!isKoordinatorOnly && (
                    <button
                      type="button"
                      onClick={() => handleSwitchTab('upload_rapor')}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl transition-all cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Unggah File Rapor Pendidikan</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Summary Panel 2: Ringkasan Hasil CBT Live & Akumulasi Siswa */}
            <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-5 h-5 text-indigo-600" />
                  <h3 className="font-black text-slate-900 text-base">Hasil CBT &amp; Akumulasi Nilai Siswa</h3>
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-indigo-100 text-indigo-900 border border-indigo-200">
                  {cleanLitNumRecords.length} Tervalidasi
                </span>
              </div>

              {(() => {
                const litRecs = reconciledLitNum.uniqueLiterasiStudents;
                const numRecs = reconciledLitNum.uniqueNumerasiStudents;
                const avgLit = litRecs.length > 0 ? roundAccuratePercent(litRecs.reduce((a, b) => a + b.score, 0) / litRecs.length, 1) : 0;
                const avgNum = numRecs.length > 0 ? roundAccuratePercent(numRecs.reduce((a, b) => a + b.score, 0) / numRecs.length, 1) : 0;
                const combinedByStudent = new Map<string, { lit?: number; num?: number }>();
                litRecs.forEach((r) => {
                  const prev = combinedByStudent.get(r.studentId) || {};
                  combinedByStudent.set(r.studentId, { ...prev, lit: r.score });
                });
                numRecs.forEach((r) => {
                  const prev = combinedByStudent.get(r.studentId) || {};
                  combinedByStudent.set(r.studentId, { ...prev, num: r.score });
                });
                const combinedList = Array.from(combinedByStudent.values()).map((v) =>
                  v.lit !== undefined && v.num !== undefined ? (v.lit + v.num) / 2 : (v.lit ?? v.num ?? 0)
                );
                const avgCombined = combinedList.length > 0 ? roundAccuratePercent(combinedList.reduce((a, b) => a + b, 0) / combinedList.length, 1) : 0;
                const mCount = combinedList.filter((s) => s >= 85).length;
                const cCount = combinedList.filter((s) => s >= 70 && s < 85).length;
                const dCount = combinedList.filter((s) => s >= 40 && s < 70).length;
                const iCount = combinedList.filter((s) => s < 40).length;
                const [pctM, pctC, pctD, pctI] = allocateAccuratePercentages([mCount, cCount, dCount, iCount], 1);
                const zeroCount = cleanLitNumRecords.filter((r) => r.score === 0).length;

                return (
                  <div className="space-y-4 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 space-y-1 text-center">
                        <span className="text-[10px] font-bold text-indigo-700 uppercase">Rata-rata Literasi</span>
                        <p className="text-2xl font-black text-indigo-900 font-mono tabular-nums">{litRecs.length > 0 ? `${avgLit}%` : '-'}</p>
                        <span className="text-[10px] text-slate-500 font-medium block">{litRecs.length} / {state?.students?.length || 0} Siswa Master</span>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 space-y-1 text-center">
                        <span className="text-[10px] font-bold text-amber-800 uppercase">Rata-rata Numerasi</span>
                        <p className="text-2xl font-black text-amber-950 font-mono tabular-nums">{numRecs.length > 0 ? `${avgNum}%` : '-'}</p>
                        <span className="text-[10px] text-slate-500 font-medium block">{numRecs.length} / {state?.students?.length || 0} Siswa Master</span>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-1 text-center">
                        <span className="text-[10px] font-bold text-emerald-800 uppercase">Rata-rata Gabungan</span>
                        <p className="text-2xl font-black text-emerald-950 font-mono tabular-nums">{combinedList.length > 0 ? `${avgCombined}%` : '-'}</p>
                        <span className="text-[10px] text-slate-500 font-medium block">{combinedList.length} Siswa Teruji</span>
                      </div>
                    </div>

                    {combinedList.length > 0 && (
                      <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                        <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                          <span>Distribusi Tingkatan Siswa (Gabungan):</span>
                          <span className="font-mono text-indigo-700">Total 100%</span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-[10.5px] font-mono tabular-nums">
                          <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200">
                            <span className="block text-[9.5px] font-sans font-bold text-emerald-700 uppercase">Mahir</span>
                            <span className="font-black text-emerald-900">{pctM}%</span>
                          </div>
                          <div className="p-2 rounded-xl bg-sky-50 border border-sky-200">
                            <span className="block text-[9.5px] font-sans font-bold text-sky-700 uppercase">Cakap</span>
                            <span className="font-black text-sky-900">{pctC}%</span>
                          </div>
                          <div className="p-2 rounded-xl bg-amber-50 border border-amber-200">
                            <span className="block text-[9.5px] font-sans font-bold text-amber-700 uppercase">Dasar</span>
                            <span className="font-black text-amber-900">{pctD}%</span>
                          </div>
                          <div className="p-2 rounded-xl bg-rose-50 border border-rose-200">
                            <span className="block text-[9.5px] font-sans font-bold text-rose-700 uppercase">Intervensi</span>
                            <span className="font-black text-rose-900">{pctI}%</span>
                          </div>
                        </div>
                      </div>
                    )}

                    {unmatchedLitNumRecords.length > 0 && (
                      <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between text-xs gap-2">
                        <span className="font-bold flex items-center gap-1.5 min-w-0">
                          <Info className="w-4 h-4 text-amber-600 shrink-0" />
                          <span>{unmatchedLitNumRecords.length} baris Excel di luar Master Siswa ({state?.students?.length || 0} siswa) disaring agar data tidak berlebih.</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setRekapFilterType('unmatched');
                            handleSwitchTab('rekap');
                          }}
                          className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg text-[10.5px] cursor-pointer shrink-0 self-start sm:self-auto whitespace-nowrap"
                        >
                          Periksa
                        </button>
                      </div>
                    )}

                    {zeroCount > 0 && (
                      <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-950 flex flex-col sm:flex-row sm:items-center justify-between text-xs gap-2">
                        <span className="font-extrabold flex items-center gap-1.5 min-w-0">
                          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                          <span>Terdeteksi {zeroCount} Siswa Skor 0 (Tidak Mengerjakan)</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => handleSwitchTab('rekap')}
                          className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg text-[10.5px] cursor-pointer shrink-0 self-start sm:self-auto whitespace-nowrap"
                        >
                          Lihat Rekap
                        </button>
                      </div>
                    )}

                    <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <span className="font-extrabold text-slate-900 text-xs block">Lihat Rekapitulasi Lengkap Per Rombel</span>
                        <span className="text-[11px] text-slate-500">Tersedia fitur ekspor Excel &amp; pencarian otomatis.</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSwitchTab('rekap')}
                        className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer transition-all shrink-0 self-start sm:self-auto whitespace-nowrap"
                      >
                        Buka Rekapitulasi
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Smart Priority Recommendations & School Action Plan Card */}
          {smartRecommendations.recommendations.length > 0 && (
            <div className="p-6 rounded-3xl bg-gradient-to-br from-amber-50/70 via-white to-indigo-50/50 border border-amber-200 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-amber-200/70 pb-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-black uppercase bg-amber-200 text-amber-950">
                      PRIORITAS REKOMENDASI SEKOLAH
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-white text-slate-700 border border-slate-200">
                      {smartRecommendations.raporYear
                        ? `Acuan Rapor Tahun ${smartRecommendations.raporYear}`
                        : 'Acuan Data Siswa Terkini'}
                    </span>
                  </div>
                  <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-amber-600" />
                    <span>Langkah Tindak Lanjut Prioritas Rapor Pendidikan</span>
                  </h3>
                  <p className="text-xs text-slate-600 font-medium leading-relaxed">
                    {smartRecommendations.headlineActionNote}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setAnalyticsSubTab('schedule_estimator');
                      handleSwitchTab('analytics');
                    }}
                    className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs shadow-xs cursor-pointer transition-all"
                  >
                    Lihat di Estimasi Periode Selanjutnya
                  </button>
                  {parsedRaporDoc && (
                    <button
                      type="button"
                      onClick={() => {
                        setRaporSubTab('rekomendasi');
                        handleSwitchTab('upload_rapor');
                      }}
                      className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 font-bold text-xs cursor-pointer transition-all"
                    >
                      Semua Rekomendasi ({smartRecommendations.totalCount})
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {smartRecommendations.recommendations.slice(0, 3).map((rec) => (
                  <div
                    key={rec.id}
                    className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs flex flex-col justify-between space-y-3"
                  >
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
                        <span className="text-[10.5px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md">
                          {rec.kategoriLabel}
                        </span>
                      </div>
                      <h4 className="font-black text-sm text-slate-900 leading-snug">{rec.judulSederhana}</h4>
                      {rec.ringkasanMasalahSederhana && (
                        <p className="text-[11.5px] text-slate-600 leading-relaxed line-clamp-2">
                          {rec.ringkasanMasalahSederhana}
                        </p>
                      )}
                      {rec.langkahPraktis[0] && (
                        <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200 text-[11px] text-emerald-950 font-medium flex items-start gap-1.5">
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          <span className="line-clamp-2">{rec.langkahPraktis[0]}</span>
                        </div>
                      )}
                    </div>
                    <div className="pt-2 border-t border-slate-100 text-[10.5px] font-semibold text-slate-500">
                      Pelaksana: <strong className="text-slate-700">{rec.targetPihak}</strong>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Quick Module Launchpad Grid */}
          <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-4">
            <div className="border-b border-slate-100 pb-3 flex items-center justify-between">
              <h3 className="font-black text-slate-900 text-base">Menu Cepat Literasi &amp; Numerasi</h3>
              <span className="text-xs text-slate-500 font-medium">SMAN 3 Tumijajar</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* Card 1: Bank Soal */}
              <div
                onClick={() => handleSwitchTab('bank_soal')}
                className="p-5 rounded-2xl border-2 border-indigo-100 hover:border-indigo-400 bg-indigo-50/40 hover:bg-indigo-50/90 transition-all cursor-pointer space-y-2 group"
              >
                <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-md group-hover:scale-110 transition-transform">
                  <BookOpen className="w-5 h-5" />
                </div>
                <h4 className="font-black text-sm text-slate-900">Kelola Bank Soal &amp; Jadwal</h4>
                <p className="text-xs text-slate-600 leading-relaxed font-medium">
                  Susun soal dan wacana, serta atur jadwal otomatis hari Selasa (Literasi) &amp; Rabu (Numerasi).
                </p>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-indigo-700 pt-1">
                  <span>Buka Bank Soal</span>
                  <ChevronRight className="w-4 h-4" />
                </span>
              </div>

              {/* Card 2: Proyeksi Periode Selanjutnya */}
              <div
                onClick={() => handleSwitchTab('analytics')}
                className="p-5 rounded-2xl border-2 border-purple-100 hover:border-purple-400 bg-purple-50/40 hover:bg-purple-50/90 transition-all cursor-pointer space-y-2 group"
              >
                <div className="w-10 h-10 rounded-xl bg-purple-600 text-white flex items-center justify-center shadow-md group-hover:scale-110 transition-transform">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <h4 className="font-black text-sm text-slate-900">Analisis &amp; Estimasi Periode Selanjutnya</h4>
                <p className="text-xs text-slate-600 leading-relaxed font-medium">
                  Lihat grafik hasil Literasi &amp; Numerasi terpisah, perkiraan Rapor Pendidikan periode selanjutnya dari CBT &amp; Excel, serta langkah benahi sekolah.
                </p>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-purple-700 pt-1">
                  <span>Lihat Analisis &amp; Estimasi</span>
                  <ChevronRight className="w-4 h-4" />
                </span>
              </div>

              {/* Card 3: Rekap Data Siswa */}
              <div
                onClick={() => handleSwitchTab('rekap')}
                className="p-5 rounded-2xl border-2 border-emerald-100 hover:border-emerald-400 bg-emerald-50/40 hover:bg-emerald-50/90 transition-all cursor-pointer space-y-2 group"
              >
                <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-md group-hover:scale-110 transition-transform">
                  <Layers className="w-5 h-5" />
                </div>
                <h4 className="font-black text-sm text-slate-900">Rekapitulasi Data Hasil Siswa</h4>
                <p className="text-xs text-slate-600 leading-relaxed font-medium">
                  Rekap nilai siswa per kelas tanpa data ganda, lengkap dengan unduhan PDF &amp; Excel Literasi/Numerasi terpisah.
                </p>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 pt-1">
                  <span>Buka Rekap Data Siswa</span>
                  <ChevronRight className="w-4 h-4" />
                </span>
              </div>

              {/* Card 4: Unggah Rapor (Admin & Operator only) */}
              {!isKoordinatorOnly && (
                <>
                  <div
                    onClick={() => handleSwitchTab('upload_rapor')}
                    className="p-5 rounded-2xl border-2 border-sky-100 hover:border-sky-400 bg-sky-50/40 hover:bg-sky-50/90 transition-all cursor-pointer space-y-2 group"
                  >
                    <div className="w-10 h-10 rounded-xl bg-sky-600 text-white flex items-center justify-center shadow-md group-hover:scale-110 transition-transform">
                      <FileSpreadsheet className="w-5 h-5" />
                    </div>
                    <h4 className="font-black text-sm text-slate-900">Unggah Rapor Pendidikan Kemendikdasmen</h4>
                    <p className="text-xs text-slate-600 leading-relaxed font-medium">
                      Unggah file resmi Rapor Pendidikan PBD (.xlsx), pembacaan otomatis seluruh sheet indikator.
                    </p>
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-sky-700 pt-1">
                      <span>Buka Form Unggah</span>
                      <ChevronRight className="w-4 h-4" />
                    </span>
                  </div>

                  <div
                    onClick={() => handleSwitchTab('upload_googleform')}
                    className="p-5 rounded-2xl border-2 border-amber-100 hover:border-amber-400 bg-amber-50/40 hover:bg-amber-50/90 transition-all cursor-pointer space-y-2 group"
                  >
                    <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shadow-md group-hover:scale-110 transition-transform">
                      <UploadCloud className="w-5 h-5" />
                    </div>
                    <h4 className="font-black text-sm text-slate-900">Impor Multi-File Google Form Excel</h4>
                    <p className="text-xs text-slate-600 leading-relaxed font-medium">
                      Pengolahan massal file Excel Google Form dengan mesin otomatis pembersih data ganda.
                    </p>
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-800 pt-1">
                      <span>Buka Impor Excel</span>
                      <ChevronRight className="w-4 h-4" />
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: ANALYTICS & ESTIMASI RAPOR PENDIDIKAN PERIODE SELANJUTNYA */}
      {activeTab === 'analytics' && (
        <div className="space-y-6">
          {/* Sub-tab Navigation */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-2 bg-white rounded-2xl border border-slate-200 shadow-2xs">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setAnalyticsSubTab('visual_dashboard')}
                className={`px-4 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-2 cursor-pointer ${
                  analyticsSubTab === 'visual_dashboard'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <TrendingUp className="w-4 h-4" />
                <span>Grafik &amp; Laporan Literasi / Numerasi</span>
              </button>

              <button
                type="button"
                onClick={() => setAnalyticsSubTab('schedule_estimator')}
                className={`px-4 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-2 cursor-pointer ${
                  analyticsSubTab === 'schedule_estimator'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Sliders className="w-4 h-4" />
                <span>Kontrol Penjadwalan &amp; Estimasi Periode Selanjutnya</span>
              </button>
            </div>

            <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-lg border border-indigo-200">
              {analyticsSubTab === 'visual_dashboard' ? 'Visualisasi & Tabel Hasil Siswa' : 'Mode Otomatisasi Sistem'}
            </span>
          </div>

          {analyticsSubTab === 'visual_dashboard' ? (
            <LitNumExecutiveAnalyticsView />
          ) : (
            <div className="space-y-6">
          {/* Card Sakelar Aktifkan / Matikan & Penjadwalan Otomatis LitNum */}
          <div className="p-6 bg-white border-2 border-indigo-200 rounded-3xl shadow-sm space-y-5">
            {/* Header: Judul & Sakelar Master */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-3 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-indigo-100 text-indigo-900 border border-indigo-200">
                    KONTROL &amp; OTOMATISASI PENJADWALAN LITNUM
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                    SMAN 3 Tumijajar
                  </span>
                </div>
                <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
                  <Calendar className="w-5 h-5 text-indigo-600" />
                  <span>Pengaturan Jadwal Pelaksanaan &amp; Otomatisasi Sistem</span>
                </h3>
                <p className="text-xs text-slate-500 font-medium leading-relaxed">
                  Pengerjaan diatur otomatis: <strong>Selasa untuk Literasi</strong> dan <strong>Rabu untuk Numerasi</strong>. Di luar hari dan jam terjadwal, sistem pengerjaan otomatis <strong>mati / terkunci</strong> bagi siswa.
                </p>
              </div>

              {/* Master Toggle Button */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const nextConfig = { ...scheduleState, isEnabled: !scheduleState.isEnabled };
                    setScheduleState(nextConfig);
                    saveLitNumScheduleConfig(nextConfig);
                  }}
                  className={`px-5 py-2.5 rounded-2xl font-black text-xs flex items-center gap-2 transition-all cursor-pointer shadow-md ${
                    scheduleState.isEnabled
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-600/20'
                      : 'bg-rose-600 hover:bg-rose-700 text-white shadow-rose-600/20'
                  }`}
                >
                  <RefreshCw className={`w-4 h-4 ${scheduleState.isEnabled ? 'animate-spin' : ''}`} style={{ animationDuration: '4s' }} />
                  <span>{scheduleState.isEnabled ? 'SAKELAR SISTEM: AKTIF' : 'SAKELAR SISTEM: NONAKTIF (MATI)'}</span>
                </button>
              </div>
            </div>

            {/* Live Real-time Status Card Preview */}
            <div className={`p-4 rounded-2xl border-2 flex flex-col md:flex-row items-start md:items-center justify-between gap-3 ${
              liveScheduleEval.isAllowed
                ? 'bg-emerald-50/80 border-emerald-300 text-emerald-950'
                : 'bg-amber-50/80 border-amber-300 text-amber-950'
            }`}>
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div className={`p-2.5 rounded-xl text-white shrink-0 mt-0.5 ${
                  liveScheduleEval.isAllowed ? 'bg-emerald-600' : 'bg-amber-600'
                }`}>
                  <Activity className="w-5 h-5" />
                </div>
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-black text-xs px-2 py-0.5 rounded bg-white/80 border border-current shadow-2xs shrink-0">
                      {liveScheduleEval.dayName}, {liveScheduleEval.currentHHMM} WIB
                    </span>
                    <span className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full shrink-0 ${
                      liveScheduleEval.isAllowed
                        ? 'bg-emerald-600 text-white'
                        : 'bg-amber-700 text-white'
                    }`}>
                      {liveScheduleEval.isAllowed ? 'SEDANG BUKA / BISA DIKERJAKAN' : 'DITUTUP OTOMATIS'}
                    </span>
                    {scheduleState.bypassScheduleForTesting && (
                      <span className="text-[10px] font-bold bg-purple-100 text-purple-900 border border-purple-300 px-2 py-0.5 rounded-full shrink-0">
                        Mode Simulasi Proktor Aktif
                      </span>
                    )}
                  </div>
                  <h4 className="font-extrabold text-sm text-slate-900 break-words">{liveScheduleEval.reasonTitle}</h4>
                  <p className="text-xs opacity-90 leading-relaxed break-words whitespace-normal">{liveScheduleEval.reasonMessage}</p>
                </div>
              </div>

              {/* Quick Badge Info */}
              <div className="flex md:flex-col items-start md:items-end gap-1 text-[11px] font-semibold text-slate-600 shrink-0 border-t md:border-t-0 md:border-l border-slate-200/80 pt-2 md:pt-0 md:pl-4 w-full md:w-auto justify-between md:justify-start">
                <span>Jadwal Aktif: <strong>{liveScheduleEval.scheduledDaysText}</strong></span>
                <span>Rentang Jam: <strong>{liveScheduleEval.timeRangeText}</strong></span>
              </div>
            </div>

            {/* Schedule Mode Selector & Rules */}
            <div className="space-y-3 pt-1">
              <label className="block text-xs font-black text-slate-800 uppercase tracking-wide">
                Pilih Mode Pelaksanaan LitNum:
              </label>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Option 1: Otomatis Resmi Kemendikdasmen (Selasa Lit, Rabu Num) */}
                <div
                  onClick={() => setScheduleState({ ...scheduleState, scheduleMode: 'otomatis_resmi' })}
                  className={`p-3.5 rounded-2xl border-2 cursor-pointer transition-all ${
                    (scheduleState.scheduleMode || 'otomatis_resmi') === 'otomatis_resmi'
                      ? 'bg-indigo-50/80 border-indigo-600 ring-2 ring-indigo-500/20'
                      : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-black text-indigo-900 flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-amber-500" />
                      <span>Otomatis Resmi (Paten)</span>
                    </span>
                    <span className="text-[9.5px] font-black bg-indigo-600 text-white px-2 py-0.5 rounded">
                      REKOMENDASI
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-snug">
                    <strong>Selasa = Literasi</strong>, <strong>Rabu = Numerasi</strong>. Hari selain Selasa &amp; Rabu sistem <strong>otomatis mati / terkunci</strong>.
                  </p>
                </div>

                {/* Option 2: Kustom Hari */}
                <div
                  onClick={() => setScheduleState({ ...scheduleState, scheduleMode: 'kustom_hari' })}
                  className={`p-3.5 rounded-2xl border-2 cursor-pointer transition-all ${
                    scheduleState.scheduleMode === 'kustom_hari'
                      ? 'bg-indigo-50/80 border-indigo-600 ring-2 ring-indigo-500/20'
                      : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                      <Clock className="w-4 h-4 text-indigo-600" />
                      <span>Kustom Hari Pelaksanaan</span>
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-snug">
                    Tentukan sendiri hari apa saja untuk Literasi dan Numerasi (misal jika ada ujian susulan di hari Kamis/Jumat).
                  </p>
                </div>

                {/* Option 3: Bebas Setiap Hari */}
                <div
                  onClick={() => setScheduleState({ ...scheduleState, scheduleMode: 'bebas_setiap_hari' })}
                  className={`p-3.5 rounded-2xl border-2 cursor-pointer transition-all ${
                    scheduleState.scheduleMode === 'bebas_setiap_hari'
                      ? 'bg-indigo-50/80 border-indigo-600 ring-2 ring-indigo-500/20'
                      : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                      <Layers className="w-4 h-4 text-emerald-600" />
                      <span>Buka Setiap Hari</span>
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-snug">
                    Buka setiap hari selama jam operasional aktif (cocok untuk periode pekan asesmen serentak sekolah).
                  </p>
                </div>
              </div>
            </div>

            {/* Custom Days Checkbox Row (if kustom_hari selected) */}
            {scheduleState.scheduleMode === 'kustom_hari' && (
              <div className="p-4 rounded-2xl bg-indigo-50/40 border border-indigo-200 space-y-3">
                <span className="text-xs font-black text-indigo-900 block">
                  Pengaturan Hari Khusus Literasi &amp; Numerasi:
                </span>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="p-3 rounded-xl bg-white border border-indigo-100 space-y-2">
                    <span className="font-bold text-indigo-950 flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-indigo-600" />
                      <span>Hari Aktif Literasi:</span>
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {[1, 2, 3, 4, 5, 6].map((dayIdx) => {
                        const isSelected = (scheduleState.activeDaysLiterasi || [2]).includes(dayIdx);
                        return (
                          <button
                            key={`lit-day-${dayIdx}`}
                            type="button"
                            onClick={() => {
                              const cur = scheduleState.activeDaysLiterasi || [2];
                              const next = isSelected ? cur.filter((d) => d !== dayIdx) : [...cur, dayIdx];
                              setScheduleState({ ...scheduleState, activeDaysLiterasi: next });
                            }}
                            className={`px-2.5 py-1 rounded-lg font-bold text-[11px] border cursor-pointer transition-all ${
                              isSelected
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {DAY_NAMES[dayIdx]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-white border border-indigo-100 space-y-2">
                    <span className="font-bold text-indigo-950 flex items-center gap-1.5">
                      <Calculator className="w-3.5 h-3.5 text-teal-600" />
                      <span>Hari Aktif Numerasi:</span>
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {[1, 2, 3, 4, 5, 6].map((dayIdx) => {
                        const isSelected = (scheduleState.activeDaysNumerasi || [3]).includes(dayIdx);
                        return (
                          <button
                            key={`num-day-${dayIdx}`}
                            type="button"
                            onClick={() => {
                              const cur = scheduleState.activeDaysNumerasi || [3];
                              const next = isSelected ? cur.filter((d) => d !== dayIdx) : [...cur, dayIdx];
                              setScheduleState({ ...scheduleState, activeDaysNumerasi: next });
                            }}
                            className={`px-2.5 py-1 rounded-lg font-bold text-[11px] border cursor-pointer transition-all ${
                              isSelected
                                ? 'bg-teal-600 text-white border-teal-600 shadow-2xs'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {DAY_NAMES[dayIdx]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Jam Mulai & Jam Selesai Row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs pt-1">
              <div>
                <label className="block font-bold text-slate-700 mb-1 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Jam Mulai Pengerjaan (WIB):</span>
                </label>
                <input
                  type="time"
                  value={scheduleState.jamMulai}
                  onChange={(e) => setScheduleState({ ...scheduleState, jamMulai: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-rose-600" />
                  <span>Jam Selesai Pengerjaan (WIB):</span>
                </label>
                <input
                  type="time"
                  value={scheduleState.jamSelesai}
                  onChange={(e) => setScheduleState({ ...scheduleState, jamSelesai: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Domain Aktif Pengerjaan:</label>
                <select
                  value={scheduleState.activeDomain || 'otomatis_hari'}
                  onChange={(e) => setScheduleState({ ...scheduleState, activeDomain: e.target.value as any })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="otomatis_hari">Otomatis Sesuai Hari (Selasa: Literasi, Rabu: Numerasi)</option>
                  <option value="literasi">Paksa Khusus Literasi Saja</option>
                  <option value="numerasi">Paksa Khusus Numerasi Saja</option>
                  <option value="semua">Buka Keduanya Sekaligus</option>
                </select>
              </div>
            </div>

            {/* Testing / Bypass Mode Checkbox */}
            <div className="p-3 rounded-2xl bg-purple-50/70 border border-purple-200 flex items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5">
                <span className="font-extrabold text-purple-950 flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-purple-700" />
                  <span>Mode Uji Coba Proktor (Buka Jadwal Kapan Saja)</span>
                </span>
                <p className="text-[11px] text-purple-800">
                  Aktifkan ini jika ingin menguji coba pengerjaan CBT di luar hari Selasa/Rabu untuk memastikan soal siap dikerjakan.
                </p>
              </div>
              <input
                type="checkbox"
                checked={Boolean(scheduleState.bypassScheduleForTesting)}
                onChange={(e) => setScheduleState({ ...scheduleState, bypassScheduleForTesting: e.target.checked })}
                className="w-5 h-5 text-purple-600 rounded border-slate-300 cursor-pointer"
              />
            </div>

            {/* Pesan Kustom Pengumuman Ditutup */}
            <div>
              <label className="block font-bold text-slate-700 text-xs mb-1">
                Pesan Khusus Saat Pengerjaan Ditutup (Muncul di Layar Siswa):
              </label>
              <input
                type="text"
                value={scheduleState.pesanPengumuman || ''}
                onChange={(e) => setScheduleState({ ...scheduleState, pesanPengumuman: e.target.value })}
                placeholder="Contoh: Pengerjaan Literasi & Numerasi terjadwal setiap Selasa (Literasi) dan Rabu (Numerasi) pukul 07:30 - 12:00 WIB."
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900"
              />
            </div>

            {/* Bottom Actions: Save */}
            <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-slate-100">
              <span className="text-[11px] text-slate-500 font-medium">
                Terakhir diperbarui: {scheduleState.updatedAt ? new Date(scheduleState.updatedAt).toLocaleString('id-ID') : 'Belum diatur'} • Oleh: {scheduleState.updatedBy || 'Koordinator LitNum'}
              </span>

              <button
                type="button"
                onClick={async () => {
                  const success = await saveLitNumScheduleConfig(scheduleState);
                  if (success) {
                    showToast('Jadwal LitNum Disimpan', 'Konfigurasi otomatisasi jadwal pengerjaan telah disinkronkan ke seluruh sistem.', 'success');
                  }
                }}
                className="w-full sm:w-auto px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs rounded-xl shadow-md shadow-indigo-600/20 flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95"
              >
                <Save className="w-4 h-4" />
                <span>Simpan Pengaturan Penjadwalan</span>
              </button>
            </div>
          </div>

          {/* Card Estimate Proyeksi Rapor Pendidikan Periode Selanjutnya */}
          <div className="p-6 sm:p-7 bg-gradient-to-br from-amber-50 via-amber-100/40 to-orange-50 border-2 border-amber-300 rounded-3xl shadow-md relative overflow-hidden space-y-6">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-amber-200/80 pb-5">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-3 py-1 rounded-full text-[10.5px] font-black uppercase tracking-wider bg-amber-200 text-amber-950 border border-amber-300 flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-amber-800" />
                    <span>ESTIMASI RAPOR PENDIDIKAN PERIODE SELANJUTNYA</span>
                  </span>
                  <span className="px-2.5 py-1 rounded-full text-[10.5px] font-bold bg-white text-slate-800 border border-amber-200 shadow-2xs">
                    {estimation2026.totalStudentsEvaluated} Siswa Unik • {estimation2026.totalTestsEvaluated} Hasil Terbaru
                  </span>
                </div>
                <h3 className="text-xl sm:text-2xl font-black text-slate-900 flex items-center gap-2.5">
                  <Award className="w-7 h-7 text-amber-600 shrink-0" />
                  <span>Estimasi Rapor Pendidikan {state?.schoolInfo?.namaSekolah || 'SMAN 3 Tumijajar'} — Periode Selanjutnya</span>
                </h3>
                <p className="text-xs text-slate-600 font-medium leading-relaxed max-w-3xl">
                  Gambaran perkiraan capaian literasi &amp; numerasi periode selanjutnya sesuai kaidah Kemendikdasmen (% Mahir &ge;85 + Cakap 70–84), dihitung otomatis dari{' '}
                  {estimation2026.uploadedRaporYear ? `Rapor Pendidikan Tahun ${estimation2026.uploadedRaporYear}` : 'data dasar yang tersedia'} serta hasil tes terbaru siswa via CBT maupun Excel.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row lg:flex-col gap-2 shrink-0">
                <div className="px-4 py-2.5 bg-white rounded-2xl border border-amber-300 shadow-2xs text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="text-[10px] uppercase font-bold text-slate-500 block">Acuan Rapor Terunggah:</span>
                    <strong className="text-sm font-black text-slate-900">
                      {estimation2026.uploadedRaporYear ? `Tahun ${estimation2026.uploadedRaporYear}` : 'Belum Diunggah'}
                    </strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSwitchTab('upload_rapor')}
                    className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-extrabold text-[11px] transition-all cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Kelola / Unggah Rapor
                  </button>
                </div>
              </div>
            </div>

            {/* Domain Separation Switcher for Estimator */}
            <div className="p-2 rounded-2xl bg-white/90 border border-amber-200 flex flex-wrap items-center gap-2">
              <span className="text-xs font-extrabold text-slate-600 px-2">Tampilan Estimasi:</span>
              <button
                type="button"
                onClick={() => setEstimatorDomainFocus('all')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer whitespace-nowrap ${
                  estimatorDomainFocus === 'all' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Literasi &amp; Numerasi
              </button>
              <button
                type="button"
                onClick={() => setEstimatorDomainFocus('literasi')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer whitespace-nowrap ${
                  estimatorDomainFocus === 'literasi' ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                }`}
              >
                Khusus Literasi
              </button>
              <button
                type="button"
                onClick={() => setEstimatorDomainFocus('numerasi')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer whitespace-nowrap ${
                  estimatorDomainFocus === 'numerasi' ? 'bg-teal-600 text-white' : 'bg-teal-50 text-teal-800 hover:bg-teal-100'
                }`}
              >
                Khusus Numerasi
              </button>
            </div>

            {/* Official Disclaimer Banner */}
            <div className="p-3.5 rounded-2xl bg-amber-100/80 border border-amber-300/80 flex items-start gap-2.5 text-xs text-amber-950 font-medium">
              <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                <strong>Catatan Penting:</strong> {estimation2026.disclaimer}
              </p>
            </div>

            {/* Automatic CBT & Excel Live Data Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3.5 rounded-2xl bg-white border border-indigo-200 shadow-2xs space-y-1">
                <span className="text-[10px] font-black uppercase tracking-wider text-indigo-700 block">Data CBT Siswa</span>
                <div className="text-base font-black text-slate-900 font-mono">
                  {estimatorDomainFocus === 'literasi'
                    ? `${estimation2026.sourceBreakdown.cbtLitCount} Literasi`
                    : estimatorDomainFocus === 'numerasi'
                    ? `${estimation2026.sourceBreakdown.cbtNumCount} Numerasi`
                    : `${estimation2026.sourceBreakdown.cbtLitCount} Lit • ${estimation2026.sourceBreakdown.cbtNumCount} Num`}
                </div>
                <span className="text-[10.5px] text-slate-500 block">
                  Selesai: {estimation2026.sourceBreakdown.finalCbtIncludedCount} • Berjalan: {estimation2026.sourceBreakdown.draftCbtIncludedCount}
                </span>
              </div>
              <div className="p-3.5 rounded-2xl bg-white border border-amber-200 shadow-2xs space-y-1">
                <span className="text-[10px] font-black uppercase tracking-wider text-amber-800 block">Data Upload Excel</span>
                <div className="text-base font-black text-slate-900 font-mono">
                  {estimatorDomainFocus === 'literasi'
                    ? `${estimation2026.sourceBreakdown.excelLitCount} Literasi`
                    : estimatorDomainFocus === 'numerasi'
                    ? `${estimation2026.sourceBreakdown.excelNumCount} Numerasi`
                    : `${estimation2026.sourceBreakdown.excelLitCount} Lit • ${estimation2026.sourceBreakdown.excelNumCount} Num`}
                </div>
                <span className="text-[10.5px] text-slate-500 block">
                  Hanya di Excel: {estimation2026.sourceBreakdown.excelOnlyStudents} siswa
                </span>
              </div>
              <div className="p-3.5 rounded-2xl bg-white border border-purple-200 shadow-2xs space-y-1">
                <span className="text-[10px] font-black uppercase tracking-wider text-purple-700 block">Pengaruh Nilai Siswa Terbaru</span>
                <div className="text-base font-black text-slate-900 font-mono">
                  {estimatorDomainFocus === 'literasi'
                    ? `Literasi ${estimation2026.sourceBreakdown.litEmpiricalWeightPercent}%`
                    : estimatorDomainFocus === 'numerasi'
                    ? `Numerasi ${estimation2026.sourceBreakdown.numEmpiricalWeightPercent}%`
                    : `Lit ${estimation2026.sourceBreakdown.litEmpiricalWeightPercent}% • Num ${estimation2026.sourceBreakdown.numEmpiricalWeightPercent}%`}
                </div>
                <span className="text-[10px] text-slate-500 block">
                  CBT &amp; Excel: {estimation2026.sourceBreakdown.dualSourceStudents} siswa
                </span>
              </div>
              <div className="p-3.5 rounded-2xl bg-white border border-emerald-200 shadow-2xs space-y-1">
                <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 block">Pembaruan Data Terakhir</span>
                <div className="text-base font-black text-slate-900 font-mono">
                  {estimation2026.sourceBreakdown.latestUpdateDate || 'Rapor Terbaru'}
                </div>
                <span className="text-[10px] text-slate-500 block">
                  Nilai terbaru tiap siswa otomatis dipakai
                </span>
              </div>
            </div>

            {/* Multi-Year Historical Rapor Trajectory */}
            {estimation2026.historicalYears.length > 0 && (
              <div className="p-4 rounded-2xl bg-white/90 border border-amber-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-black text-slate-900 flex items-center gap-1.5">
                    <TrendingUp className="w-4 h-4 text-amber-600" />
                    <span>Riwayat Rapor Pendidikan &rarr; Estimasi Periode Selanjutnya</span>
                  </span>
                  <span className="text-[11px] font-semibold text-slate-500">
                    {estimation2026.historicalYears.length} Dokumen Tersimpan + Estimasi Periode Selanjutnya
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {estimation2026.historicalYears.map((hy) => (
                    <div key={hy.tahun} className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-3">
                      <span className="font-black text-slate-900">{hy.tahun}</span>
                      {estimatorDomainFocus !== 'numerasi' && (
                        <span className="font-mono text-indigo-700 font-bold">Lit: {hy.litCompetence}%</span>
                      )}
                      {estimatorDomainFocus !== 'literasi' && (
                        <span className="font-mono text-teal-700 font-bold">Num: {hy.numCompetence}%</span>
                      )}
                    </div>
                  ))}
                  <ChevronRight className="w-4 h-4 text-amber-600 shrink-0" />
                  <div className="px-3 py-2 rounded-xl bg-emerald-50 border-2 border-emerald-400 flex items-center gap-3 shadow-2xs">
                    <span className="font-black text-emerald-900">Estimasi Periode Selanjutnya</span>
                    {estimatorDomainFocus !== 'numerasi' && (
                      <span className="font-mono text-indigo-800 font-black">Lit: {estimation2026.literasiProjectedCompetencePercent}%</span>
                    )}
                    {estimatorDomainFocus !== 'literasi' && (
                      <span className="font-mono text-teal-800 font-black">Num: {estimation2026.numerasiProjectedCompetencePercent}%</span>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Dual Core Domain Estimations: Literasi & Numerasi */}
            <div className={`grid grid-cols-1 ${estimatorDomainFocus === 'all' ? 'lg:grid-cols-2' : ''} gap-6`}>
              {/* Card Estimasi Literasi */}
              {estimatorDomainFocus !== 'numerasi' && (
              <div className="p-5 sm:p-6 bg-white rounded-3xl border-2 border-indigo-200 shadow-xs space-y-5">
                <div className="flex items-start justify-between border-b border-indigo-100 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="p-3 rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-600/20">
                      <BookOpen className="w-6 h-6" />
                    </div>
                    <div>
                      <span className="text-[10.5px] font-black uppercase tracking-wider text-indigo-700 block">INDIKATOR A.1</span>
                      <h4 className="text-lg font-black text-slate-900">Kemampuan Literasi (Periode Selanjutnya)</h4>
                      <span className="text-xs text-slate-500 font-semibold">{estimation2026.literasiProjectedBand}</span>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-3xl font-black text-indigo-700 font-mono">
                      {estimation2026.literasiProjectedCompetencePercent}%
                    </div>
                    <span className="text-[10.5px] font-bold text-slate-500 block">Mencapai Kompetensi Min.</span>
                    <span className={`text-[11px] font-black inline-block mt-0.5 ${estimation2026.literasiGrowthDelta >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {estimation2026.literasiGrowthDelta >= 0 ? `+${estimation2026.literasiGrowthDelta}%` : `${estimation2026.literasiGrowthDelta}%`}{' '}
                      {estimation2026.uploadedRaporYear ? `dibanding Rapor ${estimation2026.uploadedRaporYear}` : 'vs Acuan Awal'}
                    </span>
                  </div>
                </div>

                {/* Comparison Metrics */}
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="p-2.5 rounded-2xl bg-slate-50 border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-500 uppercase block">
                      {estimation2026.uploadedRaporYear ? `1. Rapor ${estimation2026.uploadedRaporYear}` : '1. Data Awal'}
                    </span>
                    <span className="text-sm font-black text-slate-900 font-mono">{estimation2026.baselineLitCompetencePercent}%</span>
                    <span className="text-[10px] text-slate-500 block font-medium">Skor: {estimation2026.baselineLitScore}</span>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-indigo-50 border border-indigo-200">
                    <span className="text-[10px] font-bold text-indigo-700 uppercase block">2. CBT &amp; Excel</span>
                    <span className="text-sm font-black text-indigo-900 font-mono tabular-nums">{estimation2026.litPassingRatePercent}%</span>
                    <span className="text-[10px] text-indigo-600 block font-medium">Rata2: {estimation2026.avgStudentLitScore}%</span>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-emerald-50 border border-emerald-300">
                    <span className="text-[10px] font-bold text-emerald-800 uppercase block">3. Periode Berikut</span>
                    <span className="text-sm font-black text-emerald-900 font-mono tabular-nums">{estimation2026.literasiProjectedCompetencePercent}%</span>
                    <span className="text-[10px] text-emerald-700 block font-medium">Indeks: {estimation2026.literasiProjectedScore}%</span>
                  </div>
                </div>

                {/* Sebaran 4 Kategori */}
                <div className="space-y-1.5 pt-1">
                  <div className="flex justify-between text-xs font-bold text-slate-700">
                    <span>Perkiraan Sebaran Kategori Literasi (Periode Selanjutnya):</span>
                    <span className="text-indigo-700">Total: 100%</span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-3.5 overflow-hidden p-0.5 border border-slate-200 flex shadow-inner">
                    <div style={{ width: `${estimation2026.literasiMahirPercent}%` }} className="bg-emerald-500 h-full rounded-l-full transition-all" title={`Mahir: ${estimation2026.literasiMahirPercent}%`} />
                    <div style={{ width: `${estimation2026.literasiCakapPercent}%` }} className="bg-sky-500 h-full transition-all" title={`Cakap: ${estimation2026.literasiCakapPercent}%`} />
                    <div style={{ width: `${estimation2026.literasiDasarPercent}%` }} className="bg-amber-400 h-full transition-all" title={`Dasar: ${estimation2026.literasiDasarPercent}%`} />
                    <div style={{ width: `${estimation2026.literasiIntervensiPercent}%` }} className="bg-rose-500 h-full rounded-r-full transition-all" title={`Intervensi: ${estimation2026.literasiIntervensiPercent}%`} />
                  </div>
                </div>

                {/* 4 Detail Grid Box Persentase */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-[10.5px]">
                  <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 font-bold text-emerald-900">
                    <span className="text-[9.5px] uppercase block text-emerald-700">Mahir</span>
                    <span className="text-xs font-black font-mono tabular-nums">{estimation2026.literasiMahirPercent}%</span>
                  </div>
                  <div className="p-2 rounded-xl bg-sky-50 border border-sky-200 font-bold text-sky-900">
                    <span className="text-[9.5px] uppercase block text-sky-700">Cakap</span>
                    <span className="text-xs font-black font-mono tabular-nums">{estimation2026.literasiCakapPercent}%</span>
                  </div>
                  <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 font-bold text-amber-900">
                    <span className="text-[9.5px] uppercase block text-amber-700">Dasar</span>
                    <span className="text-xs font-black font-mono tabular-nums">{estimation2026.literasiDasarPercent}%</span>
                  </div>
                  <div className="p-2 rounded-xl bg-rose-50 border border-rose-200 font-bold text-rose-900">
                    <span className="text-[9.5px] uppercase block text-rose-700">Intervensi</span>
                    <span className="text-xs font-black font-mono tabular-nums">{estimation2026.literasiIntervensiPercent}%</span>
                  </div>
                </div>
              </div>
              )}

              {/* Card Estimasi Numerasi */}
              {estimatorDomainFocus !== 'literasi' && (
              <div className="p-5 sm:p-6 bg-white rounded-3xl border-2 border-teal-200 shadow-xs space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-teal-100 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="p-3 rounded-2xl bg-teal-600 text-white shadow-md shadow-teal-600/20 shrink-0">
                      <Calculator className="w-6 h-6" />
                    </div>
                    <div>
                      <span className="text-[10.5px] font-black uppercase tracking-wider text-teal-700 block">INDIKATOR A.2</span>
                      <h4 className="text-lg font-black text-slate-900">Kemampuan Numerasi (Periode Selanjutnya)</h4>
                      <span className="text-xs text-slate-500 font-semibold">{estimation2026.numerasiProjectedBand}</span>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-3xl font-black text-teal-700 font-mono tabular-nums">
                      {estimation2026.numerasiProjectedCompetencePercent}%
                    </div>
                    <span className="text-[10.5px] font-bold text-slate-500 block">Mencapai Kompetensi Min.</span>
                    <span className={`text-[11px] font-black inline-block mt-0.5 ${estimation2026.numerasiGrowthDelta >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {estimation2026.numerasiGrowthDelta >= 0 ? `+${estimation2026.numerasiGrowthDelta}%` : `${estimation2026.numerasiGrowthDelta}%`}{' '}
                      {estimation2026.uploadedRaporYear ? `dibanding Rapor ${estimation2026.uploadedRaporYear}` : 'vs Acuan Awal'}
                    </span>
                  </div>
                </div>

                {/* Comparison Metrics */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-center text-xs">
                  <div className="p-2.5 rounded-2xl bg-slate-50 border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-500 uppercase block">
                      {estimation2026.uploadedRaporYear ? `1. Rapor ${estimation2026.uploadedRaporYear}` : '1. Data Awal'}
                    </span>
                    <span className="text-sm font-black text-slate-900 font-mono tabular-nums">{estimation2026.baselineNumCompetencePercent}%</span>
                    <span className="text-[10px] text-slate-500 block font-medium">Indeks: {estimation2026.baselineNumScore}%</span>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-teal-50 border border-teal-200">
                    <span className="text-[10px] font-bold text-teal-700 uppercase block">2. CBT &amp; Excel</span>
                    <span className="text-sm font-black text-teal-900 font-mono tabular-nums">{estimation2026.numPassingRatePercent}%</span>
                    <span className="text-[10px] text-teal-600 block font-medium">Rata2: {estimation2026.avgStudentNumScore}%</span>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-emerald-50 border border-emerald-300">
                    <span className="text-[10px] font-bold text-emerald-800 uppercase block">3. Periode Berikut</span>
                    <span className="text-sm font-black text-emerald-900 font-mono tabular-nums">{estimation2026.numerasiProjectedCompetencePercent}%</span>
                    <span className="text-[10px] text-emerald-700 block font-medium">Indeks: {estimation2026.numerasiProjectedScore}%</span>
                  </div>
                </div>

                {/* Sebaran 4 Kategori */}
                <div className="space-y-1.5 pt-1">
                  <div className="flex justify-between text-xs font-bold text-slate-700">
                    <span>Perkiraan Sebaran Kategori Numerasi (Periode Selanjutnya):</span>
                    <span className="text-teal-700">Total: 100%</span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-3.5 overflow-hidden p-0.5 border border-slate-200 flex shadow-inner">
                    <div style={{ width: `${estimation2026.numerasiMahirPercent}%` }} className="bg-emerald-500 h-full rounded-l-full transition-all" title={`Mahir: ${estimation2026.numerasiMahirPercent}%`} />
                    <div style={{ width: `${estimation2026.numerasiCakapPercent}%` }} className="bg-sky-500 h-full transition-all" title={`Cakap: ${estimation2026.numerasiCakapPercent}%`} />
                    <div style={{ width: `${estimation2026.numerasiDasarPercent}%` }} className="bg-amber-400 h-full transition-all" title={`Dasar: ${estimation2026.numerasiDasarPercent}%`} />
                    <div style={{ width: `${estimation2026.numerasiIntervensiPercent}%` }} className="bg-rose-500 h-full rounded-r-full transition-all" title={`Intervensi: ${estimation2026.numerasiIntervensiPercent}%`} />
                  </div>
                </div>

                {/* 4 Detail Grid Box Persentase */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-[10.5px]">
                  <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 font-bold text-emerald-900">
                    <span className="text-[9.5px] uppercase block text-emerald-700">Mahir</span>
                    <span className="text-xs font-black font-mono tabular-nums">{estimation2026.numerasiMahirPercent}%</span>
                  </div>
                  <div className="p-2 rounded-xl bg-sky-50 border border-sky-200 font-bold text-sky-900">
                    <span className="text-[9.5px] uppercase block text-sky-700">Cakap</span>
                    <span className="text-xs font-black font-mono tabular-nums">{estimation2026.numerasiCakapPercent}%</span>
                  </div>
                  <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 font-bold text-amber-900">
                    <span className="text-[9.5px] uppercase block text-amber-700">Dasar</span>
                    <span className="text-xs font-black font-mono tabular-nums">{estimation2026.numerasiDasarPercent}%</span>
                  </div>
                  <div className="p-2 rounded-xl bg-rose-50 border border-rose-200 font-bold text-rose-900">
                    <span className="text-[9.5px] uppercase block text-rose-700">Intervensi</span>
                    <span className="text-xs font-black font-mono tabular-nums">{estimation2026.numerasiIntervensiPercent}%</span>
                  </div>
                </div>
              </div>
              )}
            </div>

            {/* Simulasi Skenario Target Sekolah */}
            <div className="p-5 sm:p-6 bg-white rounded-3xl border border-amber-200 shadow-xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-amber-600" />
                    <span>Simulasi Target Peningkatan Sekolah — Periode Selanjutnya</span>
                  </h4>
                  <p className="text-xs text-slate-500 font-medium">Pilih rencana tindak lanjut untuk melihat perkiraan Rapor Pendidikan periode selanjutnya.</p>
                </div>
                <span className="text-[11px] font-extrabold text-amber-800 bg-amber-100 px-3 py-1 rounded-full self-start sm:self-auto">
                  Pilihan Aktif: #{selectedScenarioIdx + 1}
                </span>
              </div>

              {/* Scenario Toggle Buttons */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {estimation2026.scenarios.map((sc, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSelectedScenarioIdx(idx)}
                    className={`p-3.5 rounded-2xl text-left border-2 transition-all cursor-pointer space-y-1.5 ${
                      selectedScenarioIdx === idx
                        ? 'bg-amber-50/80 border-amber-500 ring-2 ring-amber-400/20 shadow-xs'
                        : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-slate-900">{sc.scenarioName}</span>
                      {selectedScenarioIdx === idx && (
                        <CheckCircle2 className="w-4 h-4 text-amber-600 shrink-0" />
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 leading-snug line-clamp-2">
                      {sc.description}
                    </p>
                    <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between text-[11px] font-mono font-bold">
                      {estimatorDomainFocus !== 'numerasi' && (
                        <span className="text-indigo-700">Literasi: {sc.projectedLitCompetencePercent}%</span>
                      )}
                      {estimatorDomainFocus !== 'literasi' && (
                        <span className="text-teal-700">Numerasi: {sc.projectedNumCompetencePercent}%</span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Breakdown per Tingkat Kelas */}
            {estimation2026.cohortBreakdowns && estimation2026.cohortBreakdowns.length > 0 && (
              <div className="p-5 sm:p-6 bg-white rounded-3xl border border-amber-200 shadow-xs space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-indigo-600" />
                    <span>Hasil Siswa per Tingkat Kelas Menuju Periode Selanjutnya</span>
                  </h4>
                  <p className="text-xs text-slate-500 font-medium">Persentase siswa yang mencapai kompetensi minimum (&ge;70) pada masing-masing tingkatan kelas.</p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {estimation2026.cohortBreakdowns.map((coh, cIdx) => (
                    <div key={cIdx} className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-slate-900">{coh.tingkat}</span>
                        <span className="text-[10px] font-bold text-slate-500 bg-white px-2 py-0.5 rounded-md border border-slate-200">
                          {coh.totalStudents} / {coh.registeredStudents || coh.totalStudents} Siswa Teruji
                        </span>
                      </div>

                      <div className="space-y-2 text-xs">
                        {estimatorDomainFocus !== 'numerasi' && (
                        <div className="p-2.5 rounded-xl bg-white border border-indigo-100 flex items-center justify-between">
                          <div className="flex items-center gap-1.5 text-indigo-700 font-bold">
                            <BookOpen className="w-3.5 h-3.5" />
                            <span>Literasi:</span>
                          </div>
                          <div className="text-right font-mono font-black">
                            <span className="text-indigo-900">{coh.litCompetenceRate}%</span>
                            <span className="text-[10px] text-slate-400 block font-normal">Rata2: {coh.avgLitScore}%</span>
                          </div>
                        </div>
                        )}

                        {estimatorDomainFocus !== 'literasi' && (
                        <div className="p-2.5 rounded-xl bg-white border border-teal-100 flex items-center justify-between">
                          <div className="flex items-center gap-1.5 text-teal-700 font-bold">
                            <Calculator className="w-3.5 h-3.5" />
                            <span>Numerasi:</span>
                          </div>
                          <div className="text-right font-mono font-black">
                            <span className="text-teal-900">{coh.numCompetenceRate}%</span>
                            <span className="text-[10px] text-slate-400 block font-normal">Rata2: {coh.avgNumScore}%</span>
                          </div>
                        </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Rekomendasi Prioritas & Langkah Benahi Menuju Periode Selanjutnya */}
            {smartRecommendations.recommendations.length > 0 && (
              <div className="p-5 sm:p-6 bg-white rounded-3xl border border-amber-200 shadow-xs space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-amber-600" />
                      <span>Rekomendasi Prioritas &amp; Langkah Benahi Menuju Periode Selanjutnya</span>
                    </h4>
                    <p className="text-xs text-slate-500 font-medium">
                      {smartRecommendations.headlineActionNote} ({smartRecommendations.priorityCount} Prioritas Utama • {smartRecommendations.supportingCount} Pendukung)
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {[
                      { id: 'all', label: `Semua (${smartRecommendations.totalCount})` },
                      { id: 'priority', label: `Prioritas Utama (${smartRecommendations.priorityCount})` },
                      { id: 'literasi', label: `Literasi (${smartRecommendations.literasiCount})` },
                      { id: 'numerasi', label: `Numerasi (${smartRecommendations.numerasiCount})` },
                      { id: 'pembelajaran', label: `Pembelajaran (${smartRecommendations.pembelajaranCount})` },
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setRecomFilter(f.id as any)}
                        className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer transition-all ${
                          recomFilter === f.id
                            ? 'bg-slate-900 text-white shadow-2xs'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {filteredSmartRecommendations.map((rec) => (
                    <div key={rec.id} className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5 flex flex-col justify-between">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${
                                rec.tingkatPrioritas === 'Prioritas Utama'
                                  ? 'bg-rose-100 text-rose-800 border border-rose-200'
                                  : 'bg-white text-slate-700 border border-slate-300'
                              }`}
                            >
                              {rec.priorityBadge}
                            </span>
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                              {rec.kategoriLabel}
                            </span>
                          </div>
                          {typeof rec.skorRapor === 'number' && (
                            <span className="text-[11px] font-mono font-black text-slate-700 bg-white px-2 py-0.5 rounded border border-slate-200">
                              Skor {rec.sumberTahunRapor || ''}: {rec.skorRapor}
                            </span>
                          )}
                        </div>

                        <h5 className="font-black text-xs sm:text-sm text-slate-900 leading-snug">{rec.judulSederhana}</h5>
                        {rec.ringkasanMasalahSederhana && (
                          <p className="text-[11.5px] text-slate-600 leading-relaxed">{rec.ringkasanMasalahSederhana}</p>
                        )}

                        {rec.konteksSekolahTerkini && (
                          <div className="px-2.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-950">
                            {rec.konteksSekolahTerkini}
                          </div>
                        )}

                        {rec.langkahPraktis.length > 0 && (
                          <ul className="space-y-1 text-[11px] text-slate-700">
                            {rec.langkahPraktis.map((step, sIdx) => (
                              <li key={sIdx} className="flex items-start gap-1.5 bg-white p-2 rounded-xl border border-slate-200/80">
                                <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                                <span className="leading-snug">{step}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div className="pt-2 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-500 font-medium">
                        <span>Pelaksana: <strong className="text-slate-700">{rec.targetPihak}</strong></span>
                        {rec.dampakEstimasi && (
                          <span className="text-emerald-700 font-bold">{rec.dampakEstimasi}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Chart Per Rombel Kelas */}
          <div className="p-6 bg-white rounded-3xl border border-slate-200 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-black text-slate-900">
                  {estimatorDomainFocus === 'literasi'
                    ? 'Grafik Nilai Literasi per Kelas'
                    : estimatorDomainFocus === 'numerasi'
                    ? 'Grafik Nilai Numerasi per Kelas'
                    : 'Perbandingan Nilai Literasi & Numerasi per Kelas'}
                </h3>
                <p className="text-xs text-slate-500 font-medium">Rata-rata nilai siswa berdasarkan data tes yang masuk di sekolah.</p>
              </div>
            </div>

            <div className="h-80 w-full pt-4">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 10, right: 10, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="kelas" tick={{ fontSize: 11, fontWeight: 700 }} />
                  <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '12px', color: '#fff' }}
                    formatter={(val: any, name: any) => [`${val}%`, name]}
                  />
                  <Legend wrapperStyle={{ paddingTop: '10px', fontSize: '12px', fontWeight: 700 }} />
                  {estimatorDomainFocus !== 'numerasi' && (
                    <Bar dataKey="Literasi" fill="#4f46e5" radius={[6, 6, 0, 0]} />
                  )}
                  {estimatorDomainFocus !== 'literasi' && (
                    <Bar dataKey="Numerasi" fill="#0d9488" radius={[6, 6, 0, 0]} />
                  )}
                  {estimatorDomainFocus === 'all' && (
                    <Bar dataKey="Gabungan" fill="#f59e0b" radius={[6, 6, 0, 0]} />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </div>
  )}

      {/* TAB 2: BANK SOAL (HARI SELASA & RABU) */}
      {activeTab === 'bank_soal' && (
        <div className="space-y-6">
          <div className="p-6 bg-white rounded-3xl border border-slate-200 shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-lg font-black text-slate-900">Kelola Bank Soal Literasi &amp; Numerasi</h3>
                <p className="text-xs text-slate-500 font-medium">Pengaturan otomatis: Hari Selasa = Literasi, Hari Rabu = Numerasi</p>
              </div>

              {/* Day Switcher */}
              <div className="p-1 rounded-2xl bg-slate-100 border border-slate-200 flex items-center gap-1 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setSelectedDay('selasa')}
                  className={`px-4 py-2 rounded-xl transition-all cursor-pointer flex items-center gap-2 ${
                    selectedDay === 'selasa' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <BookOpen className="w-4 h-4" />
                  <span>Selasa: Literasi</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDay('rabu')}
                  className={`px-4 py-2 rounded-xl transition-all cursor-pointer flex items-center gap-2 ${
                    selectedDay === 'rabu' ? 'bg-sky-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Calculator className="w-4 h-4" />
                  <span>Rabu: Numerasi</span>
                </button>
              </div>
            </div>

            {/* Reading Passages Section for Literacy */}
            {selectedDay === 'selasa' && (
              <div className="p-5 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-xs text-indigo-900 flex items-center gap-2">
                    <FileText className="w-4 h-4 text-indigo-600" />
                    <span>Wacana / Paragraf Literasi (Multi-Paragraf Lengkap)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setReadingPassages([
                        ...readingPassages,
                        {
                          id: `wacana-${Date.now()}`,
                          teks: 'Masukkan isi paragraf wacana tambahan di sini...',
                          nomorAwal: 6,
                          nomorAkhir: 10,
                          judul: 'Wacana Baru'
                        }
                      ]);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-indigo-600 text-white font-bold text-xs hover:bg-indigo-700 cursor-pointer flex items-center gap-1 shadow-xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah Paragraf Wacana</span>
                  </button>
                </div>

                {readingPassages.map((passage, idx) => (
                  <div key={passage.id} className="p-4 bg-white rounded-xl border border-indigo-200 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={passage.judul || ''}
                        onChange={(e) => {
                          const updated = [...readingPassages];
                          updated[idx].judul = e.target.value;
                          setReadingPassages(updated);
                        }}
                        placeholder="Judul Wacana Paragraf..."
                        className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-900 flex-1 min-w-0 sm:min-w-[160px]"
                      />
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-xs text-slate-500 font-bold">Untuk Soal No:</span>
                        <input
                          type="number"
                          value={passage.nomorAwal}
                          onChange={(e) => {
                            const updated = [...readingPassages];
                            updated[idx].nomorAwal = parseInt(e.target.value, 10) || 1;
                            setReadingPassages(updated);
                          }}
                          className="w-14 px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-center"
                        />
                        <span className="text-xs text-slate-500 font-bold">s/d</span>
                        <input
                          type="number"
                          value={passage.nomorAkhir}
                          onChange={(e) => {
                            const updated = [...readingPassages];
                            updated[idx].nomorAkhir = parseInt(e.target.value, 10) || 5;
                            setReadingPassages(updated);
                          }}
                          className="w-14 px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-center"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <QuestionFormattingToolbar
                        value={passage.teks}
                        onChange={(newVal) => {
                          const updated = [...readingPassages];
                          updated[idx].teks = newVal;
                          setReadingPassages(updated);
                        }}
                        placeholder="Tuliskan stimulus wacana cerita/data di sini (bisa diformat tebal Ctrl+B, miring Ctrl+I, garis bawah Ctrl+U, penomoran berurutan)..."
                        minHeight="85px"
                        compact
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Math & Physics Formula Insertion Helper for Numeracy */}
            {selectedDay === 'rabu' && (
              <div className="p-4 bg-sky-50/70 border border-sky-200 rounded-2xl space-y-2">
                <span className="font-extrabold text-xs text-sky-900 flex items-center gap-2">
                  <Calculator className="w-4 h-4 text-sky-600" />
                  <span>Bantuan Bantuan Rumus Matematika, Fisika &amp; Simbol Eksak</span>
                </span>
                <FormulaArabicHelper onInsert={handleInsertFormulaSymbol} />
              </div>
            )}

            {/* Questions List & Builder */}
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-black text-sm text-slate-900">Daftar Butir Soal ({questions.length} Soal)</h4>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl cursor-pointer flex items-center gap-1.5 shadow-xs">
                    <Upload className="w-4 h-4" />
                    <span>{isUploadingLitNumBank ? 'Memproses...' : 'Unggah Soal & Kunci (Word/Excel/PDF)'}</span>
                    <input
                      type="file"
                      accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.rtf"
                      disabled={isUploadingLitNumBank}
                      onChange={handleLitNumBankFileUpload}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const newNo = questions.length + 1;
                      setQuestions([
                        ...questions,
                        {
                          nomor: newNo,
                          soal: `Soal nomor ${newNo}...`,
                          modelSoal: 'PG',
                          pilihan: { A: 'Pilihan A', B: 'Pilihan B', C: 'Pilihan C', D: 'Pilihan D', E: 'Pilihan E' },
                          kunci: 'A',
                          skor: 20,
                          penjelasan: 'Penjelasan singkat jawaban.',
                          domainLitNum: selectedDay === 'selasa' ? 'literasi' : 'numerasi'
                        }
                      ]);
                    }}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl cursor-pointer flex items-center gap-1.5 shadow-xs"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Tambah Butir Soal</span>
                  </button>
                </div>
              </div>

              {questions.map((q, qIdx) => {
                const matchingPassage = readingPassages.find(
                  (p) => q.nomor >= p.nomorAwal && q.nomor <= p.nomorAkhir
                );
                return (
                  <DynamicQuestionEditor
                    key={q.nomor}
                    question={q}
                    index={qIdx}
                    totalQuestions={questions.length}
                    subjectName={selectedDay === 'selasa' ? 'Literasi Bahasa & Membaca' : 'Numerasi Logika Matematika'}
                    domain={selectedDay === 'selasa' ? 'literasi' : 'numerasi'}
                    stimulusText={matchingPassage ? matchingPassage.teks : ''}
                    onChange={(updated) => {
                      const copy = [...questions];
                      copy[qIdx] = updated;
                      setQuestions(copy);
                    }}
                    onDelete={() => {
                      setQuestions(questions.filter((_, idx) => idx !== qIdx));
                    }}
                    showToast={showToast}
                  />
                );
              })}
            </div>

            <div className="pt-4 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={handleSaveBankSoal}
                className="px-6 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs rounded-xl shadow-md flex items-center gap-2 cursor-pointer transition-all"
              >
                <Save className="w-4 h-4" />
                <span>Simpan &amp; Terbitkan Bank Soal</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: UNGGAH RAPOR PENDIDIKAN KEMENDIKDASMEN */}
      {activeTab === 'upload_rapor' && (
        <div className="space-y-6">
          <div className="p-6 bg-white rounded-3xl border border-slate-200 shadow-sm space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-lg font-black text-slate-900">Unggah File Rapor Pendidikan Multi-Tahun (Kemendikdasmen RI)</h3>
                <p className="text-xs text-slate-500 font-medium">Unggah file resmi RAPOR-PBD (.xlsx / .xls / .csv). Tahun laporan sesuai isi berkas otomatis ditampilkan dan menjadi acuan estimasi periode selanjutnya bersama hasil CBT &amp; Excel.</p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setAnalyticsSubTab('schedule_estimator');
                  handleSwitchTab('analytics');
                }}
                className="px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs shadow-md transition-all cursor-pointer flex items-center justify-center gap-1.5 self-start sm:self-auto shrink-0"
              >
                <TrendingUp className="w-4 h-4" />
                <span>Lihat Estimasi Periode Selanjutnya</span>
              </button>
            </div>

            {/* Document Year Selector / Switcher if multiple documents exist */}
            {sortedRaportDocs.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-slate-600">Arsip Rapor Multi-Tahun:</span>
                  {sortedRaportDocs.map((doc) => (
                    <div key={doc.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setParsedRaporDoc(doc)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                          parsedRaporDoc?.id === doc.id
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
                        }`}
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>Tahun {doc.tahun}</span>
                        {parsedRaporDoc?.id === doc.id && (
                          <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => handleDeleteRaporDoc(doc.id, e)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors cursor-pointer"
                        title={`Hapus Rapor ${doc.tahun}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => raporFileRef.current?.click()}
                  className="px-3.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs border border-indigo-200 flex items-center gap-1.5 cursor-pointer transition-all"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>+ Unggah File Rapor Lainnya</span>
                </button>
              </div>
            )}

            {/* Multi-Year Summary Strip + Next-Period Auto Sync Info */}
            {estimation2026.historicalYears.length > 0 && (
              <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <span className="font-black text-indigo-950 block">
                    Riwayat Rapor Tersimpan &rarr; Estimasi Otomatis Periode Selanjutnya
                  </span>
                  <p className="text-[11px] text-indigo-800">
                    Hasil CBT ({estimation2026.sourceBreakdown.cbtLitCount + estimation2026.sourceBreakdown.cbtNumCount} skor) dan Upload Excel ({estimation2026.sourceBreakdown.excelLitCount + estimation2026.sourceBreakdown.excelNumCount} skor) otomatis menyempurnakan estimasi periode selanjutnya.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {estimation2026.historicalYears.map((hy) => (
                    <span key={hy.tahun} className="px-2.5 py-1 rounded-lg bg-white border border-indigo-200 font-mono font-bold text-[11px] text-slate-800">
                      {hy.tahun}: Lit {hy.litCompetence}% / Num {hy.numCompetence}%
                    </span>
                  ))}
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-mono font-black text-[11px]">
                    Est. Periode Berikut: Lit {estimation2026.literasiProjectedCompetencePercent}% / Num {estimation2026.numerasiProjectedCompetencePercent}%
                  </span>
                </div>
              </div>
            )}

            {/* Dropzone */}
            <div
              onClick={() => raporFileRef.current?.click()}
              className="p-8 border-2 border-dashed border-emerald-300 hover:border-emerald-500 rounded-3xl bg-emerald-50/40 hover:bg-emerald-50/80 transition-all text-center cursor-pointer space-y-3"
            >
              <input
                type="file"
                ref={raporFileRef}
                onChange={handleRaporFileSelected}
                accept=".xlsx,.xls,.csv"
                className="hidden"
              />
              <div className="w-16 h-16 rounded-2xl bg-emerald-100 border border-emerald-200 text-emerald-700 flex items-center justify-center mx-auto shadow-xs">
                <FileSpreadsheet className="w-8 h-8" />
              </div>
              <div>
                <h4 className="text-sm font-black text-slate-900">Klik atau seret file Rapor Pendidikan (.xlsx / .xls / .csv) di sini</h4>
                <p className="text-xs text-slate-500 font-medium mt-1">Mendukung format Excel &amp; CSV Kemendikdasmen — tahun rapor, indikator, dan rekomendasi prioritas otomatis terbaca sesuai isi file.</p>
              </div>
            </div>

            {/* Parsed Rapor Comprehensive Dashboard Preview */}
            {parsedRaporDoc ? (
              <div className="space-y-6 pt-2">
                {/* 1. Header Banner Dokumen Resmi */}
                <div className="p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-emerald-600 via-teal-600 to-indigo-700 text-white shadow-lg relative overflow-hidden">
                  <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-white/20 border border-white/30 text-white backdrop-blur-xs flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
                          <span>DOKUMEN RESMI RAPOR-PBD KEMENDIKDASMEN RI</span>
                        </span>

                        {/* Year Badge + Instant Inline Edit */}
                        <div className="flex items-center gap-1.5 bg-amber-400 text-slate-950 px-3 py-1 rounded-full shadow-md">
                          <span className="text-xs font-black uppercase tracking-wider">
                            TAHUN RAPOR {parsedRaporDoc.tahun}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingYear(!editingYear);
                              setCustomYearInput(String(parsedRaporDoc.tahun));
                            }}
                            className="p-0.5 hover:bg-amber-500 rounded text-slate-950 transition-colors cursor-pointer"
                            title="Klik untuk ubah tahun jika berbeda"
                          >
                            <Edit className="w-3 h-3" />
                          </button>
                        </div>

                        {editingYear && (
                          <div className="flex items-center gap-1.5 bg-white text-slate-900 px-2.5 py-1 rounded-xl shadow-md border border-slate-300">
                            <span className="text-[11px] font-bold">Pilih:</span>
                            {[2024, 2025, 2026, 2027, 2028].map((y) => (
                              <button
                                key={y}
                                type="button"
                                onClick={() => handleUpdateRaporYear(y)}
                                className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer transition-all ${
                                  parsedRaporDoc.tahun === y
                                    ? 'bg-indigo-600 text-white'
                                    : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                                }`}
                              >
                                {y}
                              </button>
                            ))}
                            <input
                              type="number"
                              value={customYearInput}
                              onChange={(e) => setCustomYearInput(e.target.value)}
                              className="w-16 px-1.5 py-0.5 border border-slate-300 rounded text-xs font-mono font-bold"
                              placeholder="Tahun"
                            />
                            <button
                              type="button"
                              onClick={() => handleUpdateRaporYear(parseInt(customYearInput, 10))}
                              className="px-2 py-0.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded text-[11px] cursor-pointer"
                            >
                              Simpan
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingYear(false)}
                              className="p-0.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}

                        {/* Candidate Years Detected from File */}
                        {parsedRaporDoc.candidateYears && parsedRaporDoc.candidateYears.length > 1 && (
                          <div className="flex items-center gap-1 text-[11px] bg-white/10 px-2.5 py-1 rounded-full text-emerald-100 border border-white/20">
                            <span>Tahun di file:</span>
                            {parsedRaporDoc.candidateYears.map((cy) => (
                              <button
                                key={cy}
                                type="button"
                                onClick={() => handleUpdateRaporYear(cy)}
                                className={`px-1.5 py-0.5 rounded text-[10.5px] font-black underline cursor-pointer hover:text-white ${
                                  parsedRaporDoc.tahun === cy ? 'text-amber-300' : 'text-emerald-200'
                                }`}
                              >
                                {cy}
                              </button>
                            ))}
                          </div>
                        )}

                        <span className="px-2.5 py-1 rounded-full text-[10.5px] font-bold bg-white/10 text-emerald-100 border border-white/20">
                          {parsedRaporDoc.indicators.length} Indikator Terbaca
                        </span>
                        <span className="px-2.5 py-1 rounded-full text-[10.5px] font-bold bg-white/10 text-emerald-100 border border-white/20">
                          {smartRecommendations.totalCount} Rekomendasi Terstruktur
                        </span>
                      </div>

                      <h3 className="text-xl sm:text-2xl font-black tracking-tight text-white">
                        {parsedRaporDoc.namaSekolah || 'SMA NEGERI 3 TUMIJAJAR'}
                      </h3>
                      <p className="text-xs text-emerald-100 font-medium">
                        NPSN: <strong className="text-white font-mono">{parsedRaporDoc.npsn || '10809544'}</strong> • File: <span className="font-mono text-white/90">{parsedRaporDoc.fileName}</span> • Diunggah: {new Date(parsedRaporDoc.uploadedAt).toLocaleString('id-ID')}
                      </p>
                    </div>

                    <div className="flex flex-col sm:flex-row md:flex-col gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => raporFileRef.current?.click()}
                        className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-900 font-extrabold text-xs shadow-md transition-all cursor-pointer flex items-center justify-center gap-2"
                      >
                        <Upload className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Unggah Rapor Tahun Berikutnya</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAnalyticsSubTab('schedule_estimator');
                          handleSwitchTab('analytics');
                        }}
                        className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs shadow-md transition-all cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <TrendingUp className="w-3.5 h-3.5" />
                        <span>Buka Estimasi Periode Selanjutnya</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* 2. Kartu Domain Utama: Literasi & Numerasi (Persentase Akurat Sesuai File Excel) */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  {/* Kartu Literasi */}
                  <div className="p-5 sm:p-6 bg-gradient-to-br from-indigo-50/70 via-white to-sky-50/50 rounded-3xl border-2 border-indigo-200 shadow-xs space-y-4">
                    <div className="flex items-center justify-between border-b border-indigo-100 pb-3">
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/20 shrink-0">
                          <BookOpen className="w-6 h-6" />
                        </div>
                        <div>
                          <span className="text-[11px] font-black uppercase text-indigo-700 tracking-wider block">INDIKATOR PRIORITAS A.1</span>
                          <h4 className="text-lg font-black text-slate-900">Kemampuan Literasi</h4>
                          <span className="text-xs text-slate-500 font-semibold">{parsedRaporDoc.capaianLiterasi}</span>
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-3xl font-black text-indigo-700 font-mono">{parsedRaporDoc.skorLiterasi}</span>
                        <span className="text-[11px] font-bold text-slate-500 block">Skor Resmi {parsedRaporDoc.tahun}</span>
                        <span className="text-[11px] font-black text-emerald-700 block mt-0.5">
                          {Math.round((parsedRaporDoc.literasiMahirPercent + parsedRaporDoc.literasiCakapPercent) * 10) / 10}% Tuntas Min.
                        </span>
                      </div>
                    </div>

                    {/* Multi-tier Percentage Bar */}
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs font-bold text-slate-700">
                        <span>Sebaran Kemahiran Literasi (Isi File Excel):</span>
                        <span className="text-indigo-700">Total: 100%</span>
                      </div>
                      <div className="w-full bg-slate-100 rounded-full h-3.5 overflow-hidden p-0.5 border border-slate-200 flex shadow-inner">
                        <div style={{ width: `${parsedRaporDoc.literasiMahirPercent}%` }} className="bg-emerald-500 h-full rounded-l-full transition-all" title={`Mahir: ${parsedRaporDoc.literasiMahirPercent}%`} />
                        <div style={{ width: `${parsedRaporDoc.literasiCakapPercent}%` }} className="bg-sky-500 h-full transition-all" title={`Cakap: ${parsedRaporDoc.literasiCakapPercent}%`} />
                        <div style={{ width: `${parsedRaporDoc.literasiDasarPercent}%` }} className="bg-amber-400 h-full transition-all" title={`Dasar: ${parsedRaporDoc.literasiDasarPercent}%`} />
                        <div style={{ width: `${parsedRaporDoc.literasiPerluIntervensiPercent}%` }} className="bg-rose-500 h-full rounded-r-full transition-all" title={`Intervensi: ${parsedRaporDoc.literasiPerluIntervensiPercent}%`} />
                      </div>
                    </div>

                    {/* 4 Detail Grid Box Persentase */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                      <div className="p-2.5 rounded-2xl bg-emerald-50 border border-emerald-200">
                        <span className="text-[10px] font-bold text-emerald-800 uppercase block">Mahir</span>
                        <span className="text-base font-black text-emerald-900 font-mono">{parsedRaporDoc.literasiMahirPercent}%</span>
                      </div>
                      <div className="p-2.5 rounded-2xl bg-sky-50 border border-sky-200">
                        <span className="text-[10px] font-bold text-sky-800 uppercase block">Cakap</span>
                        <span className="text-base font-black text-sky-900 font-mono">{parsedRaporDoc.literasiCakapPercent}%</span>
                      </div>
                      <div className="p-2.5 rounded-2xl bg-amber-50 border border-amber-200">
                        <span className="text-[10px] font-bold text-amber-800 uppercase block">Dasar</span>
                        <span className="text-base font-black text-amber-900 font-mono">{parsedRaporDoc.literasiDasarPercent}%</span>
                      </div>
                      <div className="p-2.5 rounded-2xl bg-rose-50 border border-rose-200">
                        <span className="text-[10px] font-bold text-rose-800 uppercase block">Intervensi</span>
                        <span className="text-base font-black text-rose-900 font-mono">{parsedRaporDoc.literasiPerluIntervensiPercent}%</span>
                      </div>
                    </div>
                  </div>

                  {/* Kartu Numerasi */}
                  <div className="p-5 sm:p-6 bg-gradient-to-br from-teal-50/70 via-white to-emerald-50/50 rounded-3xl border-2 border-teal-200 shadow-xs space-y-4">
                    <div className="flex items-center justify-between border-b border-teal-100 pb-3">
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 rounded-2xl bg-teal-600 text-white flex items-center justify-center shadow-md shadow-teal-600/20 shrink-0">
                          <Calculator className="w-6 h-6" />
                        </div>
                        <div>
                          <span className="text-[11px] font-black uppercase text-teal-700 tracking-wider block">INDIKATOR PRIORITAS A.2</span>
                          <h4 className="text-lg font-black text-slate-900">Kemampuan Numerasi</h4>
                          <span className="text-xs text-slate-500 font-semibold">{parsedRaporDoc.capaianNumerasi}</span>
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-3xl font-black text-teal-700 font-mono">{parsedRaporDoc.skorNumerasi}</span>
                        <span className="text-[11px] font-bold text-slate-500 block">Skor Resmi {parsedRaporDoc.tahun}</span>
                        <span className="text-[11px] font-black text-emerald-700 block mt-0.5">
                          {Math.round((parsedRaporDoc.numerasiMahirPercent + parsedRaporDoc.numerasiCakapPercent) * 10) / 10}% Tuntas Min.
                        </span>
                      </div>
                    </div>

                    {/* Multi-tier Percentage Bar */}
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs font-bold text-slate-700">
                        <span>Sebaran Kemahiran Numerasi (Isi File Excel):</span>
                        <span className="text-teal-700">Total: 100%</span>
                      </div>
                      <div className="w-full bg-slate-100 rounded-full h-3.5 overflow-hidden p-0.5 border border-slate-200 flex shadow-inner">
                        <div style={{ width: `${parsedRaporDoc.numerasiMahirPercent}%` }} className="bg-emerald-500 h-full rounded-l-full transition-all" title={`Mahir: ${parsedRaporDoc.numerasiMahirPercent}%`} />
                        <div style={{ width: `${parsedRaporDoc.numerasiCakapPercent}%` }} className="bg-sky-500 h-full transition-all" title={`Cakap: ${parsedRaporDoc.numerasiCakapPercent}%`} />
                        <div style={{ width: `${parsedRaporDoc.numerasiDasarPercent}%` }} className="bg-amber-400 h-full transition-all" title={`Dasar: ${parsedRaporDoc.numerasiDasarPercent}%`} />
                        <div style={{ width: `${parsedRaporDoc.numerasiPerluIntervensiPercent}%` }} className="bg-rose-500 h-full rounded-r-full transition-all" title={`Intervensi: ${parsedRaporDoc.numerasiPerluIntervensiPercent}%`} />
                      </div>
                    </div>

                    {/* 4 Detail Grid Box Persentase */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                      <div className="p-2.5 rounded-2xl bg-emerald-50 border border-emerald-200">
                        <span className="text-[10px] font-bold text-emerald-800 uppercase block">Mahir</span>
                        <span className="text-base font-black text-emerald-900 font-mono">{parsedRaporDoc.numerasiMahirPercent}%</span>
                      </div>
                      <div className="p-2.5 rounded-2xl bg-sky-50 border border-sky-200">
                        <span className="text-[10px] font-bold text-sky-800 uppercase block">Cakap</span>
                        <span className="text-base font-black text-sky-900 font-mono">{parsedRaporDoc.numerasiCakapPercent}%</span>
                      </div>
                      <div className="p-2.5 rounded-2xl bg-amber-50 border border-amber-200">
                        <span className="text-[10px] font-bold text-amber-800 uppercase block">Dasar</span>
                        <span className="text-base font-black text-amber-900 font-mono">{parsedRaporDoc.numerasiDasarPercent}%</span>
                      </div>
                      <div className="p-2.5 rounded-2xl bg-rose-50 border border-rose-200">
                        <span className="text-[10px] font-bold text-rose-800 uppercase block">Intervensi</span>
                        <span className="text-base font-black text-rose-900 font-mono">{parsedRaporDoc.numerasiPerluIntervensiPercent}%</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 3. Sub-Navigation Tabs untuk Data Mendalam Rapor Pendidikan */}
                <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
                    <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-2xl">
                      <button
                        type="button"
                        onClick={() => setRaporSubTab('indikator')}
                        className={`px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-2 ${
                          raporSubTab === 'indikator'
                            ? 'bg-white text-indigo-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <BarChart3 className="w-4 h-4 text-indigo-600" />
                        <span>Seluruh Indikator ({parsedRaporDoc.indicators.length})</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setRaporSubTab('rekomendasi')}
                        className={`px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-2 ${
                          raporSubTab === 'rekomendasi'
                            ? 'bg-white text-indigo-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Sparkles className="w-4 h-4 text-amber-500" />
                        <span>Rekomendasi PBD ({smartRecommendations.totalCount})</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setRaporSubTab('sheets')}
                        className={`px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-2 ${
                          raporSubTab === 'sheets'
                            ? 'bg-white text-indigo-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Layers className="w-4 h-4 text-teal-600" />
                        <span>Sheet Excel ({parsedRaporDoc.sheetNames?.length || 0})</span>
                      </button>
                    </div>

                    <span className="text-xs text-slate-500 font-medium">
                      Data hasil ekstraksi mendalam resmi Kemendikdasmen RI
                    </span>
                  </div>

                  {/* Sub-Tab 1: Seluruh Indikator & Sub-Indikator Lengkap */}
                  {raporSubTab === 'indikator' && (
                    <div className="space-y-4">
                      {/* Search and Category Filter Toolbar */}
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-1 text-xs">
                          {['all', 'Literasi', 'Numerasi', 'Karakter', 'Kualitas Pembelajaran', 'Iklim Keamanan', 'Iklim Kebinekaan'].map((cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setIndicatorCategoryFilter(cat)}
                              className={`px-3 py-1.5 rounded-xl font-bold cursor-pointer transition-all ${
                                indicatorCategoryFilter === cat
                                  ? 'bg-indigo-600 text-white shadow-xs'
                                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                              }`}
                            >
                              {cat === 'all' ? 'Semua Kategori' : cat}
                            </button>
                          ))}
                        </div>

                        <div className="relative w-full md:w-auto sm:min-w-[220px] min-w-0">
                          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                          <input
                            type="text"
                            placeholder="Cari indikator (A.1, numerasi...)"
                            value={indicatorSearchQuery}
                            onChange={(e) => setIndicatorSearchQuery(e.target.value)}
                            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                      </div>

                      {/* Indikator Table */}
                      <div className="overflow-x-auto rounded-2xl border border-slate-200">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-extrabold uppercase text-[10.5px]">
                            <tr>
                              <th className="p-3 w-16">Kode</th>
                              <th className="p-3">Nama Indikator Resmi</th>
                              <th className="p-3 w-28">Kategori</th>
                              <th className="p-3 w-24 text-right">Skor Nilai</th>
                              <th className="p-3 w-36">Capaian</th>
                              <th className="p-3 w-32">Perubahan</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {parsedRaporDoc.indicators
                              .filter((ind) => {
                                if (indicatorCategoryFilter !== 'all' && ind.kategori !== indicatorCategoryFilter) {
                                  return false;
                                }
                                if (indicatorSearchQuery.trim()) {
                                  const q = indicatorSearchQuery.toLowerCase();
                                  return (
                                    (ind.code && ind.code.toLowerCase().includes(q)) ||
                                    ind.namaIndikator.toLowerCase().includes(q) ||
                                    (ind.definisi && ind.definisi.toLowerCase().includes(q))
                                  );
                                }
                                return true;
                              })
                              .map((ind, iIdx) => (
                                <tr key={iIdx} className="hover:bg-slate-50/80 transition-colors">
                                  <td className="p-3 font-mono font-bold text-indigo-700">{ind.code || `I-${iIdx + 1}`}</td>
                                  <td className="p-3">
                                    <span className="font-extrabold text-slate-900 block">{ind.namaIndikator}</span>
                                    {ind.definisi && (
                                      <span className="text-[11px] text-slate-500 font-medium block mt-0.5 line-clamp-2">
                                        {ind.definisi}
                                      </span>
                                    )}
                                  </td>
                                  <td className="p-3 font-semibold text-slate-600">{ind.kategori}</td>
                                  <td className="p-3 text-right font-mono font-black text-slate-900 text-sm">
                                    {ind.skor}
                                  </td>
                                  <td className="p-3">
                                    <span className={`px-2.5 py-1 rounded-lg text-[10.5px] font-black inline-block ${
                                      ind.skor >= 80
                                        ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                                        : ind.skor >= 60
                                        ? 'bg-sky-100 text-sky-900 border border-sky-300'
                                        : ind.skor >= 40
                                        ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                        : 'bg-rose-100 text-rose-900 border border-rose-300'
                                    }`}>
                                      {ind.capaian}
                                    </span>
                                  </td>
                                  <td className="p-3 text-[11px] font-semibold text-slate-600">
                                    {ind.perubahan || 'Stabil'}
                                  </td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Sub-Tab 2: Rekomendasi PBD & Tindak Lanjut Sederhana */}
                  {raporSubTab === 'rekomendasi' && (
                    <div className="space-y-4">
                      <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs text-amber-950">
                        <div className="space-y-1">
                          <span className="font-black uppercase tracking-wide text-amber-900 block">
                            Ringkasan Prioritas &amp; Rekomendasi Keseluruhan (Rapor Tahun {parsedRaporDoc.tahun})
                          </span>
                          <p className="font-medium leading-relaxed">
                            {smartRecommendations.headlineActionNote} Semua rekomendasi resmi PBD disusun ulang secara berurutan dari prioritas tertinggi beserta langkah sederhana untuk ditindaklanjuti sekolah.
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {[
                            { id: 'all', label: `Semua (${smartRecommendations.totalCount})` },
                            { id: 'priority', label: `Prioritas Utama (${smartRecommendations.priorityCount})` },
                            { id: 'literasi', label: `Literasi (${smartRecommendations.literasiCount})` },
                            { id: 'numerasi', label: `Numerasi (${smartRecommendations.numerasiCount})` },
                            { id: 'pembelajaran', label: `Pembelajaran (${smartRecommendations.pembelajaranCount})` },
                          ].map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setRecomFilter(f.id as any)}
                              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer transition-all ${
                                recomFilter === f.id
                                  ? 'bg-amber-600 text-white shadow-xs'
                                  : 'bg-white text-amber-950 border border-amber-200 hover:bg-amber-100'
                              }`}
                            >
                              {f.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-4">
                        {filteredSmartRecommendations.map((rec, rIdx) => (
                          <div key={rec.id || rIdx} className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`px-2.5 py-1 rounded-lg text-[10.5px] font-black ${
                                    rec.tingkatPrioritas === 'Prioritas Utama'
                                      ? 'bg-rose-100 text-rose-900 border border-rose-200'
                                      : 'bg-amber-100 text-amber-950 border border-amber-200'
                                  }`}
                                >
                                  {rec.priorityBadge} • {rec.tingkatPrioritas}
                                </span>
                                <span className="px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                                  {rec.kategoriLabel}
                                </span>
                                <h4 className="font-black text-sm text-slate-900">{rec.judulSederhana}</h4>
                              </div>
                              {typeof rec.skorRapor === 'number' && (
                                <span className="text-xs font-mono font-black text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded-md border border-indigo-200 shrink-0">
                                  Skor Rapor {rec.sumberTahunRapor || parsedRaporDoc.tahun}: {rec.skorRapor} ({rec.capaianRapor || 'Terukur'})
                                </span>
                              )}
                            </div>

                            {/* Penjelasan Sederhana & Konteks Sekolah Terkini */}
                            <div className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-1.5">
                              <span className="text-[11px] font-black uppercase text-indigo-700 tracking-wider block">
                                Indikator Resmi: {rec.indikatorAsli}
                              </span>
                              {rec.ringkasanMasalahSederhana && (
                                <p className="text-xs font-bold text-slate-800 leading-relaxed">
                                  {rec.ringkasanMasalahSederhana}
                                </p>
                              )}
                              {rec.konteksSekolahTerkini && (
                                <p className="text-[11.5px] font-semibold text-amber-800 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200 inline-block">
                                  {rec.konteksSekolahTerkini}
                                </p>
                              )}
                            </div>

                            {/* Langkah Praktis Sekolah */}
                            {rec.langkahPraktis.length > 0 && (
                              <div className="space-y-1.5 pt-1">
                                <span className="text-[11px] font-black uppercase text-emerald-700 tracking-wider block">
                                  Langkah Tindak Lanjut Sederhana untuk Sekolah:
                                </span>
                                <ul className="space-y-1.5 text-xs text-slate-700 font-medium">
                                  {rec.langkahPraktis.map((step, sIdx) => (
                                    <li key={sIdx} className="flex items-start gap-2 bg-white p-2.5 rounded-xl border border-slate-200/90">
                                      <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                                      <span className="leading-relaxed">{step}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {/* Akar Masalah Asli + Pelaksana + Dampak + ARKAS/PMM */}
                            <div className="pt-2 border-t border-slate-200 flex flex-col gap-1.5 text-xs">
                              {rec.akarMasalahAsli && (
                                <span className="text-[11px] text-slate-600">
                                  <strong>Catatan Akar Masalah Rapor:</strong> {rec.akarMasalahAsli}
                                </span>
                              )}
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 font-semibold">
                                  <span>Pelaksana: <strong className="text-slate-800">{rec.targetPihak}</strong></span>
                                  {rec.dampakEstimasi && (
                                    <span className="text-emerald-700 font-bold">{rec.dampakEstimasi}</span>
                                  )}
                                  {rec.programArkas && (
                                    <span>Usulan ARKAS: <strong>{rec.programArkas}</strong></span>
                                  )}
                                </div>
                                {rec.tautanReferensi && (
                                  <a
                                    href={rec.tautanReferensi}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-indigo-600 hover:text-indigo-800 font-bold flex items-center gap-1 self-start sm:self-auto cursor-pointer shrink-0"
                                  >
                                    <span>Buka Modul di PMM</span>
                                    <ArrowUpRight className="w-3.5 h-3.5" />
                                  </a>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Sub-Tab 3: Ringkasan Seluruh Sheet Excel & Deep Table Preview */}
                  {raporSubTab === 'sheets' && (
                    <div className="space-y-4">
                      <div className="p-4 rounded-2xl bg-teal-50/70 border border-teal-200 text-xs text-teal-950 font-medium leading-relaxed">
                        Sistem SiMantri memindai dan mengekstraksi seluruh lembar kerja (<strong>{parsedRaporDoc.sheetNames?.length || 0} sheets</strong>) dari file Excel resmi Kemendikdasmen tanpa ada data yang terlewatkan. Klik pada kartu sheet untuk membuka pratinjau data baris terdalam.
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                        {(parsedRaporDoc.sheetSummaries || (parsedRaporDoc.sheetNames || []).map((n) => ({ name: n, rowCount: 50, columns: [] as string[], previewRows: [] }))).map((s, sIdx) => {
                          const isExpanded = activeSheetPreview === s.name;
                          return (
                            <div
                              key={sIdx}
                              onClick={() => setActiveSheetPreview(isExpanded ? null : s.name)}
                              className={`p-4 rounded-2xl border transition-all space-y-2 cursor-pointer ${
                                isExpanded
                                  ? 'bg-teal-50/80 border-teal-500 ring-2 ring-teal-400/20 shadow-sm'
                                  : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 min-w-0">
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <FileSpreadsheet className="w-4 h-4 text-teal-600 shrink-0" />
                                  <span className="font-extrabold text-xs text-slate-900 break-words [overflow-wrap:anywhere]" title={s.name}>{s.name}</span>
                                </div>
                                <span className="text-[10px] font-black text-teal-800 bg-teal-100 px-2 py-0.5 rounded-full shrink-0">
                                  {s.rowCount} Baris
                                </span>
                              </div>

                              {s.columns && s.columns.length > 0 && (
                                <p className="text-[11px] text-slate-500 font-medium line-clamp-1">
                                  Kolom: {s.columns.slice(0, 4).join(', ')}{s.columns.length > 4 ? '...' : ''}
                                </p>
                              )}

                              <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between text-[11px] font-bold text-teal-700">
                                <span>{isExpanded ? 'Tutup Pratinjau' : 'Lihat Data Baris'}</span>
                                {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Expanded Sheet Table Preview */}
                      {activeSheetPreview && (() => {
                        const activeSummary = parsedRaporDoc.sheetSummaries?.find((s) => s.name === activeSheetPreview);
                        const previewRows = activeSummary?.previewRows || [];
                        const columns = activeSummary?.columns || (previewRows.length > 0 ? Object.keys(previewRows[0]) : []);

                        return (
                          <div className="p-5 rounded-3xl bg-slate-50 border-2 border-teal-300 space-y-3">
                            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                              <div className="flex items-center gap-2">
                                <FileSpreadsheet className="w-5 h-5 text-teal-600" />
                                <h4 className="font-black text-sm text-slate-900">
                                  Pratinjau Data Sheet: <span className="text-teal-700 font-mono">{activeSheetPreview}</span>
                                </h4>
                                <span className="text-xs text-slate-500 font-medium">({activeSummary?.rowCount || 0} baris)</span>
                              </div>
                              <button
                                type="button"
                                onClick={() => setActiveSheetPreview(null)}
                                className="p-1 rounded-lg hover:bg-slate-200 text-slate-600 text-xs font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <X className="w-4 h-4" />
                                <span>Tutup</span>
                              </button>
                            </div>

                            {previewRows.length > 0 ? (
                              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                                <table className="w-full text-left text-xs">
                                  <thead className="bg-slate-100 text-slate-700 font-extrabold uppercase text-[10px]">
                                    <tr>
                                      <th className="p-2.5 w-12 text-center">#</th>
                                      {columns.map((c, cIdx) => (
                                        <th key={cIdx} className="p-2.5 whitespace-nowrap">{c}</th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {previewRows.map((row, rIdx) => (
                                      <tr key={rIdx} className="hover:bg-slate-50/80">
                                        <td className="p-2.5 text-center font-mono font-bold text-slate-400">{rIdx + 1}</td>
                                        {columns.map((c, cIdx) => (
                                          <td key={cIdx} className="p-2.5 font-medium text-slate-800 max-w-xs break-words [overflow-wrap:anywhere]" title={String(row[c] || '')}>
                                            {String(row[c] || '')}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : (
                              <div className="p-4 text-center text-xs text-slate-500 font-medium">
                                Seluruh baris data pada sheet ini telah berhasil diindeks ke dalam indikator dan rekomendasi resmi sistem.
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-8 text-center text-slate-500 space-y-2">
                <FileSpreadsheet className="w-10 h-10 text-slate-300 mx-auto" />
                <p className="text-xs font-semibold">Belum ada file Rapor Pendidikan yang diunggah. Unggah file Excel resmi Kemendikdasmen di atas.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: UNGGAH EXCEL MULTI-FILE GOOGLE FORM / SPREADSHEET DENGAN SISTEM ANTI-DATA GANDA */}
      {activeTab === 'upload_googleform' && (
        <div className="space-y-6">
          <div className="p-6 bg-white rounded-3xl border border-slate-200 shadow-sm space-y-6">
            {/* Header: Judul & Sakelar Domain */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-3 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-indigo-100 text-indigo-900 border border-indigo-200">
                    IMPOR EXCEL GOOGLE FORM DENGAN SISTEM ANTI-DATA GANDA
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3 text-emerald-600" />
                    <span>Master Data Terhubung ({(state?.students || []).length} Siswa)</span>
                  </span>
                </div>
                <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
                  <FileSpreadsheet className="w-5 h-5 text-indigo-600" />
                  <span>Unggah Hasil Tes Literasi &amp; Numerasi Siswa via Excel</span>
                </h3>
                <p className="text-xs text-slate-500 font-medium leading-relaxed max-w-4xl">
                  Sistem secara otomatis mendeteksi nama anak dengan ejaan yang sama (baik menggunakan <strong>huruf besar/kapital</strong>, <strong>huruf kecil</strong>, maupun kombinasi spasi), mencocokkannya ke <strong>Master Data Siswa resmi SMAN 3 Tumijajar</strong>, dan <strong>mengeliminasi pengumpulan ganda</strong> sehingga data tersimpan rapi, akurat, dan profesional.
                </p>
              </div>

              {/* Dual Upload Mode Selector (Literasi vs Numerasi) */}
              <div className="p-1 rounded-2xl bg-slate-100 border border-slate-200 flex items-center gap-1 text-xs font-bold shrink-0 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setGoogleFormType('literasi')}
                  className={`px-4 py-2 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
                    googleFormType === 'literasi' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <BookOpen className="w-4 h-4" />
                  <span>Upload Literasi</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGoogleFormType('numerasi')}
                  className={`px-4 py-2 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
                    googleFormType === 'numerasi' ? 'bg-sky-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Calculator className="w-4 h-4" />
                  <span>Upload Numerasi</span>
                </button>
              </div>
            </div>

            {/* Banner Fitur Cerdas Normalisasi Ejaan & Anti-Data Ganda */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3.5 bg-gradient-to-br from-indigo-50/80 to-slate-50 rounded-2xl border border-indigo-200/90 flex items-start gap-3 min-w-0">
                <div className="p-2 bg-indigo-600 text-white rounded-xl shadow-2xs shrink-0 mt-0.5">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h5 className="font-extrabold text-xs text-indigo-950">Normalisasi Ejaan Huruf Kapital &amp; Kecil</h5>
                  <p className="text-[11px] text-slate-600 font-medium mt-0.5 leading-relaxed break-words [overflow-wrap:anywhere]">
                    Nama seperti <code className="text-indigo-800 font-mono font-bold">"ADEL JOVI"</code>, <code className="text-indigo-800 font-mono font-bold">"adel jovi"</code>, atau <code className="text-indigo-800 font-mono font-bold">"Adel  Jovi"</code> otomatis diselaraskan ke nama resmi master data.
                  </p>
                </div>
              </div>

              <div className="p-3.5 bg-gradient-to-br from-emerald-50/80 to-slate-50 rounded-2xl border border-emerald-200/90 flex items-start gap-3 min-w-0">
                <div className="p-2 bg-emerald-600 text-white rounded-xl shadow-2xs shrink-0 mt-0.5">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h5 className="font-extrabold text-xs text-emerald-950">Anti-Data Ganda (Deduplication Otomatis)</h5>
                  <p className="text-[11px] text-slate-600 font-medium mt-0.5 leading-relaxed break-words [overflow-wrap:anywhere]">
                    Jika anak mengirim form berkali-kali, sistem otomatis mendeteksi dan mengambil skor terbaik tanpa mengotori database dengan data kembar.
                  </p>
                </div>
              </div>

              <div className="p-3.5 bg-gradient-to-br from-amber-50/80 to-slate-50 rounded-2xl border border-amber-200/90 flex items-start gap-3 min-w-0">
                <div className="p-2 bg-amber-500 text-slate-950 rounded-xl shadow-2xs shrink-0 mt-0.5">
                  <Award className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h5 className="font-extrabold text-xs text-amber-950">Standar Capaian Rapor Pendidikan RI</h5>
                  <p className="text-[11px] text-slate-600 font-medium mt-0.5 leading-relaxed break-words [overflow-wrap:anywhere]">
                    Otomatis mengelompokkan siswa ke 4 jenjang kompetensi Kemendikbudristek: <strong>Mahir</strong>, <strong>Cakap</strong>, <strong>Dasar</strong>, dan <strong>Perlu Intervensi</strong>.
                  </p>
                </div>
              </div>
            </div>

            {/* Dropzone Multi File & Tanggal Pelaksanaan */}
            <div className="space-y-4">
              <div
                onClick={() => googleFormFileRef.current?.click()}
                className="p-8 border-2 border-dashed border-indigo-300 hover:border-indigo-500 rounded-3xl bg-indigo-50/30 hover:bg-indigo-50/70 transition-all text-center cursor-pointer space-y-3 group"
              >
                <input
                  type="file"
                  ref={googleFormFileRef}
                  onChange={handleGoogleFormFilesSelected}
                  accept=".xlsx,.xls,.csv"
                  multiple
                  className="hidden"
                />
                <div className="w-16 h-16 rounded-2xl bg-indigo-100 border border-indigo-200 text-indigo-700 flex items-center justify-center mx-auto shadow-xs group-hover:scale-105 transition-transform">
                  <UploadCloud className="w-8 h-8" />
                </div>
                <div>
                  <h4 className="text-sm font-black text-slate-900">
                    Klik atau Seret File Excel Hasil Tes {googleFormType.toUpperCase()} di Sini
                  </h4>
                  <p className="text-xs text-slate-500 font-medium mt-1">
                    Mendukung multi-file sekaligus (.xlsx, .xls, .csv). Sistem akan membaca nama siswa, skor, dan rombel secara otomatis.
                  </p>
                </div>
              </div>

              {/* Baris Pengaturan Tanggal & Strategi Deduplikasi */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-3.5 bg-slate-50 rounded-2xl border border-slate-200">
                <div className="flex items-center gap-3">
                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 shrink-0">
                    <Calendar className="w-4 h-4 text-indigo-600" />
                    <span>Tanggal Pelaksanaan Tes:</span>
                  </span>
                  <input
                    type="date"
                    value={customTestDate}
                    onChange={(e) => setCustomTestDate(e.target.value)}
                    className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 shadow-2xs outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                {/* Strategi Penanganan Data Ganda */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1 shrink-0">
                    <Sliders className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Strategi Jika Ada Data Ganda:</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => handleStrategyChange('highest_score')}
                      className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                        dedupStrategy === 'highest_score'
                          ? 'bg-indigo-600 text-white shadow-2xs font-black'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                      title="Ambil nilai tertinggi yang diraih siswa dari beberapa kali pengisian form"
                    >
                      Skor Tertinggi (Rekomendasi)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStrategyChange('latest_entry')}
                      className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                        dedupStrategy === 'latest_entry'
                          ? 'bg-indigo-600 text-white shadow-2xs font-black'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                      title="Gunakan pengumpulan terakhir yang tertera di baris Excel"
                    >
                      Entri Terakhir
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStrategyChange('average')}
                      className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                        dedupStrategy === 'average'
                          ? 'bg-indigo-600 text-white shadow-2xs font-black'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                      title="Hitung rata-rata nilai siswa"
                    >
                      Rata-Rata
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* PREVIEW HASIL PEMBACAAN DAN PEMBERSIHAN DATA */}
            {parsedFormResults.length > 0 && (() => {
              const activeResult = parsedFormResults[selectedFileIndex] || parsedFormResults[0];
              const totalCleanAllFiles = parsedFormResults.reduce((acc, r) => acc + r.uniqueStudentsCount, 0);
              const totalDuplicatesAllFiles = parsedFormResults.reduce((acc, r) => acc + r.duplicateRowsCount, 0);
              const totalMatchedMaster = parsedFormResults.reduce((acc, r) => acc + r.matchedCount, 0);

              // Filter rows in active file based on filter state
              let displayedRows = previewFilter === 'clean'
                ? activeResult.deduplicatedRows
                : previewFilter === 'duplicates'
                ? activeResult.rows.filter((r) => r.isDuplicate)
                : previewFilter === 'unmatched'
                ? activeResult.rows.filter((r) => !r.matchedStudentId)
                : activeResult.rows;

              if (previewSearchText.trim()) {
                const q = previewSearchText.toLowerCase();
                displayedRows = displayedRows.filter(
                  (r) =>
                    r.studentName.toLowerCase().includes(q) ||
                    (r.matchedStudentName && r.matchedStudentName.toLowerCase().includes(q)) ||
                    r.kelas.toLowerCase().includes(q)
                );
              }

              return (
                <div className="space-y-5 pt-2">
                  {/* File Selector Tabs if multi-file */}
                  {parsedFormResults.length > 1 && (
                    <div className="flex flex-wrap items-center gap-2 p-2 bg-slate-100 rounded-2xl border border-slate-200">
                      <span className="text-xs font-bold text-slate-600 px-2">Pilih File:</span>
                      {parsedFormResults.map((f, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setSelectedFileIndex(idx)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${
                            selectedFileIndex === idx
                              ? 'bg-indigo-600 text-white shadow-xs'
                              : 'bg-white text-slate-700 hover:bg-slate-200 border border-slate-200'
                          }`}
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5" />
                          <span>{f.fileName}</span>
                          <span className="text-[10px] bg-white/20 px-1.5 py-0.5 rounded-full font-mono">
                            {f.uniqueStudentsCount} siswa
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Summary Metric Cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-1">
                      <span className="text-[10.5px] font-bold text-slate-500 block uppercase">Total Baris File</span>
                      <div className="text-xl font-black text-slate-900 font-mono">{activeResult.totalRows}</div>
                      <span className="text-[10px] text-slate-500 font-medium block">Baris mentah Excel</span>
                    </div>

                    <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-2xl space-y-1">
                      <span className="text-[10.5px] font-bold text-emerald-800 block uppercase">Siswa Bersih Siap Simpan</span>
                      <div className="text-xl font-black text-emerald-950 font-mono flex items-center gap-1">
                        <span>{activeResult.uniqueStudentsCount}</span>
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      </div>
                      <span className="text-[10px] text-emerald-800 font-bold block">100% Bebas Ganda</span>
                    </div>

                    <div className="p-3 bg-amber-50 border border-amber-300 rounded-2xl space-y-1">
                      <span className="text-[10.5px] font-bold text-amber-900 block uppercase">Data Ganda Dieliminasi</span>
                      <div className="text-xl font-black text-amber-950 font-mono">{activeResult.duplicateRowsCount}</div>
                      <span className="text-[10px] text-amber-800 font-bold block">
                        {activeResult.duplicateGroups.length} siswa submit &gt;1x
                      </span>
                    </div>

                    <div className="p-3 bg-indigo-50 border border-indigo-300 rounded-2xl space-y-1">
                      <span className="text-[10.5px] font-bold text-indigo-800 block uppercase">Cocok Master Siswa</span>
                      <div className="text-xl font-black text-indigo-950 font-mono">{activeResult.matchedCount}</div>
                      <span className="text-[10px] text-indigo-700 font-bold block">
                        {Math.round((activeResult.matchedCount / (activeResult.totalRows || 1)) * 100)}% Terverifikasi
                      </span>
                    </div>

                    <div className="p-3 bg-sky-50 border border-sky-300 rounded-2xl space-y-1">
                      <span className="text-[10.5px] font-bold text-sky-800 block uppercase">Rata-rata Skor</span>
                      <div className="text-xl font-black text-sky-950 font-mono">{activeResult.averageScore}</div>
                      <span className="text-[10px] text-sky-700 font-bold block">
                        Tertinggi: {activeResult.highestScore} • Min: {activeResult.lowestScore}
                      </span>
                    </div>

                    <div className="p-3 bg-purple-50 border border-purple-300 rounded-2xl space-y-1">
                      <span className="text-[10.5px] font-bold text-purple-900 block uppercase">Status Ejaan Kapital</span>
                      <div className="text-xs font-black text-purple-950 flex items-center gap-1 mt-1">
                        <Check className="w-3.5 h-3.5 text-purple-600" />
                        <span>Tersinkronisasi</span>
                      </div>
                      <span className="text-[10px] text-purple-800 font-medium block">Otomatis nama resmi</span>
                    </div>
                  </div>

                  {/* Visual Competency Distribution Bar (6-Tier Diagnostic Spectrum) */}
                  {(() => {
                    const tierPct = allocateExactPercentages([
                      activeResult.distribution.zeroScore,
                      activeResult.distribution.perluIntervensi,
                      activeResult.distribution.intervensiAwal,
                      activeResult.distribution.dasar,
                      activeResult.distribution.cakap,
                      activeResult.distribution.mahir,
                    ]);
                    return (
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                      <span className="flex items-center gap-1.5">
                        <Award className="w-4 h-4 text-indigo-600" />
                        <span>Sebaran Tingkat Kemampuan Siswa ({activeResult.uniqueStudentsCount} Siswa):</span>
                      </span>
                      <span className="text-slate-500 font-mono text-[11px]">Rentang Skor 0 s.d 100 (Total 100%)</span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                      {/* Skor 0 (Tidak Mengerjakan / Abstain) */}
                      <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white flex flex-col justify-between">
                        <div>
                          <span className="text-[10px] font-black uppercase text-amber-300 block">0. Skor 0 (Abstain)</span>
                          <span className="text-sm font-black font-mono text-white mt-0.5 block">{activeResult.distribution.zeroScore} Siswa</span>
                        </div>
                        <span className="text-[10px] font-mono font-bold text-slate-300 mt-1 block">
                          {tierPct[0]}% (Kosong)
                        </span>
                      </div>

                      {/* Tier 1: Perlu Intervensi Khusus (1-39) */}
                      <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-950 flex flex-col justify-between">
                        <div>
                          <span className="text-[10px] font-black uppercase text-rose-800 block">1. Intervensi (1-39)</span>
                          <span className="text-sm font-black font-mono text-rose-950 mt-0.5 block">{activeResult.distribution.perluIntervensi} Siswa</span>
                        </div>
                        <span className="text-[10px] font-mono font-bold text-rose-700 mt-1 block">
                          {tierPct[1]}% (Perlu Bimbingan)
                        </span>
                      </div>

                      {/* Tier 2: Dasar Awal (40-54) */}
                      <div className="p-2.5 rounded-xl bg-orange-50 border border-orange-200 text-orange-950 flex flex-col justify-between">
                        <div>
                          <span className="text-[10px] font-black uppercase text-orange-800 block">2. Dasar Awal (40-54)</span>
                          <span className="text-sm font-black font-mono text-orange-950 mt-0.5 block">{activeResult.distribution.intervensiAwal} Siswa</span>
                        </div>
                        <span className="text-[10px] font-mono font-bold text-orange-700 mt-1 block">
                          {tierPct[2]}% (Dasar)
                        </span>
                      </div>

                      {/* Tier 3: Dasar Lanjut (55-69) */}
                      <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 flex flex-col justify-between">
                        <div>
                          <span className="text-[10px] font-black uppercase text-amber-800 block">3. Dasar (55-69)</span>
                          <span className="text-sm font-black font-mono text-amber-950 mt-0.5 block">{activeResult.distribution.dasar} Siswa</span>
                        </div>
                        <span className="text-[10px] font-mono font-bold text-amber-700 mt-1 block">
                          {tierPct[3]}% (Menuju Cakap)
                        </span>
                      </div>

                      {/* Tier 4: Cakap (70-84) */}
                      <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950 flex flex-col justify-between">
                        <div>
                          <span className="text-[10px] font-black uppercase text-emerald-800 block">4. Cakap (70-84)</span>
                          <span className="text-sm font-black font-mono text-emerald-950 mt-0.5 block">{activeResult.distribution.cakap} Siswa</span>
                        </div>
                        <span className="text-[10px] font-mono font-bold text-emerald-700 mt-1 block">
                          {tierPct[4]}% (Kompeten)
                        </span>
                      </div>

                      {/* Tier 5: Mahir (85-100) */}
                      <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-950 flex flex-col justify-between">
                        <div>
                          <span className="text-[10px] font-black uppercase text-blue-800 block">5. Mahir (85-100)</span>
                          <span className="text-sm font-black font-mono text-blue-950 mt-0.5 block">{activeResult.distribution.mahir} Siswa</span>
                        </div>
                        <span className="text-[10px] font-mono font-bold text-blue-700 mt-1 block">
                          {tierPct[5]}% (Unggul/HOTS)
                        </span>
                      </div>
                    </div>
                  </div>
                    );
                  })()}

                  {/* Filter & Action Toolbar */}
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPreviewFilter('clean')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${
                          previewFilter === 'clean'
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Data Bersih Siap Simpan ({activeResult.deduplicatedRows.length})</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setPreviewFilter('duplicates')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${
                          previewFilter === 'duplicates'
                            ? 'bg-amber-500 text-slate-950 shadow-xs'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        <Shield className="w-3.5 h-3.5" />
                        <span>Kasus Duplikat ({activeResult.duplicateGroups.length} Siswa)</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setPreviewFilter('all')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${
                          previewFilter === 'all'
                            ? 'bg-indigo-600 text-white shadow-xs'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>Semua Baris Mentah ({activeResult.rows.length})</span>
                      </button>

                      {activeResult.unmatchedCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setPreviewFilter('unmatched')}
                          className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${
                            previewFilter === 'unmatched'
                              ? 'bg-rose-600 text-white shadow-xs'
                              : 'bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200'
                          }`}
                        >
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>Perlu Pasangkan ({activeResult.unmatchedCount})</span>
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
                      <div className="relative w-full sm:w-auto sm:min-w-[200px] min-w-0 flex-1 sm:flex-initial">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                        <input
                          type="text"
                          placeholder="Cari nama atau kelas..."
                          value={previewSearchText}
                          onChange={(e) => setPreviewSearchText(e.target.value)}
                          className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-500 outline-none"
                        />
                      </div>

                      {/* Main Save Button */}
                      <button
                        type="button"
                        onClick={handleSaveAccumulatedFormRecords}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl shadow-md flex items-center justify-center gap-2 cursor-pointer transition-all w-full sm:w-auto shrink-0 active:scale-95"
                      >
                        <Save className="w-4 h-4" />
                        <span>Simpan Data ({totalCleanAllFiles} Siswa Bersih)</span>
                      </button>
                    </div>
                  </div>

                  {/* Table of Parsed and Deduplicated Students */}
                  <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-100 text-slate-700 font-extrabold uppercase text-[10px] border-b border-slate-200">
                        <tr>
                          <th className="p-3 w-12 text-center">#</th>
                          <th className="p-3">Nama Siswa di Excel</th>
                          <th className="p-3">Nama Resmi di Master Data</th>
                          <th className="p-3 w-20">Kelas</th>
                          <th className="p-3 w-28 text-center">Skor Hasil</th>
                          <th className="p-3 w-40">Capaian Kemendikbud</th>
                          <th className="p-3">Status Anti-Data Ganda</th>
                          <th className="p-3 w-28 text-center">Tindakan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-medium">
                        {displayedRows.length > 0 ? (
                          displayedRows.map((row, rIdx) => (
                            <tr key={rIdx} className="hover:bg-slate-50/80 transition-colors">
                              <td className="p-3 text-center font-mono text-slate-400 font-bold">
                                {row.rowNumber}
                              </td>

                              {/* Nama Siswa di Excel (Asli) */}
                              <td className="p-3">
                                <span className="font-extrabold text-slate-900 block font-mono text-[11.5px]">
                                  {row.studentName}
                                </span>
                                <span className="text-[10px] text-slate-400">
                                  Teks asli dari spreadsheet
                                </span>
                              </td>

                              {/* Nama Resmi di Master Data */}
                              <td className="p-3">
                                {row.matchedStudentName ? (
                                  <div className="space-y-0.5">
                                    <span className="font-extrabold text-indigo-950 block">
                                      {row.matchedStudentName}
                                    </span>
                                    <div className="flex items-center gap-1">
                                      <span className="text-[9.5px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-0.5">
                                        <Check className="w-2.5 h-2.5 text-emerald-600" />
                                        <span>Master Terhubung</span>
                                      </span>
                                      {row.matchMethod === 'case_insensitive' && (
                                        <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                          Diselaraskan Kapital/Kecil
                                        </span>
                                      )}
                                      {row.matchMethod === 'normalized' && (
                                        <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">
                                          Spasi/Tanda Baca Normal
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-amber-800 font-bold text-[11px] bg-amber-50 px-2 py-0.5 rounded border border-amber-200 inline-block">
                                    Belum Terhubung ke Master Siswa
                                  </span>
                                )}
                              </td>

                              {/* Kelas */}
                              <td className="p-3 font-bold text-slate-700 font-mono">
                                {row.matchedClass || row.kelas}
                              </td>

                              {/* Skor Hasil */}
                              <td className="p-3 text-center">
                                <span className="text-sm font-black font-mono text-slate-900 block">
                                  {row.score}
                                </span>
                                <div className="w-16 h-1.5 bg-slate-200 rounded-full mx-auto mt-1 overflow-hidden">
                                  <div
                                    className={`h-full ${row.capaian.barColor}`}
                                    style={{ width: `${Math.min(100, Math.max(5, row.score))}%` }}
                                  />
                                </div>
                              </td>

                              {/* Capaian & Indikasi Diagnostik Kemendikbud */}
                              <td className="p-3 max-w-xs">
                                <div className="space-y-1">
                                  <span className={`px-2.5 py-0.5 rounded-lg text-[10.5px] font-black inline-block border shadow-2xs ${row.capaian.badgeBg} ${row.capaian.badgeText} ${row.capaian.borderColor}`}>
                                    {row.capaian.label}
                                  </span>
                                  <p className="text-[10px] font-semibold text-slate-700 leading-tight">
                                    {row.capaian.indication}
                                  </p>
                                  <p className="text-[9.5px] font-medium text-indigo-700 leading-tight bg-indigo-50/80 p-1.5 rounded-md border border-indigo-100">
                                    <strong>Rekomendasi:</strong> {row.capaian.rekomendasiTindakan}
                                  </p>
                                </div>
                              </td>

                              {/* Status Anti-Data Ganda */}
                              <td className="p-3">
                                {row.isDuplicate ? (
                                  <div className="space-y-0.5">
                                    <span className="px-2 py-0.5 rounded text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300 inline-flex items-center gap-1">
                                      <Shield className="w-3 h-3 text-amber-600" />
                                      <span>Pengumpulan Ganda ({row.duplicateCount}x)</span>
                                    </span>
                                    <p className="text-[10px] font-semibold text-slate-600 leading-tight">
                                      {row.duplicateNote}
                                    </p>
                                  </div>
                                ) : (
                                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 inline-flex items-center gap-1">
                                    <Check className="w-3 h-3 text-emerald-600" />
                                    <span>Tunggal &amp; Unik (1x pengumpulan)</span>
                                  </span>
                                )}
                              </td>

                              {/* Tindakan Pasangkan Manual */}
                              <td className="p-3 text-center">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setManualMapModalRow({
                                      fileIdx: selectedFileIndex,
                                      rowNumber: row.rowNumber,
                                      studentName: row.studentName,
                                    });
                                    setManualMapStudentSearch(row.studentName);
                                  }}
                                  className="px-2.5 py-1 bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 rounded-lg text-[10.5px] font-bold border border-slate-200 hover:border-indigo-300 transition-colors cursor-pointer"
                                  title="Pasangkan siswa ini secara manual ke Master Data Sekolah"
                                >
                                  {row.matchedStudentId ? 'Ubah Siswa' : 'Pasangkan'}
                                </button>
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={8} className="p-8 text-center text-slate-500 font-medium">
                              Tidak ada data yang sesuai dengan filter pencarian.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Summary Rincian Data Ganda Terdeteksi */}
                  {activeResult.duplicateGroups.length > 0 && (
                    <div className="p-4 bg-amber-50/70 border border-amber-300 rounded-2xl space-y-2">
                      <div className="flex items-center gap-2 text-xs font-black text-amber-950">
                        <ShieldCheck className="w-4 h-4 text-amber-600" />
                        <span>Rincian Pengumpulan Ganda yang Berhasil Dieliminasi ({activeResult.duplicateGroups.length} Siswa):</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {activeResult.duplicateGroups.map((grp, gIdx) => (
                          <div key={gIdx} className="p-2.5 bg-white rounded-xl border border-amber-200 text-xs space-y-1 min-w-0">
                            <div className="flex items-center justify-between gap-2 min-w-0">
                              <span className="font-extrabold text-slate-900 min-w-0 flex-1 break-words [overflow-wrap:anywhere]" title={grp.canonicalName}>
                                {grp.canonicalName}
                              </span>
                              <span className="text-[10px] font-mono font-bold text-slate-500 shrink-0">{grp.kelas}</span>
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-slate-600">
                              <span>Total Submit: <strong>{grp.totalSubmissions}x</strong></span>
                              <span>Skor: {grp.scores.join(', ')}</span>
                            </div>
                            <div className="text-[10px] font-black text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                              Skor Terpilih Masuk Database: <strong>{grp.chosenScore}</strong> (Nilai Tertinggi)
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Modal Dialog Pasangkan Siswa Manual ke Master Data */}
            {manualMapModalRow && (
              <div
                onClick={() => setManualMapModalRow(null)}
                className="fixed inset-0 z-50 flex justify-center p-3 sm:p-5 bg-slate-950/70 backdrop-blur-2xs overflow-y-auto cursor-pointer"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="bg-white rounded-3xl p-5 sm:p-6 max-w-lg w-full space-y-4 shadow-2xl border border-slate-200 cursor-default my-auto max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2.5rem)] flex flex-col overflow-hidden"
                >
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3 shrink-0">
                    <div>
                      <h4 className="font-black text-sm text-slate-900">
                        Pasangkan Siswa ke Master Data Resmi
                      </h4>
                      <p className="text-xs text-slate-500">
                        Nama di Excel: <strong className="text-indigo-700 font-mono">{manualMapModalRow.studentName}</strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setManualMapModalRow(null)}
                      className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="relative shrink-0">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      placeholder="Ketik nama siswa atau kelas untuk mencari..."
                      value={manualMapStudentSearch}
                      onChange={(e) => setManualMapStudentSearch(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-500 outline-none"
                    />
                  </div>

                  <div className="flex-1 min-h-0 min-w-0 max-h-72 overflow-y-auto overscroll-contain divide-y divide-slate-100 border border-slate-200 rounded-xl">
                    {(state?.students || [])
                      .filter((st) => {
                        if (!manualMapStudentSearch.trim()) return true;
                        const q = manualMapStudentSearch.toLowerCase();
                        return (
                          st.nama.toLowerCase().includes(q) ||
                          st.kelas.toLowerCase().includes(q) ||
                          (st.nisn && st.nisn.includes(q))
                        );
                      })
                      .slice(0, 30)
                      .map((st) => (
                        <div
                          key={st.id}
                          onClick={() => handleManualMapStudent(manualMapModalRow.fileIdx, manualMapModalRow.rowNumber, st.id)}
                          className="p-2.5 hover:bg-indigo-50 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="font-extrabold text-xs text-slate-900 block break-words [overflow-wrap:anywhere]">{st.nama}</span>
                            <span className="text-[10px] text-slate-500 font-mono break-words [overflow-wrap:anywhere]">
                              NISN: {st.nisn || '-'} • Rombel: {st.kelas}
                            </span>
                          </div>
                          <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-lg border border-indigo-200 shrink-0">
                            Pilih Siswa
                          </span>
                        </div>
                      ))}
                  </div>

                  <div className="flex justify-end pt-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setManualMapModalRow(null)}
                      className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: REKAPITULASI DATA NILAI (TERPISAH LITERASI & NUMERASI) */}
      {activeTab === 'rekap' && (
        <div className="p-6 bg-white rounded-3xl border border-slate-200 shadow-sm space-y-5">
          <div className="flex flex-col gap-4 border-b border-slate-100 pb-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-black text-slate-900">Rekapitulasi Nilai Literasi &amp; Numerasi</h3>
                  <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                    {filteredRecords.length} Data
                  </span>
                </div>
                <p className="text-xs text-slate-500 font-medium">
                  Daftar nilai siswa dari CBT SiMantri dan Excel. Pilih Literasi atau Numerasi untuk melihat dan mengunduh laporan secara terpisah.
                </p>
              </div>

              {/* Domain Separation Tab Pills */}
              <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200 shrink-0">
                <button
                  type="button"
                  onClick={() => setRekapFilterType('SEMUA')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer whitespace-nowrap ${
                    rekapFilterType === 'SEMUA' ? 'bg-slate-900 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Semua ({cleanLitNumRecords.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRekapFilterType('literasi')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1 whitespace-nowrap ${
                    rekapFilterType === 'literasi' ? 'bg-indigo-600 text-white shadow-2xs' : 'text-indigo-800 hover:bg-indigo-50'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Literasi ({reconciledLitNum.uniqueLiterasiStudents.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRekapFilterType('numerasi')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1 whitespace-nowrap ${
                    rekapFilterType === 'numerasi' ? 'bg-teal-600 text-white shadow-2xs' : 'text-teal-800 hover:bg-teal-50'
                  }`}
                >
                  <Calculator className="w-3.5 h-3.5" />
                  <span>Numerasi ({reconciledLitNum.uniqueNumerasiStudents.length})</span>
                </button>
                {unmatchedLitNumRecords.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setRekapFilterType('unmatched')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1 whitespace-nowrap ${
                      rekapFilterType === 'unmatched' ? 'bg-amber-600 text-white shadow-2xs' : 'text-amber-800 hover:bg-amber-50'
                    }`}
                    title="Baris data luar Master Data yang otomatis tidak dihitung dalam rekap resmi"
                  >
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>Luar Master ({unmatchedLitNumRecords.length})</span>
                  </button>
                )}
              </div>
            </div>

            {unmatchedLitNumRecords.length > 0 && (
              <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="font-bold flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    Filter Master Data aktif: {unmatchedLitNumRecords.length} baris yang tidak terdaftar di Master Siswa ({state?.students?.length || 0} siswa) dipisahkan agar jumlah siswa per domain tidak melebihi populasi sekolah.
                  </span>
                </span>
              </div>
            )}

            {/* Domain Quick Summary Stats (Accurate %) */}
            {(() => {
              const masterClasses = state?.classes || [];
              const litList = reconciledLitNum.uniqueLiterasiStudents.filter(
                (r) => rekapFilterClass === 'SEMUA' || (resolveCanonicalClassName(r.kelas, masterClasses, false) || r.kelas) === rekapFilterClass
              );
              const numList = reconciledLitNum.uniqueNumerasiStudents.filter(
                (r) => rekapFilterClass === 'SEMUA' || (resolveCanonicalClassName(r.kelas, masterClasses, false) || r.kelas) === rekapFilterClass
              );
              const litAvg = litList.length > 0 ? roundAccuratePercent(litList.reduce((a, b) => a + b.score, 0) / litList.length, 1) : 0;
              const numAvg = numList.length > 0 ? roundAccuratePercent(numList.reduce((a, b) => a + b.score, 0) / numList.length, 1) : 0;
              const combByStudent = new Map<string, { lit?: number; num?: number }>();
              litList.forEach((r) => combByStudent.set(r.studentId, { ...(combByStudent.get(r.studentId) || {}), lit: r.score }));
              numList.forEach((r) => combByStudent.set(r.studentId, { ...(combByStudent.get(r.studentId) || {}), num: r.score }));
              const combScores = Array.from(combByStudent.values()).map((v) =>
                v.lit !== undefined && v.num !== undefined ? (v.lit + v.num) / 2 : (v.lit ?? v.num ?? 0)
              );
              const combAvg = combScores.length > 0 ? roundAccuratePercent(combScores.reduce((a, b) => a + b, 0) / combScores.length, 1) : 0;
              const activeTierScores =
                rekapFilterType === 'literasi'
                  ? litList.map((r) => r.score)
                  : rekapFilterType === 'numerasi'
                  ? numList.map((r) => r.score)
                  : combScores;
              const [tMahir, tCakap, tDasar, tInterv] = allocateAccuratePercentages([
                activeTierScores.filter((s) => s >= 85).length,
                activeTierScores.filter((s) => s >= 70 && s < 85).length,
                activeTierScores.filter((s) => s >= 40 && s < 70).length,
                activeTierScores.filter((s) => s < 40).length,
              ], 1);

              return (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="px-4 py-2.5 rounded-2xl bg-indigo-50/70 border border-indigo-200 flex items-center justify-between gap-2">
                      <span className="font-extrabold text-indigo-900 flex items-center gap-1.5">
                        <BookOpen className="w-4 h-4 text-indigo-600 shrink-0" /> Literasi:
                      </span>
                      <span className="font-mono font-black text-indigo-800 tabular-nums">
                        {litList.length} org • {litAvg}%
                      </span>
                    </div>
                    <div className="px-4 py-2.5 rounded-2xl bg-teal-50/70 border border-teal-200 flex items-center justify-between gap-2">
                      <span className="font-extrabold text-teal-900 flex items-center gap-1.5">
                        <Calculator className="w-4 h-4 text-teal-600 shrink-0" /> Numerasi:
                      </span>
                      <span className="font-mono font-black text-teal-800 tabular-nums">
                        {numList.length} org • {numAvg}%
                      </span>
                    </div>
                    <div className="px-4 py-2.5 rounded-2xl bg-emerald-50/70 border border-emerald-200 flex items-center justify-between gap-2">
                      <span className="font-extrabold text-emerald-900 flex items-center gap-1.5">
                        <TrendingUp className="w-4 h-4 text-emerald-600 shrink-0" /> Gabungan:
                      </span>
                      <span className="font-mono font-black text-emerald-800 tabular-nums">
                        {combScores.length} org • {combAvg}%
                      </span>
                    </div>
                  </div>
                  {activeTierScores.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-[11px] font-mono tabular-nums">
                      <div className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
                        Mahir: <strong>{tMahir}%</strong>
                      </div>
                      <div className="px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 font-bold">
                        Cakap: <strong>{tCakap}%</strong>
                      </div>
                      <div className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-bold">
                        Dasar: <strong>{tDasar}%</strong>
                      </div>
                      <div className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 font-bold">
                        Intervensi: <strong>{tInterv}%</strong>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Toolbar Filters & Separated PDF / Excel Export Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                {/* Search Box */}
                <div className="relative w-full sm:w-auto sm:min-w-[180px] min-w-0 flex-1 sm:flex-initial">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Cari siswa..."
                    value={rekapSearchText}
                    onChange={(e) => setRekapSearchText(e.target.value)}
                    className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>

                {/* Class Filter */}
                <select
                  value={rekapFilterClass}
                  onChange={(e) => setRekapFilterClass(e.target.value)}
                  className="w-full sm:w-auto px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 shadow-2xs outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="SEMUA">Semua Kelas</option>
                  {(state?.classes || []).map((c) => (
                    <option key={c.id} value={c.nama}>{c.nama}</option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(['literasi', 'numerasi', 'SEMUA'] as const).map((dom) => {
                  const masterClasses = state?.classes || [];
                  const baseList = cleanLitNumRecords.filter((r) => {
                    const canonCls = resolveCanonicalClassName(r.kelas, masterClasses, false) || r.kelas;
                    const mClass = rekapFilterClass === 'SEMUA' || canonCls === rekapFilterClass;
                    const mType = dom === 'SEMUA' || r.type === dom;
                    return mClass && mType;
                  });
                  const domLabel = dom === 'literasi' ? 'Literasi' : dom === 'numerasi' ? 'Numerasi' : 'Semua';
                  return (
                    <React.Fragment key={dom}>
                      <button
                        type="button"
                        onClick={async () => {
                          if (baseList.length === 0) {
                            showToast('Data Kosong', `Tidak ada data ${domLabel} untuk diunduh.`, 'warning');
                            return;
                          }
                          await exportLitNumRekapPdfReport(baseList, dom, state?.schoolInfo, rekapFilterClass, {
                            currentUser,
                            teachers: state?.teachers || [],
                          });
                          showToast('PDF Siap', `Rekap PDF ${domLabel} berhasil diunduh.`, 'success');
                        }}
                        className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 shadow-xs cursor-pointer transition-all whitespace-nowrap ${
                          dom === 'literasi'
                            ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                            : dom === 'numerasi'
                            ? 'bg-teal-600 hover:bg-teal-700 text-white'
                            : 'bg-slate-700 hover:bg-slate-800 text-white'
                        }`}
                      >
                        <FileText className="w-3 h-3" />
                        <span>PDF {domLabel}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (baseList.length === 0) {
                            showToast('Data Kosong', `Tidak ada data ${domLabel} untuk diunduh.`, 'warning');
                            return;
                          }
                          const exportData = baseList.map((r, idx) => {
                            const c = getLitNumCapaian(r.score);
                            return {
                              'No': idx + 1,
                              'Nama Siswa': r.studentName,
                              'Kelas': r.kelas,
                              'Jenis Tes': r.type === 'literasi' ? 'Literasi' : 'Numerasi',
                              'Skor Hasil': r.score,
                              'Kategori Capaian': c.label,
                              'Sumber Data': r.source === 'google_form_excel' ? `Excel (${r.fileName || ''})` : 'CBT SiMantri',
                              'Tanggal Tes': r.date,
                            };
                          });
                          const ws = XLSX.utils.json_to_sheet(exportData);
                          const wb = XLSX.utils.book_new();
                          XLSX.utils.book_append_sheet(wb, ws, `Rekap ${domLabel}`);
                          const fileTag = dom === 'literasi' ? 'Literasi' : dom === 'numerasi' ? 'Numerasi' : 'LitNum_Gabungan';
                          XLSX.writeFile(wb, `Rekap_${fileTag}_SMANTRI_${new Date().toISOString().split('T')[0]}.xlsx`);
                          showToast('Ekspor Berhasil', `File Excel ${domLabel} berhasil diunduh.`, 'success');
                        }}
                        className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 shadow-xs cursor-pointer transition-all whitespace-nowrap ${
                          dom === 'literasi'
                            ? 'bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200'
                            : dom === 'numerasi'
                            ? 'bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        }`}
                      >
                        <Download className="w-3 h-3" />
                        <span>Excel {domLabel}</span>
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100 text-slate-700 font-extrabold uppercase border-b border-slate-200 text-[10.5px]">
                <tr>
                  <th className="p-3 w-10 text-center">#</th>
                  <th className="p-3">Nama Siswa Resmi</th>
                  <th className="p-3 w-20">Kelas</th>
                  <th className="p-3 w-24">Jenis Tes</th>
                  <th className="p-3 w-24 text-center">Skor</th>
                  <th className="p-3 w-36">Capaian Kemendikbud</th>
                  <th className="p-3">Sumber Data &amp; Catatan</th>
                  <th className="p-3 w-28">Tanggal</th>
                  <th className="p-3 w-16 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {paginatedRekapRecords.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-8 text-center text-slate-400 font-medium">
                      Belum ada rekam data hasil tes literasi / numerasi yang sesuai kriteria.
                    </td>
                  </tr>
                ) : (
                  paginatedRekapRecords.map((r, idx) => {
                    const diagnosis = getScoreDiagnosis(r.score, r.type);
                    const itemNumber = isAllRekap ? idx + 1 : (rekapCurrentPage - 1) * rekapPageSize + idx + 1;
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="p-3 text-center font-mono text-slate-400 font-bold">{itemNumber}</td>
                        <td className="p-3">
                          <span className="font-extrabold text-slate-900 block">{r.studentName}</span>
                          <span className="text-[10px] text-slate-500 font-mono">ID: {r.studentId}</span>
                        </td>
                        <td className="p-3 font-bold text-slate-700 font-mono">{r.kelas}</td>
                        <td className="p-3">
                          <span className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-black uppercase ${
                            r.type === 'literasi' ? 'bg-indigo-100 text-indigo-900' : 'bg-sky-100 text-sky-900'
                          }`}>
                            {r.type}
                          </span>
                        </td>
                        <td className="p-3 text-center">
                          <span className={`font-black text-sm font-mono block ${r.score === 0 ? 'text-rose-600' : 'text-indigo-700'}`}>
                            {r.score}
                          </span>
                        </td>
                        <td className="p-3">
                          <span className={`px-2.5 py-0.5 rounded-lg text-[10.5px] font-black border ${diagnosis.badgeBg} ${diagnosis.badgeTextCol}`}>
                            {diagnosis.badgeText}
                          </span>
                        </td>
                        <td className="p-3">
                          <span className="font-semibold text-slate-800 block text-[11px]">
                            {r.source === 'google_form_excel' ? `Excel (${r.fileName || 'Form'})` : 'CBT System Live'}
                          </span>
                          {r.notes && (
                            <span className="text-[10px] text-slate-500 block leading-tight font-medium whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                              {r.notes}
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-slate-600 font-mono text-[11px]">{r.date}</td>
                        <td className="p-3 text-right">
                          <button
                            type="button"
                            onClick={() => deleteLitNumRecord(r.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                            title="Hapus rekam data"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Table Pagination with 10, 25, 50, and Semua */}
          <TablePagination
            currentPage={rekapCurrentPage}
            totalPages={rekapTotalPages}
            pageSize={rekapPageSize}
            totalItems={filteredRecords.length}
            onPageChange={setRekapCurrentPage}
            onPageSizeChange={setRekapPageSize}
            pageSizeOptions={[10, 25, 50, -1]}
          />
        </div>
      )}
        </motion.div>
      </AnimatePresence>

      <AIProgressBar
        isOpen={isUploadingLitNumBank}
        title="Membaca Soal & Kunci LitNum"
        subtitle={`Mengekstrak soal ${selectedDay === 'selasa' ? 'Literasi' : 'Numerasi'} secara bertahap...`}
        steps={LITNUM_BANK_STEPS}
        activeStepIndex={litNumBankStepIndex}
        progressPercent={litNumBankProgress}
        estimatedSeconds={5}
      />
    </div>
  );
};
