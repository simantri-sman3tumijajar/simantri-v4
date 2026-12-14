import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { Assessment } from '../types';
import {
  FileQuestion,
  Plus,
  Edit2,
  Trash2,
  FileText,
  FileSpreadsheet,
  Printer,
  Download,
  ScanEye,
  BookOpen,
  Layers,
  ExternalLink,
  BarChart3,
  CloudUpload,
  Eye,
  FolderOpen,
  ClipboardCheck,
  Medal,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  X,
  Upload,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { exportASTSSoalPDF, exportASASSoalPDF } from '../utils/pdfExport';
import { useLanguage } from '../context/LanguageContext';
import { CreateAssessmentModal } from './CreateAssessmentModal';
import { formatAcademicTitles } from '../utils/kktpHelper';
import { isClassMatch } from '../utils/classHelper';
import { ItemAnalysisD3Modal } from './ItemAnalysisD3Modal';
import { AssessmentDocumentPreviewModal } from './AssessmentDocumentPreviewModal';
import { resolveExamMethod } from '../utils/unifiedGradeSync';
import { DriveRedirectModal } from './DriveRedirectModal';
import { OlimpiadeAssistantModal } from './OlimpiadeAssistantModal';
import { UploadRaporSTSModal } from './UploadRaporSTSModal';
import { TemplateGuideModal } from './TemplateGuideModal';
import { TeacherQuestionAssignmentsPanel } from './TeacherQuestionAssignmentsPanel';
import { SmartImportModal, SmartImportApplyPayload } from './BankSoal/SmartImportModal';
import { AstsBankDashboard } from './BankSoal/ASTS/AstsBankDashboard';
import { LjkAsasDesignerView } from './BankSoal/LjkAsasDesignerView';
import { canManageLjkAsasDesign } from '../types/ljkAsas';
import { assessmentToAstsBank } from '../types/astsEssay';
import {
  generateAstsAnswerKeyDocx,
  generateAstsQuestionSheetDocx,
} from '../services/docxAstsGenerator';
import {
  DocxExportMode,
  DocxPaperSize,
  DocxTemplateProfile,
  generateAssessmentDocx,
  generateTemplateDocx,
} from '../services/docxGeneratorService';

type ExamFilterType =
  | 'ALL'
  | 'ASAS_GANJIL'
  | 'ASAS_GENAP'
  | 'ASAJ'
  | 'ASTS'
  | 'DSMART'
  | 'Olimpiade';

export const AssessmentBankView: React.FC = () => {
  const {
    state,
    currentUser,
    saveAssessment,
    deleteAssessment,
    setCurrentView,
    setSelectedAssessmentId,
    showToast,
  } = useApp();
  const { t } = useLanguage();

  const [bankTab, setBankTab] = useState<'PACKAGES' | 'ASTS_ESSAY' | 'ASSIGNMENTS' | 'DESAIN_LJK_ASAS'>('PACKAGES');
  const [filterType, setFilterType] = useState<ExamFilterType>('ALL');
  const [filterYear, setFilterYear] = useState<string>('ACTIVE');
  const [filterGradeOrClass, setFilterGradeOrClass] = useState<string>('ALL');
  const [filterSubject, setFilterSubject] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'COMPLETE' | 'INCOMPLETE'>('ALL');

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isUploadSTSModalOpen, setIsUploadSTSModalOpen] = useState(false);
  const [editingAssessment, setEditingAssessment] = useState<Assessment | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [analysisAssessment, setAnalysisAssessment] = useState<Assessment | null>(null);
  const [previewAssessment, setPreviewAssessment] = useState<Assessment | null>(null);
  const [isDriveModalOpen, setIsDriveModalOpen] = useState(false);
  const [isTemplateGuideOpen, setIsTemplateGuideOpen] = useState(false);
  const [isOlimpiadeModalOpen, setIsOlimpiadeModalOpen] = useState(false);
  const [selectedOlimpiadeTitle, setSelectedOlimpiadeTitle] = useState('');

  // Bank Soal Upgrade Modals: Template .docx Profile, Smart Import .docx, and Word Export Config
  const [isTemplateDocxOpen, setIsTemplateDocxOpen] = useState(false);
  const [templatePaperSize, setTemplatePaperSize] = useState<DocxPaperSize>('F4');
  const [downloadingTemplateProfile, setDownloadingTemplateProfile] = useState<DocxTemplateProfile | null>(null);

  const [isSmartImportOpen, setIsSmartImportOpen] = useState(false);
  const [wordExportTarget, setWordExportTarget] = useState<Assessment | null>(null);
  const [wordExportMode, setWordExportMode] = useState<DocxExportMode>('guru');
  const [wordExportPaperSize, setWordExportPaperSize] = useState<DocxPaperSize>('F4');
  const [wordRenderAksaraImg, setWordRenderAksaraImg] = useState<boolean>(false);
  const [isGeneratingWord, setIsGeneratingWord] = useState(false);

  if (!state || !currentUser) return null;

  const isAdmin = currentUser.role === 'admin';
  const canManageLjkDesign = canManageLjkAsasDesign(currentUser);

  const assignedSubjects = useMemo(() => {
    const subs = new Set<string>();
    if (Array.isArray(currentUser.mataPelajaran)) {
      currentUser.mataPelajaran.forEach((m) => subs.add(m.toLowerCase().trim()));
    }
    if (Array.isArray(state.subjects)) {
      state.subjects.forEach((sbj) => {
        if (
          sbj.guruAssignments?.some(
            (ga) =>
              ga.teacherId === currentUser.id ||
              ga.teacherName.toLowerCase().trim() === currentUser.nama.toLowerCase().trim()
          )
        ) {
          subs.add(sbj.nama.toLowerCase().trim());
        }
      });
    }
    return Array.from(subs);
  }, [currentUser, state.subjects]);

  const availableYears = useMemo(() => {
    const yrs = new Set<string>();
    if (state.schoolInfo.tahunAjaranAktif) yrs.add(state.schoolInfo.tahunAjaranAktif);
    state.assessments.forEach((a) => {
      if (a?.tahunAjaran) yrs.add(a.tahunAjaran);
    });
    return Array.from(yrs).sort().reverse();
  }, [state.assessments, state.schoolInfo.tahunAjaranAktif]);

  const availableSubjects = useMemo(() => {
    const map = new Set<string>();
    state.subjects.forEach((s) => {
      if (s?.nama) map.add(s.nama);
    });
    state.assessments.forEach((a) => {
      if (a?.mataPelajaran) map.add(a.mataPelajaran);
    });
    return Array.from(map).sort();
  }, [state.subjects, state.assessments]);

  const allList = useMemo(() => {
    return state.assessments.filter((a) => {
      if (!a) return false;
      if (filterYear === 'ACTIVE') {
        const activeYear = state.schoolInfo.tahunAjaranAktif;
        const activeSem = state.schoolInfo.semesterAktif;
        const periodMatch = a.tahunAjaran === activeYear && a.semester === activeSem;
        const isOwner =
          a.guruId === currentUser.id ||
          (a.guruPengampu && currentUser.nama && a.guruPengampu.toLowerCase().includes(currentUser.nama.toLowerCase()));
        if (!periodMatch && !isOwner) return false;
      } else if (filterYear !== 'ALL') {
        if (a.tahunAjaran !== filterYear) return false;
      }

      if (isAdmin) return true;
      if (assignedSubjects.includes('semua mata pelajaran')) return true;
      if (a.guruId === currentUser.id) return true;
      if (a.guruPengampu && currentUser.nama && a.guruPengampu.toLowerCase().includes(currentUser.nama.toLowerCase())) return true;
      return assignedSubjects.includes((a.mataPelajaran || '').toLowerCase().trim());
    });
  }, [state.assessments, filterYear, state.schoolInfo, currentUser, isAdmin, assignedSubjects]);

  const computeCompleteness = (asm: Assessment) => {
    const mcqTotal = asm.mcqQuestions?.length || 0;
    const essayTotal = asm.essayRubrik?.length || 0;
    const total = mcqTotal + essayTotal;
    const mcqKeyed = (asm.mcqQuestions || []).filter(
      (q) => Boolean(q.kunci?.trim()) || (q.kunciMulti?.length ?? 0) > 0
    ).length;
    const essayKeyed = (asm.essayRubrik || []).filter((e) => Boolean(e.kunciJawaban?.trim())).length;
    const keyed = mcqKeyed + essayKeyed;
    const isComplete = total > 0 && keyed === total;
    return { total, keyed, mcqTotal, essayTotal, isComplete };
  };

  const filtered = useMemo(() => {
    return allList.filter((a) => {
      if (filterType === 'ASAS_GANJIL') {
        if (a.jenis !== 'ASAS' || a.semester !== 'Ganjil') return false;
      } else if (filterType === 'ASAS_GENAP') {
        if (a.jenis !== 'ASAS' || a.semester !== 'Genap') return false;
      } else if (filterType !== 'ALL' && a.jenis !== filterType) {
        return false;
      }

      if (filterGradeOrClass === 'TINGKAT_X') {
        if (!/(^|[^A-Z0-9])(X|10)(?![A-Z0-9])/i.test(a.kelas || '')) return false;
      } else if (filterGradeOrClass === 'TINGKAT_XI') {
        if (!/(^|[^A-Z0-9])(XI|11)(?![A-Z0-9])/i.test(a.kelas || '')) return false;
      } else if (filterGradeOrClass === 'TINGKAT_XII') {
        if (!/(^|[^A-Z0-9])(XII|12)(?![A-Z0-9])/i.test(a.kelas || '')) return false;
      } else if (filterGradeOrClass !== 'ALL') {
        if (!isClassMatch(a.kelas, filterGradeOrClass)) return false;
      }

      if (filterSubject !== 'ALL' && (a.mataPelajaran || '').toLowerCase().trim() !== filterSubject.toLowerCase().trim()) {
        return false;
      }

      if (filterStatus !== 'ALL') {
        const comp = computeCompleteness(a);
        if (filterStatus === 'COMPLETE' && !comp.isComplete) return false;
        if (filterStatus === 'INCOMPLETE' && comp.isComplete) return false;
      }

      return true;
    });
  }, [allList, filterType, filterGradeOrClass, filterSubject, filterStatus]);

  const handleCreateNew = () => {
    setEditingAssessment(null);
    setIsCreateModalOpen(true);
  };

  const handleEdit = (asm: Assessment) => {
    setEditingAssessment(asm);
    setIsCreateModalOpen(true);
  };

  const handleDelete = async () => {
    if (!deleteConfirmId) return;
    const targetId = deleteConfirmId;
    setDeleteConfirmId(null);
    await deleteAssessment(targetId);
  };

  const handleExportPDF = async (asm: Assessment) => {
    const hasMcq = (asm.mcqQuestions?.length || 0) > 0;
    if (asm.jenis === 'ASTS' && !hasMcq) {
      await exportASTSSoalPDF(asm, state.schoolInfo);
    } else {
      await exportASASSoalPDF(asm, state.schoolInfo);
    }
  };

  const openWordExportOptions = (asm: Assessment) => {
    setWordExportTarget(asm);
    setWordExportPaperSize(asm.kertasSize || 'F4');
    setWordRenderAksaraImg(Boolean(asm.renderAksaraAsImage));
  };

  const handleExecuteWordExport = async () => {
    if (!wordExportTarget) return;
    setIsGeneratingWord(true);
    try {
      const hasMcq = (wordExportTarget.mcqQuestions?.length || 0) > 0;
      if (wordExportTarget.jenis === 'ASTS' && !hasMcq) {
        const astsBank = {
          ...assessmentToAstsBank(wordExportTarget),
          paperSize: wordExportPaperSize,
          renderAksaraAsImage: wordRenderAksaraImg,
        };
        if (wordExportMode === 'guru') {
          await generateAstsAnswerKeyDocx(astsBank, state.schoolInfo);
        } else {
          await generateAstsQuestionSheetDocx(astsBank, state.schoolInfo);
        }
      } else {
        await generateAssessmentDocx(wordExportTarget, state.schoolInfo, {
          mode: wordExportMode,
          paperSize: wordExportPaperSize,
          renderAksaraAsImage: wordRenderAksaraImg,
        });
      }
      showToast(
        'Naskah Word (.docx) Diunduh',
        `${wordExportMode === 'guru' ? 'Naskah Arsip Guru' : 'Naskah Siswa'} ukuran ${wordExportPaperSize} berhasil dibuat.`,
        'success'
      );
      setWordExportTarget(null);
    } catch (err: any) {
      showToast('Gagal Export Word', err?.message || 'Terjadi kesalahan saat membuat file .docx.', 'error');
    } finally {
      setIsGeneratingWord(false);
    }
  };

  const handleDownloadTemplateProfile = async (profile: DocxTemplateProfile) => {
    setDownloadingTemplateProfile(profile);
    try {
      await generateTemplateDocx(profile, state.schoolInfo, templatePaperSize);
      showToast('Template .docx Diunduh', `Template profil siap diisi pada ukuran ${templatePaperSize}.`, 'success');
      setIsTemplateDocxOpen(false);
    } catch (err: any) {
      showToast('Gagal Membuat Template', err?.message || 'Gagal mengunduh template .docx.', 'error');
    } finally {
      setDownloadingTemplateProfile(null);
    }
  };

  const handleApplySmartImportDashboard = async (payload: SmartImportApplyPayload) => {
    const inferredJenis: Assessment['jenis'] =
      filterType === 'ASAJ' ? 'ASAJ' : filterType === 'ASTS' ? 'ASTS' : 'ASAS';
    const inferredSem: 'Ganjil' | 'Genap' =
      filterType === 'ASAS_GANJIL'
        ? 'Ganjil'
        : filterType === 'ASAS_GENAP'
        ? 'Genap'
        : state.schoolInfo.semesterAktif || 'Genap';

    const matchedSub = payload.metadata.mataPelajaran
      ? state.subjects.find(
          (s) => s.nama.toLowerCase().trim() === payload.metadata.mataPelajaran!.toLowerCase().trim()
        )
      : undefined;

    const mapelName =
      matchedSub?.nama ||
      payload.metadata.mataPelajaran ||
      (Array.isArray(currentUser.mataPelajaran) && currentUser.mataPelajaran[0]) ||
      state.subjects[0]?.nama ||
      'Mata Pelajaran';

    const targetKelas =
      payload.metadata.kelas ||
      (filterGradeOrClass !== 'ALL' && !filterGradeOrClass.startsWith('TINGKAT_')
        ? filterGradeOrClass
        : state.classes[0]?.nama || 'X.1');

    const newAsm: Assessment = {
      id: `asm-${Date.now()}`,
      guruId: currentUser.id,
      jenis: inferredJenis,
      judul:
        payload.metadata.judul ||
        `BANK SOAL ${inferredJenis} ${inferredSem.toUpperCase()} - ${mapelName.toUpperCase()} T.P ${state.schoolInfo.tahunAjaranAktif}`,
      mataPelajaran: mapelName,
      kelas: targetKelas,
      fase: /XII|12|XI|11/i.test(targetKelas) ? 'Fase F' : 'Fase E',
      tahunAjaran: state.schoolInfo.tahunAjaranAktif || '2025/2026',
      semester: inferredSem,
      hariTanggal: payload.metadata.hariTanggal || '-',
      pukul: '07.30 - 09.00 WIB',
      waktuMenit: payload.metadata.waktuMenit || 90,
      guruPengampu: currentUser.nama,
      kktp: matchedSub?.kktp || 75,
      jumlahSoal: payload.mcqQuestions.length + payload.essayRubrik.length,
      petunjukUmum:
        'Pilihlah salah satu jawaban yang paling tepat (A, B, C, D, atau E) pada lembar jawaban yang tersedia.',
      essayRubrik: payload.essayRubrik,
      mcqQuestions: payload.mcqQuestions,
      readingPassages: payload.readingPassages.length > 0 ? payload.readingPassages : undefined,
      submissions: [],
      kertasSize: 'F4',
      createdAt: new Date().toISOString(),
    };

    // Open in editor so teacher can confirm kelas/rombel/jadwal or save right away
    await saveAssessment(newAsm);
    setEditingAssessment(newAsm);
    setIsCreateModalOpen(true);
    showToast(
      'Paket Soal Terbuat dari .docx',
      `${payload.mcqQuestions.length} soal & ${payload.readingPassages.length} stimulus disimpan. Silakan cek detail kelas & jadwal.`,
      'success'
    );
  };

  const handleOpenGrading = (asmId: string) => {
    setSelectedAssessmentId(asmId);
    setCurrentView('mass-grading');
  };

  const handleOpenRaport = (asmId: string) => {
    const target = state.assessments.find((a) => a.id === asmId);
    if (target && target.jenis !== 'ASTS') {
      showToast('Khusus ASTS', 'Rapor Bayangan hanya diperuntukkan bagi asesmen ASTS (Tengah Semester), bukan untuk ASAS atau ASAJ.', 'info');
      return;
    }
    setSelectedAssessmentId(asmId);
    setCurrentView('raport-sts');
  };

  const activeExamType = state.examManagement?.activeExamType || 'SEMUA';
  const activeExamName = state.examManagement?.activeExamName || 'Semua Jenis Ujian CBT';

  return (
    <div className="space-y-5">
      {/* Header & Quick Action Toolbar */}
      <div className="p-5 sm:p-6 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <FileQuestion className="w-5 h-5 text-indigo-600 shrink-0" />
              <span>{t('bank.title', 'Manajemen Bank Soal ASAS, ASAJ & ASTS')}</span>
            </h2>
            <p className="text-xs text-slate-500">
              {t(
                'bank.subtitle',
                'Penyusunan naskah ujian standar sekolah, Smart Import .docx (OOXML), dan koreksi CBT/AI Vision'
              )}
              {activeExamType !== 'SEMUA' && (
                <span className="text-emerald-700 font-semibold"> · Sesi Aktif: {activeExamName}</span>
              )}
            </p>
          </div>

          {/* Quick Action Toolbar */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsTemplateDocxOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 font-bold text-xs cursor-pointer transition-colors"
              title="Unduh Template Word (.docx) sesuai profil mata pelajaran"
            >
              <Download className="w-4 h-4 text-indigo-600" />
              <span>Download Template (.docx)</span>
            </button>

            <button
              type="button"
              onClick={() => setIsSmartImportOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs shadow-xs cursor-pointer transition-colors"
              title="Unggah file Word (.docx) terpadu atau soal + kunci terpisah dengan Live Verification"
            >
              <Upload className="w-4 h-4 text-amber-300" />
              <span>Upload Soal (.docx)</span>
            </button>

            <button
              type="button"
              onClick={handleCreateNew}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-xs cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>{t('bank.btn_create', 'Buat Soal Baru')}</span>
            </button>
          </div>
        </div>

        {/* Secondary Utilities Strip */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200/80">
            <button
              type="button"
              onClick={() => setBankTab('PACKAGES')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                bankTab === 'PACKAGES'
                  ? 'bg-white text-indigo-700 shadow-2xs border border-slate-200/80'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Paket Bank Soal ({allList.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setBankTab('ASTS_ESSAY')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                bankTab === 'ASTS_ESSAY'
                  ? 'bg-white text-indigo-700 shadow-2xs border border-slate-200/80'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Bank Soal ASTS / STS (Essay)</span>
            </button>

            <button
              type="button"
              onClick={() => setBankTab('ASSIGNMENTS')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                bankTab === 'ASSIGNMENTS'
                  ? 'bg-white text-indigo-700 shadow-2xs border border-slate-200/80'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Tugas Pembuatan Soal ({state.examManagement?.teacherAssignments?.length || 0})</span>
            </button>

            {canManageLjkDesign && (
              <button
                type="button"
                onClick={() => setBankTab('DESAIN_LJK_ASAS')}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                  bankTab === 'DESAIN_LJK_ASAS'
                    ? 'bg-white text-indigo-700 shadow-2xs border border-slate-200/80'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Desain &amp; Cetak LJK ASAS</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCurrentView('ljk-asas-scanner')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold text-xs cursor-pointer whitespace-nowrap"
              title="Buka Studio Koreksi LJK ASAS Full-Page A4 Berbasis Gemini AI Vision"
            >
              <ScanEye className="w-3.5 h-3.5" />
              <span>Koreksi LJK ASAS (AI)</span>
            </button>

            <button
              type="button"
              onClick={() => setIsUploadSTSModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-xs cursor-pointer"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span>Upload Daftar Nilai</span>
            </button>

            <button
              type="button"
              onClick={() => setIsTemplateGuideOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-bold text-xs cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Template Excel</span>
            </button>

            <button
              type="button"
              onClick={() => setCurrentView('berita-acara')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs cursor-pointer"
            >
              <ClipboardCheck className="w-3.5 h-3.5 text-indigo-600" />
              <span>Berita Acara</span>
            </button>

            <button
              type="button"
              onClick={() => setIsDriveModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-emerald-600" />
              <span>Google Drive</span>
              <ExternalLink className="w-3 h-3 text-slate-500" />
            </button>
          </div>
        </div>
      </div>

      {bankTab === 'DESAIN_LJK_ASAS' && canManageLjkDesign ? (
        <LjkAsasDesignerView />
      ) : bankTab === 'ASTS_ESSAY' ? (
        <AstsBankDashboard />
      ) : bankTab === 'ASSIGNMENTS' ? (
        <TeacherQuestionAssignmentsPanel
          onStartCrafting={() => {
            setEditingAssessment(null);
            setIsCreateModalOpen(true);
          }}
        />
      ) : (
        <>
          {/* Centralized Dashboard Filter Bar */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3">
            {/* Exam Type Quick Filter Tabs */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'ALL', label: `Semua (${allList.length})` },
                  { id: 'ASAS_GANJIL', label: 'ASAS Ganjil' },
                  { id: 'ASAS_GENAP', label: 'ASAS Genap' },
                  { id: 'ASAJ', label: 'ASAJ (Kelas XII)' },
                  { id: 'ASTS', label: 'ASTS (Essay)' },
                  { id: 'DSMART', label: "D'SMART" },
                  { id: 'Olimpiade', label: 'OSN / Olimpiade' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterType(tab.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer tabular-nums ${
                    filterType === tab.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Secondary Attribute Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-slate-100 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Tahun Pelajaran</label>
                <select
                  value={filterYear}
                  onChange={(e) => setFilterYear(e.target.value)}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
                >
                  <option value="ACTIVE">Periode Aktif ({state.schoolInfo.tahunAjaranAktif})</option>
                  <option value="ALL">Semua Tahun Pelajaran</option>
                  {availableYears.map((yr) => (
                    <option key={yr} value={yr}>
                      T.P {yr}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Tingkat / Kelas</label>
                <select
                  value={filterGradeOrClass}
                  onChange={(e) => setFilterGradeOrClass(e.target.value)}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
                >
                  <option value="ALL">Semua Tingkat &amp; Kelas</option>
                  <option value="TINGKAT_X">Tingkat Kelas X</option>
                  <option value="TINGKAT_XI">Tingkat Kelas XI</option>
                  <option value="TINGKAT_XII">Tingkat Kelas XII</option>
                  {state.classes.map((c) => (
                    <option key={c.id} value={c.nama}>
                      Kelas {c.nama}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Mata Pelajaran</label>
                <select
                  value={filterSubject}
                  onChange={(e) => setFilterSubject(e.target.value)}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
                >
                  <option value="ALL">Semua Mata Pelajaran</option>
                  {availableSubjects.map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Status Kelengkapan</label>
                <select
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value as any)}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800"
                >
                  <option value="ALL">Semua Status ({allList.length})</option>
                  <option value="COMPLETE">Lengkap (Soal &amp; Kunci Terisi)</option>
                  <option value="INCOMPLETE">Belum Lengkap (Perlu Lengkapi Kunci/Soal)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Empty State */}
          {filtered.length === 0 && (
            <div className="p-10 rounded-3xl bg-white border border-slate-200 text-center space-y-3">
              <FileQuestion className="w-10 h-10 text-slate-300 mx-auto" />
              <div className="text-sm font-bold text-slate-800">Tidak ada paket soal sesuai filter yang dipilih</div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Anda dapat membuat paket baru, mengubah filter di atas, atau langsung mengimpor file Word (.docx) melalui tombol Smart Import.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsSmartImportOpen(true)}
                  className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
                >
                  Upload Soal (.docx)
                </button>
                <button
                  type="button"
                  onClick={handleCreateNew}
                  className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                >
                  Buat Soal Baru
                </button>
              </div>
            </div>
          )}

          {/* Assessment Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filtered.map((asm) => {
              const isASTS = asm.jenis === 'ASTS';
              const comp = computeCompleteness(asm);
              const subCount = asm.submissions?.length || 0;
              const draftCount = (asm.submissions || []).filter(
                (s) =>
                  (s.statusKoreksi || '').toLowerCase().includes('draf') ||
                  (s.statusKoreksi || '').toLowerCase().includes('draft')
              ).length;
              const method = resolveExamMethod(asm.mataPelajaran, asm, null, state.subjects);

              return (
                <div
                  key={asm.id}
                  className="p-5 sm:p-6 rounded-3xl bg-white border border-slate-200 shadow-xs hover:border-slate-300 transition-all flex flex-col justify-between gap-4 min-w-0"
                >
                  <div className="space-y-3 min-w-0">
                    {/* Metadata Line (No Static Pill Clutter) */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs min-w-0">
                      <div className="font-bold text-indigo-700 tabular-nums min-w-0 break-words">
                        {asm.jenis === 'DSMART' ? "Simulasi D'SMART" : asm.jenis} · {asm.kelas} ({asm.fase})
                        {(!isASTS || comp.mcqTotal > 0) && (
                          <span className="text-slate-500 font-semibold">
                            {' '}
                            · {method === 'PAPER' ? 'Mode Kertas' : 'Mode CBT'}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 text-[11px] font-bold tabular-nums shrink-0">
                        {comp.isComplete ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Lengkap ({comp.keyed}/{comp.total} Kunci)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-700">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {comp.keyed}/{comp.total || asm.jumlahSoal || 0} Kunci
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="min-w-0">
                      <h3 className="font-bold text-base text-slate-900 leading-snug break-words [overflow-wrap:anywhere]">{asm.mataPelajaran}</h3>
                      <p className="text-xs text-slate-500 mt-0.5 line-clamp-2 break-words [overflow-wrap:anywhere]">{asm.judul}</p>
                    </div>

                    {/* Details Block */}
                    <div className="p-3.5 bg-slate-50 rounded-2xl text-xs space-y-1.5 border border-slate-100 text-slate-600 tabular-nums min-w-0">
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <span className="text-slate-500 shrink-0">Guru Pengampu</span>
                        <span className="font-bold text-slate-800 text-right min-w-0 break-words [overflow-wrap:anywhere]">
                          {formatAcademicTitles(asm.guruPengampu)}
                        </span>
                      </div>
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <span className="text-slate-500 shrink-0">Periode &amp; Butir Soal</span>
                        <span className="font-semibold text-slate-700 text-right min-w-0 break-words">
                          T.P {asm.tahunAjaran} ({asm.semester}) ·{' '}
                          {comp.mcqTotal > 0 && comp.essayTotal > 0
                            ? `${comp.mcqTotal} PG + ${comp.essayTotal} Essay`
                            : comp.essayTotal > 0
                            ? `${comp.essayTotal} Essay`
                            : `${comp.mcqTotal || asm.jumlahSoal || 0} PG`}
                        </span>
                      </div>
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <span className="text-slate-500 shrink-0">Hasil Koreksi</span>
                        <span className="font-bold text-indigo-700 text-right min-w-0 break-words">
                          {subCount} Lembar Jawaban
                          {draftCount > 0 ? ` (${draftCount} draf)` : ''}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Action Buttons Toolbar */}
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <button
                      type="button"
                      onClick={() => setPreviewAssessment(asm)}
                      className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                    >
                      <Eye className="w-4 h-4 text-indigo-600" />
                      <span>{t('action.preview', 'Preview Naskah Lengkap & Kunci')}</span>
                    </button>

                    {(asm.jenis === 'Olimpiade' || (asm.mataPelajaran || '').toLowerCase().includes('olimpiade')) && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedOlimpiadeTitle(asm.judul || asm.mataPelajaran);
                          setIsOlimpiadeModalOpen(true);
                        }}
                        className="w-full py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-xl cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <Medal className="w-3.5 h-3.5" />
                        <span>Administrasi Olimpiade</span>
                      </button>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
                      <div className="flex items-center gap-1 flex-wrap">
                        <button
                          type="button"
                          onClick={() => handleExportPDF(asm)}
                          className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-[11px] font-semibold cursor-pointer"
                          title="Export PDF Naskah Soal"
                        >
                          <Printer className="w-3 h-3 text-indigo-600" />
                          <span>PDF</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openWordExportOptions(asm)}
                          className="flex items-center gap-1 px-2.5 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200/80 rounded-lg text-[11px] font-semibold cursor-pointer"
                          title="Download Naskah Soal (.docx) — Naskah Siswa atau Arsip Guru"
                        >
                          <FileText className="w-3 h-3 text-sky-600" />
                          <span>Naskah .docx</span>
                        </button>

                        {isASTS && (
                          <button
                            type="button"
                            onClick={() => handleOpenRaport(asm.id)}
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded-lg text-[11px] font-semibold cursor-pointer"
                            title="Buka Rapor Bayangan STS"
                          >
                            <FileSpreadsheet className="w-3 h-3 text-emerald-600" />
                            <span>{t('nav.raport', 'Rapor STS')}</span>
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setAnalysisAssessment(asm)}
                          className="p-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 rounded-lg text-xs font-bold border border-amber-200/80 cursor-pointer"
                          title="Analisis Butir Soal"
                        >
                          <BarChart3 className="w-3.5 h-3.5 text-amber-600" />
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenGrading(asm.id)}
                          className="flex items-center gap-1 px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold cursor-pointer"
                        >
                          <ScanEye className="w-3.5 h-3.5" />
                          <span>{t('Pindai AI', 'Pindai AI')}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleEdit(asm)}
                          className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                          title="Edit Paket Soal"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(asm.id)}
                          className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                          title="Hapus Paket Soal"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Modal: Download Template (.docx) Profil Mapel */}
      {isTemplateDocxOpen && (
        <div
          onClick={() => setIsTemplateDocxOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden text-slate-800"
          >
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <Download className="w-5 h-5 text-indigo-300 shrink-0" />
                <div className="min-w-0">
                  <h4 className="font-bold text-sm">Download Template Soal Word (.docx)</h4>
                  <p className="text-[11px] text-slate-300 break-words">Sudah memuat Kop Surat Resmi &amp; Petunjuk Standar Sekolah</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsTemplateDocxOpen(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <span className="font-bold text-slate-700">Ukuran Kertas Template:</span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(['F4', 'A4'] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setTemplatePaperSize(sz)}
                      className={`px-3 py-1 rounded-lg font-bold cursor-pointer ${
                        templatePaperSize === sz
                          ? 'bg-indigo-600 text-white'
                          : 'bg-white border border-slate-300 text-slate-700'
                      }`}
                    >
                      {sz === 'F4' ? 'F4 (21.59 x 33 cm)' : 'A4 (21 x 29.7 cm)'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(
                  [
                    { id: 'umum', title: 'Profil Umum & Tabel', desc: 'Soal standar + contoh tabel data & tabel kunci 2-kolom' },
                    { id: 'bahasa', title: 'Bahasa / Wacana', desc: 'Dilengkapi format stimulus teks kelompok nomor (1–2)' },
                    { id: 'eksakta', title: 'Matematika / Eksakta', desc: 'Menggunakan Word Equation (OMML) pecahan, akar & derajat' },
                    { id: 'lampung', title: 'Aksara Lampung', desc: 'Format teks Aksara Lampung (Kaganga) siap ketik & parse' },
                  ] as const
                ).map((prof) => (
                  <button
                    key={prof.id}
                    type="button"
                    disabled={downloadingTemplateProfile !== null}
                    onClick={() => handleDownloadTemplateProfile(prof.id)}
                    className="p-3.5 rounded-2xl border border-slate-200 hover:border-indigo-400 hover:bg-indigo-50/40 text-left space-y-1 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <div className="font-bold text-slate-900 flex items-center justify-between">
                      <span>{prof.title}</span>
                      <Download className="w-3.5 h-3.5 text-indigo-600" />
                    </div>
                    <p className="text-[11px] text-slate-500 leading-snug">{prof.desc}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Download Naskah Soal (.docx) Options */}
      {wordExportTarget && (
        <div
          onClick={() => setWordExportTarget(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden text-slate-800"
          >
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <FileText className="w-5 h-5 text-sky-300 shrink-0" />
                <div className="min-w-0 flex-1">
                  <h4 className="font-bold text-sm">Download Naskah Soal (.docx)</h4>
                  <p className="text-[11px] text-slate-300 break-words [overflow-wrap:anywhere]">
                    {wordExportTarget.mataPelajaran} · {wordExportTarget.kelas}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setWordExportTarget(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="space-y-2">
                <label className="font-bold text-slate-700 block">Jenis Naskah Output:</label>
                <div className="grid grid-cols-1 gap-2">
                  <button
                    type="button"
                    onClick={() => setWordExportMode('siswa')}
                    className={`p-3 rounded-xl border text-left cursor-pointer ${
                      wordExportMode === 'siswa'
                        ? 'border-indigo-600 bg-indigo-50/60'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-bold text-slate-900">1. Naskah Siswa (Siap Cetak / Ujian)</div>
                    <div className="text-[11px] text-slate-500">
                      Menyembunyikan tabel kunci jawaban dan label LOTS/MOTS/HOTS
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setWordExportMode('guru')}
                    className={`p-3 rounded-xl border text-left cursor-pointer ${
                      wordExportMode === 'guru'
                        ? 'border-indigo-600 bg-indigo-50/60'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-bold text-slate-900">2. Naskah Arsip Guru (Lengkap)</div>
                    <div className="text-[11px] text-slate-500">
                      Ditambah halaman kunci jawaban 2-blok &amp; rekapitulasi sebaran kognitif
                    </div>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">Ukuran Kertas:</label>
                <div className="grid grid-cols-2 gap-2">
                  {(['F4', 'A4'] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setWordExportPaperSize(sz)}
                      className={`py-2 px-3 rounded-xl border font-bold cursor-pointer ${
                        wordExportPaperSize === sz
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-300 bg-white text-slate-700'
                      }`}
                    >
                      {sz === 'F4' ? 'F4 (21.59 x 33.0 cm)' : 'A4 (21.0 x 29.7 cm)'}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50/70 border border-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={wordRenderAksaraImg}
                  onChange={(e) => setWordRenderAksaraImg(e.target.checked)}
                  className="mt-0.5 rounded text-amber-600"
                />
                <div>
                  <div className="font-bold text-amber-950">
                    Render Aksara Lampung sebagai Gambar HD saat Export Word
                  </div>
                  <div className="text-[11px] text-amber-800">
                    Aman dicetak di komputer percetakan tanpa perlu menginstal font Aksara Lampung terlebih dahulu.
                  </div>
                </div>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setWordExportTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isGeneratingWord}
                  onClick={handleExecuteWordExport}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isGeneratingWord ? 'Menyusun .docx...' : 'Unduh File .docx'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      <AnimatePresence>
        {deleteConfirmId && (
          <div className="fixed inset-0 z-50 flex justify-center p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto overscroll-contain">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-sm w-full p-6 text-center text-slate-800 my-auto"
            >
              <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mb-3">
                <Trash2 className="w-6 h-6" />
              </div>
              <h4 className="font-bold text-base text-slate-900 mb-1">
                {t('Hapus Modul Asesmen?', 'Hapus Modul Asesmen?')}
              </h4>
              <p className="text-xs text-slate-500 mb-5">
                Modul soal beserta seluruh riwayat koreksi jawaban siswa untuk asesmen ini akan dihapus.
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setDeleteConfirmId(null)}
                  className="flex-1 py-2 rounded-xl border border-slate-300 text-xs font-semibold cursor-pointer"
                >
                  {t('action.cancel', 'Batal')}
                </button>
                <button
                  onClick={handleDelete}
                  className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-md cursor-pointer"
                >
                  {t('Ya, Hapus', 'Ya, Hapus')}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Modals */}
      {isCreateModalOpen && (
        <CreateAssessmentModal
          isOpen={isCreateModalOpen}
          initialData={editingAssessment}
          initialJenis={
            editingAssessment?.jenis ||
            (activeExamType !== 'SEMUA' ? activeExamType : undefined)
          }
          onClose={() => {
            setIsCreateModalOpen(false);
            setEditingAssessment(null);
          }}
        />
      )}

      <SmartImportModal
        isOpen={isSmartImportOpen}
        onClose={() => setIsSmartImportOpen(false)}
        onApply={handleApplySmartImportDashboard}
      />

      {analysisAssessment && (
        <ItemAnalysisD3Modal
          isOpen={Boolean(analysisAssessment)}
          assessment={analysisAssessment}
          onClose={() => setAnalysisAssessment(null)}
        />
      )}

      {previewAssessment && (
        <AssessmentDocumentPreviewModal
          isOpen={Boolean(previewAssessment)}
          assessment={previewAssessment}
          schoolInfo={state.schoolInfo}
          onClose={() => setPreviewAssessment(null)}
        />
      )}

      <DriveRedirectModal
        isOpen={isDriveModalOpen}
        url={
          filterType === 'ASAS_GANJIL' || filterType === 'ASAS_GENAP'
            ? state.schoolInfo?.driveSoalUrlSAS || ''
            : state.schoolInfo?.driveSoalUrlSTS || ''
        }
        title={
          filterType === 'ASAS_GANJIL' || filterType === 'ASAS_GENAP'
            ? 'Folder Bank Soal ASAS (Pilihan Ganda)'
            : 'Folder Bank Soal ASTS (Essay)'
        }
        menuName={filterType === 'ASAS_GANJIL' || filterType === 'ASAS_GENAP' ? 'Bank Soal ASAS' : 'Bank Soal ASTS'}
        onClose={() => setIsDriveModalOpen(false)}
      />

      <OlimpiadeAssistantModal
        isOpen={isOlimpiadeModalOpen}
        onClose={() => setIsOlimpiadeModalOpen(false)}
        initialJenisKompetisi="Seleksi OSN"
        initialNamaAcara={selectedOlimpiadeTitle || 'Dalam Rangka Seleksi OSN-K 2026 SMAN 3 Tumijajar'}
      />

      <UploadRaporSTSModal
        isOpen={isUploadSTSModalOpen}
        onClose={() => setIsUploadSTSModalOpen(false)}
        defaultJenis="ASTS"
      />

      <TemplateGuideModal isOpen={isTemplateGuideOpen} onClose={() => setIsTemplateGuideOpen(false)} />
    </div>
  );
};
