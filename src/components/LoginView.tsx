import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { useLanguage } from '../context/LanguageContext';
import {
  Lock,
  User,
  ArrowRight,
  ArrowLeft,
  Users,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Loader2,
  Wrench,
  Eye,
  EyeOff,
  ChevronDown,
  ChevronUp,
  RefreshCw,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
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

interface LoginViewProps {
  defaultRole?: 'admin' | 'guru' | 'siswa';
  onBackToGateway?: () => void;
  onLoginSuccess?: (targetPath?: string) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({ defaultRole = 'guru', onBackToGateway, onLoginSuccess }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { state, setCurrentUser, setSelectedModule, setCurrentView, showToast } = useApp();
  const { t } = useLanguage();

  const searchParams = new URLSearchParams(location.search);
  const queryRole = searchParams.get('role');
  const activePortalRole: 'admin' | 'guru' =
    queryRole === 'admin'
      ? 'admin'
      : queryRole === 'guru'
      ? 'guru'
      : (location.state as any)?.defaultRole === 'admin'
      ? 'admin'
      : defaultRole === 'admin'
      ? 'admin'
      : 'guru';

  // If role is siswa, redirect directly to student portal
  React.useEffect(() => {
    if (queryRole === 'siswa' || defaultRole === 'siswa') {
      navigate('/portal-siswa', { replace: true });
    }
  }, [queryRole, defaultRole, navigate]);

  const [username, setUsername] = useState(activePortalRole === 'admin' ? 'admin' : '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isCleaningCache, setIsCleaningCache] = useState(false);
  const [cacheStatusMsg, setCacheStatusMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Auto-scroll to top on render
  React.useEffect(() => {
    const doScroll = () => {
      window.scrollTo({ top: 0, behavior: 'auto' });
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
      if (document.documentElement) {
        document.documentElement.scrollTo({ top: 0, behavior: 'auto' });
      }
      if (document.body) {
        document.body.scrollTo({ top: 0, behavior: 'auto' });
      }
    };
    doScroll();
    const t1 = setTimeout(doScroll, 50);
    const t2 = setTimeout(doScroll, 150);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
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
    setCacheStatusMsg(null);

    const cleanUsername = username.trim();
    const cleanPassword = normalizePasswordInput(password);

    if (!cleanUsername || !cleanPassword) {
      setErrorMsg('Silakan masukkan Username dan Password Anda.');
      return;
    }

    setIsLoading(true);

    try {
      // Live Cloud verification first (local cache only allowed when genuinely offline)
      const liveResult = await fetchLiveTeachersForLogin(state?.teachers, `login-${activePortalRole}`);
      if (!liveResult.ok) {
        logAuthDiagnostic(`login-${activePortalRole}:aborted_cloud_error`, {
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

      if (!currentTeachers || currentTeachers.length === 0) {
        setErrorMsg('Sistem sedang memuat data akun dari cloud. Silakan pastikan koneksi internet Anda aktif dan klik masuk kembali.');
        setIsLoading(false);
        return;
      }

      const inputUser = normalizeUsernameInput(cleanUsername);
      const inputPass = cleanPassword;
      const cleanDigitsUser = cleanUsername.replace(/\D/g, '');

      // 1. REAL-TIME ROLE GUARD: Check if a student attempts to log into Admin or Guru portal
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
        logAuthDiagnostic(`login-${activePortalRole}:blocked_student_attempt`, { source: liveResult.source });
        if (activePortalRole === 'admin') {
          setErrorMsg(
            'Akses Ditolak Secara Otomatis! Akun Peserta Didik tidak dapat digunakan di Portal Admin & Operator. Silakan masuk melalui Portal Peserta Didik.'
          );
        } else {
          setErrorMsg(
            'Akses Ditolak Secara Otomatis! Akun Peserta Didik tidak dapat digunakan di Portal Guru & GTK. Silakan masuk melalui Portal Peserta Didik.'
          );
        }
        setIsLoading(false);
        return;
      }

      // 2. Find account candidate by normalized username, NIP digits, or full name
      const candidate = findTeacherCandidate(currentTeachers, cleanUsername);

      if (candidate) {
        // REAL-TIME ROLE GUARDS: BLOCK WRONG ROLES FROM CROSS-PORTAL LOGIN
        if (activePortalRole === 'admin') {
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
            setErrorMsg(
              'Akses Ditolak Secara Otomatis! Akun Guru/GTK tidak dapat digunakan di Portal Admin & Operator. Silakan masuk melalui Portal Guru & GTK.'
            );
            setIsLoading(false);
            return;
          }
        } else if (activePortalRole === 'guru') {
          const isStrictAdminOnly =
            (candidate.id === 'tch-admin' || candidate.role === 'admin' || candidate.role === 'operator' || candidate.id === 'tch-operator') &&
            !candidate.isGuruMapel &&
            !candidate.isGuruBK &&
            !candidate.isTimKesiswaan &&
            !candidate.isWaliKelas;
          if (isStrictAdminOnly) {
            clearAuthenticatedSessionStorage();
            setErrorMsg(
              'Akses Ditolak Secara Otomatis! Akun Admin/Operator tidak dapat digunakan di Portal Guru & GTK. Silakan masuk melalui Portal Admin & Operator.'
            );
            setIsLoading(false);
            return;
          }
        }

        // BLOCK DEACTIVATED ACCOUNTS
        if (!isTeacherAccountActive(candidate)) {
          clearAuthenticatedSessionStorage();
          logAuthDiagnostic(`login-${activePortalRole}:blocked_inactive_account`, { teacherId: candidate.id });
          setErrorMsg('Akun Anda sedang dinonaktifkan. Hubungi Operator Sekolah.');
          setIsLoading(false);
          return;
        }
      }

      // 3. Verify credentials strictly
      let user: any = null;
      if (candidate && verifyTeacherPassword(candidate, inputPass)) {
        user = candidate;
      }

      // 4. Support default fallback for Kepsek/Operator ONLY if not yet defined in cloud DB
      if (!user && !candidate) {
        const hasKepsekInDb = currentTeachers.some(
          (t) => t.role === 'kepala_sekolah' || t.id === 'tch-kepsek' || t.isKepalaSekolah
        );
        const hasOperatorInDb = currentTeachers.some(
          (t) => t.role === 'operator' || t.id === 'tch-operator' || t.isOperator
        );

        if (!hasKepsekInDb && (inputUser === 'kepsek' || inputUser === 'erlita' || inputUser === 'kepalasekolah')) {
          if (inputPass === 'kepsek123' || inputPass === '123456') {
            user = {
              id: 'tch-kepsek',
              nama: school?.kepalaSekolah || 'ERLITA YUANI PUTRI, M.Pd.',
              username: 'kepsek',
              role: 'kepala_sekolah',
              roles: ['kepala_sekolah'],
              akses: ['kepala_sekolah'],
              statusAktif: true,
              isActive: true,
              nip: school?.nipKepalaSekolah || '19850202 200804 2 003',
              status: 'online',
              mataPelajaran: ['Kepala Sekolah'],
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

        logAuthDiagnostic(`login-${activePortalRole}:success`, {
          teacherId: activeUser.id,
          role: activeUser.role,
          source: liveResult.source,
        });

        const forcePortal = isForcePortalAfterLogoutActive();
        clearForcePortalAfterLogoutFlag();

        const fromState = (location.state as any)?.from?.pathname;
        const intendedPath = forcePortal ? null : (fromState || sessionStorage.getItem('smantri_intended_path'));
        sessionStorage.removeItem('smantri_intended_path');

        const isKepsekUser = Boolean(
          activeUser.role === 'kepala_sekolah' ||
          activeUser.isKepalaSekolah ||
          activeUser.roles?.includes('kepala_sekolah') ||
          activeUser.id === 'tch-kepsek' ||
          activeUser.username === 'kepsek'
        );

        if (isKepsekUser) {
          setSelectedModule('portal');
          setCurrentView('portal');
          setCurrentUser(activeUser);
          navigate('/portal', { replace: true, state: null });
          showToast(
            'Selamat Datang, Kepala Sekolah!',
            `Berhasil masuk sebagai ${activeUser.nama}. Silakan akses Portal Supervisi Kepala Sekolah.`,
            'success'
          );
        } else if (!forcePortal && intendedPath && !isPublicAuthPath(intendedPath) && !isPortalPath(intendedPath)) {
          const route = resolveRouteFromUrl(intendedPath);
          setSelectedModule(route.module);
          setCurrentView(route.view);
          setCurrentUser(activeUser);
          const target = getPathnameFromModule(route.module, route.view);
          navigate(target, { replace: true });
          showToast(
            'Selamat Datang!',
            `Berhasil masuk sebagai ${activeUser.nama}.`,
            'success'
          );
        } else {
          setSelectedModule('portal');
          setCurrentView('dashboard');
          setCurrentUser(activeUser);
          navigate('/portal', { replace: true, state: null });
          showToast(
            'Selamat Datang!',
            `Berhasil masuk sebagai ${activeUser.nama}. Silakan pilih modul layanan di portal pilihan.`,
            'success'
          );
        }
        onLoginSuccess?.(intendedPath || undefined);
      } else {
        logAuthDiagnostic(`login-${activePortalRole}:invalid_credentials`, {
          candidateFound: Boolean(candidate),
          candidateId: candidate?.id ?? null,
          source: liveResult.source,
        });
        setErrorMsg('Username atau Password salah. Periksa kembali huruf besar/kecil atau hubungi Administrator.');
      }
    } catch (err: any) {
      logAuthDiagnostic(`login-${activePortalRole}:exception`, { reason: err?.message || 'unknown_error' });
      setErrorMsg('Gagal memverifikasi akun. Periksa koneksi jaringan Anda.');
    } finally {
      setIsLoading(false);
    }
  };

  const portalBgClass =
    activePortalRole === 'admin'
      ? 'bg-gradient-to-br from-purple-950 via-purple-800 to-indigo-900'
      : 'bg-gradient-to-br from-blue-950 via-blue-800 to-cyan-700';

  const portalAccentText =
    activePortalRole === 'admin'
      ? 'text-purple-300'
      : 'text-cyan-300';

  return (
    <div className={`min-h-screen ${portalBgClass} flex flex-col justify-between items-center pt-6 sm:pt-8 pb-0 px-4 sm:px-6 lg:px-8 text-slate-100 relative selection:bg-indigo-600 selection:text-white transition-colors duration-500`}>
      {/* Background Decorative Radiant Glows & Grid */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className={`absolute -top-32 -right-32 w-96 h-96 rounded-full blur-3xl ${activePortalRole === 'admin' ? 'bg-purple-600/20' : 'bg-blue-600/20'}`} />
        <div className={`absolute -bottom-32 -left-32 w-96 h-96 rounded-full blur-3xl ${activePortalRole === 'admin' ? 'bg-fuchsia-600/20' : 'bg-cyan-600/20'}`} />
        <div className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[650px] h-[650px] rounded-full blur-3xl ${activePortalRole === 'admin' ? 'bg-purple-500/10' : 'bg-blue-500/10'}`} />
        <div
          className="absolute inset-0 opacity-[0.05]"
          style={{
            backgroundImage: `radial-gradient(#ffffff 1px, transparent 1px)`,
            backgroundSize: '24px 24px',
          }}
        />
      </div>

      <div className="w-full max-w-md mx-auto flex-1 min-w-0 flex flex-col justify-center relative z-10">
        {/* Top Back to Main Gateway Button - Standalone Door navigation without any tabs */}
        <div className="flex justify-start mb-4">
          <button
            type="button"
            onClick={() => {
              if (onBackToGateway) {
                onBackToGateway();
              } else {
                navigate('/welcome');
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs shadow-xs border border-white/20 transition-all cursor-pointer active:scale-95 backdrop-blur-md"
          >
            <ArrowLeft className="w-4 h-4 text-white" />
            <span>Kembali ke Pilihan Portal</span>
          </button>
        </div>

        {/* Logos & School Title */}
        <div className="flex items-center justify-center gap-4 mb-4">
          <img
            src={school?.logoProvinsiUrl || 'https://iili.io/onSxUHF.png'}
            alt="Logo Provinsi Lampung"
            className="h-14 w-auto object-contain drop-shadow-md"
          />
          <div className="h-10 w-px bg-white/30" />
          <img
            src={school?.logoSekolahUrl || 'https://iili.io/onSzezG.png'}
            alt="Logo SMAN 3 Tumijajar"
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
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-white/10 text-white border border-white/20 shadow-2xs backdrop-blur-xs">
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              {t('header.deep_learning', 'Pembelajaran Mendalam')} (Fase E & F)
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
          <p className={`text-xs ${portalAccentText} font-bold mt-1`}>
            {activePortalRole === 'admin'
              ? 'Portal Administrator & Operator Sekolah'
              : 'Portal Guru & Tenaga Kependidikan (GTK)'}
          </p>
          <p className="text-[11px] text-slate-300 font-medium">
            {activePortalRole === 'admin'
              ? 'Akses Terpusat Pengelola Sistem, Database & Kurikulum'
              : 'Pusat Asesmen Pembelajaran, Rapor STS & Supervisi Akademik'}
          </p>
        </motion.div>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-md relative z-10">
        <motion.div
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.25 }}
          className="bg-white/95 backdrop-blur-xl py-8 px-6 sm:px-10 shadow-xl shadow-slate-200/80 rounded-3xl border border-slate-200/90 ring-1 ring-slate-900/5"
        >
          {school?.maintenanceMode && (
            <div className="mb-5 p-3.5 rounded-2xl bg-amber-50 border border-amber-300 flex items-center gap-2.5 text-amber-900 text-xs">
              <Wrench className="w-4 h-4 text-amber-600 shrink-0 animate-pulse" />
              <span className="font-bold">Mode Pemeliharaan Sistem Aktif</span>
            </div>
          )}

          {errorMsg && (
            <div className="mb-5 p-3.5 rounded-2xl bg-rose-50 border border-rose-300 flex items-start gap-2.5 text-rose-800 text-xs font-medium leading-relaxed">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{t(errorMsg, errorMsg)}</span>
            </div>
          )}

          <form className="space-y-4" onSubmit={handleLogin}>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                {t('Username Akun', 'Username Akun')}
              </label>
              <div className="relative rounded-xl shadow-2xs group">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-indigo-600 transition-colors">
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
                  placeholder={t('Masukkan username atau NIP...', 'Masukkan username atau NIP...')}
                  className="block w-full pl-10 pr-3 py-2.5 bg-slate-50 hover:bg-slate-100/50 focus:bg-white border border-slate-300 focus:border-indigo-600 rounded-xl text-sm font-semibold text-slate-900 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-600/20 transition-all shadow-2xs"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-bold text-slate-700">
                  {t('Password', 'Password')}
                </label>
              </div>
              <div className="relative rounded-xl shadow-2xs group">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-indigo-600 transition-colors">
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
                  placeholder={t('Masukkan password Anda...', 'Masukkan password Anda...')}
                  className="block w-full pl-10 pr-10 py-2.5 bg-slate-50 hover:bg-slate-100/50 focus:bg-white border border-slate-300 focus:border-indigo-600 rounded-xl text-sm font-semibold text-slate-900 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-600/20 transition-all shadow-2xs"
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
              className={`w-full mt-2 flex items-center justify-center gap-2 py-3 px-4 rounded-xl font-bold text-sm text-white active:scale-[0.99] focus:outline-hidden focus:ring-2 focus:ring-offset-2 shadow-md transition-all disabled:opacity-70 disabled:cursor-not-allowed cursor-pointer ${
                activePortalRole === 'admin'
                  ? 'bg-purple-600 hover:bg-purple-700 focus:ring-purple-500 shadow-purple-600/30'
                  : 'bg-blue-600 hover:bg-blue-700 focus:ring-blue-500 shadow-blue-600/30'
              }`}
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{t('Memverifikasi Akun...', 'Memverifikasi Akun...')}</span>
                </>
              ) : (
                <>
                  <span>
                    {activePortalRole === 'admin'
                      ? 'Masuk ke Portal Administrator'
                      : 'Masuk ke Portal Guru & GTK'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          {/* Professional Security Notice & Cache Hygiene */}
          <div className="mt-6 pt-4 border-t border-slate-100 text-center text-[10.5px] text-slate-500 space-y-2">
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
            <div className="inline-flex items-center justify-center gap-1.5 text-emerald-800 font-bold bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>Sesi Tab Terisolasi Aman &amp; Profesional</span>
            </div>
            <p className="text-slate-500 leading-snug">
              Setiap pembukaan sesi baru atau perangkat lain memerlukan autentikasi resmi demi menjaga keamanan dan keabsahan data SiMantri SMAN 3 Tumijajar.
            </p>
            <button
              type="button"
              onClick={handleCleanCacheAndResync}
              disabled={isCleaningCache}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-slate-600 hover:text-blue-800 text-[11px] font-bold transition-all cursor-pointer disabled:opacity-60"
              title="Membersihkan cache lokal usang dan memuat ulang data akun terbaru dari cloud tanpa menghapus antrean sinkronisasi."
            >
              <RefreshCw className={`w-3 h-3 ${isCleaningCache ? 'animate-spin' : ''}`} />
              <span>{isCleaningCache ? 'Membersihkan...' : 'Bersihkan Cache & Sinkron Ulang'}</span>
            </button>
          </div>
        </motion.div>
      </div>

      {/* Footer info - Transparent background with high contrast on dark gradients */}
      <LoginFooter isDarkBg={true} />
    </div>
  );
};
