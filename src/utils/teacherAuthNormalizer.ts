import { Teacher, TeacherRole } from '../types';

export interface NormalizedTeacherAccount extends Teacher {
  statusAktif: boolean;
  akses: string[];
  updatedAt: string;
  updatedAtMs: number;
  _fieldTimestamps?: Record<string, number>;
}

const LEGACY_STORAGE_KEYS_TO_CLEAR_ON_LOGOUT = [
  'smantri_user_id',
  'smantri_user_profile',
  'smantri_active_user_profile',
  'smantri_session_expires',
  'smantri_last_user_info_id',
  'smantri_selected_module',
  'smantri_last_view',
  'smantri_intended_path',
] as const;

export const CREDENTIAL_FIELDS = [
  'username',
  'password',
  'nip',
  'nama',
  'role',
  'roles',
  'akses',
  'statusAktif',
  'isActive',
  'isAdmin',
  'isOperator',
  'isKepalaSekolah',
  'isGuruMapel',
  'isGuruBK',
  'isWaliKelas',
  'isTimKesiswaan',
  'isKoordinatorLitnum',
  'isProctor',
  'supervisorAccess',
  'isProctorEnabled',
  'mataPelajaran',
  'mapelIds',
  'waliKelasId',
  'waliKelasName',
  'kelasBinaanIds',
] as const;

export function safeString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

export function normalizeUsernameInput(val: unknown): string {
  return safeString(val).toLowerCase();
}

export function normalizePasswordInput(val: unknown): string {
  return safeString(val);
}

/**
 * Evaluates whether a teacher/staff account is active.
 * Checks modern `statusAktif` and legacy aliases (`isActive`, `aktif`, `statusAkun`, `disabled`).
 * Defaults to `true` when omitted for backward compatibility with existing records.
 */
export function isTeacherAccountActive(raw: any): boolean {
  if (!raw || typeof raw !== 'object') return false;

  if (typeof raw.statusAktif === 'boolean') return raw.statusAktif;
  if (typeof raw.statusAktif === 'string') {
    const s = raw.statusAktif.trim().toLowerCase();
    if (s === 'false' || s === '0' || s === 'nonaktif' || s === 'inactive' || s === 'disabled' || s === 'blocked') {
      return false;
    }
  }

  if (typeof raw.isActive === 'boolean') return raw.isActive;
  if (typeof raw.aktif === 'boolean') return raw.aktif;
  if (typeof raw.disabled === 'boolean' && raw.disabled) return false;

  if (typeof raw.statusAkun === 'string') {
    const s = raw.statusAkun.trim().toLowerCase();
    if (s === 'nonaktif' || s === 'inactive' || s === 'disabled' || s === 'suspended' || s === 'blocked' || s === 'arsip') {
      return false;
    }
  }

  return true;
}

/**
 * Normalizes a raw teacher object (including legacy property aliases) into a strict, consistent schema.
 */
export function normalizeTeacherRecord(raw: any, options?: { bumpTimestamp?: boolean; nowMs?: number }): NormalizedTeacherAccount {
  const nowMs = options?.nowMs ?? Date.now();
  const safeObj = raw && typeof raw === 'object' ? raw : {};

  // Handle legacy aliases safely
  const rawUsername = safeObj.username ?? safeObj.user ?? safeObj.userName ?? safeObj.email ?? '';
  const rawPassword = safeObj.password ?? safeObj.pass ?? safeObj.sandi ?? safeObj.pin ?? '';
  const rawNama = safeObj.nama ?? safeObj.name ?? safeObj.namaLengkap ?? '';
  const rawNip = safeObj.nip ?? safeObj.nuptk ?? '';

  const username = normalizeUsernameInput(rawUsername) || (safeString(rawNama) ? safeString(rawNama).toLowerCase().replace(/[^a-z0-9]/g, '_') : '');
  const password = normalizePasswordInput(rawPassword);
  const nama = safeString(rawNama) || 'Guru Baru';
  const nip = safeString(rawNip);
  const statusAktif = isTeacherAccountActive(safeObj);

  // Normalize roles & akses arrays
  const rawRolesSource = Array.isArray(safeObj.roles)
    ? safeObj.roles
    : Array.isArray(safeObj.akses)
    ? safeObj.akses
    : typeof safeObj.akses === 'string' && safeObj.akses.trim()
    ? safeObj.akses.split(',').map((s: string) => s.trim())
    : [];

  const normalizedRoleTokens = Array.from(
    new Set(
      rawRolesSource
        .map((r: unknown) => safeString(r).toLowerCase())
        .filter(Boolean)
    )
  );

  const primaryRoleRaw = safeString(safeObj.role || safeObj.jabatan || '').toLowerCase();
  let role: TeacherRole = 'guru';
  if (primaryRoleRaw === 'admin' || safeObj.isAdmin === true) role = 'admin';
  else if (primaryRoleRaw === 'operator' || safeObj.isOperator === true) role = 'operator';
  else if (primaryRoleRaw === 'kepala_sekolah' || primaryRoleRaw === 'kepsek' || safeObj.isKepalaSekolah === true) role = 'kepala_sekolah';
  else if (primaryRoleRaw === 'bk' && !safeObj.isGuruMapel) role = 'bk';
  else if (primaryRoleRaw === 'kesiswaan' && !safeObj.isGuruMapel) role = 'kesiswaan';
  else if (primaryRoleRaw === 'proctor' && !safeObj.isGuruMapel) role = 'proctor';
  else if (primaryRoleRaw === 'wali_kelas' && !safeObj.isGuruMapel) role = 'wali_kelas';
  else role = 'guru';

  if (normalizedRoleTokens.length === 0) {
    normalizedRoleTokens.push(role);
  } else if (!normalizedRoleTokens.includes(role)) {
    normalizedRoleTokens.unshift(role);
  }

  const parsedUpdatedMs =
    typeof safeObj.updatedAtMs === 'number' && Number.isFinite(safeObj.updatedAtMs) && safeObj.updatedAtMs > 0
      ? safeObj.updatedAtMs
      : safeObj.updatedAt
      ? Date.parse(String(safeObj.updatedAt)) || 0
      : 0;

  const finalUpdatedMs = options?.bumpTimestamp ? Math.max(nowMs, parsedUpdatedMs + 1) : parsedUpdatedMs || nowMs;
  const finalUpdatedIso = new Date(finalUpdatedMs).toISOString();

  const existingFieldTs: Record<string, number> =
    safeObj._fieldTimestamps && typeof safeObj._fieldTimestamps === 'object'
      ? { ...safeObj._fieldTimestamps }
      : {};

  if (options?.bumpTimestamp) {
    for (const field of CREDENTIAL_FIELDS) {
      if ((safeObj as any)[field] !== undefined || field === 'username' || field === 'password' || field === 'statusAktif' || field === 'role' || field === 'akses') {
        existingFieldTs[field] = finalUpdatedMs;
      }
    }
    existingFieldTs.updatedAt = finalUpdatedMs;
    existingFieldTs.updatedAtMs = finalUpdatedMs;
  }

  const normalized: NormalizedTeacherAccount = {
    ...safeObj,
    id: safeString(safeObj.id) || `tch-${finalUpdatedMs}-${Math.random().toString(36).slice(2, 6)}`,
    username,
    password,
    nama,
    nip,
    role,
    roles: Array.from(new Set(normalizedRoleTokens)) as TeacherRole[],
    akses: Array.from(new Set(normalizedRoleTokens)),
    statusAktif,
    isActive: statusAktif,
    mataPelajaran: Array.isArray(safeObj.mataPelajaran) ? safeObj.mataPelajaran : [],
    status: safeObj.status === 'online' ? 'online' : 'offline',
    updatedAt: finalUpdatedIso,
    updatedAtMs: finalUpdatedMs,
    _fieldTimestamps: existingFieldTs,
  };

  // Remove legacy alias keys so they can't shadow normalized fields
  delete (normalized as any).user;
  delete (normalized as any).pass;
  delete (normalized as any).sandi;

  return normalized;
}

/**
 * Finds a matching teacher/staff account candidate using normalized username, NIP digits, or full name.
 */
export function findTeacherCandidate(
  teachers: any[],
  rawInputUsername: string
): NormalizedTeacherAccount | null {
  if (!Array.isArray(teachers) || teachers.length === 0) return null;

  const cleanUsername = safeString(rawInputUsername);
  const inputUser = cleanUsername.toLowerCase();
  const cleanDigitsUser = cleanUsername.replace(/\D/g, '');

  if (!inputUser) return null;

  for (const rawTeacher of teachers) {
    if (!rawTeacher || typeof rawTeacher !== 'object') continue;
    const t = normalizeTeacherRecord(rawTeacher);
    const isAdmin = t.role === 'admin' || t.id === 'tch-admin';
    const teacherNipDigits = (t.nip || '').replace(/\D/g, '');

    const matchesUser =
      (t.username && t.username === inputUser) ||
      (cleanDigitsUser.length >= 8 && teacherNipDigits === cleanDigitsUser) ||
      (t.nama && t.nama.toLowerCase() === inputUser) ||
      (isAdmin && (inputUser === 'adiel' || inputUser === 'admin'));

    if (matchesUser) {
      return t;
    }
  }

  return null;
}

/**
 * Strictly verifies a password input against a normalized teacher candidate.
 * Never logs raw passwords.
 */
export function verifyTeacherPassword(
  candidate: NormalizedTeacherAccount,
  rawInputPassword: string
): boolean {
  const inputPass = normalizePasswordInput(rawInputPassword);
  if (!inputPass) return false;

  const storedPass = normalizePasswordInput(candidate.password);
  if (storedPass !== '') {
    return inputPass === storedPass;
  }

  // Only allow default fallback passwords when account has no custom password saved yet
  const isAdmin = candidate.role === 'admin' || candidate.id === 'tch-admin';
  const isOperator = candidate.role === 'operator' || candidate.id === 'tch-operator';
  const isKepsek = candidate.role === 'kepala_sekolah' || candidate.id === 'tch-kepsek';

  if (isAdmin && (inputPass === 'admin123' || inputPass === '123456' || inputPass === 'adiel123' || inputPass === '12345678')) {
    return true;
  }
  if (isOperator && (inputPass === 'operator123' || inputPass === '123456')) {
    return true;
  }
  if (isKepsek && (inputPass === 'kepsek123' || inputPass === '123456')) {
    return true;
  }
  return inputPass === '123456';
}

/**
 * Writes the authenticated session consistently across ALL session/local storage keys
 * so no stale `smantri_active_user_profile` can override the newly logged-in account.
 */
export function persistAuthenticatedSession(user: Teacher): void {
  if (typeof window === 'undefined' || !user || !user.id) return;
  const serialized = JSON.stringify(user);
  try {
    sessionStorage.setItem('smantri_user_id', user.id);
    sessionStorage.setItem('smantri_user_profile', serialized);
    localStorage.setItem('smantri_user_id', user.id);
    localStorage.setItem('smantri_user_profile', serialized);
    localStorage.setItem('smantri_active_user_profile', serialized);
  } catch {}
}

/**
 * Clears ALL staff session keys across both sessionStorage and localStorage.
 */
export function clearAuthenticatedSessionStorage(): void {
  if (typeof window === 'undefined') return;
  for (const key of LEGACY_STORAGE_KEYS_TO_CLEAR_ON_LOGOUT) {
    try {
      sessionStorage.removeItem(key);
    } catch {}
    try {
      localStorage.removeItem(key);
    } catch {}
  }
}

/**
 * Lightweight, privacy-safe auth diagnostic logger.
 * NEVER logs raw passwords.
 */
export function logAuthDiagnostic(
  stage: string,
  meta: Record<string, string | number | boolean | null | undefined>
): void {
  if (typeof console === 'undefined') return;
  const sanitized: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    const lk = k.toLowerCase();
    if (lk.includes('pass') || lk.includes('sandi') || lk.includes('pin') || lk.includes('secret')) {
      continue;
    }
    sanitized[k] = v;
  }
  console.info(`[SiMantriAuth] ${stage}`, sanitized);
}

/**
 * Computes a non-reversible fingerprint of credential state for active-session invalidation detection.
 * Used only in memory/state comparisons to detect when Admin changed a user's password or deactivated them.
 */
export function getCredentialFingerprint(teacher: any): string {
  const t = normalizeTeacherRecord(teacher);
  const pwd = t.password || '';
  return `${t.id}::${t.username}::${pwd.length}:${simpleHash(pwd)}::${t.statusAktif ? '1' : '0'}`;
}

function simpleHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export interface StudentGuardEntry {
  nisn?: string;
  examUsername?: string;
  nama?: string;
}

export interface LiveTeachersFetchResult {
  ok: boolean;
  source: 'cloud' | 'offline-cache' | 'error';
  teachers: NormalizedTeacherAccount[];
  studentGuards?: StudentGuardEntry[];
  errorMessage?: string;
  httpStatus?: number;
}

/**
 * Updates only the `teachers` array in local `smantri_cloud_state` cache
 * after a verified live cloud fetch or successful login.
 */
export function refreshLocalTeachersCache(teachers: NormalizedTeacherAccount[]): void {
  if (typeof window === 'undefined' || !Array.isArray(teachers)) return;
  try {
    const raw = localStorage.getItem('smantri_cloud_state');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        parsed.teachers = teachers;
        localStorage.setItem('smantri_cloud_state', JSON.stringify(parsed));
        return;
      }
    }
  } catch {}
}

function readOfflineCachedTeachers(fallbackTeachers?: any[]): NormalizedTeacherAccount[] {
  if (typeof window !== 'undefined') {
    try {
      const localCached = localStorage.getItem('smantri_cloud_state');
      if (localCached) {
        const parsed = JSON.parse(localCached);
        if (parsed && Array.isArray(parsed.teachers) && parsed.teachers.length > 0) {
          return parsed.teachers.map((t: any) => normalizeTeacherRecord(t));
        }
      }
    } catch {}
  }
  if (Array.isArray(fallbackTeachers) && fallbackTeachers.length > 0) {
    return fallbackTeachers.map((t: any) => normalizeTeacherRecord(t));
  }
  return [];
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 12000): Promise<{ res: Response; json: any }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        Pragma: 'no-cache',
      },
    });
    const json = await res.json().catch(() => null);
    return { res, json };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Fetches fresh Master Data Guru directly from Cloud D1 / backend before login validation.
 * Anti stale-cache rule:
 * - When online (`navigator.onLine`), NEVER silently falls back to localStorage cache if cloud fails.
 * - Local cache fallback is permitted ONLY when device is genuinely offline (`!navigator.onLine`).
 */
export async function fetchLiveTeachersForLogin(
  fallbackTeachers?: any[],
  portalTag = 'login'
): Promise<LiveTeachersFetchResult> {
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  if (isOffline) {
    const offlineList = readOfflineCachedTeachers(fallbackTeachers);
    logAuthDiagnostic(`${portalTag}:offline_fallback`, { count: offlineList.length });
    if (offlineList.length === 0) {
      return {
        ok: false,
        source: 'error',
        teachers: [],
        errorMessage: 'Perangkat sedang offline dan belum ada data akun tersimpan lokal. Hubungkan internet lalu coba kembali.',
      };
    }
    return {
      ok: true,
      source: 'offline-cache',
      teachers: offlineList,
    };
  }

  let lastStatus: number | undefined;
  let lastErrorMsg = '';

  // Try lightweight live endpoint first (with 1 automatic retry)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { res, json } = await fetchJsonWithTimeout(`/api/state/teachers?_t=${Date.now()}`, 12000);
      lastStatus = res.status;

      if (res.ok && json && json.success && Array.isArray(json.teachers)) {
        const normalizedTeachers = json.teachers.map((t: any) => normalizeTeacherRecord(t));
        const studentGuards: StudentGuardEntry[] | undefined = Array.isArray(json.studentGuards)
          ? json.studentGuards
          : undefined;
        refreshLocalTeachersCache(normalizedTeachers);
        logAuthDiagnostic(`${portalTag}:cloud_teachers_ok`, {
          attempt: attempt + 1,
          count: normalizedTeachers.length,
          source: json.source || 'cloud',
        });
        return {
          ok: true,
          source: 'cloud',
          teachers: normalizedTeachers,
          studentGuards,
          httpStatus: res.status,
        };
      }

      // Only fall back to full /api/state if lightweight endpoint is unavailable on an older deploy
      if (res.status === 404 || res.status === 501) {
        const stateResp = await fetchJsonWithTimeout(`/api/state?_t=${Date.now()}`, 12000);
        lastStatus = stateResp.res.status;
        if (stateResp.res.ok && stateResp.json && stateResp.json.success && Array.isArray(stateResp.json.data?.teachers)) {
          const normalizedTeachers = stateResp.json.data.teachers.map((t: any) => normalizeTeacherRecord(t));
          const studentGuards: StudentGuardEntry[] | undefined = Array.isArray(stateResp.json.data?.students)
            ? stateResp.json.data.students.map((s: any) => ({
                nisn: s?.nisn,
                examUsername: s?.examUsername,
                nama: s?.nama,
              }))
            : undefined;
          refreshLocalTeachersCache(normalizedTeachers);
          logAuthDiagnostic(`${portalTag}:cloud_state_fallback_ok`, {
            count: normalizedTeachers.length,
          });
          return {
            ok: true,
            source: 'cloud',
            teachers: normalizedTeachers,
            studentGuards,
            httpStatus: stateResp.res.status,
          };
        }
        lastErrorMsg = stateResp.json?.message || `HTTP ${stateResp.res.status}`;
        break;
      }

      lastErrorMsg = json?.message || `HTTP ${res.status}`;
    } catch (err: any) {
      lastErrorMsg = err?.name === 'AbortError' ? 'timeout' : err?.message || 'network_error';
    }

    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 450));
    }
  }

  logAuthDiagnostic(`${portalTag}:cloud_fetch_failed`, {
    status: lastStatus ?? null,
    reason: lastErrorMsg || 'unknown',
  });

  // Only allow offline cache fallback if navigator actually switched offline mid-request
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const offlineList = readOfflineCachedTeachers(fallbackTeachers);
    if (offlineList.length > 0) {
      return {
        ok: true,
        source: 'offline-cache',
        teachers: offlineList,
      };
    }
  }

  return {
    ok: false,
    source: 'error',
    teachers: [],
    httpStatus: lastStatus,
    errorMessage:
      'Tidak dapat memverifikasi akun ke server cloud saat ini (data lokal tidak digunakan demi keamanan). Periksa koneksi internet Anda lalu coba masuk kembali.',
  };
}

