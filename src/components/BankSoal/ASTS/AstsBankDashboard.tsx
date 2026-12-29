import React, { useMemo, useState, useEffect } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Download,
  Edit3,
  FileCheck,
  FileText,
  KeyRound,
  Plus,
  Printer,
  Sparkles,
  Trash2,
  Upload,
  AlertTriangle,
  ScanEye,
  X,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext';
import { Assessment } from '../../../types';
import {
  assessmentToAstsBank,
  astsBankToAssessment,
  AstsEssayBank,
  AstsPaperSize,
  AstsParseResult,
  AstsSubjectProfile,
  inferSubjectProfileFromName,
} from '../../../types/astsEssay';
import { isClassMatch } from '../../../utils/classHelper';
import {
  generateAstsAnswerKeyDocx,
  generateAstsQuestionSheetDocx,
  generateAstsTemplateDocx,
} from '../../../services/docxAstsGenerator';
import { AstsDualUploader } from './AstsDualUploader';
import { AstsPreviewReconciliationModal } from './AstsPreviewReconciliationModal';
import { AksaraLampungModal } from '../AksaraLampungModal';

const PROFILE_LABELS: Record<AstsSubjectProfile, string> = {
  umum: 'Umum / Standar',
  bahasa: 'Bahasa Indonesia / Inggris',
  eksakta: 'Matematika / Eksakta',
  lampung: 'Bahasa Lampung (Aksara)',
};

export const AstsBankDashboard: React.FC = () => {
  const {
    state,
    currentUser,
    saveAssessment,
    deleteAssessment,
    setCurrentView,
    setSelectedAssessmentId,
    showToast,
  } = useApp();

  // Contextual Filters
  const [filterYear, setFilterYear] = useState<string>(
    state?.schoolInfo?.tahunAjaranAktif || 'ALL'
  );
  const [filterSemester, setFilterSemester] = useState<'ALL' | 'Ganjil' | 'Genap'>(
    state?.schoolInfo?.semesterAktif || 'ALL'
  );
  const [filterClass, setFilterClass] = useState<string>('ALL');
  const [filterSubject, setFilterSubject] = useState<string>('ALL');
  const [filterProfile, setFilterProfile] = useState<'ALL' | AstsSubjectProfile>('ALL');

  useEffect(() => {
    if (state?.schoolInfo?.tahunAjaranAktif) {
      setFilterYear(state.schoolInfo.tahunAjaranAktif);
    }
    if (state?.schoolInfo?.semesterAktif) {
      setFilterSemester(state.schoolInfo.semesterAktif);
    }
  }, [state?.schoolInfo?.tahunAjaranAktif, state?.schoolInfo?.semesterAktif]);

  // Template & Upload Configuration
  const [templateProfile, setTemplateProfile] = useState<AstsSubjectProfile>('umum');
  const [paperSize, setPaperSize] = useState<AstsPaperSize>('F4');
  const [isDownloadingTemplate, setIsDownloadingTemplate] = useState(false);

  // Modals
  const [isUploaderOpen, setIsUploaderOpen] = useState(false);
  const [reconcileState, setReconcileState] = useState<{
    bank: AstsEssayBank;
    parseResult?: AstsParseResult | null;
    existingAssessment?: Assessment | null;
  } | null>(null);
  const [exportModalBank, setExportModalBank] = useState<AstsEssayBank | null>(null);
  const [isExportingDocx, setIsExportingDocx] = useState<'soal' | 'kunci' | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [isAksaraGuideOpen, setIsAksaraGuideOpen] = useState(false);

  if (!state || !currentUser) return null;

  const isAdmin = currentUser.role === 'admin' || currentUser.role === 'operator';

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
    state.subjects.forEach((s) => s?.nama && map.add(s.nama));
    state.assessments.forEach((a) => a?.mataPelajaran && map.add(a.mataPelajaran));
    return Array.from(map).sort();
  }, [state.subjects, state.assessments]);

  const availableClasses = useMemo(
    () => state.classes.map((c) => c.nama).filter(Boolean),
    [state.classes]
  );

  // Filter ASTS Essay packages (jenis === 'ASTS' and non-MCQ or has astsEssayBank)
  const astsEntries = useMemo(() => {
    const assignedSubjects = new Set<string>();
    if (Array.isArray(currentUser.mataPelajaran)) {
      currentUser.mataPelajaran.forEach((m) => assignedSubjects.add(m.toLowerCase().trim()));
    }

    return state.assessments
      .filter((a) => {
        if (!a || a.jenis !== 'ASTS') return false;
        const hasOnlyMcq = (a.mcqQuestions?.length || 0) > 0 && (a.essayRubrik?.length || 0) === 0 && !a.astsEssayBank;
        if (hasOnlyMcq) return false;

        if (!isAdmin && !assignedSubjects.has('semua mata pelajaran')) {
          const isOwner =
            a.guruId === currentUser.id ||
            (a.guruPengampu &&
              currentUser.nama &&
              a.guruPengampu.toLowerCase().includes(currentUser.nama.toLowerCase()));
          const isSub = assignedSubjects.has((a.mataPelajaran || '').toLowerCase().trim());
          if (!isOwner && !isSub) return false;
        }
        return true;
      })
      .map((asm) => ({
        assessment: asm,
        bank: assessmentToAstsBank(asm),
      }))
      .filter(({ bank }) => {
        if (filterYear !== 'ALL' && bank.tahunAjaran !== filterYear) return false;
        if (filterSemester !== 'ALL' && bank.semester !== filterSemester) return false;
        if (filterClass === 'TINGKAT_X') {
          if (!/(^|[^A-Z0-9])(X|10)(?![A-Z0-9])/i.test(bank.kelas || '')) return false;
        } else if (filterClass === 'TINGKAT_XI') {
          if (!/(^|[^A-Z0-9])(XI|11)(?![A-Z0-9])/i.test(bank.kelas || '')) return false;
        } else if (filterClass === 'TINGKAT_XII') {
          if (!/(^|[^A-Z0-9])(XII|12)(?![A-Z0-9])/i.test(bank.kelas || '')) return false;
        } else if (filterClass !== 'ALL') {
          if (!isClassMatch(bank.kelas, filterClass)) return false;
        }
        if (
          filterSubject !== 'ALL' &&
          bank.mataPelajaran.toLowerCase().trim() !== filterSubject.toLowerCase().trim()
        ) {
          return false;
        }
        if (filterProfile !== 'ALL' && bank.subjectProfile !== filterProfile) return false;
        return true;
      });
  }, [
    state.assessments,
    currentUser,
    isAdmin,
    filterYear,
    filterSemester,
    filterClass,
    filterSubject,
    filterProfile,
  ]);

  const summaryCounts = useMemo(() => {
    const totalBanks = astsEntries.length;
    const totalQuestions = astsEntries.reduce((s, e) => s + e.bank.items.length, 0);
    const readyCount = astsEntries.filter(({ bank }) => {
      if (bank.items.length === 0) return false;
      return bank.items.every(
        (it) =>
          Boolean(it.answerKeyHtml?.trim()) ||
          it.subQuestions.some((sq) => Boolean(sq.answerHtml?.trim())) ||
          it.images.some((i) => i.position === 'answer_key')
      );
    }).length;
    return { totalBanks, totalQuestions, readyCount };
  }, [astsEntries]);

  const handleDownloadOfficialTemplate = async () => {
    setIsDownloadingTemplate(true);
    try {
      await generateAstsTemplateDocx(templateProfile, state.schoolInfo, paperSize);
      showToast(
        'Template Resmi Diunduh',
        `Template ASTS Essay profil ${PROFILE_LABELS[templateProfile]} (${paperSize}) berhasil diunduh.`,
        'success'
      );
    } catch (err: any) {
      showToast('Gagal Mengunduh Template', err?.message || 'Terjadi kesalahan saat membuat template.', 'error');
    } finally {
      setIsDownloadingTemplate(false);
    }
  };

  const handleParsedFromUploader = (
    result: AstsParseResult,
    selectedProfile: AstsSubjectProfile,
    selectedPaperSize: AstsPaperSize
  ) => {
    setIsUploaderOpen(false);
    const inferredMapel =
      result.inferredMetadata.mataPelajaran ||
      (filterSubject !== 'ALL' ? filterSubject : availableSubjects[0] || 'Mata Pelajaran');
    const inferredKelas =
      result.inferredMetadata.kelas ||
      (filterClass !== 'ALL' && !filterClass.startsWith('TINGKAT_')
        ? filterClass
        : availableClasses[0] || 'X.1');
    const inferredSem =
      result.inferredMetadata.semester ||
      (filterSemester !== 'ALL' ? filterSemester : state.schoolInfo.semesterAktif || 'Ganjil');
    const inferredYear =
      result.inferredMetadata.tahunAjaran ||
      (filterYear !== 'ALL' ? filterYear : state.schoolInfo.tahunAjaranAktif || '2026/2027');

    const totalMax = result.items.reduce((s, it) => s + (Number(it.maxScore) || 0), 0);
    const newBank: AstsEssayBank = {
      id: `asts-bank-${Date.now()}`,
      title:
        result.inferredMetadata.judul ||
        `LEMBAR SOAL STS ${inferredSem.toUpperCase()} - ${inferredMapel.toUpperCase()}`,
      jenis: 'ASTS',
      tahunAjaran: inferredYear,
      semester: inferredSem,
      kelas: inferredKelas,
      mataPelajaran: inferredMapel,
      guruId: currentUser.id,
      guruPengampu: currentUser.nama,
      hariTanggal: result.inferredMetadata.hariTanggal || '-',
      pukul: result.inferredMetadata.pukul || '07.30 - 09.00 WIB',
      waktuMenit: result.inferredMetadata.waktuMenit || 90,
      kktp: state.schoolInfo.kktpDefault || 75,
      instructionText:
        result.inferredMetadata.instructionText ||
        'Jawab dan jelaskan Soal berikut dengan tepat dan jelas!',
      subjectProfile: selectedProfile || inferSubjectProfileFromName(inferredMapel),
      paperSize: selectedPaperSize,
      includeDottedAnswerSheet: true,
      dottedLinesCount: 14,
      renderAksaraAsImage: selectedProfile === 'lampung',
      items: result.items,
      stimulusGroups: result.stimulusGroups,
      totalMaxScore: totalMax,
      updatedAt: new Date().toISOString(),
    };

    setReconcileState({
      bank: newBank,
      parseResult: result,
      existingAssessment: null,
    });
  };

  const handleCreateManualBank = () => {
    const mapel = filterSubject !== 'ALL' ? filterSubject : availableSubjects[0] || 'Mata Pelajaran';
    const kelas =
      filterClass !== 'ALL' && !filterClass.startsWith('TINGKAT_')
        ? filterClass
        : availableClasses[0] || 'X.1';
    const sem = filterSemester !== 'ALL' ? filterSemester : state.schoolInfo.semesterAktif || 'Ganjil';
    const yr = filterYear !== 'ALL' ? filterYear : state.schoolInfo.tahunAjaranAktif || '2026/2027';
    const prof =
      filterProfile !== 'ALL' ? filterProfile : inferSubjectProfileFromName(mapel);

    const blankBank: AstsEssayBank = {
      id: `asts-bank-${Date.now()}`,
      title: `LEMBAR SOAL STS ${sem.toUpperCase()} - ${mapel.toUpperCase()}`,
      jenis: 'ASTS',
      tahunAjaran: yr,
      semester: sem,
      kelas,
      mataPelajaran: mapel,
      guruId: currentUser.id,
      guruPengampu: currentUser.nama,
      hariTanggal: '-',
      pukul: '07.30 - 09.00 WIB',
      waktuMenit: 90,
      kktp: state.schoolInfo.kktpDefault || 75,
      instructionText: 'Jawab dan jelaskan Soal berikut dengan tepat dan jelas!',
      subjectProfile: prof,
      paperSize,
      includeDottedAnswerSheet: true,
      dottedLinesCount: 14,
      renderAksaraAsImage: prof === 'lampung',
      items: [
        {
          id: `asts-q-1-${Date.now()}`,
          number: 1,
          questionHtml: '',
          subQuestions: [],
          images: [],
          mathBlocks: [],
          aksaraLampungSegments: [],
          answerKeyHtml: '',
          scoringRubric: '',
          maxScore: 20,
          subjectProfile: prof,
        },
      ],
      stimulusGroups: [],
      totalMaxScore: 20,
      updatedAt: new Date().toISOString(),
    };

    setReconcileState({ bank: blankBank, parseResult: null, existingAssessment: null });
  };

  const handleSaveReconciledBank = async (finalBank: AstsEssayBank) => {
    const assessmentPayload = astsBankToAssessment(
      finalBank,
      reconcileState?.existingAssessment || null
    );
    const ok = await saveAssessment(assessmentPayload);
    if (ok) {
      showToast(
        'Bank Soal ASTS Tersimpan',
        `${finalBank.items.length} soal essay (${finalBank.mataPelajaran} - ${finalBank.kelas}) siap dicetak.`,
        'success'
      );
      setReconcileState(null);
    }
  };

  const handleExportQuestionSheet = async (bank: AstsEssayBank) => {
    setIsExportingDocx('soal');
    try {
      await generateAstsQuestionSheetDocx(bank, state.schoolInfo);
      showToast(
        'Naskah Soal ASTS Diunduh',
        `Lembar soal & jawaban resmi (${bank.paperSize}) berhasil dibuat.`,
        'success'
      );
    } catch (err: any) {
      showToast('Gagal Export Soal', err?.message || 'Gagal membuat dokumen .docx.', 'error');
    } finally {
      setIsExportingDocx(null);
    }
  };

  const handleExportAnswerKey = async (bank: AstsEssayBank) => {
    setIsExportingDocx('kunci');
    try {
      await generateAstsAnswerKeyDocx(bank, state.schoolInfo);
      showToast(
        'Kunci Jawaban & Rubrik Diunduh',
        `Dokumen kunci dan pedoman penskoran (${bank.paperSize}) berhasil dibuat.`,
        'success'
      );
    } catch (err: any) {
      showToast('Gagal Export Kunci', err?.message || 'Gagal membuat dokumen .docx.', 'error');
    } finally {
      setIsExportingDocx(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTargetId) return;
    const id = deleteTargetId;
    setDeleteTargetId(null);
    await deleteAssessment(id);
  };

  return (
    <div className="space-y-5">
      {/* 1. Header & Official Template Center */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white border border-slate-200 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900">
              Bank Soal ASTS / STS (Uraian / Essay)
            </h2>
            <p className="text-xs text-slate-500">
              Pembersihan kop surat otomatis, konversi equation Word ke LaTeX, transliterasi Aksara
              Lampung, dan ekspor F4/A4 berstandar SMA Negeri 3 Tumijajar.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsAksaraGuideOpen(true)}
              className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              <span>Aksara Lampung</span>
            </button>

            <button
              type="button"
              onClick={() => setIsUploaderOpen(true)}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload Soal (.docx)</span>
            </button>

            <button
              type="button"
              onClick={handleCreateManualBank}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Buat Essay Manual</span>
            </button>
          </div>
        </div>

        {/* Official Template Center Bar */}
        <div className="pt-4 border-t border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-slate-700">Pusat Template Resmi:</span>
            <select
              value={templateProfile}
              onChange={(e) => setTemplateProfile(e.target.value as AstsSubjectProfile)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 font-medium text-slate-800"
            >
              <option value="umum">Profil Umum / Standar</option>
              <option value="bahasa">Profil Bahasa (Wacana &amp; Puisi)</option>
              <option value="eksakta">Profil Matematika / Eksakta (OMML)</option>
              <option value="lampung">Profil Bahasa Lampung (Aksara)</option>
            </select>

            <select
              value={paperSize}
              onChange={(e) => setPaperSize(e.target.value as AstsPaperSize)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 font-medium text-slate-800"
            >
              <option value="F4">Kertas F4 (21.5 x 33 cm)</option>
              <option value="A4">Kertas A4 (21 x 29.7 cm)</option>
            </select>

            <button
              type="button"
              disabled={isDownloadingTemplate}
              onClick={handleDownloadOfficialTemplate}
              className="px-3.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 font-semibold text-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <Download className="w-3.5 h-3.5 text-indigo-600" />
              <span>
                {isDownloadingTemplate ? 'Menyiapkan...' : 'Download Template Resmi (.docx)'}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 tabular-nums">
            <span>
              Naskah: <strong className="text-slate-900">{summaryCounts.totalBanks}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Total Butir: <strong className="text-slate-900">{summaryCounts.totalQuestions}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Siap Cetak: <strong className="text-emerald-700">{summaryCounts.readyCount}</strong>
            </span>
          </div>
        </div>
      </div>

      {/* 2. Contextual Filter Bar */}
      <div className="p-4 rounded-2xl bg-white border border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
        <div>
          <label className="block font-semibold text-slate-600 mb-1">Tahun Pelajaran</label>
          <select
            value={filterYear}
            onChange={(e) => setFilterYear(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-medium text-slate-800"
          >
            <option value="ALL">Semua Tahun</option>
            {availableYears.map((yr) => (
              <option key={yr} value={yr}>
                T.P {yr}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block font-semibold text-slate-600 mb-1">Semester</label>
          <select
            value={filterSemester}
            onChange={(e) => setFilterSemester(e.target.value as 'ALL' | 'Ganjil' | 'Genap')}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-medium text-slate-800"
          >
            <option value="ALL">Semua Semester</option>
            <option value="Ganjil">Ganjil</option>
            <option value="Genap">Genap</option>
          </select>
        </div>

        <div>
          <label className="block font-semibold text-slate-600 mb-1">Kelas / Tingkat</label>
          <select
            value={filterClass}
            onChange={(e) => setFilterClass(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-medium text-slate-800"
          >
            <option value="ALL">Semua Kelas</option>
            <option value="TINGKAT_X">Tingkat X</option>
            <option value="TINGKAT_XI">Tingkat XI</option>
            <option value="TINGKAT_XII">Tingkat XII</option>
            {availableClasses.map((c) => (
              <option key={c} value={c}>
                Kelas {c}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block font-semibold text-slate-600 mb-1">Mata Pelajaran</label>
          <select
            value={filterSubject}
            onChange={(e) => {
              const val = e.target.value;
              setFilterSubject(val);
              if (val !== 'ALL') setTemplateProfile(inferSubjectProfileFromName(val));
            }}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-medium text-slate-800"
          >
            <option value="ALL">Semua Mata Pelajaran</option>
            {availableSubjects.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block font-semibold text-slate-600 mb-1">Profil Format Mapel</label>
          <select
            value={filterProfile}
            onChange={(e) => setFilterProfile(e.target.value as 'ALL' | AstsSubjectProfile)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-medium text-slate-800"
          >
            <option value="ALL">Semua Profil</option>
            <option value="umum">Umum / Standar</option>
            <option value="bahasa">Bahasa Indonesia / Inggris</option>
            <option value="eksakta">Matematika / Eksakta</option>
            <option value="lampung">Bahasa Lampung</option>
          </select>
        </div>
      </div>

      {/* 3. ASTS Essay Bank Cards */}
      {astsEntries.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white border border-slate-200 text-center space-y-3">
          <BookOpen className="w-10 h-10 text-slate-300 mx-auto" />
          <div className="text-sm font-bold text-slate-800">
            Belum ada naskah ASTS Essay pada filter terpilih
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Unduh Template Resmi (.docx), unggah naskah Word Anda (1 file atau terpisah dengan
            kunci jawaban), atau buat soal essay langsung di editor SiMantri.
          </p>
          <div className="pt-2 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => setIsUploaderOpen(true)}
              className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload Soal (.docx)</span>
            </button>
            <button
              type="button"
              onClick={handleCreateManualBank}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Buat Essay Manual</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {astsEntries.map(({ assessment, bank }) => {
            const totalQ = bank.items.length;
            const keyedQ = bank.items.filter(
              (it) =>
                Boolean(it.answerKeyHtml?.trim()) ||
                it.subQuestions.some((sq) => Boolean(sq.answerHtml?.trim())) ||
                it.images.some((i) => i.position === 'answer_key')
            ).length;
            const isReady = totalQ > 0 && keyedQ === totalQ;

            return (
              <div
                key={assessment.id}
                className="p-5 rounded-2xl bg-white border border-slate-200 flex flex-col justify-between gap-4 min-w-0"
              >
                <div className="space-y-2.5 min-w-0">
                  {/* Quiet Metadata Kicker (Zero-Pill Rule) */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-slate-700 break-words [overflow-wrap:anywhere]">{bank.mataPelajaran}</span>
                      <span aria-hidden="true">·</span>
                      <span>Kelas {bank.kelas}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {bank.semester} {bank.tahunAjaran}
                      </span>
                    </div>

                    {isReady ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Siap Cetak</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-semibold text-amber-700 shrink-0">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Kunci Belum Lengkap</span>
                      </span>
                    )}
                  </div>

                  <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-snug break-words [overflow-wrap:anywhere]">
                    {bank.title}
                  </h3>

                  {/* Quantitative Status Metrics (Tabular Numerals) */}
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs tabular-nums">
                    <div>
                      <div className="text-slate-500">Soal Essay</div>
                      <div className="font-bold text-slate-900">{totalQ} Butir</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Total Bobot Skor</div>
                      <div className="font-bold text-slate-900">{bank.totalMaxScore} Poin</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Kunci &amp; Rubrik</div>
                      <div className="font-bold text-slate-900">
                        {keyedQ}/{totalQ} Terisi
                      </div>
                    </div>
                  </div>

                  <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-2">
                    <span>Profil: {PROFILE_LABELS[bank.subjectProfile]}</span>
                    <span aria-hidden="true">·</span>
                    <span>Kertas: {bank.paperSize}</span>
                    {bank.stimulusGroups.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{bank.stimulusGroups.length} Wacana Stimulus</span>
                      </>
                    )}
                  </div>
                </div>

                {/* Action Bar */}
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setReconcileState({
                          bank,
                          parseResult: null,
                          existingAssessment: assessment,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit &amp; Verifikasi</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setExportModalBank(bank)}
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5 text-indigo-600" />
                      <span>Export Word (.docx)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAssessmentId(assessment.id);
                        setCurrentView('mass-grading');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ScanEye className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Koreksi</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setDeleteTargetId(assessment.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                    title="Hapus paket ASTS"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Dual-Mode Uploader */}
      <AstsDualUploader
        isOpen={isUploaderOpen}
        defaultProfile={filterProfile !== 'ALL' ? filterProfile : templateProfile}
        defaultPaperSize={paperSize}
        onClose={() => setIsUploaderOpen(false)}
        onParsed={handleParsedFromUploader}
      />

      {/* Smart Preview & Reconciliation Gate */}
      {reconcileState && (
        <AstsPreviewReconciliationModal
          isOpen={true}
          initialBank={reconcileState.bank}
          parseResult={reconcileState.parseResult}
          availableClasses={availableClasses}
          availableSubjects={availableSubjects}
          onClose={() => setReconcileState(null)}
          onSaveBank={handleSaveReconciledBank}
        />
      )}

      {/* Export Center Modal (Soal & Lembar Jawaban vs Kunci & Rubrik) */}
      {exportModalBank && (
        <div
          onClick={() => setExportModalBank(null)}
          className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden text-slate-900"
          >
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h4 className="font-bold text-sm">Pusat Cetak &amp; Export .docx Resmi</h4>
                <p className="text-[11px] text-slate-300 break-words">
                  Kop Surat SMAN 3 Tumijajar otomatis · Times New Roman #000000
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExportModalBank(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Ukuran Kertas</label>
                  <select
                    value={exportModalBank.paperSize}
                    onChange={(e) =>
                      setExportModalBank((prev) =>
                        prev ? { ...prev, paperSize: e.target.value as AstsPaperSize } : prev
                      )
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-medium"
                  >
                    <option value="F4">F4 / Folio (21.5 x 33 cm)</option>
                    <option value="A4">A4 (21.0 x 29.7 cm)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Baris Garis Jawaban
                  </label>
                  <input
                    type="number"
                    min={4}
                    max={36}
                    disabled={!exportModalBank.includeDottedAnswerSheet}
                    value={exportModalBank.dottedLinesCount}
                    onChange={(e) =>
                      setExportModalBank((prev) =>
                        prev
                          ? {
                              ...prev,
                              dottedLinesCount: Math.max(
                                4,
                                Math.min(36, Number(e.target.value) || 14)
                              ),
                            }
                          : prev
                      )
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium tabular-nums disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={exportModalBank.includeDottedAnswerSheet}
                    onChange={(e) =>
                      setExportModalBank((prev) =>
                        prev ? { ...prev, includeDottedAnswerSheet: e.target.checked } : prev
                      )
                    }
                    className="rounded border-slate-300"
                  />
                  <span>Sertakan Lembar Jawaban Titik-Titik (&quot;Jawab: ......&quot;)</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={exportModalBank.renderAksaraAsImage}
                    onChange={(e) =>
                      setExportModalBank((prev) =>
                        prev ? { ...prev, renderAksaraAsImage: e.target.checked } : prev
                      )
                    }
                    className="rounded border-slate-300"
                  />
                  <span>Render Aksara Lampung sebagai Gambar PNG 300 DPI (Anti-Tofu)</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={isExportingDocx !== null}
                  onClick={() => handleExportQuestionSheet(exportModalBank)}
                  className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <FileText className="w-4 h-4 shrink-0" />
                  <span>
                    {isExportingDocx === 'soal'
                      ? 'Membuat...'
                      : 'Download Naskah Soal & LJ (.docx)'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isExportingDocx !== null}
                  onClick={() => handleExportAnswerKey(exportModalBank)}
                  className="px-4 py-2.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-900 font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <KeyRound className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>
                    {isExportingDocx === 'kunci'
                      ? 'Membuat...'
                      : 'Download Kunci & Rubrik (.docx)'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* In-UI Delete Confirmation Modal */}
      {deleteTargetId && (
        <div
          onClick={() => setDeleteTargetId(null)}
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-sm p-5 space-y-4 text-slate-900"
          >
            <div className="flex items-start gap-3">
              <FileCheck className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h4 className="text-sm font-bold">Hapus Paket Soal ASTS?</h4>
                <p className="text-xs text-slate-600">
                  Data naskah soal, wacana stimulus, dan kunci jawaban di paket ini akan dihapus
                  permanen.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTargetId(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
              >
                Ya, Hapus
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Standalone Aksara Lampung Modal (Quick Copy / Reference) */}
      <AksaraLampungModal
        isOpen={isAksaraGuideOpen}
        onClose={() => setIsAksaraGuideOpen(false)}
        onInsert={(snippet) => {
          const plainText = snippet.replace(/<[^>]+>/g, '');
          if (typeof navigator !== 'undefined' && navigator.clipboard) {
            navigator.clipboard.writeText(plainText).catch(() => {});
          }
          showToast(
            'Aksara Lampung Disalin',
            'Teks aksara siap ditempelkan ke editor soal atau Word.',
            'success'
          );
        }}
        targetLabel="Alat Ketik Cepat"
      />
    </div>
  );
};
