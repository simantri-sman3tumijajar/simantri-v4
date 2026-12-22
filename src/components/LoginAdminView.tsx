import React, { useState, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { useLanguage } from '../context/LanguageContext';
import { OptimizedPicture } from './OptimizedPicture';
import {
  Lock,
  User,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  AlertCircle,
  Loader2,
  Wrench,
  Eye,
  EyeOff,
  Sparkles,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  resolveRouteFromUrl,
  getPathnameFromModule,
  isPublicAuthPath,
  isPortalPath,
  isForcePortalAfterLogoutActive,
  clearForcePortalAfterLogoutFlag,
} from '../utils/urlRouter';
import { LoginFooter } from './LoginFooter';
import { APP_VERSION_BADGE } from '../constants/version';
import {
  fetchLiveTeachersForLogin,
  findTeacherCandidate,
  verifyTeacherPassword,
  isTeacherAccountActive,
  normalizeUsernameInput,
  normalizePasswordInput,
  persistAuthenticatedSession,
  clearAuthenticatedSessionStorage,
  logAuthDiagnostic,
  refreshLocalTeachersCache,
} from '../utils/teacherAuthNormalizer';
import { forceCleanCacheAndResync } from '../utils/cacheHygiene';

export const LoginAdminView: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { state, setCurrentUser, setSelectedModule, setCurrentView, showToast } = useApp();
  const { t } = useLanguage();

  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isCleaningCache, setIsCleaningCache] = useState(false);
  const [cacheStatusMsg, setCacheStatusMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [redirectAction, setRedirectAction] = useState<{
    label: string;
    path: string;
  } | null>(null);

  // Auto-scroll to top on render
  useEffect(() => {
    const doScroll = () => {
      window.scrollTo({ top: 0, behavior: 'auto' });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    };
    doScroll();
    const t1 = setTimeout(doScroll, 50);
    return () => clearTimeout(t1);
  }, []);

  const school = state?.schoolInfo;

  const handleCleanCacheAndResync = async () => {
    setIsCleaningCache(true);
    setCacheStatusMsg(null);
    setErrorMsg('');
    try {
      const result = await forceCleanCacheAndResync({ preserveSession: false });
      setCacheStatusMsg({ text: result.message, ok: result.success });
      showToast(
        result.success ? 'Cache Dibersihkan' : 'Gagal Membersihkan Cache',
        result.message,
        result.success ? 'success' : 'error'
      );
    } finally {
      setIsCleaningCache(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setRedirectAction(null);
    setCacheStatusMsg(null);

    const cleanUsername = username.trim();
    const cleanPassword = normalizePasswordInput(password);

    if (!cleanUsername || !cleanPassword) {
      setErrorMsg('Silakan masukkan Username dan Password Akun Administrator/Operator.');
      return;
    }

    setIsLoading(true);

    try {
      // Live Cloud verification first (local cache only allowed when genuinely offline)
      const liveResult = await fetchLiveTeachersForLogin(state?.teachers, 'login-admin');
      if (!liveResult.ok) {
        logAuthDiagnostic('login-admin:aborted_cloud_error', {
          status: liveResult.httpStatus ?? null,
          source: liveResult.source,
        });
        setErrorMsg(
          liveResult.errorMessage ||
            'Tidak dapat terhubung ke server cloud untuk memverifikasi akun. Periksa koneksi Anda lalu coba kembali.'
        );
        setIsLoading(false);
        return;
      }

      const currentTeachers = liveResult.teachers;
      const inputUser = normalizeUsernameInput(cleanUsername);
      const inputPass = cleanPassword;
      const cleanDigitsUser = cleanUsername.replace(/\D/g, '');

      // 1. REAL-TIME GUARD: DETECT STUDENT ATTEMPT ON ADMIN PORTAL (prefer fresh cloud studentGuards)
      const guardStudents =
        liveResult.studentGuards && liveResult.studentGuards.length > 0
          ? liveResult.studentGuards
          : state?.students || [];

      const isStudentAttempt = guardStudents.some((s: any) => {
        const nisn = String(s?.nisn ?? '').trim();
        const u = normalizeUsernameInput(s?.examUsername);
        const nama = normalizeUsernameInput(s?.nama);
        return (
          (nisn && nisn === cleanUsername) ||
          (u && u === inputUser) ||
          (cleanDigitsUser.length >= 8 && nisn === cleanDigitsUser) ||
          (nama && nama === inputUser)
        );
      });

      if (isStudentAttempt) {
        clearAuthenticatedSessionStorage();
        logAuthDiagnostic('login-admin:blocked_student_attempt', { source: liveResult.source });
        setErrorMsg('Akses Ditolak: Akun Siswa tidak dapat mengakses portal ini. Silakan masuk melalui Portal Peserta Ujian / Siswa.');
        setRedirectAction({
          label: 'Buka Portal Siswa (CBT & LitNum)',
          path: '/portal-siswa',
        });
        setIsLoading(false);
        return;
      }

      // 2. FIND CANDIDATE ACCOUNT (normalized username, NIP digits, or full name)
      const candidate = findTeacherCandidate(currentTeachers, cleanUsername);

      // 3. STRICT MUTUAL EXCLUSION CHECK:
      // If user is a teacher/GTK/Kepsek who does NOT have Admin or Operator privileges, REJECT IMMEDIATELY!
      if (candidate) {
        const hasAdminAccess = Boolean(
          candidate.isAdmin ||
          candidate.isOperator ||
          candidate.role === 'admin' ||
          candidate.role === 'operator' ||
          candidate.id === 'tch-admin' ||
          candidate.id === 'tch-operator' ||
          candidate.roles?.includes('admin') ||
          candidate.roles?.includes('operator')
        );

        if (!hasAdminAccess) {
          clearAuthenticatedSessionStorage();
          logAuthDiagnostic('login-admin:blocked_non_admin', { teacherId: candidate.id, role: candidate.role });
          setErrorMsg('Akses Ditolak: Halaman ini khusus untuk Administrator dan Operator sistem. Silakan masuk melalui portal Guru & GTK.');
          setRedirectAction({
            label: 'Masuk melalui Portal Guru & GTK',
            path: '/login-gtk',
          });
          setIsLoading(false);
          return;
        }
      }

      // 4. BLOCK DEACTIVATED ACCOUNTS
      if (candidate && !isTeacherAccountActive(candidate)) {
        clearAuthenticatedSessionStorage();
        logAuthDiagnostic('login-admin:blocked_inactive_account', { teacherId: candidate.id, role: candidate.role });
        setErrorMsg('Akun Anda sedang dinonaktifkan. Hubungi Administrator Utama.');
        setIsLoading(false);
        return;
      }

      // 5. VERIFY CREDENTIALS FOR ADMIN/OPERATOR
      let user: any = null;

      if (candidate) {
        if (verifyTeacherPassword(candidate, inputPass)) {
          user = candidate;
        }
      } else {
        // Fallback default admin / operator user accounts ONLY if not yet seeded in cloud DB
        const hasAdminInDb = currentTeachers.some(
          (t) => t.role === 'admin' || t.id === 'tch-admin' || t.isAdmin
        );
        const hasOperatorInDb = currentTeachers.some(
          (t) => t.role === 'operator' || t.id === 'tch-operator' || t.isOperator
        );

        if (!hasAdminInDb && (inputUser === 'admin' || inputUser === 'adiel')) {
          if (inputPass === 'admin123' || inputPass === '123456' || inputPass === 'adiel123' || inputPass === '12345678') {
            user = {
              id: 'tch-admin',
              nama: 'Administrator Sistem',
              username: inputUser,
              role: 'admin',
              roles: ['admin'],
              akses: ['admin'],
              statusAktif: true,
              isActive: true,
              isAdmin: true,
              nip: '197501012000031001',
              status: 'online',
              mataPelajaran: ['Manajemen Sistem'],
            };
          }
        } else if (!hasOperatorInDb && (inputUser === 'operator' || inputUser === 'ops' || inputUser === 'operatorsekolah')) {
          if (inputPass === 'operator123' || inputPass === '123456') {
            user = {
              id: 'tch-operator',
              nama: 'Operator Sekolah',
              username: 'operator',
              role: 'operator',
              roles: ['operator'],
              akses: ['operator'],
              statusAktif: true,
              isActive: true,
              isOperator: true,
              nip: '-',
              status: 'online',
              mataPelajaran: ['Operator Layanan Akademik'],
            };
          }
        }
      }

      if (user) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        const activeUser = inputUser === 'adiel' && user.username !== 'adiel' ? { ...user, username: 'adiel' } : user;

        persistAuthenticatedSession(activeUser);
        if (liveResult.source === 'cloud') {
          refreshLocalTeachersCache(currentTeachers);
        }

        logAuthDiagnostic('login-admin:success', {
          teacherId: activeUser.id,
          role: activeUser.role,
          source: liveResult.source,
        });

        const forcePortal = isForcePortalAfterLogoutActive();
        clearForcePortalAfterLogoutFlag();

        const fromState = (location.state as any)?.from?.pathname;
        const intendedPath = forcePortal ? null : (fromState || sessionStorage.getItem('smantri_intended_path'));
        sessionStorage.removeItem('smantri_intended_path');

        if (!forcePortal && intendedPath && !isPublicAuthPath(intendedPath) && !isPortalPath(intendedPath)) {
          const route = resolveRouteFromUrl(intendedPath);
          setSelectedModule(route.module);
          setCurrentView(route.view);
          setCurrentUser(activeUser);
          const target = getPathnameFromModule(route.module, route.view);
          navigate(target, { replace: true });
        } else {
          setSelectedModule('portal');
          setCurrentView('dashboard');
          setCurrentUser(activeUser);
          navigate('/portal', { replace: true, state: null });
        }

        showToast(
          'Selamat Datang, Administrator!',
          `Berhasil masuk sebagai ${activeUser.nama}. Portal Admin & Operator aktif.`,
          'success'
        );
      } else {
        logAuthDiagnostic('login-admin:invalid_credentials', {
          candidateFound: Boolean(candidate),
          candidateId: candidate?.id ?? null,
          source: liveResult.source,
        });
        setErrorMsg('Username atau Password Administrator/Operator salah. Pastikan huruf besar/kecil sesuai.');
      }
    } catch (err: any) {
      logAuthDiagnostic('login-admin:exception', { reason: err?.message || 'unknown_error' });
      setErrorMsg('Gagal memverifikasi akun. Periksa koneksi jaringan Anda.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-purple-950 to-indigo-950 flex flex-col justify-between items-center pt-6 sm:pt-8 pb-0 px-4 sm:px-6 lg:px-8 text-slate-100 relative selection:bg-purple-600 selection:text-white">
      {/* Decorative Radiant Glows & Grid */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-32 -right-32 w-96 h-96 rounded-full blur-3xl bg-purple-600/25" />
        <div className="absolute -bottom-32 -left-32 w-96 h-96 rounded-full blur-3xl bg-indigo-600/25" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[650px] h-[650px] rounded-full blur-3xl bg-fuchsia-600/10" />
        <div
          className="absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage: `radial-gradient(#ffffff 1px, transparent 1px)`,
            backgroundSize: '24px 24px',
          }}
        />
      </div>

      <div className="w-full max-w-md mx-auto flex-1 min-w-0 flex flex-col justify-center relative z-10">
        {/* Top Back to Main Gateway Button */}
        <div className="flex justify-start mb-4">
          <button
            type="button"
            onClick={() => navigate('/welcome')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs shadow-xs border border-white/20 transition-all cursor-pointer active:scale-95 backdrop-blur-md"
          >
            <ArrowLeft className="w-4 h-4 text-white" />
            <span>Kembali ke Beranda / Pilihan Portal</span>
          </button>
        </div>

        {/* Logos & School Title */}
        <div className="flex items-center justify-center gap-4 mb-4">
          <OptimizedPicture
            src={school?.logoProvinsiUrl || 'https://iili.io/onSxUHF.png'}
            fallbackSrc="https://iili.io/onSxUHF.png"
            alt="Logo Provinsi Lampung"
            priority
            sizes="56px"
            width={56}
            height={56}
            className="h-14 w-auto object-contain drop-shadow-md"
          />
          <div className="h-10 w-px bg-white/30" />
          <OptimizedPicture
            src={school?.logoSekolahUrl || 'https://iili.io/onSzezG.png'}
            fallbackSrc="https://iili.io/onSzezG.png"
            alt="Logo SMAN 3 Tumijajar"
            priority
            sizes="56px"
            width={56}
            height={56}
            className="h-14 w-auto object-contain drop-shadow-md"
          />
        </div>

        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="text-center"
        >
          <div className="flex flex-wrap items-center justify-center gap-2 mb-2">
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-black bg-purple-500/20 text-purple-200 border border-purple-400/30 shadow-xs backdrop-blur-xs">
              <ShieldCheck className="w-4 h-4 text-purple-300" />
              Portal Administrator &amp; Operator Sistem
            </span>
            <span className="px-2.5 py-1 rounded-full text-[11px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 shadow-2xs">
              {APP_VERSION_BADGE}
            </span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
            SiMantri
          </h2>
          <p className="mt-1 text-xs sm:text-sm font-bold text-slate-200 tracking-wide uppercase">
            {school?.namaSekolah || 'SMA NEGERI 3 TUMIJAJAR'}
          </p>
          <p className="text-xs text-purple-300 font-bold mt-1">
            Akses Terpusat Pengelola Sistem, Database &amp; Kurikulum
          </p>
          <p className="text-[11px] text-slate-300 font-medium">
            Master Data, Developer Hub, Pengaturan Jadwal Ujian &amp; Live Proctoring
          </p>
        </motion.div>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-md relative z-10">
        <motion.div
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.25 }}
          className="bg-white/95 backdrop-blur-xl py-8 px-6 sm:px-10 shadow-2xl shadow-purple-950/40 rounded-3xl border border-purple-200/40 ring-1 ring-slate-900/10"
        >
          {school?.maintenanceMode && (
            <div className="mb-5 p-3.5 rounded-2xl bg-amber-50 border border-amber-300 flex items-center gap-2.5 text-amber-900 text-xs">
              <Wrench className="w-4 h-4 text-amber-600 shrink-0 animate-pulse" />
              <span className="font-bold">Mode Pemeliharaan Aktif &mdash; Administrator Tetap Memiliki Akses Penuh</span>
            </div>
          )}

          {errorMsg && (
            <div className="mb-5 p-4 rounded-2xl bg-rose-50 border-2 border-rose-400 flex flex-col gap-2.5 text-rose-900 text-xs font-semibold leading-relaxed shadow-sm">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="font-extrabold">{errorMsg}</span>
              </div>
              {redirectAction && (
                <button
                  type="button"
                  onClick={() => navigate(redirectAction.path)}
                  className="mt-1 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer shadow-xs self-start"
                >
                  <span>{redirectAction.label}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          <form className="space-y-4" onSubmit={handleLogin}>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Username Administrator / Operator
              </label>
              <div className="relative rounded-xl shadow-2xs group">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-purple-600 transition-colors">
                  <User className="h-4 w-4" />
                </div>
                <input
                  type="text"
                  required
                  autoFocus
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  placeholder="Masukkan username admin / operator..."
                  className="block w-full pl-10 pr-3 py-2.5 bg-slate-50 hover:bg-slate-100/50 focus:bg-white border border-slate-300 focus:border-purple-600 rounded-xl text-sm font-semibold text-slate-900 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-purple-600/20 transition-all shadow-2xs"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-bold text-slate-700">
                  Password
                </label>
              </div>
              <div className="relative rounded-xl shadow-2xs group">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-purple-600 transition-colors">
                  <Lock className="h-4 w-4" />
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  placeholder="Masukkan password..."
                  className="block w-full pl-10 pr-10 py-2.5 bg-slate-50 hover:bg-slate-100/50 focus:bg-white border border-slate-300 focus:border-purple-600 rounded-xl text-sm font-semibold text-slate-900 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-purple-600/20 transition-all shadow-2xs"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer transition-colors"
                  title={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full mt-2 flex items-center justify-center gap-2 py-3 px-4 rounded-xl font-black text-sm text-white active:scale-[0.99] focus:outline-hidden focus:ring-2 focus:ring-offset-2 bg-gradient-to-r from-purple-700 via-indigo-700 to-purple-800 hover:from-purple-800 hover:to-indigo-900 focus:ring-purple-500 shadow-lg shadow-purple-900/30 transition-all disabled:opacity-70 disabled:cursor-not-allowed cursor-pointer"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Memverifikasi Akun Administrator...</span>
                </>
              ) : (
                <>
                  <span>Masuk ke Portal Administrator</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          {/* Quick Switch Helper & Cache Hygiene */}
          <div className="mt-6 pt-4 border-t border-slate-200/80 text-center space-y-2.5">
            {cacheStatusMsg && (
              <div
                className={`px-3 py-2 rounded-xl text-[11px] font-bold border ${
                  cacheStatusMsg.ok
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
                }`}
              >
                {cacheStatusMsg.text}
              </div>
            )}
            <p className="text-xs text-slate-600">
              Bukan Administrator atau Operator Sekolah?
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => navigate('/login-gtk')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-300 text-indigo-700 text-xs font-bold transition-all cursor-pointer"
              >
                <span>Masuk via Portal Guru &amp; GTK</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleCleanCacheAndResync}
                disabled={isCleaningCache}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-purple-50 border border-slate-200 hover:border-purple-300 text-slate-600 hover:text-purple-800 text-[11px] font-bold transition-all cursor-pointer disabled:opacity-60"
                title="Membersihkan cache lokal usang dan memuat ulang data akun terbaru dari cloud tanpa menghapus antrean sinkronisasi."
              >
                <RefreshCw className={`w-3 h-3 ${isCleaningCache ? 'animate-spin' : ''}`} />
                <span>{isCleaningCache ? 'Membersihkan...' : 'Bersihkan Cache & Sinkron Ulang'}</span>
              </button>
            </div>
          </div>
        </motion.div>
      </div>

      <LoginFooter isDarkBg={true} />
    </div>
  );
};
