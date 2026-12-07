import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Keyboard,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Minus,
  Loader2,
  RotateCcw,
  Trash2,
  ArrowRight,
  Users,
  Search,
} from 'lucide-react';
import { Assessment, Student } from '../types';
import {
  formatScoreDisplay,
  gradePaperSequence,
  sanitizeKeyboardAnswerSequence,
} from '../utils/unifiedGradeSync';
import { parseVoiceAnswerTranscript } from '../utils/ljkMatcher';
import { AutoResizeTextarea } from './AutoResizeTextarea';

interface PaperMcqDualModePanelProps {
  activeAssessment: Assessment;
  classStudents: Student[];
  selectedStudent: Student | null;
  onSelectStudent: (studentId: string) => void;
  activeMasterKeyString: string;
  masterBobotDraft: number;
  activeStudentAnswerString: string;
  activeStudentAnswersArray: string[];
  onSetStudentAnswerString: (studentId: string, seq: string) => void;
  onSaveSingleStudentPaper: (
    student: Student,
    rawSeq: string,
    opts?: {
      statusLabel?: string;
    }
  ) => Promise<void>;
  onJumpToNextUngraded: () => void;
  showToast: (title: string, msg: string, type?: 'success' | 'info' | 'warning' | 'error') => void;
}

export const PaperMcqDualModePanel: React.FC<PaperMcqDualModePanelProps> = ({
  activeAssessment,
  classStudents,
  selectedStudent,
  onSelectStudent,
  activeMasterKeyString,
  masterBobotDraft,
  activeStudentAnswerString,
  activeStudentAnswersArray,
  onSetStudentAnswerString,
  onSaveSingleStudentPaper,
  onJumpToNextUngraded,
  showToast,
}) => {
  // Mode A–E Input & Voice Dictation States (Web Speech API id-ID)
  const [studentSearchQuery, setStudentSearchQuery] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [lastParsedLog, setLastParsedLog] = useState<string[]>([]);
  const [voiceError, setVoiceError] = useState<string>('');
  const [isSavingSingle, setIsSavingSingle] = useState(false);
  const recognitionRef = useRef<any>(null);
  const shouldKeepListeningRef = useRef<boolean>(false);
  const latestSequenceRef = useRef<string>(activeStudentAnswerString);
  latestSequenceRef.current = activeStudentAnswerString;
  const selectedStudentRef = useRef<Student | null>(selectedStudent);
  selectedStudentRef.current = selectedStudent;

  const questionCount = activeMasterKeyString.length || activeAssessment.jumlahSoal || 40;

  const speechSupported = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  }, []);

  // Cleanup speech recognition on unmount
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {}
      }
    };
  }, []);

  // Live Score Calculation (1 Benar = 2 Poin, Scale 100 / Bobot)
  const liveGraded = useMemo(() => {
    const seq = activeStudentAnswerString || activeStudentAnswersArray.map((c) => c || '-').join('');
    return gradePaperSequence(seq, activeMasterKeyString, masterBobotDraft || 100, 2);
  }, [activeStudentAnswerString, activeStudentAnswersArray, activeMasterKeyString, masterBobotDraft]);

  const activeQuestionPointer = Math.min(questionCount, activeStudentAnswerString.length + 1);
  const isSequenceComplete = activeStudentAnswerString.length >= questionCount;

  const filteredStudents = useMemo(() => {
    const q = studentSearchQuery.trim().toLowerCase();
    if (!q) return classStudents;
    return classStudents.filter((st, idx) => {
      const numStr = String(st.noUrut || idx + 1);
      return (
        (st.nama || '').toLowerCase().includes(q) ||
        (st.nisn || '').toLowerCase().includes(q) ||
        numStr === q
      );
    });
  }, [classStudents, studentSearchQuery]);

  const stopVoiceDictation = () => {
    shouldKeepListeningRef.current = false;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
    }
    setIsListening(false);
    setInterimTranscript('');
  };

  const startVoiceDictation = () => {
    if (!selectedStudent) {
      showToast('Pilih Siswa', 'Silakan pilih nama siswa terlebih dahulu sebelum mendiktekan jawaban.', 'warning');
      return;
    }
    if (!speechSupported) {
      setVoiceError('Browser ini belum mendukung Web Speech API (id-ID). Gunakan Chrome/Edge terbaru atau Ketik Cepat A–E.');
      return;
    }

    setVoiceError('');
    shouldKeepListeningRef.current = true;
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const recognition = new SpeechRec();
    recognition.lang = 'id-ID';
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event: any) => {
      let interimText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = res[0]?.transcript || '';
        if (res.isFinal) {
          const parsedTokens = parseVoiceAnswerTranscript(transcript);
          if (parsedTokens.length > 0 && selectedStudentRef.current) {
            let workingSeq = sanitizeKeyboardAnswerSequence(latestSequenceRef.current, questionCount);
            const appliedLog: string[] = [];
            for (const tok of parsedTokens) {
              if (tok === 'UNDO') {
                if (workingSeq.length > 0) {
                  workingSeq = workingSeq.slice(0, -1);
                  appliedLog.push('⌫');
                }
              } else if (workingSeq.length < questionCount) {
                workingSeq += tok;
                appliedLog.push(tok);
              }
            }
            latestSequenceRef.current = workingSeq;
            onSetStudentAnswerString(selectedStudentRef.current.id, workingSeq);
            if (appliedLog.length > 0) {
              setLastParsedLog((prev) => [...prev.slice(-14), ...appliedLog]);
            }
            if (workingSeq.length >= questionCount) {
              stopVoiceDictation();
            }
          }
        } else {
          interimText += transcript + ' ';
        }
      }
      setInterimTranscript(interimText.trim());
    };

    recognition.onerror = (ev: any) => {
      const code = ev?.error || '';
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setVoiceError('Izin mikrofon ditolak. Aktifkan akses mikrofon pada pengaturan browser.');
        stopVoiceDictation();
      } else if (code !== 'no-speech' && code !== 'aborted') {
        setVoiceError(`Gangguan input suara (${code}). Silakan coba lagi atau lanjutkan dengan Ketik Cepat A–E.`);
      }
    };

    recognition.onend = () => {
      if (shouldKeepListeningRef.current && latestSequenceRef.current.length < questionCount) {
        try {
          recognition.start();
          return;
        } catch {
          // Fall through to clean stop
        }
      }
      shouldKeepListeningRef.current = false;
      setIsListening(false);
      setInterimTranscript('');
    };

    try {
      recognition.start();
      recognitionRef.current = recognition;
      setIsListening(true);
    } catch (err: any) {
      shouldKeepListeningRef.current = false;
      setVoiceError('Gagal memulai mikrofon: ' + (err?.message || 'Perangkat audio tidak tersedia'));
    }
  };

  const handleAppendLetter = (char: string) => {
    if (!selectedStudent || activeStudentAnswerString.length >= questionCount) return;
    const nextSeq = sanitizeKeyboardAnswerSequence(activeStudentAnswerString + char, questionCount);
    onSetStudentAnswerString(selectedStudent.id, nextSeq);
  };

  const handleUndoLastChar = () => {
    if (!selectedStudent || activeStudentAnswerString.length === 0) return;
    onSetStudentAnswerString(
      selectedStudent.id,
      activeStudentAnswerString.slice(0, activeStudentAnswerString.length - 1)
    );
  };

  const handleSaveCurrentModeA = async () => {
    if (!selectedStudent) return;
    setIsSavingSingle(true);
    try {
      await onSaveSingleStudentPaper(selectedStudent, activeStudentAnswerString, {
        statusLabel: isListening
          ? 'Sudah Dikoreksi (Dikte Suara / A-E)'
          : 'Sudah Dikoreksi (Input Abjad A-E)',
      });
    } finally {
      setIsSavingSingle(false);
    }
  };

  const isTuntas = liveGraded.nilaiAkhir >= (activeAssessment.kktp || 75);

  return (
    <div className="space-y-4">
      {/* Quick Mobile Student Picker with Fast Search (syncs with left roster list) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 min-w-0">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-700 shrink-0">
          <Users className="w-4 h-4 text-indigo-600" />
          <span>Siswa Aktif:</span>
        </div>
        <div className="relative flex-1 min-w-0 w-full lg:max-w-xs">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={studentSearchQuery}
            onChange={(e) => {
              const val = e.target.value;
              setStudentSearchQuery(val);
              const q = val.trim().toLowerCase();
              if (q) {
                const firstMatch = classStudents.find((st) => (st.nama || '').toLowerCase().includes(q));
                if (firstMatch) onSelectStudent(firstMatch.id);
              }
            }}
            placeholder="Cari cepat nama / absen..."
            className="w-full min-w-0 pl-8 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
          />
        </div>
        <select
          value={selectedStudent?.id || ''}
          onChange={(e) => onSelectStudent(e.target.value)}
          className="flex-1 min-w-0 w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:outline-hidden cursor-pointer"
        >
          <option value="">-- Pilih Siswa ({filteredStudents.length}) --</option>
          {filteredStudents.map((st, i) => (
            <option key={st.id} value={st.id}>
              {st.noUrut || i + 1}. {st.nama} ({st.kelas})
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={onJumpToNextUngraded}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
        >
          <span>Siswa Berikutnya</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* INPUT ABJAD A–E (KETIK CEPAT, TOMBOL A–E, & DIKTE SUARA) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
        {/* Rapid Keyboard & Clickable A-E Pad */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-2">
              <Keyboard className="w-4 h-4 text-indigo-600" />
              <span>Input Abjad Jawaban A–E (Tanpa Spasi · Gunakan - untuk Kosong)</span>
            </label>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900 text-xs font-bold tabular-nums">
                {isSequenceComplete
                  ? `Lengkap (${questionCount}/${questionCount})`
                  : `Nomor Aktif: #${activeQuestionPointer} / ${questionCount}`}
              </span>
              <button
                type="button"
                onClick={handleUndoLastChar}
                disabled={!selectedStudent || activeStudentAnswerString.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-40 whitespace-nowrap"
                title="Hapus 1 huruf terakhir"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Undo 1</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!selectedStudent) return;
                  onSetStudentAnswerString(selectedStudent.id, '');
                  setLastParsedLog([]);
                }}
                disabled={!selectedStudent || activeStudentAnswerString.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          <AutoResizeTextarea
            minRows={1}
            value={activeStudentAnswerString}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault();
            }}
            onChange={(e) => {
              if (!selectedStudent) return;
              onSetStudentAnswerString(
                selectedStudent.id,
                sanitizeKeyboardAnswerSequence(e.target.value, questionCount)
              );
            }}
            placeholder={`Ketik ${questionCount} huruf abjad A–E tanpa spasi (misal: ABCDEACBD..., - untuk kosong)`}
            className="w-full max-w-full min-w-0 px-4 py-3 bg-white border-2 border-indigo-400 focus:border-indigo-600 rounded-xl font-mono font-extrabold text-sm sm:text-base uppercase tracking-widest text-slate-900 break-all focus:ring-4 focus:ring-indigo-500/15 focus:outline-hidden"
          />

          {/* Quick Tap Buttons A - E for Mobile & Tablet Convenience */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold text-slate-600 mr-1">
              Klik Cepat Soal #{activeQuestionPointer}:
            </span>
            {['A', 'B', 'C', 'D', 'E'].map((letter) => (
              <button
                key={letter}
                type="button"
                disabled={!selectedStudent || isSequenceComplete}
                onClick={() => handleAppendLetter(letter)}
                className="w-10 h-10 rounded-xl bg-indigo-50 hover:bg-indigo-600 text-indigo-900 hover:text-white border border-indigo-200 font-black text-sm transition-colors cursor-pointer disabled:opacity-40"
              >
                {letter}
              </button>
            ))}
            <button
              type="button"
              disabled={!selectedStudent || isSequenceComplete}
              onClick={() => handleAppendLetter('-')}
              className="px-3 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 font-bold text-xs transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
              title="Tandai soal ini kosong (-)"
            >
              Kosong (-)
            </button>
          </div>
        </div>

        {/* Optional Voice Dictation Bar for A-E */}
        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div>
              <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Mic className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                <span>Dikte Suara Abjad A–E (Opsional)</span>
              </h4>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Sebutkan huruf jawaban berurutan: <em>&quot;A, B, C, D, E, kosong...&quot;</em> untuk mengisi otomatis.
              </p>
            </div>

            <button
              type="button"
              onClick={isListening ? stopVoiceDictation : startVoiceDictation}
              disabled={!selectedStudent || isSequenceComplete}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition-colors cursor-pointer whitespace-nowrap min-h-[38px] shrink-0 ${
                isListening
                  ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-sm'
                  : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm'
              }`}
            >
              {isListening ? (
                <>
                  <MicOff className="w-4 h-4" />
                  <span>Hentikan Dikte</span>
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" />
                  <span>Mulai Dikte Suara</span>
                </>
              )}
            </button>
          </div>

          {voiceError && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{voiceError}</span>
            </div>
          )}

          {(isListening || interimTranscript || lastParsedLog.length > 0) && (
            <div className="p-3 rounded-xl bg-white border border-indigo-200 space-y-1.5 text-xs min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <span className="font-bold text-indigo-800 flex items-center gap-1.5 min-w-0">
                  {isListening ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600 shrink-0" />
                      <span>Mendengarkan... Posisi aktif: Soal #{activeQuestionPointer} dari {questionCount}</span>
                    </>
                  ) : (
                    <span>Transkrip Dikte Terakhir</span>
                  )}
                </span>
                {lastParsedLog.length > 0 && (
                  <span className="font-mono text-[11px] font-bold text-slate-700 break-words [overflow-wrap:anywhere]">
                    Masuk: {lastParsedLog.join(' ')}
                  </span>
                )}
              </div>
              {interimTranscript && (
                <div className="text-[11px] text-slate-500 italic break-words [overflow-wrap:anywhere]">
                  Terdengar: &quot;{interimTranscript}&quot;
                </div>
              )}
            </div>
          )}
        </div>

        {/* Transparent Score Breakdown (1 Benar = 2 Poin -> Scale 100) */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-emerald-800">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Benar</span>
            </div>
            <div className="text-lg font-extrabold text-emerald-900 tabular-nums mt-0.5">
              {liveGraded.jumlahBenar}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-rose-800">
              <XCircle className="w-3.5 h-3.5" />
              <span>Salah</span>
            </div>
            <div className="text-lg font-extrabold text-rose-900 tabular-nums mt-0.5">
              {liveGraded.jumlahSalah}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-600">
              <Minus className="w-3.5 h-3.5" />
              <span>Kosong / Ganda</span>
            </div>
            <div className="text-lg font-extrabold text-slate-800 tabular-nums mt-0.5">
              {liveGraded.jumlahKosong + liveGraded.jumlahGanda}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200">
            <div className="text-[11px] font-semibold text-indigo-800">Skor Mentah (×2 Poin)</div>
            <div className="text-lg font-extrabold text-indigo-950 tabular-nums mt-0.5">
              {formatScoreDisplay(liveGraded.skorMentah)} / {formatScoreDisplay(liveGraded.skorMaksimal)}
            </div>
          </div>

          <div
            className={`p-3 rounded-xl border ${
              isTuntas
                ? 'bg-emerald-600 border-emerald-700 text-white'
                : 'bg-rose-600 border-rose-700 text-white'
            }`}
          >
            <div className="text-[11px] font-semibold opacity-90">Nilai Akhir (Skala 100)</div>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className="text-xl font-black tabular-nums">
                {formatScoreDisplay(liveGraded.nilaiAkhir)}
              </span>
              <span className="text-[11px] font-bold">
                {isTuntas ? 'Tuntas' : 'Remidi'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={handleSaveCurrentModeA}
            disabled={!selectedStudent || activeStudentAnswerString.length === 0 || isSavingSingle}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-50 whitespace-nowrap min-h-[42px]"
          >
            {isSavingSingle ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CheckCircle2 className="w-4 h-4" />
            )}
            <span>Koreksi Sekarang &amp; Simpan Nilai Siswa</span>
          </button>
        </div>
      </div>
    </div>
  );
};

