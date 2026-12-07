import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useApp } from '../context/AppContext';
import { useLanguage } from '../context/LanguageContext';
import { useAutosave } from '../context/AutosaveContext';
import { TeacherFeedback } from '../types';
import {
  MessageSquarePlus,
  Send,
  Star,
  CheckCircle2,
  Clock,
  HeartHandshake,
  Lightbulb,
  User,
  Calendar,
  ArrowRight,
  BellRing,
  ShieldCheck,
  History,
} from 'lucide-react';
import { formatMataPelajaran } from '../utils/subjectNormalization';
import { AutoResizeTextarea } from './AutoResizeTextarea';

const CATEGORIES: TeacherFeedback['kategori'][] = [
  'Saran Pengembangan',
  'Saran Fitur',
  'Kritik / Laporan Kendala',
  'AI Vision & Koreksi',
  'Format Raport',
  'Bank Soal',
  'Kemudahan Penggunaan',
  'Testimoni Penggunaan',
  'Apresiasi',
  'Lainnya',
];

interface TeacherFeedbackViewProps {
  initialTab?: 'form' | 'riwayat';
}

export const TeacherFeedbackView: React.FC<TeacherFeedbackViewProps> = ({ initialTab = 'form' }) => {
  const { state, currentUser, saveFeedback, showToast, setCurrentView } = useApp();
  const { t } = useLanguage();
  const { saveDraft, getDraft, removeDraft } = useAutosave();

  const [activeTab, setActiveTab] = useState<'form' | 'riwayat'>(initialTab);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Baru' | 'Ditinjau' | 'Ditindaklanjuti'>('ALL');
  const [judul, setJudul] = useState('');
  const [kategori, setKategori] = useState<TeacherFeedback['kategori']>('Saran Pengembangan');
  const [pesan, setPesan] = useState('');
  const [rating, setRating] = useState<number>(5);
  const [hoverRating, setHoverRating] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const historySectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setActiveTab(initialTab);
    if (initialTab === 'riwayat' && historySectionRef.current) {
      historySectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [initialTab]);

  // Restore draft on mount if exists
  useEffect(() => {
    const draft = getDraft<{ judul: string; kategori: TeacherFeedback['kategori']; pesan: string; rating: number }>('feedback_draft');
    if (draft) {
      if (draft.judul) setJudul(draft.judul);
      if (draft.kategori) setKategori(draft.kategori);
      if (draft.pesan) setPesan(draft.pesan);
      if (draft.rating) setRating(draft.rating);
    }
  }, [getDraft]);

  // Autosave draft as teacher types
  useEffect(() => {
    if (judul.trim() || pesan.trim()) {
      saveDraft('feedback_draft', 'Draf Aspirasi Guru', {
        judul,
        kategori,
        pesan,
        rating,
      });
    }
  }, [judul, kategori, pesan, rating, saveDraft]);

  const liveUser = useMemo(() => {
    if (!currentUser) return null;
    return state?.teachers?.find((tch) => tch.id === currentUser.id) || currentUser;
  }, [state?.teachers, currentUser]);

  const resolvedSenderRole = useMemo(() => {
    if (!liveUser) return 'Guru / Pendidik';
    const badges: string[] = [];
    if (liveUser.role === 'kepala_sekolah' || liveUser.isKepalaSekolah) badges.push('Kepala Sekolah');
    if (liveUser.role === 'operator' || liveUser.isOperator) badges.push('Operator Sekolah');
    if (liveUser.isGuruBK || liveUser.roles?.includes('guru_bk') || liveUser.roles?.includes('bk')) badges.push('Guru BK');
    if (liveUser.isWaliKelas || liveUser.roles?.includes('wali_kelas') || liveUser.waliKelasName) badges.push('Wali Kelas');
    if (liveUser.isKoordinatorLitnum) badges.push('Koordinator LitNum');
    if (liveUser.isTimKesiswaan || liveUser.roles?.includes('kesiswaan')) badges.push('Tim Kesiswaan');
    if (liveUser.isGuruMapel || liveUser.role === 'guru' || badges.length === 0) badges.push('Guru Mata Pelajaran');
    return Array.from(new Set(badges)).join(' • ');
  }, [liveUser]);

  // Filter feedbacks submitted by this teacher
  const myFeedbacks = useMemo(() => {
    if (!currentUser) return [];
    return (state.feedbacks || [])
      .filter((f) => f.teacherId === currentUser.id || (f.teacherName === currentUser.nama && !f.teacherId))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [state.feedbacks, currentUser]);

  const statusCounts = useMemo(() => {
    return {
      ALL: myFeedbacks.length,
      Baru: myFeedbacks.filter((f) => f.status === 'Baru').length,
      Ditinjau: myFeedbacks.filter((f) => f.status === 'Ditinjau').length,
      Ditindaklanjuti: myFeedbacks.filter((f) => f.status === 'Ditindaklanjuti').length,
    };
  }, [myFeedbacks]);

  const filteredFeedbacks = useMemo(() => {
    if (statusFilter === 'ALL') return myFeedbacks;
    return myFeedbacks.filter((f) => f.status === statusFilter);
  }, [myFeedbacks, statusFilter]);

  if (!currentUser) return null;

  const handleTabSwitch = (nextTab: 'form' | 'riwayat') => {
    setActiveTab(nextTab);
    setCurrentView(nextTab === 'riwayat' ? 'feedback-riwayat' : 'feedback');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!judul.trim() || !pesan.trim()) {
      showToast('Form Belum Lengkap', 'Silakan isi judul dan uraian masukan Anda terlebih dahulu.', 'warning');
      return;
    }

    setIsSubmitting(true);
    try {
      const sourceUser = liveUser || currentUser;
      const newFeedback: TeacherFeedback = {
        id: `fb-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        teacherId: sourceUser.id,
        teacherName: sourceUser.nama,
        teacherNip: sourceUser.nip,
        userRole: resolvedSenderRole,
        mataPelajaran: Array.isArray(sourceUser.mataPelajaran)
          ? sourceUser.mataPelajaran
          : typeof sourceUser.mataPelajaran === 'string' && sourceUser.mataPelajaran
          ? [sourceUser.mataPelajaran]
          : [],
        judul: judul.trim(),
        kategori,
        pesan: pesan.trim(),
        rating,
        status: 'Baru',
        createdAt: new Date().toISOString(),
      };

      const ok = await saveFeedback(newFeedback);
      if (ok) {
        removeDraft('feedback_draft');
        setJudul('');
        setPesan('');
        setRating(5);
      }
    } catch (err: any) {
      showToast('Gagal Mengirim', err?.message || 'Terjadi kesalahan saat mengirim masukan ke Administrator.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const paragraphCount = pesan.trim() ? pesan.split(/\n+/).filter(Boolean).length : 0;
  const wordCount = pesan.trim() ? pesan.trim().split(/\s+/).length : 0;
  const charCount = pesan.length;

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-indigo-900 via-slate-900 to-cyan-950 p-6 sm:p-8 text-white shadow-xl border border-indigo-800/50">
        <div className="absolute -right-10 -bottom-10 w-72 h-72 rounded-full bg-cyan-500/20 blur-3xl pointer-events-none" />
        <div className="relative z-10 space-y-5">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-cyan-500/20 text-cyan-200 border border-cyan-400/30 mb-3">
              <HeartHandshake className="w-3.5 h-3.5 text-cyan-300" />
              <span>Portal Masukan &amp; Saran Pendidik {state?.schoolInfo?.namaSekolah || 'SMAN 3 Tumijajar'}</span>
            </div>
            <h2 className="text-xl sm:text-2xl lg:text-3xl font-black tracking-tight">
              {t('feedback.title', 'Portal Masukan, Saran & Laporan Kendala')}
            </h2>
            <p className="mt-2 text-xs sm:text-sm text-slate-300 leading-relaxed">
              {t(
                'feedback.subtitle',
                'Sampaikan saran pengembangan fitur, kebutuhan layanan akademik, maupun kendala penggunaan sistem. Setiap masukan langsung terkirim otomatis ke dasbor & notifikasi Administrator untuk ditindaklanjuti.'
              )}
            </p>
          </div>

          {/* 3-Step Automatic Workflow Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-white/10 border border-white/15 backdrop-blur-xs">
              <div className="w-7 h-7 rounded-xl bg-cyan-500 text-slate-950 font-black flex items-center justify-center shrink-0 text-xs">
                1
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-bold text-white">Tulis Masukan</div>
                <div className="text-[11px] text-slate-300 break-words [overflow-wrap:anywhere]">Pilih kategori &amp; uraikan detailnya</div>
              </div>
            </div>
            <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-white/10 border border-white/15 backdrop-blur-xs">
              <div className="w-7 h-7 rounded-xl bg-indigo-400 text-slate-950 font-black flex items-center justify-center shrink-0">
                <BellRing className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-bold text-white">Terkirim Otomatis ke Admin</div>
                <div className="text-[11px] text-slate-300 break-words [overflow-wrap:anywhere]">Masuk ke Pusat Aspirasi &amp; Lonceng Admin</div>
              </div>
            </div>
            <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-white/10 border border-white/15 backdrop-blur-xs">
              <div className="w-7 h-7 rounded-xl bg-emerald-400 text-slate-950 font-black flex items-center justify-center shrink-0">
                <ShieldCheck className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-bold text-white">Pantau Tindak Lanjut</div>
                <div className="text-[11px] text-slate-300 break-words [overflow-wrap:anywhere]">Notifikasi &amp; catatan respon langsung</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile / Compact Quick Switch Tabs */}
      <div className="flex lg:hidden items-center gap-2 bg-white p-1.5 rounded-2xl border border-slate-200 shadow-2xs">
        <button
          type="button"
          onClick={() => handleTabSwitch('form')}
          className={`flex-1 min-w-0 py-2.5 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            activeTab === 'form'
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <MessageSquarePlus className="w-4 h-4 shrink-0" />
          <span className="truncate">Formulir Masukan</span>
        </button>
        <button
          type="button"
          onClick={() => handleTabSwitch('riwayat')}
          className={`flex-1 min-w-0 py-2.5 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            activeTab === 'riwayat'
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <History className="w-4 h-4 shrink-0" />
          <span className="truncate">Riwayat ({myFeedbacks.length})</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Feedback Form (Left Column) */}
        <div
          className={`lg:col-span-7 bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-5 ${
            activeTab === 'riwayat' ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-cyan-50 text-cyan-700 border border-cyan-200/70">
                <MessageSquarePlus className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-extrabold text-slate-900 text-sm sm:text-base">
                  {t('Formulir Masukan & Saran Pendidik', 'Formulir Masukan & Saran Pendidik')}
                </h3>
                <p className="text-xs text-slate-500">
                  {t('Terkirim otomatis ke akun Administrator untuk ditindaklanjuti', 'Terkirim otomatis ke akun Administrator untuk ditindaklanjuti')}
                </p>
              </div>
            </div>
            <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-extrabold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              <ArrowRight className="w-3 h-3" />
              <span>Jalur Langsung Admin</span>
            </span>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4 text-xs">
            {/* User Details Preview */}
            <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="w-9 h-9 rounded-full bg-indigo-600 text-white flex items-center justify-center font-bold text-xs shrink-0">
                  <User className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-slate-900 break-words [overflow-wrap:anywhere]">{liveUser?.nama || currentUser.nama}</div>
                  <div className="text-[11px] text-slate-500 break-words [overflow-wrap:anywhere]">
                    NIP: {liveUser?.nip || currentUser.nip || '-'} • {resolvedSenderRole}
                  </div>
                  {(liveUser?.mataPelajaran || currentUser.mataPelajaran) && (
                    <div className="text-[10.5px] text-indigo-700 font-semibold break-words [overflow-wrap:anywhere]">
                      Pengampu: {formatMataPelajaran(liveUser?.mataPelajaran || currentUser.mataPelajaran)}
                    </div>
                  )}
                </div>
              </div>
              <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-700 self-start sm:self-auto shrink-0">
                Pengirim Terverifikasi
              </span>
            </div>

            {/* Satisfaction Rating */}
            <div>
              <label className="block font-bold text-slate-700 mb-1.5">
                {t('Bagaimana Pengalaman Anda Menggunakan Sistem Ini?', 'Bagaimana Pengalaman Anda Menggunakan Sistem Ini?')}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    onMouseEnter={() => setHoverRating(star)}
                    onMouseLeave={() => setHoverRating(null)}
                    aria-label={`Beri rating ${star} bintang`}
                    className="p-1 text-slate-300 hover:scale-110 transition-transform cursor-pointer"
                  >
                    <Star
                      className={`w-6 h-6 ${
                        (hoverRating !== null ? star <= hoverRating : star <= rating)
                          ? 'fill-amber-400 text-amber-400'
                          : 'text-slate-300'
                      }`}
                    />
                  </button>
                ))}
                <span className="text-xs font-bold text-slate-600 ml-1">
                  {rating === 5 && t('Sangat Membantu & Puas', 'Sangat Membantu & Puas')}
                  {rating === 4 && t('Baik & Membantu', 'Baik & Membantu')}
                  {rating === 3 && t('Cukup Baik', 'Cukup Baik')}
                  {rating === 2 && t('Perlu Peningkatan', 'Perlu Peningkatan')}
                  {rating === 1 && t('Perlu Banyak Evaluasi', 'Perlu Banyak Evaluasi')}
                </span>
              </div>
            </div>

            {/* Category Selection */}
            <div>
              <label className="block font-bold text-slate-700 mb-1.5">
                {t('feedback.category', 'Kategori Masukan / Topik')}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setKategori(cat)}
                    className={`px-3 py-1.5 rounded-xl font-bold text-xs transition-all cursor-pointer border ${
                      kategori === cat
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {t(cat, cat)}
                  </button>
                ))}
              </div>
            </div>

            {/* Subject/Title */}
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Judul / Inti Masukan &amp; Saran <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={judul}
                onChange={(e) => setJudul(e.target.value)}
                placeholder="Contoh: Usulan Sinkronisasi Jadwal / Laporan Kendala Input Nilai Kelas"
                className="w-full p-2.5 bg-white border border-slate-300 rounded-xl font-semibold text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
            </div>

            {/* Message with Unlimited Paragraphs */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block font-bold text-slate-700">
                  Uraian Lengkap Masukan &amp; Saran <span className="text-rose-500">*</span>
                </label>
                <div className="flex items-center gap-2 text-[10px] text-slate-400 font-medium">
                  <span>{paragraphCount} Paragraf</span>
                  <span>•</span>
                  <span>{wordCount} Kata</span>
                  <span>•</span>
                  <span>{charCount} Karakter</span>
                </div>
              </div>
              <AutoResizeTextarea
                required
                minRows={6}
                value={pesan}
                onChange={(e) => setPesan(e.target.value)}
                placeholder="Tuliskan saran, usulan fitur, atau detail kendala yang Anda alami (menu apa, kelas/mapel mana, dan harapan perbaikan). Administrator akan langsung menerima notifikasi dari masukan ini..."
                className="w-full p-3 bg-white border border-slate-300 rounded-2xl text-xs font-medium focus:ring-2 focus:ring-indigo-500 focus:outline-hidden leading-relaxed shadow-2xs"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                <em>Tip: Draf tersimpan otomatis selama Anda mengetik dan langsung masuk ke Administrator saat dikirim.</em>
              </p>
            </div>

            {/* Submit Button */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 active:scale-[0.99] disabled:opacity-50 text-white font-bold rounded-2xl shadow-md shadow-indigo-600/25 flex items-center justify-center gap-2 cursor-pointer transition-all"
              >
                <Send className="w-4 h-4" />
                <span>{isSubmitting ? 'Mengirim ke Administrator...' : 'Kirim Masukan & Saran ke Administrator'}</span>
              </button>
            </div>
          </form>
        </div>

        {/* History of Sent Feedbacks (Right Column) */}
        <div
          ref={historySectionRef}
          className={`lg:col-span-5 space-y-4 ${activeTab === 'form' ? 'hidden lg:block' : 'block'}`}
        >
          <div
            className={`bg-white rounded-3xl p-5 border shadow-xs space-y-4 transition-all ${
              initialTab === 'riwayat' ? 'border-cyan-400 ring-2 ring-cyan-100' : 'border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-cyan-600" />
                <h3 className="font-extrabold text-slate-900 text-sm">
                  Riwayat &amp; Tindak Lanjut ({myFeedbacks.length})
                </h3>
              </div>
              <span className="text-[10px] font-bold text-slate-400 uppercase">Status Admin</span>
            </div>

            {/* Status Filter Chips */}
            {myFeedbacks.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { key: 'ALL', label: `Semua (${statusCounts.ALL})` },
                    { key: 'Baru', label: `Terkirim (${statusCounts.Baru})` },
                    { key: 'Ditinjau', label: `Ditinjau (${statusCounts.Ditinjau})` },
                    { key: 'Ditindaklanjuti', label: `Ditindaklanjuti (${statusCounts.Ditindaklanjuti})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setStatusFilter(item.key)}
                    className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer border ${
                      statusFilter === item.key
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            {filteredFeedbacks.length === 0 ? (
              <div className="py-12 text-center text-slate-400 space-y-2">
                <Lightbulb className="w-8 h-8 mx-auto text-slate-300" />
                <p className="font-semibold text-slate-600 text-xs">
                  {myFeedbacks.length === 0 ? 'Belum Ada Masukan Terkirim' : 'Tidak Ada Masukan pada Filter Ini'}
                </p>
                <p className="text-[11px] text-slate-400 max-w-xs mx-auto">
                  {myFeedbacks.length === 0
                    ? 'Tuliskan saran atau kendala Anda di formulir untuk diteruskan otomatis ke Administrator.'
                    : 'Pilih filter "Semua" untuk melihat seluruh riwayat masukan yang telah Anda kirim.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3 max-h-[620px] overflow-y-auto pr-1">
                {filteredFeedbacks.map((fb) => (
                  <div
                    key={fb.id}
                    className={`p-4 rounded-2xl border space-y-2.5 text-xs transition-colors ${
                      fb.status === 'Ditindaklanjuti' || fb.adminNote
                        ? 'bg-emerald-50/40 border-emerald-200 hover:border-emerald-300'
                        : 'bg-slate-50 border-slate-200 hover:border-indigo-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="px-2 py-0.5 rounded-md font-bold text-[10px] bg-indigo-50 text-indigo-700 border border-indigo-200 inline-block">
                          {fb.kategori}
                        </span>
                        <h4 className="font-bold text-slate-900 mt-1.5 text-xs break-words">{fb.judul}</h4>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-full font-bold text-[10px] shrink-0 ${
                          fb.status === 'Ditindaklanjuti'
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                            : fb.status === 'Ditinjau'
                            ? 'bg-sky-100 text-sky-800 border border-sky-300'
                            : 'bg-amber-100 text-amber-800 border border-amber-300'
                        }`}
                      >
                        {fb.status === 'Ditindaklanjuti' && 'Ditindaklanjuti'}
                        {fb.status === 'Ditinjau' && 'Ditinjau'}
                        {fb.status === 'Baru' && 'Terkirim'}
                      </span>
                    </div>

                    <p className="text-slate-700 whitespace-pre-line leading-relaxed text-[11px] bg-white p-2.5 rounded-xl border border-slate-100">
                      {fb.pesan}
                    </p>

                    {fb.adminNote && (
                      <div className="p-2.5 bg-indigo-50/90 rounded-xl border border-indigo-200 text-[11px] text-indigo-950 space-y-1">
                        <div className="font-bold flex items-center justify-between gap-2 text-indigo-800 text-[10px] uppercase">
                          <span className="flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 text-indigo-600" />
                            <span>Tanggapan {fb.respondedBy || 'Administrator'}</span>
                          </span>
                          {fb.updatedAt && (
                            <span className="text-[9.5px] font-semibold text-indigo-600 normal-case">
                              {new Date(fb.updatedAt).toLocaleDateString('id-ID', {
                                day: 'numeric',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          )}
                        </div>
                        <p className="whitespace-pre-line leading-relaxed">{fb.adminNote}</p>
                      </div>
                    )}

                    <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1 border-t border-slate-200/60">
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {new Date(fb.createdAt).toLocaleDateString('id-ID', {
                          day: 'numeric',
                          month: 'long',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {fb.rating && (
                        <span className="flex items-center gap-1 text-amber-600 font-bold">
                          <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
                          <span>{fb.rating} / 5</span>
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
