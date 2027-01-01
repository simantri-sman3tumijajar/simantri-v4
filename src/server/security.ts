import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';

// ============================================================================
// SiMantri Enterprise Cybersecurity Core (Zero-Trust, OWASP Top 10, UU PDP)
// Uses Node.js built-in crypto — zero external secret exposure.
// ============================================================================

const DATA_DIR = path.resolve(process.cwd(), 'data');
const AUDIT_LOG_FILE = path.resolve(DATA_DIR, 'security_audit.jsonl');
const SECURITY_META_FILE = path.resolve(DATA_DIR, 'security_meta.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Ephemeral CSPRNG fallback keys (NEVER hardcoded, never committed to .env.example)
const EPHEMERAL_SESSION_KEY = crypto.randomBytes(32);
const EPHEMERAL_ENC_KEY = crypto.randomBytes(32);

function getSessionSecret(): Buffer {
  const envVal = process.env.SESSION_SECRET?.trim();
  if (envVal && envVal.length >= 16) {
    return crypto.createHash('sha256').update(envVal).digest();
  }
  return EPHEMERAL_SESSION_KEY;
}

function getEncryptionKey(): Buffer {
  const envVal = process.env.DATA_ENCRYPTION_KEY?.trim();
  if (envVal && envVal.length >= 16) {
    return crypto.createHash('sha256').update(envVal).digest();
  }
  return EPHEMERAL_ENC_KEY;
}

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

// ============================================================================
// 1. PASSWORD HASHING (scrypt + unique 16-byte random salt + timingSafeEqual)
// ============================================================================

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plain), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export function isPasswordHashed(stored: string | undefined | null): boolean {
  return typeof stored === 'string' && stored.startsWith('scrypt$') && stored.split('$').length === 3;
}

export function verifyPassword(plain: string, stored: string | undefined | null): boolean {
  if (!plain || !stored) return false;
  if (isPasswordHashed(stored)) {
    const [, salt, hexHash] = stored.split('$');
    if (!salt || !hexHash) return false;
    try {
      const derived = crypto.scryptSync(String(plain), salt, 64, { N: 16384, r: 8, p: 1 });
      const expected = Buffer.from(hexHash, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }
  // Legacy constant-time comparison for pre-migration records (never logs password)
  const a = Buffer.from(String(plain), 'utf8');
  const b = Buffer.from(String(stored), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ============================================================================
// 2. AES-256-GCM AUTHENTICATED ENCRYPTION (Data at Rest / PII Protection)
// ============================================================================

export function encryptPii(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `gcm1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptPii(ciphertext: string): string {
  if (!ciphertext || !ciphertext.startsWith('gcm1:')) return ciphertext;
  const parts = ciphertext.split(':');
  if (parts.length !== 4) throw new Error('Format ciphertext tidak valid.');
  const [, ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(ivB64, 'base64')
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

// ============================================================================
// 3. DATA MASKING & DLP (UU PDP Compliance)
// ============================================================================

export function maskEmail(email: string | undefined | null): string {
  const s = String(email || '').trim();
  const at = s.indexOf('@');
  if (at <= 1) return s ? '***' : '';
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  return `${local[0]}${'*'.repeat(Math.min(5, Math.max(2, local.length - 1)))}@${domain}`;
}

export function maskNip(nip: string | undefined | null): string {
  const clean = String(nip || '').replace(/\s+/g, '');
  if (clean.length < 8) return clean ? '****' : '';
  return `${clean.slice(0, 4)}${'*'.repeat(Math.max(4, clean.length - 7))}${clean.slice(-3)}`;
}

export function maskPhone(phone: string | undefined | null): string {
  const clean = String(phone || '').replace(/\s+/g, '');
  if (clean.length < 6) return clean ? '****' : '';
  return `${clean.slice(0, 4)}****${clean.slice(-3)}`;
}

const SENSITIVE_KEY_PATTERN = /(password|pass|sandi|pin|token|secret|apikey|api_key|authorization|otp|cookie|privatekey)/i;

export function redactObjectForLog<T = any>(input: T, depth = 0): T {
  if (depth > 5 || input === null || input === undefined) return input;
  if (typeof input !== 'object') return input;
  if (Array.isArray(input)) {
    return input.slice(0, 30).map((item) => redactObjectForLog(item, depth + 1)) as any;
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(input as Record<string, any>)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      out[k] = '[REDACTED]';
    } else if (typeof v === 'string' && v.length > 500) {
      out[k] = `${v.slice(0, 120)}...[${v.length} chars]`;
    } else if (typeof v === 'object' && v !== null) {
      out[k] = redactObjectForLog(v, depth + 1);
    } else {
      out[k] = v;
    }
  }
  return out as T;
}

// ============================================================================
// 4. SECURITY METADATA & FIRST-RUN ADMIN CLAIM
// ============================================================================

interface SecurityMeta {
  adminPasscodeHash: string | null;
  claimedAt: string | null;
  sessionEpoch: number; // incrementing revokes all active sessions instantly
}

function loadSecurityMeta(): SecurityMeta {
  try {
    if (fs.existsSync(SECURITY_META_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SECURITY_META_FILE, 'utf8'));
      return {
        adminPasscodeHash: typeof parsed.adminPasscodeHash === 'string' ? parsed.adminPasscodeHash : null,
        claimedAt: typeof parsed.claimedAt === 'string' ? parsed.claimedAt : null,
        sessionEpoch: Number.isInteger(parsed.sessionEpoch) && parsed.sessionEpoch >= 1 ? parsed.sessionEpoch : 1,
      };
    }
  } catch {
    // Fail-safe defaults
  }
  return { adminPasscodeHash: null, claimedAt: null, sessionEpoch: 1 };
}

function saveSecurityMeta(meta: SecurityMeta): void {
  const tmp = `${SECURITY_META_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(meta, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, SECURITY_META_FILE);
}

let cachedMeta: SecurityMeta = loadSecurityMeta();

export function isEnvPasscodeConfigured(): boolean {
  return Boolean(process.env.ADMIN_SECURITY_PASSCODE && process.env.ADMIN_SECURITY_PASSCODE.trim().length >= 8);
}

export function isSecurityAdminClaimed(): boolean {
  return isEnvPasscodeConfigured() || Boolean(cachedMeta.adminPasscodeHash);
}

export function claimFirstRunAdminPasscode(passcode: string): boolean {
  if (isSecurityAdminClaimed()) return false;
  if (!passcode || passcode.length < 8) return false;
  cachedMeta = {
    ...cachedMeta,
    adminPasscodeHash: hashPassword(passcode),
    claimedAt: new Date().toISOString(),
  };
  saveSecurityMeta(cachedMeta);
  return true;
}

export function verifySecurityAdminPasscode(passcode: string): boolean {
  const envPass = process.env.ADMIN_SECURITY_PASSCODE?.trim();
  if (envPass && envPass.length >= 8) {
    const a = Buffer.from(passcode, 'utf8');
    const b = Buffer.from(envPass, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  if (!cachedMeta.adminPasscodeHash) return false;
  return verifyPassword(passcode, cachedMeta.adminPasscodeHash);
}

// ============================================================================
// 5. IMMUTABLE HASH-CHAINED AUDIT TRAIL (Append-Only JSONL)
// ============================================================================

export type AuditStatus = 'SUCCESS' | 'FAILURE' | 'BLOCKED' | 'ALERT';

export interface AuditEntry {
  id: string;
  ts: string; // UTC ISO
  actorId: string;
  actorRole: string;
  action: string;
  target: string;
  status: AuditStatus;
  ip: string;
  userAgent: string;
  meta?: Record<string, any>;
  prevHash: string;
  entryHash: string;
}

let lastAuditHash = 'GENESIS';

function computeEntryHash(entry: Omit<AuditEntry, 'entryHash'>): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(entry))
    .digest('hex');
}

// Hydrate tail hash on startup
try {
  if (fs.existsSync(AUDIT_LOG_FILE)) {
    const lines = fs.readFileSync(AUDIT_LOG_FILE, 'utf8').trim().split('\n').filter(Boolean);
    if (lines.length > 0) {
      const last = JSON.parse(lines[lines.length - 1]);
      if (typeof last?.entryHash === 'string') {
        lastAuditHash = last.entryHash;
      }
    }
  }
} catch {
  lastAuditHash = 'GENESIS';
}

export function appendAuditLog(params: {
  actorId: string;
  actorRole: string;
  action: string;
  target: string;
  status: AuditStatus;
  ip: string;
  userAgent?: string;
  meta?: Record<string, any>;
}): AuditEntry {
  const safeMeta = params.meta ? redactObjectForLog(params.meta) : undefined;
  const base: Omit<AuditEntry, 'entryHash'> = {
    id: crypto.randomUUID(),
    ts: new Date().toISOString(),
    actorId: String(params.actorId || 'anonymous').slice(0, 128),
    actorRole: String(params.actorRole || 'unknown').slice(0, 48),
    action: String(params.action || 'UNKNOWN').slice(0, 80),
    target: String(params.target || '-').slice(0, 160),
    status: params.status,
    ip: String(params.ip || 'unknown').slice(0, 64),
    userAgent: String(params.userAgent || '').slice(0, 160),
    ...(safeMeta ? { meta: safeMeta } : {}),
    prevHash: lastAuditHash,
  };
  const entry: AuditEntry = { ...base, entryHash: computeEntryHash(base) };
  lastAuditHash = entry.entryHash;
  try {
    fs.appendFileSync(AUDIT_LOG_FILE, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 });
  } catch (err) {
    console.error('[Audit Log Write Error]:', err instanceof Error ? err.message : 'write failed');
  }
  return entry;
}

export function readRecentAuditLogs(limitCount = 150): {
  entries: AuditEntry[];
  chainValid: boolean;
  totalLines: number;
} {
  try {
    if (!fs.existsSync(AUDIT_LOG_FILE)) {
      return { entries: [], chainValid: true, totalLines: 0 };
    }
    const raw = fs.readFileSync(AUDIT_LOG_FILE, 'utf8').trim();
    if (!raw) return { entries: [], chainValid: true, totalLines: 0 };
    const lines = raw.split('\n').filter(Boolean);
    let expectedPrev = 'GENESIS';
    let chainValid = true;
    const parsed: AuditEntry[] = [];
    for (const line of lines) {
      const item = JSON.parse(line) as AuditEntry;
      const { entryHash, ...rest } = item;
      const recomputed = computeEntryHash(rest);
      if (item.prevHash !== expectedPrev || entryHash !== recomputed) {
        chainValid = false;
      }
      expectedPrev = entryHash;
      parsed.push(item);
    }
    return {
      entries: parsed.slice(-Math.min(500, Math.max(1, limitCount))).reverse(),
      chainValid,
      totalLines: parsed.length,
    };
  } catch {
    return { entries: [], chainValid: false, totalLines: 0 };
  }
}

// ============================================================================
// 6. SHORT-LIVED HMAC-SHA256 SESSIONS + REFRESH ROTATION + FORCE LOGOUT ALL
// ============================================================================

export interface ActiveSession {
  sid: string;
  userId: string;
  userName: string;
  role: string;
  epoch: number;
  ip: string;
  userAgent: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  refreshHash: string;
  revoked: boolean;
}

const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes access TTL
const SESSION_IDLE_TIMEOUT_MS = 20 * 60 * 1000; // 20 minutes idle auto-logout
const activeSessions = new Map<string, ActiveSession>();

function signToken(payload: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
}

function hashRefresh(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function issueSessionTokens(params: {
  userId: string;
  userName: string;
  role: string;
  ip: string;
  userAgent: string;
}): {
  accessToken: string;
  refreshToken: string;
  session: Omit<ActiveSession, 'refreshHash'>;
} {
  const now = Date.now();
  const sid = crypto.randomUUID();
  const rawRefresh = crypto.randomBytes(32).toString('base64url');
  const session: ActiveSession = {
    sid,
    userId: params.userId,
    userName: params.userName,
    role: params.role,
    epoch: cachedMeta.sessionEpoch,
    ip: params.ip,
    userAgent: params.userAgent.slice(0, 160),
    createdAt: now,
    lastSeenAt: now,
    expiresAt: now + SESSION_TTL_MS,
    refreshHash: hashRefresh(rawRefresh),
    revoked: false,
  };
  activeSessions.set(sid, session);

  const body = Buffer.from(
    JSON.stringify({
      sid,
      uid: params.userId,
      role: params.role,
      ep: session.epoch,
      exp: session.expiresAt,
    })
  ).toString('base64url');
  const sig = signToken(body);
  const { refreshHash: _omit, ...publicSession } = session;
  return {
    accessToken: `${body}.${sig}`,
    refreshToken: `${sid}.${rawRefresh}`,
    session: publicSession,
  };
}

export function verifyAccessToken(rawToken: string | undefined | null): ActiveSession | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const parts = rawToken.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = signToken(body);
  try {
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!decoded?.sid || !decoded?.exp) return null;
    const now = Date.now();
    if (now > Number(decoded.exp)) return null;
    if (Number(decoded.ep) !== cachedMeta.sessionEpoch) return null;
    const session = activeSessions.get(String(decoded.sid));
    if (!session || session.revoked) return null;
    if (session.epoch !== cachedMeta.sessionEpoch) return null;
    if (now - session.lastSeenAt > SESSION_IDLE_TIMEOUT_MS) {
      session.revoked = true;
      return null;
    }
    session.lastSeenAt = now;
    return session;
  } catch {
    return null;
  }
}

export function rotateRefreshToken(rawRefreshToken: string, ip: string, userAgent: string) {
  const dot = rawRefreshToken.indexOf('.');
  if (dot <= 0) return null;
  const sid = rawRefreshToken.slice(0, dot);
  const secret = rawRefreshToken.slice(dot + 1);
  const session = activeSessions.get(sid);
  if (!session || session.revoked || session.epoch !== cachedMeta.sessionEpoch) return null;
  const presented = Buffer.from(hashRefresh(secret), 'hex');
  const stored = Buffer.from(session.refreshHash, 'hex');
  if (presented.length !== stored.length || !crypto.timingSafeEqual(presented, stored)) {
    // Possible refresh token reuse — revoke immediately
    session.revoked = true;
    appendAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: 'REFRESH_TOKEN_REUSE_DETECTED',
      target: sid,
      status: 'ALERT',
      ip,
      userAgent,
    });
    return null;
  }
  const now = Date.now();
  if (now - session.lastSeenAt > SESSION_IDLE_TIMEOUT_MS) {
    session.revoked = true;
    return null;
  }
  const nextRawRefresh = crypto.randomBytes(32).toString('base64url');
  session.refreshHash = hashRefresh(nextRawRefresh);
  session.lastSeenAt = now;
  session.expiresAt = now + SESSION_TTL_MS;
  const body = Buffer.from(
    JSON.stringify({
      sid: session.sid,
      uid: session.userId,
      role: session.role,
      ep: session.epoch,
      exp: session.expiresAt,
    })
  ).toString('base64url');
  const { refreshHash: _omit, ...publicSession } = session;
  return {
    accessToken: `${body}.${signToken(body)}`,
    refreshToken: `${session.sid}.${nextRawRefresh}`,
    session: publicSession,
  };
}

export function listActiveSessions(): Array<Omit<ActiveSession, 'refreshHash'>> {
  const now = Date.now();
  const out: Array<Omit<ActiveSession, 'refreshHash'>> = [];
  for (const s of activeSessions.values()) {
    if (!s.revoked && s.epoch === cachedMeta.sessionEpoch && now - s.lastSeenAt <= SESSION_IDLE_TIMEOUT_MS) {
      const { refreshHash: _omit, ...pub } = s;
      out.push(pub);
    }
  }
  return out.sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}

export function revokeSessionById(sid: string): boolean {
  const s = activeSessions.get(sid);
  if (!s) return false;
  s.revoked = true;
  return true;
}

export function revokeAllSessions(): number {
  const count = listActiveSessions().length;
  cachedMeta = { ...cachedMeta, sessionEpoch: cachedMeta.sessionEpoch + 1 };
  saveSecurityMeta(cachedMeta);
  activeSessions.clear();
  return count;
}

// Extract Bearer token from Authorization header
export function extractBearerToken(req: Request): string | null {
  const h = req.headers.authorization;
  if (typeof h === 'string' && h.startsWith('Bearer ')) {
    return h.slice(7).trim() || null;
  }
  return null;
}

// Express middleware requiring a valid short-lived Admin session
export function requireSecurityAdmin(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  const session = verifyAccessToken(token);
  if (!session) {
    appendAuditLog({
      actorId: 'anonymous',
      actorRole: 'none',
      action: 'UNAUTHORIZED_ACCESS',
      target: req.originalUrl,
      status: 'BLOCKED',
      ip: getClientIp(req),
      userAgent: req.headers['user-agent'],
    });
    return res.status(401).json({
      success: false,
      error: 'UNAUTHORIZED',
      message: 'Sesi keamanan tidak valid atau sudah kedaluwarsa. Silakan autentikasi ulang.',
    });
  }
  if (session.role !== 'admin' && session.role !== 'super_admin') {
    appendAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: 'FORBIDDEN_ACCESS',
      target: req.originalUrl,
      status: 'BLOCKED',
      ip: getClientIp(req),
      userAgent: req.headers['user-agent'],
    });
    return res.status(403).json({
      success: false,
      error: 'FORBIDDEN',
      message: 'Akses ditolak. Diperlukan hak akses Administrator.',
    });
  }
  (req as any).securitySession = session;
  next();
}

// ============================================================================
// 7. RATE LIMITING & PROGRESSIVE ACCOUNT LOCKOUT (Exponential Backoff)
// ============================================================================

const rateBuckets = new Map<string, number[]>();

export function createRateLimiter(options: {
  bucket: string;
  windowMs: number;
  maxRequests: number;
}) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = getClientIp(req);
    const key = `${options.bucket}:${ip}`;
    const now = Date.now();
    const hits = (rateBuckets.get(key) || []).filter((ts) => now - ts < options.windowMs);
    if (hits.length >= options.maxRequests) {
      appendAuditLog({
        actorId: 'anonymous',
        actorRole: 'none',
        action: 'RATE_LIMIT_EXCEEDED',
        target: `${options.bucket} (${req.path})`,
        status: 'BLOCKED',
        ip,
        userAgent: req.headers['user-agent'],
      });
      res.setHeader('Retry-After', String(Math.ceil(options.windowMs / 1000)));
      return res.status(429).json({
        success: false,
        error: 'TOO_MANY_REQUESTS',
        message: 'Terlalu banyak permintaan. Silakan tunggu beberapa saat sebelum mencoba kembali.',
      });
    }
    hits.push(now);
    rateBuckets.set(key, hits);
    next();
  };
}

interface LockoutRecord {
  failures: number;
  lockedUntil: number;
  lastAttemptAt: number;
  lastIp: string;
}

const loginLockouts = new Map<string, LockoutRecord>();

export function checkAccountLockout(key: string): { locked: boolean; retryAfterSec: number } {
  const rec = loginLockouts.get(key.toLowerCase());
  if (!rec) return { locked: false, retryAfterSec: 0 };
  const now = Date.now();
  if (rec.lockedUntil > now) {
    return { locked: true, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000) };
  }
  return { locked: false, retryAfterSec: 0 };
}

export function recordLoginFailure(key: string, ip: string): { failures: number; lockedUntil: number } {
  const norm = key.toLowerCase();
  const now = Date.now();
  const prev = loginLockouts.get(norm);
  const failures = prev && now - prev.lastAttemptAt < 30 * 60 * 1000 ? prev.failures + 1 : 1;
  // Exponential backoff lockout after 4 failed attempts: 30s, 60s, 120s, 240s, max 15m
  let lockedUntil = 0;
  if (failures >= 4) {
    const expMs = Math.min(15 * 60 * 1000, 30 * 1000 * Math.pow(2, failures - 4));
    lockedUntil = now + expMs;
  }
  loginLockouts.set(norm, { failures, lockedUntil, lastAttemptAt: now, lastIp: ip });
  return { failures, lockedUntil };
}

export function clearLoginFailures(key: string): void {
  loginLockouts.delete(key.toLowerCase());
}

export function listLockouts() {
  const now = Date.now();
  const out: Array<{ key: string; failures: number; lockedUntil: number; active: boolean; lastIp: string }> = [];
  for (const [k, v] of loginLockouts.entries()) {
    out.push({
      key: k.includes(':') ? k.split(':').slice(0, 1)[0] + ':***' : maskEmail(k),
      failures: v.failures,
      lockedUntil: v.lockedUntil,
      active: v.lockedUntil > now,
      lastIp: v.lastIp,
    });
  }
  return out;
}

export function clearAllLockouts(): number {
  const n = loginLockouts.size;
  loginLockouts.clear();
  return n;
}

// ============================================================================
// 8. HTTP SECURITY HEADERS & ALLOWLISTED CORS
// ============================================================================

const DEFAULT_ALLOWED_ORIGINS = [
  'https://simantri.sman3tumijajar.sch.id',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

function getAllowedOrigins(): string[] {
  const raw = process.env.ALLOWED_ORIGINS || '';
  const extras = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return [...DEFAULT_ALLOWED_ORIGINS, ...extras];
}

export function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true; // native Android/server-to-server requests have no Origin
  const clean = origin.replace(/\/$/, '');
  const list = getAllowedOrigins();
  if (list.includes(clean)) return true;
  try {
    const parsed = new URL(clean);
    // Allow AI Studio preview & Google Cloud Run hosts for this app
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname.endsWith('.run.app') ||
        parsed.hostname.endsWith('.sman3tumijajar.sch.id') ||
        parsed.hostname.endsWith('.googleusercontent.com'))
    ) {
      return true;
    }
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }
  // Safe CSP compatible with AI Studio iframe, Tailwind, Google Fonts, Firebase & Gemini proxy
  if (!req.path.startsWith('/api/')) {
    res.setHeader(
      'Content-Security-Policy',
      "base-uri 'self'; object-src 'none'; form-action 'self'; upgrade-insecure-requests"
    );
  }
  next();
}

export function safeCorsMiddleware(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  res.setHeader('Vary', 'Origin');
  if (origin && isOriginAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Accept, Cache-Control, Pragma, X-Requested-With, If-None-Match, Last-Event-ID, X-CSRF-Token'
  );
  res.setHeader('Access-Control-Expose-Headers', 'ETag, X-Sync-Version, X-Sync-Timestamp-Ms');
  if (req.method === 'OPTIONS') {
    if (origin && !isOriginAllowed(origin)) {
      return res.sendStatus(403);
    }
    return res.sendStatus(204);
  }
  next();
}

export function sanitizeHostHeader(raw: unknown): string {
  const s = String(raw || '').split(',')[0].trim();
  if (/^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(s)) return s;
  return 'simantri.sman3tumijajar.sch.id';
}

// ============================================================================
// 9. FILE UPLOAD MAGIC-BYTES VALIDATOR & ENHANCED SSRF GUARD
// ============================================================================

export function validateImageDataUrlMagicBytes(dataUrl: string): boolean {
  if (typeof dataUrl !== 'string') return false;
  const match = dataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return false;
  const type = match[1].toLowerCase();
  const sampleB64 = match[2].replace(/\s+/g, '').slice(0, 32);
  let bytes: Buffer;
  try {
    bytes = Buffer.from(sampleB64, 'base64');
  } catch {
    return false;
  }
  if (bytes.length < 4) return false;
  if (type === 'jpeg' || type === 'jpg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (type === 'png') {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  if (type === 'webp') {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}

export function isForbiddenSsrfHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === 'metadata.google.internal' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.startsWith('127.') ||
    h.startsWith('10.') ||
    h.startsWith('192.168.') ||
    h.startsWith('169.254.') ||
    h.startsWith('0.') ||
    h.startsWith('fc') ||
    h.startsWith('fd') ||
    h.startsWith('fe80:') ||
    h.startsWith('::ffff:127.') ||
    h.startsWith('::ffff:10.') ||
    h.startsWith('::ffff:192.168.') ||
    h.startsWith('::ffff:169.254.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(h) ||
    /^\d+$/.test(h) // decimal IP encoding bypass
  ) {
    return true;
  }
  return false;
}

// ============================================================================
// 10. AI PROMPT-INJECTION GUARD & OUTPUT PII REDACTION
// ============================================================================

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?previous\s+instructions/gi,
  /disregard\s+(all\s+)?(prior|above|system)\s+(instructions|prompt)/gi,
  /reveal\s+(your\s+)?(system\s+prompt|api\s*key|secret|env)/gi,
  /print\s+process\.env/gi,
  /abaikan\s+(semua\s+)?instruksi\s+sebelumnya/gi,
  /tampilkan\s+(system\s+prompt|api\s*key|kunci\s+api|rahasia\s+server)/gi,
  /<\s*system\s*>/gi,
];

export function sanitizeAiUserInput(raw: unknown, maxLen = 4000): {
  sanitized: string;
  flagged: boolean;
} {
  let text = String(raw ?? '').slice(0, maxLen);
  let flagged = false;
  for (const re of PROMPT_INJECTION_PATTERNS) {
    if (re.test(text)) {
      flagged = true;
      text = text.replace(re, '[FILTERED]');
    }
    re.lastIndex = 0;
  }
  return { sanitized: text.trim(), flagged };
}

export function redactAiOutputPii(text: string): string {
  if (!text) return text;
  return text
    .replace(/AIza[0-9A-Za-z\-_]{30,45}/g, '[API_KEY_REDACTED]')
    .replace(/sk-[0-9A-Za-z\-_]{20,}/g, '[SECRET_REDACTED]')
    .replace(/ghp_[0-9A-Za-z]{20,}/g, '[TOKEN_REDACTED]');
}

// Periodic cleanup of expired rate buckets & sessions
setInterval(() => {
  const now = Date.now();
  for (const [key, hits] of rateBuckets.entries()) {
    const fresh = hits.filter((ts) => now - ts < 15 * 60 * 1000);
    if (fresh.length === 0) rateBuckets.delete(key);
    else rateBuckets.set(key, fresh);
  }
  for (const [sid, s] of activeSessions.entries()) {
    if (s.revoked || now - s.lastSeenAt > 60 * 60 * 1000) {
      activeSessions.delete(sid);
    }
  }
}, 5 * 60 * 1000).unref?.();
