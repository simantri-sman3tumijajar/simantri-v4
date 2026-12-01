import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Keyboard,
  Camera,
  Upload,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Minus,
  Loader2,
  RotateCcw,
  Sparkles,
  ScanEye,
  Trash2,
  ArrowRight,
  Users,
  Smartphone,
  QrCode,
  Wifi,
  Zap,
  Search,
} from 'lucide-react';
import { WebRtcStatus, ScannerChannelStates } from '../utils/webrtcManager';
import { Assessment, Student } from '../types';
import {
  formatScoreDisplay,
  gradePaperSequence,
  sanitizeKeyboardAnswerSequence,
} from '../utils/unifiedGradeSync';
import { optimizeLjkForOmr } from '../utils/imageCompressor';
import { matchStudentName, parseVoiceAnswerTranscript } from '../utils/ljkMatcher';
import {
  LjkAnswerValue,
  LjkScanPayload,
  LjkVerificationModal,
} from './LjkVerificationModal';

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
      ljkScanMeta?: any;
      scannedImage?: string;
    }
  ) => Promise<void>;
  onJumpToNextUngraded: () => void;
  showToast: (title: string, msg: string, type?: 'success' | 'info' | 'warning' | 'error') => void;
  mobileScannerStatus: WebRtcStatus;
  mobileScannerChannels: ScannerChannelStates;
  onOpenWebrtcModal: () => void;
  incomingWebrtcLjkBatch: { id: number; images: string[] } | null;
  onConsumeWebrtcLjkBatch: () => void;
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
  mobileScannerStatus,
  mobileScannerChannels,
  onOpenWebrtcModal,
  incomingWebrtcLjkBatch,
  onConsumeWebrtcLjkBatch,
}) => {
  const [activeTab, setActiveTab] = useState<'voice-keyboard' | 'ljk-scanner'>('voice-keyboard');

  // Mode A: Voice Dictation States (Web Speech API id-ID)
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

  // Mode B: LJK AI Vision Scanner States
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [isScanningQueue, setIsScanningQueue] = useState(false);
  const [scanQueueProgress, setScanQueueProgress] = useState<{ current: number; total: number }>({
    current: 0,
    total: 0,
  });
  const [scannedQueue, setScannedQueue] = useState<LjkScanPayload[]>([]);
  const [activeScanIndex, setActiveScanIndex] = useState(0);
  const [isVerificationModalOpen, setIsVerificationModalOpen] = useState(false);
  const [isSavingLjk, setIsSavingLjk] = useState(false);
  const [autoScanWebrtcLjk, setAutoScanWebrtcLjk] = useState(true);
  const [pendingWebrtcImages, setPendingWebrtcImages] = useState<string[]>([]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const batchFileInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);
  const isScanningQueueRef = useRef(false);
  isScanningQueueRef.current = isScanningQueue;
  const processLjkRef = useRef<(inputs: Array<File | string>) => Promise<void>>(async () => {});

  const questionCount = activeMasterKeyString.length || activeAssessment.jumlahSoal || 40;

  const speechSupported = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  }, []);

  // Cleanup camera stream & speech recognition on unmount
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {}
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((tr) => tr.stop());
      }
    };
  }, []);

  // Stop voice recognition if switching tabs away
  useEffect(() => {
    if (activeTab !== 'voice-keyboard' && isListening) {
      stopVoiceDictation();
    }
    if (activeTab !== 'ljk-scanner' && isCameraOpen) {
      stopLiveCamera();
    }
  }, [activeTab]);

  // Live Score Calculation (1 Benar = 2 Poin, Scale 100)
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
      setVoiceError('Browser ini belum mendukung Web Speech API (id-ID). Gunakan Chrome/Edge/Safari terbaru atau gunakan Ketik Cepat.');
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
        setVoiceError(`Gangguan input suara (${code}). Silakan coba lagi atau lanjutkan dengan Ketik Cepat.`);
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
          ? 'Sudah Dikoreksi (Dikte Suara / Kertas)'
          : 'Sudah Dikoreksi (Ketik Cepat / Kertas)',
      });
    } finally {
      setIsSavingSingle(false);
    }
  };

  // --- Mode B: Live Camera & Batch LJK AI Vision ---
  const stopLiveCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraOpen(false);
  };

  const startLiveCamera = async () => {
    setCameraError('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Kamera langsung tidak tersedia pada browser ini. Gunakan tombol Kamera HP / Upload Galeri di bawah.');
      nativeCameraInputRef.current?.click();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setIsCameraOpen(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });
    } catch (err: any) {
      setCameraError(
        'Akses kamera langsung tidak diizinkan (' +
          (err?.message || 'Permission denied') +
          '). Gunakan tombol Foto Kamera Native atau Upload Galeri.'
      );
    }
  };

  const processLjkImagesBatch = async (inputs: Array<File | string>) => {
    if (inputs.length === 0) return;
    setIsScanningQueue(true);
    setScanQueueProgress({ current: 0, total: inputs.length });

    const newPayloads: LjkScanPayload[] = [];
    let failedCount = 0;
    let lastErrMsg = '';

    for (let i = 0; i < inputs.length; i++) {
      setScanQueueProgress({ current: i + 1, total: inputs.length });
      try {
        const optimizedDataUrl = await optimizeLjkForOmr(inputs[i]);
        if (!optimizedDataUrl) {
          failedCount++;
          lastErrMsg = 'Gagal membaca file gambar.';
          continue;
        }

        const res = await fetch('/api/gemini/scan-ljk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: optimizedDataUrl,
            mimeType: 'image/jpeg',
            questionCount,
          }),
        });

        const json = await res.json();
        if (!res.ok || !json.success || !json.data) {
          failedCount++;
          lastErrMsg = json?.message || `Server merespons status ${res.status}`;
          continue;
        }

        const data = json.data;
        const matchResult = matchStudentName(
          data.nama_terbaca_mentah || '',
          data.nomor_peserta || '',
          classStudents
        );

        const payload: LjkScanPayload = {
          id: `ljk-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          imageDataUrl: optimizedDataUrl,
          usedModel: json.usedModel,
          nama_terbaca_mentah: data.nama_terbaca_mentah || '',
          nomor_peserta: data.nomor_peserta || '',
          tanggal_lahir: data.tanggal_lahir || '',
          program_studi: data.program_studi || 'KOSONG',
          kode_soal: data.kode_soal || 'KOSONG',
          jawaban: data.jawaban || {},
          nomor_meragukan: Array.isArray(data.nomor_meragukan) ? data.nomor_meragukan : [],
          catatan_kualitas_gambar: data.catatan_kualitas_gambar || '',
          matchResult,
          selectedStudentId:
            matchResult.bestMatch?.id || selectedStudent?.id || classStudents[0]?.id || '',
        };
        newPayloads.push(payload);
      } catch (err: any) {
        failedCount++;
        lastErrMsg = err?.message || 'Koneksi ke AI Vision terputus.';
      }
    }

    setIsScanningQueue(false);

    if (newPayloads.length > 0) {
      setScannedQueue(newPayloads);
      setActiveScanIndex(0);
      setIsVerificationModalOpen(true);
      if (newPayloads[0].selectedStudentId) {
        onSelectStudent(newPayloads[0].selectedStudentId);
      }
      if (failedCount > 0) {
        showToast(
          'Sebagian LJK Berhasil Dipindai',
          `${newPayloads.length} LJK siap diverifikasi, ${failedCount} lembar gagal (${lastErrMsg}).`,
          'warning'
        );
      } else {
        showToast(
          'Scan LJK AI Vision Selesai',
          `${newPayloads.length} lembar LJK selesai dibaca. Silakan cek cepat & simpan.`,
          'success'
        );
      }
    } else {
      showToast(
        'Gagal Memindai LJK',
        lastErrMsg || 'Tidak ada lembar LJK yang berhasil dibaca AI Vision.',
        'error'
      );
    }
  };
  processLjkRef.current = processLjkImagesBatch;

  // Receive real-time WebRTC HP photos routed from MassGradingView
  useEffect(() => {
    if (!incomingWebrtcLjkBatch || incomingWebrtcLjkBatch.images.length === 0) return;
    const imgs = [...incomingWebrtcLjkBatch.images];
    onConsumeWebrtcLjkBatch();
    setActiveTab('ljk-scanner');

    if (autoScanWebrtcLjk && !isScanningQueueRef.current) {
      processLjkRef.current(imgs);
    } else {
      setPendingWebrtcImages((prev) => [...prev, ...imgs]);
    }
  }, [incomingWebrtcLjkBatch, autoScanWebrtcLjk, onConsumeWebrtcLjkBatch]);

  const handleCaptureFromLiveCamera = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      showToast('Kamera Belum Siap', 'Tunggu hingga pratinjau kamera muncul penuh lalu coba lagi.', 'warning');
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const capturedDataUrl = canvas.toDataURL('image/jpeg', 0.92);
    stopLiveCamera();
    await processLjkImagesBatch([capturedDataUrl]);
  };

  const handleUpdateLjkAnswer = (scanId: string, nomor: number, value: LjkAnswerValue) => {
    setScannedQueue((prev) =>
      prev.map((item) => {
        if (item.id !== scanId) return item;
        return {
          ...item,
          jawaban: {
            ...item.jawaban,
            [String(nomor)]: value,
          },
          nomor_meragukan: item.nomor_meragukan.filter((n) => n !== nomor),
        };
      })
    );
  };

  const handleChangeLjkStudent = (scanId: string, studentId: string) => {
    setScannedQueue((prev) =>
      prev.map((item) => (item.id === scanId ? { ...item, selectedStudentId: studentId } : item))
    );
  };

  const handleSaveAndNextLjk = async (scanId: string, continueNext: boolean) => {
    const targetScan = scannedQueue.find((s) => s.id === scanId);
    if (!targetScan) return;

    const targetStudent = classStudents.find((s) => s.id === targetScan.selectedStudentId);
    if (!targetStudent) {
      showToast('Pilih Siswa', 'Pilih nama siswa yang sesuai terlebih dahulu.', 'warning');
      return;
    }

    const seq = Array.from({ length: questionCount }, (_, idx) => {
      const val = targetScan.jawaban[String(idx + 1)] || 'KOSONG';
      if (val === 'GANDA') return 'G';
      if (val === 'KOSONG') return '-';
      return val;
    }).join('');

    setIsSavingLjk(true);
    try {
      onSetStudentAnswerString(targetStudent.id, seq);
      onSelectStudent(targetStudent.id);

      await onSaveSingleStudentPaper(targetStudent, seq, {
        statusLabel: 'Sudah Dikoreksi (Scanner LJK AI Vision)',
        ljkScanMeta: {
          namaTerbacaMentah: targetScan.nama_terbaca_mentah,
          nomorPeserta: targetScan.nomor_peserta,
          tanggalLahir: targetScan.tanggal_lahir,
          programStudi: targetScan.program_studi,
          kodeSoal: targetScan.kode_soal,
          similarityPercent: targetScan.matchResult.similarity,
          nomorMeragukan: targetScan.nomor_meragukan,
          catatanKualitasGambar: targetScan.catatan_kualitas_gambar,
        },
        scannedImage: targetScan.imageDataUrl,
      });

      const hasNextQueued = activeScanIndex < scannedQueue.length - 1;
      if (continueNext && hasNextQueued) {
        const nextIdx = activeScanIndex + 1;
        setActiveScanIndex(nextIdx);
        if (scannedQueue[nextIdx]?.selectedStudentId) {
          onSelectStudent(scannedQueue[nextIdx].selectedStudentId);
        }
      } else {
        setIsVerificationModalOpen(false);
        if (continueNext) {
          onJumpToNextUngraded();
          setActiveTab('ljk-scanner');
          if (mobileScannerStatus === 'connected') {
            showToast(
              'Siap Scan LJK Berikutnya via HP',
              'Nilai tersimpan. Silakan langsung potret LJK siswa berikutnya dari kamera HP WebRTC.',
              'info'
            );
          } else {
            await startLiveCamera();
          }
        }
      }
    } finally {
      setIsSavingLjk(false);
    }
  };

  const activeScan = scannedQueue[activeScanIndex] || null;
  const isTuntas = liveGraded.nilaiAkhir >= (activeAssessment.kktp || 75);

  return (
    <div className="space-y-4">
      {/* Dual-Mode Segmented Tab Selector */}
      <div className="bg-slate-100 p-1.5 rounded-2xl border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => setActiveTab('voice-keyboard')}
          className={`flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-colors cursor-pointer min-h-[42px] whitespace-nowrap ${
            activeTab === 'voice-keyboard'
              ? 'bg-white text-indigo-700 shadow-xs border border-indigo-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Mic className="w-4 h-4 shrink-0" />
          <span>Mode A: Dikte Suara &amp; Ketik Cepat</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('ljk-scanner')}
          className={`flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-colors cursor-pointer min-h-[42px] whitespace-nowrap ${
            activeTab === 'ljk-scanner'
              ? 'bg-white text-indigo-700 shadow-xs border border-indigo-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <ScanEye className="w-4 h-4 shrink-0" />
          <span>Mode B: Scanner LJK AI Vision (OMR)</span>
        </button>
      </div>

      {/* Quick Mobile Student Picker with Fast Search (syncs with left roster list) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-700 shrink-0">
          <Users className="w-4 h-4 text-indigo-600" />
          <span>Siswa Aktif:</span>
        </div>
        <div className="relative flex-1 max-w-xs">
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
            className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
          />
        </div>
        <select
          value={selectedStudent?.id || ''}
          onChange={(e) => onSelectStudent(e.target.value)}
          className="flex-1 px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:outline-hidden cursor-pointer"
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
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer whitespace-nowrap"
        >
          <span>Siswa Berikutnya</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* MODE A: VOICE DICTATION & RAPID KEYBOARD */}
      {activeTab === 'voice-keyboard' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
          {/* Voice Dictation Bar */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Mic className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span>Input Suara Bahasa Indonesia (Web Speech API id-ID)</span>
                </h4>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Sebutkan huruf berurutan: <em>&quot;A, B, C, D, E, kosong, C...&quot;</em>. Kata pengisi seperti &quot;nomor satu&quot; / &quot;jawabannya&quot; difilter otomatis.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={isListening ? stopVoiceDictation : startVoiceDictation}
                  disabled={!selectedStudent || isSequenceComplete}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold transition-colors cursor-pointer whitespace-nowrap min-h-[40px] ${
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

                <button
                  type="button"
                  onClick={handleUndoLastChar}
                  disabled={!selectedStudent || activeStudentAnswerString.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  title="Hapus 1 huruf jawaban terakhir"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Undo 1</span>
                </button>
              </div>
            </div>

            {voiceError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{voiceError}</span>
              </div>
            )}

            {(isListening || interimTranscript || lastParsedLog.length > 0) && (
              <div className="p-3 rounded-xl bg-white border border-indigo-200 space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-indigo-800 flex items-center gap-1.5">
                    {isListening ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                        <span>Mendengarkan... Posisi aktif: Soal #{activeQuestionPointer} dari {questionCount}</span>
                      </>
                    ) : (
                      <span>Transkrip Dikte Terakhir</span>
                    )}
                  </span>
                  {lastParsedLog.length > 0 && (
                    <span className="font-mono text-[11px] font-bold text-slate-700">
                      Masuk: {lastParsedLog.join(' ')}
                    </span>
                  )}
                </div>
                {interimTranscript && (
                  <div className="text-[11px] text-slate-500 italic">
                    Terdengar: &quot;{interimTranscript}&quot;
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Rapid Keyboard Input */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-900 flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-indigo-600" />
                <span>Input Ketik Cepat (Tanpa Spasi · Gunakan - atau 0 untuk Kosong)</span>
              </label>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900 text-xs font-bold tabular-nums">
                  {isSequenceComplete
                    ? `Lengkap (${questionCount}/${questionCount})`
                    : `Nomor Aktif: #${activeQuestionPointer} / ${questionCount}`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (!selectedStudent) return;
                    onSetStudentAnswerString(selectedStudent.id, '');
                    setLastParsedLog([]);
                  }}
                  disabled={!selectedStudent || activeStudentAnswerString.length === 0}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              </div>
            </div>

            <input
              type="text"
              value={activeStudentAnswerString}
              onChange={(e) => {
                if (!selectedStudent) return;
                onSetStudentAnswerString(
                  selectedStudent.id,
                  sanitizeKeyboardAnswerSequence(e.target.value, questionCount)
                );
              }}
              placeholder={`Ketik ${questionCount} huruf jawaban tanpa spasi (misal: ABCDEACBD..., - atau 0 untuk kosong)`}
              className="w-full px-4 py-3 bg-white border-2 border-indigo-400 focus:border-indigo-600 rounded-xl font-mono font-extrabold text-sm sm:text-base uppercase tracking-widest text-slate-900 focus:ring-4 focus:ring-indigo-500/15 focus:outline-hidden"
            />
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
      )}

      {/* MODE B: SCANNER LJK AI VISION (OMR DIGITAL) */}
      {activeTab === 'ljk-scanner' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h4 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-2">
                <ScanEye className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>Scanner LJK AI Vision (OMR Ujian Nasional Digital)</span>
              </h4>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Otomatis membaca Nama (22 kolom + tulisan tangan), Nomor Peserta, dan Grid 5 kolom ({questionCount} soal aktif). Bagian Mata Pelajaran diabaikan sesuai sesi aktif.
              </p>
            </div>
            <span className="text-xs font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 px-3 py-1 rounded-lg whitespace-nowrap self-start sm:self-auto">
              Target: {questionCount} Soal (×2 Poin)
            </span>
          </div>

          {/* WebRTC HP-to-Laptop Photo Bridge (Sarana Upload Foto Real-Time) */}
          <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50 border border-indigo-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <div
                  className={`p-2 rounded-xl border shrink-0 ${
                    mobileScannerStatus === 'connected'
                      ? 'bg-emerald-100 border-emerald-300 text-emerald-700'
                      : 'bg-indigo-100 border-indigo-200 text-indigo-700'
                  }`}
                >
                  <Smartphone className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-extrabold text-slate-900">
                      Upload Foto LJK via WebRTC (Kamera HP ke Laptop)
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                        mobileScannerStatus === 'connected'
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          : mobileScannerStatus === 'listening'
                          ? 'bg-amber-100 text-amber-800 border-amber-300'
                          : 'bg-slate-200 text-slate-700 border-slate-300'
                      }`}
                    >
                      {mobileScannerStatus === 'connected'
                        ? 'HP Terhubung'
                        : mobileScannerStatus === 'listening'
                        ? 'Siap Scan QR'
                        : 'Belum Terhubung'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    {mobileScannerStatus === 'connected'
                      ? `Jalur aktif: ${
                          [
                            mobileScannerChannels.webrtc && 'WebRTC P2P',
                            mobileScannerChannels.api && 'Relay API',
                            mobileScannerChannels.localBus && 'Cloud Real-Time',
                          ]
                            .filter(Boolean)
                            .join(' • ') || 'Tersambung'
                        }. Foto dari HP otomatis masuk ke AI Vision OMR.`
                      : 'Scan QR Code sekali dari HP iPhone/Android untuk jepret & kirim banyak LJK langsung lewat WebRTC.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setAutoScanWebrtcLjk((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold border cursor-pointer whitespace-nowrap min-h-[38px] ${
                    autoScanWebrtcLjk
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                      : 'bg-white border-slate-300 text-slate-600'
                  }`}
                  title="Otomatis jalankan AI Vision OMR begitu foto LJK diterima via WebRTC"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{autoScanWebrtcLjk ? 'Auto-Pindai WebRTC: ON' : 'Auto-Pindai: Manual'}</span>
                </button>

                <button
                  type="button"
                  onClick={onOpenWebrtcModal}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer whitespace-nowrap min-h-[38px] shadow-xs transition-colors ${
                    mobileScannerStatus === 'connected'
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                  }`}
                >
                  {mobileScannerStatus === 'connected' ? (
                    <>
                      <Wifi className="w-3.5 h-3.5" />
                      <span>Panel WebRTC HP (Terhubung)</span>
                    </>
                  ) : (
                    <>
                      <QrCode className="w-3.5 h-3.5" />
                      <span>Hubungkan Kamera HP (WebRTC QR)</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {pendingWebrtcImages.length > 0 && (
              <div className="pt-2.5 border-t border-indigo-200/70 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-indigo-900">
                  {pendingWebrtcImages.length} foto LJK diterima via WebRTC siap dipindai AI Vision.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingWebrtcImages([])}
                    disabled={isScanningQueue}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    Kosongkan
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const batch = [...pendingWebrtcImages];
                      setPendingWebrtcImages([]);
                      processLjkImagesBatch(batch);
                    }}
                    disabled={isScanningQueue}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                  >
                    <ScanEye className="w-3.5 h-3.5" />
                    <span>Pindai {pendingWebrtcImages.length} Foto WebRTC</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Action Buttons: Live Camera, Native Camera, Batch Gallery */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={isCameraOpen ? stopLiveCamera : startLiveCamera}
              disabled={isScanningQueue}
              className={`inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-xs font-extrabold cursor-pointer min-h-[44px] whitespace-nowrap transition-colors ${
                isCameraOpen
                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                  : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm'
              }`}
            >
              <Camera className="w-4 h-4 shrink-0" />
              <span>{isCameraOpen ? 'Tutup Kamera Langsung' : 'Ambil Foto dari Kamera'}</span>
            </button>

            <button
              type="button"
              onClick={() => nativeCameraInputRef.current?.click()}
              disabled={isScanningQueue}
              className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-bold cursor-pointer min-h-[44px] whitespace-nowrap"
            >
              <Camera className="w-4 h-4 text-indigo-600 shrink-0" />
              <span>Kamera HP Native</span>
            </button>

            <button
              type="button"
              onClick={() => batchFileInputRef.current?.click()}
              disabled={isScanningQueue}
              className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-extrabold cursor-pointer min-h-[44px] whitespace-nowrap"
            >
              <Upload className="w-4 h-4 text-indigo-600 shrink-0" />
              <span>Upload Galeri (Tunggal / Batch)</span>
            </button>

            <input
              ref={nativeCameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const files = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = '';
                if (files.length > 0) processLjkImagesBatch(files);
              }}
            />

            <input
              ref={batchFileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = '';
                if (files.length > 0) processLjkImagesBatch(files);
              }}
            />
          </div>

          {cameraError && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>{cameraError}</span>
            </div>
          )}

          {/* Live Camera Viewfinder with Rectangular OMR 4-Corner Alignment Overlay */}
          {isCameraOpen && (
            <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-800">
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full max-h-[460px] object-contain mx-auto block"
              />

              {/* OMR Rectangular Guide Overlay */}
              <div className="absolute inset-0 pointer-events-none flex items-center justify-center p-4 sm:p-8">
                <div className="relative w-full max-w-md aspect-[3/4] border-2 border-dashed border-emerald-400/90 rounded-lg shadow-[0_0_0_9999px_rgba(2,6,23,0.45)]">
                  {/* 4 Outer Black-Circle Alignment Markers */}
                  <span className="absolute -top-2.5 -left-2.5 w-5 h-5 rounded-full border-2 border-emerald-400 bg-slate-950/80" />
                  <span className="absolute -top-2.5 -right-2.5 w-5 h-5 rounded-full border-2 border-emerald-400 bg-slate-950/80" />
                  <span className="absolute -bottom-2.5 -left-2.5 w-5 h-5 rounded-full border-2 border-emerald-400 bg-slate-950/80" />
                  <span className="absolute -bottom-2.5 -right-2.5 w-5 h-5 rounded-full border-2 border-emerald-400 bg-slate-950/80" />

                  <div className="absolute top-2 inset-x-3 flex justify-between text-[10px] font-bold text-emerald-200 bg-slate-950/75 px-2 py-1 rounded">
                    <span>Sejajarkan 4 Bulatan Sudut LJK</span>
                    <span>Tegak Lurus</span>
                  </div>

                  {/* Subtle Guide Zones: Nama (Top Left) + Grid Jawaban (Bottom) */}
                  <div className="absolute top-10 left-3 right-[42%] h-[28%] border border-sky-300/60 rounded bg-sky-500/5" />
                  <div className="absolute top-10 right-3 w-[36%] h-[28%] border border-amber-300/60 rounded bg-amber-500/5" />
                  <div className="absolute bottom-3 inset-x-3 h-[44%] border border-emerald-300/60 rounded bg-emerald-500/5" />
                </div>
              </div>

              <div className="p-3 bg-slate-900/95 flex items-center justify-center gap-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={handleCaptureFromLiveCamera}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold shadow-lg cursor-pointer whitespace-nowrap"
                >
                  <Camera className="w-4 h-4" />
                  <span>Jepret &amp; Pindai LJK Sekarang</span>
                </button>
              </div>
            </div>
          )}

          {/* Scanning Progress State */}
          {isScanningQueue && (
            <div className="p-5 rounded-2xl bg-indigo-50 border border-indigo-200 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Loader2 className="w-6 h-6 text-indigo-600 animate-spin shrink-0" />
                <div>
                  <div className="text-xs sm:text-sm font-bold text-indigo-950">
                    Memindai LJK dengan AI Vision OMR ({scanQueueProgress.current} / {scanQueueProgress.total})...
                  </div>
                  <div className="text-[11px] text-indigo-700 mt-0.5">
                    Mengoptimasi kontras pensil 2B (±1600px), membaca nama 22 kolom, nomor peserta, dan grid 5 kolom jawaban.
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Quick Reopen Button if scanned queue exists */}
          {!isScanningQueue && scannedQueue.length > 0 && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-emerald-950 font-semibold">
                <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  Terdapat <strong>{scannedQueue.length} lembar LJK</strong> hasil scan terakhir yang siap diverifikasi.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsVerificationModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <ScanEye className="w-3.5 h-3.5" />
                <span>Buka Panel Verifikasi LJK</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* LJK Verification Modal */}
      <LjkVerificationModal
        isOpen={isVerificationModalOpen}
        scan={activeScan}
        queueIndex={activeScanIndex}
        queueTotal={scannedQueue.length}
        classStudents={classStudents}
        masterKeyString={activeMasterKeyString}
        questionCount={questionCount}
        bobotMaksimal={masterBobotDraft || 100}
        kktp={activeAssessment.kktp || 75}
        isSaving={isSavingLjk}
        onUpdateAnswer={handleUpdateLjkAnswer}
        onChangeStudent={handleChangeLjkStudent}
        onNavigateQueue={(dir) => {
          const nextIdx =
            dir === 'prev'
              ? Math.max(0, activeScanIndex - 1)
              : Math.min(scannedQueue.length - 1, activeScanIndex + 1);
          setActiveScanIndex(nextIdx);
          if (scannedQueue[nextIdx]?.selectedStudentId) {
            onSelectStudent(scannedQueue[nextIdx].selectedStudentId);
          }
        }}
        onSaveAndNext={handleSaveAndNextLjk}
        onClose={() => setIsVerificationModalOpen(false)}
      />
    </div>
  );
};
