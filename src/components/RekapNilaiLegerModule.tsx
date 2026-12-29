import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useApp } from '../context/AppContext';
import {
  Student,
  Assessment,
  Submission,
  SubjectGradeRecapSheet,
  StudentGradeRecord,
  TPConfig,
  SchoolInfo,
  AttendanceSyncConfig,
  AttendanceSyncSourceMode,
} from '../types';
import {
  Calculator,
  Filter,
  Save,
  Download,
  Printer,
  RefreshCw,
  Plus,
  Minus,
  Trash2,
  Settings,
  Sparkles,
  BookOpen,
  Award,
  FileSpreadsheet,
  FileText,
  Users,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Layers,
  Search,
  Lock,
  LockOpen,
  ChevronRight,
  ChevronDown,
  ArrowRight,
  Building2,
  GraduationCap,
  X,
  Sliders,
  TrendingUp,
  Table,
  RotateCcw,
  Zap,
  Edit3,
  Check,
  BrainCircuit,
  Wand2,
  ClipboardPaste,
  Info,
  CheckCheck,
  Lightbulb,
  CheckSquare,
  Upload,
  FileDown,
  ShieldAlert,
  Eye,
  FileCheck,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import { useLanguage } from '../context/LanguageContext';
import { formatAcademicTitles } from '../utils/kktpHelper';
import { formatMataPelajaran } from '../utils/subjectNormalization';
import { isClassMatch, cleanCanonicalClass } from '../utils/classHelper';
import { exportERaporSMAExcel, parseERaporSMATemplate, getColumnLetter } from '../utils/eraporExcelExport';
import { TablePagination } from './TablePagination';
import { AutoResizeTextarea } from './AutoResizeTextarea';
import { downloadLegerExcelTemplate } from '../utils/legerTemplateGenerator';
import {
  generateTab1NilaiRaportPDF,
  generateTab2PengetahuanCompetencyPDF,
  generateTab3FinalNilaiRaportPDF,
  generateTabERaporValidasiPDF,
  generateTab4LegerKelasPDF,
  generateHistoricalLegerPDF,
} from '../utils/rekapNilaiPdfHelper';
import {
  buildCompetencyDescription,
  buildDynamicExportFileName,
  calculateGradeRecapSheetMetrics,
  CompetencyStyleType,
  findMatchingGuideRow,
  findMatchingGuideSubjectKey,
} from '../utils/gradeRecapCalculator';
import {
  applyPortalAttendanceSyncToRecords,
  computeClassSubjectAttendanceSync,
  computeLegerAttendanceAbsenceSummary,
  resolveAttendanceWeights,
} from '../utils/attendanceSyncEngine';
import {
  exportHistoricalLegerExcelJS,
  exportLegerKelasExcelJS,
  exportTeacherGradeWorkbookExcelJS,
} from '../utils/rekapNilaiExcelExport';
import { PDFPreviewModal } from './PDFPreviewModal';
import { PermanentLockConfirmModal } from './PermanentLockConfirmModal';
import { HistoricalLegerImportModal } from './HistoricalLegerImportModal';
import { HistoricalLegerImportRecord } from '../types';
import { parseSafeGradeInput } from '../utils/unifiedPersistenceEngine';
import { mergeEntityFieldLevelLWW } from '../lib/sync-engine/conflictResolver';

const formatSyncTimestampID = (iso?: string): string => {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export type { CompetencyStyleType };

// Canonical string helper
const cleanCanonical = (str: string) => (str || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const BASE_DEFAULT_TP_DESCRIPTIONS: string[] = [
  'menganalisis dan memahami konsep esensial materi pembelajaran secara berkesadaran dan kontekstual',
  'menerapkan penalaran kritis dan pemahaman konseptual mendalam dalam memecahkan masalah nyata',
  'mengevaluasi data, fenomena, dan informasi pembelajaran secara mandiri dan bertanggung jawab',
  'merumuskan ide dan gagasan solutif secara kreatif berdasarkan prinsip materi yang bermakna',
  'mengomunikasikan argumentasi logis dan hasil observasi secara terstruktur dan reflektif',
  'mengkreasi karya atau kesimpulan holistik berlandaskan etika, integritas, dan kecakapan hidup',
];

const buildDefaultTPConfig = (index1Based: number): TPConfig => ({
  code: `TP-${index1Based}`,
  description:
    BASE_DEFAULT_TP_DESCRIPTIONS[index1Based - 1] ||
    `menguasai dan mengaplikasikan tujuan pembelajaran ke-${index1Based} secara mandiri dan reflektif`,
  officialCode: `TP.${1110 + index1Based}`,
});

const normalizeTPConfigs = (configs: TPConfig[] | undefined, count: number): TPConfig[] => {
  const safeCount = Math.max(1, count);
  const existingList = Array.isArray(configs) ? configs : [];
  const byCode = new Map(existingList.map((t) => [t.code, t]));
  const result: TPConfig[] = [];
  for (let i = 1; i <= safeCount; i++) {
    const code = `TP-${i}`;
    const existing = byCode.get(code) || existingList[i - 1];
    if (existing) {
      result.push({
        ...existing,
        code,
        description: existing.description ?? buildDefaultTPConfig(i).description,
        officialCode: existing.officialCode || `TP.${1110 + i}`,
      });
    } else {
      result.push(buildDefaultTPConfig(i));
    }
  }
  existingList.forEach((t, idx) => {
    const numMatch = t.code?.match(/^TP-(\d+)$/i);
    const num = numMatch ? parseInt(numMatch[1], 10) : idx + 1;
    if (num > safeCount && !result.some((r) => r.code === t.code)) {
      result.push(t);
    }
  });
  return result;
};

// Dictionary for subject acronyms and synonyms to guarantee accurate matching
const SUBJECT_SYNONYMS: Record<string, string[]> = {
  'pendidikan agama islam': ['pai', 'agama islam', 'pabp islam', 'islam'],
  'pendidikan agama kristen': ['pak', 'pakr', 'agama kristen', 'kristen', 'protestan'],
  'pendidikan agama katolik': ['pkat', 'agama katolik', 'katolik'],
  'pendidikan pancasila': ['ppkn', 'pkn', 'pancasila', 'kewarganegaraan'],
  'bahasa indonesia': ['b. indonesia', 'b indonesia', 'bindo', 'bin', 'bahasa indonesia'],
  'bahasa inggris': ['b. inggris', 'b inggris', 'bing', 'bahasa inggris', 'english'],
  'matematika': ['mtk', 'matematika umum', 'matematika wajib', 'math'],
  'matematika tingkat lanjut': ['mtk lanjut', 'matematika peminatan', 'mtk peminatan'],
  'pendidikan jasmani olahraga dan kesehatan': ['pjok', 'penjas', 'penjasorkes', 'olahraga'],
  'sejarah': ['sej', 'sejarah indonesia', 'sejarah umum'],
  'sejarah tingkat lanjut': ['sejarah peminatan', 'sej lanjut'],
  'seni budaya': ['seni', 'sbk', 'seni rupa', 'seni musik', 'seni tari', 'seni teater'],
  'bimbingan konseling': ['bk', 'bimbingan dan konseling'],
  'informatika': ['tik', 'komputer', 'informatika'],
  'prakarya dan kewirausahaan': ['pkwu', 'prakarya', 'kewirausahaan'],
  'biologi': ['bio', 'biologi tingkat lanjut'],
  'fisika': ['fis', 'fisika tingkat lanjut'],
  'kimia': ['kim', 'kimia tingkat lanjut'],
  'ekonomi': ['eko', 'ekonomi tingkat lanjut'],
  'geografi': ['geo', 'geografi tingkat lanjut'],
  'sosiologi': ['sos', 'sosiologi tingkat lanjut'],
  'antropologi': ['antropologi'],
};

// Check if an assessment subject matches target subject name
function isSubjectMatch(assessmentSubject: string, targetSubject: string, assessmentTitle?: string): boolean {
  if (!assessmentSubject && !assessmentTitle) return false;
  const cTarget = cleanCanonical(targetSubject);
  const cAsm = cleanCanonical(assessmentSubject);
  const cTitle = cleanCanonical(assessmentTitle || '');

  // 1. Exact or mutual inclusion
  if (cAsm === cTarget || cAsm.includes(cTarget) || cTarget.includes(cAsm)) return true;
  if (cTitle.includes(cTarget)) return true;

  // 2. Synonyms lookup
  for (const [canonicalKey, synonyms] of Object.entries(SUBJECT_SYNONYMS)) {
    const cKey = cleanCanonical(canonicalKey);
    const isTargetThisKey = cTarget === cKey || cTarget.includes(cKey) || cKey.includes(cTarget);
    if (isTargetThisKey) {
      if (synonyms.some((syn) => {
        const cSyn = cleanCanonical(syn);
        return cAsm === cSyn || cAsm.includes(cSyn) || cTitle.includes(cSyn);
      })) {
        return true;
      }
    }
  }

  return false;
}

export interface RekapNilaiLegerModuleProps {
  initialTab?: 'tab1' | 'tab2' | 'tab_erapor' | 'tab3' | 'tab4';
  initialClass?: string;
  initialSubject?: string;
  showTabs?: boolean;
}

export const RekapNilaiLegerModule: React.FC<RekapNilaiLegerModuleProps> = ({
  initialTab = 'tab1',
  initialClass,
  initialSubject,
  showTabs = false,
}) => {
  const {
    state,
    currentUser,
    showToast,
    saveGradeRecapSheet,
    deleteGradeRecapSheet,
    deleteMultipleGradeRecapSheets,
    lockGradeRecapSheetFinal,
    unlockGradeRecapSheetAdmin,
    saveHistoricalLegerRecord,
    deleteHistoricalLegerRecord,
    updateSchoolInfo,
    setCurrentView,
    setSelectedModule,
    hydrationStatus,
  } = useApp();
  const school: SchoolInfo = state.schoolInfo || {};
  const isAdmin = Boolean(
    currentUser?.role === 'admin' ||
      currentUser?.role === 'operator' ||
      currentUser?.isAdmin ||
      currentUser?.roles?.includes('admin') ||
      currentUser?.roles?.includes('operator')
  );

  // Available classes & subjects
  const availableClasses = useMemo(() => {
    const classList = state.classes.map((c) => c.nama).sort();
    return classList.length > 0 ? classList : ['X.1', 'X.2', 'XI.1', 'XI.2', 'XII.1', 'XII.2'];
  }, [state.classes]);

  const availableSubjects = useMemo(() => {
    if (isAdmin) {
      return state.subjects.map((s) => s.nama).sort();
    }
    const teacherSubjs = currentUser?.mataPelajaran || [];
    if (teacherSubjs.length > 0) {
      return teacherSubjs.filter((s) => s !== 'Semua Mata Pelajaran').sort();
    }
    return state.subjects.map((s) => s.nama).sort();
  }, [state.subjects, currentUser, isAdmin]);

  // Global Filter States
  const [tahunAjaran, setTahunAjaran] = useState<string>(school.tahunAjaranAktif || '2025/2026');
  const [semester, setSemester] = useState<'Ganjil' | 'Genap'>(school.semesterAktif || 'Ganjil');
  const [selectedClass, setSelectedClass] = useState<string>(() => initialClass || availableClasses[0] || 'XII.1');
  const [selectedSubject, setSelectedSubject] = useState<string>(() => initialSubject || availableSubjects[0] || 'Pendidikan Agama Islam');
  const [activeTab, setActiveTab] = useState<'tab1' | 'tab2' | 'tab_erapor' | 'tab3' | 'tab4'>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');

  // States for Historical Leger Import, Permanent Lock, & Interactive PDF Preview
  const [isHistoricalImportOpen, setIsHistoricalImportOpen] = useState(false);
  const [isPermanentLockModalOpen, setIsPermanentLockModalOpen] = useState(false);
  const [isPDFPreviewModalOpen, setIsPDFPreviewModalOpen] = useState(false);
  const [pdfPreviewData, setPdfPreviewData] = useState<{
    title: string;
    subtitle?: string;
    blobUrl: string | null;
    fileName: string;
    doc: jsPDF | null;
  }>({
    title: '',
    subtitle: '',
    blobUrl: null,
    fileName: 'Dokumen_Rekap.pdf',
    doc: null,
  });

  // Tab 4 view switcher: 'active_class' or 'historical_leger'
  const [tab4ViewMode, setTab4ViewMode] = useState<'active_class' | 'historical_leger'>('active_class');
  const [selectedHistoricalId, setSelectedHistoricalId] = useState<string>('');

  // Penyanding Nilai (Guide Leger benchmarking) state
  const [selectedGuideLegerId, setSelectedGuideLegerId] = useState<string>('');
  const [showPenyandingTab4, setShowPenyandingTab4] = useState<boolean>(false);

  // Kelas X warning confirmation modal for Export when >3 students score 78/79
  const [pendingExportAction, setPendingExportAction] = useState<(() => Promise<void> | void) | null>(null);

  // Autosave tracking for draft (fast 350ms + unmount/visibility flush)
  const autosaveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const pendingAutosaveSheetRef = useRef<SubjectGradeRecapSheet | null>(null);
  const isDirtyLocalRef = useRef<boolean>(false);
  const prevSheetIdRef = useRef<string>('');
  const [isAutosaving, setIsAutosaving] = useState(false);
  const [lastAutosavedTime, setLastAutosavedTime] = useState<string>('');

  // Portal Absensi Breakdown Popover & Audit Banner states
  const [openAbsenPopoverId, setOpenAbsenPopoverId] = useState<string | null>(null);
  const [showAttendanceAuditDetails, setShowAttendanceAuditDetails] = useState<boolean>(false);

  // Sync props when parent updates
  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  const handleSwitchTab = (nextTab: 'tab1' | 'tab2' | 'tab_erapor' | 'tab3' | 'tab4') => {
    setActiveTab(nextTab);
    setSelectedModule('rekap-nilai');
    const viewMap: Record<'tab1' | 'tab2' | 'tab_erapor' | 'tab3' | 'tab4', string> = {
      tab1: 'rekap-nilai-leger',
      tab2: 'rekap-nilai-cp',
      tab3: 'rekap-nilai-olahranking',
      tab4: 'rekap-nilai-cetak',
      tab_erapor: 'rekap-nilai-erapor',
    };
    setCurrentView(viewMap[nextTab]);
  };

  useEffect(() => {
    if (initialClass) setSelectedClass(initialClass);
  }, [initialClass]);

  useEffect(() => {
    if (initialSubject) setSelectedSubject(initialSubject);
  }, [initialSubject]);

  // Auto-sync active tahun ajaran & semester when changed by Admin on any device
  useEffect(() => {
    if (school.tahunAjaranAktif) {
      setTahunAjaran(school.tahunAjaranAktif);
    }
    if (school.semesterAktif) {
      setSemester(school.semesterAktif);
    }
  }, [school.tahunAjaranAktif, school.semesterAktif]);

  // Admin: consume cross-class navigation target if opened from Dashboard or Admin Manager
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('simantri_rekap_target');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.tahunAjaran) setTahunAjaran(parsed.tahunAjaran);
        if (parsed.semester) setSemester(parsed.semester);
        if (parsed.kelas) setSelectedClass(parsed.kelas);
        if (parsed.mataPelajaran) setSelectedSubject(parsed.mataPelajaran);
        sessionStorage.removeItem('simantri_rekap_target');
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  // Admin Full Grade Management States
  const [adminOverrideEdit, setAdminOverrideEdit] = useState(false);
  const [isAdminDataManagerOpen, setIsAdminDataManagerOpen] = useState(false);
  const [adminMgrClass, setAdminMgrClass] = useState<string>('ALL');
  const [adminMgrSubject, setAdminMgrSubject] = useState<string>('ALL');
  const [adminMgrStatus, setAdminMgrStatus] = useState<'ALL' | 'DRAFT' | 'FINAL'>('ALL');
  const [adminMgrSearch, setAdminMgrSearch] = useState<string>('');
  const [adminMgrSelectedIds, setAdminMgrSelectedIds] = useState<string[]>([]);
  const [isAdminConfirmBusy, setIsAdminConfirmBusy] = useState(false);
  const [adminConfirmModal, setAdminConfirmModal] = useState<{
    title: string;
    subtitle?: string;
    message: string;
    confirmLabel: string;
    variant: 'danger' | 'warning';
    onConfirm: () => Promise<void> | void;
  } | null>(null);

  // e-Rapor Modal & Export Options State
  const [isERaporModalOpen, setIsERaporModalOpen] = useState(false);
  const [eRaporModalTab, setERaporModalTab] = useState<'export' | 'import'>('export');
  const [eRaporExportOption, setERaporExportOption] = useState<'standard' | 'blank_template' | 'visual_check'>('standard');
  const [isProcessingERapor, setIsProcessingERapor] = useState(false);
  const [isERaporTPManagerOpen, setIsERaporTPManagerOpen] = useState(false);
  const eRaporFileInputRef = useRef<HTMLInputElement>(null);

  // Capaian Kompetensi Style (Standar Kurikulum Merdeka, Deep Learning, Narasi)
  const [competencyStyle, setCompetencyStyle] = useState<CompetencyStyleType>('kurikulum_merdeka');

  // Lock status check
  const isLocked = Boolean(school.rekapNilaiLocked) && !isAdmin;

  // Derive class info and fase
  const classObj = useMemo(() => {
    return state.classes.find((c) => isClassMatch(c.nama, selectedClass));
  }, [state.classes, selectedClass]);

  const fase = useMemo(() => {
    const cUpper = selectedClass.toUpperCase();
    if (cUpper.startsWith('X.') || cUpper === 'X' || cUpper.startsWith('X-') || cUpper.startsWith('X ')) {
      return 'Fase E';
    }
    return 'Fase F';
  }, [selectedClass]);

  // Derive students in class with resilient matching
  const studentsInClass = useMemo(() => {
    return state.students
      .filter((s) => cleanCanonicalClass(s.kelas) === cleanCanonicalClass(selectedClass) || isClassMatch(s.kelas, selectedClass))
      .sort((a, b) => (a.noUrut || 0) - (b.noUrut || 0) || a.nama.localeCompare(b.nama));
  }, [state.students, selectedClass]);

  // Derive Teacher name for current subject & class
  const teacherForSubject = useMemo(() => {
    const sbj = state.subjects.find((s) => s.nama.toLowerCase().trim() === selectedSubject.toLowerCase().trim());
    if (sbj && sbj.guruAssignments && sbj.guruAssignments.length > 0) {
      const match = sbj.guruAssignments.find((ga) => (ga.kelasAjar || []).some((c) => isClassMatch(c, selectedClass)));
      if (match) {
        return { name: match.teacherName, nip: match.nip || '' };
      }
    }
    if (currentUser?.mataPelajaran?.includes(selectedSubject)) {
      return { name: currentUser.nama, nip: currentUser.nip || '' };
    }
    return { name: currentUser?.nama || 'Guru Mata Pelajaran', nip: currentUser?.nip || '' };
  }, [state.subjects, selectedSubject, selectedClass, currentUser]);

  // Generate unique sheet ID
  const sheetId = useMemo(() => {
    return `${tahunAjaran}_${semester}_${selectedClass}_${selectedSubject}`.replace(/[^a-zA-Z0-9_]/g, '_');
  }, [tahunAjaran, semester, selectedClass, selectedSubject]);

  useEffect(() => {
    setOpenAbsenPopoverId(null);
  }, [sheetId, activeTab]);

  // Default TP Configurations (TP 1 to TP 6 base, expandable without limit)
  const defaultTPConfigs: TPConfig[] = useMemo(
    () => Array.from({ length: 6 }, (_, idx) => buildDefaultTPConfig(idx + 1)),
    []
  );

  // Sheet State (Local Sheet State with auto sync from/to AppState)
  const [sheet, setSheet] = useState<SubjectGradeRecapSheet>(() => {
    const existing = state.gradeRecapSheets?.find((s) => s.id === sheetId);
    if (existing) return existing;

    return {
      id: sheetId,
      tahunAjaran,
      semester,
      kelas: selectedClass,
      fase,
      mataPelajaran: selectedSubject,
      guruName: teacherForSubject.name,
      guruNip: teacherForSubject.nip,
      kktp: school.kktpDefault || 78,
      materiText: 'PEMBELAJARAN MENDALAM & PENALARAN KRITIS',
      capaianPembelajaranText: `Peserta didik mampu memahami, menganalisis, dan merefleksikan konsep mendalam pada mata pelajaran ${selectedSubject} secara berkesadaran dan kontekstual.`,
      weightTPPercent: 50,
      weightSemesterPercent: 30,
      weightAbsenPercent: 20,
      totalAbsenPertemuan: 0,
      attendanceSyncConfig: {
        autoSyncEnabled: true,
        sourceMode: 'auto',
        dispensasiWeight: 1,
        terlambatWeight: 1,
        sakitWeight: 0,
        izinWeight: 0,
        isTotalAbsenManual: false,
      },
      useKatrol: true,
      katrolKkm: school.kktpDefault || 78,
      katrolNilaiHarapan: 90,
      weightPTSPercent: 50,
      weightPASPercent: 50,
      activeTPCount: 6,
      tanggalCetak: 'Desember 2026',
      tpConfigs: defaultTPConfigs,
      studentRecords: studentsInClass.map((st) => ({
        studentId: st.id,
        studentName: st.nama,
        kelas: st.kelas,
        nisn: st.nisn,
        nis: st.nis || st.examParticipantNumber || '',
        tpScores: { 'TP-1': null, 'TP-2': null, 'TP-3': null, 'TP-4': null, 'TP-5': null, 'TP-6': null },
        tpAchievements: { 'TP-1': null, 'TP-2': null, 'TP-3': null, 'TP-4': null, 'TP-5': null, 'TP-6': null },
        ptsScore: null,
        pasScore: null,
        absenCount: 0,
        nilaiDeal: null,
      })),
      updatedAt: new Date().toISOString(),
    };
  });

  const sheetRef = useRef<SubjectGradeRecapSheet>(sheet);
  sheetRef.current = sheet;

  // Re-sync sheet state when filter parameters, hydration, or gradeRecapSheets change
  useEffect(() => {
    const isSwitchingSheet = prevSheetIdRef.current !== '' && prevSheetIdRef.current !== sheetId;
    if (isSwitchingSheet) {
      if (pendingAutosaveSheetRef.current && hydrationStatus.isHydrated) {
        const pendingOld = pendingAutosaveSheetRef.current;
        pendingAutosaveSheetRef.current = null;
        if (autosaveTimerRef.current) {
          clearTimeout(autosaveTimerRef.current);
          autosaveTimerRef.current = null;
        }
        void saveGradeRecapSheet(
          {
            ...pendingOld,
            statusLock: pendingOld.isFinalLocked ? 'FINAL' : 'DRAFT',
            isDraftSaved: true,
            lastAutosavedAt: new Date().toISOString(),
            updatedAtMs: Date.now(),
          },
          true
        );
      }
      isDirtyLocalRef.current = false;
    }
    prevSheetIdRef.current = sheetId;

    const existing = state.gradeRecapSheets?.find((s) => s.id === sheetId);
    if (!hydrationStatus.isHydrated && !existing) {
      return;
    }

    if (existing) {
      const existingMs =
        typeof existing.updatedAtMs === 'number' && existing.updatedAtMs > 0
          ? existing.updatedAtMs
          : Date.parse(existing.updatedAt || '') || Date.now();
      const baseSheet: SubjectGradeRecapSheet =
        !isSwitchingSheet && isDirtyLocalRef.current && sheetRef.current?.id === sheetId
          ? mergeEntityFieldLevelLWW(sheetRef.current, existing, existingMs, existing._lastTxId || '')
          : existing;

      const recMap = new Map((baseSheet.studentRecords || []).map((r) => [r.studentId, r]));
      const updatedRecords = studentsInClass.map((st) => {
        if (recMap.has(st.id)) {
          const rec = recMap.get(st.id)!;
          return {
            ...rec,
            studentName: st.nama,
            kelas: st.kelas,
            nisn: st.nisn || rec.nisn,
            nis: st.nis || st.examParticipantNumber || rec.nis || '',
          };
        }
        return {
          studentId: st.id,
          studentName: st.nama,
          kelas: st.kelas,
          nisn: st.nisn,
          nis: st.nis || st.examParticipantNumber || '',
          tpScores: { 'TP-1': null, 'TP-2': null, 'TP-3': null, 'TP-4': null, 'TP-5': null, 'TP-6': null },
          tpAchievements: { 'TP-1': null, 'TP-2': null, 'TP-3': null, 'TP-4': null, 'TP-5': null, 'TP-6': null },
          ptsScore: null,
          pasScore: null,
          absenCount: 0,
          nilaiDeal: null,
        };
      });

      const resolvedCount = Math.max(1, baseSheet.activeTPCount || 6);
      const nextSheet: SubjectGradeRecapSheet = {
        ...baseSheet,
        activeTPCount: resolvedCount,
        tpConfigs: normalizeTPConfigs(baseSheet.tpConfigs, resolvedCount),
        tanggalCetak: baseSheet.tanggalCetak || 'Desember 2026',
        studentRecords: updatedRecords,
        guruName: teacherForSubject.name,
        guruNip: teacherForSubject.nip,
      };
      sheetRef.current = nextSheet;
      setSheet(nextSheet);
    } else if (hydrationStatus.isHydrated) {
      const freshSheet: SubjectGradeRecapSheet = {
        id: sheetId,
        tahunAjaran,
        semester,
        kelas: selectedClass,
        fase,
        mataPelajaran: selectedSubject,
        guruName: teacherForSubject.name,
        guruNip: teacherForSubject.nip,
        kktp: school.kktpDefault || 78,
        materiText: 'PEMBELAJARAN MENDALAM & PENALARAN KRITIS',
        capaianPembelajaranText: `Peserta didik mampu memahami, menganalisis, dan merefleksikan konsep mendalam pada mata pelajaran ${selectedSubject} secara berkesadaran dan kontekstual.`,
        weightTPPercent: 50,
        weightSemesterPercent: 30,
        weightAbsenPercent: 20,
        totalAbsenPertemuan: 0,
        attendanceSyncConfig: {
          autoSyncEnabled: true,
          sourceMode: 'auto',
          dispensasiWeight: 1,
          terlambatWeight: 1,
          sakitWeight: 0,
          izinWeight: 0,
          isTotalAbsenManual: false,
        },
        useKatrol: true,
        katrolKkm: school.kktpDefault || 78,
        katrolNilaiHarapan: 90,
        weightPTSPercent: 50,
        weightPASPercent: 50,
        activeTPCount: 6,
        tanggalCetak: 'Desember 2026',
        tpConfigs: defaultTPConfigs,
        studentRecords: studentsInClass.map((st) => ({
          studentId: st.id,
          studentName: st.nama,
          kelas: st.kelas,
          nisn: st.nisn,
          nis: st.nis || st.examParticipantNumber || '',
          tpScores: { 'TP-1': null, 'TP-2': null, 'TP-3': null, 'TP-4': null, 'TP-5': null, 'TP-6': null },
          tpAchievements: { 'TP-1': null, 'TP-2': null, 'TP-3': null, 'TP-4': null, 'TP-5': null, 'TP-6': null },
          ptsScore: null,
          pasScore: null,
          absenCount: 0,
          nilaiDeal: null,
        })),
        updatedAt: new Date().toISOString(),
        updatedAtMs: Date.now(),
      };
      sheetRef.current = freshSheet;
      setSheet(freshSheet);
    }
  }, [
    sheetId,
    tahunAjaran,
    semester,
    selectedClass,
    selectedSubject,
    studentsInClass,
    teacherForSubject,
    school.kktpDefault,
    fase,
    defaultTPConfigs,
    state.gradeRecapSheets,
    hydrationStatus.isHydrated,
    saveGradeRecapSheet,
  ]);

  // Modal States
  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const [isWeightModalOpen, setIsWeightModalOpen] = useState(false);
  const [isManualBatchModalOpen, setIsManualBatchModalOpen] = useState(false);
  const [selectedAssessmentForSync, setSelectedAssessmentForSync] = useState<string>('');
  const [syncTargetColumn, setSyncTargetColumn] = useState<string>('TP-1');
  const [syncModeTab, setSyncModeTab] = useState<'auto_all' | 'single_custom' | 'excel_paste'>('auto_all');

  // Manual Batch Input state
  const [batchTargetCol, setBatchTargetCol] = useState<string>('TP-1');
  const [batchScoreVal, setBatchScoreVal] = useState<number>(75);
  const [pasteExcelText, setPasteExcelText] = useState<string>('');
  const [pasteTargetCol, setPasteTargetCol] = useState<string>('TP-1');

  // Active TP columns array based on activeTPCount (>= 1, unlimited)
  const activeTPCount = Math.max(1, sheet.activeTPCount || 6);
  const activeTPKeys = useMemo(() => {
    return Array.from({ length: activeTPCount }, (_, i) => `TP-${i + 1}`);
  }, [activeTPCount]);
  const normalizedActiveTPConfigs = useMemo(() => {
    return normalizeTPConfigs(sheet.tpConfigs, activeTPCount).slice(0, activeTPCount);
  }, [sheet.tpConfigs, activeTPCount]);

  useEffect(() => {
    const isValidCol = (col: string) => col === 'PTS' || col === 'PAS' || activeTPKeys.includes(col);
    if (!isValidCol(syncTargetColumn)) setSyncTargetColumn('TP-1');
    if (!isValidCol(batchTargetCol)) setBatchTargetCol('TP-1');
    if (!isValidCol(pasteTargetCol)) setPasteTargetCol('TP-1');
  }, [activeTPKeys, syncTargetColumn, batchTargetCol, pasteTargetCol]);

  // Lock status helpers (Admin Override allows direct editing even on FINAL sheets)
  const isSheetFinalLocked = Boolean(sheet.isFinalLocked);
  const isLockedOrFinal = isLocked || (isSheetFinalLocked && !(isAdmin && adminOverrideEdit));

  // Real-time Portal Absensi Sync Computation (Single Source of Truth)
  const portalAttendanceSync = useMemo(() => {
    const roster = (sheet.studentRecords || []).map((r) => ({
      studentId: r.studentId,
      studentName: r.studentName,
      nisn: r.nisn,
      nis: r.nis,
    }));
    return computeClassSubjectAttendanceSync({
      tahunAjaran,
      semester,
      kelas: selectedClass,
      mataPelajaran: selectedSubject,
      roster,
      jurnalMengajar: state.jurnalMengajar,
      absensiMapelDetails: state.absensiMapelDetails,
      dailyAttendances: state.dailyAttendances,
      syncConfig: sheet.attendanceSyncConfig,
      manualTotalPertemuanOverride: sheet.totalAbsenPertemuan,
    });
  }, [
    sheet.studentRecords,
    sheet.attendanceSyncConfig,
    sheet.totalAbsenPertemuan,
    tahunAjaran,
    semester,
    selectedClass,
    selectedSubject,
    state.jurnalMengajar,
    state.absensiMapelDetails,
    state.dailyAttendances,
  ]);

  const isAutoAbsenEnabled = sheet.attendanceSyncConfig?.autoSyncEnabled !== false;
  const isTotalAbsenManual = Boolean(sheet.attendanceSyncConfig?.isTotalAbsenManual);
  const hasAnyManualAbsenOverride = useMemo(
    () => isTotalAbsenManual || (sheet.studentRecords || []).some((r) => Boolean(r.manualFlags?.['ABSEN'])),
    [isTotalAbsenManual, sheet.studentRecords]
  );

  // Single source of truth sheet calculation (50% NRH + 30% NRS + 20% Absen + Katrol + Nilai Deal + Kelas X validation)
  const sheetCalc = useMemo(() => calculateGradeRecapSheetMetrics(sheet), [sheet]);

  // Active Guide Leger for Penyanding Nilai (auto-matches class if not manually chosen)
  const activeGuideLeger = useMemo(() => {
    const legers = state.historicalLegers || [];
    if (legers.length === 0) return null;
    if (selectedGuideLegerId === 'NONE') return null;
    if (selectedGuideLegerId) {
      return legers.find((l) => l.id === selectedGuideLegerId) || null;
    }
    // Auto-select matching class guide leger if available
    return (
      legers.find(
        (l) =>
          (l.targetKelas && isClassMatch(l.targetKelas, selectedClass)) ||
          isClassMatch(l.kelasAsal, selectedClass)
      ) || null
    );
  }, [state.historicalLegers, selectedGuideLegerId, selectedClass]);

  const activeGuideSubjectKey = useMemo(() => {
    if (!activeGuideLeger) return null;
    return findMatchingGuideSubjectKey(selectedSubject, activeGuideLeger.subjectsDetected);
  }, [activeGuideLeger, selectedSubject]);

  // Real-time edge-triggered Kelas X validation toast (nilai 78 / 79 > 3)
  const prevKelasXExceedRef = useRef<{ sheetId: string; count: number; exceeded: boolean }>({
    sheetId: '',
    count: 0,
    exceeded: false,
  });

  useEffect(() => {
    const val = sheetCalc.kelasXValidation;
    const prev = prevKelasXExceedRef.current;

    if (prev.sheetId !== sheet.id) {
      prevKelasXExceedRef.current = {
        sheetId: sheet.id,
        count: val.count78And79,
        exceeded: val.isExceeded,
      };
      if (val.isExceeded) {
        showToast(
          'Peringatan Nilai Kelas X (78/79 > 3)',
          `Terdapat ${val.count78And79} siswa bernilai 78 atau 79 di kelas ${sheet.kelas} (batas maksimal 3 siswa).`,
          'warning'
        );
      }
      return;
    }

    if (val.isExceeded && (!prev.exceeded || val.count78And79 > prev.count)) {
      showToast(
        'Batas Nilai 78/79 Kelas X Terlampaui',
        `Saat ini ${val.count78And79} siswa bernilai 78/79 (kelebihan ${val.excessCount} siswa). Sesuaikan NILAI DEAL atau parameter Katrol.`,
        'warning'
      );
    }

    prevKelasXExceedRef.current = {
      sheetId: sheet.id,
      count: val.count78And79,
      exceeded: val.isExceeded,
    };
  }, [sheet.id, sheet.kelas, sheetCalc.kelasXValidation, showToast]);

  // Unified Helper wrapper reading directly from sheetCalc
  const calculateStudentAverages = useCallback(
    (record: StudentGradeRecord) => {
      const row = sheetCalc.byStudentId.get(record.studentId);
      if (!row) {
        return {
          nrh: null,
          nrsTP: null,
          nrs: null,
          nrsSemester: null,
          absenCount: null,
          nilaiAbsen: null,
          na: null,
          nar: null,
          nilaiDeal: null,
          nilaiFinal: null,
          maxTPCode: '-',
          minTPCode: '-',
          isKelasX78Or79: false,
        };
      }
      return {
        nrh: row.nrh,
        nrsTP: row.nrh,
        nrs: row.nrs,
        nrsSemester: row.nrs,
        absenCount: row.absenCount,
        nilaiAbsen: row.nilaiAbsen,
        na: row.na,
        nar: row.nar,
        nilaiDeal: row.nilaiDeal,
        nilaiFinal: row.nilaiFinal,
        maxTPCode: row.maxTPCode,
        minTPCode: row.minTPCode,
        isKelasX78Or79: row.isKelasX78Or79,
      };
    },
    [sheetCalc]
  );

  // Generator Capaian Kompetensi Otomatis (Kurikulum Merdeka & Pembelajaran Mendalam)
  const generateCompetencyText = useCallback(
    (record: StudentGradeRecord, style: CompetencyStyleType = competencyStyle) => {
      return buildCompetencyDescription({
        record,
        calcRow: sheetCalc.byStudentId.get(record.studentId),
        tpConfigs: normalizedActiveTPConfigs,
        mataPelajaran: sheet.mataPelajaran,
        kktp: sheet.kktp,
        style,
      });
    },
    [sheetCalc, normalizedActiveTPConfigs, sheet.mataPelajaran, sheet.kktp, competencyStyle]
  );

  // E-Rapor SMA Validation & Checkbox Management (uses nilaiFinal = NILAI DEAL or NAR)
  const getStudentERaporValidation = useCallback(
    (record: StudentGradeRecord) => {
      const { nilaiFinal } = calculateStudentAverages(record);
      const nilai = nilaiFinal ?? 0;
      const countT = activeTPKeys.filter((k) => record.tpAchievements?.[k] === 'T').length;
      const countR = activeTPKeys.filter((k) => record.tpAchievements?.[k] === 'R').length;

      if (nilaiFinal === null) {
        return { isValid: false, reason: 'Nilai Rapor belum terisi' };
      }

      if (nilai === 100) {
        if (countR > 0) {
          return { isValid: false, reason: 'Nilai Rapor = 100 tidak boleh ada TP Perlu Peningkatan (R)' };
        }
        if (countT === 0) {
          return { isValid: false, reason: 'Nilai Rapor = 100 minimal pilih 1 TP Sangat Optimal (T)' };
        }
        return { isValid: true, reason: 'Valid' };
      } else {
        if (countR === 0) {
          return { isValid: false, reason: 'Nilai < 100 wajib ada minimal 1 TP Perlu Peningkatan (R)' };
        }
        if (countT === 0) {
          return { isValid: false, reason: 'Wajib ada minimal 1 TP Sangat Optimal (T)' };
        }
        return { isValid: true, reason: 'Valid' };
      }
    },
    [activeTPKeys, calculateStudentAverages]
  );

  // Sheet Summary Metrics for Audit & Locking Modal
  const sheetMetrics = useMemo(() => {
    let filledCount = 0;
    let scoresSum = 0;
    let highestScore = 0;
    let lowestScore = 100;
    const totalStudents = sheet.studentRecords?.length || 0;

    sheet.studentRecords?.forEach((r) => {
      const finalVal = calculateStudentAverages(r).nilaiFinal;
      if (typeof finalVal === 'number' && !isNaN(finalVal)) {
        filledCount++;
        scoresSum += finalVal;
        if (finalVal > highestScore) highestScore = finalVal;
        if (finalVal < lowestScore) lowestScore = finalVal;
      }
    });

    const avgScore = filledCount > 0 ? scoresSum / filledCount : 0;
    if (filledCount === 0) lowestScore = 0;

    return { totalStudents, filledCount, avgScore, highestScore, lowestScore };
  }, [sheet.studentRecords, calculateStudentAverages]);

  // Debounced Autosave for Draft Status (350ms fast local persistence + flush on hide/unmount)
  const triggerDebouncedAutosave = useCallback(
    (updatedSheet: SubjectGradeRecapSheet) => {
      if (!hydrationStatus.isHydrated) return;
      if (updatedSheet.isFinalLocked && !(isAdmin && adminOverrideEdit)) return;
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
      }
      pendingAutosaveSheetRef.current = updatedSheet;
      isDirtyLocalRef.current = true;
      setIsAutosaving(true);
      autosaveTimerRef.current = setTimeout(async () => {
        const toSave = pendingAutosaveSheetRef.current || updatedSheet;
        pendingAutosaveSheetRef.current = null;
        try {
          const nowMs = Date.now();
          const draftSheet: SubjectGradeRecapSheet = {
            ...toSave,
            statusLock: toSave.isFinalLocked ? 'FINAL' : 'DRAFT',
            isDraftSaved: true,
            lastAutosavedAt: new Date(nowMs).toISOString(),
            updatedAtMs: Math.max(Number(toSave.updatedAtMs) || 0, nowMs),
          };
          await saveGradeRecapSheet(draftSheet, true);
          isDirtyLocalRef.current = false;
          setLastAutosavedTime(new Date().toLocaleTimeString('id-ID'));
        } finally {
          setIsAutosaving(false);
        }
      }, 350);
    },
    [hydrationStatus.isHydrated, saveGradeRecapSheet, isAdmin, adminOverrideEdit]
  );

  // Flush pending Rekap Nilai edits immediately on tab hide, pagehide, or component unmount
  useEffect(() => {
    const flushPendingSheet = () => {
      if (!hydrationStatus.isHydrated) return;
      const pending = pendingAutosaveSheetRef.current;
      if (!pending) return;
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      pendingAutosaveSheetRef.current = null;
      const nowMs = Date.now();
      void saveGradeRecapSheet(
        {
          ...pending,
          statusLock: pending.isFinalLocked ? 'FINAL' : 'DRAFT',
          isDraftSaved: true,
          lastAutosavedAt: new Date(nowMs).toISOString(),
          updatedAtMs: Math.max(Number(pending.updatedAtMs) || 0, nowMs),
        },
        true
      ).finally(() => {
        isDirtyLocalRef.current = false;
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingSheet();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', flushPendingSheet);
    window.addEventListener('beforeunload', flushPendingSheet);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushPendingSheet);
      window.removeEventListener('beforeunload', flushPendingSheet);
      flushPendingSheet();
    };
  }, [hydrationStatus.isHydrated, saveGradeRecapSheet]);

  // Manual Draft Save Button Handler (or Admin Override Save)
  const handleSaveDraftManual = async () => {
    if (isSheetFinalLocked && !(isAdmin && adminOverrideEdit)) {
      showToast('Sudah Final', 'Lembar nilai telah berstatus final dan terkunci permanen.', 'info');
      return;
    }
    const draftSheet: SubjectGradeRecapSheet = {
      ...sheet,
      statusLock: sheet.isFinalLocked ? 'FINAL' : 'DRAFT',
      isDraftSaved: true,
      lastAutosavedAt: new Date().toISOString(),
    };
    setSheet(draftSheet);
    await saveGradeRecapSheet(draftSheet, false);
    setLastAutosavedTime(new Date().toLocaleTimeString('id-ID'));
  };

  // Confirm Permanent Lock Handler
  const handleConfirmPermanentLock = async (note?: string): Promise<boolean> => {
    const success = await lockGradeRecapSheetFinal(sheet.id, note);
    if (success) {
      setSheet((prev) => ({
        ...prev,
        isFinalLocked: true,
        statusLock: 'FINAL',
        finalizedAt: new Date().toISOString(),
        finalizedBy: currentUser?.nama || 'Guru Pengampu',
        finalizedNote: note || '',
      }));
    }
    return success;
  };

  // Unlock Admin Override Handler (In-App Modal, no window.confirm)
  const handleUnlockAdmin = () => {
    if (!isAdmin) {
      showToast('Akses Ditolak', 'Hanya administrator yang dapat membuka kunci permanen.', 'error');
      return;
    }
    setAdminConfirmModal({
      title: 'Buka Kunci Permanen (FINAL -> DRAFT)?',
      subtitle: `${sheet.mataPelajaran} · Kelas ${sheet.kelas} (${sheet.semester} ${sheet.tahunAjaran})`,
      message:
        'Status lembar nilai akan dikembalikan menjadi DRAFT sehingga dapat diedit kembali oleh Guru Pengampu maupun Administrator.',
      confirmLabel: 'Ya, Buka Kunci ke DRAFT',
      variant: 'warning',
      onConfirm: async () => {
        const success = await unlockGradeRecapSheetAdmin(sheet.id);
        if (success) {
          setSheet((prev) => ({
            ...prev,
            isFinalLocked: false,
            statusLock: 'DRAFT',
          }));
          setAdminOverrideEdit(false);
        }
      },
    });
  };

  // Helper: Clear / Reset a single student's grade record on a sheet
  const buildClearedStudentGradeRecord = (r: StudentGradeRecord, tpCount: number): StudentGradeRecord => {
    const emptyTP: Record<string, number | null> = {};
    const emptyAch: Record<string, 'T' | 'R' | null> = {};
    for (let i = 1; i <= Math.max(6, tpCount); i++) {
      emptyTP[`TP-${i}`] = null;
      emptyAch[`TP-${i}`] = null;
    }
    return {
      ...r,
      tpScores: emptyTP,
      tpAchievements: emptyAch,
      ptsScore: null,
      pasScore: null,
      absenCount: 0,
      nilaiDeal: null,
      manualCompetencyDesc: undefined,
      syncSources: undefined,
      manualFlags: undefined,
    };
  };

  // Admin: Reset/Delete single student grade row on current sheet
  const handleAdminResetStudentRow = (studentId: string, studentName: string) => {
    if (!isAdmin) return;
    setAdminConfirmModal({
      title: 'Hapus / Kosongkan Nilai Siswa Ini?',
      subtitle: `${studentName} · ${sheet.mataPelajaran} (${sheet.kelas})`,
      message:
        'Seluruh nilai TP, PTS, PAS, Nilai Deal, Kehadiran manual, serta deskripsi capaian untuk siswa ini pada mata pelajaran aktif akan dikosongkan dan langsung disimpan.',
      confirmLabel: 'Ya, Hapus Nilai Siswa',
      variant: 'danger',
      onConfirm: async () => {
        const updatedRecords = sheet.studentRecords.map((rec) =>
          rec.studentId === studentId ? buildClearedStudentGradeRecord(rec, activeTPCount) : rec
        );
        const updatedSheet: SubjectGradeRecapSheet = {
          ...sheet,
          studentRecords: updatedRecords,
          updatedAt: new Date().toISOString(),
        };
        setSheet(updatedSheet);
        await saveGradeRecapSheet(updatedSheet);
        showToast('Nilai Siswa Dihapus', `Nilai ${studentName} pada ${sheet.mataPelajaran} telah dikosongkan.`, 'info');
      },
    });
  };

  // Admin: Clear all subject scores for a student across ALL saved sheets of selectedClass
  const handleAdminDeleteStudentInClassLeger = (studentId: string, studentName: string) => {
    if (!isAdmin) return;
    const classSheets = (state.gradeRecapSheets || []).filter(
      (s) =>
        isClassMatch(s.kelas, selectedClass) &&
        s.tahunAjaran === tahunAjaran &&
        s.semester === semester &&
        s.studentRecords.some((r) => r.studentId === studentId)
    );
    if (classSheets.length === 0) {
      showToast('Tidak Ada Data Tersimpan', `Belum ada nilai tersimpan untuk ${studentName} di kelas ${selectedClass}.`, 'info');
      return;
    }
    setAdminConfirmModal({
      title: 'Hapus Semua Nilai Leger Siswa Ini?',
      subtitle: `${studentName} · Kelas ${selectedClass} (${classSheets.length} Mapel)`,
      message: `Seluruh nilai pada ${classSheets.length} mata pelajaran tersimpan di kelas ${selectedClass} (${semester} ${tahunAjaran}) untuk siswa ${studentName} akan dikosongkan.`,
      confirmLabel: 'Ya, Hapus Nilai di Leger',
      variant: 'danger',
      onConfirm: async () => {
        for (const cs of classSheets) {
          const updated: SubjectGradeRecapSheet = {
            ...cs,
            studentRecords: cs.studentRecords.map((rec) =>
              rec.studentId === studentId ? buildClearedStudentGradeRecord(rec, cs.activeTPCount || 6) : rec
            ),
            updatedAt: new Date().toISOString(),
          };
          await saveGradeRecapSheet(updated, true);
        }
        showToast(
          'Nilai Leger Siswa Dihapus',
          `Nilai ${studentName} di ${classSheets.length} mapel kelas ${selectedClass} berhasil dikosongkan.`,
          'info'
        );
      },
    });
  };

  // Admin Manager: filtered sheets across ALL classes & subjects
  const allGradeSheetsSorted = useMemo(() => {
    return [...(state.gradeRecapSheets || [])].sort((a, b) => {
      const clsCmp = (a.kelas || '').localeCompare(b.kelas || '');
      if (clsCmp !== 0) return clsCmp;
      return (a.mataPelajaran || '').localeCompare(b.mataPelajaran || '');
    });
  }, [state.gradeRecapSheets]);

  const adminFilteredSheets = useMemo(() => {
    const q = adminMgrSearch.toLowerCase().trim();
    return allGradeSheetsSorted.filter((s) => {
      if (adminMgrClass !== 'ALL' && !isClassMatch(s.kelas, adminMgrClass)) return false;
      if (adminMgrSubject !== 'ALL' && s.mataPelajaran !== adminMgrSubject) return false;
      if (adminMgrStatus === 'FINAL' && !s.isFinalLocked) return false;
      if (adminMgrStatus === 'DRAFT' && s.isFinalLocked) return false;
      if (q) {
        const hay = `${s.kelas} ${s.mataPelajaran} ${s.guruName || ''} ${s.tahunAjaran} ${s.semester}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allGradeSheetsSorted, adminMgrClass, adminMgrSubject, adminMgrStatus, adminMgrSearch]);

  const adminManagerStats = useMemo(() => {
    let finalCount = 0;
    let draftCount = 0;
    let totalFilledEntries = 0;
    allGradeSheetsSorted.forEach((s) => {
      if (s.isFinalLocked) finalCount++;
      else draftCount++;
      const calc = calculateGradeRecapSheetMetrics(s);
      s.studentRecords.forEach((r) => {
        if (calc.byStudentId.get(r.studentId)?.nilaiFinal !== null) {
          totalFilledEntries++;
        }
      });
    });
    return {
      totalSheets: allGradeSheetsSorted.length,
      finalCount,
      draftCount,
      totalFilledEntries,
    };
  }, [allGradeSheetsSorted]);

  // Download Leger Excel Template Handler
  const handleDownloadLegerTemplate = () => {
    try {
      downloadLegerExcelTemplate({
        school,
        className: selectedClass,
        fase,
        tahunAjaran,
        semester,
        students: studentsInClass,
        subjects: state.subjects,
      });
      showToast('Format Leger Terunduh', `Format template Excel Leger kelas ${selectedClass} siap diisi.`, 'success');
    } catch (err: any) {
      showToast('Gagal Mengunduh Format', err?.message || 'Terjadi kesalahan.', 'error');
    }
  };

  // Helper: confirm before export if Kelas X (78/79 > 3) rule is exceeded
  const runWithKelasXExportGuard = useCallback(
    async (action: () => Promise<void> | void) => {
      if (sheetCalc.kelasXValidation.isExceeded) {
        setPendingExportAction(() => action);
        return;
      }
      await action();
    },
    [sheetCalc.kelasXValidation.isExceeded]
  );

  // PDF Preview & Download Handlers (Strictly bound to activeTab & dynamic naming)
  // Tab 1: Rekapan Nilai Raport
  const handleOpenTab1Preview = async () => {
    try {
      showToast('Menyiapkan Pratinjau', 'Sedang merender lembar PDF Rekapan Nilai Raport...', 'info');
      const { doc, blobUrl } = await generateTab1NilaiRaportPDF(sheet, school);
      const fileName = buildDynamicExportFileName({
        jenisDokumen: 'Rekapan_Nilai_Raport',
        kelas: sheet.kelas,
        mapel: sheet.mataPelajaran,
        semester: sheet.semester,
        tahunAjaran: sheet.tahunAjaran,
        ext: 'pdf',
      });
      setPdfPreviewData({
        title: `Rekapan Nilai Raport - ${sheet.mataPelajaran} (${sheet.kelas})`,
        subtitle: `Tahun Pelajaran ${sheet.tahunAjaran} Semester ${sheet.semester}`,
        blobUrl,
        fileName,
        doc,
      });
      setIsPDFPreviewModalOpen(true);
    } catch (e: any) {
      showToast('Gagal Render PDF', e?.message || 'Terjadi kendala saat merender PDF.', 'error');
    }
  };

  const handleDownloadTab1PDF = () =>
    runWithKelasXExportGuard(async () => {
      const { doc } = await generateTab1NilaiRaportPDF(sheet, school);
      const fileName = buildDynamicExportFileName({
        jenisDokumen: 'Rekapan_Nilai_Raport',
        kelas: sheet.kelas,
        mapel: sheet.mataPelajaran,
        semester: sheet.semester,
        tahunAjaran: sheet.tahunAjaran,
        ext: 'pdf',
      });
      doc.save(fileName);
      showToast('PDF Diunduh', `Dokumen ${fileName} berhasil diunduh.`, 'success');
    });

  // Tab 2: Penilaian Pengetahuan & Capaian Kompetensi
  const handleOpenTab2Preview = async () => {
    try {
      showToast('Menyiapkan Pratinjau', 'Sedang merender lembar Capaian Kompetensi...', 'info');
      const { doc, blobUrl } = await generateTab2PengetahuanCompetencyPDF(sheet, school, competencyStyle);
      const fileName = buildDynamicExportFileName({
        jenisDokumen: 'Penilaian_Pengetahuan_CP',
        kelas: sheet.kelas,
        mapel: sheet.mataPelajaran,
        semester: sheet.semester,
        tahunAjaran: sheet.tahunAjaran,
        ext: 'pdf',
      });
      setPdfPreviewData({
        title: `Capaian Kompetensi - ${sheet.mataPelajaran} (${sheet.kelas})`,
        subtitle: `Kurikulum Merdeka & Pembelajaran Mendalam`,
        blobUrl,
        fileName,
        doc,
      });
      setIsPDFPreviewModalOpen(true);
    } catch (e: any) {
      showToast('Gagal Render PDF', e?.message || 'Terjadi kendala saat merender PDF.', 'error');
    }
  };

  const handleDownloadTab2PDF = () =>
    runWithKelasXExportGuard(async () => {
      const { doc } = await generateTab2PengetahuanCompetencyPDF(sheet, school, competencyStyle);
      const fileName = buildDynamicExportFileName({
        jenisDokumen: 'Penilaian_Pengetahuan_CP',
        kelas: sheet.kelas,
        mapel: sheet.mataPelajaran,
        semester: sheet.semester,
        tahunAjaran: sheet.tahunAjaran,
        ext: 'pdf',
      });
      doc.save(fileName);
      showToast('PDF Diunduh', `Dokumen ${fileName} berhasil diunduh.`, 'success');
    });

  // Tab 3: Final Nilai Raport (Portrait A4 — 100% bound to Tab 3 Preview)
  const handleOpenTab3Preview = async () => {
    try {
      showToast('Menyiapkan Pratinjau', 'Sedang merender Final Nilai Raport (Portrait A4)...', 'info');
      const { doc, blobUrl } = await generateTab3FinalNilaiRaportPDF(sheet, school, competencyStyle);
      const fileName = buildDynamicExportFileName({
        jenisDokumen: 'Final_Nilai_Raport',
        kelas: sheet.kelas,
        mapel: sheet.mataPelajaran,
        semester: sheet.semester,
        tahunAjaran: sheet.tahunAjaran,
        ext: 'pdf',
      });
      setPdfPreviewData({
        title: `Final Nilai Raport PAS - ${sheet.mataPelajaran} (${sheet.kelas})`,
        subtitle: `Format Portrait A4 — Semester ${sheet.semester} T.P ${sheet.tahunAjaran}`,
        blobUrl,
        fileName,
        doc,
      });
      setIsPDFPreviewModalOpen(true);
    } catch (e: any) {
      showToast('Gagal Render PDF', e?.message || 'Terjadi kendala saat merender PDF.', 'error');
    }
  };

  const handleDownloadTab3PDF = () =>
    runWithKelasXExportGuard(async () => {
      const { doc } = await generateTab3FinalNilaiRaportPDF(sheet, school, competencyStyle);
      const fileName = buildDynamicExportFileName({
        jenisDokumen: 'Final_Nilai_Raport',
        kelas: sheet.kelas,
        mapel: sheet.mataPelajaran,
        semester: sheet.semester,
        tahunAjaran: sheet.tahunAjaran,
        ext: 'pdf',
      });
      doc.save(fileName);
      showToast('PDF Diunduh', `Dokumen ${fileName} (Portrait A4) berhasil diunduh.`, 'success');
    });

  // Tab e-Rapor
  const handleOpenTabERaporPreview = async () => {
    try {
      showToast('Menyiapkan Pratinjau', 'Sedang merender lembar Validasi e-Rapor...', 'info');
      const { doc, blobUrl } = await generateTabERaporValidasiPDF(sheet, school);
      const fileName = buildDynamicExportFileName({
        jenisDokumen: 'Validasi_eRapor',
        kelas: sheet.kelas,
        mapel: sheet.mataPelajaran,
        semester: sheet.semester,
        tahunAjaran: sheet.tahunAjaran,
        ext: 'pdf',
      });
      setPdfPreviewData({
        title: `Lembar Validasi Format e-Rapor SMA - ${sheet.mataPelajaran} (${sheet.kelas})`,
        subtitle: `Direktorat SMA Kemendikdasmen`,
        blobUrl,
        fileName,
        doc,
      });
      setIsPDFPreviewModalOpen(true);
    } catch (e: any) {
      showToast('Gagal Render PDF', e?.message || 'Terjadi kendala saat merender PDF.', 'error');
    }
  };

  const handleDownloadTabERaporPDF = async () => {
    const { doc } = await generateTabERaporValidasiPDF(sheet, school);
    const fileName = buildDynamicExportFileName({
      jenisDokumen: 'Validasi_eRapor',
      kelas: sheet.kelas,
      mapel: sheet.mataPelajaran,
      semester: sheet.semester,
      tahunAjaran: sheet.tahunAjaran,
      ext: 'pdf',
    });
    doc.save(fileName);
    showToast('PDF Diunduh', `Dokumen ${fileName} berhasil diunduh.`, 'success');
  };

  // Tab 4: Leger Kelas
  const resolvedWaliKelasNip = useMemo(() => {
    const wkName = classObj?.waliKelas || teacherForSubject.name;
    const found = state.teachers.find((t) => cleanCanonical(t.nama) === cleanCanonical(wkName || ''));
    return found?.nip || '';
  }, [state.teachers, classObj?.waliKelas, teacherForSubject.name]);

  const handleOpenTab4LegerPreview = async () => {
    try {
      showToast('Menyiapkan Pratinjau', 'Sedang merender Leger Nilai Kompilasi...', 'info');
      const { doc, blobUrl } = await generateTab4LegerKelasPDF(
        legerData,
        school,
        selectedClass,
        tahunAjaran,
        semester,
        fase,
        classObj?.waliKelas,
        resolvedWaliKelasNip
      );
      const fileName = buildDynamicExportFileName({
        jenisDokumen: 'Leger_Kelas',
        kelas: selectedClass,
        semester,
        tahunAjaran,
        ext: 'pdf',
      });
      setPdfPreviewData({
        title: `Leger Rekapitulasi Nilai Siswa Kelas ${selectedClass}`,
        subtitle: `Kompilasi Seluruh Mata Pelajaran - TP ${tahunAjaran} Semester ${semester}`,
        blobUrl,
        fileName,
        doc,
      });
      setIsPDFPreviewModalOpen(true);
    } catch (e: any) {
      showToast('Gagal Render PDF', e?.message || 'Terjadi kendala saat merender PDF.', 'error');
    }
  };

  const handleDownloadTab4LegerPDF = async () => {
    const { doc } = await generateTab4LegerKelasPDF(
      legerData,
      school,
      selectedClass,
      tahunAjaran,
      semester,
      fase,
      classObj?.waliKelas,
      resolvedWaliKelasNip
    );
    const fileName = buildDynamicExportFileName({
      jenisDokumen: 'Leger_Kelas',
      kelas: selectedClass,
      semester,
      tahunAjaran,
      ext: 'pdf',
    });
    doc.save(fileName);
    showToast('PDF Diunduh', `Dokumen ${fileName} berhasil diunduh.`, 'success');
  };

  // Historical Leger Handlers
  const handleOpenHistoricalLegerPreview = async (record: HistoricalLegerImportRecord) => {
    try {
      showToast('Menyiapkan Pratinjau', 'Sedang merender Leger Panduan / Historis...', 'info');
      const { doc, blobUrl } = await generateHistoricalLegerPDF(record, school);
      const fileName = buildDynamicExportFileName({
        jenisDokumen: 'Leger_Panduan',
        kelas: record.kelasAsal,
        semester: record.semesterAsal,
        tahunAjaran: record.tahunAjaranAsal,
        ext: 'pdf',
      });
      setPdfPreviewData({
        title: record.title,
        subtitle: `File Asal: ${record.sourceFileName} | Diimpor: ${new Date(record.importedAt).toLocaleDateString('id-ID')}`,
        blobUrl,
        fileName,
        doc,
      });
      setIsPDFPreviewModalOpen(true);
    } catch (e: any) {
      showToast('Gagal Render PDF', e?.message || 'Terjadi kendala saat merender PDF.', 'error');
    }
  };

  const handleDownloadHistoricalLegerPDF = async (record: HistoricalLegerImportRecord) => {
    const { doc } = await generateHistoricalLegerPDF(record, school);
    const fileName = buildDynamicExportFileName({
      jenisDokumen: 'Leger_Panduan',
      kelas: record.kelasAsal,
      semester: record.semesterAsal,
      tahunAjaran: record.tahunAjaranAsal,
      ext: 'pdf',
    });
    doc.save(fileName);
    showToast('PDF Diunduh', `Dokumen ${fileName} berhasil diunduh.`, 'success');
  };

  // Adjust active TP count (+ / -) — unlimited for all subject teachers, admin & operator
  const handleAddTP = () => {
    if (isLockedOrFinal) {
      showToast('Akses Terkunci', isSheetFinalLocked ? 'Nilai telah berstatus FINAL permanen.' : 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }
    const nextCount = activeTPCount + 1;
    const updated = {
      ...sheet,
      activeTPCount: nextCount,
      tpConfigs: normalizeTPConfigs(sheet.tpConfigs, nextCount),
      updatedAt: new Date().toISOString(),
    };
    setSheet(updated);
    saveGradeRecapSheet(updated);
    showToast('TP Ditambahkan', `Kolom TP ${nextCount} kini aktif.`, 'success');
  };

  const handleRemoveTP = () => {
    if (isLockedOrFinal) {
      showToast('Akses Terkunci', isSheetFinalLocked ? 'Nilai telah berstatus FINAL permanen.' : 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }
    if (activeTPCount <= 1) {
      showToast('Batas Minimal', 'Jumlah Tujuan Pembelajaran (TP) minimal adalah 1 kolom.', 'info');
      return;
    }
    const nextCount = activeTPCount - 1;
    const updated = {
      ...sheet,
      activeTPCount: nextCount,
      tpConfigs: normalizeTPConfigs(sheet.tpConfigs, nextCount),
      updatedAt: new Date().toISOString(),
    };
    setSheet(updated);
    saveGradeRecapSheet(updated);
    showToast('TP Dikurangi', `Kolom TP ${activeTPCount} dinonaktifkan.`, 'info');
  };

  const handleUpdateActiveTPCount = (count: number) => {
    if (isLockedOrFinal) {
      showToast('Akses Terkunci', isSheetFinalLocked ? 'Nilai telah berstatus FINAL permanen.' : 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }
    const safeCount = Math.max(1, Math.floor(Number(count) || 1));
    const updated = {
      ...sheet,
      activeTPCount: safeCount,
      tpConfigs: normalizeTPConfigs(sheet.tpConfigs, safeCount),
      updatedAt: new Date().toISOString(),
    };
    setSheet(updated);
    saveGradeRecapSheet(updated);
    showToast('Jumlah TP Diperbarui', `Jumlah Tujuan Pembelajaran diatur menjadi ${safeCount} TP.`, 'success');
  };

  // Matching Assessments in system for the selected class and subject
  const matchingAssessments = useMemo(() => {
    return state.assessments.filter((a) => {
      if (!a) return false;
      const classMatches = isClassMatch(a.kelas, selectedClass);
      const subjectMatches = isSubjectMatch(a.mataPelajaran, selectedSubject, a.judul);
      return classMatches && subjectMatches;
    });
  }, [state.assessments, selectedClass, selectedSubject]);

  // Helper find submission for a student
  const findStudentSubmission = useCallback((asm: Assessment | undefined, record: StudentGradeRecord) => {
    if (!asm || !asm.submissions || asm.submissions.length === 0) return null;
    const recIdClean = cleanCanonical(record.studentId);
    const recNameClean = cleanCanonical(record.studentName);
    const studentObj = state.students.find((st) => st.id === record.studentId);
    const recNisnDigits = (studentObj?.nisn || '').replace(/\D/g, '');

    return asm.submissions.find((s) => {
      if (!s) return false;
      if (s.studentId && cleanCanonical(s.studentId) === recIdClean) return true;
      if (recNisnDigits && s.nisn && s.nisn.replace(/\D/g, '') === recNisnDigits) return true;
      const sNameClean = cleanCanonical(s.studentName || s.namaSiswa || '');
      if (sNameClean && recNameClean && (sNameClean === recNameClean || sNameClean.includes(recNameClean) || recNameClean.includes(sNameClean))) {
        return true;
      }
      return false;
    });
  }, [state.students]);

  // 1. SMART AUTO-SYNC ALL ASSESSMENTS (TARIK OTOMATIS SELURUH ASESMEN)
  const handleRunSmartAutoSyncAll = () => {
    if (isLocked) {
      showToast('Akses Terkunci', 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }

    if (matchingAssessments.length === 0) {
      showToast(
        'Tidak Ada Asesmen Cocok',
        `Tidak ditemukan paket asesmen SiMantri untuk mata pelajaran ${selectedSubject} di kelas ${selectedClass}. Anda dapat menggunakan mode "Pemetaan Khusus Satuan" atau "Input Manual".`,
        'warning'
      );
      return;
    }

    let syncedStudentsCount = 0;
    const mappedLogs: string[] = [];

    // Separate matching assessments into ASTS, ASAS, and TP
    const astsAsm = matchingAssessments.find((a) => {
      const jClean = cleanCanonical(a.judul);
      return a.jenis === 'ASTS' || jClean.includes('asts') || jClean.includes('pts') || jClean.includes('tengah');
    });

    const asasAsm = matchingAssessments.find((a) => {
      const jClean = cleanCanonical(a.judul);
      return a.jenis === 'ASAS' || jClean.includes('asas') || jClean.includes('pas') || jClean.includes('akhir');
    });

    const tpAssessments = matchingAssessments.filter(
      (a) => a.id !== astsAsm?.id && a.id !== asasAsm?.id
    );

    const updatedRecords = sheet.studentRecords.map((record) => {
      let isRecordUpdated = false;
      let newPts = record.ptsScore;
      let newPas = record.pasScore;
      const newTpScores = { ...record.tpScores };
      const newSyncSources: Record<string, string> = { ...(record.syncSources || {}) };
      const newManualFlags: Record<string, boolean> = { ...(record.manualFlags || {}) };

      // 1. Sync PTS (ASTS)
      if (astsAsm) {
        const sub = findStudentSubmission(astsAsm, record);
        const scoreVal = sub && typeof sub.nilaiAkhir === 'number' ? sub.nilaiAkhir : sub && typeof sub.nilaiMurni === 'number' ? sub.nilaiMurni : null;
        if (scoreVal !== null) {
          newPts = Math.round(scoreVal);
          newSyncSources['PTS'] = astsAsm.judul;
          delete newManualFlags['PTS'];
          isRecordUpdated = true;
        }
      }

      // 2. Sync PAS (ASAS)
      if (asasAsm) {
        const sub = findStudentSubmission(asasAsm, record);
        const scoreVal = sub && typeof sub.nilaiAkhir === 'number' ? sub.nilaiAkhir : sub && typeof sub.nilaiMurni === 'number' ? sub.nilaiMurni : null;
        if (scoreVal !== null) {
          newPas = Math.round(scoreVal);
          newSyncSources['PAS'] = asasAsm.judul;
          delete newManualFlags['PAS'];
          isRecordUpdated = true;
        }
      }

      // 3. Sync TP 1 to activeTPCount
      tpAssessments.forEach((tpAsm, idx) => {
        if (idx < activeTPCount) {
          const tpKey = `TP-${idx + 1}`;
          const sub = findStudentSubmission(tpAsm, record);
          const scoreVal = sub && typeof sub.nilaiAkhir === 'number' ? sub.nilaiAkhir : sub && typeof sub.nilaiMurni === 'number' ? sub.nilaiMurni : null;
          if (scoreVal !== null) {
            newTpScores[tpKey] = Math.round(scoreVal);
            newSyncSources[tpKey] = tpAsm.judul;
            delete newManualFlags[tpKey];
            isRecordUpdated = true;
          }
        }
      });

      if (isRecordUpdated) syncedStudentsCount++;
      return {
        ...record,
        ptsScore: newPts,
        pasScore: newPas,
        tpScores: newTpScores,
        syncSources: newSyncSources,
        manualFlags: newManualFlags,
      };
    });

    if (astsAsm) mappedLogs.push(`ASTS -> PTS (${astsAsm.judul})`);
    if (asasAsm) mappedLogs.push(`ASAS -> PAS (${asasAsm.judul})`);
    tpAssessments.forEach((tpAsm, idx) => {
      if (idx < activeTPCount) mappedLogs.push(`Asesmen ${idx + 1} -> TP-${idx + 1} (${tpAsm.judul})`);
    });

    const updatedSheet = { ...sheet, studentRecords: updatedRecords, updatedAt: new Date().toISOString() };
    setSheet(updatedSheet);
    saveGradeRecapSheet(updatedSheet);
    setIsSyncModalOpen(false);

    showToast(
      'Sinkronisasi Otomatis Sukses!',
      `Berhasil menarik nilai untuk ${syncedStudentsCount} siswa dari ${mappedLogs.length} paket asesmen SiMantri.`,
      'success'
    );
  };

  // 2. SINGLE ASSESSMENT SYNC HANDLER (PEMETAAN KHUSUS SATUAN)
  const handleRunSingleSync = () => {
    if (isLocked) {
      showToast('Akses Terkunci', 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }
    if (!selectedAssessmentForSync) {
      showToast('Pilih Asesmen', 'Silakan pilih salah satu asesmen SiMantri untuk ditarik nilainya.', 'warning');
      return;
    }

    const asm = state.assessments.find((a) => a.id === selectedAssessmentForSync);
    if (!asm || !asm.submissions || asm.submissions.length === 0) {
      showToast('Data Asesmen Kosong', 'Asesmen yang dipilih belum memiliki hasil pengerjaan siswa.', 'error');
      return;
    }

    let updatedCount = 0;
    const updatedRecords = sheet.studentRecords.map((record) => {
      const sub = findStudentSubmission(asm, record);
      const scoreVal = sub && typeof sub.nilaiAkhir === 'number' ? sub.nilaiAkhir : sub && typeof sub.nilaiMurni === 'number' ? sub.nilaiMurni : null;

      if (scoreVal !== null) {
        updatedCount++;
        const val = Math.round(scoreVal);
        const newSyncSources = { ...(record.syncSources || {}), [syncTargetColumn]: asm.judul };
        const newManualFlags = { ...(record.manualFlags || {}) };
        delete newManualFlags[syncTargetColumn];

        if (syncTargetColumn === 'PTS') {
          return { ...record, ptsScore: val, syncSources: newSyncSources, manualFlags: newManualFlags };
        } else if (syncTargetColumn === 'PAS') {
          return { ...record, pasScore: val, syncSources: newSyncSources, manualFlags: newManualFlags };
        } else {
          return {
            ...record,
            tpScores: {
              ...record.tpScores,
              [syncTargetColumn]: val,
            },
            syncSources: newSyncSources,
            manualFlags: newManualFlags,
          };
        }
      }
      return record;
    });

    const updatedSheet = { ...sheet, studentRecords: updatedRecords, updatedAt: new Date().toISOString() };
    setSheet(updatedSheet);
    saveGradeRecapSheet(updatedSheet);
    setIsSyncModalOpen(false);
    showToast(
      'Sinkronisasi Berhasil',
      `Berhasil menarik ${updatedCount} nilai dari asesmen "${asm.judul}" ke kolom ${syncTargetColumn}.`,
      'success'
    );
  };

  // 3. INLINE GRADE ENTRY HANDLER (MANUAL INPUT: TP1..N, PTS, PAS, ABSEN, DEAL)
  const handleScoreChange = (studentId: string, field: string, value: string) => {
    if (isLockedOrFinal) {
      showToast(
        'Akses Terkunci',
        isSheetFinalLocked
          ? 'Lembar nilai ini berstatus FINAL. Admin dapat mengaktifkan Edit Langsung (Override) atau Buka Kunci.'
          : 'Pengisian nilai sedang dikunci oleh Administrator.',
        'warning'
      );
      return;
    }

    const totalPertemuan = sheetCalc.totalAbsenPertemuan;
    const maxAbsenInput = totalPertemuan > 0 ? totalPertemuan : 100;
    const numVal = parseSafeGradeInput(value, {
      min: 0,
      max: field === 'ABSEN' ? maxAbsenInput : 100,
      round: field === 'DEAL',
    });

    // Never coerce partial/NaN/invalid text into 0
    if (numVal === undefined) {
      return;
    }

    const nowMs = Date.now();
    const updatedRecords = sheet.studentRecords.map((r) => {
      if (r.studentId !== studentId) return r;
      const newManualFlags = { ...(r.manualFlags || {}), [field]: true };
      const prevFts = { ...(r._fieldTimestamps || {}) };

      if (field === 'PTS') {
        prevFts.ptsScore = nowMs;
        return { ...r, ptsScore: numVal, manualFlags: newManualFlags, updatedAtMs: nowMs, _fieldTimestamps: prevFts };
      } else if (field === 'PAS') {
        prevFts.pasScore = nowMs;
        return { ...r, pasScore: numVal, manualFlags: newManualFlags, updatedAtMs: nowMs, _fieldTimestamps: prevFts };
      } else if (field === 'ABSEN') {
        prevFts.absenCount = nowMs;
        return { ...r, absenCount: numVal, manualFlags: newManualFlags, updatedAtMs: nowMs, _fieldTimestamps: prevFts };
      } else if (field === 'DEAL') {
        prevFts.nilaiDeal = nowMs;
        return { ...r, nilaiDeal: numVal, manualFlags: newManualFlags, updatedAtMs: nowMs, _fieldTimestamps: prevFts };
      } else if (field.startsWith('TP-') || field.startsWith('TP')) {
        const key = field.startsWith('TP-') ? field : `TP-${field.replace('TP', '').trim()}`;
        prevFts[`tpScores.${key}`] = nowMs;
        return {
          ...r,
          tpScores: {
            ...r.tpScores,
            [key]: numVal,
          },
          manualFlags: { ...newManualFlags, [key]: true },
          updatedAtMs: nowMs,
          _fieldTimestamps: prevFts,
        };
      }
      return r;
    });

    const updatedSheet: SubjectGradeRecapSheet = {
      ...sheet,
      studentRecords: updatedRecords,
      updatedAt: new Date(nowMs).toISOString(),
      updatedAtMs: nowMs,
    };
    sheetRef.current = updatedSheet;
    setSheet(updatedSheet);
    triggerDebouncedAutosave(updatedSheet);
  };

  // Automatic real-time synchronization effect from Portal Absensi -> Rekap Nilai (W9 & Kolom O)
  useEffect(() => {
    if (!hydrationStatus.isHydrated) return;
    if (isSheetFinalLocked || isLocked) return;
    if (sheet.attendanceSyncConfig?.autoSyncEnabled === false) return;
    if (!sheet.studentRecords || sheet.studentRecords.length === 0) return;

    const targetTotalPertemuan = sheet.attendanceSyncConfig?.isTotalAbsenManual
      ? sheet.totalAbsenPertemuan ?? portalAttendanceSync.totalSessions
      : portalAttendanceSync.totalSessions;

    const { updatedRecords, changed } = applyPortalAttendanceSyncToRecords({
      records: sheet.studentRecords,
      syncResult: portalAttendanceSync,
      forceOverrideManual: false,
    });

    const totalChanged = sheet.totalAbsenPertemuan !== targetTotalPertemuan;
    const metaChanged =
      sheet.attendanceSyncConfig?.totalSessionsFromPortal !== portalAttendanceSync.totalSessions ||
      sheet.attendanceSyncConfig?.resolvedSourceUsed !== portalAttendanceSync.resolvedSourceUsed;

    if (!changed && !totalChanged && !metaChanged) return;

    const nextConfig: AttendanceSyncConfig = {
      ...(sheet.attendanceSyncConfig || {
        autoSyncEnabled: true,
        sourceMode: 'auto',
        dispensasiWeight: 1,
        terlambatWeight: 1,
        sakitWeight: 0,
        izinWeight: 0,
        isTotalAbsenManual: false,
      }),
      totalSessionsFromPortal: portalAttendanceSync.totalSessions,
      resolvedSourceUsed: portalAttendanceSync.resolvedSourceUsed,
      lastSyncedAt: portalAttendanceSync.syncedAt,
    };

    const nowMs = Date.now();
    const updatedSheet: SubjectGradeRecapSheet = {
      ...sheet,
      totalAbsenPertemuan: targetTotalPertemuan,
      attendanceSyncConfig: nextConfig,
      studentRecords: updatedRecords,
      updatedAt: new Date(nowMs).toISOString(),
      updatedAtMs: nowMs,
    };

    sheetRef.current = updatedSheet;
    setSheet(updatedSheet);
    triggerDebouncedAutosave(updatedSheet);
  }, [
    hydrationStatus.isHydrated,
    portalAttendanceSync,
    isSheetFinalLocked,
    isLocked,
    sheet,
    triggerDebouncedAutosave,
  ]);

  // Manual Force Sync ("Sinkronkan Sekarang")
  const handleForceSyncPortalAttendance = (resetAllManual = false) => {
    if (isLockedOrFinal) return;
    const freshSync = computeClassSubjectAttendanceSync({
      tahunAjaran,
      semester,
      kelas: selectedClass,
      mataPelajaran: selectedSubject,
      roster: (sheet.studentRecords || []).map((r) => ({
        studentId: r.studentId,
        studentName: r.studentName,
        nisn: r.nisn,
        nis: r.nis,
      })),
      jurnalMengajar: state.jurnalMengajar,
      absensiMapelDetails: state.absensiMapelDetails,
      dailyAttendances: state.dailyAttendances,
      syncConfig: {
        ...(sheet.attendanceSyncConfig || {}),
        autoSyncEnabled: true,
        isTotalAbsenManual: resetAllManual ? false : sheet.attendanceSyncConfig?.isTotalAbsenManual,
      },
      manualTotalPertemuanOverride: resetAllManual ? undefined : sheet.totalAbsenPertemuan,
    });

    const nextTotal =
      !resetAllManual && sheet.attendanceSyncConfig?.isTotalAbsenManual
        ? sheet.totalAbsenPertemuan ?? freshSync.totalSessions
        : freshSync.totalSessions;

    const { updatedRecords, updatedCount } = applyPortalAttendanceSyncToRecords({
      records: sheet.studentRecords,
      syncResult: freshSync,
      forceOverrideManual: resetAllManual,
    });

    const nextConfig: AttendanceSyncConfig = {
      ...(sheet.attendanceSyncConfig || {
        sourceMode: 'auto',
        dispensasiWeight: 1,
        terlambatWeight: 1,
        sakitWeight: 0,
        izinWeight: 0,
      }),
      autoSyncEnabled: true,
      isTotalAbsenManual: resetAllManual ? false : Boolean(sheet.attendanceSyncConfig?.isTotalAbsenManual),
      totalSessionsFromPortal: freshSync.totalSessions,
      resolvedSourceUsed: freshSync.resolvedSourceUsed,
      lastSyncedAt: freshSync.syncedAt,
    };

    const updatedSheet: SubjectGradeRecapSheet = {
      ...sheet,
      totalAbsenPertemuan: nextTotal,
      attendanceSyncConfig: nextConfig,
      studentRecords: updatedRecords,
      updatedAt: new Date().toISOString(),
    };

    setSheet(updatedSheet);
    saveGradeRecapSheet(updatedSheet);

    const sourceLabel =
      freshSync.resolvedSourceUsed === 'jurnal_mapel'
        ? 'Jurnal Absensi Mapel'
        : freshSync.resolvedSourceUsed === 'daily_class'
        ? 'Absensi Harian Kelas'
        : 'Portal Absensi';

    if (freshSync.totalSessions === 0) {
      showToast(
        'Belum Ada Sesi di Portal Absensi',
        `Belum ditemukan pertemuan tercatat untuk ${selectedSubject} kelas ${selectedClass} pada semester ${semester}. Total pertemuan (W9) diset 0 secara aman.`,
        'info'
      );
      return;
    }

    const unmatchedNote =
      freshSync.unmatchedPortalStudents.length > 0
        ? ` (${freshSync.unmatchedPortalStudents.length} entri portal tidak cocok dengan daftar siswa kelas)`
        : '';

    showToast(
      resetAllManual ? 'Direset ke Data Portal' : 'Sinkronisasi Absensi Selesai',
      `${freshSync.matchedStudentsCount} dari ${sheet.studentRecords.length} siswa tersinkronisasi (${updatedCount} diperbarui) dari ${freshSync.totalSessions} sesi ${sourceLabel}${unmatchedNote}.`,
      'success'
    );
  };

  // Controlled override helpers per row & W9
  const handleEnableStudentAbsenManual = (studentId: string) => {
    if (isLockedOrFinal) return;
    const updatedRecords = sheet.studentRecords.map((r) =>
      r.studentId === studentId
        ? { ...r, manualFlags: { ...(r.manualFlags || {}), ABSEN: true } }
        : r
    );
    const updatedSheet = { ...sheet, studentRecords: updatedRecords, updatedAt: new Date().toISOString() };
    setSheet(updatedSheet);
    setOpenAbsenPopoverId(null);
    triggerDebouncedAutosave(updatedSheet);
  };

  const handleResetStudentAbsenToPortal = (studentId: string) => {
    if (isLockedOrFinal) return;
    const breakdown = portalAttendanceSync.byStudentId.get(studentId);
    const syncedVal = breakdown ? breakdown.weightedPresence : 0;
    const sourceTag =
      portalAttendanceSync.resolvedSourceUsed === 'jurnal_mapel'
        ? `Portal Jurnal Mapel (${portalAttendanceSync.totalSessions} sesi)`
        : portalAttendanceSync.resolvedSourceUsed === 'daily_class'
        ? `Portal Absensi Harian (${portalAttendanceSync.totalSessions} hari)`
        : 'Portal Absensi (Belum Ada Sesi)';

    const updatedRecords = sheet.studentRecords.map((r) => {
      if (r.studentId !== studentId) return r;
      return {
        ...r,
        absenCount: syncedVal,
        ...(breakdown ? { attendanceBreakdown: breakdown } : {}),
        manualFlags: { ...(r.manualFlags || {}), ABSEN: false },
        syncSources: { ...(r.syncSources || {}), ABSEN: sourceTag },
      };
    });
    const updatedSheet = { ...sheet, studentRecords: updatedRecords, updatedAt: new Date().toISOString() };
    setSheet(updatedSheet);
    setOpenAbsenPopoverId(null);
    saveGradeRecapSheet(updatedSheet);
    showToast('Dikembalikan ke Data Portal', 'Jumlah kehadiran siswa kembali tersinkronisasi otomatis dari Portal Absensi.', 'success');
  };

  const handleUpdateAttendanceSyncConfig = (patch: Partial<AttendanceSyncConfig>, persistImmediately = false) => {
    if (isLockedOrFinal) return;
    const prevCfg = sheet.attendanceSyncConfig || {
      autoSyncEnabled: true,
      sourceMode: 'auto',
      dispensasiWeight: 1,
      terlambatWeight: 1,
      sakitWeight: 0,
      izinWeight: 0,
      isTotalAbsenManual: false,
    };
    const nextCfg: AttendanceSyncConfig = { ...prevCfg, ...patch };
    const updatedSheet: SubjectGradeRecapSheet = {
      ...sheet,
      attendanceSyncConfig: nextCfg,
      updatedAt: new Date().toISOString(),
    };
    setSheet(updatedSheet);
    if (persistImmediately) {
      saveGradeRecapSheet(updatedSheet);
    } else {
      triggerDebouncedAutosave(updatedSheet);
    }
  };

  const handlePullAbsenFromSiMantri = () => handleForceSyncPortalAttendance(false);

  const handleFillFullAbsen = () => {
    if (isLockedOrFinal) return;
    const totalPertemuan = Math.max(1, sheetCalc.totalAbsenPertemuan || 8);
    const updatedRecords = sheet.studentRecords.map((r) => ({
      ...r,
      absenCount: totalPertemuan,
      manualFlags: { ...(r.manualFlags || {}), ABSEN: true },
    }));
    const updatedSheet = { ...sheet, studentRecords: updatedRecords, updatedAt: new Date().toISOString() };
    setSheet(updatedSheet);
    saveGradeRecapSheet(updatedSheet);
    showToast('Kehadiran Diisi Penuh (Manual)', `Jumlah Absen seluruh siswa diisi ${totalPertemuan}/${totalPertemuan} pertemuan (status Manual).`, 'success');
  };

  // Keyboard navigation for spreadsheet cell inputs (Excel feel)
  const handleCellKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, rowIdx: number, colKey: string) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter') {
      e.preventDefault();
      const nextRow = rowIdx + 1;
      const nextInput = document.querySelector<HTMLInputElement>(`input[data-row="${nextRow}"][data-col="${colKey}"]`);
      if (nextInput) {
        nextInput.focus();
        nextInput.select();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevRow = rowIdx - 1;
      const prevInput = document.querySelector<HTMLInputElement>(`input[data-row="${prevRow}"][data-col="${colKey}"]`);
      if (prevInput) {
        prevInput.focus();
        prevInput.select();
      }
    }
  };

  // 4. MANUAL BATCH TOOLS: ISI NILAI SERAGAM & SALIN DARI EXCEL
  const handleApplyBatchScore = () => {
    if (isLocked) {
      showToast('Akses Terkunci', 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }

    const parsed = parseSafeGradeInput(batchScoreVal, { min: 0, max: 100 });
    if (parsed === undefined || parsed === null) {
      showToast('Nilai Tidak Valid', 'Masukkan nilai angka antara 0 sampai 100.', 'warning');
      return;
    }
    const val = parsed;
    const nowMs = Date.now();
    const updatedRecords = sheet.studentRecords.map((r) => {
      const newManualFlags = { ...(r.manualFlags || {}), [batchTargetCol]: true };
      const prevFts = { ...(r._fieldTimestamps || {}) };
      if (batchTargetCol === 'PTS') {
        prevFts.ptsScore = nowMs;
        return { ...r, ptsScore: val, manualFlags: newManualFlags, updatedAtMs: nowMs, _fieldTimestamps: prevFts };
      } else if (batchTargetCol === 'PAS') {
        prevFts.pasScore = nowMs;
        return { ...r, pasScore: val, manualFlags: newManualFlags, updatedAtMs: nowMs, _fieldTimestamps: prevFts };
      } else {
        prevFts[`tpScores.${batchTargetCol}`] = nowMs;
        return {
          ...r,
          tpScores: {
            ...r.tpScores,
            [batchTargetCol]: val,
          },
          manualFlags: newManualFlags,
          updatedAtMs: nowMs,
          _fieldTimestamps: prevFts,
        };
      }
    });

    const updatedSheet: SubjectGradeRecapSheet = {
      ...sheet,
      studentRecords: updatedRecords,
      updatedAt: new Date(nowMs).toISOString(),
      updatedAtMs: nowMs,
    };
    sheetRef.current = updatedSheet;
    setSheet(updatedSheet);
    isDirtyLocalRef.current = false;
    saveGradeRecapSheet(updatedSheet);
    setIsManualBatchModalOpen(false);
    showToast('Isi Nilai Seragam Sukses', `Kolom ${batchTargetCol} berhasil diisi dengan nilai ${val} untuk seluruh siswa.`, 'success');
  };

  // Paste Column Values from Excel/Sheets
  const handleApplyPasteFromExcel = () => {
    if (isLocked) {
      showToast('Akses Terkunci', 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }
    if (!pasteExcelText.trim()) {
      showToast('Data Kosong', 'Silakan tempel teks baris nilai dari Excel terlebih dahulu.', 'warning');
      return;
    }

    // Split text by lines and tabs
    const lines = pasteExcelText
      .split(/[\r\n]+/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    const parsedScores = lines.map((line) => {
      const firstNum = line.split(/[\t,; ]+/).find((p) => !isNaN(Number(p.replace(',', '.'))) && p.trim() !== '');
      if (firstNum !== undefined) {
        const parsed = parseSafeGradeInput(firstNum, { min: 0, max: 100 });
        return parsed === undefined ? null : parsed;
      }
      return null;
    });

    let assignedCount = 0;
    const nowMs = Date.now();
    const updatedRecords = sheet.studentRecords.map((r, idx) => {
      const val = parsedScores[idx];
      if (val !== undefined && val !== null) {
        assignedCount++;
        const newManualFlags = { ...(r.manualFlags || {}), [pasteTargetCol]: true };
        const prevFts = { ...(r._fieldTimestamps || {}) };
        if (pasteTargetCol === 'PTS') {
          prevFts.ptsScore = nowMs;
          return { ...r, ptsScore: val, manualFlags: newManualFlags, updatedAtMs: nowMs, _fieldTimestamps: prevFts };
        } else if (pasteTargetCol === 'PAS') {
          prevFts.pasScore = nowMs;
          return { ...r, pasScore: val, manualFlags: newManualFlags, updatedAtMs: nowMs, _fieldTimestamps: prevFts };
        } else {
          prevFts[`tpScores.${pasteTargetCol}`] = nowMs;
          return {
            ...r,
            tpScores: {
              ...r.tpScores,
              [pasteTargetCol]: val,
            },
            manualFlags: newManualFlags,
            updatedAtMs: nowMs,
            _fieldTimestamps: prevFts,
          };
        }
      }
      return r;
    });

    const updatedSheet: SubjectGradeRecapSheet = {
      ...sheet,
      studentRecords: updatedRecords,
      updatedAt: new Date(nowMs).toISOString(),
      updatedAtMs: nowMs,
    };
    sheetRef.current = updatedSheet;
    setSheet(updatedSheet);
    isDirtyLocalRef.current = false;
    saveGradeRecapSheet(updatedSheet);
    setPasteExcelText('');
    setIsManualBatchModalOpen(false);
    showToast(
      'Tempel Excel Berhasil',
      `Berhasil mengisi ${assignedCount} nilai siswa ke kolom ${pasteTargetCol} dari clipboard Excel.`,
      'success'
    );
  };

  const handleClearColumnScore = (colKey: string) => {
    if (isLocked) {
      showToast('Akses Terkunci', 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }

    const nowMs = Date.now();
    const updatedRecords = sheet.studentRecords.map((r) => {
      const newSyncSources = { ...(r.syncSources || {}) };
      const newManualFlags = { ...(r.manualFlags || {}) };
      const prevFts = { ...(r._fieldTimestamps || {}) };
      delete newSyncSources[colKey];
      delete newManualFlags[colKey];

      if (colKey === 'PTS') {
        prevFts.ptsScore = nowMs;
        return { ...r, ptsScore: null, syncSources: newSyncSources, manualFlags: newManualFlags, updatedAtMs: nowMs, _fieldTimestamps: prevFts };
      } else if (colKey === 'PAS') {
        prevFts.pasScore = nowMs;
        return { ...r, pasScore: null, syncSources: newSyncSources, manualFlags: newManualFlags, updatedAtMs: nowMs, _fieldTimestamps: prevFts };
      } else {
        prevFts[`tpScores.${colKey}`] = nowMs;
        return {
          ...r,
          tpScores: {
            ...r.tpScores,
            [colKey]: null,
          },
          syncSources: newSyncSources,
          manualFlags: newManualFlags,
          updatedAtMs: nowMs,
          _fieldTimestamps: prevFts,
        };
      }
    });

    const updatedSheet: SubjectGradeRecapSheet = {
      ...sheet,
      studentRecords: updatedRecords,
      updatedAt: new Date(nowMs).toISOString(),
      updatedAtMs: nowMs,
    };
    sheetRef.current = updatedSheet;
    setSheet(updatedSheet);
    isDirtyLocalRef.current = false;
    saveGradeRecapSheet(updatedSheet);
    setIsManualBatchModalOpen(false);
    showToast('Kolom Dikosongkan', `Nilai pada kolom ${colKey} berhasil dikosongkan.`, 'info');
  };

  // Toggle Checkbox: 'T' (Optimal), 'R' (Perlu Peningkatan), or uncheck (null)
  const handleToggleTPAchievement = (
    studentId: string,
    tpKey: string,
    target: 'T' | 'R'
  ) => {
    if (isLocked) {
      showToast('Akses Terkunci', 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }

    const nowMs = Date.now();
    const updatedRecords = sheet.studentRecords.map((r) => {
      if (r.studentId !== studentId) return r;
      const currentAch = r.tpAchievements?.[tpKey] || null;
      const nextAch = currentAch === target ? null : target;
      const newMap = { ...(r.tpAchievements || {}), [tpKey]: nextAch };
      return {
        ...r,
        tpAchievements: newMap,
        updatedAtMs: nowMs,
        _fieldTimestamps: { ...(r._fieldTimestamps || {}), tpAchievements: nowMs },
      };
    });

    const updatedSheet: SubjectGradeRecapSheet = {
      ...sheet,
      studentRecords: updatedRecords,
      updatedAt: new Date(nowMs).toISOString(),
      updatedAtMs: nowMs,
    };
    sheetRef.current = updatedSheet;
    setSheet(updatedSheet);
    isDirtyLocalRef.current = false;
    saveGradeRecapSheet(updatedSheet);
  };

  // Ceklis Otomatis dari Nilai TP (Tertinggi = T, Terendah = R)
  const handleAutoAssignTPAchievements = () => {
    if (isLocked) {
      showToast('Akses Terkunci', 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }

    const updatedRecords = sheet.studentRecords.map((r) => {
      const { nar, maxTPCode, minTPCode } = calculateStudentAverages(r);
      const newAchievements: Record<string, 'T' | 'R' | null> = {};

      activeTPKeys.forEach((k) => {
        newAchievements[k] = null;
      });

      if (nar === 100) {
        if (maxTPCode !== '-') {
          newAchievements[maxTPCode] = 'T';
        } else if (activeTPKeys.length > 0) {
          newAchievements[activeTPKeys[0]] = 'T';
        }
      } else {
        if (maxTPCode !== '-' && minTPCode !== '-' && maxTPCode !== minTPCode) {
          newAchievements[maxTPCode] = 'T';
          newAchievements[minTPCode] = 'R';
        } else if (activeTPKeys.length >= 2) {
          newAchievements[activeTPKeys[0]] = 'T';
          newAchievements[activeTPKeys[activeTPKeys.length - 1]] = 'R';
        } else if (activeTPKeys.length === 1) {
          newAchievements[activeTPKeys[0]] = 'T';
        }
      }

      return {
        ...r,
        tpAchievements: newAchievements,
      };
    });

    const updatedSheet = {
      ...sheet,
      studentRecords: updatedRecords,
      updatedAt: new Date().toISOString(),
    };
    setSheet(updatedSheet);
    saveGradeRecapSheet(updatedSheet);
    showToast('Ceklis Otomatis Selesai', 'Status ketercapaian TP berhasil diselaraskan otomatis dengan capaian nilai tertinggi (T) dan terendah (R).', 'success');
  };

  // Tandai Semua TP Optimal (T)
  const handleSetAllTPOptimal = () => {
    if (isLocked) {
      showToast('Akses Terkunci', 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }

    const updatedRecords = sheet.studentRecords.map((r) => {
      const newAchievements: Record<string, 'T' | 'R' | null> = {};
      activeTPKeys.forEach((k) => {
        newAchievements[k] = 'T';
      });
      return { ...r, tpAchievements: newAchievements };
    });

    const updatedSheet = {
      ...sheet,
      studentRecords: updatedRecords,
      updatedAt: new Date().toISOString(),
    };
    setSheet(updatedSheet);
    saveGradeRecapSheet(updatedSheet);
    showToast('Semua TP Diatur Optimal', 'Seluruh kolom TP peserta didik telah diceklis Optimal (T).', 'success');
  };

  // Reset / Kosongkan Seluruh Ceklis TP
  const handleResetAllTPAchievements = () => {
    if (isLocked) {
      showToast('Akses Terkunci', 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }

    const updatedRecords = sheet.studentRecords.map((r) => ({
      ...r,
      tpAchievements: {},
    }));

    const updatedSheet = {
      ...sheet,
      studentRecords: updatedRecords,
      updatedAt: new Date().toISOString(),
    };
    setSheet(updatedSheet);
    saveGradeRecapSheet(updatedSheet);
    showToast('Ceklis Dikosongkan', 'Seluruh pilihan ketercapaian TP telah dikosongkan.', 'info');
  };

  // Perbaiki Otomatis Siswa yang Belum Valid (1-Klik)
  const handleAutoFixInvalidStudents = () => {
    if (isLocked) {
      showToast('Akses Terkunci', 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }

    let fixCount = 0;
    const updatedRecords = sheet.studentRecords.map((r) => {
      const validation = getStudentERaporValidation(r);
      if (validation.isValid) return r;

      fixCount++;
      const { nar, maxTPCode, minTPCode } = calculateStudentAverages(r);
      const newAchievements: Record<string, 'T' | 'R' | null> = { ...(r.tpAchievements || {}) };

      const score = nar ?? 85;
      if (score === 100) {
        // Clear all R
        activeTPKeys.forEach((k) => {
          if (newAchievements[k] === 'R') newAchievements[k] = null;
        });
        // Ensure at least 1 T
        const hasT = activeTPKeys.some((k) => newAchievements[k] === 'T');
        if (!hasT) {
          const tTarget = maxTPCode !== '-' ? maxTPCode : activeTPKeys[0];
          if (tTarget) newAchievements[tTarget] = 'T';
        }
      } else {
        // Needs at least 1 T and at least 1 R
        const hasT = activeTPKeys.some((k) => newAchievements[k] === 'T');
        const hasR = activeTPKeys.some((k) => newAchievements[k] === 'R');

        if (!hasT) {
          const tTarget = maxTPCode !== '-' ? maxTPCode : activeTPKeys[0];
          if (tTarget) newAchievements[tTarget] = 'T';
        }
        if (!hasR) {
          // Choose a TP different from T
          const rTarget = (minTPCode !== '-' && minTPCode !== maxTPCode && newAchievements[minTPCode] !== 'T')
            ? minTPCode
            : activeTPKeys.find((k) => newAchievements[k] !== 'T') || activeTPKeys[activeTPKeys.length - 1];
          if (rTarget) newAchievements[rTarget] = 'R';
        }
      }

      return {
        ...r,
        tpAchievements: newAchievements,
      };
    });

    const updatedSheet = {
      ...sheet,
      studentRecords: updatedRecords,
      updatedAt: new Date().toISOString(),
    };
    setSheet(updatedSheet);
    saveGradeRecapSheet(updatedSheet);
    showToast('Validasi Diperbaiki', `${fixCount} siswa yang sebelumnya belum valid telah diselaraskan agar memenuhi kaidah resmi e-Rapor SMA.`, 'success');
  };

  // Pangkas otomatis seluruh TP ke batas maksimal 100 karakter
  const handleAutoTrimAllTP = () => {
    if (isLocked) {
      showToast('Akses Terkunci', 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }

    const updatedConfigs = normalizeTPConfigs(sheet.tpConfigs, activeTPCount).map((t) => {
      const raw = t.description || '';
      return {
        ...t,
        description: raw.length > 100 ? raw.substring(0, 100) : raw,
      };
    });

    const updatedSheet = {
      ...sheet,
      tpConfigs: updatedConfigs,
      updatedAt: new Date().toISOString(),
    };
    setSheet(updatedSheet);
    saveGradeRecapSheet(updatedSheet);
    showToast('Pemangkasan Berhasil', 'Seluruh deskripsi Tujuan Pembelajaran telah diselaraskan ke batas maksimal 100 karakter.', 'success');
  };

  // Ceklis Massal Per Kolom TP
  const handleBatchCheckColumn = (tpKey: string, target: 'T' | 'R' | null) => {
    if (isLocked) {
      showToast('Akses Terkunci', 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }

    const updatedRecords = sheet.studentRecords.map((r) => ({
      ...r,
      tpAchievements: {
        ...(r.tpAchievements || {}),
        [tpKey]: target,
      },
    }));

    const updatedSheet = {
      ...sheet,
      studentRecords: updatedRecords,
      updatedAt: new Date().toISOString(),
    };
    setSheet(updatedSheet);
    saveGradeRecapSheet(updatedSheet);
    showToast(
      'Ceklis Kolom Diperbarui',
      target === null
        ? `Seluruh ceklis pada ${tpKey} telah dikosongkan.`
        : `Seluruh siswa pada ${tpKey} ditandai ${target === 'T' ? 'Optimal (T)' : 'Perlu Peningkatan (R)'}.`,
      'info'
    );
  };

  // Handle Export e-Rapor
  const handleExecuteExportERapor = async (mode: 'standard' | 'blank_template' | 'visual_check') => {
    setIsProcessingERapor(true);
    try {
      // Validate TP lengths before export & automatically trim any over 100 chars
      const invalidTP = sheet.tpConfigs?.find((t) => (t.description || '').length > 100);
      let sheetToExport = sheet;
      if (invalidTP) {
        showToast(
          'Peringatan Panjang Karakter TP',
          `Deskripsi ${invalidTP.code} melebihi 100 karakter (${invalidTP.description.length} karakter). Sistem otomatis memangkas ke 100 karakter agar file tidak ditolak mesin e-Rapor SMA.`,
          'warning'
        );
        const trimmedConfigs = normalizeTPConfigs(sheet.tpConfigs, activeTPCount).map((t) => ({
          ...t,
          description: (t.description || '').length > 100 ? (t.description || '').substring(0, 100) : (t.description || ''),
        }));
        sheetToExport = { ...sheet, tpConfigs: trimmedConfigs };
        setSheet(sheetToExport);
        saveGradeRecapSheet(sheetToExport);
      }

      await exportERaporSMAExcel(sheetToExport, {
        mode,
        studentsInSchool: state.students || [],
      });
      setIsERaporModalOpen(false);
      showToast(
        'Export e-Rapor SMA Berhasil',
        mode === 'blank_template'
          ? 'Template kosong resmi e-Rapor SMA telah berhasil diunduh.'
          : mode === 'visual_check'
          ? 'File e-Rapor SMA mode ceklis visual berhasil diunduh.'
          : 'File format import e-Rapor SMA resmi (T/R) berhasil diunduh.',
        'success'
      );
    } catch (err: any) {
      console.error('Error exporting e-Rapor SMA:', err);
      showToast('Gagal Export e-Rapor', err?.message || 'Terjadi kesalahan saat memproses file Excel e-Rapor.', 'error');
    } finally {
      setIsProcessingERapor(false);
    }
  };

  // Handle Upload / Sinkronisasi Template Asli e-Rapor
  const handleUploadERaporTemplateFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsProcessingERapor(true);
    try {
      const parsed = await parseERaporSMATemplate(file);

      const studentMap = new Map(sheet.studentRecords.map((s) => [s.studentName.toLowerCase().trim(), s]));
      const updatedRecords = parsed.studentRows.map((row) => {
        const existing = studentMap.get(row.nama.toLowerCase().trim());
        return {
          studentId: existing?.studentId || `std-${row.no}`,
          studentName: row.nama,
          kelas: sheet.kelas,
          nisn: row.nisn || existing?.nisn,
          tpScores: existing?.tpScores || {},
          tpAchievements: row.tpAchievements || existing?.tpAchievements || {},
          ptsScore: existing?.ptsScore ?? null,
          pasScore: row.nilaiRapor ?? existing?.pasScore ?? null,
          manualCompetencyDesc: existing?.manualCompetencyDesc,
          anggotaRombelId: row.anggotaRombelId || existing?.anggotaRombelId,
          pembelajaranId: row.pembelajaranId || existing?.pembelajaranId,
          tingkatKode: row.tingkatKode || existing?.tingkatKode,
        };
      });

      const resolvedImportTPCount = Math.max(1, parsed.tpConfigs.length || sheet.activeTPCount || 6);
      const updatedSheet: SubjectGradeRecapSheet = {
        ...sheet,
        activeTPCount: resolvedImportTPCount,
        tpConfigs: parsed.tpConfigs.length > 0 ? normalizeTPConfigs(parsed.tpConfigs, resolvedImportTPCount) : normalizeTPConfigs(sheet.tpConfigs, resolvedImportTPCount),
        studentRecords: updatedRecords.length > 0 ? updatedRecords : sheet.studentRecords,
        eraporMetadata: {
          rombelPembelajaranId: parsed.rombelPembelajaranId,
          kodeMapel: parsed.kodeMapel,
          templateSyncedAt: new Date().toISOString(),
        },
        updatedAt: new Date().toISOString(),
      };

      setSheet(updatedSheet);
      saveGradeRecapSheet(updatedSheet);
      setIsERaporModalOpen(false);
      showToast(
        'Sinkronisasi Berhasil',
        `Template e-Rapor berhasil disinkronkan (${parsed.studentRows.length} siswa, ${parsed.tpConfigs.length} TP). UUID resmi tersimpan.`,
        'success'
      );
    } catch (err: any) {
      console.error('Error importing e-Rapor template:', err);
      showToast('Gagal Sinkronisasi', err?.message || 'File Excel tidak sesuai dengan format resmi e-Rapor SMA.', 'error');
    } finally {
      setIsProcessingERapor(false);
      if (e.target) e.target.value = '';
    }
  };

  // Reset manual competency override for one student
  const handleResetStudentCompetency = (studentId: string) => {
    const updatedRecords = sheet.studentRecords.map((r) =>
      r.studentId === studentId ? { ...r, manualCompetencyDesc: undefined } : r
    );
    const updated = { ...sheet, studentRecords: updatedRecords, updatedAt: new Date().toISOString() };
    setSheet(updated);
    saveGradeRecapSheet(updated);
    showToast('Deskripsi Direset', 'Capaian kompetensi kembali mengikuti kaidah generator otomatis.', 'info');
  };

  // Regenerate all competencies for entire class using chosen pedagogy style
  const handleRegenerateAllCompetencies = (chosenStyle?: CompetencyStyleType) => {
    const styleToUse = chosenStyle || competencyStyle;
    const updatedRecords = sheet.studentRecords.map((r) => ({
      ...r,
      manualCompetencyDesc: undefined,
    }));
    const updated = { ...sheet, studentRecords: updatedRecords, updatedAt: new Date().toISOString() };
    setSheet(updated);
    saveGradeRecapSheet(updated);
    showToast(
      'Regenerasi Berhasil',
      `Seluruh deskripsi capaian kompetensi telah diperbarui dengan kaidah ${
        styleToUse === 'deep_learning'
          ? 'Pembelajaran Mendalam (Deep Learning)'
          : styleToUse === 'kurikulum_merdeka'
          ? 'Standar Kurikulum Merdeka'
          : 'Narasi Komprehensif Rapor'
      }.`,
      'success'
    );
  };

  // Apply Deep Learning Bloom Verbs Template to active TP 1..N
  const handleApplyDeepLearningTPTemplate = () => {
    if (isLockedOrFinal) {
      showToast('Akses Terkunci', isSheetFinalLocked ? 'Nilai telah berstatus FINAL permanen.' : 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }
    const cleanSubj = sheet.mataPelajaran;
    const baseDeepConfigs: TPConfig[] = [
      { code: 'TP-1', description: `menganalisis dan memahami konsep esensial materi ${cleanSubj} secara berkesadaran dan kontekstual` },
      { code: 'TP-2', description: `menerapkan penalaran kritis dan pemecahan masalah kompleks pada pembelajaran ${cleanSubj}` },
      { code: 'TP-3', description: `mengevaluasi fakta, bukti empiris, dan fenomena materi ${cleanSubj} secara mandiri dan reflektif` },
      { code: 'TP-4', description: `merumuskan ide solutif dan inovatif berlandaskan penguasaan konsep yang bermakna pada ${cleanSubj}` },
      { code: 'TP-5', description: `mengomunikasikan ide, sintesis materi, dan argumentasi logis secara kolaboratif dan efektif` },
      { code: 'TP-6', description: `mengkreasi karya nyata atau kesimpulan holistik berlandaskan integritas dan kecakapan hidup` },
    ];
    const newConfigs = normalizeTPConfigs(sheet.tpConfigs, activeTPCount).map((tp, idx) =>
      baseDeepConfigs[idx]
        ? { ...tp, description: baseDeepConfigs[idx].description }
        : { ...tp, description: `mengaplikasikan capaian mendalam TP ${idx + 1} pada materi ${cleanSubj} secara reflektif` }
    );

    const updated = { ...sheet, tpConfigs: newConfigs, updatedAt: new Date().toISOString() };
    setSheet(updated);
    saveGradeRecapSheet(updated);
    showToast('Template TP Diterapkan', `Deskripsi TP 1-${activeTPCount} disesuaikan dengan Kata Kerja Operasional Pembelajaran Mendalam (Deep Learning).`, 'success');
  };

  // Apply Sample TP from Prompt Specification (HAM, Demokrasi, Talenta)
  const handleApplySampleTPFromPrompt = () => {
    if (isLockedOrFinal) {
      showToast('Akses Terkunci', isSheetFinalLocked ? 'Nilai telah berstatus FINAL permanen.' : 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }
    const baseSampleConfigs: TPConfig[] = [
      { code: 'TP-1', description: 'menganalisis dan memperjuangkan Hak Asasi Manusia sebagai anugerah Allah yang wajib dihormati' },
      { code: 'TP-2', description: 'menerapkan sikap demokrasi yang kritis dan damai berdasarkan nilai-nilai kasih Kristiani' },
      { code: 'TP-3', description: 'mengembangkan talenta secara bertanggung jawab untuk memuliakan Allah dan melayani sesama' },
      { code: 'TP-4', description: 'merumuskan ide solutif dalam mewujudkan keadilan sosial dan perdamaian di lingkungan' },
      { code: 'TP-5', description: 'mengomunikasikan keteladanan kasih dan kerukunan antarsesama secara reflektif' },
      { code: 'TP-6', description: 'mengkreasi karya nyata yang berdampak positif berlandaskan integritas dan nilai luhur' },
    ];
    const sampleConfigs = normalizeTPConfigs(sheet.tpConfigs, activeTPCount).map((tp, idx) =>
      baseSampleConfigs[idx] ? { ...tp, description: baseSampleConfigs[idx].description } : tp
    );

    const updated = {
      ...sheet,
      materiText: 'HAM, DEMOKRASI & TALENTA',
      capaianPembelajaranText: '12.1 Peserta didik mampu mewujudkan peran sebagai pembawa damai sejahtera dan menerapkan nilai kasih dalam kehidupan bermasyarakat.',
      tpConfigs: sampleConfigs,
      updatedAt: new Date().toISOString()
    };
    setSheet(updated);
    saveGradeRecapSheet(updated);
    showToast('Contoh Spesifikasi Diterapkan', `Deskripsi TP 1-${activeTPCount} dan materi "HAM, DEMOKRASI & TALENTA" berhasil diterapkan.`, 'success');
  };

  // Quick lookup for student NISN
  const studentNisnMap = useMemo(() => {
    const map = new Map<string, string>();
    state.students?.forEach((st) => {
      if (st.nisn) {
        map.set(st.id, st.nisn);
        map.set(st.nama.toLowerCase().trim(), st.nisn);
      }
    });
    return map;
  }, [state.students]);

  // Filtered Students for active Search Query
  const filteredRecords = useMemo(() => {
    if (!searchQuery.trim()) return sheet.studentRecords;
    const q = searchQuery.toLowerCase().trim();
    return sheet.studentRecords.filter((r) => r.studentName.toLowerCase().includes(q));
  }, [sheet.studentRecords, searchQuery]);

  // Save All Changes Button
  const handleSaveSheetManual = () => {
    saveGradeRecapSheet(sheet);
    showToast('Rekapitulasi Tersimpan', `Data rekap nilai ${sheet.mataPelajaran} kelas ${sheet.kelas} tersimpan aman di sistem.`, 'success');
  };

  // Excel Import Handler
  const handleExcelImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (isLocked) {
      showToast('Akses Terkunci', 'Pengisian nilai sedang dikunci oleh Administrator.', 'warning');
      return;
    }
    if (!file) return;

    const normalizeKey = (s: string) =>
      String(s || '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');

    const reader = new FileReader();
    reader.onerror = () => {
      showToast('Gagal Membaca File', 'Berkas Excel tidak dapat dibaca dari perangkat.', 'error');
    };
    reader.onload = (evt) => {
      try {
        const buffer = evt.target?.result;
        if (!buffer) {
          showToast('File Kosong', 'Berkas Excel tidak berisi data.', 'error');
          return;
        }
        const wb = XLSX.read(new Uint8Array(buffer as ArrayBuffer), { type: 'array' });
        const wsName = wb.SheetNames[0];
        if (!wsName) {
          showToast('File Kosong', 'Lembar kerja Excel tidak ditemukan.', 'error');
          return;
        }
        const ws = wb.Sheets[wsName];
        const data = XLSX.utils.sheet_to_json<any>(ws, { header: 1, defval: '' });

        if (!data || data.length < 2) {
          showToast('File Kosong', 'Format file Excel tidak dapat terbaca.', 'error');
          return;
        }

        // Detect header indices if Excel follows Sheet 1 template (TP 1..N, PTS, PAS, Jumlah Absen, NILAI DEAL)
        const headerColMap: {
          tpIndices: Record<string, number>;
          ptsIdx: number;
          pasIdx: number;
          absenIdx: number;
          dealIdx: number;
        } = { tpIndices: {}, ptsIdx: -1, pasIdx: -1, absenIdx: -1, dealIdx: -1 };

        for (let rIdx = 0; rIdx < Math.min(12, data.length); rIdx++) {
          const hRow = data[rIdx];
          if (!Array.isArray(hRow)) continue;
          hRow.forEach((cell: any, cIdx: number) => {
            const txt = String(cell || '').trim().toUpperCase().replace(/\s+/g, ' ');
            if (!txt) return;
            const tpMatch = txt.match(/^TP[\s\-_.]*(\d+)$/i);
            if (tpMatch) {
              headerColMap.tpIndices[`TP-${tpMatch[1]}`] = cIdx;
            } else if (txt === 'PTS' || txt === 'ASTS') {
              headerColMap.ptsIdx = cIdx;
            } else if (txt === 'PAS' || txt === 'ASAS') {
              headerColMap.pasIdx = cIdx;
            } else if (txt.includes('JUMLAH ABSEN') || txt === 'JML ABSEN' || txt === 'ABSEN') {
              headerColMap.absenIdx = cIdx;
            } else if (txt === 'NILAI DEAL' || txt === 'DEAL') {
              headerColMap.dealIdx = cIdx;
            }
          });
        }
        const hasStructuredHeaders = Object.keys(headerColMap.tpIndices).length > 0 || headerColMap.ptsIdx >= 0;

        let updatedCount = 0;
        const updatedRecords = sheet.studentRecords.map((record) => {
          const targetNameNorm = normalizeKey(record.studentName);
          const targetNisn = String(record.nisn || '').replace(/\D/g, '');
          const row = data.find((r: any[]) =>
            Array.isArray(r) &&
            r.some((c) => {
              const cellStr = String(c || '').trim();
              if (!cellStr) return false;
              const cellNorm = normalizeKey(cellStr);
              if (targetNameNorm && cellNorm === targetNameNorm) return true;
              if (targetNisn && cellStr.replace(/\D/g, '') === targetNisn && targetNisn.length >= 4) return true;
              return false;
            })
          );

          if (row && Array.isArray(row)) {
            const parseNum = (val: any, maxVal = 100): number | null => {
              if (val === undefined || val === null || val === '') return null;
              if (typeof val === 'object') return null;
              const str = String(val).trim().replace(',', '.');
              if (!str) return null;
              const n = Number(str);
              return !isNaN(n) && n >= 0 && n <= maxVal ? n : null;
            };

            if (hasStructuredHeaders) {
              const manualFlags = { ...(record.manualFlags || {}) };
              const nextTpScores: Record<string, number | null> = { ...record.tpScores };
              let rowTouched = false;

              activeTPKeys.forEach((k) => {
                const cIdx = headerColMap.tpIndices[k];
                if (cIdx !== undefined) {
                  const v = parseNum(row[cIdx]);
                  if (v !== null) {
                    nextTpScores[k] = v;
                    manualFlags[k] = true;
                    rowTouched = true;
                  }
                }
              });

              const vPts = headerColMap.ptsIdx >= 0 ? parseNum(row[headerColMap.ptsIdx]) : null;
              const vPas = headerColMap.pasIdx >= 0 ? parseNum(row[headerColMap.pasIdx]) : null;
              const vAbsen = headerColMap.absenIdx >= 0 ? parseNum(row[headerColMap.absenIdx], 60) : null;
              const vDeal = headerColMap.dealIdx >= 0 ? parseNum(row[headerColMap.dealIdx]) : null;

              if (vPts !== null) { manualFlags['PTS'] = true; rowTouched = true; }
              if (vPas !== null) { manualFlags['PAS'] = true; rowTouched = true; }
              if (vAbsen !== null) { manualFlags['ABSEN'] = true; rowTouched = true; }
              if (vDeal !== null) { manualFlags['DEAL'] = true; rowTouched = true; }

              if (rowTouched) updatedCount++;
              return {
                ...record,
                tpScores: nextTpScores,
                ptsScore: vPts ?? record.ptsScore,
                pasScore: vPas ?? record.pasScore,
                absenCount: vAbsen ?? record.absenCount ?? null,
                nilaiDeal: vDeal !== null ? Math.round(vDeal) : (record.nilaiDeal ?? null),
                manualFlags,
              };
            }

            const nums = row
              .map((val, colIdx) => {
                if (colIdx === 0 && typeof val === 'number' && val >= 1 && val <= sheet.studentRecords.length + 5) {
                  const hasTextInRow = row.some((c, ci) => ci > 0 && typeof c === 'string' && /[a-zA-Z]{3,}/.test(c));
                  if (hasTextInRow) return null;
                }
                return parseNum(val);
              })
              .filter((n): n is number => n !== null);

            if (nums.length >= 1) {
              updatedCount++;
              const manualFlags = { ...(record.manualFlags || {}) };
              const nextTpScores: Record<string, number | null> = { ...record.tpScores };
              activeTPKeys.forEach((k, i) => {
                if (nums[i] !== undefined) {
                  nextTpScores[k] = nums[i];
                  manualFlags[k] = true;
                }
              });
              const ptsIdx = activeTPKeys.length;
              const pasIdx = activeTPKeys.length + 1;
              if (nums[ptsIdx] !== undefined) manualFlags['PTS'] = true;
              if (nums[pasIdx] !== undefined) manualFlags['PAS'] = true;

              return {
                ...record,
                tpScores: nextTpScores,
                ptsScore: nums[ptsIdx] ?? record.ptsScore,
                pasScore: nums[pasIdx] ?? record.pasScore,
                manualFlags,
              };
            }
          }
          return record;
        });

        if (updatedCount === 0) {
          showToast(
            'Nama Siswa Tidak Cocok',
            'File Excel terbaca, tetapi tidak ditemukan baris nama/NISN siswa yang cocok dengan kelas ini.',
            'warning'
          );
          return;
        }

        const updatedSheet = { ...sheet, studentRecords: updatedRecords, updatedAt: new Date().toISOString() };
        setSheet(updatedSheet);
        saveGradeRecapSheet(updatedSheet);
        showToast('Import Excel Berhasil', `Berhasil mengimpor nilai untuk ${updatedCount} siswa dari file Excel.`, 'success');
      } catch (err) {
        console.error('Excel import error:', err);
        showToast('Gagal Impor Excel', 'Terjadi kesalahan saat membaca file Excel.', 'error');
      }
    };
    reader.readAsArrayBuffer(file);
  };

  // Export Active Tab to Excel (ExcelJS with Live Formulas & Strict Context Binding)
  const handleExportExcel = () => {
    const runTeacherExport = async () => {
      try {
        const tabIdx: 0 | 1 | 2 = activeTab === 'tab2' ? 1 : activeTab === 'tab3' ? 2 : 0;
        const docLabel =
          activeTab === 'tab2'
            ? 'Penilaian_Pengetahuan_CP'
            : activeTab === 'tab3'
            ? 'Final_Nilai_Raport'
            : 'Rekapan_Nilai_Raport';

        const fileName = await exportTeacherGradeWorkbookExcelJS(sheet, school, {
          activeTabIndex: tabIdx,
          jenisDokumenLabel: docLabel,
          competencyStyle,
        });
        showToast('Export Excel Berhasil', `File ${fileName} (3 Sheet + Rumus Aktif) telah diunduh.`, 'success');
      } catch (err: any) {
        console.error('ExcelJS export error:', err);
        showToast('Gagal Export Excel', err?.message || 'Terjadi kesalahan saat menyusun file Excel.', 'error');
      }
    };

    if (activeTab === 'tab_erapor') {
      handleExecuteExportERapor('standard');
      return;
    }

    if (activeTab === 'tab4') {
      handleExportLegerExcel();
      return;
    }

    runWithKelasXExportGuard(runTeacherExport);
  };

  // Leger Calculations for Tab 4 (Seluruh Mata Pelajaran + S/I/A + Nilai Final dengan Absen & Katrol)
  const legerData = useMemo(() => {
    const classSubjects = state.subjects.map((s) => s.nama).sort();

    // Pre-calculate each subject's sheet metrics once per subject
    const subjectCalcMap = new Map<
      string,
      { sheet: SubjectGradeRecapSheet; calc: ReturnType<typeof calculateGradeRecapSheetMetrics> }
    >();
    classSubjects.forEach((subj) => {
      const sid = `${tahunAjaran}_${semester}_${selectedClass}_${subj}`.replace(/[^a-zA-Z0-9_]/g, '_');
      const sSheet = state.gradeRecapSheets?.find((s) => s.id === sid);
      if (sSheet) {
        subjectCalcMap.set(subj, { sheet: sSheet, calc: calculateGradeRecapSheetMetrics(sSheet) });
      }
    });

    const studentLeger = studentsInClass.map((student) => {
      const subjectScores: Record<string, number | null> = {};
      let total = 0;
      let filledCount = 0;
      let tuntasCount = 0;
      const mergedEkskul: Record<string, string> = {};

      classSubjects.forEach((subj) => {
        const entry = subjectCalcMap.get(subj);
        let finalScore: number | null = null;
        let subjKktp = sheet.kktp || 78;

        if (entry) {
          subjKktp = entry.sheet.kktp || 78;
          const rowMetric = entry.calc.byStudentId.get(student.id);
          finalScore = rowMetric?.nilaiFinal ?? null;

          const sRec = entry.sheet.studentRecords.find((r) => r.studentId === student.id);
          if (sRec?.ekskulScores) {
            Object.assign(mergedEkskul, sRec.ekskulScores);
          }
        }

        subjectScores[subj] = finalScore;
        if (typeof finalScore === 'number') {
          total += finalScore;
          filledCount++;
          if (finalScore >= subjKktp) tuntasCount++;
        }
      });

      const att = computeLegerAttendanceAbsenceSummary({
        student,
        dailyAttendances: state.dailyAttendances,
        jurnalMengajar: state.jurnalMengajar,
        absensiMapelDetails: state.absensiMapelDetails,
        tahunAjaran,
        semester,
      });
      const avg = filledCount > 0 ? total / filledCount : 0;

      return {
        student,
        subjectScores,
        total,
        filledCount,
        avg,
        tuntasCount,
        percentTuntas: classSubjects.length > 0 ? Math.round((tuntasCount / classSubjects.length) * 100) : 0,
        rank: 0,
        sakit: att.sakit,
        izin: att.izin,
        alpha: att.alpha,
        ekskulScores: mergedEkskul,
      };
    });

    // Compute Rankings
    const sorted = [...studentLeger].sort((a, b) => b.total - a.total);
    sorted.forEach((item, index) => {
      const match = studentLeger.find((s) => s.student.id === item.student.id);
      if (match) match.rank = index + 1;
    });

    // Subject statistics
    const subjectStats: Record<string, { avg: number; max: number; min: number; tuntas: number }> = {};
    classSubjects.forEach((subj) => {
      const scores = studentLeger
        .map((s) => s.subjectScores[subj])
        .filter((sc): sc is number => typeof sc === 'number');

      if (scores.length > 0) {
        const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
        const max = Math.max(...scores);
        const min = Math.min(...scores);
        const tuntas = scores.filter((sc) => sc >= (sheet.kktp || 78)).length;
        subjectStats[subj] = { avg, max, min, tuntas };
      } else {
        subjectStats[subj] = { avg: 0, max: 0, min: 0, tuntas: 0 };
      }
    });

    return { classSubjects, studentLeger, subjectStats };
  }, [state.subjects, studentsInClass, tahunAjaran, semester, selectedClass, state.gradeRecapSheets, state.dailyAttendances, state.jurnalMengajar, state.absensiMapelDetails, sheet.kktp]);

  // Export Leger to Excel (Strictly bound to tab4ViewMode: Active Class Leger vs Historical/Guide Leger)
  const handleExportLegerExcel = async () => {
    try {
      if (tab4ViewMode === 'historical_leger') {
        const currentHistRecord =
          state.historicalLegers?.find((h) => h.id === selectedHistoricalId) ||
          state.historicalLegers?.[0];
        if (!currentHistRecord) {
          showToast('Data Kosong', 'Belum ada leger historis yang tersedia untuk diekspor.', 'warning');
          return;
        }
        const fileName = await exportHistoricalLegerExcelJS(currentHistRecord, school);
        showToast('Export Leger Berhasil', `File Excel ${fileName} berhasil diunduh.`, 'success');
        return;
      }

      const fileName = await exportLegerKelasExcelJS({
        school,
        selectedClass,
        fase,
        tahunAjaran,
        semester,
        waliKelasName: classObj?.waliKelas || teacherForSubject.name,
        waliKelasNip: resolvedWaliKelasNip,
        classSubjects: legerData.classSubjects,
        subjectObjects: state.subjects || [],
        studentLeger: legerData.studentLeger,
        dailyAttendances: state.dailyAttendances,
      });
      showToast('Export Leger Berhasil', `File Excel ${fileName} (rumus aktif & format resmi) berhasil diunduh.`, 'success');
    } catch (err: any) {
      console.error('Export leger Excel error:', err);
      showToast('Gagal Export Leger', err?.message || 'Terjadi kesalahan saat menyusun Excel Leger.', 'error');
    }
  };

  // =========================================================================
  // PAGINATION CONTROLS (Tampilan Maksimal 10, 25, 50, 100, Semua Data)
  // =========================================================================
  const [pageSize, setPageSize] = useState<number>(10);
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Leger specific pagination
  const [legerPageSize, setLegerPageSize] = useState<number>(10);
  const [legerCurrentPage, setLegerCurrentPage] = useState<number>(1);

  // Reset page when filter or search changes
  useEffect(() => {
    setCurrentPage(1);
    setLegerCurrentPage(1);
  }, [selectedClass, selectedSubject, searchQuery, tahunAjaran, semester]);

  // Paginated Student Records (Tab 1, Tab 2, Tab e-Rapor, Tab 3)
  const isAll = pageSize === -1 || pageSize >= filteredRecords.length;
  const totalPages = isAll ? 1 : Math.max(1, Math.ceil(filteredRecords.length / pageSize));
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

  const paginatedRecords = useMemo(() => {
    if (isAll) return filteredRecords;
    const start = (safeCurrentPage - 1) * pageSize;
    return filteredRecords.slice(start, start + pageSize);
  }, [filteredRecords, safeCurrentPage, pageSize, isAll]);

  // Paginated Leger Students (Tab 4)
  const filteredLegerStudents = useMemo(() => {
    if (!searchQuery.trim()) return legerData.studentLeger;
    const q = searchQuery.toLowerCase().trim();
    return legerData.studentLeger.filter((item) => item.student.nama.toLowerCase().includes(q));
  }, [legerData.studentLeger, searchQuery]);

  const isLegerAll = legerPageSize === -1 || legerPageSize >= (filteredLegerStudents?.length || 0);
  const totalLegerPages = isLegerAll ? 1 : Math.max(1, Math.ceil((filteredLegerStudents?.length || 0) / legerPageSize));
  const safeLegerCurrentPage = Math.min(Math.max(1, legerCurrentPage), totalLegerPages);

  const paginatedLegerStudents = useMemo(() => {
    if (isLegerAll) return filteredLegerStudents;
    const start = (safeLegerCurrentPage - 1) * legerPageSize;
    return filteredLegerStudents.slice(start, start + legerPageSize);
  }, [filteredLegerStudents, safeLegerCurrentPage, legerPageSize, isLegerAll]);

  return (
    <div className="space-y-6 antialiased">
      {/* ========================================================================= */}
      {/* MODULE HEADER BANNER                                                      */}
      {/* ========================================================================= */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-3xl p-6 sm:p-7 shadow-2xl border border-indigo-900/50 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-full text-xs font-black bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1.5 shadow-xs">
                <Calculator className="w-4 h-4 text-amber-400" />
                MODUL REKAPITULASI NILAI &amp; LEGER SISWA
              </span>
              <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 flex items-center gap-1">
                <BrainCircuit className="w-3.5 h-3.5 text-indigo-400" />
                IKM Pembelajaran Mendalam (Deep Learning)
              </span>
            </div>

            {/* Admin Quick Lock/Unlock & Full Grade Data Manager Controls */}
            {isAdmin ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsAdminDataManagerOpen(true)}
                  className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs border border-amber-300 flex items-center gap-1.5 transition-all cursor-pointer shadow-md"
                  title="Kelola, edit, reset, atau hapus semua data nilai siswa dari seluruh kelas & mata pelajaran"
                >
                  <Sliders className="w-3.5 h-3.5" />
                  <span>Kelola Semua Nilai ({allGradeSheetsSorted.length})</span>
                </button>
                <span className={`px-3 py-1 rounded-full text-xs font-black border flex items-center gap-1.5 shadow-xs ${
                  school.rekapNilaiLocked
                    ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                }`}>
                  {school.rekapNilaiLocked ? <Lock className="w-3.5 h-3.5 text-rose-400" /> : <LockOpen className="w-3.5 h-3.5 text-emerald-400" />}
                  <span>{school.rekapNilaiLocked ? 'TERKUNCI GURU (ADMIN MODE)' : 'TERBUKA UNTUK GURU'}</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const next = !school.rekapNilaiLocked;
                    updateSchoolInfo({
                      rekapNilaiLocked: next,
                      rekapNilaiLockReason: school.rekapNilaiLockReason || 'Pengisian nilai rekapitulasi raport & leger siswa saat ini sedang ditutup/dikunci oleh Administrator.',
                    });
                    showToast(
                      next ? 'Modul Dikunci' : 'Modul Dibuka',
                      next ? 'Akses pengisian nilai untuk guru mapel kini dikunci.' : 'Akses pengisian nilai kini dibuka untuk seluruh guru.',
                      next ? 'warning' : 'success'
                    );
                  }}
                  className="px-3 py-1 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs border border-white/20 transition-all cursor-pointer"
                >
                  {school.rekapNilaiLocked ? 'Buka Kunci Guru' : 'Kunci Modul Guru'}
                </button>
              </div>
            ) : isLocked ? (
              <span className="px-3 py-1 rounded-full text-xs font-black bg-rose-500/20 text-rose-300 border border-rose-500/40 flex items-center gap-1.5 shadow-xs">
                <Lock className="w-3.5 h-3.5 text-rose-400" />
                DITUTUP BY ADMIN
              </span>
            ) : null}
          </div>

          <div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white flex items-center gap-2">
              <span>Rekapitulasi Nilai Raport &amp; Leger Rapor Kelas</span>
              <Sparkles className="w-5 h-5 text-amber-400" />
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed mt-1 max-w-4xl">
              Pusat pengolahan nilai sumatif TP, ASTS/PTS, ASAS/PAS dengan <strong>Dua Jalur Input Terintegrasi</strong>: (1) <strong>Tarik Otomatis dari Hasil Asesmen SiMantri</strong> &amp; (2) <strong>Input Manual Langsung (Inline Editing Spreadsheet &amp; Paste Excel)</strong>. Dilengkapi Generator Capaian Kompetensi Kurikulum Merdeka Pembelajaran Mendalam (Deep Learning) dan Leger Nilai Komprehensif.
            </p>
          </div>
        </div>
      </div>

      {/* Lock Warning Notice Banner if Locked */}
      {isLocked && (
        <div className="p-4 bg-rose-50 border-2 border-rose-200 rounded-2xl flex items-center gap-3 text-rose-900 text-xs shadow-xs">
          <Lock className="w-5 h-5 text-rose-600 shrink-0" />
          <div className="flex-1 min-w-0 font-semibold">
            <span className="font-bold block text-sm text-rose-950">Pengisian Nilai Sedang Dikunci oleh Administrator:</span>
            <span>{school.rekapNilaiLockReason || 'Modul Rekapitulasi Nilai & Leger Siswa saat ini sedang dikunci oleh Administrator.'}</span>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* GLOBAL FILTER & CONTROL HEADER (TATA LETAK BERTINGKAT & TERTATA RAPI)     */}
      {/* ========================================================================= */}
      <div className="bg-white p-5 sm:p-6 rounded-3xl border border-slate-200 shadow-sm space-y-4">
        {/* Top Header Row: Status & Primary Save Action */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2 flex-wrap">
            <Filter className="w-5 h-5 text-indigo-600 shrink-0" />
            <span className="font-extrabold text-slate-900 text-sm">FILTER GLOBAL &amp; PENGATURAN KELAS</span>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
              {studentsInClass.length} Siswa Terdaftar
            </span>
            <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300">
              Kelas {selectedClass} • {fase}
            </span>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 hidden md:inline-flex">
              {formatMataPelajaran(selectedSubject)}
            </span>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
            {/* Primary Action: Simpan Perubahan */}
            <button
              type="button"
              disabled={isLocked}
              onClick={handleSaveSheetManual}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-md flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
              title="Simpan seluruh perubahan nilai dan deskripsi capaian ke sistem"
            >
              <Save className="w-4 h-4 text-emerald-100" />
              <span>Simpan Perubahan</span>
            </button>
          </div>
        </div>

        {/* Filter Inputs Grid (4 Kolom Teratur) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5 text-xs">
          {/* Filter 1: Tahun Ajaran */}
          <div className="space-y-1">
            <label className="font-bold text-slate-700 block">Tahun Ajaran</label>
            <select
              value={tahunAjaran}
              onChange={(e) => setTahunAjaran(e.target.value)}
              className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl font-semibold text-slate-800 focus:ring-2 focus:ring-indigo-500 outline-none"
            >
              <option value="2025/2026">2025/2026</option>
              <option value="2026/2027">2026/2027</option>
              <option value="2027/2028">2027/2028</option>
            </select>
          </div>

          {/* Filter 2: Semester */}
          <div className="space-y-1">
            <label className="font-bold text-slate-700 block">Semester</label>
            <select
              value={semester}
              onChange={(e) => setSemester(e.target.value as 'Ganjil' | 'Genap')}
              className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl font-semibold text-slate-800 focus:ring-2 focus:ring-indigo-500 outline-none"
            >
              <option value="Ganjil">Ganjil (I)</option>
              <option value="Genap">Genap (II)</option>
            </select>
          </div>

          {/* Filter 3: Kelas & Fase Indicator */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="font-bold text-slate-700 block">Kelas / Rombel</label>
              <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                {fase}
              </span>
            </div>
            <select
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 outline-none"
            >
              {availableClasses.map((cls) => (
                <option key={cls} value={cls}>
                  Kelas {cls}
                </option>
              ))}
            </select>
          </div>

          {/* Filter 4: Mata Pelajaran */}
          <div className="space-y-1 sm:col-span-2 lg:col-span-2">
            <label className="font-bold text-slate-700 block">Mata Pelajaran</label>
            <select
              value={selectedSubject}
              onChange={(e) => setSelectedSubject(e.target.value)}
              className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 outline-none"
            >
              {availableSubjects.map((sbj) => (
                <option key={sbj} value={sbj}>
                  {formatMataPelajaran(sbj)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* BILAH TOMBOL AKSI TERSTRUKTUR (3 SUSUNAN JALUR PRESISI & PROFESIONAL)     */}
        {/* ========================================================================= */}
        <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/90 space-y-3 shadow-xs">
          {/* JALUR 1: PENGISIAN NILAI, SINKRONISASI & IMPOR HISTORIS */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
              <span className="px-2 py-0.5 bg-indigo-100 text-indigo-900 rounded-lg text-[10.5px]">Jalur 1: Input &amp; Impor</span>
              <span className="text-slate-400 hidden sm:inline">•</span>
              <span className="text-[11px] text-slate-500 font-medium hidden sm:inline">Pilih metode input nilai, sinkronisasi asesmen, atau impor riwayat</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Tarik Otomatis Asesmen SiMantri */}
              <button
                type="button"
                disabled={isLockedOrFinal}
                onClick={() => {
                  setSyncModeTab('auto_all');
                  setIsSyncModalOpen(true);
                }}
                className="px-3 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 text-white font-black text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-md active:scale-95 disabled:opacity-50"
                title="Tarik nilai langsung dari hasil asesmen/ujian SiMantri"
              >
                <Zap className="w-3.5 h-3.5 text-amber-300" />
                <span>Tarik Asesmen SiMantri ({matchingAssessments.length})</span>
              </button>

              {/* Input Manual / Paste Excel */}
              <button
                type="button"
                disabled={isLockedOrFinal}
                onClick={() => setIsManualBatchModalOpen(true)}
                className="px-3 py-2 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-800 font-bold text-xs border border-purple-200 flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs active:scale-95 disabled:opacity-50"
                title="Fitur bantu input manual massal, paste Excel & kelola kolom"
              >
                <Edit3 className="w-3.5 h-3.5 text-purple-600" />
                <span>Input Manual / Paste Excel</span>
              </button>

              {/* FITUR BARU: Impor Leger Excel (Tahun & Kelas Sebelumnya) */}
              <button
                type="button"
                onClick={() => setIsHistoricalImportOpen(true)}
                className="px-3 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-500 hover:to-teal-600 text-white font-black text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-md active:scale-95"
                title="Impor file Excel leger dari tahun ajaran atau kelas sebelumnya yang terhubung ke database siswa"
              >
                <Upload className="w-3.5 h-3.5 text-emerald-200" />
                <span>Impor Leger Historis (Tahun/Kelas Sebelumnya)</span>
              </button>

              {/* Pengaturan Bobot & KKTP */}
              <button
                type="button"
                disabled={isLockedOrFinal}
                onClick={() => setIsWeightModalOpen(true)}
                className="px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold text-xs border border-amber-300 flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs active:scale-95 disabled:opacity-50"
                title="Atur persentase bobot TP, PTS, PAS & KKTP"
              >
                <Sliders className="w-3.5 h-3.5 text-amber-600" />
                <span>Bobot &amp; KKTP</span>
              </button>

              {/* Contoh TP Spesifikasi */}
              <button
                type="button"
                disabled={isLockedOrFinal}
                onClick={handleApplySampleTPFromPrompt}
                className="px-3 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-900 font-bold text-xs border border-sky-300 flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs active:scale-95 disabled:opacity-50"
                title="Terapkan contoh TP & materi HAM/Demokrasi/Talenta"
              >
                <Sparkles className="w-3.5 h-3.5 text-sky-600" />
                <span>Contoh TP</span>
              </button>

              {/* 1-Klik Tarik Semua */}
              {matchingAssessments.length > 0 && (
                <button
                  type="button"
                  disabled={isLockedOrFinal}
                  onClick={handleRunSmartAutoSyncAll}
                  className="px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
                  title="Tarik seluruh asesmen yang cocok dalam 1 klik"
                >
                  <Zap className="w-3.5 h-3.5 text-indigo-600" />
                  <span>1-Klik Tarik</span>
                </button>
              )}
            </div>
          </div>

          <div className="border-t border-slate-200/80 my-1" />

          {/* JALUR 2: OUTPUT DOKUMEN, FORMAT LEGER EXCEL, PREVIEW & EKSPOR PDF */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-slate-700">
              <span className="px-2 py-0.5 bg-emerald-100 text-emerald-900 rounded-lg text-[10.5px]">Jalur 2: Output &amp; Dokumen</span>
              <span className="px-2 py-0.5 bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-lg text-[10px] font-extrabold">
                Konteks Ekspor:{' '}
                {activeTab === 'tab1'
                  ? 'Rekapan Nilai Raport (3 Sheet)'
                  : activeTab === 'tab2'
                  ? 'Penilaian Pengetahuan & CP'
                  : activeTab === 'tab3'
                  ? 'Final Nilai Raport (Portrait A4)'
                  : activeTab === 'tab_erapor'
                  ? 'Format Resmi e-Rapor SMA'
                  : tab4ViewMode === 'historical_leger'
                  ? 'Leger Panduan / Historis'
                  : `Leger Kelas ${selectedClass}`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Unduh Format Leger Excel Resmi */}
              <button
                type="button"
                onClick={handleDownloadLegerTemplate}
                className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold text-xs shadow-2xs flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 btn-spring"
                title="Unduh format template Excel leger nilai siswa lengkap dengan daftar siswa kelas aktif dan rumus penjumlahan/rata-rata"
              >
                <FileDown className="w-4 h-4 text-emerald-600" />
                <span>Format Leger Excel</span>
              </button>

              {/* Format e-Rapor SMA */}
              <button
                type="button"
                onClick={() => {
                  setERaporModalTab('export');
                  setIsERaporModalOpen(true);
                }}
                className="px-3 py-2 rounded-xl bg-gradient-to-r from-blue-700 to-indigo-800 hover:from-blue-800 hover:to-indigo-900 text-white font-bold text-xs shadow-md flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
                title="Ekspor & Sinkronisasi Format Resmi e-Rapor SMA"
              >
                <CheckSquare className="w-3.5 h-3.5 text-cyan-300" />
                <span>Format e-Rapor SMA</span>
                <span className="px-1.5 py-0.2 rounded text-[9px] bg-cyan-400 text-slate-950 font-black uppercase">Resmi</span>
              </button>

              {/* Export Excel (Terikat Ketat pada Tab & Mode Aktif) */}
              <button
                type="button"
                onClick={handleExportExcel}
                className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs shadow-md flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
                title="Unduh file Excel (.xlsx) berumus aktif sesuai dokumen yang sedang tampil di pratinjau"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                <span>
                  {activeTab === 'tab4'
                    ? tab4ViewMode === 'historical_leger'
                      ? 'Export Excel Leger Panduan'
                      : 'Export Leger Excel'
                    : activeTab === 'tab_erapor'
                    ? 'Export Excel e-Rapor'
                    : 'Export Excel (3 Sheet)'}
                </span>
              </button>

              {/* Pratinjau PDF Lembar Aktif */}
              <button
                type="button"
                onClick={() => {
                  if (activeTab === 'tab1') handleOpenTab1Preview();
                  else if (activeTab === 'tab2') handleOpenTab2Preview();
                  else if (activeTab === 'tab_erapor') handleOpenTabERaporPreview();
                  else if (activeTab === 'tab3') handleOpenTab3Preview();
                  else if (activeTab === 'tab4') {
                    if (tab4ViewMode === 'historical_leger') {
                      const rec = state.historicalLegers?.find((h) => h.id === selectedHistoricalId) || state.historicalLegers?.[0];
                      if (rec) handleOpenHistoricalLegerPreview(rec);
                      else handleOpenTab4LegerPreview();
                    } else {
                      handleOpenTab4LegerPreview();
                    }
                  } else handleOpenTab1Preview();
                }}
                className="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-300 font-black text-xs shadow-2xs flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
                title="Lihat pratinjau dokumen PDF resmi sesuai halaman aktif"
              >
                <Eye className="w-3.5 h-3.5 text-indigo-600" />
                <span>Pratinjau PDF Resmi</span>
              </button>

              {/* Cetak / Ekspor PDF Resmi */}
              <button
                type="button"
                onClick={() => {
                  if (activeTab === 'tab1') handleDownloadTab1PDF();
                  else if (activeTab === 'tab2') handleDownloadTab2PDF();
                  else if (activeTab === 'tab_erapor') handleDownloadTabERaporPDF();
                  else if (activeTab === 'tab3') handleDownloadTab3PDF();
                  else if (activeTab === 'tab4') {
                    if (tab4ViewMode === 'historical_leger') {
                      const rec = state.historicalLegers?.find((h) => h.id === selectedHistoricalId) || state.historicalLegers?.[0];
                      if (rec) handleDownloadHistoricalLegerPDF(rec);
                      else handleDownloadTab4LegerPDF();
                    } else {
                      handleDownloadTab4LegerPDF();
                    }
                  } else handleDownloadTab1PDF();
                }}
                className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-900 border border-slate-300 font-bold text-xs shadow-2xs flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
                title="Unduh dokumen PDF resmi sesuai halaman yang sedang aktif"
              >
                <Printer className="w-3.5 h-3.5 text-indigo-600" />
                <span>Ekspor PDF Dokumen</span>
              </button>
            </div>
          </div>

          <div className="border-t border-slate-200/80 my-1" />

          {/* JALUR 3: STATUS DRAF OTOMATIS & PENGUNCIAN PERMANEN (FINAL) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-2xl bg-white border border-slate-200">
            <div className="flex items-center gap-3">
              {isSheetFinalLocked ? (
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-rose-500/10 border border-rose-300 flex items-center justify-center text-rose-600 shrink-0">
                    <Lock className="w-4 h-4 text-rose-600" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-black uppercase text-rose-700 tracking-wider">
                        STATUS: DOKUMEN RESMI TERSIMPAN PERMANEN (FINAL)
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300 uppercase">
                        Terkunci Mutlak
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Dikunci oleh: <span className="font-bold text-slate-900">{sheet.finalizedBy || 'Guru Pengampu'}</span>
                      {sheet.finalizedAt && ` • ${new Date(sheet.finalizedAt).toLocaleString('id-ID')}`}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-300 flex items-center justify-center text-emerald-600 shrink-0">
                    <FileCheck className="w-4 h-4 text-emerald-600" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <span className="text-xs font-bold text-slate-800">
                        {isAutosaving
                          ? 'Sistem sedang menyimpan draf nilai otomatis...'
                          : lastAutosavedTime
                          ? `Draf Tersimpan Otomatis (pukul ${lastAutosavedTime})`
                          : 'Draf Nilai Siswa Aktif (Dapat diedit bebas)'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Sistem mencatat setiap perubahan nilai secara real-time. Klik "Kunci Final" jika nilai sudah tuntas.
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isSheetFinalLocked ? (
                isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={() => setAdminOverrideEdit((v) => !v)}
                      className={`px-3 py-2 rounded-xl font-black text-xs flex items-center gap-1.5 transition-all cursor-pointer border ${
                        adminOverrideEdit
                          ? 'bg-emerald-600 text-white border-emerald-700 shadow-md'
                          : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border-indigo-300'
                      }`}
                      title="Izinkan Administrator mengubah angka nilai langsung pada lembar FINAL tanpa membuka kunci guru"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>{adminOverrideEdit ? 'Mode Edit Admin Aktif' : 'Edit Langsung (Admin)'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleUnlockAdmin}
                      className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-md active:scale-95"
                      title="Buka kunci dokumen nilai ke DRAFT (Wewenang Khusus Administrator)"
                    >
                      <LockOpen className="w-4 h-4" />
                      <span>Buka Kunci ke DRAFT</span>
                    </button>
                  </>
                )
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleSaveDraftManual}
                    className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
                    title="Simpan perubahan draf nilai saat ini"
                  >
                    <Save className="w-3.5 h-3.5 text-slate-600" />
                    <span>Simpan Draf Sekarang</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsPermanentLockModalOpen(true)}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-rose-600 via-rose-700 to-red-700 hover:from-rose-500 hover:to-red-600 text-white font-black text-xs flex items-center gap-2 transition-all cursor-pointer shadow-md active:scale-95"
                    title="Kunci seluruh nilai siswa secara permanen dengan modal konfirmasi penting"
                  >
                    <Lock className="w-3.5 h-3.5 text-rose-200" />
                    <span>Kunci &amp; Simpan Permanen (Final)</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* TAB NAVIGATION BUTTONS (HANYA DITAMPILKAN JIKA showTabs = true)          */}
      {/* ========================================================================= */}
      {showTabs && (
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
          <button
            type="button"
            onClick={() => handleSwitchTab('tab1')}
            className={`px-4 py-2.5 rounded-2xl font-black text-xs transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'tab1'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <Calculator className="w-4 h-4" />
            <span>REKAP NILAI RAPOR (SUMATIF &amp; AKHIR)</span>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchTab('tab2')}
            className={`px-4 py-2.5 rounded-2xl font-black text-xs transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'tab2'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>PENILAIAN PENGETAHUAN &amp; CAPAIAN KOMPETENSI</span>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchTab('tab3')}
            className={`px-4 py-2.5 rounded-2xl font-black text-xs transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'tab3'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>FINAL NILAI RAPOR (SIAP CETAK &amp; EKSPOR)</span>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchTab('tab4')}
            className={`px-4 py-2.5 rounded-2xl font-black text-xs transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'tab4'
                ? 'bg-amber-500 text-slate-950 shadow-md'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <Table className="w-4 h-4" />
            <span>LEGER NILAI SISWA (SELURUH MAPEL)</span>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchTab('tab_erapor')}
            className={`px-3.5 py-2.5 rounded-2xl font-bold text-xs transition-all flex items-center gap-1.5 cursor-pointer ml-auto ${
              activeTab === 'tab_erapor'
                ? 'bg-gradient-to-r from-blue-700 to-indigo-700 text-white shadow-md ring-2 ring-blue-300'
                : 'bg-white text-blue-900 hover:bg-blue-50 border border-blue-200'
            }`}
          >
            <CheckSquare className="w-4 h-4 text-cyan-500" />
            <span>FORMAT RESMI E-RAPOR SMA</span>
            <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-cyan-400 text-slate-950 uppercase">Kemendikbud</span>
          </button>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 1: REKAP NILAI RAPORT (Kalkulasi Sumatif & Akhir)                     */}
      {/* ========================================================================= */}
      {activeTab === 'tab1' && (
        <div className="bg-white p-5 sm:p-6 rounded-3xl border border-slate-200 shadow-sm space-y-6">
          {/* Header Informasi 2 Kolom (Kiri & Kanan) */}
          <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-semibold">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between border-b border-slate-200 pb-1">
                <span className="text-slate-600 font-bold uppercase">MATA PELAJARAN :</span>
                <span className="font-extrabold text-slate-900">{sheet.mataPelajaran}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600 font-bold uppercase">KELAS :</span>
                <span className="font-extrabold text-indigo-700">{sheet.kelas} ({fase})</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between border-b border-slate-200 pb-1">
                <span className="text-slate-600 font-bold uppercase">GURU :</span>
                <span className="font-extrabold text-slate-900">{formatAcademicTitles(sheet.guruName)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600 font-bold uppercase">KKTP :</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    disabled={isLocked}
                    value={sheet.kktp}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 75;
                      const updated = { ...sheet, kktp: val };
                      setSheet(updated);
                      saveGradeRecapSheet(updated);
                    }}
                    className="w-16 p-1 text-center bg-amber-100 border border-amber-300 rounded-lg font-black text-amber-950 focus:ring-2 focus:ring-amber-500 outline-none disabled:opacity-50"
                  />
                  <span className="text-slate-400 font-bold">/ 100</span>
                </div>
              </div>
            </div>
          </div>

          {/* Sub-Header: Active TP Count Control, Mode Notice, and Manual Actions (Disusun 2 Baris Rapi) */}
          <div className="bg-slate-50/90 p-3.5 rounded-2xl border border-slate-200 space-y-2.5 text-xs">
            {/* Baris Atas: Pengaturan Jumlah TP & Status Mode Input */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-slate-700">Jumlah Kolom TP:</span>
                  <div className="flex items-center gap-1 bg-amber-50 p-1 rounded-xl border border-amber-300">
                    <button
                      type="button"
                      disabled={isLockedOrFinal || activeTPCount <= 1}
                      onClick={handleRemoveTP}
                      className="w-7 h-7 rounded-lg bg-white border border-amber-300 flex items-center justify-center font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-40 cursor-pointer transition-colors"
                      title="Kurangi kolom TP (minimal 1 TP)"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-2.5 font-black text-amber-950 text-xs tabular-nums">{activeTPCount} TP</span>
                    <button
                      type="button"
                      disabled={isLockedOrFinal}
                      onClick={handleAddTP}
                      className="w-7 h-7 rounded-lg bg-amber-500 border border-amber-600 flex items-center justify-center font-bold text-white hover:bg-amber-600 disabled:opacity-40 cursor-pointer shadow-2xs transition-colors"
                      title="Tambah kolom TP (tanpa batas)"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-slate-600 font-medium">
                  <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-cyan-50 text-cyan-800 border border-cyan-200 font-bold">
                    <Zap className="w-3 h-3 text-cyan-600" />
                    Tarik Otomatis
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-purple-50 text-purple-800 border border-purple-200 font-bold">
                    <Edit3 className="w-3 h-3 text-purple-600" />
                    Input Manual (Inline)
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => setIsManualBatchModalOpen(true)}
                  className="px-3 py-1.5 rounded-xl bg-purple-100 hover:bg-purple-200 text-purple-900 border border-purple-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  title="Buka form tempel data massal dari Excel"
                >
                  <ClipboardPaste className="w-3.5 h-3.5 text-purple-700" />
                  <span>Tempel Excel Cepat</span>
                </button>
              </div>
            </div>

            {/* Baris Bawah: Pencarian Siswa & Impor File Excel */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2 border-t border-slate-200/80">
              <div className="relative flex-1 min-w-0 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama siswa pada kelas ini..."
                  className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500 text-xs shadow-2xs"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold text-xs transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs shrink-0">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                  <span>Impor File Excel</span>
                  <input type="file" accept=".xlsx, .xls, .csv" onChange={handleExcelImport} className="hidden" disabled={isLockedOrFinal} />
                </label>

                <button
                  type="button"
                  onClick={handleOpenTab1Preview}
                  className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  title="Pratinjau dokumen PDF Rekap Nilai Rapor"
                >
                  <Eye className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Pratinjau PDF</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadTab1PDF}
                  className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  title="Unduh file PDF Rekap Nilai Rapor"
                >
                  <Printer className="w-3.5 h-3.5 text-slate-100" />
                  <span>Ekspor PDF</span>
                </button>

                {searchQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-xs cursor-pointer"
                  >
                    Reset Filter
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Panel Parameter Absen, Katrol, Penyanding Nilai & Validasi Kelas X */}
          <div className="p-3.5 bg-gradient-to-r from-slate-50 via-indigo-50/40 to-amber-50/40 rounded-2xl border border-slate-200 space-y-3 text-xs">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              {/* Box 1: Sinkronisasi Otomatis Portal Absensi (W8:W9 & Kolom O) */}
              <div className="p-3 bg-white rounded-xl border border-sky-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="font-black text-slate-800 uppercase text-[11px]">
                      Kehadiran ({sheetCalc.weightAbsenPercent}% NA)
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                        isAutoAbsenEnabled
                          ? portalAttendanceSync.totalSessions > 0
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {isAutoAbsenEnabled ? (
                        <>
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                          <span>Tersinkronisasi dengan Portal Absensi</span>
                        </>
                      ) : (
                        <span>Mode Manual Aktif</span>
                      )}
                    </span>
                  </div>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-900">
                    Total Pertemuan (W9)
                  </span>
                </div>

                {/* Info Sumber & Timestamp */}
                <div className="flex flex-wrap items-center justify-between gap-1 text-[10.5px] text-slate-600 bg-sky-50/60 px-2.5 py-1.5 rounded-lg border border-sky-100">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-sky-900">
                      {portalAttendanceSync.resolvedSourceUsed === 'jurnal_mapel'
                        ? `Jurnal Mapel (${portalAttendanceSync.jurnalSessionCount} sesi)`
                        : portalAttendanceSync.resolvedSourceUsed === 'daily_class'
                        ? `Absensi Harian (${portalAttendanceSync.dailySessionCount} hari)`
                        : 'Belum ada sesi di Portal'}
                    </span>
                    <span className="text-slate-400">&bull;</span>
                    <span className="text-slate-500">
                      Diperbarui: {formatSyncTimestampID(sheet.attendanceSyncConfig?.lastSyncedAt || portalAttendanceSync.syncedAt)}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={isLockedOrFinal}
                    onClick={() => handleForceSyncPortalAttendance(false)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white font-bold text-[10.5px] cursor-pointer disabled:opacity-40 transition-colors"
                    title="Tarik & hitung ulang data kehadiran terbaru dari Portal Absensi"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Sinkronkan Sekarang</span>
                  </button>
                </div>

                {/* W9 Control & Source Switcher */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1">
                    {isTotalAbsenManual || !isAutoAbsenEnabled ? (
                      <>
                        <input
                          type="number"
                          min={0}
                          max={120}
                          disabled={isLockedOrFinal}
                          value={sheet.totalAbsenPertemuan ?? 0}
                          onChange={(e) => {
                            const parsed = parseSafeGradeInput(e.target.value, { min: 0, max: 120, round: true });
                            if (parsed === undefined) return;
                            const val = parsed ?? 0;
                            const updated: SubjectGradeRecapSheet = {
                              ...sheet,
                              totalAbsenPertemuan: val,
                              updatedAtMs: Date.now(),
                              attendanceSyncConfig: {
                                ...(sheet.attendanceSyncConfig || {}),
                                isTotalAbsenManual: true,
                              },
                            };
                            sheetRef.current = updated;
                            setSheet(updated);
                            saveGradeRecapSheet(updated);
                          }}
                          className="w-14 p-1.5 text-center bg-amber-50 border border-amber-400 rounded-lg font-black text-amber-950 outline-none disabled:opacity-50"
                          title="Total pertemuan (diubah manual)"
                        />
                        {isAutoAbsenEnabled && (
                          <button
                            type="button"
                            disabled={isLockedOrFinal}
                            onClick={() =>
                              handleUpdateAttendanceSyncConfig({ isTotalAbsenManual: false }, true)
                            }
                            className="px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 font-bold text-[10px] flex items-center gap-1 cursor-pointer"
                            title={`Kembalikan W9 ke jumlah sesi Portal (${portalAttendanceSync.totalSessions})`}
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reset W9</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <div className="flex items-center gap-1 bg-sky-50 border border-sky-200 rounded-lg px-2 py-1">
                        <Lock className="w-3 h-3 text-sky-600 shrink-0" />
                        <span className="font-black text-sky-950 text-xs tabular-nums min-w-[1.5rem] text-center">
                          {sheetCalc.totalAbsenPertemuan}
                        </span>
                        <button
                          type="button"
                          disabled={isLockedOrFinal}
                          onClick={() =>
                            handleUpdateAttendanceSyncConfig({ isTotalAbsenManual: true }, true)
                          }
                          className="ml-1 text-[10px] font-bold text-sky-700 hover:text-sky-900 underline cursor-pointer disabled:opacity-40"
                          title="Buka kunci Total Pertemuan (W9) untuk ubah manual"
                        >
                          Ubah
                        </button>
                      </div>
                    )}
                  </div>

                  <select
                    disabled={isLockedOrFinal}
                    value={sheet.attendanceSyncConfig?.sourceMode || 'auto'}
                    onChange={(e) =>
                      handleUpdateAttendanceSyncConfig(
                        { sourceMode: e.target.value as AttendanceSyncSourceMode, autoSyncEnabled: true },
                        true
                      )
                    }
                    className="flex-1 min-w-0 sm:min-w-[130px] p-1.5 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-800 text-[10.5px] outline-none cursor-pointer disabled:opacity-50"
                    title="Pilih sumber data Portal Absensi untuk Rekap Nilai"
                  >
                    <option value="auto">
                      Otomatis (Mapel: {portalAttendanceSync.jurnalSessionCount} • Harian: {portalAttendanceSync.dailySessionCount})
                    </option>
                    <option value="jurnal_mapel">
                      Jurnal Mapel ({portalAttendanceSync.jurnalSessionCount} sesi)
                    </option>
                    <option value="daily_class">
                      Absensi Harian Kelas ({portalAttendanceSync.dailySessionCount} hari)
                    </option>
                  </select>

                  {hasAnyManualAbsenOverride && (
                    <button
                      type="button"
                      disabled={isLockedOrFinal}
                      onClick={() => handleForceSyncPortalAttendance(true)}
                      className="px-2 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 font-bold text-[10px] flex items-center gap-1 cursor-pointer disabled:opacity-40"
                      title="Hapus semua editan manual pada Total Pertemuan & baris siswa dan kembalikan 100% ke data Portal Absensi"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset Semua ke Portal</span>
                    </button>
                  )}
                </div>

                {/* Audit Warning Banner (Unmatched portal entries / students without portal history) */}
                {(portalAttendanceSync.unmatchedPortalStudents.length > 0 ||
                  (portalAttendanceSync.totalSessions > 0 && portalAttendanceSync.studentsWithoutPortalHistoryCount > 0)) && (
                  <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[10px] text-amber-900 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold flex items-center gap-1">
                        <AlertCircle className="w-3 h-3 text-amber-600 shrink-0" />
                        <span>
                          Audit Absensi:{' '}
                          {portalAttendanceSync.studentsWithoutPortalHistoryCount > 0
                            ? `${portalAttendanceSync.studentsWithoutPortalHistoryCount} siswa belum ada riwayat portal`
                            : ''}
                          {portalAttendanceSync.studentsWithoutPortalHistoryCount > 0 &&
                          portalAttendanceSync.unmatchedPortalStudents.length > 0
                            ? ' • '
                            : ''}
                          {portalAttendanceSync.unmatchedPortalStudents.length > 0
                            ? `${portalAttendanceSync.unmatchedPortalStudents.length} entri portal tidak cocok dengan kelas`
                            : ''}
                        </span>
                      </span>
                      {portalAttendanceSync.unmatchedPortalStudents.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowAttendanceAuditDetails((v) => !v)}
                          className="font-black underline text-amber-800 hover:text-amber-950 cursor-pointer shrink-0"
                        >
                          {showAttendanceAuditDetails ? 'Tutup' : 'Detail'}
                        </button>
                      )}
                    </div>
                    {showAttendanceAuditDetails && portalAttendanceSync.unmatchedPortalStudents.length > 0 && (
                      <ul className="pl-4 list-disc text-[9.5px] text-amber-800 space-y-0.5 max-h-20 overflow-y-auto">
                        {portalAttendanceSync.unmatchedPortalStudents.map((u, i) => (
                          <li key={`${u.portalStudentId}_${i}`}>
                            {u.portalName} {u.nisn ? `(NISN ${u.nisn})` : ''} — {u.occurrences}x tercatat di portal (tidak ada di daftar siswa {selectedClass})
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              {/* Box 2: Parameter Katrol (U12:U15) */}
              <div className="p-3 bg-white rounded-xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 font-black text-slate-800 uppercase text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={isLockedOrFinal}
                      checked={sheet.useKatrol !== false}
                      onChange={(e) => {
                        const updated = { ...sheet, useKatrol: e.target.checked };
                        setSheet(updated);
                        saveGradeRecapSheet(updated);
                      }}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>Rumus Katrol (NAR)</span>
                  </label>
                  <div className="flex items-center gap-1.5 text-[10px] font-bold">
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">MAX: {sheetCalc.maxNa.toFixed(1)}</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">MIN: {sheetCalc.minNa.toFixed(1)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1 flex-1 min-w-0">
                    <span className="text-[10.5px] font-bold text-slate-600 shrink-0">KKM:</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      disabled={isLockedOrFinal || sheet.useKatrol === false}
                      value={sheet.katrolKkm ?? sheet.kktp ?? 78}
                      onChange={(e) => {
                        const val = Math.max(0, Math.min(100, Number(e.target.value) || 78));
                        const updated = { ...sheet, katrolKkm: val };
                        setSheet(updated);
                        saveGradeRecapSheet(updated);
                      }}
                      className="w-14 p-1 text-center bg-amber-50 border border-amber-300 rounded-lg font-black text-amber-950 outline-none disabled:opacity-40"
                    />
                  </div>
                  <div className="flex items-center gap-1 flex-1 min-w-0">
                    <span className="text-[10.5px] font-bold text-slate-600 shrink-0">Harapan:</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      disabled={isLockedOrFinal || sheet.useKatrol === false}
                      value={sheet.katrolNilaiHarapan ?? 90}
                      onChange={(e) => {
                        const val = Math.max(0, Math.min(100, Number(e.target.value) || 90));
                        const updated = { ...sheet, katrolNilaiHarapan: val };
                        setSheet(updated);
                        saveGradeRecapSheet(updated);
                      }}
                      className="w-14 p-1 text-center bg-emerald-50 border border-emerald-300 rounded-lg font-black text-emerald-950 outline-none disabled:opacity-40"
                    />
                  </div>
                </div>
              </div>

              {/* Box 3: Penyanding Nilai (Leger Panduan) */}
              <div className="p-3 bg-white rounded-xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-black text-slate-800 uppercase text-[11px]">Penyanding Leger Panduan</span>
                  {activeGuideLeger && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900">
                      {activeGuideLeger.totalMatchedStudents}/{activeGuideLeger.totalStudentsImported} Cocok
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    value={selectedGuideLegerId || (activeGuideLeger ? activeGuideLeger.id : 'NONE')}
                    onChange={(e) => setSelectedGuideLegerId(e.target.value)}
                    className="flex-1 min-w-0 p-1.5 bg-slate-50 border border-slate-300 rounded-lg font-bold text-[11px] text-slate-800 outline-none"
                  >
                    <option value="NONE">-- Nonaktif (Sembunyikan Kolom Panduan) --</option>
                    {(state.historicalLegers || []).map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.title} ({h.kelasAsal})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setIsHistoricalImportOpen(true)}
                    className="px-2 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] cursor-pointer shrink-0"
                    title="Unggah Leger Panduan Excel baru"
                  >
                    + Unggah
                  </button>
                </div>
                {activeGuideLeger && (
                  <p className="text-[10px] text-slate-500 break-words [overflow-wrap:anywhere]">
                    Mapel Panduan: <strong className="text-slate-800">{activeGuideSubjectKey || 'Tidak ditemukan di sheet panduan'}</strong>
                  </p>
                )}
              </div>
            </div>

            {/* Real-Time Status & Warning Banner Aturan Kelas X (Nilai 78/79 <= 3) */}
            {sheetCalc.kelasXValidation.isKelasX && (
              sheetCalc.kelasXValidation.isExceeded ? (
                <div className="p-3 rounded-xl bg-rose-50 border-2 border-rose-300 text-rose-950 space-y-2 shadow-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-black text-xs text-rose-900">
                      <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>
                        PERINGATAN ATURAN KELAS X: {sheetCalc.kelasXValidation.count78And79} siswa bernilai akhir 78 atau 79 (Maksimal 3 siswa, kelebihan {sheetCalc.kelasXValidation.excessCount} siswa).
                      </span>
                    </div>
                    <span className="px-2 py-0.5 rounded-lg bg-rose-600 text-white font-black text-[10px] uppercase shrink-0">
                      Wajib Penyesuaian NILAI DEAL / Katrol
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {sheetCalc.kelasXValidation.affectedStudents.map((st) => (
                      <span key={st.studentId} className="px-2 py-0.5 rounded-lg bg-white border border-rose-300 text-[10.5px] font-bold text-rose-900">
                        {st.studentName} ({st.score})
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between text-[11px] font-bold text-emerald-900">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>Validasi Khusus Kelas X Terpenuhi (Batas maksimal 3 siswa bernilai akhir 78/79)</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-lg bg-emerald-200/70 text-emerald-950 font-black">
                    {sheetCalc.kelasXValidation.count78And79} / 3 Siswa
                  </span>
                </div>
              )
            )}
          </div>

          {/* Table Spreadsheet View (Exact Sheet 1: REKAPAN NILAI RAPORT) */}
          <div className="overflow-x-auto rounded-2xl border border-slate-300 shadow-xs">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-800 text-white font-black text-center uppercase tracking-wider">
                  <th rowSpan={2} className="p-2 border border-slate-700 w-10">No</th>
                  <th rowSpan={2} className="p-2 border border-slate-700 min-w-[190px] text-left">Nama</th>
                  <th rowSpan={2} className="p-2 border border-slate-700 w-16">Kelas</th>
                  <th colSpan={activeTPCount} className="p-2 border border-slate-700 bg-amber-600/95 text-amber-100">
                    NILAI SUMATIF
                  </th>
                  <th rowSpan={2} className="p-2 border border-slate-700 bg-blue-700 text-white w-16" title={`Rata-rata TP (Bobot ${sheetCalc.weightTPPercent}% NA)`}>
                    NRH
                  </th>
                  <th colSpan={2} className="p-2 border border-slate-700 bg-indigo-700 text-indigo-100">
                    NS
                  </th>
                  <th rowSpan={2} className="p-2 border border-slate-700 bg-blue-700 text-white w-16" title={`Rata-rata PTS & PAS (Bobot ${sheetCalc.weightSemesterPercent}% NA)`}>
                    NRS
                  </th>
                  <th rowSpan={2} className="p-2 border border-slate-700 bg-sky-700 text-white w-20" title={`Jumlah Kehadiran dari ${sheetCalc.totalAbsenPertemuan} Pertemuan`}>
                    Jml Absen
                  </th>
                  <th rowSpan={2} className="p-2 border border-slate-700 bg-sky-800 text-white w-20" title={`Nilai Absen = (Jml/${sheetCalc.totalAbsenPertemuan})*100 (Bobot ${sheetCalc.weightAbsenPercent}% NA)`}>
                    N. Absen
                  </th>
                  <th rowSpan={2} className="p-2 border border-slate-700 bg-orange-500 text-slate-950 font-black w-16" title="Nilai Akhir Mentah (50% NRH + 30% NRS + 20% Absen)">
                    NA
                  </th>
                  <th rowSpan={2} className="p-2 border border-slate-700 bg-amber-400 text-slate-950 font-black w-16" title="Nilai Akhir Raport (Katrol)">
                    NAR
                  </th>
                  <th rowSpan={2} className="p-2 border border-slate-700 bg-emerald-600 text-white font-black w-20" title="Nilai Deal Final (Isi jika ada penyesuaian manual)">
                    NILAI DEAL
                  </th>
                  {activeGuideLeger && (
                    <>
                      <th rowSpan={2} className="p-2 border border-slate-700 bg-teal-700 text-teal-100 w-20" title={`Nilai pada ${activeGuideLeger.title}`}>
                        Panduan
                      </th>
                      <th rowSpan={2} className="p-2 border border-slate-700 bg-teal-800 text-teal-100 w-16" title="Selisih (Nilai Final - Nilai Panduan)">
                        Δ
                      </th>
                    </>
                  )}
                  {isAdmin && (
                    <th rowSpan={2} className="p-2 border border-slate-700 bg-rose-900 text-rose-100 w-16 text-center" title="Hapus atau kosongkan nilai siswa ini (Khusus Administrator)">
                      Aksi
                    </th>
                  )}
                </tr>
                <tr className="bg-slate-700 text-white font-bold text-center text-[11px]">
                  {activeTPKeys.map((k, i) => (
                    <th key={k} className="p-1.5 border border-slate-600 bg-amber-500/20 text-amber-200 w-14">
                      TP {i + 1}
                    </th>
                  ))}
                  <th className="p-1.5 border border-slate-600 bg-indigo-600/30 text-indigo-200 w-14">PTS</th>
                  <th className="p-1.5 border border-slate-600 bg-indigo-600/30 text-indigo-200 w-14">PAS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-semibold text-slate-800">
                {paginatedRecords.length === 0 ? (
                  <tr>
                    <td colSpan={(activeGuideLeger ? 13 : 11) + activeTPCount + (isAdmin ? 1 : 0)} className="p-8 text-center text-slate-500 italic">
                      Tidak ada data siswa ditemukan untuk kelas {selectedClass}.
                    </td>
                  </tr>
                ) : (
                  paginatedRecords.map((r, idx) => {
                    const rowNumber = isAll ? idx + 1 : (safeCurrentPage - 1) * pageSize + idx + 1;
                    const {
                      nrh,
                      nrs,
                      nilaiAbsen,
                      na,
                      nar,
                      nilaiFinal,
                      isKelasX78Or79,
                    } = calculateStudentAverages(r);
                    const kktp = sheet.kktp || 78;
                    const effectiveScore = nilaiFinal ?? nar;
                    const isBelowKKTP = typeof effectiveScore === 'number' && effectiveScore < kktp;

                    const guideRow = activeGuideLeger
                      ? findMatchingGuideRow(
                          { id: r.studentId, nisn: r.nisn || studentNisnMap.get(r.studentId), nama: r.studentName },
                          activeGuideLeger
                        )
                      : null;
                    const guideScore =
                      guideRow && activeGuideSubjectKey ? guideRow.scores?.[activeGuideSubjectKey] ?? null : null;
                    const diffGuide =
                      typeof nilaiFinal === 'number' && typeof guideScore === 'number'
                        ? Math.round((nilaiFinal - guideScore) * 10) / 10
                        : null;

                    return (
                      <tr
                        key={r.studentId}
                        className={`transition-colors ${
                          isKelasX78Or79 ? 'bg-rose-50/70 hover:bg-rose-100/70' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="p-2 text-center text-slate-500 border border-slate-200 font-bold">{rowNumber}</td>
                        <td className="p-2 border border-slate-200 font-bold text-slate-900">
                          <div className="flex items-center justify-between gap-1.5">
                            <span>{r.studentName}</span>
                            {isKelasX78Or79 && (
                              <span
                                className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-black shrink-0"
                                title="Termasuk dalam kelompok nilai 78/79 Kelas X"
                              >
                                {nilaiFinal}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-2 text-center border border-slate-200 text-slate-600">{r.kelas}</td>

                        {/* Active TP Input Columns */}
                        {activeTPKeys.map((tpKey) => {
                          const isManual = Boolean(r.manualFlags?.[tpKey]);
                          const syncSource = r.syncSources?.[tpKey];
                          return (
                            <td key={tpKey} className="p-1 text-center border border-slate-200 bg-amber-50/50 relative group">
                              <div className="relative flex items-center justify-center">
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  disabled={isLockedOrFinal}
                                  data-row={rowNumber - 1}
                                  data-col={tpKey}
                                  value={r.tpScores[tpKey] ?? ''}
                                  onChange={(e) => handleScoreChange(r.studentId, tpKey, e.target.value)}
                                  onKeyDown={(e) => handleCellKeyDown(e, rowNumber - 1, tpKey)}
                                  placeholder="-"
                                  className="w-12 text-center py-1 bg-white border border-amber-300 rounded font-bold text-slate-900 focus:ring-2 focus:ring-amber-500 outline-none disabled:opacity-50 text-xs"
                                />
                                {syncSource && !isManual && (
                                  <span
                                    className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-cyan-500 rounded-full border border-white shadow-2xs pointer-events-none"
                                    title={`Ditarik otomatis dari: ${syncSource}`}
                                  />
                                )}
                                {isManual && (
                                  <span
                                    className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-purple-500 rounded-full border border-white shadow-2xs pointer-events-none"
                                    title="Diinput/diedit secara manual"
                                  />
                                )}
                              </div>
                            </td>
                          );
                        })}

                        {/* NRH (Rata-rata TP) */}
                        <td className="p-2 text-center border border-slate-200 bg-blue-50 font-black text-blue-900 text-xs">
                          {nrh !== null ? nrh.toFixed(1) : '-'}
                        </td>

                        {/* PTS Input */}
                        <td className="p-1 text-center border border-slate-200 bg-indigo-50/30">
                          <div className="relative flex items-center justify-center">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              disabled={isLockedOrFinal}
                              data-row={rowNumber - 1}
                              data-col="PTS"
                              value={r.ptsScore ?? ''}
                              onChange={(e) => handleScoreChange(r.studentId, 'PTS', e.target.value)}
                              onKeyDown={(e) => handleCellKeyDown(e, rowNumber - 1, 'PTS')}
                              placeholder="-"
                              className="w-12 text-center py-1 bg-white border border-indigo-200 rounded font-bold text-indigo-900 focus:ring-2 focus:ring-indigo-500 outline-none disabled:opacity-50 text-xs"
                            />
                            {r.syncSources?.['PTS'] && !r.manualFlags?.['PTS'] && (
                              <span
                                className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-cyan-500 rounded-full border border-white shadow-2xs pointer-events-none"
                                title={`Ditarik otomatis dari: ${r.syncSources['PTS']}`}
                              />
                            )}
                            {r.manualFlags?.['PTS'] && (
                              <span
                                className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-purple-500 rounded-full border border-white shadow-2xs pointer-events-none"
                                title="Diinput manual"
                              />
                            )}
                          </div>
                        </td>

                        {/* PAS Input */}
                        <td className="p-1 text-center border border-slate-200 bg-indigo-50/30">
                          <div className="relative flex items-center justify-center">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              disabled={isLockedOrFinal}
                              data-row={rowNumber - 1}
                              data-col="PAS"
                              value={r.pasScore ?? ''}
                              onChange={(e) => handleScoreChange(r.studentId, 'PAS', e.target.value)}
                              onKeyDown={(e) => handleCellKeyDown(e, rowNumber - 1, 'PAS')}
                              placeholder="-"
                              className="w-12 text-center py-1 bg-white border border-indigo-200 rounded font-bold text-indigo-900 focus:ring-2 focus:ring-indigo-500 outline-none disabled:opacity-50 text-xs"
                            />
                            {r.syncSources?.['PAS'] && !r.manualFlags?.['PAS'] && (
                              <span
                                className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-cyan-500 rounded-full border border-white shadow-2xs pointer-events-none"
                                title={`Ditarik otomatis dari: ${r.syncSources['PAS']}`}
                              />
                            )}
                            {r.manualFlags?.['PAS'] && (
                              <span
                                className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-purple-500 rounded-full border border-white shadow-2xs pointer-events-none"
                                title="Diinput manual"
                              />
                            )}
                          </div>
                        </td>

                        {/* NRS Semester */}
                        <td className="p-2 text-center border border-slate-200 bg-blue-50 font-black text-blue-900 text-xs">
                          {nrs !== null ? Math.round(nrs) : '-'}
                        </td>

                        {/* Jumlah Absen (Auto-Sync dari Portal Absensi + Breakdown Popover + Controlled Manual Override) */}
                        <td className="p-1 text-center border border-slate-200 bg-sky-50/50 relative">
                          {(() => {
                            const breakdown =
                              portalAttendanceSync.byStudentId.get(r.studentId) || r.attendanceBreakdown;
                            const isManualAbsen = Boolean(r.manualFlags?.['ABSEN']);
                            const isPopoverOpen = openAbsenPopoverId === r.studentId;
                            const displayAbsen =
                              typeof r.absenCount === 'number' && !isNaN(r.absenCount)
                                ? Number.isInteger(r.absenCount)
                                  ? r.absenCount
                                  : r.absenCount.toFixed(1)
                                : 0;

                            return (
                              <div className="relative flex flex-col items-center justify-center gap-0.5">
                                {isManualAbsen || !isAutoAbsenEnabled ? (
                                  <div className="flex items-center justify-center gap-0.5">
                                    <input
                                      type="number"
                                      min={0}
                                      step="0.5"
                                      max={sheetCalc.totalAbsenPertemuan > 0 ? sheetCalc.totalAbsenPertemuan : 100}
                                      disabled={isLockedOrFinal}
                                      data-row={rowNumber - 1}
                                      data-col="ABSEN"
                                      value={r.absenCount ?? ''}
                                      onChange={(e) => handleScoreChange(r.studentId, 'ABSEN', e.target.value)}
                                      onKeyDown={(e) => handleCellKeyDown(e, rowNumber - 1, 'ABSEN')}
                                      placeholder={String(sheetCalc.totalAbsenPertemuan)}
                                      className="w-11 text-center py-0.5 bg-amber-50 border border-amber-400 rounded font-black text-amber-950 focus:ring-2 focus:ring-amber-500 outline-none disabled:opacity-50 text-xs"
                                    />
                                    {isAutoAbsenEnabled && !isLockedOrFinal && (
                                      <button
                                        type="button"
                                        onClick={() => handleResetStudentAbsenToPortal(r.studentId)}
                                        className="p-0.5 rounded bg-slate-100 hover:bg-sky-100 text-slate-600 hover:text-sky-800 border border-slate-300 cursor-pointer"
                                        title={`Reset ke Data Portal (${breakdown?.weightedPresence ?? 0})`}
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setOpenAbsenPopoverId(isPopoverOpen ? null : r.studentId)
                                    }
                                    className={`inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md border text-xs font-black transition-all cursor-pointer ${
                                      breakdown && !breakdown.hasPortalHistory && portalAttendanceSync.totalSessions > 0
                                        ? 'bg-slate-100 border-slate-300 text-slate-600 hover:bg-slate-200'
                                        : 'bg-sky-100/80 border-sky-300 text-sky-950 hover:bg-sky-200/80'
                                    }`}
                                    title={
                                      breakdown
                                        ? breakdown.hasPortalHistory
                                          ? `Klik untuk rincian H/S/I/A/D (${breakdown.hadir}H ${breakdown.sakit}S ${breakdown.izin}I ${breakdown.alpha}A ${breakdown.dispensasi}D)`
                                          : 'Belum ada riwayat absensi di portal (klik untuk rincian atau ubah manual)'
                                        : 'Klik untuk rincian absensi'
                                    }
                                  >
                                    <span>{displayAbsen}</span>
                                    <Info className="w-3 h-3 text-sky-600 shrink-0" />
                                  </button>
                                )}

                                {isManualAbsen && (
                                  <span className="px-1 py-0 rounded bg-amber-200 text-amber-950 text-[8.5px] font-black uppercase tracking-tight">
                                    Manual
                                  </span>
                                )}
                                {!isManualAbsen &&
                                  breakdown &&
                                  !breakdown.hasPortalHistory &&
                                  portalAttendanceSync.totalSessions > 0 && (
                                    <span
                                      className="px-1 py-0 rounded bg-slate-200 text-slate-600 text-[8px] font-bold leading-tight"
                                      title="Belum ada riwayat absensi di portal untuk siswa ini"
                                    >
                                      Belum ada riwayat
                                    </span>
                                  )}

                                {/* Popover Rincian Status Absensi */}
                                {isPopoverOpen && (
                                  <div
                                    className="fixed sm:absolute z-40 top-full left-1/2 -translate-x-1/2 mt-1 w-64 p-3 rounded-xl bg-white border border-slate-300 shadow-xl text-left text-[11px] space-y-2"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                                      <span className="font-black text-slate-900 truncate">{r.studentName}</span>
                                      <button
                                        type="button"
                                        onClick={() => setOpenAbsenPopoverId(null)}
                                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>

                                    {breakdown && breakdown.hasPortalHistory ? (
                                      <>
                                        <div className="grid grid-cols-3 gap-1 text-[10px] font-bold">
                                          <div className="px-1.5 py-1 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-center">
                                            Hadir: {breakdown.hadir}
                                          </div>
                                          <div className="px-1.5 py-1 rounded bg-cyan-50 text-cyan-800 border border-cyan-200 text-center">
                                            Dispen: {breakdown.dispensasi}
                                          </div>
                                          <div className="px-1.5 py-1 rounded bg-orange-50 text-orange-800 border border-orange-200 text-center">
                                            Telat: {breakdown.terlambat}
                                          </div>
                                          <div className="px-1.5 py-1 rounded bg-blue-50 text-blue-800 border border-blue-200 text-center">
                                            Sakit: {breakdown.sakit}
                                          </div>
                                          <div className="px-1.5 py-1 rounded bg-amber-50 text-amber-800 border border-amber-200 text-center">
                                            Izin: {breakdown.izin}
                                          </div>
                                          <div className="px-1.5 py-1 rounded bg-rose-50 text-rose-800 border border-rose-200 text-center">
                                            Alpha: {breakdown.alpha}
                                          </div>
                                        </div>
                                        <p className="text-[10px] text-slate-600">
                                          Kehadiran terbobot: <strong className="text-sky-800">{breakdown.weightedPresence}</strong> / {sheetCalc.totalAbsenPertemuan} sesi
                                        </p>
                                      </>
                                    ) : (
                                      <p className="text-[10.5px] text-slate-600 italic bg-slate-50 p-2 rounded-lg border border-slate-200">
                                        Belum ada riwayat absensi di portal untuk siswa ini pada periode aktif.
                                      </p>
                                    )}

                                    {!isLockedOrFinal && (
                                      <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-slate-100">
                                        <button
                                          type="button"
                                          onClick={() => handleEnableStudentAbsenManual(r.studentId)}
                                          className="px-2 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 font-bold text-[10px] flex items-center gap-1 cursor-pointer"
                                        >
                                          <Edit3 className="w-3 h-3" />
                                          <span>Ubah Manual</span>
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </td>

                        {/* Nilai Absen Siswa */}
                        <td className="p-2 text-center border border-slate-200 bg-sky-50 font-black text-sky-900 text-xs">
                          {sheetCalc.totalAbsenPertemuan === 0
                            ? '-'
                            : nilaiAbsen !== null
                            ? Math.round(nilaiAbsen)
                            : 0}
                        </td>

                        {/* NA (Nilai Akhir Mentah) */}
                        <td
                          className="p-2 text-center border border-slate-200 bg-orange-50 font-black text-orange-950 text-xs"
                          title={na !== null ? `NA persis: ${na.toFixed(2)}` : undefined}
                        >
                          {na !== null ? Math.round(na) : '-'}
                        </td>

                        {/* NAR (Nilai Akhir Raport / Katrol) */}
                        <td className={`p-2 text-center border border-slate-200 font-black text-sm ${
                          isBelowKKTP ? 'bg-rose-100 text-rose-900 border-rose-300' : 'bg-amber-300 text-slate-950'
                        }`}>
                          {nar !== null ? (
                            <span className="flex items-center justify-center gap-1">
                              <span>{nar}</span>
                              {isBelowKKTP && <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />}
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>

                        {/* NILAI DEAL Input (Final manual override) */}
                        <td className="p-1 text-center border border-slate-200 bg-emerald-50/70">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            disabled={isLockedOrFinal}
                            data-row={rowNumber - 1}
                            data-col="DEAL"
                            value={r.nilaiDeal ?? ''}
                            onChange={(e) => handleScoreChange(r.studentId, 'DEAL', e.target.value)}
                            onKeyDown={(e) => handleCellKeyDown(e, rowNumber - 1, 'DEAL')}
                            placeholder={nar !== null ? String(nar) : '-'}
                            className={`w-14 text-center py-1 border rounded font-black outline-none disabled:opacity-50 text-xs ${
                              isKelasX78Or79
                                ? 'bg-rose-100 border-rose-400 text-rose-900 focus:ring-2 focus:ring-rose-500'
                                : 'bg-white border-emerald-300 text-emerald-950 focus:ring-2 focus:ring-emerald-500'
                            }`}
                          />
                        </td>

                        {/* Penyanding Nilai (Leger Panduan) */}
                        {activeGuideLeger && (
                          <>
                            <td className="p-2 text-center border border-slate-200 bg-teal-50/60 font-bold text-teal-900">
                              {guideScore !== null ? guideScore : '-'}
                            </td>
                            <td className="p-2 text-center border border-slate-200 font-black text-[11px]">
                              {diffGuide !== null ? (
                                <span
                                  className={`px-1.5 py-0.5 rounded ${
                                    diffGuide > 0
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : diffGuide < 0
                                      ? 'bg-rose-100 text-rose-800'
                                      : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {diffGuide > 0 ? `+${diffGuide}` : diffGuide}
                                </span>
                              ) : (
                                '-'
                              )}
                            </td>
                          </>
                        )}
                        {isAdmin && (
                          <td className="p-1.5 text-center border border-slate-200 bg-rose-50/30">
                            <button
                              type="button"
                              onClick={() => handleAdminResetStudentRow(r.studentId, r.studentName)}
                              className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition-colors cursor-pointer"
                              title={`Hapus / kosongkan nilai ${r.studentName} di ${sheet.mataPelajaran}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Table Pagination for Tab 1 */}
          <TablePagination
            currentPage={safeCurrentPage}
            totalPages={totalPages}
            pageSize={pageSize}
            totalItems={filteredRecords.length}
            onPageChange={(p) => setCurrentPage(p)}
            onPageSizeChange={(s) => {
              setPageSize(s);
              setCurrentPage(1);
            }}
            pageSizeOptions={[10, 25, 50, 100, -1]}
          />
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: REKAP PENILAIAN PENGETAHUAN & GENERATOR CAPAIAN KOMPETENSI         */}
      {/* ========================================================================= */}
      {activeTab === 'tab2' && (
        <div className="bg-white p-5 sm:p-6 rounded-3xl border border-slate-200 shadow-sm space-y-6">
          {/* Header Informasi & Kurikulum 2 Kolom (Kiri & Kanan) */}
          <div className="p-4 bg-amber-50/70 rounded-2xl border border-amber-200 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-semibold">
            <div className="space-y-2">
              <div className="flex items-center justify-between border-b border-amber-200 pb-1">
                <span className="text-slate-600 font-bold uppercase">NAMA GURU:</span>
                <span className="text-slate-900 font-extrabold">{formatAcademicTitles(sheet.guruName)}</span>
              </div>
              <div className="flex items-center justify-between border-b border-amber-200 pb-1">
                <span className="text-slate-600 font-bold uppercase">MATA PELAJARAN:</span>
                <span className="text-amber-950 font-extrabold">{sheet.mataPelajaran}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600 font-bold uppercase">KELAS:</span>
                <span className="text-indigo-800 font-extrabold">{sheet.kelas}</span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between border-b border-amber-200 pb-1">
                <span className="text-slate-600 font-bold uppercase">FASE:</span>
                <span className="px-2.5 py-0.5 rounded bg-amber-200 text-amber-950 font-black">{fase.replace('Fase ', '')}</span>
              </div>
              <div className="space-y-1">
                <label className="font-black text-slate-800 uppercase block">MATERI :</label>
                <input
                  type="text"
                  disabled={isLocked}
                  value={sheet.materiText || ''}
                  onChange={(e) => {
                    const updated = { ...sheet, materiText: e.target.value };
                    setSheet(updated);
                    saveGradeRecapSheet(updated);
                  }}
                  className="w-full p-2 bg-amber-100 border border-amber-300 rounded-xl font-bold text-slate-900 outline-none focus:ring-2 focus:ring-amber-500 disabled:opacity-50"
                  placeholder='Contoh: "HAM, DEMOKRASI & TALENTA"'
                />
              </div>
            </div>
          </div>

          {/* Capaian Tujuan Pembelajaran Textarea */}
          <div className="space-y-1 text-xs min-w-0">
            <label className="font-black text-slate-800 uppercase block">CAPAIAN TUJUAN PEMBELAJARAN :</label>
            <AutoResizeTextarea
              disabled={isLocked}
              value={sheet.capaianPembelajaranText || ''}
              onChange={(e) => {
                const updated = { ...sheet, capaianPembelajaranText: e.target.value };
                setSheet(updated);
                saveGradeRecapSheet(updated);
              }}
              minRows={2}
              className="w-full p-2.5 bg-amber-100 border border-amber-300 rounded-xl font-medium text-slate-900 outline-none focus:ring-2 focus:ring-amber-500 leading-relaxed disabled:opacity-50"
              placeholder='Contoh: "12.1 Peserta didik mampu mewujudkan peran sebagai pembawa damai sejahtera..."'
            />
          </div>

          {/* Generator Controls: Style Selector & One-Click Apply (Tertata Rapi Bertingkat) */}
          <div className="p-4 bg-gradient-to-r from-indigo-50 via-sky-50 to-indigo-50 rounded-2xl border border-indigo-200 space-y-3 text-xs">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 pb-2 border-b border-indigo-100">
              <span className="font-black text-indigo-950 flex items-center gap-1.5 text-sm">
                <BrainCircuit className="w-4 h-4 text-indigo-600" />
                <span>Kaidah Generator Capaian Kompetensi Kurikulum Merdeka Pembelajaran Mendalam</span>
              </span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 border border-indigo-200 self-start md:self-auto">
                Kombinasi TP Max + TP Min
              </span>
            </div>
            
            <p className="text-[11.5px] text-slate-600 leading-relaxed">
              Menyusun kalimat deskripsi rapor otomatis dari <strong>TP Maksimal (tertinggi)</strong> dan <strong>TP Minimal (terendah)</strong> berdasarkan prinsip Pembelajaran Mendalam (Deep Learning: Berkesadaran/Mindful, Bermakna/Meaningful, Menyenangkan/Joyful, serta 8 Dimensi &amp; Penalaran Kritis).
            </p>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2 flex-1 min-w-0 max-w-md">
                <span className="font-bold text-slate-700 shrink-0">Gaya Narasi:</span>
                <select
                  value={competencyStyle}
                  onChange={(e) => {
                    const newStyle = e.target.value as CompetencyStyleType;
                    setCompetencyStyle(newStyle);
                  }}
                  className="w-full p-2 bg-white border border-indigo-300 rounded-xl font-bold text-indigo-950 outline-none focus:ring-2 focus:ring-indigo-500 text-xs shadow-2xs cursor-pointer"
                >
                  <option value="kurikulum_merdeka">Standar Resmi Kurikulum Merdeka (IKM Kemendikdasmen)</option>
                  <option value="deep_learning">Pembelajaran Mendalam (Deep Learning - 8 Dimensi)</option>
                  <option value="narasi_rapor">Gaya Narasi Komprehensif (Rapor Akhir Semester)</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => handleRegenerateAllCompetencies()}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs flex items-center gap-1.5 shadow-md transition-all cursor-pointer active:scale-95 disabled:opacity-50"
                  title="Terapkan gaya kalimat ke seluruh siswa"
                >
                  <Wand2 className="w-3.5 h-3.5 text-amber-300" />
                  <span>Generate Otomatis</span>
                </button>

                <button
                  type="button"
                  disabled={isLocked}
                  onClick={handleAutoTrimAllTP}
                  className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-bold text-xs flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer active:scale-95 disabled:opacity-50"
                  title="Pangkas deskripsi TP maksimal 100 karakter"
                >
                  <span>Pangkas 100 Karakter</span>
                </button>

                <button
                  type="button"
                  disabled={isLocked}
                  onClick={handleApplySampleTPFromPrompt}
                  className="px-3 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-400 font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs active:scale-95 disabled:opacity-50"
                  title="Terapkan contoh TP & materi sesuai panduan spesifikasi"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-700" />
                  <span>Contoh TP Panduan</span>
                </button>
              </div>
            </div>
          </div>

          {/* Split Layout: Main Student Table (Left) & TP Reference Table (Right) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left 2 Cols: Main Assessment Table */}
            <div className="lg:col-span-2 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-extrabold text-slate-900 uppercase block">Tabel Utama Penilaian Pengetahuan</span>
                  <span className="text-slate-500 text-[11px]">*Nilai TP tersinkron otomatis 2 arah dengan lembar Rekap Nilai Rapor. Nilai, Max, Min, dan Capaian Kompetensi terhitung real-time.</span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleOpenTab2Preview}
                    className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
                    title="Pratinjau lembar Capaian Kompetensi PDF"
                  >
                    <Eye className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Pratinjau PDF</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadTab2PDF}
                    className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
                    title="Unduh file PDF Capaian Kompetensi"
                  >
                    <Printer className="w-3.5 h-3.5 text-slate-100" />
                    <span>Ekspor PDF</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-slate-300 shadow-xs">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-800 text-white font-black text-center uppercase tracking-wider">
                      <th rowSpan={2} className="p-2 border border-slate-700 w-10">NO</th>
                      <th rowSpan={2} className="p-2 border border-slate-700 min-w-[150px] text-left">NAMA</th>
                      <th colSpan={activeTPCount} className="p-1.5 border border-slate-700 bg-amber-600 text-amber-100">
                        PENILAIAN
                      </th>
                      <th rowSpan={2} className="p-2 border border-slate-700 bg-blue-700 text-white w-14" title="Rata-rata Nilai TP Siswa">NILAI</th>
                      <th rowSpan={2} className="p-2 border border-slate-700 bg-emerald-700 text-white w-12" title="Kode TP Tertinggi">MAX</th>
                      <th rowSpan={2} className="p-2 border border-slate-700 bg-rose-700 text-white w-12" title="Kode TP Terendah">MIN</th>
                      <th rowSpan={2} className="p-2 border border-slate-700 min-w-[240px] text-left bg-indigo-900 text-indigo-100">
                        CAPAIAN KOMPETENSI
                      </th>
                    </tr>
                    <tr className="bg-slate-700 text-white font-bold text-center text-[10px]">
                      {activeTPKeys.map((k) => (
                        <th key={k} className="p-1 border border-slate-600 bg-amber-500/20">{k}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-semibold text-slate-800">
                    {paginatedRecords.length === 0 ? (
                      <tr>
                        <td colSpan={6 + activeTPCount} className="p-8 text-center text-slate-500 italic">
                          Tidak ada data siswa ditemukan untuk kelas {selectedClass}.
                        </td>
                      </tr>
                    ) : (
                      paginatedRecords.map((r, idx) => {
                        const rowNumber = isAll ? idx + 1 : (safeCurrentPage - 1) * pageSize + idx + 1;
                        const { nrsTP, nilaiFinal, maxTPCode, minTPCode } = calculateStudentAverages(r);
                        const generatedDesc = generateCompetencyText(r);
                        const hasManualOverride = Boolean(r.manualCompetencyDesc && r.manualCompetencyDesc.trim().length > 0);

                        return (
                          <tr key={r.studentId} className="hover:bg-slate-50/80">
                            <td className="p-2 text-center text-slate-500 border border-slate-200 font-bold">{rowNumber}</td>
                            <td className="p-2 border border-slate-200 font-bold text-slate-900">{r.studentName}</td>

                            {activeTPKeys.map((tpKey) => (
                              <td key={tpKey} className="p-1 text-center border border-slate-200 bg-amber-50/30">
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  disabled={isLockedOrFinal}
                                  data-row={rowNumber - 1}
                                  data-col={`TAB2_${tpKey}`}
                                  value={r.tpScores[tpKey] ?? ''}
                                  onChange={(e) => handleScoreChange(r.studentId, tpKey, e.target.value)}
                                  placeholder="-"
                                  className="w-12 text-center py-0.5 bg-white border border-amber-300 rounded font-bold text-slate-900 focus:ring-2 focus:ring-amber-500 outline-none text-[11px] disabled:opacity-50"
                                />
                              </td>
                            ))}

                            <td className="p-2 text-center border border-slate-200 bg-blue-100 font-black text-blue-950">
                              {nilaiFinal !== null ? nilaiFinal : nrsTP !== null ? Math.round(nrsTP) : '-'}
                            </td>

                            <td className="p-2 text-center border border-slate-200 bg-emerald-50 font-black text-emerald-800 text-[10px]">
                              {maxTPCode !== '-' ? <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-900 rounded font-black">{maxTPCode}</span> : '-'}
                            </td>

                            <td className="p-2 text-center border border-slate-200 bg-rose-50 font-black text-rose-800 text-[10px]">
                              {minTPCode !== '-' ? <span className="px-1.5 py-0.5 bg-rose-100 text-rose-900 rounded font-black">{minTPCode}</span> : '-'}
                            </td>

                            <td className="p-2 border border-slate-200 bg-indigo-50/30">
                              <div className="space-y-1">
                                <AutoResizeTextarea
                                  disabled={isLockedOrFinal}
                                  value={r.manualCompetencyDesc ?? generatedDesc}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    const updatedRecs = sheet.studentRecords.map((rec) =>
                                      rec.studentId === r.studentId ? { ...rec, manualCompetencyDesc: val } : rec
                                    );
                                    const updated = { ...sheet, studentRecords: updatedRecs };
                                    setSheet(updated);
                                    triggerDebouncedAutosave(updated);
                                  }}
                                  minRows={2}
                                  className="w-full p-1.5 bg-white border border-indigo-200 rounded-lg text-[11px] font-medium text-slate-800 leading-snug outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                                />
                                {hasManualOverride && (
                                  <button
                                    type="button"
                                    onClick={() => handleResetStudentCompetency(r.studentId)}
                                    className="text-[10px] text-indigo-600 hover:text-indigo-800 font-bold flex items-center gap-1 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>Kembalikan ke Narasi Otomatis</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Table Pagination for Tab 2 */}
              <TablePagination
                currentPage={safeCurrentPage}
                totalPages={totalPages}
                pageSize={pageSize}
                totalItems={filteredRecords.length}
                onPageChange={(p) => setCurrentPage(p)}
                onPageSizeChange={(s) => {
                  setPageSize(s);
                  setCurrentPage(1);
                }}
                pageSizeOptions={[10, 25, 50, 100, -1]}
              />
            </div>

            {/* Right Col: Tabel Referensi Tujuan Pembelajaran */}
            <div className="space-y-3">
              <div className="p-3 bg-amber-500 text-slate-950 rounded-2xl font-black text-xs uppercase flex flex-wrap items-center justify-between gap-2 shadow-2xs">
                <div className="flex items-center gap-1.5">
                  <Sliders className="w-4 h-4 shrink-0" />
                  <span>Referensi Tujuan Pembelajaran</span>
                </div>
                <div className="flex items-center gap-1 bg-white/90 px-1.5 py-0.5 rounded-xl border border-amber-600/40 normal-case">
                  <button
                    type="button"
                    disabled={isLockedOrFinal || activeTPCount <= 1}
                    onClick={handleRemoveTP}
                    className="w-6 h-6 rounded-lg bg-amber-100 hover:bg-amber-200 flex items-center justify-center text-amber-950 disabled:opacity-40 cursor-pointer"
                    title="Kurangi kolom TP"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="px-1.5 font-black text-amber-950 text-[11px] tabular-nums">{activeTPCount} TP</span>
                  <button
                    type="button"
                    disabled={isLockedOrFinal}
                    onClick={handleAddTP}
                    className="w-6 h-6 rounded-lg bg-amber-600 hover:bg-amber-700 flex items-center justify-center text-white disabled:opacity-40 cursor-pointer"
                    title="Tambah kolom TP (tanpa batas)"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-amber-300 shadow-xs bg-white">
                <table className="w-full min-w-[440px] text-xs text-left border-collapse">
                  <thead>
                    <tr className="bg-amber-600 text-amber-100 font-bold uppercase text-[11px]">
                      <th className="p-2.5 border-b border-amber-500 w-20 text-center">KET TP</th>
                      <th className="p-2.5 border-b border-amber-500 bg-amber-500 text-slate-950 font-black">
                        Tujuan Pembelajaran :
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-200">
                    {normalizedActiveTPConfigs.map((tp) => (
                      <tr key={tp.code} className="hover:bg-amber-50/50">
                        <td className="p-2.5 text-center font-black text-amber-950 align-top bg-amber-50/80 border-r border-amber-200">
                          <span className="px-2 py-0.5 rounded bg-amber-200 border border-amber-300 block text-xs">
                            {tp.code}
                          </span>
                        </td>
                        <td className="p-2 align-top bg-amber-50/40">
                          <AutoResizeTextarea
                            maxLength={100}
                            disabled={isLockedOrFinal}
                            value={tp.description}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const trimmed = raw.length > 100 ? raw.substring(0, 100) : raw;
                              if (raw.length > 100) {
                                showToast('Batas Karakter', 'Deskripsi TP dibatasi maksimal 100 karakter untuk kesesuaian format resmi e-Rapor SMA.', 'warning');
                              }
                              const newConfigs = normalizeTPConfigs(sheet.tpConfigs, activeTPCount).map((t) =>
                                t.code === tp.code ? { ...t, description: trimmed } : t
                              );
                              const updated = { ...sheet, tpConfigs: newConfigs, updatedAt: new Date().toISOString() };
                              setSheet(updated);
                              saveGradeRecapSheet(updated);
                            }}
                            minRows={2}
                            className="w-full p-2 bg-amber-100 border border-amber-300 rounded-xl text-xs font-medium text-slate-900 outline-none focus:ring-2 focus:ring-amber-500 disabled:opacity-50"
                            placeholder={`Deskripsi ${tp.code} diawali huruf kecil (maks. 100 karakter)...`}
                          />
                          <div className="flex justify-end mt-0.5">
                            <span className="text-[10px] text-amber-800 font-bold">
                              {(tp.description || '').length}/100 karakter
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB E-RAPOR: TINGKAT KETERCAPAIAN TP & FORMAT IMPORT E-RAPOR SMA          */}
      {/* ========================================================================= */}
      {activeTab === 'tab_erapor' && (
        <div className="bg-white p-5 sm:p-6 rounded-3xl border border-slate-200 shadow-sm space-y-6">
          {/* Header Card & Ringkasan Validasi */}
          <div className="p-5 bg-gradient-to-r from-blue-900 via-indigo-900 to-slate-900 rounded-2xl text-white shadow-md space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-black bg-cyan-400 text-slate-950 uppercase tracking-wider">
                    Format Resmi e-Rapor SMA
                  </span>
                  <span className="text-xs text-blue-200 font-semibold">
                    {sheet.mataPelajaran} • Kelas {sheet.kelas}
                  </span>
                </div>
                <h3 className="text-lg font-black tracking-tight text-white mt-1">
                  Tingkat Ketercapaian TP &amp; Validasi e-Rapor SMA
                </h3>
                <p className="text-xs text-slate-300 max-w-3xl leading-relaxed mt-0.5">
                  Pengisian ketercapaian TP menggunakan sistem Ceklis (Checkbox) cepat: <strong>Optimal (T)</strong> dan <strong>Perlu Peningkatan (R)</strong> dengan kalkulasi validasi real-time sebelum diekspor ke format resmi Excel e-Rapor SMA.
                </p>
              </div>

              {/* Main Modal Trigger Button */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setERaporModalTab('export');
                    setIsERaporModalOpen(true);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-500 hover:from-cyan-400 hover:to-blue-400 text-slate-950 font-black text-xs shadow-lg flex items-center gap-2 transition-all cursor-pointer active:scale-95 btn-spring"
                >
                  <FileSpreadsheet className="w-4 h-4 text-slate-950" />
                  <span>Export Format e-Rapor</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setERaporModalTab('import');
                    setIsERaporModalOpen(true);
                  }}
                  className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs border border-white/20 flex items-center gap-2 transition-all cursor-pointer active:scale-95"
                  title="Sinkronkan dengan template Excel asli unduhan e-Rapor sekolah"
                >
                  <Upload className="w-4 h-4 text-cyan-300" />
                  <span>Sinkron Template</span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenTabERaporPreview}
                  className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs border border-white/20 flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
                  title="Pratinjau lembar validasi e-Rapor PDF"
                >
                  <Eye className="w-4 h-4 text-cyan-300" />
                  <span>Pratinjau PDF</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadTabERaporPDF}
                  className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs border border-white/20 flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
                  title="Unduh lembar validasi e-Rapor PDF"
                >
                  <Printer className="w-4 h-4 text-cyan-300" />
                  <span>Ekspor PDF</span>
                </button>
              </div>
            </div>

            {/* Validation Statistics Bar */}
            {(() => {
              const totalStudents = sheet.studentRecords.length;
              const validStudents = sheet.studentRecords.filter((r) => getStudentERaporValidation(r).isValid).length;
              const invalidStudents = totalStudents - validStudents;
              const validPercent = totalStudents > 0 ? Math.round((validStudents / totalStudents) * 100) : 0;

              return (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-white/10 text-xs">
                  <div className="p-2.5 rounded-xl bg-white/5 border border-white/10">
                    <span className="text-[10.5px] text-slate-300 block">Total Peserta Didik</span>
                    <span className="text-lg font-black text-white">{totalStudents} Siswa</span>
                  </div>

                  <div className="p-2.5 rounded-xl bg-emerald-500/20 border border-emerald-400/30">
                    <span className="text-[10.5px] text-emerald-200 block">Status Valid e-Rapor</span>
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      <span className="text-lg font-black text-emerald-300">{validStudents} Siswa</span>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-rose-500/20 border border-rose-400/30">
                    <span className="text-[10.5px] text-rose-200 block">Perlu Penyesuaian</span>
                    <div className="flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4 text-rose-400" />
                      <span className="text-lg font-black text-rose-300">{invalidStudents} Siswa</span>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-white/5 border border-white/10">
                    <span className="text-[10.5px] text-slate-300 block">Kesiapan Validasi</span>
                    <div className="flex items-center justify-between">
                      <span className="text-lg font-black text-cyan-300">{validPercent}%</span>
                      <div className="w-16 h-2 rounded-full bg-slate-700 overflow-hidden">
                        <div
                          className="h-full bg-cyan-400 rounded-full transition-all duration-300"
                          style={{ width: `${validPercent}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* TP Character Length Warning Banner (if any TP exceeds 100 chars) */}
          {(() => {
            const overlengthTPs = normalizedActiveTPConfigs.filter((t) => (t.description || '').length > 100);
            if (overlengthTPs.length === 0) return null;
            return (
              <div className="p-4 bg-amber-50 border-2 border-amber-400 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <h4 className="font-black text-amber-950">
                      Peringatan Batas 100 Karakter Tujuan Pembelajaran (e-Rapor SMA)
                    </h4>
                    <p className="text-amber-800 text-[11px] mt-0.5">
                      Terdapat {overlengthTPs.length} TP ({overlengthTPs.map((t) => t.code).join(', ')}) yang deskripsinya melebihi 100 karakter. e-Rapor SMA resmi membatasi kalimat TP maksimal 100 karakter.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={handleAutoTrimAllTP}
                  className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs shrink-0 cursor-pointer shadow-xs transition-all flex items-center gap-1.5"
                >
                  <Wand2 className="w-4 h-4 text-white" />
                  <span>Pangkas Otomatis ke 100 Karakter (1-Klik)</span>
                </button>
              </div>
            );
          })()}

          {/* Collapsible TP Management & Character Counter Card */}
          <div className="border border-slate-200 rounded-2xl overflow-hidden bg-slate-50/70">
            <button
              type="button"
              onClick={() => setIsERaporTPManagerOpen(!isERaporTPManagerOpen)}
              className="w-full p-3.5 bg-slate-100 hover:bg-slate-200/80 transition-colors flex items-center justify-between text-xs font-black text-slate-800 cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-indigo-600" />
                <span>Kelola Tujuan Pembelajaran (TP 1 - {activeTPCount}) — Batas Maksimal 100 Karakter</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] bg-indigo-100 text-indigo-900 border border-indigo-200 font-bold">
                  {activeTPCount} TP Aktif
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-slate-500 text-[11px]">
                <span>{isERaporTPManagerOpen ? 'Sembunyikan Pengaturan TP' : 'Buka & Edit Deskripsi TP'}</span>
                <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${isERaporTPManagerOpen ? 'rotate-180' : ''}`} />
              </div>
            </button>

            {isERaporTPManagerOpen && (
              <div className="p-4 space-y-4 border-t border-slate-200 bg-white">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                  <div className="space-y-0.5">
                    <span className="font-bold text-slate-900 text-xs">Konfigurasi TP Resmi e-Rapor:</span>
                    <p className="text-[11px] text-slate-500">
                      Setiap TP memiliki kode resmi (misal: TP.1111) dan kalimat deskripsi kompetensi (maksimal 100 karakter termasuk spasi).
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 text-xs flex-wrap">
                      <span className="font-bold text-slate-600">Jumlah TP:</span>
                      <div className="flex items-center gap-1 bg-amber-50 p-1 rounded-xl border border-amber-300">
                        <button
                          type="button"
                          disabled={isLockedOrFinal || activeTPCount <= 1}
                          onClick={handleRemoveTP}
                          className="w-6 h-6 rounded-lg bg-white border border-amber-300 flex items-center justify-center font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-40 cursor-pointer"
                          title="Kurangi jumlah TP"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="px-2 font-black text-amber-950 text-xs tabular-nums">{activeTPCount} TP</span>
                        <button
                          type="button"
                          disabled={isLockedOrFinal}
                          onClick={handleAddTP}
                          className="w-6 h-6 rounded-lg bg-amber-500 border border-amber-600 flex items-center justify-center font-bold text-white hover:bg-amber-600 disabled:opacity-40 cursor-pointer"
                          title="Tambah kolom TP (tanpa batas)"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex items-center gap-1">
                        {[1, 2, 3, 4, 5, 6].map((num) => (
                          <button
                            key={num}
                            type="button"
                            disabled={isLockedOrFinal}
                            onClick={() => handleUpdateActiveTPCount(num)}
                            className={`w-7 h-7 rounded-lg font-bold text-xs cursor-pointer transition-all disabled:opacity-40 ${
                              activeTPCount === num
                                ? 'bg-indigo-600 text-white shadow-xs'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                            }`}
                          >
                            {num}
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isLockedOrFinal}
                      onClick={handleApplyDeepLearningTPTemplate}
                      className="px-3 py-1.5 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 font-bold text-xs flex items-center gap-1 cursor-pointer disabled:opacity-40"
                      title="Terapkan kata kerja operasional Pembelajaran Mendalam (Deep Learning)"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                      <span>Template Deep Learning</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {normalizedActiveTPConfigs.map((tp, idx) => {
                    const descLen = (tp.description || '').length;
                    return (
                      <div key={tp.code} className="p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <span className="font-black text-slate-900 text-xs px-2 py-0.5 rounded bg-indigo-100 text-indigo-900 border border-indigo-200">
                              {tp.code}
                            </span>
                            <input
                              type="text"
                              disabled={isLockedOrFinal}
                              value={tp.officialCode || `TP.${1111 + idx}`}
                              onChange={(e) => {
                                const newConfigs = normalizeTPConfigs(sheet.tpConfigs, activeTPCount).map((t) =>
                                  t.code === tp.code ? { ...t, officialCode: e.target.value } : t
                                );
                                const updated = { ...sheet, tpConfigs: newConfigs, updatedAt: new Date().toISOString() };
                                setSheet(updated);
                                saveGradeRecapSheet(updated);
                              }}
                              className="w-20 px-1.5 py-0.5 bg-white border border-slate-300 rounded font-bold text-[10.5px] text-slate-800 text-center"
                              placeholder="TP.1111"
                              title="Kode resmi TP e-Rapor (Baris 6)"
                            />
                          </div>

                          {/* Real-time Character Counter Indicator */}
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border transition-colors ${
                              descLen > 100
                                ? 'bg-rose-100 text-rose-800 border-rose-300 font-black animate-pulse'
                                : descLen === 100
                                ? 'bg-rose-50 text-rose-700 border-rose-300 font-black'
                                : descLen > 85
                                ? 'bg-amber-100 text-amber-800 border-amber-300 font-bold'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            {descLen}/100 karakter
                          </span>
                        </div>

                        <AutoResizeTextarea
                          maxLength={100}
                          disabled={isLockedOrFinal}
                          value={tp.description || ''}
                          onChange={(e) => {
                            const raw = e.target.value;
                            const trimmed = raw.length > 100 ? raw.substring(0, 100) : raw;
                            if (raw.length > 100) {
                              showToast('Batas Karakter', 'Deskripsi TP dibatasi maksimal 100 karakter untuk kesesuaian format resmi e-Rapor SMA.', 'warning');
                            }
                            const newConfigs = normalizeTPConfigs(sheet.tpConfigs, activeTPCount).map((t) =>
                              t.code === tp.code ? { ...t, description: trimmed } : t
                            );
                            const updated = { ...sheet, tpConfigs: newConfigs, updatedAt: new Date().toISOString() };
                            setSheet(updated);
                            saveGradeRecapSheet(updated);
                          }}
                          minRows={2}
                          className="w-full p-2 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                          placeholder={`Deskripsi kompetensi ${tp.code} (maksimal 100 karakter)...`}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Quick Tools & Bulk Checkbox Actions (Disusun 2 Baris Tertata Rapi) */}
          <div className="p-3.5 bg-slate-50/90 rounded-2xl border border-slate-200 space-y-2.5 text-xs">
            {/* Baris Atas: Tombol-tombol Ceklis Cepat Massal */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-1.5 font-bold text-slate-700">
                <span className="px-2 py-0.5 rounded-lg bg-indigo-100 text-indigo-900 text-[10.5px]">Aksi Ceklis Cepat:</span>
                <span className="text-[11px] text-slate-500 font-medium hidden sm:inline">Penyelarasan status ketercapaian</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={handleAutoAssignTPAchievements}
                  className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs active:scale-95 disabled:opacity-50"
                  title="Menentukan TP nilai tertinggi sebagai Optimal (T) dan terendah sebagai Perlu Peningkatan (R)"
                >
                  <Zap className="w-3.5 h-3.5 text-amber-500" />
                  <span>Ceklis Otomatis dari Nilai TP</span>
                </button>

                <button
                  type="button"
                  disabled={isLocked}
                  onClick={handleAutoFixInvalidStudents}
                  className="px-3 py-1.5 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs active:scale-95 disabled:opacity-50"
                  title="Otomatis menyelaraskan baris siswa yang belum valid agar langsung berstatus Valid sesuai aturan e-Rapor"
                >
                  <Wand2 className="w-3.5 h-3.5 text-purple-600" />
                  <span>Perbaiki yang Belum Valid (1-Klik)</span>
                </button>

                <button
                  type="button"
                  disabled={isLocked}
                  onClick={handleSetAllTPOptimal}
                  className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs active:scale-95 disabled:opacity-50"
                  title="Tandai semua kolom TP menjadi Optimal (T)"
                >
                  <CheckCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Set Semua Optimal (T)</span>
                </button>

                <button
                  type="button"
                  disabled={isLocked}
                  onClick={handleResetAllTPAchievements}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 font-bold transition-all cursor-pointer flex items-center gap-1.5 active:scale-95 disabled:opacity-50"
                  title="Kosongkan seluruh ceklis ketercapaian TP"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
                  <span>Reset Ceklis</span>
                </button>
              </div>
            </div>

            {/* Baris Bawah: Pencarian Siswa & Keterangan Kaidah */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2 border-t border-slate-200/80">
              <div className="relative flex-1 min-w-0 max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama siswa di e-Rapor..."
                  className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500 text-xs shadow-2xs"
                />
              </div>

              <div className="flex items-center gap-3 text-[11px] font-medium text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                  <span><strong className="text-emerald-800">T</strong> = Sangat Optimal</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                  <span><strong className="text-rose-800">R</strong> = Perlu Peningkatan</span>
                </span>
              </div>
            </div>
          </div>

          {/* Table: Siswa, Nilai Rapor & Ketercapaian TP Checkboxes */}
          <div className="overflow-x-auto rounded-2xl border border-slate-300 shadow-xs">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-800 text-white font-black text-center uppercase tracking-wider">
                  <th rowSpan={2} className="p-2 border border-slate-700 w-10">NO</th>
                  <th rowSpan={2} className="p-2 border border-slate-700 min-w-[100px]">NISN</th>
                  <th rowSpan={2} className="p-2 border border-slate-700 min-w-[170px] text-left">NAMA SISWA</th>
                  <th rowSpan={2} className="p-2 border border-slate-700 bg-indigo-900 text-white min-w-[90px]">
                    NILAI RAPOR
                  </th>
                  <th colSpan={activeTPCount} className="p-2 border border-slate-700 bg-blue-700 text-white">
                    TINGKAT KETERCAPAIAN TUJUAN PEMBELAJARAN (CEKLIS)
                  </th>
                  <th colSpan={3} className="p-2 border border-slate-700 bg-slate-900 text-cyan-300">
                    VALIDASI E-RAPOR
                  </th>
                </tr>
                <tr className="bg-slate-700 text-white font-bold text-center text-[10.5px]">
                  {activeTPKeys.map((k, i) => {
                    const tpCfg = normalizedActiveTPConfigs[i];
                    return (
                      <th key={k} className="p-1.5 border border-slate-600 bg-blue-800/80 min-w-[125px]" title={tpCfg?.description}>
                        <div className="font-black text-cyan-200">{tpCfg?.officialCode || `TP.${1111 + i}`}</div>
                        <div className="text-[9.5px] font-normal text-slate-300 truncate max-w-[120px] mx-auto">
                          {tpCfg?.description || `TP ${i + 1}`}
                        </div>
                        {/* Quick column mass check buttons */}
                        <div className="flex items-center justify-center gap-1 mt-1 pt-1 border-t border-blue-700/60">
                          <button
                            type="button"
                            disabled={isLocked}
                            onClick={() => handleBatchCheckColumn(k, 'T')}
                            className="px-1.5 py-0.5 rounded text-[9px] bg-emerald-500/20 hover:bg-emerald-500/40 text-emerald-300 border border-emerald-400/30 cursor-pointer"
                            title={`Ceklis semua siswa di ${tpCfg?.officialCode || k} sebagai Optimal (T)`}
                          >
                            +T
                          </button>
                          <button
                            type="button"
                            disabled={isLocked}
                            onClick={() => handleBatchCheckColumn(k, 'R')}
                            className="px-1.5 py-0.5 rounded text-[9px] bg-rose-500/20 hover:bg-rose-500/40 text-rose-300 border border-rose-400/30 cursor-pointer"
                            title={`Ceklis semua siswa di ${tpCfg?.officialCode || k} sebagai Perlu Peningkatan (R)`}
                          >
                            +R
                          </button>
                          <button
                            type="button"
                            disabled={isLocked}
                            onClick={() => handleBatchCheckColumn(k, null)}
                            className="px-1 py-0.5 rounded text-[9px] bg-slate-600 hover:bg-slate-500 text-slate-300 cursor-pointer"
                            title={`Kosongkan ceklis kolom ${tpCfg?.officialCode || k}`}
                          >
                            ×
                          </button>
                        </div>
                      </th>
                    );
                  })}
                  <th className="p-1 border border-slate-600 bg-rose-950 text-rose-200 w-12" title="Jumlah TP Perlu Peningkatan (R)">TR</th>
                  <th className="p-1 border border-slate-600 bg-emerald-950 text-emerald-200 w-12" title="Jumlah TP Sangat Optimal (T)">OP</th>
                  <th className="p-1 border border-slate-600 bg-slate-800 text-white min-w-[120px]">STATUS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-semibold text-slate-800">
                {paginatedRecords.length === 0 ? (
                  <tr>
                    <td colSpan={7 + activeTPCount} className="p-8 text-center text-slate-500 italic">
                      Tidak ada data siswa ditemukan untuk kelas {selectedClass}.
                    </td>
                  </tr>
                ) : (
                  paginatedRecords.map((r, idx) => {
                    const rowNumber = isAll ? idx + 1 : (safeCurrentPage - 1) * pageSize + idx + 1;
                    const { nar } = calculateStudentAverages(r);
                    const validation = getStudentERaporValidation(r);
                    const countT = activeTPKeys.filter((k) => r.tpAchievements?.[k] === 'T').length;
                    const countR = activeTPKeys.filter((k) => r.tpAchievements?.[k] === 'R').length;

                    return (
                      <tr key={r.studentId} className="hover:bg-slate-50/90 transition-colors">
                        <td className="p-2 text-center text-slate-500 border border-slate-200 font-bold">{rowNumber}</td>
                        <td className="p-2 text-center text-slate-600 font-mono text-[11px] border border-slate-200">
                          {r.nisn || studentNisnMap.get(r.studentId) || '-'}
                        </td>
                        <td className="p-2 font-bold text-slate-900 border border-slate-200">
                          {r.studentName}
                        </td>

                        {/* Nilai Rapor Bulat */}
                        <td className="p-2 text-center border border-slate-200 bg-indigo-50/60 font-black text-indigo-950 text-sm">
                          {nar !== null ? nar : '-'}
                        </td>

                        {/* TP Checkbox Cells */}
                        {activeTPKeys.map((tpKey) => {
                          const currentStatus = r.tpAchievements?.[tpKey] || null;

                          return (
                            <td key={tpKey} className="p-1.5 text-center border border-slate-200">
                              <div className="inline-flex items-center gap-1 bg-slate-100 p-0.5 rounded-xl border border-slate-200">
                                {/* Checkbox Optimal (T) */}
                                <button
                                  type="button"
                                  disabled={isLocked}
                                  onClick={() => handleToggleTPAchievement(r.studentId, tpKey, 'T')}
                                  className={`px-2 py-1 rounded-lg text-[11px] font-black transition-all flex items-center gap-1 cursor-pointer ${
                                    currentStatus === 'T'
                                      ? 'bg-emerald-600 text-white shadow-xs ring-2 ring-emerald-300 ring-offset-1'
                                      : 'bg-white text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 border border-slate-200'
                                  }`}
                                  title="Ceklis Sangat Optimal (T) - Klik untuk mengaktifkan/membatalkan"
                                >
                                  <Check className={`w-3.5 h-3.5 stroke-[3] ${currentStatus === 'T' ? 'text-white' : 'text-slate-400'}`} />
                                  <span>T</span>
                                </button>

                                {/* Checkbox Perlu Peningkatan (R) */}
                                <button
                                  type="button"
                                  disabled={isLocked}
                                  onClick={() => handleToggleTPAchievement(r.studentId, tpKey, 'R')}
                                  className={`px-2 py-1 rounded-lg text-[11px] font-black transition-all flex items-center gap-1 cursor-pointer ${
                                    currentStatus === 'R'
                                      ? 'bg-rose-600 text-white shadow-xs ring-2 ring-rose-300 ring-offset-1'
                                      : 'bg-white text-slate-500 hover:text-rose-700 hover:bg-rose-50 border border-slate-200'
                                  }`}
                                  title="Ceklis Perlu Peningkatan (R) - Klik untuk mengaktifkan/membatalkan"
                                >
                                  <X className={`w-3.5 h-3.5 stroke-[3] ${currentStatus === 'R' ? 'text-white' : 'text-slate-400'}`} />
                                  <span>R</span>
                                </button>
                              </div>
                            </td>
                          );
                        })}

                        {/* TR & OP Counters */}
                        <td className="p-2 text-center border border-slate-200 bg-rose-50/60 font-bold text-rose-900">
                          {countR}
                        </td>
                        <td className="p-2 text-center border border-slate-200 bg-emerald-50/60 font-bold text-emerald-900">
                          {countT}
                        </td>

                        {/* Status Validasi Real-time */}
                        <td className="p-2 text-center border border-slate-200">
                          {validation.isValid ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-black bg-emerald-100 text-emerald-900 border border-emerald-300">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                              <span>Valid</span>
                            </span>
                          ) : (
                            <div className="flex flex-col items-center gap-0.5">
                              <span
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-black bg-rose-100 text-rose-900 border border-rose-300 cursor-help"
                                title={validation.reason}
                              >
                                <AlertCircle className="w-3.5 h-3.5 text-rose-700" />
                                <span>Tidak Valid</span>
                              </span>
                              <span className="text-[9.5px] text-rose-600 font-medium text-center leading-tight">
                                {validation.reason}
                              </span>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Table Pagination for Tab e-Rapor */}
          <TablePagination
            currentPage={safeCurrentPage}
            totalPages={totalPages}
            pageSize={pageSize}
            totalItems={filteredRecords.length}
            onPageChange={(p) => setCurrentPage(p)}
            onPageSizeChange={(s) => {
              setPageSize(s);
              setCurrentPage(1);
            }}
            pageSizeOptions={[10, 25, 50, 100, -1]}
          />

          {/* Catatan Validasi Resmi e-Rapor SMA */}
          <div className="p-4 bg-blue-50/60 rounded-2xl border border-blue-200 text-xs text-slate-800 space-y-2">
            <span className="font-black text-blue-950 flex items-center gap-1.5 text-sm">
              <Info className="w-4 h-4 text-blue-600" />
              <span>Panduan Resmi Validasi Ketercapaian TP (Kemendikdasmen e-Rapor SMA)</span>
            </span>
            <ul className="list-disc list-inside space-y-1 text-slate-600 pl-1">
              <li>Jika Nilai Rapor Siswa kurang dari 100, pilihlah minimal 1 Tujuan Pembelajaran yang masih perlu peningkatan (R) dan minimal 1 Tujuan Pembelajaran yang sudah dicapai dengan sangat optimal (T).</li>
              <li>Jika Nilai Rapor Siswa = 100, pilih minimal 1 TP Sangat Optimal (T) dan tidak boleh memilih TP yang perlu peningkatan (R).</li>
              <li>Tidak mesti semua Tujuan Pembelajaran dipilih; minimal pilih satu yang paling optimal dan satu yang paling minimal.</li>
              <li>Setiap deskripsi kalimat TP resmi dibatasi maksimal 100 karakter (termasuk spasi dan tanda baca).</li>
            </ul>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: FINAL NILAI RAPORT (Siap Cetak & Ekspor)                           */}
      {/* ========================================================================= */}
      {activeTab === 'tab3' && (
        <div className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <h3 className="text-base sm:text-lg font-black text-slate-900 uppercase tracking-tight">
                DOKUMEN NILAI RAPOT PAS KELAS {sheet.kelas}
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                Format resmi raport Kurikulum Merdeka Pembelajaran Mendalam siap cetak (Kop Surat, Nilai Akhir &amp; Capaian Kompetensi).
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportExcel}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs shadow-md transition-all cursor-pointer flex items-center gap-1.5"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                <span>Export Excel</span>
              </button>

              <button
                type="button"
                onClick={handleOpenTab3Preview}
                className="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-300 font-black text-xs shadow-2xs transition-all cursor-pointer flex items-center gap-1.5"
                title="Lihat pratinjau dokumen Final Nilai Raport (A4 Portrait)"
              >
                <Eye className="w-4 h-4 text-indigo-600" />
                <span>Pratinjau PDF</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadTab3PDF}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs shadow-md transition-all cursor-pointer flex items-center gap-1.5"
                title="Unduh berkas PDF resmi Final Nilai Raport (A4 Portrait)"
              >
                <Printer className="w-4 h-4 text-amber-300" />
                <span>Cetak / Ekspor PDF</span>
              </button>
            </div>
          </div>

          {/* Document Preview Container (Kop Surat & Lembar Rapor) */}
          <div className="p-6 bg-slate-50 rounded-2xl border border-slate-300 space-y-6 max-w-5xl mx-auto shadow-inner text-slate-900">
            {/* Header Sekolah Resmi */}
            <div className="text-center border-b-2 border-slate-900 pb-3 space-y-1">
              <h4 className="font-bold text-sm tracking-widest uppercase">PEMERINTAH PROVINSI LAMPUNG</h4>
              <h2 className="font-black text-lg tracking-wider uppercase">{school.namaSekolah || 'SMAN 3 TUMIJAJAR'}</h2>
              <p className="text-xs text-slate-600">{school.alamat || 'Jl. Raya Dayamurni, Kec. Tumijajar, Kab. Tulang Bawang Barat, Lampung'}</p>
            </div>

            {/* Document Title */}
            <div className="text-center space-y-0.5">
              <h3 className="font-black text-base uppercase tracking-wide">
                NILAI RAPOT PAS KELAS {sheet.kelas} SEMESTER {sheet.semester === 'Ganjil' ? 'I' : 'II'} T.P {sheet.tahunAjaran}
              </h3>
            </div>

            {/* Metadata Info Bar (Sub-header Kiri & Kanan) */}
            <div className="flex items-end justify-between text-xs font-bold pt-2 border-t border-slate-200">
              <div className="space-y-1 text-left">
                <div className="text-slate-900 font-extrabold uppercase">KELAS : {sheet.kelas}</div>
                <div className="text-slate-900 font-extrabold uppercase">MAPEL : {sheet.mataPelajaran.toUpperCase()}</div>
              </div>
              <div className="font-black text-right text-sm text-slate-950 uppercase">
                FASE {fase.replace('Fase ', '').toUpperCase()}
              </div>
            </div>

            {/* Clean Official Table */}
            <div className="overflow-x-auto rounded-xl border border-slate-400 bg-white shadow-2xs">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-900 text-white font-black text-center uppercase tracking-wider">
                    <th className="p-2.5 border border-slate-800 w-12 text-center">NO</th>
                    <th className="p-2.5 border border-slate-800 min-w-[180px] text-left">NAMA</th>
                    <th className="p-2.5 border border-slate-800 w-28 text-center">NILAI AKHIR</th>
                    <th className="p-2.5 border border-slate-800 text-left">CAPAIAN KOMPETENSI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-300 font-semibold text-slate-800">
                  {paginatedRecords.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-6 text-center text-slate-500 italic">
                        Tidak ada data siswa ditemukan untuk kelas {sheet.kelas}.
                      </td>
                    </tr>
                  ) : (
                    paginatedRecords.map((r, idx) => {
                      const rowNumber = isAll ? idx + 1 : (safeCurrentPage - 1) * pageSize + idx + 1;
                      const { nilaiFinal, nar } = calculateStudentAverages(r);
                      const displayNilai = nilaiFinal ?? nar;
                      const desc = generateCompetencyText(r);

                      return (
                        <tr key={r.studentId} className="hover:bg-slate-50">
                          <td className="p-2 text-center border border-slate-300 text-slate-500 font-bold">{rowNumber}</td>
                          <td className="p-2 border border-slate-300 font-bold text-slate-900">{r.studentName}</td>
                          <td className="p-2 text-center border border-slate-300 font-black text-indigo-900 bg-amber-50/50">
                            {displayNilai !== null ? displayNilai : '-'}
                          </td>
                          <td className="p-2 border border-slate-300 leading-relaxed text-slate-700">
                            {desc || '-'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Table Pagination for Tab 3 Screen View */}
            <TablePagination
              currentPage={safeCurrentPage}
              totalPages={totalPages}
              pageSize={pageSize}
              totalItems={filteredRecords.length}
              onPageChange={(p) => setCurrentPage(p)}
              onPageSizeChange={(s) => {
                setPageSize(s);
                setCurrentPage(1);
              }}
              pageSizeOptions={[10, 25, 50, 100, -1]}
            />

            {/* Official Signature Section */}
            <div className="grid grid-cols-2 pt-6 text-xs text-center font-medium">
              <div className="space-y-1">
                <p>Mengetahui,</p>
                <p className="font-bold">Kepala SMAN 3 Tumijajar</p>
                <div className="h-16" />
                <p className="font-bold underline">{formatAcademicTitles(school.kepalaSekolah || 'ERLITA YUANI PUTRI, M.Pd.')}</p>
                <p>NIP. {school.nipKepalaSekolah || '198502022008042014'}</p>
              </div>

              <div className="space-y-1">
                <p>Tumijajar, {sheet.tanggalCetak || 'Desember 2026'}</p>
                <p className="font-bold">Guru Mata Pelajaran</p>
                <div className="h-16" />
                <p className="font-bold underline">{formatAcademicTitles(sheet.guruName || currentUser?.nama || 'Guru Mata Pelajaran')}</p>
                <p>NIP. {sheet.guruNip || currentUser?.nip || '-'}</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: LEGER NILAI SISWA (Seluruh Mata Pelajaran & Riwayat Historis)     */}
      {/* ========================================================================= */}
      {activeTab === 'tab4' && (
        <div className="bg-white p-5 sm:p-6 rounded-3xl border border-slate-200 shadow-sm space-y-6">
          {/* Sub-Header & Mode Switcher */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-500/10 text-amber-900 border border-amber-300">
                  Kompilasi Seluruh Mata Pelajaran
                </span>
                <span className="text-xs font-bold text-slate-400">•</span>
                <span className="text-xs text-slate-500 font-semibold">T.P {tahunAjaran} Semester {semester}</span>
              </div>
              <h3 className="text-base sm:text-lg font-black text-slate-900 uppercase tracking-tight mt-1">
                {tab4ViewMode === 'active_class'
                  ? `LEGER NILAI AKHIR SISWA KELAS ${selectedClass}`
                  : 'BANK RIWAYAT LEGER NILAI HISTORIS (TAHUN & KELAS SEBELUMNYA)'}
              </h3>
            </div>

            {/* Switch Mode: Kelas Aktif vs Riwayat Leger Historis */}
            <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-2xl border border-slate-200">
              <button
                type="button"
                onClick={() => setTab4ViewMode('active_class')}
                className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                  tab4ViewMode === 'active_class'
                    ? 'bg-white text-indigo-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Table className="w-3.5 h-3.5 text-indigo-600" />
                <span>Leger Kelas {selectedClass}</span>
              </button>

              <button
                type="button"
                onClick={() => setTab4ViewMode('historical_leger')}
                className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                  tab4ViewMode === 'historical_leger'
                    ? 'bg-white text-emerald-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 text-emerald-600" />
                <span>Riwayat Leger Historis ({state.historicalLegers?.length || 0})</span>
              </button>
            </div>
          </div>

          {/* VIEW MODE A: LEGER KELAS AKTIF */}
          {tab4ViewMode === 'active_class' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <p className="text-xs text-slate-500 font-medium">
                  Menampilkan kompilasi seluruh mata pelajaran pada semester berjalan, total skor, rata-rata dan peringkat siswa.
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Toggle Mode Penyanding Nilai (Leger Panduan) */}
                  <button
                    type="button"
                    onClick={() => setShowPenyandingTab4((prev) => !prev)}
                    className={`px-3 py-1.5 rounded-xl font-bold text-xs border flex items-center gap-1.5 cursor-pointer transition-all ${
                      showPenyandingTab4
                        ? 'bg-teal-600 text-white border-teal-700 shadow-sm'
                        : 'bg-teal-50 hover:bg-teal-100 text-teal-900 border-teal-300'
                    }`}
                    title="Sandingkan leger kelas aktif dengan Leger Panduan yang diunggah"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Penyanding Nilai {showPenyandingTab4 ? '(Aktif)' : ''}</span>
                  </button>

                  {showPenyandingTab4 && (
                    <select
                      value={selectedGuideLegerId || (activeGuideLeger ? activeGuideLeger.id : 'NONE')}
                      onChange={(e) => setSelectedGuideLegerId(e.target.value)}
                      className="p-1.5 bg-teal-50 border border-teal-300 rounded-xl font-bold text-xs text-teal-950 outline-none"
                    >
                      <option value="NONE">-- Pilih Leger Panduan --</option>
                      {(state.historicalLegers || []).map((h) => (
                        <option key={h.id} value={h.id}>
                          {h.title} ({h.kelasAsal})
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    type="button"
                    onClick={handleDownloadLegerTemplate}
                    className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
                    title="Unduh format template Excel resmi dengan rumus perhitungan"
                  >
                    <FileDown className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Format Leger Excel</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleExportLegerExcel}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs shadow-md transition-all cursor-pointer flex items-center gap-1.5"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Export Excel (.xlsx)</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleOpenTab4LegerPreview}
                    className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-300 font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <Eye className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Pratinjau PDF</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadTab4LegerPDF}
                    className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shadow-md transition-all cursor-pointer flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5 text-slate-950" />
                    <span>Cetak / Ekspor PDF</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-slate-300 shadow-xs">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-900 text-white font-black text-center uppercase tracking-wider">
                      <th className="p-2 border border-slate-800 w-10">NO</th>
                      <th className="p-2 border border-slate-800 min-w-[180px] text-left">NAMA</th>
                      {legerData.classSubjects.map((s) => (
                        <th key={s} className="p-2 border border-slate-800 min-w-[80px] text-center text-[10px]" title={s}>
                          {s.length > 12 ? `${s.substring(0, 10)}...` : s}
                        </th>
                      ))}
                      <th className="p-2 border border-slate-800 bg-amber-600 text-amber-100 w-20">TOTAL</th>
                      <th className="p-2 border border-slate-800 bg-blue-700 text-white w-20">RATA2</th>
                      <th className="p-2 border border-slate-800 bg-indigo-600 text-white w-16">RANK</th>
                      <th className="p-2 border border-slate-800 bg-emerald-700 text-white w-20">% TUNTAS</th>
                      <th className="p-2 border border-slate-800 bg-sky-800 text-sky-100 w-10" title="Sakit">S</th>
                      <th className="p-2 border border-slate-800 bg-sky-800 text-sky-100 w-10" title="Izin">I</th>
                      <th className="p-2 border border-slate-800 bg-sky-800 text-sky-100 w-10" title="Tanpa Keterangan (Alpha)">A</th>
                      {showPenyandingTab4 && activeGuideLeger && (
                        <>
                          <th className="p-2 border border-slate-800 bg-teal-700 text-teal-100 w-24">RATA PANDUAN</th>
                          <th className="p-2 border border-slate-800 bg-teal-800 text-teal-100 w-16">Δ</th>
                        </>
                      )}
                      {isAdmin && (
                        <th className="p-2 border border-slate-800 bg-rose-900 text-rose-100 w-16 text-center">AKSI</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-semibold text-slate-800">
                    {paginatedLegerStudents.length === 0 ? (
                      <tr>
                        <td
                          colSpan={(showPenyandingTab4 && activeGuideLeger ? 11 : 9) + legerData.classSubjects.length + (isAdmin ? 1 : 0)}
                          className="p-8 text-center text-slate-500 italic"
                        >
                          Tidak ada data siswa ditemukan untuk kelas {selectedClass}.
                        </td>
                      </tr>
                    ) : (
                      paginatedLegerStudents.map((item, idx) => {
                        const rowNumber = isLegerAll ? idx + 1 : (safeLegerCurrentPage - 1) * legerPageSize + idx + 1;
                        const guideRow =
                          showPenyandingTab4 && activeGuideLeger
                            ? findMatchingGuideRow(item.student, activeGuideLeger)
                            : null;
                        const guideAvg = guideRow ? guideRow.averageScore ?? null : null;
                        const diffAvg =
                          item.avg > 0 && typeof guideAvg === 'number' && guideAvg > 0
                            ? Math.round((item.avg - guideAvg) * 10) / 10
                            : null;

                        return (
                          <tr key={item.student.id} className="hover:bg-slate-50">
                            <td className="p-2 text-center border border-slate-200 text-slate-500 font-bold">{rowNumber}</td>
                            <td className="p-2 border border-slate-200 font-bold text-slate-900">{item.student.nama}</td>

                            {legerData.classSubjects.map((s) => {
                              const score = item.subjectScores[s];
                              const isUnder = typeof score === 'number' && score < (sheet.kktp || 78);
                              return (
                                <td key={s} className={`p-2 text-center border border-slate-200 font-bold ${
                                  isUnder ? 'text-rose-600 bg-rose-50/50' : 'text-slate-800'
                                }`}>
                                  {isAdmin ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedSubject(s);
                                        setAdminOverrideEdit(true);
                                        handleSwitchTab('tab1');
                                        showToast(
                                          'Mode Edit Admin',
                                          `Membuka lembar ${s} kelas ${selectedClass} untuk pengeditan nilai.`,
                                          'info'
                                        );
                                      }}
                                      className="w-full hover:underline hover:text-indigo-700 cursor-pointer"
                                      title={`Klik untuk mengedit nilai ${s} (${item.student.nama})`}
                                    >
                                      {score !== null ? score : '-'}
                                    </button>
                                  ) : (
                                    <span>{score !== null ? score : '-'}</span>
                                  )}
                                </td>
                              );
                            })}

                            <td className="p-2 text-center border border-slate-200 bg-amber-50 font-black text-amber-950 text-xs">
                              {item.total > 0 ? item.total : '-'}
                            </td>
                            <td className="p-2 text-center border border-slate-200 bg-blue-50 font-black text-blue-900 text-xs">
                              {item.avg > 0 ? item.avg.toFixed(1) : '-'}
                            </td>
                            <td className="p-2 text-center border border-slate-200 bg-indigo-100 font-black text-indigo-950 text-xs">
                              #{item.rank}
                            </td>
                            <td className="p-2 text-center border border-slate-200 bg-emerald-50 font-black text-emerald-900 text-xs">
                              {item.percentTuntas}%
                            </td>
                            <td className="p-2 text-center border border-slate-200 bg-sky-50/40 font-bold text-slate-700">{item.sakit}</td>
                            <td className="p-2 text-center border border-slate-200 bg-sky-50/40 font-bold text-slate-700">{item.izin}</td>
                            <td className="p-2 text-center border border-slate-200 bg-sky-50/40 font-bold text-slate-700">{item.alpha}</td>
                            {showPenyandingTab4 && activeGuideLeger && (
                              <>
                                <td className="p-2 text-center border border-slate-200 bg-teal-50/60 font-black text-teal-900">
                                  {typeof guideAvg === 'number' && guideAvg > 0 ? guideAvg.toFixed(1) : '-'}
                                </td>
                                <td className="p-2 text-center border border-slate-200 font-black text-[11px]">
                                  {diffAvg !== null ? (
                                    <span
                                      className={`px-1.5 py-0.5 rounded ${
                                        diffAvg > 0
                                          ? 'bg-emerald-100 text-emerald-800'
                                          : diffAvg < 0
                                          ? 'bg-rose-100 text-rose-800'
                                          : 'bg-slate-100 text-slate-700'
                                      }`}
                                    >
                                      {diffAvg > 0 ? `+${diffAvg}` : diffAvg}
                                    </span>
                                  ) : (
                                    '-'
                                  )}
                                </td>
                              </>
                            )}
                            {isAdmin && (
                              <td className="p-1.5 text-center border border-slate-200 bg-rose-50/30">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleAdminDeleteStudentInClassLeger(item.student.id, item.student.nama)
                                  }
                                  className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition-colors cursor-pointer"
                                  title={`Hapus seluruh nilai leger ${item.student.nama} di kelas ${selectedClass}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {/* Summary Statistics Footer */}
                  <tfoot>
                    <tr className="bg-slate-100 font-black text-slate-900 text-center border-t-2 border-slate-400">
                      <td colSpan={2} className="p-2 text-left uppercase">Rata-rata Kelas</td>
                      {legerData.classSubjects.map((s) => (
                        <td key={s} className="p-2 text-blue-900">
                          {legerData.subjectStats[s]?.avg > 0 ? legerData.subjectStats[s].avg.toFixed(1) : '-'}
                        </td>
                      ))}
                      <td colSpan={(showPenyandingTab4 && activeGuideLeger ? 9 : 7) + (isAdmin ? 1 : 0)} className="p-2 bg-slate-200 text-slate-600">-</td>
                    </tr>
                    <tr className="bg-slate-50 font-bold text-slate-700 text-center text-[11px]">
                      <td colSpan={2} className="p-2 text-left uppercase text-emerald-700">Nilai Tertinggi</td>
                      {legerData.classSubjects.map((s) => (
                        <td key={s} className="p-2 text-emerald-800 font-black">
                          {legerData.subjectStats[s]?.max > 0 ? legerData.subjectStats[s].max : '-'}
                        </td>
                      ))}
                      <td colSpan={(showPenyandingTab4 && activeGuideLeger ? 9 : 7) + (isAdmin ? 1 : 0)} className="p-2 bg-slate-100 text-slate-600">-</td>
                    </tr>
                    <tr className="bg-slate-50 font-bold text-slate-700 text-center text-[11px]">
                      <td colSpan={2} className="p-2 text-left uppercase text-rose-700">Nilai Terendah</td>
                      {legerData.classSubjects.map((s) => (
                        <td key={s} className="p-2 text-rose-800 font-black">
                          {legerData.subjectStats[s]?.min > 0 ? legerData.subjectStats[s].min : '-'}
                        </td>
                      ))}
                      <td colSpan={(showPenyandingTab4 && activeGuideLeger ? 9 : 7) + (isAdmin ? 1 : 0)} className="p-2 bg-slate-100 text-slate-600">-</td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Table Pagination for Leger */}
              <TablePagination
                currentPage={safeLegerCurrentPage}
                totalPages={totalLegerPages}
                pageSize={legerPageSize}
                totalItems={filteredLegerStudents.length}
                onPageChange={(p) => setLegerCurrentPage(p)}
                onPageSizeChange={(s) => {
                  setLegerPageSize(s);
                  setLegerCurrentPage(1);
                }}
                pageSizeOptions={[10, 25, 50, 100, -1]}
              />
            </div>
          )}

          {/* VIEW MODE B: RIWAYAT LEGER HISTORIS (TAHUN / KELAS SEBELUMNYA) */}
          {tab4ViewMode === 'historical_leger' && (
            <div className="space-y-4">
              {!state.historicalLegers || state.historicalLegers.length === 0 ? (
                <div className="p-10 rounded-3xl bg-slate-50 border-2 border-dashed border-slate-300 text-center space-y-3">
                  <BookOpen className="w-12 h-12 text-slate-400 mx-auto" />
                  <h4 className="text-base font-black text-slate-800">
                    Belum Ada Data Riwayat Leger Nilai yang Diimpor
                  </h4>
                  <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                    Anda dapat mengimpor berkas Excel leger dari tahun ajaran atau kelas sebelumnya untuk dihubungkan secara otomatis dengan profil siswa yang ada di sistem ini.
                  </p>
                  <button
                    type="button"
                    onClick={() => setIsHistoricalImportOpen(true)}
                    className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-500 hover:to-teal-600 text-white font-black text-xs inline-flex items-center gap-2 shadow-md cursor-pointer"
                  >
                    <Upload className="w-4 h-4 text-emerald-200" />
                    <span>Impor File Excel Leger Historis Sekarang</span>
                  </button>
                </div>
              ) : (
                (() => {
                  const currentHistRecord =
                    state.historicalLegers.find((h) => h.id === selectedHistoricalId) ||
                    state.historicalLegers[0];

                  if (!currentHistRecord) return null;

                  return (
                    <div className="space-y-4">
                      {/* Historical Leger Header Selector & Actions */}
                      <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-600 block">
                            Pilih Berkas Leger Historis:
                          </label>
                          <select
                            value={currentHistRecord.id}
                            onChange={(e) => setSelectedHistoricalId(e.target.value)}
                            className="p-2 bg-white border border-slate-300 rounded-xl font-bold text-xs text-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                          >
                            {state.historicalLegers.map((h) => (
                              <option key={h.id} value={h.id}>
                                {h.title} ({h.records.length} siswa, {h.totalMatchedStudents} terhubung)
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setIsHistoricalImportOpen(true)}
                            className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
                          >
                            <Upload className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Impor Leger Lain</span>
                          </button>

                          <button
                            type="button"
                            onClick={handleExportLegerExcel}
                            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-md"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Export Excel (.xlsx)</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleOpenHistoricalLegerPreview(currentHistRecord)}
                            className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-300 font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
                          >
                            <Eye className="w-3.5 h-3.5 text-indigo-600" />
                            <span>Pratinjau PDF</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDownloadHistoricalLegerPDF(currentHistRecord)}
                            className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shadow-md transition-all cursor-pointer flex items-center gap-1.5"
                          >
                            <Printer className="w-3.5 h-3.5 text-slate-950" />
                            <span>Ekspor PDF Leger</span>
                          </button>

                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => {
                                setAdminConfirmModal({
                                  title: 'Hapus Riwayat Leger Historis?',
                                  subtitle: currentHistRecord.title,
                                  message: `Berkas riwayat leger "${currentHistRecord.title}" (${currentHistRecord.records.length} siswa) akan dihapus permanen dari sistem.`,
                                  confirmLabel: 'Ya, Hapus Leger Historis',
                                  variant: 'danger',
                                  onConfirm: async () => {
                                    await deleteHistoricalLegerRecord(currentHistRecord.id);
                                  },
                                });
                              }}
                              className="p-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 text-xs font-bold cursor-pointer transition-colors"
                              title="Hapus riwayat leger ini"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Summary Badges */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                        <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                          <span className="text-[10px] text-slate-500 block font-semibold">Tahun Ajaran Asal</span>
                          <span className="font-black text-slate-800">{currentHistRecord.tahunAjaranAsal} ({currentHistRecord.semesterAsal})</span>
                        </div>
                        <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                          <span className="text-[10px] text-slate-500 block font-semibold">Kelas Asal</span>
                          <span className="font-black text-slate-800">{currentHistRecord.kelasAsal}</span>
                        </div>
                        <div className="p-2.5 bg-emerald-50 rounded-xl border border-emerald-200">
                          <span className="text-[10px] text-emerald-700 block font-semibold">✓ Siswa Terhubung</span>
                          <span className="font-black text-emerald-800">
                            {currentHistRecord.totalMatchedStudents} / {currentHistRecord.totalStudentsImported} Siswa ({Math.round((currentHistRecord.totalMatchedStudents / (currentHistRecord.totalStudentsImported || 1)) * 100)}%)
                          </span>
                        </div>
                        <div className="p-2.5 bg-indigo-50 rounded-xl border border-indigo-200">
                          <span className="text-[10px] text-indigo-700 block font-semibold">Mapel Terdata</span>
                          <span className="font-black text-indigo-800">{currentHistRecord.subjectsDetected.length} Mata Pelajaran</span>
                        </div>
                      </div>

                      {/* Historical Students Table */}
                      <div className="overflow-x-auto rounded-2xl border border-slate-300 shadow-xs max-h-96">
                        <table className="w-full text-xs text-left border-collapse">
                          <thead className="bg-slate-900 text-white font-bold sticky top-0 z-10 text-[11px] uppercase">
                            <tr>
                              <th className="p-2 text-center w-10">No</th>
                              <th className="p-2 w-28">NISN</th>
                              <th className="p-2 min-w-[160px]">Nama Siswa</th>
                              <th className="p-2 min-w-[130px]">Status Data Sistem</th>
                              {currentHistRecord.subjectsDetected.map((subj) => (
                                <th key={subj} className="p-2 text-center min-w-[70px]">
                                  {subj.length > 10 ? `${subj.substring(0, 8)}..` : subj}
                                </th>
                              ))}
                              <th className="p-2 text-center bg-amber-600 text-white w-16">TOTAL</th>
                              <th className="p-2 text-center bg-blue-700 text-white w-16">RATA</th>
                              <th className="p-2 text-center bg-indigo-600 text-white w-14">RANK</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 bg-white">
                            {currentHistRecord.records.map((r, idx) => (
                              <tr key={idx} className="hover:bg-slate-50 font-semibold">
                                <td className="p-2 text-center text-slate-500 font-bold">{idx + 1}</td>
                                <td className="p-2 font-mono text-slate-600 text-[11px]">{r.nisn || '-'}</td>
                                <td className="p-2 font-black text-slate-800">{r.nama}</td>
                                <td className="p-2">
                                  {r.studentId ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                      Terhubung ({r.kelasSekarang || 'Aktif'})
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-300">
                                      Belum Terhubung
                                    </span>
                                  )}
                                </td>
                                {currentHistRecord.subjectsDetected.map((subj) => (
                                  <td key={subj} className="p-2 text-center text-slate-800 font-bold border-l border-slate-100">
                                    {r.scores[subj] !== null && r.scores[subj] !== undefined ? r.scores[subj] : '-'}
                                  </td>
                                ))}
                                <td className="p-2 text-center font-black bg-amber-50 text-amber-950 border-l border-slate-200">
                                  {r.totalScore ?? '-'}
                                </td>
                                <td className="p-2 text-center font-black bg-blue-50 text-blue-900 border-l border-slate-200">
                                  {r.averageScore ? r.averageScore.toFixed(1) : '-'}
                                </td>
                                <td className="p-2 text-center font-black bg-indigo-50 text-indigo-900 border-l border-slate-200">
                                  {r.rank ? `#${r.rank}` : '-'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })()
              )}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 1: SINKRONISASI ASESMEN CERDAS (SMART AUTO-SYNC & SATUAN)            */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {isSyncModalOpen && (
          <div className="fixed inset-0 z-50 flex justify-center p-3 sm:p-5 bg-slate-950/80 backdrop-blur-xs overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-200 text-slate-800 my-auto max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2.5rem)] flex flex-col overflow-hidden"
            >
              <div className="px-5 sm:px-6 pt-5 pb-3 flex items-center justify-between gap-2 border-b border-slate-100 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <Zap className="w-5 h-5 text-indigo-600 shrink-0" />
                  <h3 className="font-black text-slate-900 text-sm sm:text-base break-words [overflow-wrap:anywhere]">Sinkronisasi Nilai Asesmen SiMantri</h3>
                </div>
                <button onClick={() => setIsSyncModalOpen(false)} className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0">
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Mode Selector Tabs */}
              <div className="px-5 sm:px-6 py-2.5 flex flex-wrap items-center gap-2 border-b border-slate-100 shrink-0 bg-slate-50/60">
                <button
                  type="button"
                  onClick={() => setSyncModeTab('auto_all')}
                  className={`px-3 py-1.5 rounded-xl font-bold text-xs transition-all flex items-center gap-1.5 cursor-pointer ${
                    syncModeTab === 'auto_all'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>Tarik Otomatis Seluruh Asesmen ({matchingAssessments.length})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSyncModeTab('single_custom')}
                  className={`px-3 py-1.5 rounded-xl font-bold text-xs transition-all flex items-center gap-1.5 cursor-pointer ${
                    syncModeTab === 'single_custom'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <Filter className="w-3.5 h-3.5" />
                  <span>Pemetaan Khusus Satuan</span>
                </button>
              </div>

              <div className="p-5 sm:p-6 flex-1 min-h-0 overflow-y-auto overscroll-contain">
              {/* TAB CONTENT A: TARIK OTOMATIS SELURUH ASESMEN */}
              {syncModeTab === 'auto_all' && (
                <div className="space-y-4 text-xs">
                  <p className="text-slate-600 leading-relaxed font-medium">
                    Sistem mendeteksi seluruh paket asesmen yang telah dikoreksi di SiMantri untuk kelas <strong>{selectedClass}</strong> pada mapel <strong>{selectedSubject}</strong>, lalu memetakannya secara otomatis ke kolom PTS, PAS, dan Sumatif TP:
                  </p>

                  <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200 max-h-56 overflow-y-auto space-y-2">
                    {matchingAssessments.length === 0 ? (
                      <div className="p-4 text-center text-slate-500 italic">
                        Belum ada paket asesmen terdata untuk {selectedSubject} di kelas {selectedClass}. Anda dapat melakukan penginputan nilai secara manual atau memilih tab &quot;Pemetaan Khusus Satuan&quot;.
                      </div>
                    ) : (
                      matchingAssessments.map((a, i) => {
                        const jClean = cleanCanonical(a.judul);
                        const isAsts = a.jenis === 'ASTS' || jClean.includes('asts') || jClean.includes('pts') || jClean.includes('tengah');
                        const isAsas = a.jenis === 'ASAS' || jClean.includes('asas') || jClean.includes('pas') || jClean.includes('akhir');
                        const tpOrderIdx = matchingAssessments
                          .slice(0, i + 1)
                          .filter((m) => {
                            const mj = cleanCanonical(m.judul);
                            const mAsts = m.jenis === 'ASTS' || mj.includes('asts') || mj.includes('pts') || mj.includes('tengah');
                            const mAsas = m.jenis === 'ASAS' || mj.includes('asas') || mj.includes('pas') || mj.includes('akhir');
                            return !mAsts && !mAsas;
                          }).length;
                        const targetLabel = isAsts ? 'PTS' : isAsas ? 'PAS' : tpOrderIdx <= activeTPCount ? `TP ${tpOrderIdx}` : `Tidak dipetakan (> TP ${activeTPCount})`;

                        return (
                          <div key={a.id} className="p-2.5 bg-white rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
                            <div className="space-y-0.5 min-w-0">
                              <span className="font-bold text-slate-900 block">[{a.jenis}] {a.judul}</span>
                              <span className="text-[11px] text-slate-500">
                                {a.submissions?.length || 0} Siswa Selesai · T.P {a.tahunAjaran} ({a.semester})
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-[10px] text-slate-400 font-semibold">Petakan ke:</span>
                              <span className="px-2 py-0.5 rounded-lg bg-indigo-100 text-indigo-900 font-black text-xs border border-indigo-200">
                                {targetLabel}
                              </span>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <span className="text-[11px] text-slate-500 font-medium">
                      *Nilai siswa dicocokkan otomatis berdasarkan ID, NISN, atau Nama Siswa.
                    </span>

                    <div className="flex items-center justify-end gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setIsSyncModalOpen(false)}
                        className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        disabled={matchingAssessments.length === 0}
                        onClick={handleRunSmartAutoSyncAll}
                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs cursor-pointer shadow-md disabled:opacity-50 flex items-center gap-1.5"
                      >
                        <Zap className="w-3.5 h-3.5 text-amber-300" />
                        <span>Tarik &amp; Petakan Semua Nilai</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB CONTENT B: PEMETAAN KHUSUS SATUAN */}
              {syncModeTab === 'single_custom' && (
                <div className="space-y-4 text-xs">
                  <p className="text-slate-600 leading-relaxed font-medium">
                    Pilih salah satu paket soal / asesmen ujian SiMantri secara spesifik untuk diarahkan ke target kolom nilai yang Anda tentukan.
                  </p>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-800 block">Pilih Paket Asesmen SiMantri:</label>
                    <select
                      value={selectedAssessmentForSync}
                      onChange={(e) => setSelectedAssessmentForSync(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value="">-- Pilih Paket Asesmen --</option>
                      {state.assessments.map((a) => (
                        <option key={a.id} value={a.id}>
                          [{a.jenis}] {a.judul} - Kelas {a.kelas} ({a.submissions?.length || 0} Siswa Selesai)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-800 block">Mapping Target Kolom Nilai:</label>
                    <select
                      value={syncTargetColumn}
                      onChange={(e) => setSyncTargetColumn(e.target.value)}
                      className="w-full p-2.5 bg-amber-50 border border-amber-300 rounded-xl font-black text-amber-950 outline-none focus:ring-2 focus:ring-amber-500"
                    >
                      {activeTPKeys.map((k, i) => (
                        <option key={k} value={k}>Kolom TP {i + 1}</option>
                      ))}
                      <option value="PTS">Kolom PTS (Penilaian Tengah Semester)</option>
                      <option value="PAS">Kolom PAS (Penilaian Akhir Semester)</option>
                    </select>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setIsSyncModalOpen(false)}
                      className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={handleRunSingleSync}
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs cursor-pointer shadow-md"
                    >
                      Jalankan Sinkronisasi Satuan
                    </button>
                  </div>
                </div>
              )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* MODAL 2: ALAT BANTU INPUT MANUAL CEPAT (BATCH INPUT & SALIN EXCEL)        */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {isManualBatchModalOpen && (
          <div className="fixed inset-0 z-50 flex justify-center p-3 sm:p-5 bg-slate-950/80 backdrop-blur-xs overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl max-w-xl w-full shadow-2xl border border-slate-200 text-slate-800 my-auto max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2.5rem)] flex flex-col overflow-hidden"
            >
              <div className="px-5 sm:px-6 pt-5 pb-3 flex items-center justify-between gap-2 border-b border-slate-100 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <Edit3 className="w-5 h-5 text-purple-600 shrink-0" />
                  <h3 className="font-black text-slate-900 text-sm sm:text-base break-words [overflow-wrap:anywhere]">Alat Bantu Penginputan Nilai Manual</h3>
                </div>
                <button onClick={() => setIsManualBatchModalOpen(false)} className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 sm:p-6 space-y-4 text-xs flex-1 min-h-0 overflow-y-auto overscroll-contain">
                <p className="text-slate-600 leading-relaxed font-medium">
                  Fasilitas pengisian nilai cepat untuk memudahkan guru yang ingin melakukan input nilai massal, menempel data nilai dari Excel/Sheets, atau mengosongkan kolom.
                </p>

                {/* Section A: Tempel (Paste) dari Spreadsheet Excel */}
                <div className="p-4 bg-purple-50/70 border border-purple-200 rounded-2xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-black text-purple-950 text-xs uppercase flex items-center gap-1.5">
                      <ClipboardPaste className="w-4 h-4 text-purple-600 shrink-0" />
                      <span>1. Tempel Kolom Nilai dari Excel / Google Sheets</span>
                    </span>
                    <span className="text-[10px] bg-purple-200 text-purple-900 px-2 py-0.5 rounded-full font-bold shrink-0">
                      {studentsInClass.length} Siswa Berurutan
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-600">
                    Salin (Copy) satu kolom nilai dari berkas Excel/Sheets Anda, lalu tempel (Paste) ke kotak di bawah. Nilai akan dimasukkan secara berurutan sesuai urutan siswa di kelas.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1 sm:col-span-1">
                      <label className="font-bold text-slate-700 block">Target Kolom:</label>
                      <select
                        value={pasteTargetCol}
                        onChange={(e) => setPasteTargetCol(e.target.value)}
                        className="w-full p-2 bg-white border border-purple-300 rounded-xl font-bold text-slate-900 text-xs"
                      >
                        {activeTPKeys.map((k, i) => (
                          <option key={k} value={k}>Kolom TP {i + 1}</option>
                        ))}
                        <option value="PTS">Kolom PTS</option>
                        <option value="PAS">Kolom PAS</option>
                      </select>
                    </div>

                    <div className="space-y-1 sm:col-span-2 min-w-0">
                      <label className="font-bold text-slate-700 block">Tempel Teks Nilai:</label>
                      <AutoResizeTextarea
                        value={pasteExcelText}
                        onChange={(e) => setPasteExcelText(e.target.value)}
                        placeholder="Contoh:&#10;80&#10;85&#10;90&#10;78"
                        minRows={3}
                        className="w-full p-2 bg-white border border-purple-300 rounded-xl font-mono text-xs text-slate-900 outline-none focus:ring-2 focus:ring-purple-500"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleApplyPasteFromExcel}
                    className="w-full py-2 px-3 bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs rounded-xl shadow-xs transition-all cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <ClipboardPaste className="w-4 h-4 shrink-0" />
                    <span>Terapkan Nilai Clipboard ke Kolom {pasteTargetCol}</span>
                  </button>
                </div>

                {/* Section B: Isi Nilai Seragam */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
                  <span className="font-black text-slate-900 block text-xs uppercase">
                    2. Isi Nilai Seragam (Batch Uniform Fill)
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 block">Target Kolom:</label>
                      <select
                        value={batchTargetCol}
                        onChange={(e) => setBatchTargetCol(e.target.value)}
                        className="w-full p-2 bg-white border border-slate-300 rounded-xl font-bold text-slate-900 text-xs"
                      >
                        {activeTPKeys.map((k, i) => (
                          <option key={k} value={k}>Kolom TP {i + 1}</option>
                        ))}
                        <option value="PTS">Kolom PTS</option>
                        <option value="PAS">Kolom PAS</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 block">Nilai Seragam (0-100):</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={batchScoreVal}
                        onChange={(e) => {
                          const parsed = parseSafeGradeInput(e.target.value, { min: 0, max: 100 });
                          if (parsed !== undefined) setBatchScoreVal(parsed ?? 0);
                        }}
                        className="w-full p-2 bg-white border border-slate-300 rounded-xl font-black text-slate-950 text-center text-xs"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleApplyBatchScore}
                    className="w-full py-2 px-3 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all cursor-pointer"
                  >
                    Terapkan Nilai {batchScoreVal} ke Seluruh Siswa di {batchTargetCol}
                  </button>
                </div>

                {/* Section C: Kosongkan Kolom Tertentu */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
                  <span className="font-black text-slate-900 block text-xs uppercase">
                    3. Kosongkan Nilai Kolom
                  </span>
                  <p className="text-[11px] text-slate-500">
                    Klik salah satu tombol di bawah untuk menghapus seluruh nilai pada kolom tertentu:
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {activeTPKeys.map((k, i) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => handleClearColumnScore(k)}
                        className="px-2.5 py-1 bg-white hover:bg-rose-50 text-slate-700 hover:text-rose-700 border border-slate-300 rounded-lg font-bold text-xs cursor-pointer"
                      >
                        Hapus TP {i + 1}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => handleClearColumnScore('PTS')}
                      className="px-2.5 py-1 bg-white hover:bg-rose-50 text-slate-700 hover:text-rose-700 border border-slate-300 rounded-lg font-bold text-xs cursor-pointer"
                    >
                      Hapus PTS
                    </button>
                    <button
                      type="button"
                      onClick={() => handleClearColumnScore('PAS')}
                      className="px-2.5 py-1 bg-white hover:bg-rose-50 text-slate-700 hover:text-rose-700 border border-slate-300 rounded-lg font-bold text-xs cursor-pointer"
                    >
                      Hapus PAS
                    </button>
                  </div>
                </div>
              </div>

              <div className="px-5 sm:px-6 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end shrink-0">
                <button
                  type="button"
                  onClick={() => setIsManualBatchModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* MODAL 3: PENGATURAN BOBOT, ABSEN, KATROL & KKTP                           */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {isWeightModalOpen && (
          <div className="fixed inset-0 z-50 flex justify-center p-3 sm:p-5 bg-slate-950/80 backdrop-blur-xs overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-slate-200 text-slate-800 my-auto max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2.5rem)] flex flex-col overflow-hidden"
            >
              <div className="px-5 sm:px-6 pt-5 pb-3 flex items-center justify-between gap-2 border-b border-slate-100 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <Sliders className="w-5 h-5 text-amber-600 shrink-0" />
                  <h3 className="font-black text-slate-900 text-sm sm:text-base break-words [overflow-wrap:anywhere]">Pengaturan Bobot, Absen, Katrol &amp; KKTP</h3>
                </div>
                <button onClick={() => setIsWeightModalOpen(false)} className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 sm:p-6 space-y-4 text-xs flex-1 min-h-0 overflow-y-auto overscroll-contain">
                <div className="space-y-2">
                  <label className="font-bold text-slate-800 block">Bobot Kalkulasi Nilai Akhir Mentah (NA = 50% NRH + 30% NRS + 20% Absen):</label>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                      <span className="text-[11px] text-slate-500 font-semibold block">% NRH (TP)</span>
                      <input
                        type="number"
                        value={sheet.weightTPPercent ?? 50}
                        onChange={(e) => {
                          const parsed = parseSafeGradeInput(e.target.value, { min: 0, max: 100 });
                          if (parsed !== undefined) setSheet({ ...sheet, weightTPPercent: parsed ?? 0, updatedAtMs: Date.now() });
                        }}
                        className="w-full p-2 bg-white border border-slate-300 rounded-lg font-bold text-slate-900 text-center text-sm"
                      />
                    </div>
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                      <span className="text-[11px] text-slate-500 font-semibold block">% NRS Semester</span>
                      <input
                        type="number"
                        value={sheet.weightSemesterPercent ?? 30}
                        onChange={(e) => {
                          const parsed = parseSafeGradeInput(e.target.value, { min: 0, max: 100 });
                          if (parsed !== undefined) setSheet({ ...sheet, weightSemesterPercent: parsed ?? 0, updatedAtMs: Date.now() });
                        }}
                        className="w-full p-2 bg-white border border-slate-300 rounded-lg font-bold text-slate-900 text-center text-sm"
                      />
                    </div>
                    <div className="p-2.5 bg-sky-50 border border-sky-200 rounded-xl space-y-1">
                      <span className="text-[11px] text-sky-700 font-semibold block">% Nilai Absen</span>
                      <input
                        type="number"
                        value={sheet.weightAbsenPercent ?? 20}
                        onChange={(e) => {
                          const parsed = parseSafeGradeInput(e.target.value, { min: 0, max: 100 });
                          if (parsed !== undefined) setSheet({ ...sheet, weightAbsenPercent: parsed ?? 0, updatedAtMs: Date.now() });
                        }}
                        className="w-full p-2 bg-white border border-sky-300 rounded-lg font-bold text-sky-950 text-center text-sm"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="font-bold text-slate-800 block">Bobot Semester (PTS vs PAS) &amp; Total Pertemuan Absen:</label>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                      <span className="text-[11px] text-slate-500 font-semibold block">% PTS (ASTS)</span>
                      <input
                        type="number"
                        value={sheet.weightPTSPercent ?? 50}
                        onChange={(e) => {
                          const parsed = parseSafeGradeInput(e.target.value, { min: 0, max: 100 });
                          if (parsed !== undefined) setSheet({ ...sheet, weightPTSPercent: parsed ?? 0, updatedAtMs: Date.now() });
                        }}
                        className="w-full p-2 bg-white border border-slate-300 rounded-lg font-bold text-slate-900 text-center text-sm"
                      />
                    </div>
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                      <span className="text-[11px] text-slate-500 font-semibold block">% PAS (ASAS)</span>
                      <input
                        type="number"
                        value={sheet.weightPASPercent ?? 50}
                        onChange={(e) => {
                          const parsed = parseSafeGradeInput(e.target.value, { min: 0, max: 100 });
                          if (parsed !== undefined) setSheet({ ...sheet, weightPASPercent: parsed ?? 0, updatedAtMs: Date.now() });
                        }}
                        className="w-full p-2 bg-white border border-slate-300 rounded-lg font-bold text-slate-900 text-center text-sm"
                      />
                    </div>
                    <div className="p-2.5 bg-sky-50 border border-sky-200 rounded-xl space-y-1">
                      <span className="text-[11px] text-sky-700 font-semibold block">Total Absen (W9)</span>
                      <input
                        type="number"
                        min={0}
                        disabled={!isTotalAbsenManual && isAutoAbsenEnabled}
                        value={sheet.totalAbsenPertemuan ?? 0}
                        onChange={(e) => {
                          const parsed = parseSafeGradeInput(e.target.value, { min: 0, max: 365, round: true });
                          if (parsed === undefined) return;
                          setSheet({
                            ...sheet,
                            totalAbsenPertemuan: parsed ?? 0,
                            updatedAtMs: Date.now(),
                            attendanceSyncConfig: {
                              ...(sheet.attendanceSyncConfig || {}),
                              isTotalAbsenManual: true,
                            },
                          });
                        }}
                        className="w-full p-2 bg-white border border-sky-300 rounded-lg font-bold text-sky-950 text-center text-sm disabled:bg-sky-100/70"
                      />
                    </div>
                  </div>
                </div>

                {/* Konfigurasi Sinkronisasi Otomatis Portal Absensi & Bobot Status */}
                <div className="p-3 bg-sky-50/80 border border-sky-200 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-sky-950">Sinkronisasi Portal Absensi &amp; Bobot Kehadiran</span>
                    <label className="flex items-center gap-1.5 text-[11px] font-bold text-sky-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sheet.attendanceSyncConfig?.autoSyncEnabled !== false}
                        onChange={(e) =>
                          setSheet({
                            ...sheet,
                            attendanceSyncConfig: {
                              ...(sheet.attendanceSyncConfig || {}),
                              autoSyncEnabled: e.target.checked,
                            },
                          })
                        }
                        className="rounded border-sky-400 text-sky-600 focus:ring-sky-500"
                      />
                      <span>Auto-Sync Aktif</span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <span className="text-[11px] text-slate-600 font-semibold block">Sumber Data Portal</span>
                      <select
                        value={sheet.attendanceSyncConfig?.sourceMode || 'auto'}
                        onChange={(e) =>
                          setSheet({
                            ...sheet,
                            attendanceSyncConfig: {
                              ...(sheet.attendanceSyncConfig || {}),
                              sourceMode: e.target.value as AttendanceSyncSourceMode,
                            },
                          })
                        }
                        className="w-full p-2 bg-white border border-sky-300 rounded-lg font-bold text-slate-900 text-xs"
                      >
                        <option value="auto">Otomatis (Jurnal Mapel -&gt; Harian)</option>
                        <option value="jurnal_mapel">Jurnal Absensi Mapel ({portalAttendanceSync.jurnalSessionCount} sesi)</option>
                        <option value="daily_class">Absensi Harian Kelas ({portalAttendanceSync.dailySessionCount} hari)</option>
                      </select>
                    </div>
                    <div className="flex items-end">
                      <button
                        type="button"
                        onClick={() =>
                          setSheet({
                            ...sheet,
                            attendanceSyncConfig: {
                              ...(sheet.attendanceSyncConfig || {}),
                              isTotalAbsenManual: !sheet.attendanceSyncConfig?.isTotalAbsenManual,
                            },
                          })
                        }
                        className="w-full p-2 rounded-lg bg-white hover:bg-sky-100 border border-sky-300 font-bold text-sky-900 text-xs cursor-pointer"
                      >
                        {sheet.attendanceSyncConfig?.isTotalAbsenManual
                          ? 'Kunci Kembali Total W9 ke Portal'
                          : 'Buka Edit Manual Total W9'}
                      </button>
                    </div>
                  </div>

                  {(() => {
                    const w = resolveAttendanceWeights(sheet.attendanceSyncConfig);
                    const updateW = (key: 'dispensasiWeight' | 'terlambatWeight' | 'sakitWeight' | 'izinWeight', v: number) =>
                      setSheet({
                        ...sheet,
                        attendanceSyncConfig: {
                          ...(sheet.attendanceSyncConfig || {}),
                          [key]: v,
                        },
                      });
                    return (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div className="space-y-1">
                          <span className="text-[10.5px] text-slate-600 font-semibold block">Dispensasi (D)</span>
                          <select
                            value={w.dispensasiWeight}
                            onChange={(e) => updateW('dispensasiWeight', Number(e.target.value))}
                            className="w-full p-1.5 bg-white border border-sky-300 rounded-lg font-bold text-slate-900 text-xs text-center"
                          >
                            <option value={1}>1 (100% Hadir)</option>
                            <option value={0.5}>0.5 (Parsial)</option>
                            <option value={0}>0 (Tidak Dihitung)</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <span className="text-[10.5px] text-slate-600 font-semibold block">Terlambat (T)</span>
                          <select
                            value={w.terlambatWeight}
                            onChange={(e) => updateW('terlambatWeight', Number(e.target.value))}
                            className="w-full p-1.5 bg-white border border-sky-300 rounded-lg font-bold text-slate-900 text-xs text-center"
                          >
                            <option value={1}>1 (100% Hadir)</option>
                            <option value={0.5}>0.5 (Parsial)</option>
                            <option value={0}>0 (Tidak Dihitung)</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <span className="text-[10.5px] text-slate-600 font-semibold block">Sakit (S)</span>
                          <select
                            value={w.sakitWeight}
                            onChange={(e) => updateW('sakitWeight', Number(e.target.value))}
                            className="w-full p-1.5 bg-white border border-sky-300 rounded-lg font-bold text-slate-900 text-xs text-center"
                          >
                            <option value={0}>0 (Default)</option>
                            <option value={0.5}>0.5 (Parsial)</option>
                            <option value={1}>1 (Penuh)</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <span className="text-[10.5px] text-slate-600 font-semibold block">Izin (I)</span>
                          <select
                            value={w.izinWeight}
                            onChange={(e) => updateW('izinWeight', Number(e.target.value))}
                            className="w-full p-1.5 bg-white border border-sky-300 rounded-lg font-bold text-slate-900 text-xs text-center"
                          >
                            <option value={0}>0 (Default)</option>
                            <option value={0.5}>0.5 (Parsial)</option>
                            <option value={1}>1 (Penuh)</option>
                          </select>
                        </div>
                      </div>
                    );
                  })()}
                  <p className="text-[10px] text-sky-800">
                    Catatan: Hadir (H) selalu berbobot <strong>1</strong> dan Alpha (A) selalu berbobot <strong>0</strong>.
                  </p>
                </div>

                <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-2xl space-y-3">
                  <label className="flex items-center justify-between font-bold text-slate-900 cursor-pointer">
                    <span>Aktifkan Rumus Konversi / Katrol (NAR = U14 + (NA-MIN)/(MAX-MIN)*(U15-U14))</span>
                    <input
                      type="checkbox"
                      checked={sheet.useKatrol !== false}
                      onChange={(e) => setSheet({ ...sheet, useKatrol: e.target.checked })}
                      className="rounded border-amber-400 text-indigo-600 focus:ring-indigo-500"
                    />
                  </label>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="space-y-1">
                      <span className="text-[11px] text-slate-600 font-semibold block">KKM Katrol (U14)</span>
                      <input
                        type="number"
                        value={sheet.katrolKkm ?? sheet.kktp ?? 78}
                        onChange={(e) => setSheet({ ...sheet, katrolKkm: Number(e.target.value) || 78 })}
                        className="w-full p-2 bg-white border border-amber-300 rounded-lg font-bold text-amber-950 text-center text-sm"
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="text-[11px] text-slate-600 font-semibold block">Nilai Harapan (U15)</span>
                      <input
                        type="number"
                        value={sheet.katrolNilaiHarapan ?? 90}
                        onChange={(e) => setSheet({ ...sheet, katrolNilaiHarapan: Number(e.target.value) || 90 })}
                        className="w-full p-2 bg-white border border-emerald-300 rounded-lg font-bold text-emerald-950 text-center text-sm"
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="text-[11px] text-slate-600 font-semibold block">KKTP (N5)</span>
                      <input
                        type="number"
                        value={sheet.kktp ?? 78}
                        onChange={(e) => setSheet({ ...sheet, kktp: Number(e.target.value) || 78 })}
                        className="w-full p-2 bg-white border border-slate-300 rounded-lg font-bold text-slate-900 text-center text-sm"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="px-5 sm:px-6 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    saveGradeRecapSheet(sheet);
                    setIsWeightModalOpen(false);
                    showToast('Pengaturan Diterapkan', 'Konfigurasi bobot, absen, katrol, dan KKTP berhasil disimpan.', 'success');
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold text-xs cursor-pointer shadow-md"
                >
                  Terapkan Pengaturan
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* MODAL 4: EXPORT FORMAT RESMI & SINKRONISASI E-RAPOR SMA                   */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {isERaporModalOpen && (
          <div className="fixed inset-0 z-50 flex justify-center p-3 sm:p-5 bg-slate-950/80 backdrop-blur-xs overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-200 text-slate-800 my-auto max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2.5rem)] flex flex-col overflow-hidden"
            >
              {/* Modal Header */}
              <div className="px-5 sm:px-6 pt-5 pb-3 flex items-start justify-between gap-3 border-b border-slate-100 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-blue-700 to-indigo-600 flex items-center justify-center text-white shadow-md shrink-0">
                    <FileSpreadsheet className="w-5 h-5 text-white" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-black text-slate-900 text-sm sm:text-base leading-snug">
                      Format Resmi Excel e-Rapor SMA (Kemendikdasmen)
                    </h3>
                    <p className="text-[11px] sm:text-xs text-slate-500 font-medium">
                      SMAN 3 Tumijajar • 100% Presisi Struktur, Hidden Rows, Formula Validasi &amp; Ceklis TP
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setIsERaporModalOpen(false)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer p-1 rounded-lg hover:bg-slate-100 transition-colors shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Navigation Tabs */}
              <div className="px-5 sm:px-6 py-2.5 border-b border-slate-100 bg-slate-50/70 shrink-0">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 p-1 bg-slate-100 rounded-2xl text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setERaporModalTab('export')}
                    className={`flex-1 min-w-0 py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer ${
                      eRaporModalTab === 'export'
                        ? 'bg-white text-blue-900 shadow-xs font-black'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <FileDown className="w-4 h-4 text-blue-600 shrink-0" />
                    <span>1. Unduh File Excel e-Rapor</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setERaporModalTab('import')}
                    className={`flex-1 min-w-0 py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer ${
                      eRaporModalTab === 'import'
                        ? 'bg-white text-indigo-900 shadow-xs font-black'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Upload className="w-4 h-4 text-indigo-600 shrink-0" />
                    <span>2. Sinkron Template Asli e-Rapor</span>
                  </button>
                </div>
              </div>

              <div className="p-5 sm:p-6 flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4">

              {/* TAB 1: EXPORT EXCEL E-RAPOR */}
              {eRaporModalTab === 'export' && (
                <div className="space-y-4 text-xs">
                  {/* Mode Selection Cards */}
                  <div className="space-y-2">
                    <label className="font-bold text-slate-800 block text-xs">
                      Pilih Format Penulisan Nilai &amp; Ceklis TP:
                    </label>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {/* Mode 1: Standar Mesin e-Rapor (Default) */}
                      <div
                        onClick={() => setERaporExportOption('standard')}
                        className={`p-3 rounded-2xl border-2 transition-all cursor-pointer flex flex-col justify-between space-y-2 ${
                          eRaporExportOption === 'standard'
                            ? 'bg-blue-50/60 border-blue-600 ring-2 ring-blue-300'
                            : 'bg-white border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-black text-slate-900 text-xs">Standar Mesin</span>
                            <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-blue-100 text-blue-800">
                              Default Resmi
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 leading-relaxed">
                            Ceklis dikonversi menjadi huruf <strong>"T"</strong> dan <strong>"R"</strong>. Rumus <code className="bg-slate-100 px-1 rounded">=COUNTIF</code> terpasang presisi. Siap diimport ke server e-Rapor SMA.
                          </p>
                        </div>
                        <div className="flex items-center gap-1 text-[10px] text-blue-700 font-bold">
                          <Check className="w-3.5 h-3.5" />
                          <span>100% Kompatibel Parser e-Rapor</span>
                        </div>
                      </div>

                      {/* Mode 2: Template Kosong (Blank Template) */}
                      <div
                        onClick={() => setERaporExportOption('blank_template')}
                        className={`p-3 rounded-2xl border-2 transition-all cursor-pointer flex flex-col justify-between space-y-2 ${
                          eRaporExportOption === 'blank_template'
                            ? 'bg-emerald-50/60 border-emerald-600 ring-2 ring-emerald-300'
                            : 'bg-white border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-black text-slate-900 text-xs">Template Kosong</span>
                            <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-emerald-100 text-emerald-800">
                              Tanpa Nilai
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 leading-relaxed">
                            Sel Nilai Rapor dan Ceklis TP <strong>dikosongkan (blank)</strong>. Data siswa, NISN, UUID, deskripsi TP (≤100 karakter), dan rumus validasi tetap lengkap.
                          </p>
                        </div>
                        <div className="flex items-center gap-1 text-[10px] text-emerald-700 font-bold">
                          <Check className="w-3.5 h-3.5" />
                          <span>Siap Diisi Manual di Excel</span>
                        </div>
                      </div>

                      {/* Mode 3: Mode Simbol Ceklis Visual */}
                      <div
                        onClick={() => setERaporExportOption('visual_check')}
                        className={`p-3 rounded-2xl border-2 transition-all cursor-pointer flex flex-col justify-between space-y-2 ${
                          eRaporExportOption === 'visual_check'
                            ? 'bg-purple-50/60 border-purple-600 ring-2 ring-purple-300'
                            : 'bg-white border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-black text-slate-900 text-xs">Ceklis Visual</span>
                            <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-purple-100 text-purple-800">
                              Simbol ✓
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 leading-relaxed">
                            Ceklis diisi simbol <strong>"✓"</strong> di dalam sel Excel dengan penyesuaian formula COUNTIF dan Data Validation. Cocok untuk printout / arsip visual.
                          </p>
                        </div>
                        <div className="flex items-center gap-1 text-[10px] text-purple-700 font-bold">
                          <Check className="w-3.5 h-3.5" />
                          <span>Tampilan Centang Visual</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Metadata & Technical Specs Summary */}
                  <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                    <span className="font-black text-slate-900 block text-xs uppercase tracking-wider">
                      Struktur Presisi File Excel yang Akan Dihasilkan:
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                      <div className="p-2 bg-white rounded-xl border border-slate-200">
                        <span className="text-slate-500 block">Nama File Unduhan:</span>
                        <strong className="text-slate-900 font-mono break-all">
                          f_nilai_ {sheet.kelas.trim()} _{sheet.mataPelajaran.trim()}.xlsx
                        </strong>
                      </div>
                      <div className="p-2 bg-white rounded-xl border border-slate-200">
                        <span className="text-slate-500 block">Nama Worksheet:</span>
                        <strong className="text-slate-900 font-mono">Worksheet</strong>
                      </div>
                      <div className="p-2 bg-white rounded-xl border border-slate-200">
                        <span className="text-slate-500 block">Data Peserta Didik:</span>
                        <strong className="text-slate-900">
                          {sheet.studentRecords.length} Siswa (Baris 7 - {6 + sheet.studentRecords.length})
                        </strong>
                      </div>
                      <div className="p-2 bg-white rounded-xl border border-slate-200">
                        <span className="text-slate-500 block">Kolom TP:</span>
                        <strong className="text-slate-900">
                          Kolom H s.d. {getColumnLetter(7 + activeTPCount)} ({activeTPCount} TP Aktif)
                        </strong>
                      </div>
                      <div className="p-2 bg-white rounded-xl border border-slate-200">
                        <span className="text-slate-500 block">Hidden Rows &amp; Cols:</span>
                        <strong className="text-slate-900">
                          Baris 4 (id_tp), Baris 5 (Deskripsi ≤100), Col B-D, TR, OP
                        </strong>
                      </div>
                      <div className="p-2 bg-white rounded-xl border border-slate-200 min-w-0">
                        <span className="text-slate-500 block">UUID Rombel / Mapel:</span>
                        <strong className="text-slate-900 break-words [overflow-wrap:anywhere] block" title={sheet.eraporMetadata?.rombelPembelajaranId || 'Otomatis'}>
                          {sheet.eraporMetadata?.rombelPembelajaranId ? 'Tersinkron' : 'Default SiMantri'}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {/* Validation State Warning if Not 100% Valid */}
                  {(() => {
                    const validCount = sheet.studentRecords.filter((r) => getStudentERaporValidation(r).isValid).length;
                    const invalidCount = sheet.studentRecords.length - validCount;
                    if (invalidCount === 0 || eRaporExportOption === 'blank_template') return null;

                    return (
                      <div className="p-3 bg-rose-50 border border-rose-300 rounded-2xl flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                          <span className="text-rose-800">
                            Terdapat <strong>{invalidCount} siswa</strong> yang belum memenuhi aturan validasi e-Rapor SMA. Anda tetap dapat mengunduh atau memperbaiki otomatis dengan 1-klik.
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={handleAutoFixInvalidStudents}
                          className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shrink-0 cursor-pointer shadow-2xs"
                        >
                          Perbaiki Otomatis
                        </button>
                      </div>
                    );
                  })()}

                  {/* Action Buttons */}
                  <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-2.5">
                    <button
                      type="button"
                      disabled={isProcessingERapor}
                      onClick={() => handleExecuteExportERapor('blank_template')}
                      className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs transition-all cursor-pointer flex items-center justify-center gap-2 active:scale-95 disabled:opacity-50"
                      title="Unduh template kosong e-Rapor resmi dengan sel nilai dan ceklis dikosongkan"
                    >
                      <Download className="w-4 h-4 text-slate-600" />
                      <span>Download Template Kosong (.xlsx)</span>
                    </button>

                    <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                      <button
                        type="button"
                        onClick={() => setIsERaporModalOpen(false)}
                        className="px-4 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 font-bold text-xs cursor-pointer"
                      >
                        Batal
                      </button>

                      <button
                        type="button"
                        disabled={isProcessingERapor}
                        onClick={() => handleExecuteExportERapor(eRaporExportOption)}
                        className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-700 via-indigo-700 to-indigo-800 hover:from-blue-600 hover:to-indigo-700 text-white font-black text-xs shadow-md transition-all cursor-pointer flex items-center gap-2 active:scale-95 disabled:opacity-50 btn-spring"
                      >
                        {isProcessingERapor ? (
                          <RefreshCw className="w-4 h-4 animate-spin text-white" />
                        ) : (
                          <FileSpreadsheet className="w-4 h-4 text-cyan-300" />
                        )}
                        <span>
                          {eRaporExportOption === 'blank_template'
                            ? 'Download Template Kosong (.xlsx)'
                            : eRaporExportOption === 'visual_check'
                            ? 'Download Format Ceklis Visual (.xlsx)'
                            : 'Download Format Resmi e-Rapor (.xlsx)'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: SINKRONISASI TEMPLATE ASLI E-RAPOR */}
              {eRaporModalTab === 'import' && (
                <div className="space-y-4 text-xs">
                  {/* Explanatory Guide Card */}
                  <div className="p-4 bg-indigo-50/70 border border-indigo-200 rounded-2xl space-y-2 text-slate-800">
                    <span className="font-black text-indigo-950 flex items-center gap-1.5 text-xs">
                      <Info className="w-4 h-4 text-indigo-600" />
                      <span>Mengapa Perlu Sinkronisasi dengan Template Asli Sekolah?</span>
                    </span>
                    <p className="text-[11.5px] text-slate-600 leading-relaxed">
                      Sistem e-Rapor SMA menghasilkan UUID acak unik untuk setiap Rombongan Belajar (<code className="bg-white px-1 rounded">pembelajaran_id</code>), ID Anggota Siswa (<code className="bg-white px-1 rounded">anggota_rombel_id</code>), dan ID TP (<code className="bg-white px-1 rounded">id_tp</code> di Baris 4).
                    </p>
                    <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-700 pl-1 font-medium">
                      <li>Unduh file template nilai kosong dari aplikasi e-Rapor SMA SMAN 3 Tumijajar.</li>
                      <li>Unggah file Excel tersebut melalui tombol di bawah.</li>
                      <li>SiMantri akan otomatis membaca seluruh UUID resmi, nama siswa, dan kode mapel.</li>
                      <li>Setelah terisi di SiMantri, file Excel yang diekspor akan 100% identik dengan server sekolah dan tidak akan error saat di-import kembali.</li>
                    </ol>
                  </div>

                  {/* Hidden File Input & Upload Dropzone */}
                  <input
                    ref={eRaporFileInputRef}
                    type="file"
                    accept=".xlsx"
                    onChange={handleUploadERaporTemplateFile}
                    className="hidden"
                  />

                  <div
                    onClick={() => eRaporFileInputRef.current?.click()}
                    className="p-8 border-2 border-dashed border-indigo-300 hover:border-indigo-500 bg-indigo-50/30 hover:bg-indigo-50/60 rounded-3xl transition-all cursor-pointer flex flex-col items-center justify-center text-center space-y-2"
                  >
                    <div className="w-12 h-12 rounded-2xl bg-indigo-100 flex items-center justify-center text-indigo-600 shadow-xs">
                      <Upload className="w-6 h-6" />
                    </div>
                    <div>
                      <span className="font-black text-indigo-950 text-sm block">
                        Klik untuk Memilih File Excel Template Resmi e-Rapor (.xlsx)
                      </span>
                      <p className="text-slate-500 text-[11px] mt-0.5">
                        File format resmi unduhan e-Rapor (nama berawalan <code>f_nilai_...</code>)
                      </p>
                    </div>
                  </div>

                  {/* Current Sync Status Card */}
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-800 text-xs">Status Sinkronisasi Metadata:</span>
                      {sheet.eraporMetadata?.templateSyncedAt ? (
                        <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-900 border border-emerald-300 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Tersinkron dengan Server e-Rapor</span>
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-slate-200 text-slate-700">
                          Menggunakan Default SiMantri
                        </span>
                      )}
                    </div>

                    {sheet.eraporMetadata?.templateSyncedAt && (
                      <div className="grid grid-cols-2 gap-2 text-[11px] pt-1 border-t border-slate-200">
                        <div>
                          <span className="text-slate-500 block">Waktu Sinkronisasi:</span>
                          <strong className="text-slate-900">
                            {new Date(sheet.eraporMetadata.templateSyncedAt).toLocaleString('id-ID')}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Kode Mata Pelajaran:</span>
                          <strong className="text-slate-900 font-mono">
                            {sheet.eraporMetadata.kodeMapel || '-'}
                          </strong>
                        </div>
                        <div className="col-span-2">
                          <span className="text-slate-500 block">UUID Rombel / Pembelajaran:</span>
                          <strong className="text-slate-900 font-mono text-[10px] break-all">
                            {sheet.eraporMetadata.rombelPembelajaranId || '-'}
                          </strong>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Modal Footer for Tab 2 */}
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setIsERaporModalOpen(false)}
                      className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs cursor-pointer"
                    >
                      Tutup
                    </button>
                  </div>
                </div>
              )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* MODAL PRATINJAU PDF INTERAKTIF (ZOOM, CETAK, UNDUH LANGSUNG)             */}
      {/* ========================================================================= */}
      <PDFPreviewModal
        isOpen={isPDFPreviewModalOpen}
        onClose={() => {
          setIsPDFPreviewModalOpen(false);
          if (pdfPreviewData.blobUrl) {
            URL.revokeObjectURL(pdfPreviewData.blobUrl);
          }
        }}
        title={pdfPreviewData.title}
        subtitle={pdfPreviewData.subtitle}
        blobUrl={pdfPreviewData.blobUrl}
        fileName={pdfPreviewData.fileName}
        doc={pdfPreviewData.doc}
      />

      {/* ========================================================================= */}
      {/* MODAL KONFIRMASI KUNCI PERMANEN (FINAL) MUTLAK                           */}
      {/* ========================================================================= */}
      <PermanentLockConfirmModal
        isOpen={isPermanentLockModalOpen}
        onClose={() => setIsPermanentLockModalOpen(false)}
        sheet={sheet}
        onConfirmLock={handleConfirmPermanentLock}
        metrics={{
          totalStudents: sheetMetrics.totalStudents,
          filledCount: sheetMetrics.filledCount,
          avgScore: sheetMetrics.avgScore,
          highestScore: sheetMetrics.highestScore,
          lowestScore: sheetMetrics.lowestScore,
        }}
        kelasXWarning={sheetCalc.kelasXValidation.isExceeded ? sheetCalc.kelasXValidation : undefined}
      />

      {/* ========================================================================= */}
      {/* MODAL PERINGATAN EKSPOR KELAS X (NILAI 78/79 > 3 SISWA)                   */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {pendingExportAction && (
          <div className="fixed inset-0 z-50 flex justify-center items-center p-4 bg-slate-950/80 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-rose-300 overflow-hidden text-slate-800"
            >
              <div className="px-6 py-4 bg-rose-600 text-white flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <ShieldAlert className="w-5 h-5 text-amber-200 shrink-0" />
                  <h3 className="font-black text-sm uppercase tracking-wide">
                    Peringatan Validasi Nilai Kelas X ({sheet.kelas})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingExportAction(null)}
                  className="p-1 rounded-lg hover:bg-rose-700 text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 space-y-4 text-xs">
                <p className="font-semibold text-slate-700 leading-relaxed">
                  Pada kelas <strong className="text-slate-900">{sheet.kelas}</strong> saat ini terdapat{' '}
                  <strong className="text-rose-700">{sheetCalc.kelasXValidation.count78And79} siswa</strong> yang memperoleh nilai akhir{' '}
                  <strong>78 atau 79</strong> (batas ketentuan maksimal adalah <strong>3 siswa</strong>, kelebihan{' '}
                  <strong>{sheetCalc.kelasXValidation.excessCount} siswa</strong>).
                </p>

                <div className="p-3 bg-rose-50 border border-rose-200 rounded-2xl space-y-2 max-h-40 overflow-y-auto">
                  <span className="font-black text-rose-900 block uppercase text-[10.5px]">
                    Daftar Siswa Bernilai 78 / 79:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {sheetCalc.kelasXValidation.affectedStudents.map((st) => (
                      <span
                        key={st.studentId}
                        className="px-2 py-0.5 rounded-lg bg-white border border-rose-300 font-bold text-rose-900 text-[11px]"
                      >
                        {st.studentName} ({st.score})
                      </span>
                    ))}
                  </div>
                </div>

                <p className="text-[11px] text-slate-500">
                  Disarankan menyesuaikan kolom <strong>NILAI DEAL</strong> atau parameter <strong>Katrol</strong> terlebih dahulu sebelum mengekspor dokumen resmi.
                </p>
              </div>

              <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingExportAction(null)}
                  className="px-4 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-bold text-xs cursor-pointer"
                >
                  Batal &amp; Perbaiki Nilai
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const fn = pendingExportAction;
                    setPendingExportAction(null);
                    if (fn) await fn();
                  }}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black text-xs shadow-md cursor-pointer"
                >
                  Tetap Ekspor Dokumen
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* MODAL IMPOR LEGER HISTORIS EXCEL (TAHUN & KELAS SEBELUMNYA)               */}
      {/* ========================================================================= */}
      <HistoricalLegerImportModal
        isOpen={isHistoricalImportOpen}
        onClose={() => setIsHistoricalImportOpen(false)}
        currentClass={selectedClass}
        currentSubject={selectedSubject}
        onImportSuccess={(record: HistoricalLegerImportRecord) => {
          setSelectedHistoricalId(record.id);
          setTab4ViewMode('historical_leger');
          handleSwitchTab('tab4');
        }}
      />

      {/* ========================================================================= */}
      {/* MODAL PUSAT MANAJEMEN DATA NILAI & LEGER SEMUA KELAS (KHUSUS ADMIN)      */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {isAdmin && isAdminDataManagerOpen && (
          <div className="fixed inset-0 z-50 flex justify-center p-2 sm:p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              className="bg-white rounded-3xl max-w-6xl w-full shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[calc(100dvh-1.5rem)] flex flex-col text-slate-800"
            >
              {/* Modal Header */}
              <div className="px-5 py-4 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div>
                  <h3 className="text-sm sm:text-base font-black flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-amber-400" />
                    <span>Pusat Manajemen Data Nilai &amp; Leger Semua Kelas (Administrator)</span>
                  </h3>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    Ubah, buka kunci, kosongkan, atau hapus lembar nilai &amp; nilai siswa lintas seluruh kelas dan mata pelajaran secara terpusat.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsAdminDataManagerOpen(false)}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Stats & Filter Bar */}
              <div className="p-4 bg-slate-50 border-b border-slate-200 space-y-3 shrink-0">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="p-3 rounded-2xl bg-white border border-slate-200">
                    <span className="text-[10.5px] text-slate-500 font-bold block">Total Lembar Nilai</span>
                    <span className="text-lg font-black text-slate-900 tabular-nums">{adminManagerStats.totalSheets}</span>
                  </div>
                  <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200">
                    <span className="text-[10.5px] text-emerald-700 font-bold block">Berstatus DRAFT (Terbuka)</span>
                    <span className="text-lg font-black text-emerald-900 tabular-nums">{adminManagerStats.draftCount}</span>
                  </div>
                  <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200">
                    <span className="text-[10.5px] text-rose-700 font-bold block">Berstatus FINAL (Terkunci)</span>
                    <span className="text-lg font-black text-rose-900 tabular-nums">{adminManagerStats.finalCount}</span>
                  </div>
                  <div className="p-3 rounded-2xl bg-indigo-50 border border-indigo-200">
                    <span className="text-[10.5px] text-indigo-700 font-bold block">Total Baris Nilai Terisi</span>
                    <span className="text-lg font-black text-indigo-900 tabular-nums">{adminManagerStats.totalFilledEntries}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <div className="relative flex-1 min-w-0 sm:min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={adminMgrSearch}
                      onChange={(e) => setAdminMgrSearch(e.target.value)}
                      placeholder="Cari mapel, kelas, guru, atau tahun ajaran..."
                      className="w-full min-w-0 pl-8 pr-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-medium outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <select
                    value={adminMgrClass}
                    onChange={(e) => setAdminMgrClass(e.target.value)}
                    className="p-2 bg-white border border-slate-300 rounded-xl text-xs font-bold outline-none"
                  >
                    <option value="ALL">Semua Kelas</option>
                    {availableClasses.map((c) => (
                      <option key={c} value={c}>Kelas {c}</option>
                    ))}
                  </select>
                  <select
                    value={adminMgrSubject}
                    onChange={(e) => setAdminMgrSubject(e.target.value)}
                    className="p-2 bg-white border border-slate-300 rounded-xl text-xs font-bold outline-none max-w-full sm:max-w-[190px]"
                  >
                    <option value="ALL">Semua Mapel</option>
                    {availableSubjects.map((sbj) => (
                      <option key={sbj} value={sbj}>{sbj}</option>
                    ))}
                  </select>
                  <select
                    value={adminMgrStatus}
                    onChange={(e) => setAdminMgrStatus(e.target.value as 'ALL' | 'DRAFT' | 'FINAL')}
                    className="p-2 bg-white border border-slate-300 rounded-xl text-xs font-bold outline-none"
                  >
                    <option value="ALL">Semua Status</option>
                    <option value="DRAFT">DRAFT</option>
                    <option value="FINAL">FINAL</option>
                  </select>

                  {adminMgrSelectedIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setAdminConfirmModal({
                          title: `Hapus ${adminMgrSelectedIds.length} Lembar Nilai Terpilih?`,
                          subtitle: 'Penghapusan Massal Data Nilai Administrator',
                          message: `Sebanyak ${adminMgrSelectedIds.length} lembar rekap nilai beserta seluruh data nilai siswa di dalamnya akan dihapus permanen dari sistem.`,
                          confirmLabel: `Ya, Hapus ${adminMgrSelectedIds.length} Lembar`,
                          variant: 'danger',
                          onConfirm: async () => {
                            await deleteMultipleGradeRecapSheets(adminMgrSelectedIds);
                            setAdminMgrSelectedIds([]);
                          },
                        });
                      }}
                      className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-sm"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hapus Terpilih ({adminMgrSelectedIds.length})</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Sheets Table */}
              <div className="flex-1 overflow-auto p-4">
                {adminFilteredSheets.length === 0 ? (
                  <div className="p-10 text-center text-slate-500 text-xs border-2 border-dashed border-slate-200 rounded-2xl">
                    Tidak ada lembar rekap nilai tersimpan yang cocok dengan filter ini.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-slate-200">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-800 text-white font-black uppercase text-[10.5px]">
                          <th className="p-2.5 text-center w-10">
                            <input
                              type="checkbox"
                              checked={
                                adminFilteredSheets.length > 0 &&
                                adminFilteredSheets.every((s) => adminMgrSelectedIds.includes(s.id))
                              }
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setAdminMgrSelectedIds(adminFilteredSheets.map((s) => s.id));
                                } else {
                                  setAdminMgrSelectedIds([]);
                                }
                              }}
                              className="rounded cursor-pointer"
                            />
                          </th>
                          <th className="p-2.5">Kelas &amp; Periode</th>
                          <th className="p-2.5">Mata Pelajaran &amp; Guru</th>
                          <th className="p-2.5 text-center">Terisi</th>
                          <th className="p-2.5 text-center">Rerata</th>
                          <th className="p-2.5 text-center">Status</th>
                          <th className="p-2.5 text-right">Aksi Pengelolaan Admin</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 bg-white">
                        {adminFilteredSheets.map((itemSheet) => {
                          const calc = calculateGradeRecapSheetMetrics(itemSheet);
                          const totalSt = itemSheet.studentRecords?.length || 0;
                          let filled = 0;
                          let sum = 0;
                          itemSheet.studentRecords?.forEach((r) => {
                            const v = calc.byStudentId.get(r.studentId)?.nilaiFinal ?? null;
                            if (typeof v === 'number' && !isNaN(v)) {
                              filled++;
                              sum += v;
                            }
                          });
                          const avg = filled > 0 ? Math.round((sum / filled) * 10) / 10 : 0;
                          const isChecked = adminMgrSelectedIds.includes(itemSheet.id);

                          return (
                            <tr key={itemSheet.id} className="hover:bg-slate-50">
                              <td className="p-2.5 text-center">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={(e) => {
                                    setAdminMgrSelectedIds((prev) =>
                                      e.target.checked
                                        ? [...prev, itemSheet.id]
                                        : prev.filter((id) => id !== itemSheet.id)
                                    );
                                  }}
                                  className="rounded cursor-pointer"
                                />
                              </td>
                              <td className="p-2.5">
                                <span className="font-black text-slate-900 block">Kelas {itemSheet.kelas}</span>
                                <span className="text-[10.5px] text-slate-500">
                                  {itemSheet.tahunAjaran} · {itemSheet.semester}
                                </span>
                              </td>
                              <td className="p-2.5">
                                <span className="font-bold text-slate-900 block">{itemSheet.mataPelajaran}</span>
                                <span className="text-[10.5px] text-slate-500">{itemSheet.guruName || 'Guru Mapel'}</span>
                              </td>
                              <td className="p-2.5 text-center font-bold tabular-nums">
                                {filled}/{totalSt}
                              </td>
                              <td className="p-2.5 text-center font-black text-indigo-700 tabular-nums">
                                {avg || '-'}
                              </td>
                              <td className="p-2.5 text-center">
                                {itemSheet.isFinalLocked ? (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-200">
                                    FINAL
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                    DRAFT
                                  </span>
                                )}
                              </td>
                              <td className="p-2.5">
                                <div className="flex flex-wrap items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTahunAjaran(itemSheet.tahunAjaran);
                                      setSemester(itemSheet.semester);
                                      setSelectedClass(itemSheet.kelas);
                                      setSelectedSubject(itemSheet.mataPelajaran);
                                      setAdminOverrideEdit(Boolean(itemSheet.isFinalLocked));
                                      setIsAdminDataManagerOpen(false);
                                      handleSwitchTab('tab1');
                                      showToast(
                                        'Lembar Dimuat',
                                        `Siap mengedit ${itemSheet.mataPelajaran} Kelas ${itemSheet.kelas}.`,
                                        'info'
                                      );
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-600 hover:text-white text-indigo-800 border border-indigo-200 font-bold text-[11px] flex items-center gap-1 cursor-pointer transition-colors"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    <span>Edit Nilai</span>
                                  </button>

                                  {itemSheet.isFinalLocked ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setAdminConfirmModal({
                                          title: 'Buka Kunci Lembar Nilai?',
                                          subtitle: `${itemSheet.mataPelajaran} · Kelas ${itemSheet.kelas}`,
                                          message:
                                            'Lembar nilai akan dikembalikan menjadi DRAFT agar guru maupun admin bisa mengedit.',
                                          confirmLabel: 'Ya, Buka Kunci',
                                          variant: 'warning',
                                          onConfirm: async () => {
                                            await unlockGradeRecapSheetAdmin(itemSheet.id);
                                          },
                                        })
                                      }
                                      className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                                      title="Buka kunci FINAL ke DRAFT"
                                    >
                                      <LockOpen className="w-3 h-3" />
                                      <span>Buka</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        lockGradeRecapSheetFinal(itemSheet.id, 'Difinalisasi oleh Administrator')
                                      }
                                      className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                                      title="Kunci final"
                                    >
                                      <Lock className="w-3 h-3" />
                                      <span>Kunci</span>
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() =>
                                      setAdminConfirmModal({
                                        title: 'Reset Seluruh Nilai Lembar Ini?',
                                        subtitle: `${itemSheet.mataPelajaran} · Kelas ${itemSheet.kelas}`,
                                        message:
                                          'Semua angka TP, PTS, PAS, Nilai Deal, dan deskripsi siswa pada lembar ini akan dikosongkan ke blanko awal.',
                                        confirmLabel: 'Ya, Reset Semua Nilai',
                                        variant: 'warning',
                                        onConfirm: async () => {
                                          const cleared: SubjectGradeRecapSheet = {
                                            ...itemSheet,
                                            isFinalLocked: false,
                                            statusLock: 'DRAFT',
                                            studentRecords: (itemSheet.studentRecords || []).map((rec) =>
                                              buildClearedStudentGradeRecord(rec, itemSheet.activeTPCount || 6)
                                            ),
                                            updatedAt: new Date().toISOString(),
                                          };
                                          await saveGradeRecapSheet(cleared);
                                          showToast(
                                            'Lembar Direset',
                                            `Nilai ${itemSheet.mataPelajaran} kelas ${itemSheet.kelas} telah dikosongkan.`,
                                            'info'
                                          );
                                        },
                                      })
                                    }
                                    className="px-2 py-1 rounded-lg bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-300 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                                    title="Kosongkan nilai semua siswa pada lembar ini"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>Reset</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      setAdminConfirmModal({
                                        title: 'Hapus Lembar Nilai Permanen?',
                                        subtitle: `${itemSheet.mataPelajaran} · Kelas ${itemSheet.kelas}`,
                                        message:
                                          'Lembar rekap nilai ini akan dihapus permanen dari sistem beserta keterkaitannya di Leger Kelas.',
                                        confirmLabel: 'Ya, Hapus Permanen',
                                        variant: 'danger',
                                        onConfirm: async () => {
                                          await deleteGradeRecapSheet(itemSheet.id);
                                          setAdminMgrSelectedIds((prev) => prev.filter((id) => id !== itemSheet.id));
                                        },
                                      })
                                    }
                                    className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                                    title="Hapus lembar nilai"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>Hapus</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs shrink-0">
                <span className="text-slate-500">
                  Menampilkan <strong>{adminFilteredSheets.length}</strong> dari <strong>{allGradeSheetsSorted.length}</strong> lembar nilai tersimpan.
                </span>
                <button
                  type="button"
                  onClick={() => setIsAdminDataManagerOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs cursor-pointer"
                >
                  Tutup Pusat Manajemen
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* MODAL KONFIRMASI AKSI ADMINISTRATOR (PENGGANTI WINDOW.CONFIRM)            */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {adminConfirmModal && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 text-slate-800"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                      adminConfirmModal.variant === 'danger'
                        ? 'bg-rose-100 text-rose-600'
                        : 'bg-amber-100 text-amber-600'
                    }`}
                  >
                    {adminConfirmModal.variant === 'danger' ? (
                      <Trash2 className="w-5 h-5" />
                    ) : (
                      <LockOpen className="w-5 h-5" />
                    )}
                  </div>
                  <div>
                    <h4 className="font-black text-sm text-slate-900">{adminConfirmModal.title}</h4>
                    {adminConfirmModal.subtitle && (
                      <p className="text-[11px] text-slate-500 mt-0.5">{adminConfirmModal.subtitle}</p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isAdminConfirmBusy}
                  onClick={() => setAdminConfirmModal(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed">
                {adminConfirmModal.message}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isAdminConfirmBusy}
                  onClick={() => setAdminConfirmModal(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isAdminConfirmBusy}
                  onClick={async () => {
                    setIsAdminConfirmBusy(true);
                    try {
                      await adminConfirmModal.onConfirm();
                      setAdminConfirmModal(null);
                    } finally {
                      setIsAdminConfirmBusy(false);
                    }
                  }}
                  className={`px-4 py-2 rounded-xl text-white font-black text-xs shadow-md cursor-pointer disabled:opacity-50 ${
                    adminConfirmModal.variant === 'danger'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-amber-600 hover:bg-amber-700'
                  }`}
                >
                  {isAdminConfirmBusy ? 'Memproses...' : adminConfirmModal.confirmLabel}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
