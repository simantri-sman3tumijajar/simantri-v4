import { CbtStudentAnswerState, CbtSyncQueueItem } from '../types/cbtSecurity';

const DB_NAME = 'simantri_offline_cbt_db';
const DB_VERSION = 1;
const STORE_ANSWERS = 'answers';
const STORE_QUEUE = 'sync_queue';
const STORE_STATE = 'exam_state';

// Obfuscation key for local tamper resistance against basic devtools tampering
const OBFUSCATION_SALT = 'SMANTRI_CBT_SECURE_SALT_2026';

function obfuscate(text: string): string {
  try {
    let result = '';
    for (let i = 0; i < text.length; i++) {
      result += String.fromCharCode(text.charCodeAt(i) ^ OBFUSCATION_SALT.charCodeAt(i % OBFUSCATION_SALT.length));
    }
    return btoa(result);
  } catch (e) {
    return text;
  }
}

function deobfuscate(encoded: string): string {
  try {
    const raw = atob(encoded);
    let result = '';
    for (let i = 0; i < raw.length; i++) {
      result += String.fromCharCode(raw.charCodeAt(i) ^ OBFUSCATION_SALT.charCodeAt(i % OBFUSCATION_SALT.length));
    }
    return result;
  } catch (e) {
    return encoded;
  }
}

/**
 * Inisialisasi IndexedDB Database
 */
function openCbtIndexedDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB tidak didukung pada browser ini.'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (e: any) => {
      const db = e.target.result as IDBDatabase;
      if (!db.objectStoreNames.contains(STORE_ANSWERS)) {
        db.createObjectStore(STORE_ANSWERS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_STATE)) {
        db.createObjectStore(STORE_STATE, { keyPath: 'examKey' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * 1. Simpan Jawaban Siswa ke IndexedDB & Fallback LocalStorage (Instant 0ms)
 */
export async function saveAnswerOfflineFirst(
  examId: string,
  studentId: string,
  questionId: string,
  answerState: CbtStudentAnswerState
): Promise<void> {
  const answerKey = `${examId}_${studentId}_${questionId}`;
  const record = {
    key: answerKey,
    examId,
    studentId,
    questionId,
    answer: answerState,
    updatedAt: Date.now(),
  };

  // Enqueue to sync queue
  const queueItem: CbtSyncQueueItem = {
    id: `queue_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    examId,
    studentId,
    action: 'SAVE_ANSWER',
    payload: { ...answerState },
    createdAt: Date.now(),
    retryCount: 0,
  };

  // LocalStorage Obfuscated Mirror (untuk perlindungan ganda bila tab crash)
  try {
    const rawLocal = localStorage.getItem(`simantri_offline_${examId}_${studentId}`) || '{}';
    let currentMap: Record<string, any> = {};
    try {
      currentMap = JSON.parse(deobfuscate(rawLocal));
    } catch (e) {}

    currentMap[questionId] = answerState;
    localStorage.setItem(`simantri_offline_${examId}_${studentId}`, obfuscate(JSON.stringify(currentMap)));
  } catch (e) {
    console.warn('[OfflineStorage] LocalStorage mirror error:', e);
  }

  // Tulis ke IndexedDB
  try {
    const db = await openCbtIndexedDB();
    const tx = db.transaction([STORE_ANSWERS, STORE_QUEUE], 'readwrite');
    tx.objectStore(STORE_ANSWERS).put(record);
    tx.objectStore(STORE_QUEUE).put(queueItem);
  } catch (e) {
    console.warn('[OfflineStorage] IndexedDB write fallback:', e);
  }
}

/**
 * 2. Muat Semua Jawaban Tersimpan dari Penyimpanan Lokal
 */
export async function loadAllSavedAnswers(
  examId: string,
  studentId: string
): Promise<Record<string, CbtStudentAnswerState>> {
  const result: Record<string, CbtStudentAnswerState> = {};

  // Coba muat dari IndexedDB terlebih dahulu
  try {
    const db = await openCbtIndexedDB();
    const tx = db.transaction(STORE_ANSWERS, 'readonly');
    const store = tx.objectStore(STORE_ANSWERS);
    const records = await new Promise<any[]>((resolve) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });

    for (const rec of records) {
      if (rec.examId === examId && rec.studentId === studentId) {
        result[rec.questionId] = rec.answer;
      }
    }
  } catch (e) {
    console.warn('[OfflineStorage] IndexedDB read failed, trying LocalStorage:', e);
  }

  // Lengkapi dengan mirror LocalStorage jika ada yang tertinggal
  try {
    const rawLocal = localStorage.getItem(`simantri_offline_${examId}_${studentId}`);
    if (rawLocal) {
      const parsed = JSON.parse(deobfuscate(rawLocal));
      Object.assign(result, parsed);
    }
  } catch (e) {}

  return result;
}

/**
 * 3. Simpan State Resume Ujian (Waktu tersisa, Soal aktif, Status Kunci)
 */
export interface CbtResumeSnapshot {
  examId: string;
  studentId: string;
  currentQuestionIndex: number;
  remainingSeconds: number;
  isLocked: boolean;
  lockReason: string;
  strikeCount: number;
  lastActiveTimestamp: number;
}

export function saveExamResumeState(snapshot: CbtResumeSnapshot): void {
  try {
    const key = `simantri_resume_${snapshot.examId}_${snapshot.studentId}`;
    localStorage.setItem(key, JSON.stringify(snapshot));
  } catch (e) {}
}

export function loadExamResumeState(examId: string, studentId: string): CbtResumeSnapshot | null {
  try {
    const key = `simantri_resume_${examId}_${studentId}`;
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return null;
}

/**
 * 4. Pembersih Sinkronisasi Antrean (Flush Sync Queue saat Online)
 */
export async function drainSyncQueue(
  onSendItem: (item: CbtSyncQueueItem) => Promise<boolean>
): Promise<{ processed: number; remaining: number }> {
  try {
    const db = await openCbtIndexedDB();
    const tx = db.transaction(STORE_QUEUE, 'readonly');
    const store = tx.objectStore(STORE_QUEUE);
    const queueItems: CbtSyncQueueItem[] = await new Promise((resolve) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });

    let processed = 0;
    for (const item of queueItems) {
      const success = await onSendItem(item);
      if (success) {
        // Hapus item dari antrean
        const delTx = db.transaction(STORE_QUEUE, 'readwrite');
        delTx.objectStore(STORE_QUEUE).delete(item.id);
        processed++;
      }
    }

    return { processed, remaining: queueItems.length - processed };
  } catch (e) {
    return { processed: 0, remaining: 0 };
  }
}
