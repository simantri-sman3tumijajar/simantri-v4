import {
  upsertStoreRecord,
  listStoreRecords,
  subscribeStoreRecord,
  appendUniqueToRecordField,
} from './localRealtimeStore';
import { ExamBroadcast, BroadcastPriority } from '../types';

export const ACTIVE_BROADCAST_DOC_PATH = 'active_announcement';
export const BROADCAST_COLLECTION = 'exam_broadcasts';

export const QUICK_TEMPLATES = [
  {
    id: 'tmpl-technical-handled',
    priority: 'DARURAT' as BroadcastPriority,
    title: 'Kendala Teknis Server Sedang Ditangani',
    message: 'Gangguan teknis sedang ditangani oleh Tim IT/Proktor. Mohon tetap tenang dan jangan menutup browser Anda; lembar jawaban Anda tersimpan otomatis dengan aman di perangkat.',
  },
  {
    id: 'tmpl-susulan-redirect',
    priority: 'DARURAT' as BroadcastPriority,
    title: 'Pengalihan ke Sesi Ujian Susulan Resmi',
    message: 'Peserta yang terdampak kendala teknis pada sesi ini akan diarahkan ke Sesi Susulan dan telah dicatat dalam Berita Acara Pelaksanaan (BAP). Sisa waktu ujian dan jawaban terakhir Anda telah dibekukan secara aman.',
  },
  {
    id: 'tmpl-time-compensation',
    priority: 'INFO' as BroadcastPriority,
    title: 'Kompensasi Penambahan Waktu Ujian',
    message: 'Waktu ujian telah ditambahkan 15 menit sebagai bentuk kompensasi kendala teknis/jaringan. Silakan manfaatkan waktu tambahan ini untuk memeriksa kembali lembar jawaban.',
  },
  {
    id: 'tmpl-warning-focus',
    priority: 'PERINGATAN' as BroadcastPriority,
    title: 'Peringatan Tata Tertib & Integritas Ujian',
    message: 'Perhatian kepada seluruh peserta ujian: Harap tetap fokus pada layar soal. Dilarang berpindah tab, membuka aplikasi lain, atau mengaktifkan fitur split-screen di ponsel.',
  },
  {
    id: 'tmpl-exam-10min-left',
    priority: 'INFO' as BroadcastPriority,
    title: 'Pemberitahuan Waktu Pengerjaan 10 Menit Terakhir',
    message: 'Waktu pengerjaan ujian tersisa 10 menit lagi. Harap periksa kembali nomor-nomor yang ditandai ragu-ragu dan pastikan seluruh soal telah terjawab sebelum mengumpulkan.',
  },
];

/**
 * 1. Publikasikan pengumuman / broadcast baru
 */
export async function publishExamBroadcast(
  data: Omit<ExamBroadcast, 'id' | 'createdAt' | 'isActive'> & { id?: string }
): Promise<ExamBroadcast> {
  const broadcastId = data.id || `bc-${Date.now()}`;
  const newBroadcast: ExamBroadcast = {
    ...data,
    id: broadcastId,
    createdAt: new Date().toISOString(),
    isActive: true,
    acknowledgedBy: [],
  };

  try {
    await upsertStoreRecord(BROADCAST_COLLECTION, ACTIVE_BROADCAST_DOC_PATH, newBroadcast);
    await upsertStoreRecord(BROADCAST_COLLECTION, broadcastId, newBroadcast);
  } catch (err) {
    console.warn('[CbtBroadcast] Error publishing broadcast:', err);
  }

  // Backup lokal
  try {
    localStorage.setItem('simantri_active_exam_broadcast', JSON.stringify(newBroadcast));
  } catch {}

  return newBroadcast;
}

/**
 * 2. Nonaktifkan (Unpublish) broadcast aktif
 */
export async function unpublishActiveExamBroadcast(): Promise<void> {
  try {
    await upsertStoreRecord(
      BROADCAST_COLLECTION,
      ACTIVE_BROADCAST_DOC_PATH,
      {
        isActive: false,
        unregisteredAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('[CbtBroadcast] Error unpublishing broadcast:', err);
  }

  try {
    localStorage.removeItem('simantri_active_exam_broadcast');
  } catch {}
}

/**
 * 3. Real-time Listener hemat kuota untuk layar siswa
 */
export function subscribeToActiveExamBroadcast(
  onUpdate: (broadcast: ExamBroadcast | null) => void
): () => void {
  // Check cached backup first
  try {
    const cached = localStorage.getItem('simantri_active_exam_broadcast');
    if (cached) {
      const parsed = JSON.parse(cached);
      if (parsed?.isActive) onUpdate(parsed);
    }
  } catch {}

  try {
    return subscribeStoreRecord<ExamBroadcast>(BROADCAST_COLLECTION, ACTIVE_BROADCAST_DOC_PATH, (snap) => {
      if (snap.exists && snap.data) {
        if (snap.data.isActive) {
          onUpdate(snap.data);
        } else {
          onUpdate(null);
        }
      } else {
        onUpdate(null);
      }
    });
  } catch (err) {
    console.warn('[CbtBroadcast] Failed to attach listener:', err);
    return () => {};
  }
}

/**
 * 4. Konfirmasi "Saya Mengerti / Mengkonfirmasi" oleh siswa
 */
export async function acknowledgeExamBroadcast(studentId: string): Promise<void> {
  if (!studentId) return;

  // Local storage acknowledgment record
  try {
    const key = `simantri_broadcast_ack_${studentId}`;
    localStorage.setItem(key, Date.now().toString());
  } catch {}

  try {
    await appendUniqueToRecordField(BROADCAST_COLLECTION, ACTIVE_BROADCAST_DOC_PATH, 'acknowledgedBy', studentId);
  } catch {
    // Benign if offline
  }
}

/**
 * 5. Ambil riwayat pengumuman yang pernah dikirim
 */
export async function fetchBroadcastHistory(): Promise<ExamBroadcast[]> {
  try {
    const records = await listStoreRecords<ExamBroadcast>(BROADCAST_COLLECTION);
    const list: ExamBroadcast[] = [];
    records.forEach((r) => {
      if (r.id !== ACTIVE_BROADCAST_DOC_PATH) {
        list.push({ id: r.id, ...(r.data as any) });
      }
    });
    return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (e) {
    console.warn('[CbtBroadcast] Gagal mengambil riwayat:', e);
    return [];
  }
}
