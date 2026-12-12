import React, { useMemo, useState } from 'react';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  Edit3,
  Trash2,
  Plus,
  Sigma,
  ImagePlus,
  Table as TableIcon,
  Save,
  ArrowRightLeft,
  Sparkles,
  BookOpen,
} from 'lucide-react';
import {
  AstsEssayBank,
  AstsEssayItem,
  AstsOrphanAnswerEntry,
  AstsParseResult,
  AstsPaperSize,
  AstsSubjectProfile,
  AstsSubQuestion,
} from '../../../types/astsEssay';
import { FormattedQuestionText } from '../../FormattedQuestionText';
import { AutoResizeTextarea } from '../../AutoResizeTextarea';
import { LatexBuilderModal } from '../MathRenderer';
import { AksaraLampungModal } from '../AksaraLampungModal';

interface AstsPreviewReconciliationModalProps {
  isOpen: boolean;
  initialBank: AstsEssayBank;
  parseResult?: AstsParseResult | null;
  availableClasses: string[];
  availableSubjects: string[];
  onClose: () => void;
  onSaveBank: (finalBank: AstsEssayBank) => Promise<void> | void;
}

export const AstsPreviewReconciliationModal: React.FC<AstsPreviewReconciliationModalProps> = ({
  isOpen,
  initialBank,
  parseResult,
  availableClasses,
  availableSubjects,
  onClose,
  onSaveBank,
}) => {
  const [bank, setBank] = useState<AstsEssayBank>(() => ({
    ...initialBank,
    items: [...initialBank.items].sort((a, b) => a.number - b.number),
  }));
  const [orphanAnswers, setOrphanAnswers] = useState<AstsOrphanAnswerEntry[]>(
    () => parseResult?.orphanAnswers || []
  );

  const [filterView, setFilterView] = useState<'ALL' | 'MATCHED' | 'MISSING_KEY'>('ALL');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Rich Editor Helper Modals
  const [latexTarget, setLatexTarget] = useState<{
    itemId: string;
    field: 'question' | 'answer' | { subId: string };
  } | null>(null);
  const [aksaraTarget, setAksaraTarget] = useState<{
    itemId: string;
    field: 'question' | 'answer' | { subId: string };
  } | null>(null);

  const reconciliationStats = useMemo(() => {
    const total = bank.items.length;
    const matched = bank.items.filter(
      (it) =>
        Boolean(it.answerKeyHtml?.trim()) ||
        it.subQuestions.some((sq) => Boolean(sq.answerHtml?.trim())) ||
        it.images.some((img) => img.position === 'answer_key')
    ).length;
    const missing = total - matched;
    const totalScore = bank.items.reduce((sum, it) => sum + (Number(it.maxScore) || 0), 0);
    const pct = total > 0 ? Math.round((matched / total) * 100) : 0;
    return { total, matched, missing, totalScore, pct };
  }, [bank.items]);

  const filteredItems = useMemo(() => {
    return bank.items.filter((it) => {
      const hasKey =
        Boolean(it.answerKeyHtml?.trim()) ||
        it.subQuestions.some((sq) => Boolean(sq.answerHtml?.trim())) ||
        it.images.some((img) => img.position === 'answer_key');
      if (filterView === 'MATCHED') return hasKey;
      if (filterView === 'MISSING_KEY') return !hasKey;
      return true;
    });
  }, [bank.items, filterView]);

  if (!isOpen) return null;

  const updateItem = (itemId: string, updater: (prev: AstsEssayItem) => AstsEssayItem) => {
    setBank((prev) => {
      const nextItems = prev.items.map((it) => (it.id === itemId ? updater(it) : it));
      const totalMaxScore = nextItems.reduce((s, x) => s + (Number(x.maxScore) || 0), 0);
      return { ...prev, items: nextItems, totalMaxScore };
    });
  };

  const handleAddBlankQuestion = () => {
    const nextNum =
      bank.items.length > 0 ? Math.max(...bank.items.map((it) => it.number)) + 1 : 1;
    const newItem: AstsEssayItem = {
      id: `asts-q-${nextNum}-${Date.now()}`,
      number: nextNum,
      questionHtml: '',
      subQuestions: [],
      images: [],
      mathBlocks: [],
      aksaraLampungSegments: [],
      answerKeyHtml: '',
      scoringRubric: '',
      maxScore: 20,
      subjectProfile: bank.subjectProfile,
    };
    setBank((prev) => ({
      ...prev,
      items: [...prev.items, newItem],
      totalMaxScore: prev.totalMaxScore + 20,
    }));
    setEditingItemId(newItem.id);
  };

  const handleDeleteItem = (itemId: string) => {
    setBank((prev) => {
      const remaining = prev.items.filter((it) => it.id !== itemId);
      const totalMaxScore = remaining.reduce((s, x) => s + (Number(x.maxScore) || 0), 0);
      return { ...prev, items: remaining, totalMaxScore };
    });
    if (editingItemId === itemId) setEditingItemId(null);
  };

  const handleReassignOrphan = (orphanNum: number, targetQuestionNum: number) => {
    const orphan = orphanAnswers.find((o) => o.originalNumber === orphanNum);
    if (!orphan) return;
    setBank((prev) => {
      const nextItems = prev.items.map((it) => {
        if (it.number !== targetQuestionNum) return it;
        const updatedSubs = it.subQuestions.map((sq) => {
          const sa = orphan.subAnswers?.[sq.label.toLowerCase()];
          return sa ? { ...sq, answerHtml: sa } : sq;
        });
        return {
          ...it,
          answerKeyHtml: [it.answerKeyHtml, orphan.answerKeyHtml].filter(Boolean).join('<br/>'),
          scoringRubric: orphan.scoringRubric || it.scoringRubric,
          maxScore: orphan.maxScore ?? it.maxScore,
          subQuestions: updatedSubs,
          images: [...it.images, ...(orphan.images || [])],
        };
      });
      return {
        ...prev,
        items: nextItems,
        totalMaxScore: nextItems.reduce((s, x) => s + (Number(x.maxScore) || 0), 0),
      };
    });
    setOrphanAnswers((prev) => prev.filter((o) => o.originalNumber !== orphanNum));
  };

  const handleUploadImageForItem = (
    itemId: string,
    position: 'after_stem' | 'answer_key',
    file?: File
  ) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl) return;
      updateItem(itemId, (it) => ({
        ...it,
        images: [
          ...it.images,
          {
            id: `img-up-${Date.now()}`,
            dataUrl,
            position,
          },
        ],
      }));
    };
    reader.readAsDataURL(file);
  };

  const handleInsertTableSnippet = (itemId: string, field: 'question' | 'answer') => {
    const sampleTable =
      '<table class="simantri-docx-table"><tr><th>No</th><th>Data Pengamatan</th><th>Keterangan</th></tr><tr><td>1</td><td>...</td><td>...</td></tr></table>';
    updateItem(itemId, (it) =>
      field === 'question'
        ? { ...it, questionHtml: `${it.questionHtml}\n${sampleTable}`.trim() }
        : { ...it, answerKeyHtml: `${it.answerKeyHtml}\n${sampleTable}`.trim() }
    );
  };

  const applySnippetToTarget = (
    target: { itemId: string; field: 'question' | 'answer' | { subId: string } },
    snippet: string
  ) => {
    updateItem(target.itemId, (it) => {
      if (target.field === 'question') {
        return { ...it, questionHtml: `${it.questionHtml}${it.questionHtml ? ' ' : ''}${snippet}` };
      }
      if (target.field === 'answer') {
        return {
          ...it,
          answerKeyHtml: `${it.answerKeyHtml}${it.answerKeyHtml ? ' ' : ''}${snippet}`,
        };
      }
      const subId = target.field.subId;
      return {
        ...it,
        subQuestions: it.subQuestions.map((sq) =>
          sq.id === subId
            ? { ...sq, html: `${sq.html}${sq.html ? ' ' : ''}${snippet}`, plainText: `${sq.plainText} ${snippet}` }
            : sq
        ),
      };
    });
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSaveBank({
        ...bank,
        totalMaxScore: reconciliationStats.totalScore,
        updatedAt: new Date().toISOString(),
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[75] flex items-center justify-center p-2 sm:p-4 bg-slate-950/75 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-6xl max-h-[94dvh] flex flex-col overflow-hidden text-slate-900"
      >
        {/* Top Modal Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="font-bold text-sm sm:text-base truncate">
              Pratinjau &amp; Verifikasi Naskah ASTS Essay
            </h3>
            <div className="text-xs text-slate-300 flex flex-wrap items-center gap-2 tabular-nums">
              <span>{bank.items.length} Soal Essay</span>
              <span aria-hidden="true">·</span>
              <span>Total Skor: {reconciliationStats.totalScore} Poin</span>
              <span aria-hidden="true">·</span>
              <span>
                Kecocokan Kunci: {reconciliationStats.matched}/{reconciliationStats.total} (
                {reconciliationStats.pct}%)
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
            aria-label="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Workspace */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-5 bg-slate-50/70">
          {/* 1. Smart Elimination Audit Confirmation (when uploaded from .docx) */}
          {parseResult && (
            <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-900">
                  Audit Eliminasi Otomatis &amp; Rekonsiliasi XML
                </div>
                <div className="text-xs text-slate-500 tabular-nums">
                  {parseResult.eliminationAudit.eliminatedLinesCount} baris noise dibersihkan
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-2">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      parseResult.eliminationAudit.kopSuratEliminated ||
                      parseResult.eliminationAudit.headerFooterStripped
                        ? 'text-emerald-600'
                        : 'text-slate-400'
                    }`}
                  />
                  <span className="font-medium text-slate-800">
                    {parseResult.eliminationAudit.kopSuratEliminated ||
                    parseResult.eliminationAudit.headerFooterStripped
                      ? 'Kop Surat & Header Tereliminasi'
                      : 'Tidak Ada Kop Surat Terdeteksi'}
                  </span>
                </div>

                <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-2">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      parseResult.eliminationAudit.examIdentityEliminated
                        ? 'text-emerald-600'
                        : 'text-slate-400'
                    }`}
                  />
                  <span className="font-medium text-slate-800">
                    {parseResult.eliminationAudit.examIdentityEliminated
                      ? 'Identitas Ujian Tereliminasi'
                      : 'Identitas Ujian Bersih'}
                  </span>
                </div>

                <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-2">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      parseResult.eliminationAudit.dottedAnswerAreaEliminated
                        ? 'text-emerald-600'
                        : 'text-slate-400'
                    }`}
                  />
                  <span className="font-medium text-slate-800">
                    {parseResult.eliminationAudit.dottedAnswerAreaEliminated
                      ? 'Area Garis Jawaban Tereliminasi'
                      : 'Area Jawaban Siswa Bersih'}
                  </span>
                </div>
              </div>

              {/* Warnings / Orphan Keys Reassignment */}
              {(reconciliationStats.missing > 0 || orphanAnswers.length > 0) && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2 text-xs text-amber-950">
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      {reconciliationStats.missing > 0 &&
                        `${reconciliationStats.missing} soal belum memiliki kunci jawaban. `}
                      {orphanAnswers.length > 0 &&
                        `${orphanAnswers.length} kunci jawaban tidak memiliki nomor soal cocok—petakan ulang di bawah ini.`}
                    </span>
                  </div>

                  {orphanAnswers.length > 0 && bank.items.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      {orphanAnswers.map((orp) => (
                        <div
                          key={orp.originalNumber}
                          className="p-2.5 rounded-lg bg-white border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-slate-900">
                              Kunci Nomor {orp.originalNumber}:
                            </span>{' '}
                            <span className="text-slate-600 line-clamp-1">
                              {orp.answerKeyHtml.replace(/<[^>]+>/g, ' ').slice(0, 120)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <ArrowRightLeft className="w-3.5 h-3.5 text-slate-500" />
                            <select
                              defaultValue=""
                              onChange={(e) => {
                                const targetNum = parseInt(e.target.value, 10);
                                if (!Number.isNaN(targetNum)) {
                                  handleReassignOrphan(orp.originalNumber, targetNum);
                                }
                              }}
                              className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                            >
                              <option value="">Pindahkan ke Soal Nomor...</option>
                              {bank.items.map((it) => (
                                <option key={it.id} value={it.number}>
                                  Soal Nomor {it.number}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 2. Exam Metadata Editor Strip */}
          <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-3">
            <div className="text-xs font-bold text-slate-900">
              Identitas Naskah &amp; Pengaturan Cetak Kop Resmi
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Mata Pelajaran</label>
                <input
                  type="text"
                  list="asts-subject-options"
                  value={bank.mataPelajaran}
                  onChange={(e) => setBank((p) => ({ ...p, mataPelajaran: e.target.value }))}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-medium"
                />
                <datalist id="asts-subject-options">
                  {availableSubjects.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">Kelas / Rombel</label>
                <input
                  type="text"
                  list="asts-class-options"
                  value={bank.kelas}
                  onChange={(e) => setBank((p) => ({ ...p, kelas: e.target.value }))}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-medium"
                />
                <datalist id="asts-class-options">
                  {availableClasses.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">Semester</label>
                <select
                  value={bank.semester}
                  onChange={(e) =>
                    setBank((p) => ({ ...p, semester: e.target.value as 'Ganjil' | 'Genap' }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-medium bg-white"
                >
                  <option value="Ganjil">Ganjil</option>
                  <option value="Genap">Genap</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">Profil Format Mapel</label>
                <select
                  value={bank.subjectProfile}
                  onChange={(e) =>
                    setBank((p) => ({
                      ...p,
                      subjectProfile: e.target.value as AstsSubjectProfile,
                    }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-medium bg-white"
                >
                  <option value="umum">Umum / Standar</option>
                  <option value="bahasa">Bahasa Indonesia / Inggris</option>
                  <option value="eksakta">Matematika / Eksakta</option>
                  <option value="lampung">Bahasa Lampung</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">Hari / Tanggal</label>
                <input
                  type="text"
                  value={bank.hariTanggal}
                  onChange={(e) => setBank((p) => ({ ...p, hariTanggal: e.target.value }))}
                  placeholder="Senin, 9 Maret 2026"
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-medium"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">Pukul &amp; Waktu</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={bank.pukul}
                    onChange={(e) => setBank((p) => ({ ...p, pukul: e.target.value }))}
                    placeholder="07.30 - 09.00"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-medium"
                  />
                  <input
                    type="number"
                    min={15}
                    max={240}
                    value={bank.waktuMenit}
                    onChange={(e) =>
                      setBank((p) => ({ ...p, waktuMenit: Number(e.target.value) || 90 }))
                    }
                    className="w-16 px-2 py-1.5 rounded-lg border border-slate-300 font-medium tabular-nums"
                    title="Durasi (menit)"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">Kertas Cetak Word</label>
                <select
                  value={bank.paperSize}
                  onChange={(e) =>
                    setBank((p) => ({ ...p, paperSize: e.target.value as AstsPaperSize }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-medium bg-white"
                >
                  <option value="F4">F4 / Folio (21.5 x 33 cm)</option>
                  <option value="A4">A4 (21.0 x 29.7 cm)</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">Baris Instruksi</label>
                <input
                  type="text"
                  value={bank.instructionText}
                  onChange={(e) => setBank((p) => ({ ...p, instructionText: e.target.value }))}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-medium"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={bank.includeDottedAnswerSheet}
                  onChange={(e) =>
                    setBank((p) => ({ ...p, includeDottedAnswerSheet: e.target.checked }))
                  }
                  className="rounded border-slate-300"
                />
                <span>Sertakan Lembar Jawaban Titik-Titik (&quot;Jawab: ......&quot;)</span>
              </label>

              {bank.includeDottedAnswerSheet && (
                <label className="inline-flex items-center gap-2 font-medium text-slate-700">
                  <span>Jumlah Baris:</span>
                  <input
                    type="number"
                    min={4}
                    max={36}
                    value={bank.dottedLinesCount}
                    onChange={(e) =>
                      setBank((p) => ({
                        ...p,
                        dottedLinesCount: Math.max(4, Math.min(36, Number(e.target.value) || 14)),
                      }))
                    }
                    className="w-16 px-2 py-1 rounded-md border border-slate-300 tabular-nums"
                  />
                </label>
              )}

              <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={bank.renderAksaraAsImage}
                  onChange={(e) =>
                    setBank((p) => ({ ...p, renderAksaraAsImage: e.target.checked }))
                  }
                  className="rounded border-slate-300"
                />
                <span>Render Aksara Lampung sebagai PNG HD (Anti-Tofu di Word)</span>
              </label>
            </div>
          </div>

          {/* 3. Filter & Action Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setFilterView('ALL')}
                className={`px-3 py-1.5 rounded-md font-semibold whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  filterView === 'ALL'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Semua ({bank.items.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterView('MATCHED')}
                className={`px-3 py-1.5 rounded-md font-semibold whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  filterView === 'MATCHED'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Kunci Cocok ({reconciliationStats.matched})
              </button>
              <button
                type="button"
                onClick={() => setFilterView('MISSING_KEY')}
                className={`px-3 py-1.5 rounded-md font-semibold whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  filterView === 'MISSING_KEY'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Belum Ada Kunci ({reconciliationStats.missing})
              </button>
            </div>

            <button
              type="button"
              onClick={handleAddBlankQuestion}
              className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah Nomor Soal</span>
            </button>
          </div>

          {/* 4. Interactive Question Cards */}
          <div className="space-y-4">
            {filteredItems.length === 0 ? (
              <div className="p-8 rounded-xl bg-white border border-slate-200 text-center text-xs text-slate-500">
                Belum ada butir soal pada filter ini. Klik &quot;Tambah Nomor Soal&quot; untuk menambahkan manual.
              </div>
            ) : (
              filteredItems.map((item) => {
                const isEditing = editingItemId === item.id;
                const stim =
                  item.stimulusGroup ||
                  bank.stimulusGroups.find((g) => g.id === item.stimulusGroupId) ||
                  bank.stimulusGroups.find(
                    (g) => item.number >= g.nomorAwal && item.number <= g.nomorAkhir
                  );
                const hasKey =
                  Boolean(item.answerKeyHtml?.trim()) ||
                  item.subQuestions.some((sq) => Boolean(sq.answerHtml?.trim())) ||
                  item.images.some((img) => img.position === 'answer_key');

                return (
                  <div
                    key={item.id}
                    className={`rounded-xl bg-white border transition-colors ${
                      hasKey ? 'border-slate-200' : 'border-amber-300'
                    }`}
                  >
                    {/* Card Header */}
                    <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-bold text-slate-900 tabular-nums">
                          Soal Nomor {item.number}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        {hasKey ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Kunci &amp; Rubrik Siap</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Kunci Jawaban Belum Ada</span>
                          </span>
                        )}
                        {item.subQuestions.length > 0 && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="text-slate-500 tabular-nums">
                              {item.subQuestions.length} Sub-soal
                            </span>
                          </>
                        )}
                        {stim && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="inline-flex items-center gap-1 text-slate-600">
                              <BookOpen className="w-3.5 h-3.5" />
                              <span>Wacana No. {stim.nomorAwal}–{stim.nomorAkhir}</span>
                            </span>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                          <span>Bobot Skor:</span>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={item.maxScore}
                            onChange={(e) =>
                              updateItem(item.id, (prev) => ({
                                ...prev,
                                maxScore: Math.max(0, Number(e.target.value) || 0),
                              }))
                            }
                            className="w-16 px-2 py-1 rounded-lg border border-slate-300 text-center font-bold tabular-nums"
                          />
                        </label>

                        <button
                          type="button"
                          onClick={() => setEditingItemId(isEditing ? null : item.id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer border ${
                            isEditing
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>{isEditing ? 'Selesai Edit' : 'Edit Soal'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDeleteItem(item.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="Hapus soal ini"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Side-by-Side Preview OR Inline Rich Editor */}
                    {isEditing ? (
                      <div className="p-4 space-y-4 bg-slate-50/50 text-xs">
                        {/* Question Stem Editor */}
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="font-bold text-slate-800">
                              Teks Soal Induk (Nomor {item.number})
                            </label>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setLatexTarget({ itemId: item.id, field: 'question' })}
                                className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Sigma className="w-3.5 h-3.5" />
                                <span>Sisipkan Rumus LaTeX</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setAksaraTarget({ itemId: item.id, field: 'question' })}
                                className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                                <span>Aksara Lampung</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleInsertTableSnippet(item.id, 'question')}
                                className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <TableIcon className="w-3.5 h-3.5" />
                                <span>Tabel</span>
                              </button>
                              <label className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 font-semibold inline-flex items-center gap-1 cursor-pointer">
                                <ImagePlus className="w-3.5 h-3.5" />
                                <span>Gambar Soal</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) =>
                                    handleUploadImageForItem(
                                      item.id,
                                      'after_stem',
                                      e.target.files?.[0]
                                    )
                                  }
                                />
                              </label>
                            </div>
                          </div>
                          <AutoResizeTextarea
                            minRows={3}
                            value={item.questionHtml}
                            onChange={(e) =>
                              updateItem(item.id, (prev) => ({ ...prev, questionHtml: e.target.value }))
                            }
                            placeholder="Tulis butir soal essay di sini (mendukung $LaTeX$, <b>bold</b>, <i>italic</i>, dan Aksara Lampung)..."
                            className="w-full min-w-0 p-3 rounded-xl border border-slate-300 bg-white font-normal focus:outline-hidden focus:border-slate-900"
                          />
                        </div>

                        {/* Sub-questions Editor */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <label className="font-bold text-slate-800">
                              Sub-Soal Berjenjang (a., b., c.)
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                const nextChar = String.fromCharCode(97 + item.subQuestions.length);
                                const newSub: AstsSubQuestion = {
                                  id: `sub-${item.number}-${nextChar}-${Date.now()}`,
                                  label: nextChar,
                                  html: '',
                                  plainText: '',
                                };
                                updateItem(item.id, (prev) => ({
                                  ...prev,
                                  subQuestions: [...prev.subQuestions, newSub],
                                }));
                              }}
                              className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Tambah Sub-Soal</span>
                            </button>
                          </div>

                          {item.subQuestions.map((sq) => (
                            <div
                              key={sq.id}
                              className="p-3 rounded-xl bg-white border border-slate-200 space-y-2"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-bold text-slate-900">Sub-soal {sq.label}.</span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setLatexTarget({ itemId: item.id, field: { subId: sq.id } })
                                    }
                                    className="px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50 font-semibold cursor-pointer"
                                  >
                                    + LaTeX
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setAksaraTarget({ itemId: item.id, field: { subId: sq.id } })
                                    }
                                    className="px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50 font-semibold cursor-pointer"
                                  >
                                    + Aksara
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateItem(item.id, (prev) => ({
                                        ...prev,
                                        subQuestions: prev.subQuestions.filter((x) => x.id !== sq.id),
                                      }))
                                    }
                                    className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                              <AutoResizeTextarea
                                minRows={2}
                                value={sq.html}
                                onChange={(e) =>
                                  updateItem(item.id, (prev) => ({
                                    ...prev,
                                    subQuestions: prev.subQuestions.map((x) =>
                                      x.id === sq.id
                                        ? { ...x, html: e.target.value, plainText: e.target.value }
                                        : x
                                    ),
                                  }))
                                }
                                placeholder={`Teks sub-soal ${sq.label}...`}
                                className="w-full min-w-0 p-2.5 rounded-lg border border-slate-300 focus:outline-hidden focus:border-slate-900"
                              />
                              <AutoResizeTextarea
                                minRows={1}
                                value={sq.answerHtml || ''}
                                onChange={(e) =>
                                  updateItem(item.id, (prev) => ({
                                    ...prev,
                                    subQuestions: prev.subQuestions.map((x) =>
                                      x.id === sq.id ? { ...x, answerHtml: e.target.value } : x
                                    ),
                                  }))
                                }
                                placeholder={`Kunci jawaban sub-soal ${sq.label} (opsional)...`}
                                className="w-full min-w-0 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50/40 focus:outline-hidden focus:border-emerald-600"
                              />
                            </div>
                          ))}
                        </div>

                        {/* Answer Key & Rubric Editor */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 min-w-0">
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <label className="font-bold text-slate-800">Kunci Jawaban</label>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setLatexTarget({ itemId: item.id, field: 'answer' })}
                                  className="px-2 py-0.5 rounded bg-white border border-slate-300 font-semibold cursor-pointer"
                                >
                                  + LaTeX
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAksaraTarget({ itemId: item.id, field: 'answer' })}
                                  className="px-2 py-0.5 rounded bg-white border border-slate-300 font-semibold cursor-pointer"
                                >
                                  + Aksara
                                </button>
                                <label className="px-2 py-0.5 rounded bg-white border border-slate-300 font-semibold cursor-pointer">
                                  + Gambar Kunci
                                  <input
                                    type="file"
                                    accept="image/*"
                                    className="hidden"
                                    onChange={(e) =>
                                      handleUploadImageForItem(
                                        item.id,
                                        'answer_key',
                                        e.target.files?.[0]
                                      )
                                    }
                                  />
                                </label>
                              </div>
                            </div>
                            <AutoResizeTextarea
                              minRows={3}
                              value={item.answerKeyHtml}
                              onChange={(e) =>
                                updateItem(item.id, (prev) => ({
                                  ...prev,
                                  answerKeyHtml: e.target.value,
                                }))
                              }
                              placeholder="Tulis kunci jawaban resmi..."
                              className="w-full min-w-0 p-3 rounded-xl border border-slate-300 bg-white focus:outline-hidden focus:border-slate-900"
                            />
                          </div>

                          <div className="space-y-1.5 min-w-0">
                            <label className="font-bold text-slate-800 block">
                              Pedoman Penskoran &amp; Toleransi Jawaban
                            </label>
                            <AutoResizeTextarea
                              minRows={3}
                              value={item.scoringRubric}
                              onChange={(e) =>
                                updateItem(item.id, (prev) => ({
                                  ...prev,
                                  scoringRubric: e.target.value,
                                }))
                              }
                              placeholder="Contoh: Menyebutkan 3 poin tepat = skor penuh; kurang 1 poin = setengah skor."
                              className="w-full min-w-0 p-3 rounded-xl border border-slate-300 bg-white focus:outline-hidden focus:border-slate-900"
                            />
                          </div>
                        </div>

                        {/* Image Gallery with Delete */}
                        {item.images.length > 0 && (
                          <div className="flex flex-wrap gap-2.5 pt-1">
                            {item.images.map((img) => (
                              <div
                                key={img.id}
                                className="relative p-1.5 rounded-lg bg-white border border-slate-200"
                              >
                                <img
                                  src={img.dataUrl}
                                  alt={`Lampiran soal ${item.number}`}
                                  referrerPolicy="no-referrer"
                                  className="h-20 w-auto object-contain rounded"
                                />
                                <div className="text-[10px] text-slate-500 mt-1 text-center">
                                  {img.position === 'answer_key' ? 'Gambar Kunci' : 'Gambar Soal'}
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateItem(item.id, (prev) => ({
                                      ...prev,
                                      images: prev.images.filter((x) => x.id !== img.id),
                                    }))
                                  }
                                  className="absolute -top-1.5 -right-1.5 p-1 rounded-full bg-rose-600 text-white shadow cursor-pointer"
                                  title="Hapus gambar"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs sm:text-sm min-w-0">
                        {/* Left 7 cols: Question + Stimulus + Sub-questions */}
                        <div className="lg:col-span-7 space-y-2.5 min-w-0">
                          {stim && (
                            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                              {stim.instruksi && (
                                <div className="font-semibold italic text-slate-700">
                                  {stim.instruksi}
                                </div>
                              )}
                              {stim.judul && (
                                <div className="font-bold text-slate-900">{stim.judul}</div>
                              )}
                              {stim.gambarUrl && (
                                <img
                                  src={stim.gambarUrl}
                                  alt="Stimulus bacaan"
                                  referrerPolicy="no-referrer"
                                  className="max-h-40 rounded-lg border border-slate-200 object-contain"
                                />
                              )}
                              <div className="text-slate-700 leading-relaxed">
                                <FormattedQuestionText text={stim.teksHtml} />
                              </div>
                            </div>
                          )}

                          {/* Images before stem */}
                          {item.images
                            .filter((i) => i.position === 'before_stem')
                            .map((img) => (
                              <img
                                key={img.id}
                                src={img.dataUrl}
                                alt={`Gambar soal ${item.number}`}
                                referrerPolicy="no-referrer"
                                className="max-h-48 rounded-lg border border-slate-200 object-contain"
                              />
                            ))}

                          <div className="text-slate-900 leading-relaxed">
                            <FormattedQuestionText
                              text={item.questionHtml || '(Teks soal masih kosong)'}
                            />
                          </div>

                          {/* Images inline / after stem */}
                          {item.images
                            .filter((i) => i.position === 'inline' || i.position === 'after_stem')
                            .map((img) => (
                              <div key={img.id} className="space-y-1">
                                <img
                                  src={img.dataUrl}
                                  alt={`Gambar soal ${item.number}`}
                                  referrerPolicy="no-referrer"
                                  className="max-h-48 rounded-lg border border-slate-200 object-contain"
                                />
                                {img.warning && (
                                  <div className="text-[11px] text-amber-700">{img.warning}</div>
                                )}
                              </div>
                            ))}

                          {item.subQuestions.length > 0 && (
                            <div className="pl-4 space-y-1.5 pt-1">
                              {item.subQuestions.map((sq) => (
                                <div key={sq.id} className="flex items-start gap-2">
                                  <span className="font-semibold text-slate-800 shrink-0">
                                    {sq.label}.
                                  </span>
                                  <div className="min-w-0 flex-1 space-y-1">
                                    <FormattedQuestionText text={sq.html} />
                                    {item.images
                                      .filter(
                                        (img) =>
                                          img.position === 'sub_question' &&
                                          img.subLabel === sq.label
                                      )
                                      .map((img) => (
                                        <img
                                          key={img.id}
                                          src={img.dataUrl}
                                          alt={`Gambar sub soal ${sq.label}`}
                                          referrerPolicy="no-referrer"
                                          className="max-h-36 rounded-lg border border-slate-200 object-contain"
                                        />
                                      ))}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Right 5 cols: Answer Key & Scoring Rubric */}
                        <div className="lg:col-span-5 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs min-w-0">
                          <div className="font-bold text-slate-800">
                            Kunci Jawaban &amp; Pedoman Penskoran
                          </div>
                          {item.answerKeyHtml ? (
                            <div className="text-slate-800 leading-relaxed min-w-0">
                              <FormattedQuestionText text={item.answerKeyHtml} />
                            </div>
                          ) : (
                            <div className="text-slate-400 italic">
                              Belum ada uraian kunci jawaban induk.
                            </div>
                          )}

                          {item.subQuestions.some((sq) => sq.answerHtml) && (
                            <div className="space-y-1 pt-1 border-t border-slate-200/80 min-w-0">
                              {item.subQuestions
                                .filter((sq) => sq.answerHtml)
                                .map((sq) => (
                                  <div key={sq.id} className="flex items-start gap-1.5 min-w-0">
                                    <span className="font-bold text-slate-700 shrink-0">{sq.label}.</span>
                                    <FormattedQuestionText text={sq.answerHtml || ''} className="flex-1 min-w-0" />
                                  </div>
                                ))}
                            </div>
                          )}

                          {item.images
                            .filter((i) => i.position === 'answer_key')
                            .map((img) => (
                              <img
                                key={img.id}
                                src={img.dataUrl}
                                alt={`Kunci gambar soal ${item.number}`}
                                referrerPolicy="no-referrer"
                                className="max-h-36 rounded-lg border border-slate-200 object-contain"
                              />
                            ))}

                          {item.scoringRubric && (
                            <div className="pt-1.5 border-t border-slate-200/80 text-[11px] text-slate-600 break-words [overflow-wrap:anywhere]">
                              <span className="font-semibold text-slate-700">Rubrik: </span>
                              {item.scoringRubric}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Sticky Footer Actions */}
        <div className="px-5 py-3.5 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-600 tabular-nums">
            Total <span className="font-bold text-slate-900">{bank.items.length}</span> butir ·
            Bobot Keseluruhan:{' '}
            <span
              className={`font-bold ${
                reconciliationStats.totalScore === 100 ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {reconciliationStats.totalScore} poin
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={isSaving || bank.items.length === 0}
              onClick={handleSave}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSaving ? 'Menyimpan...' : 'Simpan ke Bank Soal'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Sub-Modals: LaTeX & Aksara Lampung */}
      <LatexBuilderModal
        isOpen={Boolean(latexTarget)}
        onClose={() => setLatexTarget(null)}
        onInsert={(latexStr) => {
          if (latexTarget) applySnippetToTarget(latexTarget, latexStr);
        }}
      />

      <AksaraLampungModal
        isOpen={Boolean(aksaraTarget)}
        onClose={() => setAksaraTarget(null)}
        onInsert={(aksHtml) => {
          if (aksaraTarget) applySnippetToTarget(aksaraTarget, aksHtml);
        }}
        targetLabel="Editor ASTS Essay"
      />
    </div>
  );
};
