import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Lock,
  LogOut,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { useApp } from '../context/AppContext';

interface SecurityStatus {
  claimed: boolean;
  envConfigured: boolean;
  strictAuth: boolean;
  geminiConfigured: boolean;
  encryptionEnvConfigured: boolean;
  sessionSecretConfigured: boolean;
}

interface SecurityOverview {
  posture: Record<string, boolean | string>;
  stats: {
    activeSessions: number;
    failedOrBlockedEvents: number;
    activeLockouts: number;
    totalAuditEntries: number;
    auditChainValid: boolean;
  };
  sessions: Array<{
    sid: string;
    userId: string;
    userName: string;
    role: string;
    ip: string;
    userAgent: string;
    createdAt: number;
    lastSeenAt: number;
    expiresAt: number;
  }>;
  lockouts: Array<{
    key: string;
    failures: number;
    lockedUntil: number;
    active: boolean;
    lastIp: string;
  }>;
  auditLogs: Array<{
    id: string;
    ts: string;
    actorId: string;
    actorRole: string;
    action: string;
    target: string;
    status: 'SUCCESS' | 'FAILURE' | 'BLOCKED' | 'ALERT';
    ip: string;
    entryHash: string;
  }>;
}

export const AdminSecurityCenterView: React.FC = () => {
  const { currentUser, showToast } = useApp();
  const isStrictAdmin = Boolean(currentUser?.role === 'admin' || currentUser?.isAdmin);

  // Tokens strictly held in React memory — NEVER written to localStorage / sessionStorage
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState<string | null>(null);

  const [status, setStatus] = useState<SecurityStatus | null>(null);
  const [overview, setOverview] = useState<SecurityOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [auditFilter, setAuditFilter] = useState<'ALL' | 'ALERT' | 'BLOCKED' | 'FAILURE' | 'SUCCESS'>('ALL');
  const [dlpResult, setDlpResult] = useState<{
    maskedEmail: string;
    maskedNip: string;
    aes256GcmVerified: boolean;
    ciphertextPreview: string;
  } | null>(null);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/security-status', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setStatus(data);
      }
    } catch {
      setLoginError('Gagal memeriksa status keamanan server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const fetchOverview = useCallback(
    async (token: string, rToken?: string | null) => {
      setBusy(true);
      try {
        const res = await fetch('/api/security/overview', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        if (res.status === 401 && rToken) {
          // Attempt automatic refresh token rotation once
          const rot = await fetch('/api/auth/refresh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refreshToken: rToken }),
          });
          if (rot.ok) {
            const rotData = await rot.json();
            setAccessToken(rotData.accessToken);
            setRefreshToken(rotData.refreshToken);
            const retry = await fetch('/api/security/overview', {
              headers: { Authorization: `Bearer ${rotData.accessToken}` },
              cache: 'no-store',
            });
            if (retry.ok) {
              setOverview(await retry.json());
              return;
            }
          }
          setAccessToken(null);
          setRefreshToken(null);
          setOverview(null);
          return;
        }
        if (res.ok) {
          setOverview(await res.json());
        } else {
          setAccessToken(null);
          setOverview(null);
        }
      } catch {
        showToast('Security Center', 'Gagal memuat data keamanan dari server.', 'error');
      } finally {
        setBusy(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (accessToken) {
      fetchOverview(accessToken, refreshToken);
    }
  }, [accessToken, refreshToken, fetchOverview]);

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    if (passcode.length < 8) {
      setLoginError('Kata sandi keamanan minimal 8 karakter.');
      return;
    }
    if (passcode !== confirmPasscode) {
      setLoginError('Konfirmasi kata sandi tidak cocok.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/auth/security-claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLoginError(data.message || 'Gagal menyiapkan kata sandi.');
        return;
      }
      setPasscode('');
      setConfirmPasscode('');
      setAccessToken(data.accessToken);
      setRefreshToken(data.refreshToken);
      await loadStatus();
      showToast('Security Center', 'Akses Security Center berhasil diaktifkan.', 'success');
    } catch {
      setLoginError('Gagal menghubungi server.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/auth/security-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: currentUser?.username || 'security-admin', passcode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLoginError(data.message || 'Autentikasi gagal.');
        return;
      }
      setPasscode('');
      setAccessToken(data.accessToken);
      setRefreshToken(data.refreshToken);
      showToast('Security Center', 'Sesi aman berumur pendek aktif.', 'success');
    } catch {
      setLoginError('Gagal menghubungi server.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    if (accessToken) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
      }).catch(() => {});
    }
    setAccessToken(null);
    setRefreshToken(null);
    setOverview(null);
  };

  const handleRevokeOne = async (sid: string) => {
    if (!accessToken) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/security/sessions/${encodeURIComponent(sid)}/revoke`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const data = await res.json();
      showToast('Security Center', data.message || 'Diproses.', res.ok ? 'success' : 'error');
      await fetchOverview(accessToken, refreshToken);
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeAll = async () => {
    if (!accessToken) return;
    setBusy(true);
    setConfirmRevokeAll(false);
    try {
      const res = await fetch('/api/security/sessions/revoke-all', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const data = await res.json();
      showToast('Darurat Keamanan', data.message || 'Seluruh sesi dicabut.', 'warning');
      setAccessToken(null);
      setRefreshToken(null);
      setOverview(null);
    } finally {
      setBusy(false);
    }
  };

  const handleClearLockouts = async () => {
    if (!accessToken) return;
    setBusy(true);
    try {
      const res = await fetch('/api/security/lockouts/clear', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const data = await res.json();
      showToast('Security Center', data.message || 'Lockout dibuka.', 'success');
      await fetchOverview(accessToken, refreshToken);
    } finally {
      setBusy(false);
    }
  };

  const handleDlpTest = async () => {
    if (!accessToken) return;
    setBusy(true);
    try {
      const res = await fetch('/api/security/dlp-preview', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ email: 'adielzovi118@gmail.com', nip: '198705122011011005' }),
      });
      if (res.ok) setDlpResult(await res.json());
    } finally {
      setBusy(false);
    }
  };

  if (!isStrictAdmin) {
    return (
      <div className="max-w-lg mx-auto py-16 px-4 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto" />
        <h2 className="text-lg font-semibold text-slate-900">Akses Khusus Administrator</h2>
        <p className="text-sm text-slate-600">
          Panel Kontrol Keamanan hanya dapat diakses oleh akun Administrator utama SiMantri.
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="py-16 text-center text-sm text-slate-500">
        Memeriksa postur keamanan server...
      </div>
    );
  }

  // Unauthenticated gate (First-run claim OR Sign-in)
  if (!accessToken) {
    const needsClaim = status && !status.claimed;
    return (
      <div className="max-w-md mx-auto py-12 px-4">
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-slate-900">Pusat Keamanan SiMantri</h1>
              <p className="text-xs text-slate-500">
                {needsClaim
                  ? 'Konfigurasi awal kata sandi keamanan Administrator'
                  : 'Autentikasi ulang untuk sesi keamanan berumur pendek'}
              </p>
            </div>
          </div>

          {loginError && (
            <div className="text-xs bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-3 py-2">
              {loginError}
            </div>
          )}

          <form onSubmit={needsClaim ? handleClaim : handleLogin} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {needsClaim ? 'Buat Kata Sandi Keamanan (min. 8 karakter)' : 'Kata Sandi Keamanan Admin'}
              </label>
              <input
                type="password"
                required
                minLength={needsClaim ? 8 : 1}
                autoComplete={needsClaim ? 'new-password' : 'current-password'}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                placeholder="••••••••••••"
              />
            </div>

            {needsClaim && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Konfirmasi Kata Sandi Keamanan
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  placeholder="••••••••••••"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <KeyRound className="w-4 h-4" />
              {busy
                ? 'Memverifikasi...'
                : needsClaim
                ? 'Simpan & Aktifkan Security Center'
                : 'Masuk ke Security Center'}
            </button>
          </form>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Token sesi keamanan hanya disimpan sementara di memori halaman (bukan di localStorage) dan otomatis berakhir saat tidak aktif selama 20 menit.
          </p>
        </div>
      </div>
    );
  }

  const filteredLogs = (overview?.auditLogs || []).filter(
    (log) => auditFilter === 'ALL' || log.status === auditFilter
  );

  return (
    <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
            Zero-Trust • OWASP Top 10 • UU PDP
          </p>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight mt-1">
            Pusat Kontrol Keamanan Siber (Security Center)
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Pemantauan sesi aktif, integritas log audit berantai SHA-256, percobaan masuk gagal, dan verifikasi enkripsi AES-256-GCM.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => fetchOverview(accessToken, refreshToken)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            Segarkan
          </button>

          {confirmRevokeAll ? (
            <div className="inline-flex items-center gap-2 bg-rose-50 border border-rose-200 px-3 py-1.5 rounded-lg text-xs text-rose-900">
              <span>Cabut SEMUA sesi aktif?</span>
              <button
                type="button"
                disabled={busy}
                onClick={handleRevokeAll}
                className="px-2.5 py-1 rounded bg-rose-600 text-white font-medium hover:bg-rose-700"
              >
                Ya, Cabut
              </button>
              <button
                type="button"
                onClick={() => setConfirmRevokeAll(false)}
                className="px-2 py-1 rounded border border-rose-300 hover:bg-rose-100"
              >
                Batal
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmRevokeAll(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              Cabut Semua Sesi Aktif
            </button>
          )}

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-slate-600 border border-slate-200 rounded-lg bg-white hover:bg-slate-50"
          >
            <LogOut className="w-3.5 h-3.5" />
            Kunci Panel
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="border-t-2 border-slate-900 bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Sesi Keamanan Aktif</div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {overview?.stats.activeSessions ?? 0}
          </div>
        </div>
        <div className="border-t-2 border-amber-500 bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Percobaan Gagal / Diblokir</div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {overview?.stats.failedOrBlockedEvents ?? 0}
          </div>
        </div>
        <div className="border-t-2 border-rose-500 bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Lockout Aktif</div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {overview?.stats.activeLockouts ?? 0}
          </div>
        </div>
        <div className="border-t-2 border-emerald-600 bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Integritas Log Audit</div>
          <div className="flex items-center gap-1.5 mt-1.5 text-sm font-semibold">
            {overview?.stats.auditChainValid ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span className="text-emerald-700">Terverifikasi Utuh</span>
              </>
            ) : (
              <>
                <AlertTriangle className="w-4 h-4 text-rose-600" />
                <span className="text-rose-700">Perlu Pemeriksaan</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Active Sessions & Lockouts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Lock className="w-4 h-4 text-slate-700" />
            Sesi Aktif
          </h3>
          <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Pengguna</th>
                  <th className="py-2.5 px-3">Peran</th>
                  <th className="py-2.5 px-3">Alamat IP</th>
                  <th className="py-2.5 px-3">Aktivitas Terakhir</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(overview?.sessions || []).map((s) => (
                  <tr key={s.sid}>
                    <td className="py-2.5 px-3 font-medium text-slate-900">{s.userName}</td>
                    <td className="py-2.5 px-3 text-slate-600 uppercase">{s.role}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">{s.ip}</td>
                    <td className="py-2.5 px-3 tabular-nums text-slate-500">
                      {new Date(s.lastSeenAt).toLocaleTimeString('id-ID')}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRevokeOne(s.sid)}
                        className="inline-flex items-center gap-1 text-rose-600 hover:underline"
                      >
                        <Trash2 className="w-3 h-3" />
                        Cabut
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Lockouts & DLP Test */}
        <div className="space-y-4">
          <div className="border border-slate-200 rounded-lg bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Lockout Brute-Force</h3>
              {(overview?.lockouts.length || 0) > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleClearLockouts}
                  className="inline-flex items-center gap-1 text-xs text-indigo-700 hover:underline"
                >
                  <Unlock className="w-3 h-3" />
                  Buka Semua
                </button>
              )}
            </div>
            {(overview?.lockouts.length || 0) === 0 ? (
              <p className="text-xs text-slate-400">Tidak ada akun terkunci.</p>
            ) : (
              <ul className="space-y-2 text-xs">
                {overview?.lockouts.map((l, idx) => (
                  <li key={idx} className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                    <span className="font-mono text-slate-700">{l.key}</span>
                    <span className={l.active ? 'text-rose-600 font-semibold' : 'text-slate-400'}>
                      {l.failures}x gagal
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="border border-slate-200 rounded-lg bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                Uji Enkripsi & Masking
              </h3>
              <button
                type="button"
                disabled={busy}
                onClick={handleDlpTest}
                className="text-xs font-medium text-indigo-700 hover:underline"
              >
                Jalankan Uji
              </button>
            </div>
            {dlpResult ? (
              <div className="text-xs space-y-1 text-slate-600 font-mono">
                <div>Email: {dlpResult.maskedEmail}</div>
                <div>NIP: {dlpResult.maskedNip}</div>
                <div>AES-256-GCM: {dlpResult.aes256GcmVerified ? 'VERIFIED' : 'FAIL'}</div>
                <div className="truncate text-[11px] text-slate-400">
                  {dlpResult.ciphertextPreview}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Uji cepat fungsi masking UU PDP dan enkripsi terautentikasi AES-256-GCM di server.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Immutable Audit Trail */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Log Audit Keamanan (Append-Only • {overview?.stats.totalAuditEntries ?? 0} entri)
          </h3>
          <div className="flex items-center gap-1 text-xs">
            {(['ALL', 'ALERT', 'BLOCKED', 'FAILURE', 'SUCCESS'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setAuditFilter(f)}
                className={`px-2.5 py-1 rounded-md border ${
                  auditFilter === f
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3">Waktu (UTC)</th>
                <th className="py-2.5 px-3">Aksi</th>
                <th className="py-2.5 px-3">Aktor</th>
                <th className="py-2.5 px-3">Target</th>
                <th className="py-2.5 px-3">IP</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    Tidak ada entri log pada filter ini.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 px-3 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                      {log.ts.replace('T', ' ').slice(0, 19)}
                    </td>
                    <td className="py-2 px-3 font-medium text-slate-900">{log.action}</td>
                    <td className="py-2 px-3 text-slate-600">{log.actorId}</td>
                    <td className="py-2 px-3 text-slate-600 max-w-[200px] truncate">{log.target}</td>
                    <td className="py-2 px-3 font-mono text-slate-500">{log.ip}</td>
                    <td className="py-2 px-3">
                      <span
                        className={`font-semibold ${
                          log.status === 'SUCCESS'
                            ? 'text-emerald-700'
                            : log.status === 'ALERT'
                            ? 'text-rose-700'
                            : log.status === 'BLOCKED'
                            ? 'text-amber-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-mono text-[10px] text-slate-400">
                      {log.entryHash.slice(0, 10)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Infrastructure Deployment Checklist */}
      <div className="border-t border-slate-200 pt-5 space-y-2">
        <h3 className="text-sm font-semibold text-slate-900">
          Status Konfigurasi Lingkungan Produksi (Server)
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {[
            { label: 'GEMINI_API_KEY (server-only)', ok: Boolean(overview?.posture.geminiKeyServerOnly) },
            { label: 'SESSION_SECRET (.env)', ok: Boolean(overview?.posture.sessionSecretConfigured) },
            { label: 'DATA_ENCRYPTION_KEY (.env)', ok: Boolean(overview?.posture.encryptionKeyConfigured) },
            { label: 'ADMIN_SECURITY_PASSCODE (.env)', ok: Boolean(overview?.posture.envPasscodeConfigured) },
          ].map((item) => (
            <div
              key={item.label}
              className="flex items-center justify-between px-3 py-2 border border-slate-200 rounded-lg bg-white"
            >
              <span className="text-slate-700 truncate">{item.label}</span>
              <span className={item.ok ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-medium'}>
                {item.ok ? 'Aktif' : 'Belum di-.env'}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default AdminSecurityCenterView;
